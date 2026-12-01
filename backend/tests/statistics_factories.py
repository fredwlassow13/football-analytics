"""Fresh normalized events for player and team statistics tests."""

from football_analytics.integrations.base import (
    MatchAerialDuel,
    MatchDribble,
    MatchDuel,
    MatchShot,
)


def make_aerial(
    index: int,
    *,
    outcome: str = "won",
    player_id: str = "player-1",
    team_id: str = "team-1",
    period: int = 1,
) -> MatchAerialDuel:
    return MatchAerialDuel.model_validate(
        {
            "provider": "statsbomb",
            "external_match_id": "3869685",
            "external_event_id": f"aerial-{index}",
            "source_index": index,
            "period": period,
            "timestamp_ms": index * 1000,
            "event_type": "Pass" if outcome == "won" else "Duel",
            "external_team_id": team_id,
            "external_player_id": player_id,
            "outcome": outcome,
            "evidence": ("aerial_won_flag" if outcome == "won" else "aerial_lost_subtype"),
        }
    )


def make_duel(
    index: int,
    *,
    duel_type: str = "tackle",
    outcome: str | None = "won",
    player_id: str = "player-1",
    team_id: str = "team-1",
    period: int = 1,
) -> MatchDuel:
    return MatchDuel.model_validate(
        {
            "provider": "statsbomb",
            "external_match_id": "3869685",
            "external_event_id": f"duel-{index}",
            "source_index": index,
            "period": period,
            "timestamp_ms": index * 1000,
            "external_team_id": team_id,
            "external_player_id": player_id,
            "duel_type": duel_type,
            "outcome": outcome,
        }
    )


def make_dribble(
    index: int,
    *,
    outcome: str = "complete",
    player_id: str = "player-1",
    team_id: str = "team-1",
    period: int = 1,
) -> MatchDribble:
    return MatchDribble.model_validate(
        {
            "provider": "statsbomb",
            "external_match_id": "3869685",
            "external_event_id": f"dribble-{index}",
            "source_index": index,
            "period": period,
            "timestamp_ms": index * 1000,
            "external_team_id": team_id,
            "external_player_id": player_id,
            "outcome": outcome,
        }
    )


def make_xg_shot(
    index: int,
    *,
    xg: float | None = 0.1,
    shot_type: str | None = "Open Play",
    outcome: str = "saved",
    period: int = 1,
    player_id: str = "player-1",
    team_id: str = "team-1",
) -> MatchShot:
    return MatchShot.model_validate(
        {
            "provider": "statsbomb",
            "external_match_id": "3869685",
            "external_event_id": f"shot-{index}",
            "source_index": index,
            "period": period,
            "timestamp_ms": index * 1000,
            "external_team_id": team_id,
            "external_player_id": player_id,
            "outcome": outcome,
            "shot_type": shot_type,
            "statsbomb_xg": xg,
        }
    )
