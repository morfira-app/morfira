"""Exports the OpenAPI schema to docs/openapi.json.

Usage (from backend/): uv run python scripts/export_openapi.py
"""

import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))


def main() -> None:
    from app.main import create_app

    schema = create_app().openapi()
    output = BACKEND_DIR.parent / "docs" / "openapi.json"
    output.write_text(json.dumps(schema, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"OpenAPI-Schema exportiert: {output} ({len(schema['paths'])} Pfade)")


if __name__ == "__main__":
    main()
