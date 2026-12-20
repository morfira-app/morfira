# Morfira Solver — exact optimization methods as a service of their own (ADR 0151).
FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14 AS builder
# uv pinned (version + digest, state of 2026-09-24): `latest` meant that every build could pull a
# different tool than the previous one — without any commit showing it. Raising it is a
# deliberate change to this line. Guard: scripts/check-compose-haertung.sh.
COPY --from=ghcr.io/astral-sh/uv:0.12.18@sha256:3adc3706091ce7c2fe595e669628caedd6d951551b92b258b7e7dbe06d9440bc /uv /usr/local/bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
# With lockfile: the same build yields the same versions. With two libraries that fight over
# the same native dependency (see app/runner.py), this is no formality.
RUN uv export --frozen --no-dev --no-emit-project -o /tmp/req.txt \
 && uv pip install --system --no-cache-dir -r /tmp/req.txt

FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14
RUN useradd --create-home --uid 10001 solver
WORKDIR /app
COPY --from=builder /usr/local/lib/python3.12/site-packages /usr/local/lib/python3.12/site-packages
COPY --from=builder /usr/local/bin /usr/local/bin
COPY --chown=solver:solver app ./app
USER solver
EXPOSE 8100
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8100/health').status==200 else 1)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8100"]
