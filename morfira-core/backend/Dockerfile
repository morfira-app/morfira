# Morfira Core Backend — Multi-Stage, Non-Root. Build-Kontext: Repo-Root
#   docker build -f backend/Dockerfile -t morfira-core-backend .

FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14 AS builder
# uv pinned (version + digest, as of 2026-09-24): `latest` meant every build could pull a
# different tool than the one before — without any commit showing it. Raising it is a
# deliberate change to this line. Guard: scripts/check-compose-haertung.sh.
COPY --from=ghcr.io/astral-sh/uv:0.12.18@sha256:3adc3706091ce7c2fe595e669628caedd6d951551b92b258b7e7dbe06d9440bc /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
WORKDIR /app
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY backend/app ./app
COPY backend/alembic ./alembic
COPY backend/alembic.ini ./

FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14

# Text recognition (OCR): optional, because it costs 123 MB (Tesseract + German language pack +
# Poppler) and many installations never ingest a scan (ADR-027, spike V5).
#   docker build --build-arg OCR=1 …
# Without it the `ocr_parser` plugin stays inactive and reports what is missing when switched on
# (ADR-023).
ARG OCR=0
RUN if [ "$OCR" = "1" ]; then \
      apt-get update && apt-get install -y --no-install-recommends \
        tesseract-ocr tesseract-ocr-deu tesseract-ocr-eng tesseract-ocr-osd poppler-utils && \
      rm -rf /var/lib/apt/lists/*; \
    fi

RUN useradd --system --create-home --uid 10001 core
WORKDIR /app
COPY --from=builder --chown=core:core /app /app
COPY --chown=core:core plugins /app/plugins
# Storage for note attachments and vault mirror (volume `core_data`). Before the USER switch and with
# owner `core`: a **newly** created volume takes over the content and permissions of this directory.
# Without the line Docker created the mount point as root, and Core could never save an attachment
# (found 2026-10-05). Existing volumes are repaired by the one-off service `core-data-init`.
RUN mkdir -p /app/data/attachments && chown -R core:core /app/data
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PLUGINS_DIR=/app/plugins
USER core
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=40s CMD \
    python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status==200 else 1)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
