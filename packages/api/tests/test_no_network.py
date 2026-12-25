"""The guard of conftest.py: a test may call a fake on 127.0.0.1, and nothing else."""

import asyncio

import httpx
import pytest

ELSEWHERE = ["http://shop.invalid/", "http://localhost:9/", "http://127.0.0.2:9/", "http://[::1]:9/",
             "http://127.0.0.1.shop.invalid/", "http://127.0.0.1@shop.invalid/"]


@pytest.mark.parametrize("url", ELSEWHERE)
def test_elsewhere_is_refused(url):
    with pytest.raises(AssertionError, match="unexpected network call: GET"):
        httpx.get(url)


@pytest.mark.parametrize("url", ELSEWHERE)
def test_elsewhere_is_refused_to_async_calls(url):
    async def ask():
        async with httpx.AsyncClient() as client:
            await client.get(url)

    with pytest.raises(AssertionError, match="unexpected network call: GET"):
        asyncio.run(ask())


def test_this_machine_is_called():
    """Nobody listens on port 9: the call was made, and refused by the machine itself."""
    async def ask():
        async with httpx.AsyncClient() as client:
            await client.get("http://127.0.0.1:9/")

    with pytest.raises(httpx.ConnectError):
        httpx.get("http://127.0.0.1:9/")
    with pytest.raises(httpx.ConnectError):
        asyncio.run(ask())
