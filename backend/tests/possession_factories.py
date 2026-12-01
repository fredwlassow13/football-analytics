"""Fresh possession contexts and metadata shared by possession tests."""

from football_analytics.integrations.base import (
    MatchEvent,
    MatchEventContext,
    MatchEventPlayMetadata,
)


def event(index: int, **changes: object) -> MatchEventContext:
    return MatchEventContext.model_validate(
        {
            "provider": "statsbomb",
            "external_match_id": "3869685",
            "external_event_id": f"event-{index}",
            "source_index": index,
            "period": 1,
            "timestamp_ms": index * 100,
            "event_type": "Pass",
            "external_team_id": "779",
            "external_player_id": "player-1",
            "possession_sequence": 1,
            "external_possession_team_id": "779",
        }
        | changes
    )


def metadata(
    context: MatchEventContext,
    **changes: object,
) -> MatchEventPlayMetadata:
    return MatchEventPlayMetadata.model_validate(
        context.model_dump(include=set(MatchEvent.model_fields)) | changes
    )
