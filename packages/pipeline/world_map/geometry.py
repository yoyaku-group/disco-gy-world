"""Plane geometry of the map: the ground that belongs to each hill, and who touches whom.

Only + - * / and square roots are used, never sine or cosine: these four and the
root give the same bits on every machine, so the map is the same everywhere.
"""

from dataclasses import dataclass, field
from math import sqrt


def _circle() -> list:
    """24 points on the unit circle, in order, built from fractions."""
    eighth = [((1 - t * t) / (1 + t * t), 2 * t / (1 + t * t)) for t in (0.0, 0.13, 0.27)]
    quarter = eighth + [(sqrt(0.5), sqrt(0.5))] + [(z, x) for x, z in reversed(eighth[1:])]
    points = []
    for _ in range(4):
        points += quarter
        quarter = [(-z, x) for x, z in quarter]
    return points


CIRCLE = _circle()


@dataclass
class Cell:
    """The ground nearer to one hill than to any other, up to `reach` from it."""

    outline: list
    area: float
    borders: dict = field(default_factory=dict)  # index of the neighbour -> length of the border


def distance(a: tuple, b: tuple) -> float:
    dx, dz = a[0] - b[0], a[1] - b[1]
    return sqrt(dx * dx + dz * dz)


def _cut(polygon: list, a: float, b: float, limit: float, owner: int) -> list:
    """Keep the part of the polygon where a*x + b*z <= limit.

    A corner is (x, z, owner of the side that starts here); -1 is the open sea.
    """
    kept = []
    for i, (x, z, side) in enumerate(polygon):
        nx, nz, _ = polygon[(i + 1) % len(polygon)]
        here, there = a * x + b * z - limit, a * nx + b * nz - limit
        if here <= 0:                       # a corner exactly on the cut: the new side starts there
            kept.append((x, z, owner if here == 0 < there else side))
        if (here < 0 < there) or (there < 0 < here):
            t = here / (here - there)
            # Leaving: the new side runs along the cut. Entering: the old side goes on.
            kept.append((x + (nx - x) * t, z + (nz - z) * t, owner if here < 0 else side))
    return kept


def cells(points: list, reach: float) -> list:
    """The cell of each point. Two hills are neighbours when their cells share a border."""
    found = []
    for i, (px, pz) in enumerate(points):
        polygon = [(px + x * reach, pz + z * reach, -1) for x, z in CIRCLE]
        for j, (qx, qz) in enumerate(points):
            dx, dz = qx - px, qz - pz
            if j == i or dx * dx + dz * dz >= 4 * reach * reach:
                continue
            middle = (qx * qx + qz * qz - px * px - pz * pz) / 2
            polygon = _cut(polygon, dx, dz, middle, j)
        area, borders = 0.0, {}
        for k, (x, z, side) in enumerate(polygon):
            nx, nz, _ = polygon[(k + 1) % len(polygon)]
            area += (x * nz - nx * z) / 2
            if side >= 0:
                borders[side] = borders.get(side, 0.0) + distance((x, z), (nx, nz))
        found.append(Cell([(x, z) for x, z, _ in polygon], abs(area), borders))
    return found


def pieces(members: list, borders: list, least: float) -> list:
    """The separate pieces of ground a group of hills forms, each one a list of hills."""
    waiting, found = set(members), []
    while waiting:
        piece = [min(waiting)]
        waiting.discard(piece[0])
        for here in piece:                  # it grows while it is read
            for other, length in borders[here].items():
                if other in waiting and length >= least:
                    waiting.discard(other)
                    piece.append(other)
        found.append(piece)
    return found
