"""Encryption of what the database keeps for later use (Fernet, WORLD_SECRET_KEY)."""

import hashlib
import json
import os

from cryptography.fernet import Fernet, InvalidToken


def _box() -> Fernet | None:
    try:
        return Fernet(os.environ.get("WORLD_SECRET_KEY", "").strip().encode())
    except ValueError:
        return None


def ready() -> bool:
    return _box() is not None


def seal(*values: str) -> str:
    return _box().encrypt(json.dumps(values).encode()).decode()


def unseal(sealed: str | None) -> list[str] | None:
    """The values, or None when there are none or the key has changed since."""
    box = _box()
    if not sealed or box is None:
        return None
    try:
        return json.loads(box.decrypt(sealed.encode()))
    except InvalidToken:
        return None


def fingerprint(token: str) -> str:
    """What is stored in place of a random token that only has to be recognised."""
    return hashlib.sha256(token.encode()).hexdigest()
