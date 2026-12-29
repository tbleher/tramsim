"""Makes the recordings of the announcements, web/public/voice/*.mp3, with the free voice "Thorsten" and Piper.

Needs lame and an environment of its own, as Piper is large and only used here:

    python3 -m venv raw/voice/venv && raw/voice/venv/bin/pip install piper-tts==1.9.3
    raw/voice/venv/bin/python tools/make_voice.py

Run it after a data build: it only makes what is missing and removes what is no longer said. --all makes everything anew.
The voice is `thorsten medium`: its recordings and the model it was trained from are both CC0. `thorsten high` comes from another model; its terms are not checked.
"""
import json, multiprocessing, re, subprocess, sys, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT, MODEL = ROOT / 'web/public/voice', ROOT / 'raw/voice/de_DE-thorsten-medium.onnx'
URL = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/thorsten/medium/'
RATE = 22050
LOUD = .1                   # root mean square of the spoken parts
SLOW = 1.08                 # a little slower than usual, as over loudspeakers
WORKERS = 4
# How something is written so that the voice says it right: a pattern in what the announcement says -> what the voice is given.
SAY = [(re.compile(old), new) for old, new in (
    (r'(?<=[a-zäöüß])straße', '-Straße'),       # else it says s-traße
    (r'kirchen\b', 'kirrchen'), (r'\bKirchen(?=-Straße)', 'Kirrchen'), (r'\bGm(?=[eu])', 'Gem'), (r'\bChiem', 'Kiem'), (r'\bCincinnati', 'Zinzinnati'), (r'\bMAN\b', 'M-A-N'),
    (r'\bArcis', 'Arzis'), (r'\bPocci', 'Potschi'), (r'\bGoethe', 'Göhte'), (r'\bFernpaß', 'Fernpass'), (r'\bSchulanger', 'Schul-Anger'), (r'\bFriedensengel', 'Friedens-Engel'),
    (r'\bMarchionini', 'Markionini'), (r'\bCaracciola', 'Karatschola'), (r'\bLindbergh', 'Lindberg'), (r'\bLoth(?=-)', 'Loht'), (r'\bRoth\b', 'Rot'), (r'\bLuisen', 'Luiesen'),
    (r'\bClaude-Lorrain', 'Klohd-Lorräng'), (r'\bEgk\b', 'Eck'), (r'\bDomagk', 'Domack'),
)]

voice = None


def fetch(path: Path):
    if path.exists():
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(path.suffix + '.part')
    with urllib.request.urlopen(URL + path.name) as r, open(part, 'wb') as f:
        size = int(r.headers['Content-Length'])
        while block := r.read(1 << 20):
            f.write(block)
    if part.stat().st_size != size:
        raise SystemExit(f'{path.name} is incomplete, run this again')
    part.rename(path)


def prepare():
    global voice
    import onnxruntime
    from piper import PiperVoice
    voice = PiperVoice.load(MODEL)
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 2            # several of these run at once
    voice.session = onnxruntime.InferenceSession(str(MODEL), options, providers=['CPUExecutionProvider'])


def given(text: str) -> str:
    for old, new in SAY:
        text = old.sub(new, text)
    return text


def speak(text: str):
    """The sentence as samples without silence at the ends, and its seconds per sound."""
    import numpy as np
    from piper import SynthesisConfig
    text = given(text)
    x = np.concatenate([c.audio_float_array for c in voice.synthesize(text, SynthesisConfig(length_scale=SLOW))])
    heard = np.flatnonzero(np.abs(x) > .02 * np.abs(x).max())
    x = x[max(0, heard[0] - RATE // 50):heard[-1] + RATE // 12].copy()
    n = RATE // 100
    x[:n] *= np.linspace(0, 1, n)
    x[-n:] *= np.linspace(1, 0, n)
    spoken = x[np.abs(x) > .05 * np.abs(x).max()]
    x *= min(LOUD * 1.6 / np.sqrt((spoken ** 2).mean()), .97 / np.abs(x).max())
    return x, len(x) / RATE / sum(len(p) for p in voice.phonemize(text))


def make(job):
    name, text = job
    for _ in range(4):                          # the voice varies; now and then it swallows or drags something
        x, pace = speak(text)
        if .04 < pace < .13:
            break
    part = OUT / (name + '.part')
    subprocess.run(['lame', '--quiet', '-r', '-s', '22.05', '--bitwidth', '16', '-m', 'm', '-b', '48', '-', str(part)], input=(x * 32767).astype('<i2').tobytes(), check=True, capture_output=True)
    part.rename(OUT / name)
    return pace, len(x) / RATE, text


def main():
    fetch(MODEL)
    fetch(MODEL.with_name(MODEL.name + '.json'))
    texts = json.loads(subprocess.run(['node', 'scripts/sentences.mjs'], cwd=ROOT / 'web', check=True, capture_output=True).stdout)
    OUT.mkdir(exist_ok=True)
    for f in OUT.iterdir():
        if f.name not in texts or '--all' in sys.argv:
            f.unlink()
    jobs = [(n, t) for n, t in texts.items() if not (OUT / n).exists()]
    with multiprocessing.Pool(WORKERS, prepare) as pool:
        done = []
        for r in pool.imap_unordered(make, jobs, 8):
            done.append(r)
            if len(done) % 200 == 0:
                print(f'{len(done)} of {len(jobs)}', flush=True)
    done.sort()
    print('fastest:', *(f'{p:.3f} {t}' for p, _, t in done[:6]), 'slowest:', *(f'{p:.3f} {t}' for p, _, t in done[-6:]), sep='\n  ')
    files = list(OUT.glob('*.mp3'))
    print(f'{len(files)} recordings, {sum(f.stat().st_size for f in files) / 1e6:.1f} MB, {len(done)} new')


if __name__ == '__main__':
    main()
