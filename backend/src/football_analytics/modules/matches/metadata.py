"""Optional local flags and verified World Cup 2022 goalkeeper roster."""

import json
from importlib.resources import files

from pydantic import BaseModel, TypeAdapter


class Shootout(BaseModel):
    home: int
    away: int


class TeamPresentation(BaseModel):
    name: str
    badge_url: str


class TeamMetadata(TeamPresentation):
    keepers: tuple[str, ...]


class TournamentMetadata(BaseModel):
    match_ids: frozenset[str]
    teams: dict[str, TeamMetadata]


WORLD_CUP_2022 = TournamentMetadata.model_validate(
    json.loads(files(__package__).joinpath("world_cup_2022.json").read_text(encoding="utf-8"))
)


TEAM_PRESENTATION: dict[str, TeamPresentation] = {
    **WORLD_CUP_2022.teams,
    **TypeAdapter(dict[str, TeamPresentation]).validate_json(
        files(__package__).joinpath("copa_america_2024.json").read_bytes()
    ),
}
