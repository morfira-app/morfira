"""Ingestion API: upload, document management, source sync trigger.

**Reading is a user permission, ingesting and deleting are administration (ADR-035).** The list is
open to every `api` key, but shows only what the caller may see. Uploading, deleting and triggering
a synchronization require `admin`: with the plain `api` scope one could ingest into any collection
with a freely chosen ACL, overwrite an existing document under the same file name together with its
ACL (`_upsert_document`), and permanently delete any document. The only callers (Core Console, Core
UI, interlocking harness) talk with the admin key anyway; an end user creates knowledge through the
notes, which have their own permission check."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Form, UploadFile

from app.api.auth import require_admin_key, require_api_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.knowledge import documents
from app.knowledge.ingestion import ingest_file
from app.knowledge.retriever import get_collection_by_name
from app.knowledge.sync import sync_source

router = APIRouter(
    prefix="/api/v1",
    tags=["ingestion"],
    dependencies=[
        Depends(require_api_key),
        Depends(rate_limit("ingestion", "rate_limit_ingestion_per_minute", 60)),
    ],
)

_admin = Depends(require_admin_key)


@router.post("/ingestion/upload", dependencies=[_admin])
async def upload_document(
    file: UploadFile, collection: str = Form(...), acl: str | None = Form(None)
) -> dict[str, Any]:
    target = await get_collection_by_name(collection)
    content = await file.read()
    if not content:
        raise ApiError(400, "EMPTY_FILE", "Uploaded file is empty")
    acl_tokens = [a.strip() for a in acl.split(",") if a.strip()] if acl else None
    return await ingest_file(
        target, file.filename or "upload", content, file.content_type, acl=acl_tokens
    )


@router.get("/documents")
async def list_documents(collection: str | None = None) -> list[dict[str, Any]]:
    return await documents.list_documents(collection)


@router.delete("/documents/{document_id}", status_code=204, dependencies=[_admin])
async def delete_document(document_id: uuid.UUID) -> None:
    await documents.delete_document(document_id)


@router.post("/sync/{source_id}", dependencies=[_admin])
async def trigger_sync(source_id: uuid.UUID) -> dict[str, Any]:
    return await sync_source(source_id)
