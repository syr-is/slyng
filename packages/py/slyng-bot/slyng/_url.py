from __future__ import annotations

import asyncio

import httpx

from . import _core as core
from .errors import SlyngError


def parse(text: str) -> httpx.URL | None:
    """None if it isn't a whole address."""
    try:
        url = httpx.URL(text)
    except (httpx.InvalidURL, TypeError):
        return None
    return url if url.scheme and url.host else None


def _host(url: httpx.URL) -> str:
    host = url.raw_host.decode("ascii")
    return f"[{host}]" if ":" in host else host


def address_of(text: str, allow_insecure: bool) -> tuple[str, bool]:
    """Where a site is, and whether the way there is encrypted."""
    url = parse(text)
    if url is None:
        raise SlyngError("bad_url", "The url should look like https://app.slyng.gg")
    port = "" if url.port is None else str(url.port)
    return core.check_address(url.scheme, _host(url), port, allow_insecure)


def origin_of(text: str) -> str:
    url = parse(text)
    if url is None:
        raise ValueError("The address of a site should look like https://app.slyng.gg")
    port = "" if url.port is None else f":{url.port}"
    return f"{url.scheme}://{_host(url)}{port}"


async def fetch_text(url: str) -> str:
    """What is there, in at most 10 seconds and without following it anywhere else."""
    async with asyncio.timeout(10), httpx.AsyncClient(timeout=10) as http:
        answer = await http.get(url)
    if not answer.is_success:
        raise RuntimeError(f"{url} answered {answer.status_code}")
    return answer.text
