"""Files kept beside the catalogue: written whole, or left as they were."""

import contextlib
import json
import os
import tempfile
from pathlib import Path


def replace_json(path: Path, data: object) -> None:
    """Write next to the file, then swap: a crash or a full disk leaves the old one whole."""
    temporary = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        # A name of its own: during a redeploy two processes can write together.
        with tempfile.NamedTemporaryFile(
            "w", encoding="utf-8", dir=path.parent, prefix=path.name, suffix=".tmp", delete=False
        ) as f:
            temporary = f.name
            json.dump(data, f, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temporary, path)
    except BaseException:
        if temporary:
            with contextlib.suppress(OSError):
                os.unlink(temporary)
        raise
