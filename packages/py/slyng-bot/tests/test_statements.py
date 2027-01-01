"""Dashboards and signing in, with statements from the shared cases and a site on this computer."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import pytest

from slyng import _core
from slyng.dashboard import LaunchError, verify_dashboard_launch
from slyng.sign_in import SignInError, verify_id_token, verify_logout_token

from .test_conformance import load

CASES = {case["name"]: case for case in load("statements")}
NOW = CASES["dashboard: is fine"]["args"][2]


@pytest.fixture(autouse=True)
def then(monkeypatch: pytest.MonkeyPatch) -> None:
    """The cases are about one moment."""
    monkeypatch.setattr(_core, "now", lambda: float(NOW))


@asynccontextmanager
async def serving(
    files: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[list[str]]:
    """Answers for https://chat.example, which the statements are from."""
    asked: list[str] = []

    async def fetch(url: str) -> str:
        asked.append(url)
        return json.dumps(files[url.removeprefix("https://chat.example")])

    monkeypatch.setattr("slyng.dashboard.fetch_text", fetch)
    monkeypatch.setattr("slyng.sign_in.fetch_text", fetch)
    monkeypatch.setattr("slyng.dashboard._known", {})
    monkeypatch.setattr("slyng.sign_in._known", {})
    yield asked


async def test_dashboard(monkeypatch: pytest.MonkeyPatch) -> None:
    statement = json.loads(CASES["dashboard: a good signature"]["args"][0])
    expected = {name: statement[name] for name in ("site", "audience", "bot", "nonce")}
    key = {"id": "#1", "publicKeyMultibase": statement["site_key"]}
    document = {"verificationMethod": [key], "authentication": ["#1"]}
    async with serving({"/.well-known/did.json": document}, monkeypatch) as asked:
        launch = await verify_dashboard_launch(
            statement, **{**expected, "site": "https://CHAT.example/"}
        )
        assert launch["profile"]["display_name"] == 'Zoë "Z" 👋'
        assert "friends" not in launch
        social = json.loads(CASES["dashboard: signed with friends"]["args"][0])
        launch = await verify_dashboard_launch(social, **expected)
        assert launch["friends"] == ["did:syr:z6MkBo", "did:syr:z6MkAda"]
        assert len(asked) == 1
        for change, code in (
            ({"private_id": "pid_2"}, "bad_signature"),
            ({"bot": "x"}, "wrong_bot"),
        ):
            with pytest.raises(LaunchError) as caught:
                await verify_dashboard_launch({**statement, **change}, **expected)
            assert caught.value.code == code


async def test_sign_in(monkeypatch: pytest.MonkeyPatch) -> None:
    case = CASES["token: gives the claims"]
    token, _, wanted, x = case["args"]
    expected = {"site": wanted["site"], "client_id": wanted["clientId"]}
    files: dict[str, Any] = {
        "/.well-known/openid-configuration": {
            "issuer": "https://chat.example",
            "jwks_uri": "https://chat.example/jwks",
        },
        "/jwks": {"keys": [{"kty": "OKP", "crv": "Ed25519", "kid": "one", "x": x}]},
    }
    async with serving(files, monkeypatch):
        claims = await verify_id_token(token, **expected, nonce=wanted["nonce"])
        assert claims == json.loads(case["gives"])
        logout = CASES["token: logout, for several"]["args"][0]
        assert (await verify_logout_token(logout, **expected))["sub"] == "pid_1"
        with pytest.raises(SignInError) as caught:
            await verify_id_token(token, **expected, nonce="other")
        assert caught.value.code == "wrong_nonce"
    files["/.well-known/openid-configuration"]["jwks_uri"] = "https://evil.example/jwks"
    async with serving(files, monkeypatch):
        with pytest.raises(RuntimeError, match="describes another site"):
            await verify_id_token(token, **expected, nonce=wanted["nonce"])


async def test_in_other_threads() -> None:
    """A website may check in threads of its own."""
    keys = await asyncio.gather(*(asyncio.to_thread(_core.new_key) for _ in range(20)))
    assert len(set(keys)) == 20


async def test_fetching(monkeypatch: pytest.MonkeyPatch) -> None:
    from slyng._url import fetch_text

    async def serve(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        line = await reader.readline()
        await reader.readuntil(b"\r\n\r\n")
        moved = b"302 Found\r\nlocation: /ok" if b"/moved" in line else b"200 OK"
        writer.write(b"HTTP/1.1 " + moved + b"\r\ncontent-length: 2\r\n\r\nhi")
        await writer.drain()
        writer.close()

    server = await asyncio.start_server(serve, "127.0.0.1", 0)
    url = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}"
    assert await fetch_text(f"{url}/ok") == "hi"
    with pytest.raises(RuntimeError, match="answered 302"):
        await fetch_text(f"{url}/moved")
    server.close()
