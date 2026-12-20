"""First-party data source plugin: ingest files from a SharePoint / OneDrive document library.

Uses the Microsoft Graph API with **app-only** auth (OAuth2 client-credentials — no interactive
flow): the client secret comes from the source's encrypted secret.

Config (the client_secret is merged in from the source's encrypted secret — see effective_config):
  {
    "tenant_id": "…",          # Entra ID tenant
    "client_id": "…",          # app registration
    "client_secret": "…",      # from the encrypted secret, never plaintext config
    "drive_id": "…",           # the document library's drive id
    "extensions": [".pdf", ".docx", ".md"],  # optional file-extension filter
    "max_documents": 500,
    "timeout_s": 30
  }

Walks the drive recursively (Graph ``children``) and downloads each file via its pre-authenticated
download URL; the bytes pass through with the file's MIME so the matching parser ingests them.
Incremental sync keys on the Graph item id. Per-item SharePoint permissions are not mirrored —
set a source-level ACL (config.acl) to scope the source."""

from typing import Any
from urllib.parse import quote

import httpx

from app.pluginkernel.contracts import DataSourcePlugin, RawDocument, SourceItem

DEFAULT_MAX_DOCUMENTS = 500
DEFAULT_TIMEOUT_S = 30
_GRAPH = "https://graph.microsoft.com/v1.0"


def _extension(name: str) -> str:
    return name[name.rfind(".") :].lower() if "." in name else ""


class SharepointSource(DataSourcePlugin):
    def __init__(self, transport: httpx.BaseTransport | None = None) -> None:
        super().__init__()
        # Tests inject an httpx.MockTransport; the registry instantiates no-arg (real network).
        self._transport = transport

    def _client(self, config: dict[str, Any]) -> httpx.AsyncClient:
        timeout = float(config.get("timeout_s", DEFAULT_TIMEOUT_S))
        return httpx.AsyncClient(transport=self._transport, timeout=timeout, follow_redirects=True)

    async def _token(self, config: dict[str, Any], client: httpx.AsyncClient) -> str:
        tenant = config["tenant_id"]
        response = await client.post(
            f"https://login.microsoftonline.com/{quote(str(tenant))}/oauth2/v2.0/token",
            data={
                "grant_type": "client_credentials",
                "client_id": str(config["client_id"]),
                "client_secret": str(config["client_secret"]),
                "scope": "https://graph.microsoft.com/.default",
            },
        )
        response.raise_for_status()
        return str(response.json()["access_token"])

    async def discover(self, config: dict[str, Any]) -> list[SourceItem]:
        drive_id = config.get("drive_id")
        if not drive_id:
            raise ValueError("SharePoint data source config requires 'drive_id'")
        max_documents = int(config.get("max_documents", DEFAULT_MAX_DOCUMENTS))
        extensions = config.get("extensions")
        allowed = {str(ext).lower() for ext in extensions} if extensions else None

        items: list[SourceItem] = []
        async with self._client(config) as client:
            headers = {"Authorization": f"Bearer {await self._token(config, client)}"}
            queue = [f"{_GRAPH}/drives/{drive_id}/root/children"]
            while queue and len(items) < max_documents:
                url: str | None = queue.pop(0)
                while url and len(items) < max_documents:
                    response = await client.get(url, headers=headers)
                    response.raise_for_status()
                    data = response.json()
                    for entry in data.get("value", []):
                        if "folder" in entry:
                            queue.append(f"{_GRAPH}/drives/{drive_id}/items/{entry['id']}/children")
                        elif "file" in entry:
                            name = entry.get("name", entry["id"])
                            if allowed is not None and _extension(name) not in allowed:
                                continue
                            items.append(
                                SourceItem(
                                    uri=f"sharepoint:{drive_id}/{entry['id']}",
                                    metadata={
                                        "download_url": entry.get("@microsoft.graph.downloadUrl"),
                                        "name": name,
                                        "mime": (entry.get("file") or {}).get("mimeType"),
                                    },
                                )
                            )
                            if len(items) >= max_documents:
                                break
                    url = data.get("@odata.nextLink")
        return items

    async def fetch(self, item: SourceItem, config: dict[str, Any]) -> RawDocument:
        download_url = item.metadata.get("download_url")
        async with self._client(config) as client:
            if download_url:  # pre-authenticated, no token needed
                response = await client.get(download_url)
            else:
                drive_id, item_id = item.uri.removeprefix("sharepoint:").split("/", 1)
                headers = {"Authorization": f"Bearer {await self._token(config, client)}"}
                response = await client.get(
                    f"{_GRAPH}/drives/{drive_id}/items/{item_id}/content", headers=headers
                )
            response.raise_for_status()
        mime = item.metadata.get("mime") or (
            (response.headers.get("content-type") or "").split(";", 1)[0].strip() or None
        )
        name = str(item.metadata.get("name") or item.uri)
        return RawDocument(content=response.content, filename=name, mime_type=mime)
