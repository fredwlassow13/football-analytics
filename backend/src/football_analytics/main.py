import logging
from os import environ
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from football_analytics.infrastructure.database import get_engine
from football_analytics.modules.competitions.router import router as competitions_router
from football_analytics.modules.matches.analysis_router import router as analysis_router
from football_analytics.modules.matches.participation_router import (
    router as participation_router,
)
from football_analytics.modules.matches.router import (
    router as matches_router,
)
from football_analytics.modules.matches.team_study import router as team_study_router
from football_analytics.modules.providers.router import router as providers_router

logger = logging.getLogger(__name__)
app = FastAPI(title="Football Analytics", version="0.1.0")
app.include_router(providers_router)
app.include_router(matches_router)
app.include_router(competitions_router)
app.include_router(participation_router)
app.include_router(analysis_router)
app.include_router(team_study_router)


@app.exception_handler(SQLAlchemyError)
async def database_error_handler(request: Request, exc: SQLAlchemyError) -> JSONResponse:
    logger.error("Database request failed: %s", request.url.path, exc_info=exc)
    return JSONResponse(status_code=503, content={"detail": "Database unavailable"})


@app.get("/health", tags=["health"])
def health() -> dict[str, str]:
    """Indica se o processo da API está disponível."""
    return {"status": "ok"}


@app.get("/health/ready", tags=["health"])
def readiness() -> dict[str, str]:
    """Confirma que a API consegue consultar o PostgreSQL."""
    try:
        with get_engine().connect() as connection:
            connection.execute(text("SELECT 1"))
    except SQLAlchemyError as exc:
        logger.exception("Database readiness check failed")
        raise HTTPException(status_code=503, detail="Database unavailable") from exc
    return {"status": "ok", "database": "ok"}


frontend = Path(
    environ.get("FOOTBALL_FRONTEND_DIR", Path(__file__).resolve().parents[3] / "frontend")
)
team_assets = Path(
    environ.get(
        "FOOTBALL_TEAM_ASSETS_DIR", Path(__file__).resolve().parents[2] / "assets" / "flags"
    )
)
app.mount("/team-assets", StaticFiles(directory=team_assets, check_dir=False))
app.mount("/mesa-tatica", StaticFiles(directory=frontend, html=True, check_dir=False))


@app.get("/", include_in_schema=False)
def home() -> RedirectResponse:
    return RedirectResponse("/mesa-tatica/inicio.html")
