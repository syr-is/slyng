"""What goes into a message."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol, TypeAlias, TypedDict, Unpack

from ._files import upload
from ._proto import bot_pb2 as pb
from ._rpc import Rpc
from .content import (
    Attachment,
    Embed,
    FileInput,
    Row,
    attachment_to_wire,
    embed_to_wire,
    row_to_wire,
)


class HasId(Protocol):
    @property
    def id(self) -> str: ...


Ref: TypeAlias = str | HasId
"""An id, or anything that has one."""


def id_of(ref: Ref) -> str:
    return ref if isinstance(ref, str) else ref.id


def maybe_id(ref: Ref | None) -> str | None:
    return None if ref is None else id_of(ref)


class EditOptions(TypedDict, total=False):
    embeds: Sequence[Embed]
    """An empty list takes them away."""
    components: Sequence[Row]
    """Rows of buttons and menus. An empty list takes them away."""


class TextOptions(TypedDict, total=False):
    reply_to: Ref | Sequence[Ref]
    """The messages this one answers."""
    files: Sequence[FileInput]
    """Uploaded first, in this order."""
    attachments: Sequence[Attachment]
    """Files that are already on the server, for example from another message."""


class MessageOptions(EditOptions, TextOptions, total=False):
    pass


def refs(ref: Ref | Sequence[Ref]) -> list[str]:
    if isinstance(ref, str) or not isinstance(ref, Sequence):
        return [id_of(ref)]
    return [id_of(one) for one in ref]


async def body_to_wire(
    rpc: Rpc,
    # Where its files are for. Left out if the bot can't see that place itself.
    channel_id: str | None,
    content: str | None,
    **options: Unpack[MessageOptions],
) -> pb.MessageBody:
    embeds = options.get("embeds")
    components = options.get("components")
    # Before uploading, as a mistake in a button shows here.
    body = pb.MessageBody(
        content=content,
        embeds=[embed_to_wire(one) for one in embeds or ()],
        components=[row_to_wire(row) for row in components or ()],
        clear_embeds=embeds is not None and not embeds,
        clear_components=components is not None and not components,
        reply_to=refs(options.get("reply_to", [])),
        attachments=[attachment_to_wire(one) for one in options.get("attachments", ())],
    )
    for file in options.get("files", ()):
        body.attachments.append(attachment_to_wire(await upload(rpc, file, channel_id)))
    return body
