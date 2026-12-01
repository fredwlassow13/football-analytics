import hashlib
import json
import os
from unittest.mock import patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from test_analytics_executor import match_data

from football_analytics.ingestion.lineups import persist_lineups
from football_analytics.ingestion.match_participation import reconstruct_match_participation
from football_analytics.ingestion.participation_storage import (
    get_or_create_calculation,
    persist_participation_results,
)
from football_analytics.ingestion.players import persist_players
from football_analytics.ingestion.teams import persist_teams
from football_analytics.integrations.base import Player, Team
from football_analytics.integrations.statsbomb.lineups import normalize_lineups
from football_analytics.integrations.statsbomb.period_clock import normalize_period_clock
from football_analytics.integrations.statsbomb.starting_xi import normalize_starting_xi
from football_analytics.main import app
from football_analytics.modules.matches import analysis_service


def store_source(connection, match_id, run_id, kind, payload):
    body = json.dumps(payload)
    return connection.execute(
        text("""
            INSERT INTO raw.provider_payloads
                (id, provider, endpoint, payload, raw_body, sha256, ingestion_run_id)
            VALUES (:id, 'statsbomb', :endpoint, CAST(:payload AS jsonb), :body, :sha256, :run)
            RETURNING id
        """),
        {
            "id": uuid4(),
            "endpoint": f"https://example.test/data/{kind}/{match_id}.json",
            "payload": body,
            "body": body,
            "sha256": hashlib.sha256(body.encode()).hexdigest(),
            "run": run_id,
        },
    ).scalar_one()


def store_calculation(connection, match_uuid, match_id, run_id, ids, events, lineups):
    calculation_id, _ = get_or_create_calculation(
        connection, match_uuid, ids["lineups"], ids["events"], run_id
    )
    players = reconstruct_match_participation(lineups, events, match_id)
    duration = normalize_period_clock(events)[-1].end_elapsed_ms
    persist_participation_results(connection, calculation_id, players, duration)


def seed_match(connection, match_id, events, lineups):
    match_uuid, competition, season, run_id = (uuid4() for _ in range(4))
    persist_teams(
        connection,
        [
            Team(
                provider="statsbomb", external_team_id=str(team["team_id"]), name=team["team_name"]
            )
            for team in lineups
        ],
    )
    persist_players(
        connection,
        [
            Player(
                provider="statsbomb",
                external_player_id=str(player["player_id"]),
                name=player["player_name"],
            )
            for team in lineups
            for player in team["lineup"]
        ],
    )
    parameters = {
        "match": match_uuid,
        "mapping": uuid4(),
        "external_id": str(match_id),
        "competition": competition,
        "season": season,
        "home": str(lineups[0]["team_id"]),
        "away": str(lineups[1]["team_id"]),
        "run": run_id,
    }
    for statement in (
        """INSERT INTO core.competitions (id, name, country_name, gender)
           VALUES (:competition, 'API Test', 'International', 'male')""",
        """INSERT INTO core.seasons (id, competition_id, name)
           VALUES (:season, :competition, 'API Test')""",
        """INSERT INTO core.matches (id, season_id, home_team_id, away_team_id, match_date)
           VALUES (:match, :season,
                   (SELECT team_id FROM core.external_id_mappings
                    WHERE provider='statsbomb' AND entity_type='team' AND external_id=:home),
                   (SELECT team_id FROM core.external_id_mappings
                    WHERE provider='statsbomb' AND entity_type='team' AND external_id=:away),
                   DATE '2022-12-18')""",
        """INSERT INTO core.external_id_mappings (id, provider, entity_type, external_id, match_id)
           VALUES (:mapping, 'statsbomb', 'match', :external_id, :match)""",
        """INSERT INTO raw.ingestion_runs (id, provider, pipeline_name, status)
           VALUES (:run, 'statsbomb', 'analysis_test', 'success')""",
    ):
        connection.execute(text(statement), parameters)
    persist_lineups(connection, normalize_lineups(lineups, match_id, normalize_starting_xi(events)))
    ids = {
        "events": store_source(connection, match_id, run_id, "events", events),
        "lineups": store_source(connection, match_id, run_id, "lineups", lineups),
    }
    store_calculation(connection, match_uuid, match_id, run_id, ids, events, lineups)
    return match_uuid, run_id, ids


def test_analysis_filters_evidence_and_cache_invalidation():
    database_url = os.environ.get("TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("Set TEST_DATABASE_URL to run PostgreSQL tests")

    _, events, lineups = match_data()
    offset = 9_800_000_000
    for team in lineups:
        team["team_name"] = f"API team {team['team_id']}"
        team["team_id"] += offset
        for player in team["lineup"]:
            player["player_id"] += offset
    for event in events:
        if "team" in event:
            event["team"]["id"] += offset
        if "player" in event:
            event["player"]["id"] += offset
        for starter in event.get("tactics", {}).get("lineup", []):
            starter["player"]["id"] += offset
    for event in events[:2]:
        event["tactics"]["formation"] = 442
        for index, starter in enumerate(event["tactics"]["lineup"]):
            starter["position"] = (
                {"id": 1, "name": "Goalkeeper"} if index == 0 else {"id": 2, "name": "Right Back"}
            )
    pass_event = events[2]
    pass_event["id"] = str(uuid4())
    pass_event["location"] = [35, 25]
    pass_event["pass"] = {"recipient": {"id": offset + 102}, "end_location": [45, 25]}
    shot = events[3]
    shot["location"] = [105, 40]
    shot["shot"]["end_location"] = [120, 40]
    events[-1]["location"] = [108, 40]
    events[-1]["shot"]["end_location"] = [120, 40]

    unclassified_id = str(uuid4())
    events.append(
        {
            "id": unclassified_id,
            "index": 8,
            "period": 1,
            "timestamp": "00:03:00.000",
            "type": {"name": "Error"},
            "team": {"id": offset + 1},
            "player": {"id": offset + 103},
            "location": [30, 40],
        }
    )
    match_id = uuid4().int
    engine = create_engine(database_url)
    try:
        with engine.begin() as connection:
            match_uuid, run_id, ids = seed_match(connection, match_id, events, lineups)

        with (
            patch(
                "football_analytics.modules.matches.analysis_router.get_engine", return_value=engine
            ),
            patch.object(
                analysis_service, "execute_query", wraps=analysis_service.execute_query
            ) as run_summary,
            patch("football_analytics.modules.matches.router.get_engine", return_value=engine),
            patch("football_analytics.modules.matches.team_study.get_engine", return_value=engine),
            TestClient(app) as client,
        ):
            assert client.get("/").status_code == 200
            assert "Mesa Tática" in client.get("/mesa-tatica/").text
            lookup = client.get("/api/v1/matches", params={"statsbomb_id": match_id})
            match = lookup.json()["items"][0]
            assert match["id"] == str(match_uuid)
            assert match["home_statsbomb_team_id"] == str(offset + 1)
            assert match["away_statsbomb_team_id"] == str(offset + 2)
            assert client.get(f"/api/v1/matches/{match_uuid}").json() == match
            path = f"/api/v1/matches/{match_uuid}/analysis"
            assert client.get(f"/api/v1/matches/{uuid4()}/analysis/events").status_code == 404
            context = client.get(f"{path}/context").json()
            assert context["source"]["available_periods"] == [1, 2]
            assert len(context["entities"]) == 2
            assert run_summary.call_count == 0
            seasons = client.get("/api/v1/matches/seasons").json()
            assert any(item["season_id"] == match["season_id"] for item in seasons)
            assert match["competition_name"] == "API Test"
            assert match["stage"] is None
            assert match["shootout"] is None
            ranking = client.get(f"/api/v1/seasons/{match['season_id']}/dribbles").json()
            assert ranking["matches"] == ranking["covered_matches"] == 1
            assert {team["covered_matches"] for team in ranking["teams"]} == {1}
            for row in ranking["teams"]:
                assert row["points"][0]["attempted"] == row["points"][0]["completed"] == 0
                assert row["points"][0]["match_id"] == str(match_uuid)
                assert row["points"][0]["elapsed_ms"] == 5_400_000
            attack = client.get(f"/api/v1/seasons/{match['season_id']}/attack")
            assert attack.status_code == 200, attack.text
            assert attack.json()["covered_matches"] == 1
            attack_rows = {row["team_id"]: row["points"][0] for row in attack.json()["teams"]}
            home_attack = attack_rows[match["home_team_id"]]
            away_attack = attack_rows[match["away_team_id"]]
            assert (home_attack["shots"], home_attack["on_target"], home_attack["xg"]) == (
                1,
                1,
                "0.25",
            )
            assert away_attack["shots"] == away_attack["shots_with_xg"] == 0
            assert away_attack["xg"] == "0"
            response = client.get(
                f"{path}/summary", params={"player_id": offset + 101, "period": 1}
            )
            assert response.status_code == 200, response.text
            row = response.json()["rows"][0]
            metrics = {item["metric_id"]: item for item in row["values"]}
            assert metrics["passes.attempted"]["value"] == 1
            assert metrics["shots.total"]["value"] == 0
            response = client.get(
                f"{path}/summary", params={"player_id": offset + 112, "period": 1}
            )
            assert response.status_code == 200, response.text
            unknown = response.json()["rows"][0]["values"]
            assert next(v for v in unknown if v["metric_id"] == "shots.total")["value"] is None
            assert run_summary.call_count == 1

            response = client.get(f"{path}/events", params={"event_type": "Shot", "limit": 1})
            assert response.status_code == 200, response.text
            payload = response.json()
            assert payload["total"] == 1
            evolution = client.get(
                f"{path}/xg-evolution", params={"player_id": offset + 101, "period": 2}
            )
            assert evolution.status_code == 200, evolution.text
            assert evolution.json()["series"][0]["points"][0]["xg_available"] == "0.25"
            assert evolution.json()["scope"]["periods"] == [2]
            assert payload["items"][0]["shot"]["statsbomb_xg"] == 0.25
            assert payload["items"][0]["elapsed_ms"] == 2_820_000
            assert client.get(f"{path}/events", params={"period": 3}).status_code == 422
            assert client.get(f"{path}/events?period=1&period=1").status_code == 422
            mismatch = client.get(
                f"{path}/events", params={"team_id": offset + 2, "player_id": offset + 101}
            )
            assert mismatch.status_code == 422
            edge = client.get(f"{path}/pass-network", params={"player_id": offset + 102})
            assert edge.status_code == 200, edge.text
            connection = edge.json()["data"]["connections"][0]
            assert connection["external_event_ids"] == [pass_event["id"]]
            event = client.get(f"{path}/events", params={"event_id": pass_event["id"]}).json()
            assert event["total"] == 1

            for kind, count in (("pass", 1), ("activity", 2)):
                response = client.get(
                    f"{path}/heatmap",
                    params={"player_id": offset + 101, "columns": 4, "rows": 2, "kind": kind},
                )
                assert response.status_code == 200, response.text
                grid = response.json()["result"]["data"]
                assert grid["located_count"] == count
                assert len(grid["cells"]) == 8
            response = client.get(f"{path}/heatmap", params={"player_id": offset + 102})
            assert response.json()["result"]["status"] == "available"
            assert response.json()["result"]["data"]["located_count"] == 0
            response = client.get(f"{path}/heatmap", params={"player_id": offset + 112})
            assert response.json()["result"]["status"] == "unknown"
            assert response.json()["result"]["data"] is None

            response = client.get(f"{path}/heatmap", params={"player_id": offset + 103})
            assert response.json()["result"]["status"] == "review"
            assert response.json()["result"]["data"] is None
            assert response.json()["result"]["unclassified_event_ids"] == [unclassified_id]

            # A new hash invalidates the warm summary and requires matching participation evidence.
            shot["shot"]["statsbomb_xg"] = 0.4
            with engine.begin() as connection:
                ids["events"] = store_source(connection, match_id, run_id, "events", events)
            assert client.get(f"{path}/summary").status_code == 409
            with engine.begin() as connection:
                store_calculation(connection, match_uuid, match_id, run_id, ids, events, lineups)
            response = client.get(
                f"{path}/summary", params={"player_id": offset + 101, "period": 1}
            )
            assert response.status_code == 200, response.text
            assert response.json()["source"]["events_payload_id"] == str(ids["events"])
            assert run_summary.call_count == 2
            limited = client.get(f"{path}/summary", params={"view": "overview"}).json()
            assert {value["metric_id"] for value in limited["rows"][0]["values"]} == {
                "shots.total",
                "shots.shots_on_target",
                "shots.xg",
                "shots.xg_available",
                "passes.completion_pct",
            }
    finally:
        engine.dispose()
