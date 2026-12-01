from typing import Literal

from sqlalchemy import Connection, text
from sqlalchemy.engine import RowMapping


class MatchSourcesUnavailable(ValueError):
    """The match has no current analytical source or calculation."""


def load_latest_match_payload(
    connection: Connection,
    *,
    match_id: int,
    kind: Literal["events", "lineups"],
    metadata_only: bool = False,
) -> RowMapping:
    if type(match_id) is not int or match_id <= 0:
        raise ValueError("Match ID must be a positive integer")

    if kind not in {"events", "lineups"}:
        raise ValueError("Unsupported match payload kind")

    columns = "id, endpoint, sha256" if metadata_only else "id, endpoint, payload, sha256"
    row = (
        connection.execute(
            text(f"""
            SELECT {columns}
            FROM raw.provider_payloads
            WHERE provider = 'statsbomb'
              AND endpoint LIKE :endpoint
            ORDER BY fetched_at DESC, id DESC
            LIMIT 1
        """),
            {"endpoint": f"%/{kind}/{match_id}.json"},
        )
        .mappings()
        .one_or_none()
    )

    if row is None:
        raise MatchSourcesUnavailable(f"Stored {kind} source not found for match {match_id}")

    return row
