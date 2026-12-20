def test_internal_errors_are_sanitized(make_client):
    secret = "super-secret-detail"

    def add_boom_route(app):
        @app.get("/_test/boom")
        async def boom():
            raise RuntimeError(secret)

    client = make_client(add_boom_route)
    response = client.get("/_test/boom")
    assert response.status_code == 500
    body = response.json()
    assert body == {"code": "INTERNAL_ERROR", "message": "An internal error occurred"}
    assert secret not in response.text


def test_validation_error_shape(client):
    # Missing body on PUT → unified VALIDATION_ERROR shape.
    response = client.put(
        "/api/v1/admin/settings/request_log_enabled",
        headers={"X-Admin-Key": "test-admin-key"},
    )
    assert response.status_code == 422
    assert response.json()["code"] == "VALIDATION_ERROR"
