FROM python:3.13-slim
WORKDIR /app
COPY backend/pyproject.toml backend/constraints.txt ./
COPY backend/src ./src
RUN pip install --no-cache-dir -c constraints.txt .
COPY backend/alembic.ini ./
COPY backend/migrations ./migrations
COPY frontend /frontend
COPY backend/assets/flags /team-assets
ENV FOOTBALL_FRONTEND_DIR=/frontend FOOTBALL_TEAM_ASSETS_DIR=/team-assets
RUN chmod -R a+rX /team-assets && useradd --create-home appuser
USER appuser
EXPOSE 8000
CMD ["uvicorn", "football_analytics.main:app", "--host", "0.0.0.0", "--port", "8000"]
