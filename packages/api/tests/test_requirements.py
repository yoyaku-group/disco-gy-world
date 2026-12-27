"""The image installs the lock: every package of requirements.txt is there, with its hashes."""

from pathlib import Path

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

API = Path(__file__).resolve().parent.parent
REQUIREMENTS = API / "requirements.txt"
LOCK = API / "requirements.lock"


def read_lock(text: str) -> dict:
    """Entries of a lock text: canonical name -> (pinned version, sha256 hashes)."""
    entries: dict = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("--hash="):
            algorithm, _, digest = line.removeprefix("--hash=").partition(":")
            if entries and algorithm == "sha256" and digest:
                entries[next(reversed(entries))][1].append(digest)
            continue
        pinned = Requirement(line.removesuffix("\\").strip())
        version = next(s.version for s in pinned.specifier if s.operator == "==")
        entries[canonicalize_name(pinned.name)] = (version, [])
    return entries


def wanted(text: str) -> list:
    """The requirements of a text, comments left out."""
    return [
        Requirement(line) for line in text.splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    ]


def problems(required: str, lock: str) -> list:
    """What the lock text lacks for the required text, given both as text."""
    entries = read_lock(lock)
    found = []
    for need in wanted(required):
        name = canonicalize_name(need.name)
        if name not in entries:
            found.append(f"{name} is not in the lock")
            continue
        version, hashes = entries[name]
        if not need.specifier.contains(version, prereleases=True):
            found.append(f"{name} {version} does not fit {need.specifier}")
        if not hashes:
            found.append(f"{name} {version} has no sha256 hash")
    return found


def without_entry(text: str, name: str) -> str:
    """The lock text with the entry of `name` taken out."""
    kept, dropped = [], False
    for raw in text.splitlines():
        if raw[:1].isalnum():  # a line that opens an entry
            dropped = raw.startswith(f"{name}==")
        if not dropped:
            kept.append(raw)
    return "\n".join(kept) + "\n"


def test_every_package_is_locked_at_an_accepted_version():
    assert problems(REQUIREMENTS.read_text(encoding="utf-8"), LOCK.read_text(encoding="utf-8")) == []


def test_every_entry_has_a_hash():
    entries = read_lock(LOCK.read_text(encoding="utf-8"))
    assert entries
    for name, (version, hashes) in entries.items():
        assert hashes, f"{name} {version} has no sha256 hash"


def test_a_package_taken_out_of_the_lock_is_seen(tmp_path):
    copy = tmp_path / "requirements.lock"
    copy.write_text(without_entry(LOCK.read_text(encoding="utf-8"), "httpx"), encoding="utf-8")
    lock = copy.read_text(encoding="utf-8")
    assert "httpx" not in read_lock(lock)
    assert "httpx is not in the lock" in problems(REQUIREMENTS.read_text(encoding="utf-8"), lock)
