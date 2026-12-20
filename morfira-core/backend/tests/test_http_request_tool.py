"""SSRF protection and seam enforcement of the http_request tool."""

import http_request_tool as hrt
import httpx

from app.pluginkernel.contracts import ToolContext


class StubSettings:
    def __init__(self, allowlist: list[str] | None = None):
        self._allowlist = allowlist or []

    def get_json(self, key: str, default=None):
        if key == "http_request_url_allowlist":
            return self._allowlist
        return default

    def get_int(self, key: str, default: int = 0) -> int:
        return default


def make_ctx(allowlist: list[str] | None = None) -> ToolContext:
    return ToolContext(settings=StubSettings(allowlist), session_factory=None)  # type: ignore[arg-type]


# --- pure guard functions ---


def test_empty_allowlist_blocks_everything():
    error = hrt.check_url_allowed("https://example.com/x", [])
    assert error is not None and "allowlist is empty" in error


def test_non_http_scheme_blocked():
    error = hrt.check_url_allowed("file:///etc/passwd", ["file://"])
    assert error is not None and "scheme" in error


def test_prefix_mismatch_blocked():
    error = hrt.check_url_allowed("https://evil.example/x", ["https://api.example.com"])
    assert error is not None


def test_matching_prefix_allowed():
    assert hrt.check_url_allowed("https://api.example.com/v1", ["https://api.example.com"]) is None


async def test_private_host_blocked():
    error = await hrt.ensure_public_host("127.0.0.1")
    assert error is not None and "non-public" in error


# --- tool behaviour ---


async def test_post_rejected_as_external_write():
    tool = hrt.HttpRequestTool()
    result = await tool.run({"url": "https://api.example.com", "method": "POST"}, make_ctx())
    assert result.error is True
    assert "approval" in result.content.lower()


async def test_unlisted_url_rejected():
    tool = hrt.HttpRequestTool()
    result = await tool.run({"url": "https://example.com"}, make_ctx(["https://other.com"]))
    assert result.error is True


async def test_private_target_rejected_despite_allowlist():
    tool = hrt.HttpRequestTool()
    result = await tool.run({"url": "http://127.0.0.1/admin"}, make_ctx(["http://127.0.0.1"]))
    assert result.error is True
    assert "non-public" in result.content


async def test_successful_get(monkeypatch):
    async def allow_all(hostname: str) -> str | None:
        return None

    monkeypatch.setattr(hrt, "ensure_public_host", allow_all)
    tool = hrt.HttpRequestTool()
    tool.transport = httpx.MockTransport(
        lambda request: httpx.Response(200, text="hello from mock")
    )
    result = await tool.run(
        {"url": "https://api.example.com/v1"}, make_ctx(["https://api.example.com"])
    )
    assert result.error is False
    assert "hello from mock" in result.content
    assert result.data["status_code"] == 200
