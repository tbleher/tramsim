"""The terrain model DGM1."""
import functools, math, sys
import concurrent.futures as cf

import numpy as np
import tifffile

from .config import BAYERN, CHUNK, GRID, RAW
from .geometry import gauss
from .downloads import download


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
        self.g = np.full((int(ny) + 1, int(nx) + 1), np.nan)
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
            part = self.g[j:j + n + 1, i:i + n + 1]
            part[:] = self._bil(t, w, w[:, None])[:part.shape[0], :part.shape[1]]

    @staticmethod
    def _bil(m, x, y):
        x, y = np.clip(x, 0, m.shape[1] - 1.001), np.clip(y, 0, m.shape[0] - 1.001)
        i, j = np.floor(x).astype(int), np.floor(y).astype(int)
        u, v = x - i, y - j
        return (m[j, i] * (1 - u) + m[j, i + 1] * u) * (1 - v) + (m[j + 1, i] * (1 - u) + m[j + 1, i + 1] * u) * v

    def h(self, x, y):
        return self._bil(self.g, (np.asarray(x) - self.x0) / GRID, (np.asarray(y) - self.y0) / GRID)

    def block(self, x, y):
        i, j, n = round((x - self.x0) / GRID), round((y - self.y0) / GRID), int(CHUNK / GRID) + 1
        return self.g[j:j + n, i:i + n]
