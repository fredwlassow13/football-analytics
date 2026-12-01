"""Fresh goalkeeper events and source relationships for statistics tests."""

from football_analytics.integrations.base import (
    MatchEvent,
    MatchEventRelations,
    MatchGoalkeeperAction,
    MatchShot,
)


def header(index: int, event_type: str) -> dict[str, object]:
    return {
        "provider": "statsbomb",
        "external_match_id": "3869685",
        "external_event_id": f"event-{index}",
        "source_index": index,
        "period": 1,
        "timestamp_ms": index * 1000,
        "event_type": event_type,
        "external_team_id": "771" if event_type == "Goal Keeper" else "779",
        "external_player_id": ("keeper-1" if event_type == "Goal Keeper" else "shooter-1"),
    }


def keeper(
    index: int,
    targets: tuple[str, ...] | None = None,
    **changes: object,
) -> MatchGoalkeeperAction:
    return MatchGoalkeeperAction.model_validate(
        header(index, "Goal Keeper")
        | {
            "goalkeeper_type": "shot_saved",
            "outcome": "success",
            "related_event_ids": targets,
        }
        | changes
    )


def shot(index: int, **changes: object) -> MatchShot:
    return MatchShot.model_validate(
        header(index, "Shot") | {"outcome": "saved", "shot_type": "Open Play"} | changes
    )


def relation(
    event: MatchEvent,
    targets: tuple[str, ...] | None,
) -> MatchEventRelations:
    return MatchEventRelations.model_validate(
        event.model_dump(include=set(MatchEvent.model_fields)) | {"related_event_ids": targets}
    )
