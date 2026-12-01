"""Audit saved match exports against their index and an independent score report."""

import argparse
import json
from collections import Counter
from hashlib import sha256
from pathlib import Path

from football_analytics.analytics.catalogue import CATALOGUE_VERSION, METRICS
from football_analytics.analytics.match_export import MatchExport
from football_analytics.analytics.match_export_batch import ExportedItem, ExportIndex
from football_analytics.ingestion.match_score_batch import MatchScoreBatchResult


def validate(
    index_path: Path, score_path: Path, sources: Path, expected_matches: int
) -> dict[str, object]:
    index_bytes = index_path.read_bytes()
    index = ExportIndex.model_validate_json(index_bytes)
    score_bytes = score_path.read_bytes()
    score_batch = MatchScoreBatchResult.model_validate_json(score_bytes)
    score_by_match = {item.match_id: item for item in score_batch.items}
    definitions = tuple(metric for metric in METRICS if metric.execution_available)
    if index.catalogue_version != CATALOGUE_VERSION:
        raise ValueError("Index catalogue differs from the current catalogue")
    expected_ids = set(index.requested_match_ids)
    if len(expected_ids) != expected_matches:
        raise ValueError("Index match count differs from expected tournament coverage")
    if (
        tuple(score_by_match) != score_batch.requested_match_ids
        or len(score_batch.items) != len(score_by_match)
        or set(score_by_match) != expected_ids
    ):
        raise ValueError("Score report does not cover exactly the indexed matches")
    expected_files = {f"{match_id}.json" for match_id in expected_ids}
    unexpected_files = sorted(
        path.name
        for path in index_path.parent.glob("*.json")
        if path.stem.isdecimal() and path.name not in expected_files
    )

    coverage: Counter[str] = Counter()
    structured: Counter[str] = Counter()
    results = []
    for item in index.items:
        try:
            if not isinstance(item, ExportedItem):
                raise ValueError(f"Export failed: {item.error}")
            raw = (index_path.parent / item.file).read_bytes()
            if len(raw) != item.bytes or sha256(raw).hexdigest() != item.sha256:
                raise ValueError("File size or SHA-256 differs from index")
            export = MatchExport.model_validate_json(raw)
            statuses = Counter(result.status for result in export.structured)
            if (
                export.match_id != item.match_id
                or export.export_id != item.export_id
                or export.source != item.source
                or export.catalogue_version != index.catalogue_version
                or export.definitions != definitions
                or tuple(team.team_name for team in export.entities) != item.team_names
                or len(export.definitions) != item.metric_definitions
                or len(export.player_metrics.rows) != item.player_rows
                or statuses != Counter(item.structured_statuses)
            ):
                raise ValueError("Export metadata differs from index")
            events_bytes = (sources / "events" / item.file).read_bytes()
            if sha256(events_bytes).hexdigest() != export.source.events_sha256:
                raise ValueError("Audited events SHA-256 differs from export")
            lineup_bytes = (sources / "lineups" / item.file).read_bytes()
            if sha256(lineup_bytes).hexdigest() != export.source.lineups_sha256:
                raise ValueError("Audited lineups SHA-256 differs from export")
            raw_shots: Counter[tuple[str, bool]] = Counter(
                (str(event["team"]["id"]), event["shot"].get("statsbomb_xg") is not None)
                for event in json.loads(events_bytes)
                if event["period"] in (1, 2, 3, 4) and event["type"]["name"] == "Shot"
            )

            score_item = score_by_match[item.match_id]
            if score_item.status != "success" or score_item.report is None:
                raise ValueError("Score reconciliation requires review")
            score = score_item.report
            if (
                score["events_sha256"] != export.source.events_sha256
                or score["match_id"] != item.match_id
                or score["status"] != "matched"
                or not score["sql_goal_evidence_verified"]
                or not score["core_score_verified"]
            ):
                raise ValueError("Score evidence differs from export source or is unverified")
            expected_goals = {
                team["external_team_id"]: team["shot_goals"]
                for team in score["reconciliation"]["evidence"]["teams"]
            }
            actual_goals = {}
            for row in export.team_metrics.rows:
                values = {value.metric_id: value for value in row.values}
                actual_goals[row.team_id] = values["shots.goals"].value
                with_xg = raw_shots[row.team_id, True]
                missing_xg = raw_shots[row.team_id, False]
                if (
                    values["shots.total"].value != with_xg + missing_xg
                    or values["shots.with_xg"].value != with_xg
                    or values["shots.missing_xg"].value != missing_xg
                ):
                    raise ValueError(f"Shot xG coverage differs from source for team {row.team_id}")
            if actual_goals != expected_goals:
                raise ValueError("Shot goals differ from independent score evidence")
            metric_statuses = Counter(
                value.status
                for result in (export.team_metrics, export.player_metrics)
                for row in result.rows
                for value in row.values
            )
            coverage.update(metric_statuses)
            structured.update(statuses)
            results.append(
                {
                    "match_id": item.match_id,
                    "status": "passed",
                    "export_version": export.export_version,
                    "metric_statuses": dict(metric_statuses),
                    "structured_statuses": dict(statuses),
                    "score": score["teams"],
                    "events_payload_id": str(export.source.events_payload_id),
                    "score_events_payload_id": score["events_payload_id"],
                    "structured_issues": [
                        {
                            "resource": result.query.resource_id,
                            "team_id": result.query.team_id,
                            "status": result.status,
                            "reasons": result.reasons,
                        }
                        for result in export.structured
                        if result.status != "available"
                    ],
                }
            )
        except (ValueError, OSError, KeyError, TypeError) as exc:
            results.append({"match_id": item.match_id, "status": "failed", "error": str(exc)})

    return {
        "index_sha256": sha256(index_bytes).hexdigest(),
        "score_report_sha256": sha256(score_bytes).hexdigest(),
        "index_version": index.index_version,
        "catalogue_version": index.catalogue_version,
        "matches": len(results),
        "unexpected_match_files": unexpected_files,
        "passed": sum(item["status"] == "passed" for item in results),
        "metric_statuses": dict(coverage),
        "structured_statuses": dict(structured),
        "items": results,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path)
    parser.add_argument("score_report", type=Path)
    parser.add_argument("--sources", required=True, type=Path)
    parser.add_argument("--expected-matches", required=True, type=int)
    args = parser.parse_args()
    report = validate(args.index, args.score_report, args.sources, args.expected_matches)
    print(json.dumps(report, indent=2))
    if report["passed"] != report["matches"] or report["unexpected_match_files"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
