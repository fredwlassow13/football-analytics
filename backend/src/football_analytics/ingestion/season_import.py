"""Validate and import an edition from a pinned StatsBomb audit directory."""

import argparse
import hashlib
import json
from pathlib import Path

import httpx
from sqlalchemy import create_engine

from football_analytics.ingestion.audited_event_source import (
    AuditedEventSource,
    load_audited_event_source,
)
from football_analytics.ingestion.audited_roster import _store_source, run_roster_batch
from football_analytics.ingestion.catalog import ingest_catalog
from football_analytics.ingestion.goal_score_evidence import build_goal_score_evidence
from football_analytics.ingestion.match_score_batch import verify_match_scores
from football_analytics.ingestion.matches import persist_matches
from football_analytics.ingestion.score_reconciliation import reconcile_match_score, shootout_score
from football_analytics.ingestion.teams import persist_teams
from football_analytics.integrations.statsbomb.client import StatsBombClient
from football_analytics.integrations.statsbomb.dribbles import normalize_dribbles
from football_analytics.integrations.statsbomb.event_relations import normalize_event_relations
from football_analytics.integrations.statsbomb.events import normalize_events
from football_analytics.integrations.statsbomb.matches import normalize_matches
from football_analytics.integrations.statsbomb.period_clock import normalize_period_clock
from football_analytics.integrations.statsbomb.shots import normalize_shots
from football_analytics.integrations.statsbomb.teams import normalize_teams


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database-url", required=True)
    parser.add_argument("--audit-dir", required=True, type=Path)
    parser.add_argument("--competition", required=True, type=int)
    parser.add_argument("--season", required=True, type=int)
    parser.add_argument("--expected-matches", required=True, type=int)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    root = args.audit_dir
    manifest = json.loads((root / "downloads.json").read_bytes())
    index = f"matches/{args.competition}/{args.season}.json"
    catalog_body = (root / "sources/competitions.json").read_bytes()
    match_body = (root / "sources" / index).read_bytes()
    for body, entry in (
        (catalog_body, manifest["competitions"]),
        (match_body, manifest["catalogue"]),
    ):
        if len(body) != entry["bytes"] or hashlib.sha256(body).hexdigest() != entry["sha256"]:
            raise ValueError("Catalogue differs from audit manifest")
    payload = json.loads(match_body)
    matches = normalize_matches(payload)
    ids = [int(match.external_match_id) for match in matches]
    if len(ids) != args.expected_matches or len(payload) != len(ids):
        raise ValueError("Unexpected competition coverage or duplicate match IDs")
    if any(
        (m.external_competition_id, m.external_season_id)
        != (str(args.competition), str(args.season))
        for m in matches
    ):
        raise ValueError("Matches returned for a different edition")
    engine = create_engine(args.database_url)
    try:
        prepared = run_roster_batch(engine, audit_dir=root, match_ids=ids)
        (root / "roster-preflight.json").write_text(json.dumps(prepared, indent=2))
        if prepared["failed"]:
            raise ValueError("Roster preflight failed")
        coverage = []
        for match, mid in zip(matches, ids, strict=True):
            source = load_audited_event_source(root, match_id=mid)
            raw = json.loads(source.body)
            events = normalize_events(raw, match_id=mid)
            shots = normalize_shots(raw, match_id=mid)
            playing_shots = [shot for shot in shots if shot.period != 5]
            teams = (match.external_home_team_id, match.external_away_team_id)
            evidence = build_goal_score_evidence(
                events,
                shots,
                normalize_event_relations(raw, match_id=mid),
                provider="statsbomb",
                match_id=str(mid),
                team_ids=teams,
                events_sha256=source.sha256,
            )
            score = reconcile_match_score(evidence, match)
            if score.status != "matched":
                raise ValueError(f"Score requires review for match {mid}: {score.issues}")
            coverage.append(
                {
                    "match_id": mid,
                    "stage": match.stage,
                    "shootout_home_away": shootout_score(shots, *teams),
                    "shots": len(playing_shots),
                    "shots_with_xg": sum(shot.statsbomb_xg is not None for shot in playing_shots),
                    "shots_with_z": sum(
                        len(e["shot"].get("end_location") or ()) == 3
                        for e in raw
                        if e["type"]["name"] == "Shot" and e["period"] != 5
                    ),
                    "dribbles": sum(e.period != 5 for e in normalize_dribbles(raw, match_id=mid)),
                    "playing_periods": [p.period for p in normalize_period_clock(raw)],
                }
            )
        (root / "coverage.json").write_text(json.dumps(coverage, indent=2))
        print(f"Validated {len(ids)} matches", flush=True)
        if not args.apply:
            return
        with httpx.Client(
            base_url=manifest["competitions"]["url"].rsplit("/", 1)[0] + "/",
            transport=httpx.MockTransport(lambda _: httpx.Response(200, content=catalog_body)),
        ) as client:
            run_id = ingest_catalog(
                engine, StatsBombClient(client), str(args.competition), str(args.season)
            )
        with engine.begin() as connection:
            source = AuditedEventSource(
                0, match_body, manifest["catalogue"]["url"], manifest["catalogue"]["sha256"]
            )
            _store_source(connection, source, run_id)
            persist_teams(connection, normalize_teams(payload))
            persist_matches(connection, matches)
        report = run_roster_batch(engine, audit_dir=root, match_ids=ids, apply=True)
        (root / "roster-import.json").write_text(json.dumps(report, indent=2, default=str))
        if report["failed"]:
            raise ValueError("Some rosters could not be imported; see roster-import.json")
        with engine.connect() as connection:
            scores = verify_match_scores(connection, ids)
        (root / "score-report.json").write_text(scores.model_dump_json(indent=2))
        if scores.success_count != len(ids):
            raise ValueError("Score verification did not approve every match")
        print(f"Imported and reconciled {len(ids)} matches")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
