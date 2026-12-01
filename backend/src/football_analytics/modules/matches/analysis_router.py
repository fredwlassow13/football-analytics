"""Read-only match analysis over the sources already stored in PostgreSQL."""

import logging
from collections.abc import Iterator
from dataclasses import dataclass
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import Connection, text

from football_analytics.analytics.catalogue import CATALOGUE_VERSION
from football_analytics.analytics.contracts import Contract, ResultRow, SourceReference
from football_analytics.analytics.executor import load_source_binding
from football_analytics.analytics.match_export import ExportTeam
from football_analytics.analytics.structured_contracts import (
    MapOptions,
    NetworkData,
    StructuredQuery,
    StructuredResult,
)
from football_analytics.infrastructure.database import get_engine
from football_analytics.ingestion.defensive_map import DefensiveMapGroup
from football_analytics.ingestion.stored_match_sources import MatchSourcesUnavailable
from football_analytics.ingestion.window_pass_network import WindowPassNetwork
from football_analytics.integrations.base import ProviderUnavailable
from football_analytics.integrations.statsbomb.period_clock import PeriodBoundary
from football_analytics.modules.matches.analysis_service import (
    ANALYSIS_VERSION,
    AnalysisEvent,
    CacheIdentity,
    GoalkeeperPair,
    HeatmapKind,
    HeatmapResult,
    MatchContext,
    MetricGroup,
    Presence,
    ScopePeriods,
    SummaryView,
    get_events,
    get_goalkeeper_pairs,
    get_heatmap,
    get_match_context,
    get_network,
    get_structured,
    get_summary,
    get_window_networks,
)

router = APIRouter(prefix="/api/v1/matches/{match_id}/analysis", tags=["match analysis"])
logger = logging.getLogger(__name__)


class AnalysisScope(Contract):
    team_id: str | None
    player_id: str | None
    periods: ScopePeriods


class AnalysisResponse(Contract):
    analysis_version: str = ANALYSIS_VERSION
    catalogue_version: str = CATALOGUE_VERSION
    source: SourceReference
    scope: AnalysisScope


class MatchContextResponse(AnalysisResponse):
    entities: tuple[ExportTeam, ...]
    goalkeeper_player_ids: tuple[str, ...]


class SummaryResponse(MatchContextResponse):
    group: MetricGroup
    rows: tuple[ResultRow, ...]


class EventPage(AnalysisResponse):
    items: tuple[AnalysisEvent, ...]
    total: int
    limit: int
    offset: int
    event_type: str | None
    event_id: UUID | None
    player_presence: Presence | None


class NetworkResponse(AnalysisResponse):
    status: Literal["available", "review", "unavailable", "unknown", "not_applicable"]
    reasons: tuple[str, ...]
    data: NetworkData | None


class HeatmapResponse(AnalysisResponse):
    kind: HeatmapKind
    coordinate_system: Literal["statsbomb_120_80"] = "statsbomb_120_80"
    columns: int
    rows: int
    result: HeatmapResult


@dataclass(frozen=True)
class AnalysisRequest:
    connection: Connection
    identity: CacheIdentity
    match: MatchContext
    scope: AnalysisScope

    def require_team(self) -> str:
        if self.scope.team_id is None:
            raise HTTPException(status_code=422, detail="Select a team or player")
        return self.scope.team_id


def resolve_scope(
    match: MatchContext,
    team_id: int | None,
    player_id: int | None,
    period: list[int] | None,
) -> AnalysisScope:
    teams = {team.team_id for team in match.entities}
    roster = {player.player_id: team.team_id for team in match.entities for player in team.lineup}
    if team_id is not None and team_id not in teams:
        raise HTTPException(status_code=422, detail="Team is outside the match roster")
    if player_id is not None:
        player_team = roster.get(player_id)
        if player_team is None or (team_id is not None and player_team != team_id):
            raise HTTPException(status_code=422, detail="Player is outside the selected roster")
        team_id = player_team
    periods = tuple(sorted(period)) if period is not None else match.source.available_periods
    if len(set(periods)) != len(periods) or not set(periods).issubset(
        match.source.available_periods
    ):
        raise HTTPException(status_code=422, detail="Select distinct available playing periods")
    return AnalysisScope(
        team_id=str(team_id) if team_id is not None else None,
        player_id=str(player_id) if player_id is not None else None,
        periods=periods,
    )


def get_analysis_request(
    match_id: UUID,
    team_id: Annotated[int | None, Query(gt=0, description="StatsBomb team ID")] = None,
    player_id: Annotated[int | None, Query(gt=0, description="StatsBomb player ID")] = None,
    period: Annotated[list[Annotated[int, Query(ge=1, le=4)]] | None, Query(max_length=4)] = None,
) -> Iterator[AnalysisRequest]:
    engine = get_engine()
    with (
        engine.connect().execution_options(isolation_level="REPEATABLE READ") as connection,
        connection.begin(),
    ):
        connection.execute(text("SET TRANSACTION READ ONLY"))
        row = connection.execute(
            text("""
                SELECT m.id, mapping.external_id
                FROM core.matches m
                LEFT JOIN core.external_id_mappings mapping ON mapping.match_id=m.id
                    AND mapping.provider='statsbomb' AND mapping.entity_type='match'
                WHERE m.id=:match_id
            """),
            {"match_id": match_id},
        ).one_or_none()
        if row is None:
            raise HTTPException(status_code=404, detail="Match not found")
        if row.external_id is None:
            raise HTTPException(status_code=409, detail="Match has no StatsBomb mapping")
        try:
            external_id = int(row.external_id)
            binding = load_source_binding(connection, external_id)
            identity = CacheIdentity(engine, external_id, binding)
            context = get_match_context(connection, identity)
            scope = resolve_scope(context, team_id, player_id, period)
            yield AnalysisRequest(connection, identity, context, scope)
        except MatchSourcesUnavailable as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except (ValueError, ProviderUnavailable) as exc:
            logger.warning("Stored analysis evidence failed for match %s", match_id, exc_info=exc)
            raise HTTPException(
                status_code=409, detail="Stored analysis evidence is invalid"
            ) from exc


RequestContext = Annotated[AnalysisRequest, Depends(get_analysis_request)]


@router.get("/context")
def context(request: RequestContext) -> MatchContextResponse:
    return MatchContextResponse(
        source=request.match.source,
        scope=request.scope,
        entities=request.match.entities,
        goalkeeper_player_ids=request.match.goalkeeper_player_ids,
    )


@router.get("/summary")
def summary(
    request: RequestContext,
    group: MetricGroup | None = None,
    view: SummaryView | None = None,
) -> SummaryResponse:
    scope = request.scope
    selected_group = group or ("player" if scope.player_id is not None else "team")
    if selected_group == "team" and scope.player_id is not None:
        raise HTTPException(status_code=422, detail="Player filter requires group=player")
    result = get_summary(request.connection, request.identity, selected_group, scope.periods, view)
    return SummaryResponse(
        source=request.match.source,
        scope=scope,
        group=selected_group,
        entities=request.match.entities,
        goalkeeper_player_ids=request.match.goalkeeper_player_ids,
        rows=tuple(
            row
            for row in result.rows
            if (scope.team_id is None or row.team_id == scope.team_id)
            and (scope.player_id is None or row.player_id == scope.player_id)
        ),
    )


@router.get("/events")
def events(
    request: RequestContext,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
    event_type: Annotated[str | None, Query(min_length=1, max_length=64)] = None,
    event_id: UUID | None = None,
) -> EventPage:
    scope = request.scope
    records = get_events(request.connection, request.identity, request.match)
    selected = [
        event
        for event in records
        if event.period in scope.periods
        and (scope.team_id is None or event.external_team_id == scope.team_id)
        and (scope.player_id is None or event.external_player_id == scope.player_id)
        and (event_type is None or event.event_type == event_type)
        and (event_id is None or event.external_event_id == str(event_id))
    ]
    return EventPage(
        source=request.match.source,
        scope=scope,
        items=tuple(selected[offset : offset + limit]),
        total=len(selected),
        limit=limit,
        offset=offset,
        event_type=event_type,
        event_id=event_id,
        player_presence=request.match.presence(scope.player_id, scope.periods)
        if scope.player_id is not None
        else None,
    )


class XgPoint(Contract):
    event_id: str
    elapsed_ms: int
    period: int
    xg_available: Decimal
    missing_xg: int


class XgSeries(Contract):
    team_id: str
    points: tuple[XgPoint, ...]


class XgEvolutionResponse(AnalysisResponse):
    match_duration_ms: int
    series: tuple[XgSeries, ...]
    period_boundaries: tuple[PeriodBoundary, ...]


@router.get("/xg-evolution")
def xg_evolution(request: RequestContext) -> XgEvolutionResponse:
    scope = request.scope
    records = sorted(
        get_events(request.connection, request.identity, request.match),
        key=lambda event: (event.period, event.timestamp_ms, event.source_index),
    )
    series = []
    for team in request.match.entities:
        team_id = str(team.team_id)
        if scope.team_id is not None and team_id != scope.team_id:
            continue
        running = Decimal(0)
        missing = 0
        points = []
        for event in records:
            if (
                event.shot is None
                or event.external_team_id != team_id
                or event.period not in scope.periods
                or (scope.player_id is not None and event.external_player_id != scope.player_id)
            ):
                continue
            xg = event.shot.statsbomb_xg
            if xg is None:
                missing += 1
            else:
                running += Decimal(str(xg))
            points.append(
                XgPoint(
                    event_id=event.external_event_id,
                    elapsed_ms=event.elapsed_ms,
                    period=event.period,
                    xg_available=running,
                    missing_xg=missing,
                )
            )
        series.append(XgSeries(team_id=team_id, points=tuple(points)))
    return XgEvolutionResponse(
        source=request.match.source,
        scope=scope,
        match_duration_ms=request.match.clock[-1].end_elapsed_ms,
        series=tuple(series),
        period_boundaries=request.match.clock,
    )


class GoalkeeperMapResponse(AnalysisResponse):
    items: tuple[GoalkeeperPair, ...]


@router.get("/goalkeeper-map")
def goalkeeper_map(request: RequestContext) -> GoalkeeperMapResponse:
    scope = request.scope
    pairs = get_goalkeeper_pairs(request.connection, request.identity, request.match)
    return GoalkeeperMapResponse(
        source=request.match.source,
        scope=scope,
        items=tuple(
            pair
            for pair in pairs
            if pair.period in scope.periods
            and (scope.team_id is None or pair.team_id == scope.team_id)
            and (scope.player_id is None or pair.player_id == scope.player_id)
        ),
    )


@router.get("/defensive-map")
def defensive_map(
    request: RequestContext,
    group: DefensiveMapGroup = "all",
) -> StructuredResult:
    scope = request.scope
    query = StructuredQuery(
        resource_id="analysis.defensive_map",
        match_id=request.identity.match_id,
        team_id=request.require_team(),
        player_id=scope.player_id,
        periods=scope.periods,
        map_options=MapOptions(group=group),
    )
    return get_structured(request.connection, request.identity, query)


class WindowNetworkResponse(AnalysisResponse):
    items: tuple[WindowPassNetwork, ...]


@router.get("/pass-network-windows")
def pass_network_windows(request: RequestContext) -> WindowNetworkResponse:
    team_id = request.require_team()
    scope = request.scope
    return WindowNetworkResponse(
        source=request.match.source,
        scope=scope,
        items=tuple(
            network
            for network in get_window_networks(request.connection, request.identity)
            if network.lineup.external_team_id == team_id
            and network.lineup.window.period in scope.periods
        ),
    )


@router.get("/pass-network")
def pass_network(request: RequestContext) -> NetworkResponse:
    team_id = request.require_team()
    scope = request.scope
    source = request.match.source
    player_id = scope.player_id
    if player_id is not None:
        presence = request.match.presence(player_id, scope.periods)
        if presence != "observed_in_scope":
            return NetworkResponse(
                source=source,
                scope=scope,
                status="unknown" if presence == "unknown" else "not_applicable",
                reasons=(presence,),
                data=None,
            )
    result = get_network(request.connection, request.identity, team_id, scope.periods)
    data = result.data if isinstance(result.data, NetworkData) else None
    if data is not None and player_id is not None:
        connections = tuple(
            edge
            for edge in data.connections
            if player_id in (edge.external_sender_player_id, edge.external_recipient_player_id)
        )
        endpoints = {
            endpoint
            for edge in connections
            for endpoint in (edge.external_sender_player_id, edge.external_recipient_player_id)
        }
        data = NetworkData(
            periods=data.periods,
            connections=connections,
            nodes=tuple(
                node for node in data.nodes if node.external_player_id in endpoints | {player_id}
            ),
        )
    return NetworkResponse(
        source=source, scope=scope, status=result.status, reasons=result.reasons, data=data
    )


@router.get("/heatmap")
def heatmap(
    request: RequestContext,
    kind: HeatmapKind = "activity",
    columns: Annotated[int, Query(ge=1, le=120)] = 12,
    rows: Annotated[int, Query(ge=1, le=80)] = 8,
) -> HeatmapResponse:
    scope = request.scope
    if scope.player_id is None:
        raise HTTPException(status_code=422, detail="Select a player")
    result = get_heatmap(
        request.connection,
        request.identity,
        request.match,
        team_id=request.require_team(),
        player_id=scope.player_id,
        periods=scope.periods,
        kind=kind,
        columns=columns,
        rows=rows,
    )
    return HeatmapResponse(
        source=request.match.source,
        scope=scope,
        kind=kind,
        columns=columns,
        rows=rows,
        result=result,
    )
