"""Small helpers for numbers and shapes."""
import numpy as np


def gauss(a, sigma, axis=0):
    r = max(1, int(sigma * 3))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    pad = [(0, 0)] * a.ndim
    pad[axis] = (r, r)
    p = np.pad(a, pad, mode="reflect", reflect_type="odd")
    return sum(w * np.take(p, range(i, i + a.shape[axis]), axis=axis) for i, w in enumerate(k))


def cut(corners, looks, limit=120):
    """Halve triangles at their longest edge until no edge exceeds limit metres."""
    todo = list(zip(corners, looks))
    while todo:
        c, k = todo.pop()
        e = [np.linalg.norm(c[i] - c[(i + 1) % 3]) for i in range(3)]
        i = int(np.argmax(e))
        if e[i] <= limit:
            yield c, k
            continue
        j, o = (i + 1) % 3, (i + 2) % 3
        mid, tone = (c[i] + c[j]) / 2, k[i]
        todo += [(np.array([c[i], mid, c[o]]), np.array([k[i], tone, k[o]])), (np.array([mid, c[j], c[o]]), np.array([tone, k[j], k[o]]))]


def polygons(g):
    return [p for p in getattr(g, "geoms", [g]) if p.geom_type == "Polygon" and p.area > .5]
