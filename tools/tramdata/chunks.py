"""The chunk files that the page loads. Their format: docs/data-format.md."""
import gzip, json, struct

import mapbox_earcut as earcut
import numpy as np
import shapely
from shapely.geometry import box

from .config import CHUNK, Q
from .osm import KINDS


def write_chunk(path, header, sections):
    """gzip( 'TSC1' | u32 json length | json | padding | sections, 4-byte aligned )

    json["sections"][name] = [offset from the start of the data part, byte length]
    """
    data, table = b"", {}
    for name, arr in sections.items():
        raw = arr.tobytes()
        table[name] = [len(data), len(raw)]
        data += raw + b"\0" * (-len(raw) % 4)
    head = json.dumps({**header, "sections": table}, separators=(",", ":"), ensure_ascii=False).encode()
    head += b" " * (-len(head) % 4)
    blob = gzip.compress(b"TSC1" + struct.pack("<I", len(head)) + head + data, 9, mtime=0)
    path.write_bytes(blob)
    return len(blob)


def rel(points, cx, cy, base):
    p = np.asarray(points, float).reshape(-1, 3) - (cx * CHUNK, cy * CHUNK, base)
    q = np.round(p * Q)
    if np.abs(q).max(initial=0) > 32767:
        raise ValueError(f"chunk {cx},{cy}: geometry reaches too far outside its chunk")
    return q.astype("<i2")


def flat_mesh(poly):
    rings = [np.array(r.coords)[:-1] for r in (shapely.geometry.polygon.orient(poly).exterior, *poly.interiors)]
    v = np.concatenate(rings)
    t = earcut.triangulate_float64(v, np.cumsum([len(r) for r in rings]).astype(np.uint32)).reshape(-1, 3)
    if len(t):
        a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
        cw = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0]) < 0
        t[cw] = t[cw][:, ::-1]
    return v, t


def ground_layers(shapes, tree, cx, cy, ox, oy):
    """Coloured areas and strokes in decimetres relative to the chunk's NW corner."""
    x0, y1 = cx * CHUNK, (cy + 1) * CHUNK
    frame = box(x0 - 16, cy * CHUNK - 16, x0 + CHUNK + 16, y1 + 16)
    enc = lambda c: [int(round(v * 10)) for x, y in c for v in (x - x0, y1 - y)]
    out = []
    for i in sorted(tree.query(frame, predicate="intersects")):
        order, kind, width, g = shapes[i]
        g = g.intersection(frame)
        for part in getattr(g, "geoms", [g]):
            if part.geom_type == "LineString" and width:
                out.append((order, [KINDS.index(kind), int(width * 10), enc(part.simplify(.05).coords)]))
            elif part.geom_type == "Polygon" and not width:
                part = part.simplify(.1)
                out.append((order, [KINDS.index(kind), 0, *[enc(r.coords) for r in (part.exterior, *part.interiors)]]))
    return [e for _, e in sorted(out, key=lambda t: t[0])]
