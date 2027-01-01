"""From what arrives to plain Python objects."""

from __future__ import annotations

from dataclasses import fields
from datetime import datetime
from typing import Any, TypeVar

from google.protobuf.message import Message

T = TypeVar("T")

_shapes: dict[type, list[tuple[str, bool, bool]]] = {}


def when(text: str) -> datetime | None:
    """None also for what isn't a time: others can write it, such as in an embed."""
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return None


def maybe(data: Message, name: str) -> Any:
    """The value of an optional field, or None."""
    return getattr(data, name) if data.HasField(name) else None


def read(cls: type[T], data: Message) -> T:
    """A dataclass whose fields are called like those of the message."""
    shape = _shapes.get(cls)
    if shape is None:
        known = data.DESCRIPTOR.fields_by_name
        shape = _shapes[cls] = [
            (f.name, known[f.name].has_presence, "datetime" in str(f.type))
            for f in fields(cls)  # type: ignore[arg-type]
        ]
    values: dict[str, Any] = {}
    for name, optional, is_date in shape:
        value = getattr(data, name) if not optional or data.HasField(name) else None
        values[name] = when(value) if is_date and value is not None else value
    return cls(**values)
