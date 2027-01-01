from __future__ import annotations

import asyncio
import io
import os
import time
from collections.abc import AsyncIterator
from pathlib import Path
from typing import BinaryIO

import httpx

from ._proto import bot_pb2 as pb
from ._read import read
from ._rpc import Rpc
from ._tables import FILE_TYPES, FINISH_UPLOAD_MS, UPLOAD_STALLED_MS
from .content import Attachment, File, FileInput
from .errors import SlyngError

_CHUNK = 64 * 1024


async def _chunks(source: BinaryIO, size: int) -> AsyncIterator[bytes]:
    """Only as much as was said, should a file still be growing."""
    left = size
    while left > 0:
        chunk = await asyncio.to_thread(source.read, min(left, _CHUNK))
        if not chunk:
            return
        left -= len(chunk)
        yield chunk


async def _put(url: str, type: str, size: int, source: BinaryIO) -> None:
    headers = {"content-type": type, "content-length": str(size)}
    try:
        async with httpx.AsyncClient(timeout=UPLOAD_STALLED_MS / 1000) as http:
            answer = await http.put(url, content=_chunks(source, size), headers=headers)
    except httpx.TimeoutException:
        why = "storage stopped answering"
    except httpx.HTTPError as error:
        why = str(error) or "storage hung up"
    else:
        if answer.is_success:
            return
        why = f"storage answered {answer.status_code}"
    raise SlyngError("upload_failed", f"The file could not be uploaded: {why}")


async def upload(rpc: Rpc, given: FileInput, channel_id: str | None) -> Attachment:
    file = given if isinstance(given, File) else File(given)
    data = file.data
    path = Path(data) if isinstance(data, str | os.PathLike) else None
    filename = file.name or (path.name if path else "file")
    ending = os.path.splitext(filename)[1][1:].lower()
    type = file.type or FILE_TYPES.get(ending, "application/octet-stream")

    source: BinaryIO
    if path:
        source = await asyncio.to_thread(path.open, "rb")
        size = os.fstat(source.fileno()).st_size
    elif not isinstance(data, bytes | str | os.PathLike) and file.size is not None:
        source, size = data, file.size
    else:
        content = data if isinstance(data, bytes) else await asyncio.to_thread(_all_of, data)
        source, size = io.BytesIO(content), len(content)
    try:
        if not size:
            raise SlyngError("invalid", f"{filename} is empty")
        asked = pb.StartUploadRequest(
            filename=filename, mime_type=type, size=size, channel_id=channel_id
        )
        started = await rpc.start_upload(asked)
        await _put(started.signed_url, type, size, source)
    finally:
        if path:
            source.close()

    finish = pb.FinishUploadRequest(
        upload_id=started.upload_id, width=file.width, height=file.height
    )
    until = time.monotonic() + FINISH_UPLOAD_MS / 1000
    wait = 1.0
    while True:
        try:
            return read(Attachment, await rpc.finish_upload(finish))
        except SlyngError as error:
            # Storage doesn't have it yet, or we never heard back. Asking twice does no harm.
            again = error.code in ("unavailable", "conflict", "timeout")
            if not again or time.monotonic() + wait > until:
                raise
        await asyncio.sleep(wait)
        wait = min(wait * 1.5, 10)


def _all_of(data: object) -> bytes:
    assert hasattr(data, "read"), "A file is a path, bytes, or something to read from"
    return bytes(data.read())
