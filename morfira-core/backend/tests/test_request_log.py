from sqlalchemy import select

from tests.conftest import ADMIN_HEADERS


def _add_inspect_route(app):
    @app.get("/_test/api-log")
    async def api_log_rows():
        from app.db.database import get_session_factory
        from app.db.models import ApiLog

        async with get_session_factory()() as session:
            rows = (await session.execute(select(ApiLog))).scalars().all()
        return [
            {"route": row.route, "status": row.status_code, "principal": row.principal}
            for row in rows
        ]


def test_requests_are_logged_with_principal(make_client):
    client = make_client(_add_inspect_route)
    client.get("/api/v1/admin/settings", headers=ADMIN_HEADERS)
    rows = client.get("/_test/api-log").json()
    entry = next(row for row in rows if row["route"] == "/api/v1/admin/settings")
    assert entry["status"] == 200
    assert entry["principal"] == "admin"


def test_health_is_excluded_from_log(make_client):
    client = make_client(_add_inspect_route)
    client.get("/health")
    rows = client.get("/_test/api-log").json()
    assert all(row["route"] != "/health" for row in rows)
