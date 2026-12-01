"""Persist competition stage and shootout scores independently of match goals."""

import sqlalchemy as sa
from alembic import op

revision = "20261125_match_metadata"
down_revision = "d33443038be0"
branch_labels = None
depends_on = None
SHOOTOUT_CONSTRAINT = "ck_matches_ck_matches_shootout_pair"


def upgrade() -> None:
    for name, kind in (
        ("stage", sa.Text()),
        ("home_shootout", sa.Integer()),
        ("away_shootout", sa.Integer()),
    ):
        op.add_column("matches", sa.Column(name, kind, nullable=True), schema="core")
    op.create_check_constraint(
        op.f(SHOOTOUT_CONSTRAINT),
        "matches",
        "(home_shootout IS NULL AND away_shootout IS NULL) OR "
        "(home_shootout IS NOT NULL AND away_shootout IS NOT NULL AND "
        "home_shootout >= 0 AND away_shootout >= 0 AND home_shootout <> away_shootout)",
        schema="core",
    )
    op.execute("""
        WITH stages AS (
            SELECT DISTINCT ON (x.match_id) x.match_id,
                item#>>'{competition_stage,name}' AS stage
            FROM raw.provider_payloads p
            CROSS JOIN LATERAL jsonb_array_elements(
                CASE WHEN jsonb_typeof(p.payload)='array' THEN p.payload ELSE '[]'::jsonb END
            ) item
            JOIN core.external_id_mappings x ON x.external_id=item->>'match_id'
                AND x.provider='statsbomb' AND x.entity_type='match'
            WHERE p.provider='statsbomb' AND p.endpoint LIKE '%/matches/%'
              AND item#>>'{competition_stage,name}' IS NOT NULL
            ORDER BY x.match_id,p.fetched_at DESC,p.id DESC
        )
        UPDATE core.matches m SET stage=stages.stage FROM stages WHERE m.id=stages.match_id
    """)
    op.execute("""
        WITH scores AS (
            SELECT DISTINCT ON (c.match_id) c.match_id, g.home_score, g.away_score
            FROM analytics.participation_calculations c
            JOIN raw.provider_payloads p ON p.id=c.events_payload_id
            JOIN core.matches m ON m.id=c.match_id
            CROSS JOIN LATERAL (
                SELECT count(*) FILTER (WHERE team.team_id=m.home_team_id)::int AS home_score,
                       count(*) FILTER (WHERE team.team_id=m.away_team_id)::int AS away_score
                FROM jsonb_array_elements(
                    CASE WHEN jsonb_typeof(p.payload)='array' THEN p.payload ELSE '[]'::jsonb END
                ) e
                LEFT JOIN core.external_id_mappings team ON team.provider='statsbomb'
                    AND team.entity_type='team' AND team.external_id=e#>>'{team,id}'
                WHERE e->>'period'='5' AND e#>>'{type,name}'='Shot'
                  AND e#>>'{shot,outcome,name}'='Goal'
            ) g
            WHERE p.provider='statsbomb'
            ORDER BY c.match_id,c.created_at DESC,c.id DESC
        )
        UPDATE core.matches m SET home_shootout=s.home_score,away_shootout=s.away_score
        FROM scores s WHERE m.id=s.match_id AND s.home_score<>s.away_score
    """)


def downgrade() -> None:
    # Use the physical name already created by the check constraint naming convention.
    op.drop_constraint(op.f(SHOOTOUT_CONSTRAINT), "matches", type_="check", schema="core")
    for name in ("away_shootout", "home_shootout", "stage"):
        op.drop_column("matches", name, schema="core")
