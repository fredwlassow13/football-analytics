"""Reuse versioned analyses of immutable PostgreSQL source snapshots."""

from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import Future
from dataclasses import dataclass
from threading import Lock
from typing import Literal

from pydantic import TypeAdapter
from sqlalchemy import Connection, Engine

from football_analytics.analytics.catalogue import CATALOGUE_VERSION, METRICS
from football_analytics.analytics.contracts import (
    Contract,
    MetricQuery,
    QueryResult,
    SourceReference,
)
from football_analytics.analytics.executor import (
    SourceBinding,
    execute_query,
    load_bound_query_sources,
)
from football_analytics.analytics.match_export import ExportTeam
from football_analytics.analytics.structured_contracts import StructuredQuery, StructuredResult
from football_analytics.analytics.structured_executor import execute_structured_query
from football_analytics.ingestion.audited_roster import verify_stored_participation
from football_analytics.ingestion.goalkeeper_shot_classification import (
    ShotCategory,
    classify_goalkeeper_shots,
)
from football_analytics.ingestion.match_participation import (
    PlayerParticipation,
    reconstruct_match_participation,
)
from football_analytics.ingestion.player_activity import (
    ACTIVITY_EVENT_TYPES,
    NON_ACTIVITY_EVENT_TYPES,
    ActivityLocationIssue,
    select_player_activity,
)
from football_analytics.ingestion.player_activity_heatmap import build_player_activity_heatmap
from football_analytics.ingestion.player_pass_heatmap import HeatmapCell, build_player_pass_heatmap
from football_analytics.ingestion.player_scope_participation import scope_player_participation
from football_analytics.ingestion.window_pass_network import (
    WindowPassNetwork,
    build_match_window_networks,
)
from football_analytics.integrations.base import (
    MatchDribble,
    MatchEventSpatial,
    MatchPass,
    MatchShot,
)
from football_analytics.integrations.statsbomb.dribbles import normalize_dribbles
from football_analytics.integrations.statsbomb.event_relations import normalize_event_relations
from football_analytics.integrations.statsbomb.events import normalize_events
from football_analytics.integrations.statsbomb.goalkeepers import normalize_goalkeeper_actions
from football_analytics.integrations.statsbomb.passes import normalize_passes
from football_analytics.integrations.statsbomb.period_clock import (
    PeriodBoundary,
    normalize_period_clock,
)
from football_analytics.integrations.statsbomb.shots import normalize_shots
from football_analytics.integrations.statsbomb.spatial import normalize_event_spatial
from football_analytics.modules.matches.metadata import WORLD_CUP_2022

type SummaryView = Literal["overview", "passes", "dribbles", "goalkeepers"]

type MetricGroup = Literal["team", "player"]
type HeatmapKind = Literal["pass", "activity"]
type Presence = Literal["observed_in_scope", "no_interval_in_scope", "unknown"]
type ScopePeriods = tuple[int, ...]

ANALYSIS_VERSION = "1.0.0"
EXECUTABLE_METRICS = {
    group: tuple(
        metric.id for metric in METRICS if metric.execution_available and group in metric.groups
    )
    for group in ("team", "player")
}


class AnalysisCache[K, V]:
    """Bounded process-local LRU. Failed computations are never published."""

    def __init__(self, capacity: int) -> None:
        self._capacity = capacity
        self._values: OrderedDict[K, V] = OrderedDict()
        self._lock = Lock()
        self._pending: dict[K, Future[V]] = {}

    def get(self, key: K, build: Callable[[], V]) -> V:
        with self._lock:
            if key in self._values:
                self._values.move_to_end(key)
                return self._values[key]

            future = self._pending.get(key)
            owner = future is None
            if future is None:
                future = self._pending[key] = Future()

        if not owner:
            return future.result()

        try:
            value = build()
        except BaseException as error:
            with self._lock:
                del self._pending[key]
            future.set_exception(error)
            raise

        with self._lock:
            del self._pending[key]
            self._values[key] = value
            self._values.move_to_end(key)
            if len(self._values) > self._capacity:
                self._values.popitem(last=False)
        future.set_result(value)
        return value


@dataclass(frozen=True)
class CacheIdentity:
    engine: Engine
    match_id: int
    binding: SourceBinding
    catalogue_version: str = CATALOGUE_VERSION
    analysis_version: str = ANALYSIS_VERSION


@dataclass(frozen=True)
class MatchContext:
    source: SourceReference
    entities: tuple[ExportTeam, ...]
    clock: tuple[PeriodBoundary, ...]
    players: tuple[PlayerParticipation, ...]
    goalkeeper_player_ids: tuple[str, ...] = ()

    def presence(self, player_id: str, periods: ScopePeriods) -> Presence:
        selected = [player for player in self.players if player.external_player_id == player_id]
        return scope_player_participation(
            selected, self.clock, match_id=str(self.source.match_id), selected_periods=periods
        )[0].status


class AnalysisEvent(MatchEventSpatial):
    elapsed_ms: int
    shot: MatchShot | None
    pass_details: MatchPass | None
    dribble: MatchDribble | None = None


class GoalkeeperPair(Contract):
    goalkeeper_event_id: str
    team_id: str
    player_id: str
    period: int
    shot: AnalysisEvent
    category: ShotCategory
    is_penalty: bool | None
    issues: tuple[str, ...]


class HeatmapBin(Contract):
    row: int
    column: int
    count: int
    external_event_ids: tuple[str, ...]


class HeatmapGrid(Contract):
    cells: tuple[HeatmapBin, ...]
    located_count: int


class HeatmapResult(Contract):
    status: Literal["available", "review", "unknown", "not_applicable"]
    reasons: tuple[str, ...] = ()
    data: HeatmapGrid | None = None
    location_issues: tuple[ActivityLocationIssue, ...] = ()
    outside_pitch_event_ids: tuple[str, ...] = ()
    unclassified_event_ids: tuple[str, ...] = ()


_matches = AnalysisCache[CacheIdentity, MatchContext](64)
_events = AnalysisCache[CacheIdentity, tuple[AnalysisEvent, ...]](16)
_window_networks = AnalysisCache[CacheIdentity, tuple[WindowPassNetwork, ...]](16)
_keeper_pairs = AnalysisCache[CacheIdentity, tuple[GoalkeeperPair, ...]](16)
_summaries = AnalysisCache[
    tuple[CacheIdentity, MetricGroup, ScopePeriods, SummaryView | None], QueryResult
](16)
_structured = AnalysisCache[tuple[CacheIdentity, str], StructuredResult](64)
_heatmaps = AnalysisCache[
    tuple[CacheIdentity, str, str, ScopePeriods, HeatmapKind, int, int], HeatmapResult
](16)


def get_match_context(connection: Connection, identity: CacheIdentity) -> MatchContext:
    def build() -> MatchContext:
        match_id = identity.match_id
        source, events, lineups = load_bound_query_sources(connection, match_id, identity.binding)
        entities = tuple(TypeAdapter(list[ExportTeam]).validate_python(lineups))
        players = reconstruct_match_participation(lineups, events, match_id)
        verify_stored_participation(connection, identity.binding.id, players)
        keepers = {
            event.external_player_id
            for event in normalize_events(events, match_id=match_id)
            if event.event_type == "Goal Keeper" and event.external_player_id is not None
        }
        for team in entities:
            metadata = WORLD_CUP_2022.teams.get(str(team.team_id))
            if str(match_id) in WORLD_CUP_2022.match_ids and metadata is not None:
                keepers.update(metadata.keepers)
        roster_ids = {str(player.player_id) for team in entities for player in team.lineup}
        return MatchContext(
            source,
            entities,
            tuple(normalize_period_clock(events)),
            tuple(players),
            tuple(sorted(keepers & roster_ids)),
        )

    return _matches.get(identity, build)


def get_summary(
    connection: Connection,
    identity: CacheIdentity,
    group: MetricGroup,
    periods: ScopePeriods,
    view: SummaryView | None = None,
) -> QueryResult:
    query = MetricQuery(
        match_ids=(identity.match_id,),
        group_by=group,
        periods=periods,
        metrics=tuple(
            metric
            for metric in EXECUTABLE_METRICS[group]
            if view is None
            or (
                metric
                in {
                    "shots.total",
                    "shots.shots_on_target",
                    "shots.xg",
                    "shots.xg_available",
                    "passes.completion_pct",
                }
                if view == "overview"
                else metric.startswith(view + ".")
            )
        ),
    )
    return _summaries.get(
        (identity, group, periods, view), lambda: execute_query(connection, query)
    )


def get_events(
    connection: Connection, identity: CacheIdentity, context: MatchContext
) -> tuple[AnalysisEvent, ...]:
    def build() -> tuple[AnalysisEvent, ...]:
        match_id = identity.match_id
        _, payload, _ = load_bound_query_sources(connection, match_id, identity.binding)
        shots = {
            shot.external_event_id: shot for shot in normalize_shots(payload, match_id=match_id)
        }
        passes = {
            event.external_event_id: event for event in normalize_passes(payload, match_id=match_id)
        }
        dribbles = {
            event.external_event_id: event
            for event in normalize_dribbles(payload, match_id=match_id)
        }
        offsets = {boundary.period: boundary.start_elapsed_ms for boundary in context.clock}
        return tuple(
            AnalysisEvent(
                **event.model_dump(),
                elapsed_ms=offsets[event.period] + event.timestamp_ms,
                shot=shots.get(event.external_event_id),
                pass_details=passes.get(event.external_event_id),
                dribble=dribbles.get(event.external_event_id),
            )
            for event in normalize_event_spatial(payload, match_id=match_id)
            if event.period in offsets
        )

    return _events.get(identity, build)


def get_goalkeeper_pairs(
    connection: Connection, identity: CacheIdentity, context: MatchContext
) -> tuple[GoalkeeperPair, ...]:
    def build() -> tuple[GoalkeeperPair, ...]:
        mid = identity.match_id
        source, raw, _ = load_bound_query_sources(connection, mid, identity.binding)
        keepers = normalize_goalkeeper_actions(raw, match_id=mid)
        records = get_events(connection, identity, context)
        shot_events = {event.external_event_id: event for event in records if event.shot}
        owners = {event.external_event_id: event for event in keepers}
        classified = classify_goalkeeper_shots(
            keepers,
            normalize_shots(raw, match_id=mid),
            normalize_event_relations(raw, match_id=mid),
            provider="statsbomb",
            match_id=str(mid),
            events_sha256=source.events_sha256,
        )
        pairs = []
        for row in classified.classifications:
            keeper = owners[row.external_goalkeeper_event_id]
            shot = shot_events.get(row.external_shot_event_id)
            if (
                shot is None
                or keeper.period not in source.available_periods
                or keeper.external_team_id is None
                or keeper.external_player_id is None
            ):
                continue
            pairs.append(
                GoalkeeperPair(
                    goalkeeper_event_id=keeper.external_event_id,
                    team_id=keeper.external_team_id,
                    player_id=keeper.external_player_id,
                    period=keeper.period,
                    shot=shot,
                    category=row.category,
                    is_penalty=row.is_penalty,
                    issues=row.issues,
                )
            )
        return tuple(sorted(pairs, key=lambda pair: pair.shot.source_index))

    return _keeper_pairs.get(identity, build)


def get_window_networks(
    connection: Connection, identity: CacheIdentity
) -> tuple[WindowPassNetwork, ...]:
    def build() -> tuple[WindowPassNetwork, ...]:
        mid = identity.match_id
        _, events, lineup_payload = load_bound_query_sources(connection, mid, identity.binding)
        _, networks = build_match_window_networks(mid, events, lineup_payload)
        return networks

    return _window_networks.get(identity, build)


def get_network(
    connection: Connection, identity: CacheIdentity, team_id: str, periods: ScopePeriods
) -> StructuredResult:
    query = StructuredQuery(
        resource_id="analysis.pass_connections",
        match_id=identity.match_id,
        team_id=team_id,
        periods=periods,
    )
    return get_structured(connection, identity, query)


def get_structured(
    connection: Connection, identity: CacheIdentity, query: StructuredQuery
) -> StructuredResult:
    return _structured.get(
        (identity, query.model_dump_json()), lambda: execute_structured_query(connection, query)
    )


def _grid(cells: tuple[HeatmapCell, ...]) -> HeatmapGrid:
    return HeatmapGrid(
        cells=tuple(HeatmapBin(**cell.model_dump(), count=cell.count) for cell in cells),
        located_count=sum(cell.count for cell in cells),
    )


def get_heatmap(
    connection: Connection,
    identity: CacheIdentity,
    context: MatchContext,
    *,
    team_id: str,
    player_id: str,
    periods: ScopePeriods,
    kind: HeatmapKind,
    columns: int,
    rows: int,
) -> HeatmapResult:
    def build() -> HeatmapResult:
        presence = context.presence(player_id, periods)
        if presence != "observed_in_scope":
            return HeatmapResult(
                status="unknown" if presence == "unknown" else "not_applicable",
                reasons=(presence,),
            )
        events = get_events(connection, identity, context)
        selection = {
            "provider": "statsbomb",
            "match_id": str(identity.match_id),
            "team_id": team_id,
            "player_id": player_id,
        }
        if kind == "pass":
            passes = build_player_pass_heatmap(
                events, **selection, periods=periods, columns=columns, rows=rows
            )
            outside = passes.outside_pitch_event_ids
            return HeatmapResult(
                status="review" if outside else "available",
                reasons=("outside_pitch",) if outside else (),
                data=_grid(passes.cells),
                outside_pitch_event_ids=outside,
            )

        known_types = ACTIVITY_EVENT_TYPES | NON_ACTIVITY_EVENT_TYPES
        unclassified = tuple(
            event.external_event_id
            for event in events
            if event.period in periods
            and event.external_player_id == player_id
            and event.event_type not in known_types
        )
        if unclassified:
            return HeatmapResult(
                status="review",
                reasons=("unclassified_activity_events",),
                unclassified_event_ids=unclassified,
            )
        activity = select_player_activity(events, **selection, periods=periods)
        if activity.location_issues:
            return HeatmapResult(
                status="review",
                reasons=("activity_location_issues",),
                location_issues=activity.location_issues,
            )
        result = build_player_activity_heatmap(activity, columns=columns, rows=rows)
        return HeatmapResult(status="available", data=_grid(result.cells))

    return _heatmaps.get((identity, team_id, player_id, periods, kind, columns, rows), build)
