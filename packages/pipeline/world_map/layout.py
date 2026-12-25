"""Place all the genres on the map, from our own graph. places.py then keeps them there.

    1. Families. Each one is a disc as large as its number of genres. It touches the
       family written before it and the one written after it in families.csv, and it
       is near the families it shares links with.
    2. Genres. They sit on a honeycomb, a family in one piece, near the genres they
       are linked with.
    3. Ground. The honeycomb loosens: links pull, big hills take more room, a valley
       opens between two families.

Several starts are tried and the best map that obeys every rule is kept. The dice are
seeded and only + - * / and square roots are used (see geometry.py): same files, same map
on every machine.
"""

from math import sqrt
from random import Random

from .geometry import cells, distance, pieces

LEAST = 6.0         # the contract: hills are never closer than this
NEAR = 6.3          # what is aimed at, so that rounding never goes under LEAST
ROOM = 0.85         # two hills of size a and b stay ROOM * (a + b) apart
VALLEY = 2.4        # added between hills of two families
REACH = 7.0         # ground of a hill that has no neighbour on one side
BORDER = 1.0        # a shorter border does not make two hills neighbours
FRONTIER = 3.0      # shortest frontier between families that follow each other
SHAPE = 0.66        # width / height: upright, because the width of a phone is what lacks
SEED = 20261225
STARTS = 40         # drafts of the families
KEPT = 5            # maps worked out to the end, of which the best is taken
ROW = sqrt(3) / 2   # height of a row of the honeycomb, its cells being 1 apart
PI = 3.141592653589793


class CannotPlace(Exception):
    """No map obeys every rule."""


def place(family_of: list, links: list, sizes: list) -> list:
    """Position (x, z) of each genre, with one decimal.

    family_of: for each genre, the rank of its family. links: pairs of genre ranks.
    sizes: 1 to 5 for each genre.
    """
    dice = Random(SEED)
    found, broken = [], []
    for centres in _draft_families(family_of, links, dice):
        spots, bonds = _seat_genres(family_of, links, centres, dice)
        points = _loosen(spots, bonds, family_of, links, sizes)
        problems = faults(points, family_of)
        if problems:
            broken.append(problems[0])
            continue
        length = sum(distance(points[a], points[b]) for a, b in links) / max(1, len(links))
        found.append((round(length, 6), points))
        if len(found) == KEPT:
            break
    if not found:
        raise CannotPlace("no map obeys every rule. Last tries: " + "; ".join(broken[-3:]))
    return min(found)[1]


def faults(points: list, family_of: list) -> list:
    """The rules of the map that these positions break."""
    found = []
    closest = min((distance(a, b) for i, a in enumerate(points) for b in points[:i]), default=LEAST)
    if closest < LEAST:
        found.append(f"two hills are {closest:.2f} units apart, the least is {LEAST:g}")
    borders = [cell.borders for cell in cells(points, REACH)]
    last = max(family_of)
    for family in range(last + 1):
        members = [i for i, f in enumerate(family_of) if f == family]
        if len(pieces(members, borders, BORDER)) > 1:
            found.append(f"family {family + 1} is in several pieces")
        frontier = sum(length for i in members for j, length in borders[i].items() if family_of[j] == family + 1)
        if family < last and frontier < FRONTIER:
            found.append(f"families {family + 1} and {family + 2} do not touch")
    return found


def room(family_of: list, sizes: list, i: int, j: int) -> float:
    """How far apart two hills should be."""
    return max(NEAR, ROOM * (sizes[i] + sizes[j])) + (VALLEY if family_of[i] != family_of[j] else 0)


def _square(value: float) -> float:
    """Not value ** 2, which each system computes in its own way."""
    return value * value


# --- 1. Families ---------------------------------------------------------------------

def _draft_families(family_of: list, links: list, dice: Random) -> list:
    """Centres of the families, best draft first. One unit is one cell of the honeycomb."""
    count = max(family_of) + 1
    radius = [sqrt(family_of.count(f) * ROW / PI) for f in range(count)]
    tall = sqrt(len(family_of) * ROW / PI / SHAPE)
    wide = tall * SHAPE
    shared = [[0] * count for _ in range(count)]
    for a, b in links:
        shared[family_of[a]][family_of[b]] += 1
        shared[family_of[b]][family_of[a]] += 1

    def trouble(f: int) -> float:
        """What is wrong with the place of one family."""
        x, z = at[f]
        total = 0.0
        for g in range(count):
            if g == f:
                continue
            gap = distance(at[f], at[g]) - radius[f] - radius[g]
            total += 0.25 * shared[f][g] * gap
            if gap < 0:
                total += 9 * gap * gap
            elif abs(f - g) == 1:
                total += 14 * gap * gap
        a, b = max(0.1, wide - 0.85 * radius[f]), max(0.1, tall - 0.85 * radius[f])
        outside = sqrt(x * x / (a * a) + z * z / (b * b)) - 1
        return total + (20 * outside + 400 * outside * outside if outside > 0 else 0)

    drafts = []
    steps = 320 * count
    for _ in range(STARTS):
        at = []
        while len(at) < count:
            x, z = 2 * dice.random() - 1, 2 * dice.random() - 1
            if x * x + z * z <= 1:
                at.append((0.8 * wide * x, 0.8 * tall * z))
        for step in range(steps):
            heat = 1 - step / steps
            f, g = int(dice.random() * count), int(dice.random() * count)
            if dice.random() < 0.12:            # two families change places
                before = trouble(f) + trouble(g)
                at[f], at[g] = at[g], at[f]
                if trouble(f) + trouble(g) > before + 6 * heat * heat:
                    at[f], at[g] = at[g], at[f]
            else:                               # one family moves a little
                before, old, stride = trouble(f), at[f], 0.15 + 3 * heat
                at[f] = (old[0] + (2 * dice.random() - 1) * stride, old[1] + (2 * dice.random() - 1) * stride)
                if trouble(f) > before + 4 * heat * heat:
                    at[f] = old
        drafts.append((round(sum(trouble(f) for f in range(count)), 6), at))
    return [at for _, at in sorted(drafts)]


# --- 2. Genres -----------------------------------------------------------------------

class _Honeycomb:
    """The cells nearest to the middle of the map, as many as there are genres.

    Knows at any time how many pieces each family is in and which families touch:
    both follow from the six cells around the one that changes.
    """

    def __init__(self, count: int, families: int):
        span = int(2 * sqrt(count)) + 3
        grid = sorted(
            (round(_square(column + row % 2 / 2) / (SHAPE * SHAPE) + _square(row * ROW), 9), row, column)
            for row in range(-span, span + 1) for column in range(-span, span + 1))[:count]
        rank = {(row, column): i for i, (_, row, column) in enumerate(grid)}
        self.spots = [(column + row % 2 / 2, row * ROW) for _, row, column in grid]
        self.rings = []
        for _, row, column in grid:
            odd = row % 2
            ring = ((0, 1), (1, odd), (1, odd - 1), (0, -1), (-1, odd - 1), (-1, odd))
            self.rings.append([rank.get((row + r, column + c), -1) for r, c in ring])
        self.owner = [-1] * count
        self.pieces = [0] * families        # minus the holes, so 1 is a family without fault
        self.touching = [0] * families      # pairs of cells between a family and the next one

    def put(self, cell: int, family: int) -> None:
        self._change(cell, family, 1)
        self.owner[cell] = family

    def lift(self, cell: int) -> None:
        family, self.owner[cell] = self.owner[cell], -1
        self._change(cell, family, -1)

    def _change(self, cell: int, family: int, sign: int) -> None:
        around = [self.owner[j] if j >= 0 else -1 for j in self.rings[cell]]
        runs = sum(around[k] == family != around[k - 1] for k in range(6))
        if not runs and around[0] != family:        # nobody of the family around: a new piece
            self.pieces[family] += sign
        elif runs:                                  # joins as many pieces as there are runs
            self.pieces[family] += sign * (1 - runs)
        else:                                       # the family all around: a hole is filled
            self.pieces[family] += sign
        self.touching[family] += sign * around.count(family + 1)
        if family:
            self.touching[family - 1] += sign * around.count(family - 1)

    def faults(self) -> int:
        return sum(abs(p - 1) for p in self.pieces) + sum(max(0, 3 - t) for t in self.touching[:-1])


def _seat_genres(family_of: list, links: list, centres: list, dice: Random) -> tuple:
    """Give each genre a cell. Returns the cells, and the pairs of genres to keep side by side.

    Two genres change places again and again. Changes for the worse pass at first, then
    less and less, so that the search is not caught by the first map that is only fair.
    """
    count, families = len(family_of), len(centres)
    comb = _Honeycomb(count, families)
    spots, rings = comb.spots, comb.rings
    members = [family_of.count(f) for f in range(families)]
    far = [[distance(a, b) for b in spots] for a in spots]
    linked = [[] for _ in range(count)]
    for a, b in links:
        linked[a].append(b)
        linked[b].append(a)

    # First seats: each cell goes to the nearest family that still has genres to seat.
    waiting = [[g for g in range(count) if family_of[g] == f] for f in range(families)]
    seat, guest = [0] * count, [-1] * count
    for _, i, f in sorted((_square(distance(spot, centre)) - members[f] * ROW / PI, i, f)
                          for i, spot in enumerate(spots) for f, centre in enumerate(centres)):
        if guest[i] < 0 and waiting[f]:
            guest[i] = waiting[f].pop()
            seat[guest[i]] = i
            comb.put(i, f)
    middle = [[sum(spots[i][axis] for i in range(count) if comb.owner[i] == f) for axis in (0, 1)]
              for f in range(families)]

    def gather(f: int, dx: float, dz: float) -> float:
        """How much further from its own middle a family is when one genre moves by (dx, dz)."""
        x, z = middle[f]
        return -(_square(x + dx) + _square(z + dz) - x * x - z * z) / members[f]

    faults = comb.faults()
    steps = 1200 * count
    for step in range(steps):
        heat = 2.2 * _square(1 - step / steps)
        g = int(dice.random() * count)
        s, chance = seat[g], dice.random()
        if chance < 0.45:                           # with the cell next door
            t = rings[s][int(dice.random() * 6)]
        elif chance < 0.8 and linked[g]:            # with a cell beside a linked genre
            t = rings[seat[linked[g][int(dice.random() * len(linked[g]))]]][int(dice.random() * 6)]
        else:
            t = int(dice.random() * count)
        if t < 0 or t == s:
            continue
        h = guest[t]
        f, e = family_of[g], family_of[h]
        worse = sum(far[t][seat[o]] - far[s][seat[o]] for o in linked[g] if o != h)
        worse += sum(far[s][seat[o]] - far[t][seat[o]] for o in linked[h] if o != g)
        if f != e:
            dx, dz = spots[t][0] - spots[s][0], spots[t][1] - spots[s][1]
            worse += 0.35 * (gather(f, dx, dz) + gather(e, -dx, -dz))
            comb.lift(s)
            comb.lift(t)
            comb.put(t, f)
            comb.put(s, e)
            now = comb.faults()
            if worse + 5 * (now - faults) > heat:
                comb.lift(s)
                comb.lift(t)
                comb.put(s, f)
                comb.put(t, e)
                continue
            faults = now
            for k, sign in ((f, 1), (e, -1)):
                middle[k][0] += sign * dx
                middle[k][1] += sign * dz
        elif worse > heat:
            continue
        seat[g], seat[h], guest[s], guest[t] = t, s, h, g

    bonds = [(guest[i], guest[j]) for i in range(count) for j in rings[i]
             if i < j and abs(comb.owner[i] - comb.owner[j]) <= 1]
    return [spots[i] for i in seat], bonds


# --- 3. Ground -----------------------------------------------------------------------

def _loosen(spots: list, bonds: list, family_of: list, links: list, sizes: list) -> list:
    """From the honeycomb to the ground: nearer to the links, never closer than allowed."""
    count = len(spots)
    least = [[room(family_of, sizes, i, j) for j in range(count)] for i in range(count)]
    at = [[1.15 * NEAR * x, 1.15 * NEAR * z] for x, z in spots]
    pulls = [(a, b, 0.05, 0.6) for a, b in links] + [(a, b, 0.10, 0.4) for a, b in bonds]
    rounds = 260
    for step in range(rounds):
        ease = 1 - step / rounds
        move = [[-0.006 * x / SHAPE, -0.006 * z * SHAPE] for x, z in at]     # towards the middle
        for a, b, strength, most in pulls:
            dx, dz = at[b][0] - at[a][0], at[b][1] - at[a][1]
            length = sqrt(dx * dx + dz * dz)
            spare = length - least[a][b]
            if spare > 0:
                share = min(strength * spare, most) / length
                for i, sign in ((a, share), (b, -share)):
                    move[i][0] += sign * dx
                    move[i][1] += sign * dz
        for i in range(count):
            at[i][0] += ease * move[i][0]
            at[i][1] += ease * move[i][1]
        for _ in range(3):
            push_apart(at, least)
    for _ in range(4000):
        if push_apart(at, least) < 0.02:
            break
    middle = [(min(p[axis] for p in at) + max(p[axis] for p in at)) / 2 for axis in (0, 1)]
    return [(round(x - middle[0], 1) + 0.0, round(z - middle[1], 1) + 0.0) for x, z in at]


def push_apart(at: list, least: list) -> float:
    """Move hills that are too close, each one half of what lacks. Returns the most that lacked."""
    most = 0.0
    widest = max(map(max, least))
    for i, here in enumerate(at):
        for j in range(i + 1, len(at)):
            there = at[j]
            dx, dz = there[0] - here[0], there[1] - here[1]
            if abs(dx) >= widest or abs(dz) >= widest:
                continue
            length, wanted = sqrt(dx * dx + dz * dz), least[i][j]
            if length < wanted:
                most = max(most, wanted - length)
                share = (wanted - length) / length / 2 if length else 0.5
                here[0] -= share * dx
                here[1] -= share * dz
                there[0] += share * dx
                there[1] += share * dz
    return most
