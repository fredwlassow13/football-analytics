"""Season-level team studies over verified match source snapshots."""

from collections import Counter, defaultdict
from collections.abc import Callable, Mapping
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import Connection, text

from football_analytics.analytics.executor import load_bound_query_sources, load_source_binding
from football_analytics.infrastructure.database import get_engine
from football_analytics.ingestion.stored_match_sources import MatchSourcesUnavailable
from football_analytics.ingestion.team_shot_statistics import aggregate_team_shots
from football_analytics.ingestion.team_shot_xg_statistics import aggregate_team_shot_xg
from football_analytics.integrations.base import ProviderUnavailable
from football_analytics.integrations.statsbomb.dribbles import normalize_dribbles
from football_analytics.integrations.statsbomb.period_clock import normalize_period_clock
from football_analytics.integrations.statsbomb.shots import normalize_shots
from football_analytics.modules.matches.analysis_service import AnalysisCache, CacheIdentity
from football_analytics.modules.matches.router import MATCH_DETAILS_SQL, display_match

router = APIRouter(prefix="/api/v1/seasons", tags=["team study"])


class StudyMatch(BaseModel):
    match_id: UUID
    date: str
    opponent: str
    elapsed_ms: int | None = None


class DribbleMatch(StudyMatch):
    attempted: int | None = None
    completed: int | None = None


class AttackMatch(StudyMatch):
    shots: int | None = None
    on_target: int | None = None
    xg: Decimal | None = None
    shots_with_xg: int | None = None


class TeamStudy[Point: StudyMatch](BaseModel):
    team_id: UUID
    name: str
    badge_url: str | None
    scheduled_matches: int
    covered_matches: int
    points: list[Point]


class SeasonStudy[Point: StudyMatch](BaseModel):
    season_id: UUID
    matches: int
    covered_matches: int
    teams: list[TeamStudy[Point]]


_counts = AnalysisCache[CacheIdentity, tuple[int, Counter[str], Counter[str]]](128)


def dribble_counts(
    connection: Connection,
    identity: CacheIdentity,
    playing_teams: set[str],
) -> dict[str, dict[str, int]]:
    def build() -> tuple[int, Counter[str], Counter[str]]:
        source, events, _ = load_bound_query_sources(
            connection, identity.match_id, identity.binding
        )
        attempted: Counter[str] = Counter()
        completed: Counter[str] = Counter()
        for dribble in normalize_dribbles(events, match_id=identity.match_id):
            if dribble.period not in source.available_periods:
                continue
            team = dribble.external_team_id
            if team is None or team not in playing_teams:
                raise ValueError("Dribble team differs from the match")
            attempted[team] += 1
            completed[team] += dribble.outcome == "complete"
        return normalize_period_clock(events)[-1].end_elapsed_ms, attempted, completed

    elapsed, attempted, completed = _counts.get(identity, build)
    return {
        team: {"elapsed_ms": elapsed, "attempted": attempted[team], "completed": completed[team]}
        for team in playing_teams
    }


_attack = AnalysisCache[CacheIdentity, dict[str, dict[str, int | Decimal | None]]](128)


def attack_counts(
    connection: Connection,
    identity: CacheIdentity,
    playing_teams: set[str],
) -> dict[str, dict[str, int | Decimal | None]]:
    def build() -> dict[str, dict[str, int | Decimal | None]]:
        source, events, _ = load_bound_query_sources(
            connection, identity.match_id, identity.binding
        )
        shots = [
            shot
            for shot in normalize_shots(events, match_id=identity.match_id)
            if shot.period in source.available_periods
        ]
        if any(shot.external_team_id not in playing_teams for shot in shots):
            raise ValueError("Shot team differs from the match")
        counts = {row.external_team_id: row for row in aggregate_team_shots(shots)}
        xg = {row.external_team_id: row.overall for row in aggregate_team_shot_xg(shots)}
        elapsed = normalize_period_clock(events)[-1].end_elapsed_ms
        return {
            team: {
                "elapsed_ms": elapsed,
                "shots": counts[team].shots if team in counts else 0,
                "on_target": counts[team].shots_on_target if team in counts else 0,
                "xg": xg[team].xg_total if team in xg else Decimal(0),
                "shots_with_xg": xg[team].shots_with_xg if team in xg else 0,
            }
            for team in playing_teams
        }

    return _attack.get(identity, build)


def season_study[Point: StudyMatch](
    season_id: UUID,
    point_type: type[Point],
    calculate: Callable[
        [Connection, CacheIdentity, set[str]], Mapping[str, Mapping[str, int | Decimal | None]]
    ],
) -> SeasonStudy[Point]:
    engine = get_engine()
    with engine.connect().execution_options(isolation_level="REPEATABLE READ") as connection:
        with connection.begin():
            connection.execute(text("SET TRANSACTION READ ONLY"))
            if not connection.execute(
                text("SELECT 1 FROM core.seasons WHERE id=:id"), {"id": season_id}
            ).scalar_one_or_none():
                raise HTTPException(status_code=404, detail="Season not found")
            matches = [
                display_match(dict(row))
                for row in connection.execute(
                    text(f"""{MATCH_DETAILS_SQL}
                        WHERE m.season_id=:id ORDER BY m.match_date, m.id"""),
                    {"id": season_id},
                ).mappings()
            ]
            points: dict[UUID, list[Point]] = defaultdict(list)
            names: dict[UUID, tuple[str, str | None]] = {}
            coverage = 0
            for match in matches:
                ids = (match.home_statsbomb_team_id, match.away_statsbomb_team_id)
                totals = None
                if match.statsbomb_match_id and ids[0] and ids[1]:
                    mid = int(match.statsbomb_match_id)
                    try:
                        binding = load_source_binding(connection, mid)
                        totals = calculate(
                            connection,
                            CacheIdentity(engine, mid, binding),
                            {
                                ids[0],
                                ids[1],
                            },
                        )
                        coverage += 1
                    except (MatchSourcesUnavailable, ProviderUnavailable, ValueError):
                        # Missing or unverified sources remain distinguishable from observed zeros.
                        pass
                sides = (
                    (
                        match.home_team_id,
                        match.home_team_display_name or match.home_team_name,
                        match.home_badge_url,
                        ids[0],
                    ),
                    (
                        match.away_team_id,
                        match.away_team_display_name or match.away_team_name,
                        match.away_badge_url,
                        ids[1],
                    ),
                )
                for side, (team, name, badge, external_id) in enumerate(sides):
                    names[team] = name, badge
                    values = totals.get(external_id, {}) if totals and external_id else {}
                    point = point_type.model_validate(
                        {
                            "match_id": match.id,
                            "date": match.match_date.isoformat(),
                            "opponent": sides[1 - side][1],
                            **values,
                        }
                    )
                    points[team].append(point)
    return SeasonStudy[Point](
        season_id=season_id,
        matches=len(matches),
        covered_matches=coverage,
        teams=[
            TeamStudy[Point](
                team_id=team,
                name=names[team][0],
                badge_url=names[team][1],
                scheduled_matches=len(values),
                covered_matches=sum(v.elapsed_ms is not None for v in values),
                points=values,
            )
            for team, values in sorted(points.items(), key=lambda item: names[item[0]][0])
        ],
    )


@router.get("/{season_id}/dribbles")
def season_dribbles(season_id: UUID) -> SeasonStudy[DribbleMatch]:
    return season_study(season_id, DribbleMatch, dribble_counts)


@router.get("/{season_id}/attack")
def season_attack(season_id: UUID) -> SeasonStudy[AttackMatch]:
    return season_study(season_id, AttackMatch, attack_counts)
