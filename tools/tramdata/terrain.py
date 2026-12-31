"""The terrain model DGM1."""
import functools, math, sys
import concurrent.futures as cf

import numpy as np
import tifffile

from .config import BAYERN, CHUNK, GRID, RAW
from .geometry import gauss
from .downloads import download


class Grid:
    """Heights on a grid, kept in blocks and only where there are any: the lines fill less than half of the rectangle around them.

    A copy shares the blocks until one of the two changes them."""

    N = 100              # points along each side of a block

    def __init__(self, shape):
        self.shape, self.blocks, self.own = shape, {}, set()         # own: blocks that no copy uses

    def copy(self):
        g = Grid(self.shape)
        g.blocks, self.own = dict(self.blocks), set()
        return g

    def _mine(self, key):
        if key not in self.own:
            b = self.blocks.get(key)
            self.blocks[key] = np.full((self.N, self.N), np.nan) if b is None else b.copy()
            self.own.add(key)
        return self.blocks[key]

    def __getitem__(self, at):
        j, i = at
        b = self.blocks.get((j // self.N, i // self.N))
        return np.nan if b is None else b[j % self.N, i % self.N]

    def __setitem__(self, at, value):
        j, i = at
        self._mine((j // self.N, i // self.N))[j % self.N, i % self.N] = value

    def _parts(self, j0, j1, i0, i1):
        """The blocks below a rectangle: key, place in the block, place in the rectangle."""
        n = self.N
        for a in range(j0 // n, (j1 - 1) // n + 1):
            for b in range(i0 // n, (i1 - 1) // n + 1):
                t, u, l, r = max(j0, a * n), min(j1, a * n + n), max(i0, b * n), min(i1, b * n + n)
                yield (a, b), (slice(t - a * n, u - a * n), slice(l - b * n, r - b * n)), (slice(t - j0, u - j0), slice(l - i0, r - i0))

    def read(self, j0, j1, i0, i1):
        """A copy of rows j0 to j1 and columns i0 to i1, as far as the grid goes."""
        j0, i0, j1, i1 = max(j0, 0), max(i0, 0), min(j1, self.shape[0]), min(i1, self.shape[1])
        out = np.full((max(0, j1 - j0), max(0, i1 - i0)), np.nan)
        for key, inside, to in self._parts(j0, j1, i0, i1) if out.size else ():
            if key in self.blocks:
                out[to] = self.blocks[key][inside]
        return out

    def write(self, j0, i0, values):
        for key, inside, to in self._parts(j0, j0 + values.shape[0], i0, i0 + values.shape[1]):
            self._mine(key)[inside] = values[to]

    def take(self, j, i):
        """The heights at many points."""
        j, i = np.broadcast_arrays(j, i)
        a, b, n = j.ravel(), i.ravel(), self.N
        key = a // n * (self.shape[1] // n + 1) + b // n
        out, order = np.full(len(a), np.nan), np.argsort(key, kind="stable")
        for run in np.split(order, np.flatnonzero(np.diff(key[order])) + 1) if len(order) else ():
            if (block := self.blocks.get((int(a[run[0]]) // n, int(b[run[0]]) // n))) is not None:
                out[run] = block[a[run] % n, b[run] % n]
        return out.reshape(j.shape)

    def height(self, x, y):
        """Between the points; x and y count grid points. A single place goes without numpy, which is faster."""
        if np.ndim(x) or np.ndim(y):
            return bilinear(self.take, self.shape, x, y)
        x, y = min(max(float(x), 0), self.shape[1] - 1.001), min(max(float(y), 0), self.shape[0] - 1.001)
        i, j = int(x), int(y)
        u, v = x - i, y - j
        return np.float64((self[j, i] * (1 - u) + self[j, i + 1] * u) * (1 - v) + (self[j + 1, i] * (1 - u) + self[j + 1, i + 1] * u) * v)


def bilinear(m, shape, x, y):
    """m(row, column) gives the heights of a grid."""
    x, y = np.clip(x, 0, shape[1] - 1.001), np.clip(y, 0, shape[0] - 1.001)
    i, j = np.floor(x).astype(int), np.floor(y).astype(int)
    u, v = x - i, y - j
    return (m(j, i) * (1 - u) + m(j, i + 1) * u) * (1 - v) + (m(j + 1, i) * (1 - u) + m(j + 1, i + 1) * u) * v


class Terrain:
    """DGM1 heights, blurred slightly and resampled to the grid the client draws."""

    def __init__(self, area, squares):
        """squares: lower left corners of all chunks; only their tiles are loaded."""
        need = sorted({(int((x + dx) // 1000), int((y + dy) // 1000)) for x, y in squares
                       for dx in (-30, CHUNK + 30) for dy in (-30, CHUNK + 30)})
        path = {k: RAW / f"dgm1/{k[0]}_{k[1]}.tif" for k in need}
        with cf.ThreadPoolExecutor(4) as ex:
            list(ex.map(lambda k: download(f"{BAYERN}/dgm/dgm1/{k[0]}_{k[1]}.tif", path[k]), need))
        self.x0, self.y0 = int(area[0] // 1000) * 1000, int(area[1] // 1000) * 1000
        nx, ny = (math.ceil((area[2] - self.x0) / 1000) * 1000 / GRID, math.ceil((area[3] - self.y0) / 1000) * 1000 / GRID)
        self.g = Grid((int(ny) + 1, int(nx) + 1))
        m, n = 10, int(1000 / GRID)                 # margin in m, grid points per tile
        read = functools.lru_cache(maxsize=40)(lambda k: tifffile.imread(path[k])[::-1].astype(np.float32))
        for x, y in need:
            t = np.pad(read((x, y)), m, mode="edge")
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    if (dx or dy) and (x + dx, y + dy) in path:
                        to = lambda d: slice(0, m) if d < 0 else slice(m, m + 1000) if d == 0 else slice(m + 1000, None)
                        fro = lambda d: slice(1000 - m, None) if d < 0 else slice(None) if d == 0 else slice(0, m)
                        t[to(dy), to(dx)] = read((x + dx, y + dy))[fro(dy), fro(dx)]
            if t.min() < 0:
                sys.exit(f"Terrain tile {x}_{y} contains no-data values")
            t = gauss(gauss(t, 1.5, 0), 1.5, 1)
            i, j = round((x * 1000 - self.x0) / GRID), round((y * 1000 - self.y0) / GRID)
            w = np.arange(n + 1) * GRID - .5 + m
            part = bilinear(lambda a, b: t[a, b], t.shape, w, w[:, None])
            self.g.write(j, i, part[:self.g.shape[0] - j, :self.g.shape[1] - i])

    def h(self, x, y):
        return self.g.height((np.asarray(x) - self.x0) / GRID, (np.asarray(y) - self.y0) / GRID)

    def block(self, x, y):
        i, j, n = round((x - self.x0) / GRID), round((y - self.y0) / GRID), int(CHUNK / GRID) + 1
        return self.g.read(j, j + n, i, i + n)
