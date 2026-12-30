"""Cuts the seamless loops of rumble and rattle, web/public/sounds/*.mp3, out of recordings of real rides.

Needs ffmpeg, lame and numpy. The results are in git, so this is only needed to change them:

    raw/voice/venv/bin/python tools/make_sounds.py       (or any Python with numpy)

All recordings are CC0 (freesound.org). The pieces were chosen by loudness and with a speech detector, so that nobody is heard talking in them.
Every loop has the same loudness; `web/src/model/sounds.ts` says how loud each is played.
"""
import re, subprocess, urllib.request
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / 'raw/sounds', ROOT / 'web/public/sounds'
RATE = 44100
LOUD = .1                   # root mean square
EDGE = .25                  # s before and after the loop that repeat it, as mp3 shifts and blurs the ends; also in scene/sound.ts
JOIN = .6                   # s of crossfading between pieces
TRAM, PASSING, BUS = 'breiti/sounds/584385', 'krakenkraft/sounds/562128', 'SKrafft/sounds/508428'
# name: recording, pieces in s
LOOPS = {
    'tram-still': (TRAM, [(102, 121)]),
    'tram-slow': (TRAM, [(20, 34), (162, 167)]),
    'tram-fast': (TRAM, [(4, 17), (130, 135)]),
    'bus-still': (BUS, [(262, 279)]),
    'bus-slow': (BUS, [(124, 141.5)]),
    'bus-fast': (BUS, [(163, 171), (222, 231)]),
}
GRAINS = {'tram-outside': (PASSING, (124, 128), 11)}      # a tram passes too quickly for a loop: small grains of it in random order; last: s


def read(sound: str) -> np.ndarray:
    path = RAW / (sound.split('/')[-1] + '.mp3')
    if not path.exists():
        RAW.mkdir(parents=True, exist_ok=True)
        page = urllib.request.urlopen(f'https://freesound.org/people/{sound}/').read().decode()
        path.write_bytes(urllib.request.urlopen(re.search(r'https://cdn[^"]*-hq\.mp3', page)[0]).read())
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', str(RATE), '-'], check=True, capture_output=True).stdout
    return np.frombuffer(raw, '<f4').reshape(-1, 2).astype(float)


def even(x: np.ndarray, how: float, over: float) -> np.ndarray:
    """Takes out slow changes of loudness, all of them if how is 1, but leaves knocks and rattles."""
    n = int(over * RATE)
    pad = np.pad((x ** 2).mean(1), n // 2, mode='reflect')
    total = np.concatenate([[0], np.cumsum(pad)])
    level = np.sqrt((total[n:] - total[:-n]) / n)[:len(x)]
    return x * ((level.mean() / level) ** how)[:, None]


def joined(pieces: list[np.ndarray]) -> np.ndarray:
    """One after the other with crossfades, the last one into the first: a loop."""
    n = int(JOIN * RATE)
    up = np.sin(np.linspace(0, np.pi / 2, n))[:, None]
    out = np.zeros((sum(len(p) - n for p in pieces), 2))
    at = 0
    for p in pieces:
        p = p.copy()
        p[:n] *= up
        p[-n:] *= up[::-1]
        np.add.at(out, np.arange(at, at + len(p)) % len(out), p)
        at += len(p) - n
    return out


def grains(x: np.ndarray, length: float) -> np.ndarray:
    rnd, n = np.random.default_rng(1), int(.8 * RATE)
    step = n // 2
    out = np.zeros((int(length * RATE) // step * step, 2))
    window = np.sin(np.linspace(0, np.pi, n))[:, None]
    for at in range(0, len(out), step):
        start = rnd.integers(0, len(x) - n)
        np.add.at(out, np.arange(at, at + n) % len(out), x[start:start + n] * window)
    return out


def toneless(x: np.ndarray) -> np.ndarray:
    """Lowers what sticks out of the spectrum above the rumble: the hum of the recorded motor would not follow the speed of ours."""
    f = np.fft.rfft(x, axis=0)
    mean = lambda a, n: np.convolve(np.pad(a, n // 2, mode='edge'), np.ones(n) / n, 'same')[n // 2:n // 2 + len(a)]
    power = (abs(f) ** 2).sum(1)
    per = len(x) / RATE                     # lines of the spectrum in 1 Hz
    near, wide = mean(power, int(4 * per)), np.exp(mean(np.log(mean(power, int(4 * per)) + 1e-12), int(150 * per)))
    lower = np.where(np.arange(len(f)) > 150 * per, np.sqrt(np.minimum(1, 1.3 * wide / near)), 1)
    return np.fft.irfft(f * lower[:, None], len(x), axis=0)


def save(name: str, x: np.ndarray):
    f = np.fft.rfft(x, axis=0)
    hz = np.fft.rfftfreq(len(x), 1 / RATE)
    f *= (1 / (1 + (38 / np.maximum(hz, .01)) ** 6) / (1 + (hz / 12000) ** 8))[:, None]      # bass that only strains the loudspeakers
    x = np.fft.irfft(f, len(x), axis=0)
    x *= LOUD / np.sqrt((x ** 2).mean())
    assert abs(len(x) / RATE * 10 - round(len(x) / RATE * 10)) < 1e-6, 'scene/sound.ts expects tenths of a second'
    n = int(EDGE * RATE)
    x = np.concatenate([x[-n:], x, x[:n]])
    pcm = (np.clip(x, -1, 1) * 32767).astype('<i2').tobytes()
    subprocess.run(['lame', '--quiet', '-r', '-s', '44.1', '-m', 'j', '-b', '64', '-q', '0', '-', OUT / f'{name}.mp3'], input=pcm, check=True, stderr=subprocess.DEVNULL)
    print(f'{name}: {len(x) / RATE - 2 * EDGE:.2f} s, peak {abs(x).max():.2f}, {(OUT / f"{name}.mp3").stat().st_size // 1024} kB')


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    source = {s: read(s) for s in (TRAM, PASSING, BUS)}
    cut = lambda s, a, b: source[s][int(a * RATE):int(b * RATE)]
    for name, (sound, pieces) in LOOPS.items():
        parts = [even(cut(sound, *p), .8, 2.5) for p in pieces]
        parts = [p / np.sqrt((p ** 2).mean()) for p in parts]
        save(name, joined(parts) if 'still' in name else toneless(joined(parts)))
    for name, (sound, piece, length) in GRAINS.items():
        save(name, toneless(grains(even(cut(sound, *piece), 1, .4), length)))


if __name__ == '__main__':
    main()
