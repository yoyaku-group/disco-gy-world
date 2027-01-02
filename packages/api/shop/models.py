"""Shapes of the answers, published in /api/openapi.json."""

from typing import Literal, Optional

from pydantic import BaseModel, Field

Mode = Literal["off", "preview", "on"]
State = Literal["buy", "reserve", "preorder", "soon", "sold_out", "unavailable"]
Reason = Literal[
    "sold_out", "held", "hidden", "no_price", "reserve", "preorder", "soon", "not_purchasable"
]


class Price(BaseModel):
    amount_minor: int = Field(description="Tax included for France, in cents")
    currency: str


class Image(BaseModel):
    thumb: Optional[str]
    large: Optional[str]


class Record(BaseModel):
    discogs_id: int | None = None
    year: int | None = None
    bpm: int | None = None
    camelot: str | None = None
    id: int
    sku: str
    title: str
    artists: list[str]
    labels: list[str]
    format: str
    styles: list[str]
    genres: list[str] = Field(
        description="0 to 3 genre slugs, the surest first"
    )
    state: State
    price: Optional[Price] = Field(
        description="null when it is not known for sure; never null in the state buy"
    )
    url: str
    image: Image
    added_at: Optional[str]
    has_audio: bool = Field(
        description="false when the shop has no excerpt, or none that can be played as far as "
        "is known; /tracks/{sku} says it for sure"
    )


class SearchResult(BaseModel):
    query: str
    count: int = Field(description="Number of genres")
    genres: list[dict]
    records: list[Record] = Field(description="Records in stock, best match first, at most 50")
    more_records: bool = Field(description="More records than these answer")


class CatalogueStatus(BaseModel):
    count: int = Field(description="Records listed, whatever their state")
    on_sale: int = Field(description="Records that can be bought now")
    updated_at: Optional[str]
    age_seconds: Optional[int]
    stale: bool


class ShopStatus(BaseModel):
    mode: Mode
    catalogue: CatalogueStatus


class GenreCounts(BaseModel):
    mode: Mode
    counts: dict[str, int] = Field(description="Records that can be bought now, per genre slug")
    unplaced: int = Field(description="Records that can be bought now and have no genre of the map")


class InStock(BaseModel):
    mode: Mode
    updated_at: Optional[str]
    stale: bool
    total: int
    items: list[Record]
    next: Optional[str] = Field(description="Send it back as `cursor` for the next records")


class OneRecord(BaseModel):
    mode: Mode
    record: Record


class SomeRecords(BaseModel):
    mode: Mode
    records: list[Record] = Field(description="Those in stock, in the order asked")


class LiveItem(BaseModel):
    id: int
    sku: Optional[str]
    state: State
    reason: Optional[Reason]
    price: Optional[Price]


class Live(BaseModel):
    mode: Mode
    checked_at: str
    handoff: str
    items: list[LiveItem]


class Groove(BaseModel):
    position: str
    title: str
    edition_track_id: str | None = None
    track_id: str | None = None


class Hole(BaseModel):
    """Shares of the side of the sleeve: the centre, and the diameter."""

    shape: Literal["circle"]
    cx: float = Field(ge=0, le=1)
    cy: float = Field(ge=0, le=1)
    d: float = Field(gt=0, le=1)


class PaperSleeve(BaseModel):
    sleeve_colour: Literal["black", "kraft", "white"]
    holes_mode: Literal["one", "two", "back", "none"]
    holes_spec: Hole | None = Field(None, description="none: a round hole as large as the label")


class Vinyl(BaseModel):
    sku: str
    viewer_state: str | None = Field(
        None, description="still_image, here or in render_mode: show assets.still alone, no disc"
    )
    render_mode: str | None = None
    cover_type: str | None = None
    disc_format: str | None = None
    disc_count: int | None = None
    display_sleeve: PaperSleeve | None = Field(
        None, description="A bare record is shown in this plain sleeve, label_a through its hole"
    )
    assets: dict[str, str] = Field(
        description="Labels by side. still or cover_front only when it replaces the record's own picture"
    )
    tracklist: list[Groove]


class Track(BaseModel):
    edition_track_id: str | None = None
    track_id: str | None = None
    title: str
    url: str
    duration: Optional[int] = Field(description="Seconds, null when the shop does not know")


class TrackList(BaseModel):
    sku: str
    tracks: list[Track]


class ShopError(BaseModel):
    error: Literal["shop_unreachable"]
