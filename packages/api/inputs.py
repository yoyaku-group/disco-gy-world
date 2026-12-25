"""Types of the values the routes accept, with their ranges and lengths."""

from typing import Annotated

from fastapi import Path, Query

ReleaseId = Annotated[int, Path(ge=1, le=2**31 - 1)]
Name = Annotated[str, Path(min_length=1, max_length=300)]
Slug = Annotated[str, Path(min_length=1, max_length=100)]
Text = Annotated[str | None, Query(max_length=300)]
Year = Annotated[int | None, Query(ge=0, le=9999)]
Offset = Annotated[int, Query(ge=0, le=1_000_000)]
