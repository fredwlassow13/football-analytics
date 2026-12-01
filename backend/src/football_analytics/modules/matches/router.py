from datetime import date, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import text

from football_analytics.infrastructure.database import get_engine
from football_analytics.modules.matches.metadata import TEAM_PRESENTATION, Shootout

router = APIRouter(
    prefix="/api/v1/matches",
    tags=["matches"],
)


class MatchResponse(BaseModel):
    id: UUID
    season_id: UUID
    competition_id: UUID
    competition_name: str
    season_name: str
    stage: str | None = None
    shootout: Shootout | None = None
    home_team_display_name: str | None = None
    away_team_display_name: str | None = None
    home_badge_url: str | None = None
    away_badge_url: str | None = None
    statsbomb_match_id: str | None = None
    home_team_id: UUID
    home_team_name: str
    home_statsbomb_team_id: str | None = None
    away_team_id: UUID
    away_team_name: str
    away_statsbomb_team_id: str | None = None
    match_date: date
    kickoff_at: datetime | None
    home_score: int | None
    away_score: int | None


class MatchPage(BaseModel):
    items: list[MatchResponse]
    total: int
    limit: int
    offset: int


MATCH_DETAILS_SQL = """
SELECT
    m.id,
    m.season_id,
    c.id AS competition_id,
    c.name AS competition_name,
    s.name AS season_name,
    (SELECT min(mapping.external_id)
     FROM core.external_id_mappings AS mapping
     WHERE mapping.match_id = m.id
       AND mapping.provider = 'statsbomb' AND mapping.entity_type = 'match'
     HAVING count(*) = 1) AS statsbomb_match_id,
    m.home_team_id,
    home.name AS home_team_name,
    m.away_team_id,
    away.name AS away_team_name,
    (SELECT min(mapping.external_id)
     FROM core.external_id_mappings AS mapping
     WHERE mapping.team_id = m.home_team_id
       AND mapping.provider = 'statsbomb' AND mapping.entity_type = 'team'
     HAVING count(*) = 1) AS home_statsbomb_team_id,
    (SELECT min(mapping.external_id)
     FROM core.external_id_mappings AS mapping
     WHERE mapping.team_id = m.away_team_id
       AND mapping.provider = 'statsbomb' AND mapping.entity_type = 'team'
     HAVING count(*) = 1) AS away_statsbomb_team_id,
    m.match_date,
    m.kickoff_at,
    m.home_score,
    m.away_score,
    m.stage,
    m.home_shootout,
    m.away_shootout
FROM core.matches AS m
JOIN core.seasons AS s ON s.id = m.season_id
JOIN core.competitions AS c ON c.id = s.competition_id
JOIN core.teams AS home
    ON home.id = m.home_team_id
JOIN core.teams AS away
    ON away.id = m.away_team_id
"""


def display_match(row: dict[str, object]) -> MatchResponse:
    match = MatchResponse.model_validate(row)
    if row["home_shootout"] is not None:
        match.shootout = Shootout.model_validate(
            {"home": row["home_shootout"], "away": row["away_shootout"]}
        )
    home = TEAM_PRESENTATION.get(match.home_statsbomb_team_id or "")
    away = TEAM_PRESENTATION.get(match.away_statsbomb_team_id or "")
    if home is not None:
        match.home_team_display_name = home.name
        match.home_badge_url = home.badge_url
    if away is not None:
        match.away_team_display_name = away.name
        match.away_badge_url = away.badge_url
    return match


@router.get("", response_model=MatchPage)
def list_matches(
    season_id: UUID | None = None,
    statsbomb_id: Annotated[int | None, Query(gt=0)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
    preferred: bool = False,
) -> MatchPage:
    conditions = []
    parameters: dict[str, object] = {
        "limit": limit,
        "offset": offset,
    }

    if season_id is not None:
        conditions.append("m.season_id = :season_id")
        parameters["season_id"] = season_id

    if statsbomb_id is not None:
        conditions.append("""EXISTS (
            SELECT 1 FROM core.external_id_mappings AS mapping
            WHERE mapping.match_id = m.id AND mapping.provider = 'statsbomb'
                AND mapping.entity_type = 'match' AND mapping.external_id = :statsbomb_id
        )""")
        parameters["statsbomb_id"] = str(statsbomb_id)
    filters = "WHERE " + " AND ".join(conditions) if conditions else ""

    order = "m.match_date, m.id"
    if preferred:
        # Keep existing unqualified study links opening the original pilot match.
        parameters["preferred_id"] = "3869685"
        order = """CASE WHEN EXISTS (
            SELECT 1 FROM core.external_id_mappings AS mapping
            WHERE mapping.match_id = m.id AND mapping.provider = 'statsbomb'
                AND mapping.entity_type = 'match' AND mapping.external_id = :preferred_id
        ) THEN 0 ELSE 1 END, m.match_date, m.id"""

    with get_engine().connect() as connection:
        total: int = connection.execute(
            text(f"""
                SELECT count(*)
                FROM core.matches AS m
                {filters}
            """),
            parameters,
        ).scalar_one()

        rows = connection.execute(
            text(f"""
                {MATCH_DETAILS_SQL}
                {filters}
                ORDER BY {order}
                LIMIT :limit
                OFFSET :offset
            """),
            parameters,
        ).mappings()

        return MatchPage(
            items=[display_match(dict(row)) for row in rows],
            total=total,
            limit=limit,
            offset=offset,
        )


class MatchSeason(BaseModel):
    competition_id: UUID
    competition_name: str
    season_id: UUID
    season_name: str


@router.get("/seasons", response_model=list[MatchSeason])
def match_seasons() -> list[MatchSeason]:
    with get_engine().connect() as connection:
        rows = connection.execute(
            text("""
            SELECT c.id AS competition_id, c.name AS competition_name,
                   s.id AS season_id, s.name AS season_name
            FROM core.seasons s JOIN core.competitions c ON c.id = s.competition_id
            WHERE EXISTS (SELECT 1 FROM core.matches m WHERE m.season_id = s.id)
            ORDER BY c.name, s.name DESC, s.id
        """)
        ).mappings()
        return [MatchSeason.model_validate(dict(row)) for row in rows]


@router.get("/{match_id}", response_model=MatchResponse)
def get_match(match_id: UUID) -> MatchResponse:
    with get_engine().connect() as connection:
        row = (
            connection.execute(
                text(f"{MATCH_DETAILS_SQL} WHERE m.id = :match_id"),
                {"match_id": match_id},
            )
            .mappings()
            .one_or_none()
        )
    if row is None:
        raise HTTPException(status_code=404, detail="Match not found")
    return display_match(dict(row))
