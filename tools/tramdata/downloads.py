"""Downloads with a cache in raw/, and questions to OpenStreetMap (Overpass)."""
import fcntl, hashlib, http.client, json, shutil, time, urllib.parse, urllib.request
import concurrent.futures as cf

from .config import OVERPASS, RAW, UA, log

PAUSE = 6         # seconds after each question to Overpass
preferred = 0     # which server is asked first


def fetch_part(url, start, end, out):
    """Write bytes start..end of url into the already sized file out."""
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={**UA, "Range": f"bytes={start}-{end}"})
            with urllib.request.urlopen(req, timeout=60) as r, open(out, "r+b") as f:
                if r.status != 206:
                    raise OSError("server ignored the range request")
                f.seek(start)
                shutil.copyfileobj(r, f, 1 << 20)
                if f.tell() != end + 1:
                    raise OSError(f"incomplete download of {url}")
            return
        except (OSError, http.client.HTTPException) as e:
            if attempt == 3:
                raise
            log("retry", url, e)
            time.sleep(3)


def download(url, path):
    """Fetch url to path once. A short read is an error, never a cached file."""
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA, method="HEAD"), timeout=60) as r:
        size, ranges = int(r.headers["Content-Length"]), r.headers.get("Accept-Ranges") == "bytes"
    tmp = path.with_suffix(".part")
    if ranges:
        with open(tmp, "wb") as f:
            f.truncate(size)
        step = 16 << 20         # big tiles come in pieces, a few at a time
        with cf.ThreadPoolExecutor(4) as ex:
            list(ex.map(lambda a: fetch_part(url, a, min(a + step, size) - 1, tmp), range(0, size, step)))
    else:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r, open(tmp, "wb") as f:
            shutil.copyfileobj(r, f, 1 << 20)
        if tmp.stat().st_size != size:
            raise OSError(f"incomplete download of {url}")
    tmp.rename(path)
    return path


def overpass(query, name):
    """The answer to a question, from raw/osm if it was asked before. The server is free for all and blocks those who ask too fast:
    all processes together ask one question at a time, with a pause after each."""
    path = RAW / "osm" / f"{name}_{hashlib.sha1(query.encode()).hexdigest()[:10]}.json"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path.parent / ".turn", "w") as turn:
            fcntl.flock(turn, fcntl.LOCK_EX)
            if not path.exists():                            # else another process has asked the same in the meantime
                ask(query, path)
                time.sleep(PAUSE)
    return json.loads(path.read_text())["elements"]


def ask(query, path):
    global preferred
    body = urllib.parse.urlencode({"data": query}).encode()
    for attempt in range(8):
        url = OVERPASS[(preferred + attempt) % len(OVERPASS)]
        try:
            with urllib.request.urlopen(urllib.request.Request(url, body, UA), timeout=150) as r:
                data = r.read()
            if "remark" in json.loads(data):
                raise OSError("Overpass: " + json.loads(data)["remark"])
            tmp = path.with_suffix(".part")
            tmp.write_bytes(data)
            tmp.rename(path)
            preferred = (preferred + attempt) % len(OVERPASS)          # stay with the one that works
            return
        except (OSError, ValueError, http.client.HTTPException) as e:      # the last for replies that break off
            if attempt == 7:
                raise
            log("retry Overpass:", url, e)
            time.sleep(10 if attempt % len(OVERPASS) < len(OVERPASS) - 1 else 30 * (attempt + 1))
