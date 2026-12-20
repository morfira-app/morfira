"""OpenAI-compatible gateway against the fake llm_provider plugin."""

import json

from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS

CHAT_URL = "/v1/chat/completions"


def setup_fake_model(client, name: str = "test-model", api_key: str = "secret-key-123", **extra):
    client.post(
        "/api/v1/admin/plugins",
        headers=ADMIN_HEADERS,
        json={
            "name": "fake-llm",
            "type": "llm_provider",
            "module_path": "tests.fake_llm",
            "entrypoint": "FakeLlmProvider",
        },
    )
    response = client.post(
        "/api/v1/admin/models",
        headers=ADMIN_HEADERS,
        json={
            "name": name,
            "provider": "fake-llm",
            "litellm_model": "fake/model",
            "api_key": api_key,
            "capabilities": {"streaming": True, "tool_calling": False},
            **extra,
        },
    )
    assert response.status_code == 201
    return response.json()


def test_models_endpoint_lists_capabilities(client):
    setup_fake_model(client)
    response = client.get("/v1/models", headers=API_HEADERS)
    assert response.status_code == 200
    body = response.json()
    assert body["object"] == "list"
    model = next(m for m in body["data"] if m["id"] == "test-model")
    assert model["capabilities"]["streaming"] is True


def test_chat_completion_openai_shape(client):
    setup_fake_model(client)
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": "Hallo"}]},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["object"] == "chat.completion"
    assert body["choices"][0]["message"]["content"] == "echo: Hallo"
    assert body["choices"][0]["finish_reason"] == "stop"
    assert body["usage"] == {"prompt_tokens": 7, "completion_tokens": 5, "total_tokens": 12}


def test_provider_receives_decrypted_api_key(client):
    setup_fake_model(client, api_key="very-secret")
    client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": "x"}]},
    )
    assert fake_llm.received["api_key"] == "very-secret"


def test_streaming_chunks_and_usage(client):
    setup_fake_model(client)
    deltas: list[str] = []
    usage = None
    saw_done = False
    with client.stream(
        "POST",
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": "Stream!"}],
            "stream": True,
        },
    ) as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        for line in response.iter_lines():
            if not line.startswith("data: "):
                continue
            payload = line[6:]
            if payload == "[DONE]":
                saw_done = True
                continue
            event = json.loads(payload)
            if event.get("usage"):
                usage = event["usage"]
            for choice in event.get("choices", []):
                content = choice.get("delta", {}).get("content")
                if content:
                    deltas.append(content)
    assert "".join(deltas) == "echo: Stream!"
    assert usage == {"prompt_tokens": 7, "completion_tokens": 5, "total_tokens": 12}
    assert saw_done is True


def test_unknown_model_404(client):
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "nope", "messages": [{"role": "user", "content": "x"}]},
    )
    assert response.status_code == 404
    assert response.json()["code"] == "MODEL_NOT_FOUND"


def test_auth_required(client):
    response = client.post(
        CHAT_URL, json={"model": "x", "messages": [{"role": "user", "content": "x"}]}
    )
    assert response.status_code == 401


def test_model_switch_without_restart(client):
    setup_fake_model(client, name="model-a")
    second = client.post(
        "/api/v1/admin/models",
        headers=ADMIN_HEADERS,
        json={"name": "model-b", "provider": "fake-llm", "litellm_model": "fake/b"},
    )
    assert second.status_code == 201
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "model-b", "messages": [{"role": "user", "content": "neu"}]},
    )
    assert response.status_code == 200
    assert response.json()["choices"][0]["message"]["content"] == "echo: neu"


def test_tokens_logged_in_api_log(make_client):
    from sqlalchemy import select

    def add_inspect(app):
        @app.get("/_test/api-log")
        async def api_log_rows():
            from app.db.database import get_session_factory
            from app.db.models import ApiLog

            async with get_session_factory()() as session:
                rows = (await session.execute(select(ApiLog))).scalars().all()
            return [
                {"route": row.route, "tokens_in": row.tokens_in, "tokens_out": row.tokens_out}
                for row in rows
            ]

    client = make_client(add_inspect)
    setup_fake_model(client)
    client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": "x"}]},
    )
    rows = client.get("/_test/api-log").json()
    entry = next(row for row in rows if row["route"] == CHAT_URL)
    assert entry["tokens_in"] == 7
    assert entry["tokens_out"] == 5


def test_passthrough_forwards_client_tools_and_surfaces_tool_calls(client):
    """F8: a client (e.g. the Morfira builder agent) may drive its own tool loop through the
    gateway — client `tools` reach the provider and tool_calls are surfaced in OpenAI format."""
    setup_fake_model(client)
    fake_llm.reset()
    fake_llm.plan_tool_calls([("create_page", {"slug": "x"})])
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": "build"}],
            "tools": [{"type": "function", "function": {"name": "create_page", "parameters": {}}}],
        },
    )
    assert response.status_code == 200, response.text
    msg = response.json()["choices"][0]["message"]
    assert msg["tool_calls"][0]["function"]["name"] == "create_page"
    assert "create_page" in fake_llm.received["tools"]


def test_passthrough_accepts_tool_role_and_assistant_tool_calls(client):
    """The next turn of a tool loop carries an assistant message with tool_calls + a `tool` result
    (with tool_call_id) — both must be accepted (not 422) and reach the provider."""
    setup_fake_model(client)
    fake_llm.reset()
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [
                {"role": "user", "content": "build"},
                {
                    "role": "assistant",
                    "content": None,
                    "tool_calls": [
                        {
                            "id": "call_0",
                            "type": "function",
                            "function": {"name": "create_page", "arguments": "{}"},
                        }
                    ],
                },
                {"role": "tool", "tool_call_id": "call_0", "content": "done"},
            ],
        },
    )
    assert response.status_code == 200, response.text
    assert "tool said: done" in response.json()["choices"][0]["message"]["content"]


def test_passthrough_accepts_multimodal_content_blocks(client):
    """F8b: a vision request (ai_vision_extract) sends content as a text+image_url block array — the
    gateway must accept it (not 422) and forward the blocks unchanged to a multimodal model.

    Das Modell ist **lokal**: An ein externes geht ein Bild ab Werk nicht (ADR-051)."""
    setup_fake_model(client, data_location="local")
    fake_llm.reset()
    blocks = [
        {"type": "text", "text": "Was steht auf dem Bild?"},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
    ]
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": blocks}]},
    )
    assert response.status_code == 200, response.text
    assert fake_llm.received["messages"][-1][1] == blocks
