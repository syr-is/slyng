"""The cases in packages/rust/slyng-bot-core/conformance.

The crate and the library for TypeScript run the same ones.
"""

from __future__ import annotations

import asyncio
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest
from google.protobuf.json_format import MessageToDict, ParseDict
from wasmtime.component import Record, Variant

from slyng import (
    Button,
    Choice,
    Command,
    Embed,
    EmbedField,
    Form,
    FormField,
    Menu,
    MenuOption,
    Option,
    Permissions,
    Subcommand,
    _core,
)
from slyng import content as to
from slyng.interactions import CommandOptions

from .conftest import Connected
from .fake_server import FakeServer

CASES = Path(__file__).parents[4] / "packages/rust/slyng-bot-core/conformance"


def load(name: str) -> list[Any]:
    cases: list[Any] = json.loads((CASES / f"{name}.json").read_text("utf-8"))
    assert cases
    return cases


def snake(name: str) -> str:
    return re.sub(r"(?<!^)([A-Z])", r"_\1", name).lower()


def kebab(name: str) -> str:
    return snake(name).replace("_", "-")


def camel(name: str) -> str:
    return re.sub(r"[-_](\w)", lambda found: found[1].upper(), name)


RECORDS = {
    "refusal": "retryAfterMs slyngError slyngErrorReason missingPermission errorCode",
    "place": "serverId action edits",
}


def given(value: Any, optional: str = "") -> Any:
    """Arguments for the core. Bytes are written as ``{"hex": …}``."""
    if type(value) is int:
        return float(value)
    if not isinstance(value, dict):
        return value
    if "hex" in value:
        return bytes.fromhex(value["hex"])
    if "tag" in value:
        return Variant(value["tag"], given(value.get("val")))
    record = Record()
    if "status" in value:
        optional = RECORDS["refusal"]
    for name in optional.split():
        setattr(record, kebab(name), None)
    for name, one in value.items():
        # The only one that isn't a time or a number of an event.
        setattr(record, kebab(name), one if name == "status" else given(one))
    return record


def plain(value: Any) -> Any:
    """What the core gives, as the cases write it. What isn't there is left out."""
    if isinstance(value, Record):
        members = {camel(name): plain(one) for name, one in vars(value).items()}
        return {name: one for name, one in members.items() if one is not None}
    if isinstance(value, list):
        return [plain(one) for one in value]
    return value


def without_none(value: Any) -> Any:
    if isinstance(value, dict):
        return {name: without_none(one) for name, one in value.items() if one is not None}
    return [without_none(one) for one in value] if isinstance(value, list) else value


def tagged(value: Any, wanted: Any) -> Any:
    """wasmtime leaves the tag of a variant out where the type of what is in it says enough."""
    if isinstance(wanted, dict) and "tag" in wanted:
        if not isinstance(value, Variant):
            value = Variant(wanted["tag"], value)
        found = {"tag": value.tag, "val": plain(value.payload)}
        return {name: one for name, one in found.items() if one is not None}
    return plain(value)


PLAIN_CASES = [case for name in ("rules", "signing", "statements") for case in load(name)]


@pytest.mark.parametrize("case", PLAIN_CASES, ids=lambda case: case["name"])
def test_core(case: Any) -> None:
    interface, name = case["call"].split(".")
    function = kebab(name)
    places = {"sign-call": 3}
    args = [
        given(one, RECORDS["place"] if places.get(function) == i else "")
        for i, one in enumerate(case["args"])
    ]
    if function == "after-failure":
        args[3] = case["args"][3]
    answer = _core.core().call(interface, function, *args)
    wanted = without_none(case["gives"])
    found: Any
    is_result = interface == "statements" and function.startswith(("read", "verify"))
    is_result = is_result or function in (
        "check-address",
        "check-token",
        "public-key",
        "sign-call",
        "key-proof",
        "check-own-key",
        "ask",
        "read-answer",
    )
    if is_result and isinstance(answer, Variant):
        refused, answer = answer.tag == "err", answer.payload
    else:
        refused = is_result and isinstance(answer, Record)
    found = {"throws": plain(answer)} if refused else tagged(answer, wanted)
    assert found == wanted


@pytest.mark.parametrize("case", load("sessions"), ids=lambda case: case["name"])
def test_session(case: Any) -> None:
    core = _core.core()
    session = core.call("live", "[constructor]session", given(case["timing"]))
    for step in case["steps"]:
        args = [given(one) for one in step["args"]]
        found = core.call("live", f"[method]session.{step['call']}", session, *args)
        wanted = without_none(step["gives"])
        assert tagged(found, wanted) == wanted, step


def names(options: dict[str, Any]) -> dict[str, Any]:
    return {snake(name): value for name, value in options.items()}


def option(data: dict[str, Any]) -> Option | Subcommand:
    data = dict(data)
    if data["type"] == "subcommand":
        inside = [option(one) for one in data["options"]]
        options = [one for one in inside if isinstance(one, Option)]
        return Subcommand(data["name"], data["description"], options)
    data["choices"] = [Choice(**one) for one in data.get("choices", [])]
    return Option(**data)


def permissions(names: str | list[str]) -> Permissions:
    bits = Permissions(0)
    for name in [names] if isinstance(names, str) else names:
        bits |= Permissions[name]
    return bits


def component(data: dict[str, Any]) -> Button | Menu:
    data = names(data)
    if data.pop("type") == "button":
        return Button(**data)
    data["options"] = [MenuOption(**one) for one in data["options"]]
    return Menu(**data)


def built(what: str, data: dict[str, Any]) -> Any:
    data = names(data)
    if what == "Row":
        return to.row_to_wire([component(one) for one in data["components"]])
    if what == "Embed":
        if "timestamp" in data:
            data["timestamp"] = datetime.fromisoformat(data["timestamp"])
        data["fields"] = [EmbedField(**one) for one in data.get("fields", [])]
        return to.embed_to_wire(Embed(**data))
    if what == "Form":
        data["fields"] = [FormField(**names(one)) for one in data["fields"]]
        return to.form_to_wire(Form(**data))
    data["options"] = [option(one) for one in data.get("options", [])]
    for name in ("required_permissions", "bot_permissions"):
        if name in data:
            data[name] = permissions(data[name])
    return to.command_to_wire(Command(**data))


@pytest.mark.parametrize("case", load("builders"), ids=lambda case: case["name"])
def test_builders(case: Any) -> None:
    found = built(case["what"], case["data"])
    assert found == ParseDict(case["wire"], type(found)()), MessageToDict(found)


@pytest.mark.parametrize("case", load("permissions"), ids=lambda case: str(case["args"]))
def test_permissions(case: Any) -> None:
    call, args = case["call"], case["args"]
    if call == "bits":
        assert str(int(permissions(args[0]))) == case["gives"]
        return
    mine = Permissions(int(args[0]))
    wanted = [Permissions[name] for name in args[1]] if len(args) > 1 else []
    found: dict[str, Any] = {"has": mine.allows, "any": mine.allows_any, "names": mine.names}
    assert found[call](*wanted) == case["gives"]


def at(value: Any, path: str) -> Any:
    """``message.reactions.0.count``, from what a listener got."""
    found = value
    for name in path.split("."):
        if found is None:
            return None
        if isinstance(found, CommandOptions):
            found = found.subcommand if name == "subcommand" else found.get(name)
        elif isinstance(found, dict):
            found = found.get(name)
        elif isinstance(found, list):
            # A row is a list of components here.
            if name != "components":
                found = found[int(name)] if int(name) < len(found) else None
        elif name == "url" and isinstance(found, Menu):
            found = None
        else:
            found = getattr(found, snake(name))
    if isinstance(found, datetime):
        return to.time_to_wire(found)
    return found


async def test_events(connect: Connected) -> None:
    fake, client = await connect()
    for case in load("events"):
        await check_event(case, fake, client)


async def check_event(case: Any, fake: FakeServer, client: Any) -> None:
    text = json.dumps(case["frame"]).replace(
        '"now"', json.dumps(datetime.now(timezone.utc).isoformat())
    )
    waiting: list[Any] = [
        asyncio.create_task(client.wait_for(snake(one["event"]), timeout=2))
        for one in case["expect"]
    ]
    await asyncio.sleep(0)
    fake.send(**json.loads(text))
    for task, expected in zip(waiting, case["expect"], strict=True):
        got = await task
        args = got if isinstance(got, tuple) else (got,)
        assert len(args) == len(expected["args"]), case["name"]
        for arg, wanted in zip(args, expected["args"], strict=True):
            if wanted is None:
                assert arg is None, case["name"]
            for path, value in (wanted or {}).items():
                assert at(arg, path) == value, f"{case['name']}: {path}"


def test_built_from_this_core() -> None:
    made = json.loads((CASES.parent / "built-from.json").read_text("utf-8"))
    assert _core.core().call("calls", "source-hash") == made["source"]
