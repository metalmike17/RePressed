"""Splits songs into stems with Demucs. Reads one JSON job per line on stdin,
writes JSON progress and results on stdout. Works through long files a minute at a time."""
import sys, json, os, threading, queue
import numpy as np, torch, julius
from demucs.pretrained import get_model
from demucs.apply import apply_model

CHUNK, EDGE = 60, 2  # seconds; neighbouring chunks are crossfaded over EDGE
out = os.fdopen(os.dup(1), "w"); os.dup2(2, 1)  # keep library chatter away from the results
say = lambda **k: (out.write(json.dumps(k) + "\n"), out.flush())
models = {}; dev = "cuda" if torch.cuda.is_available() else "cpu"

def model_for(part):
    if not models:
        bag = get_model("htdemucs_ft")  # four models, each tuned for one stem
        for name, m in zip(bag.sources, bag.models): models[name] = m.eval()
    return models[part]

def lift(x, rate, parts):  # x: [2, n] at rate
    n = x.shape[1]; x = x.to(dev); y = julius.resample_frac(x, rate, 44100) if rate != 44100 else x
    mono = y.mean(0); mean, std = mono.mean(), mono.std(); got = {}
    if std < 1e-5: return {p: torch.zeros(2, n) for p in parts}
    z = ((y - mean) / std)[None].cpu()
    for p in parts:
        m = model_for(p)
        with torch.no_grad(): v = apply_model(m, z, device=dev, split=True, overlap=0.25, shifts=0)[0][m.sources.index(p)]
        v = v.to(dev) * std
        if rate != 44100: v = julius.resample_frac(v, 44100, rate)
        got[p] = torch.nn.functional.pad(v, (0, max(0, n - v.shape[1])))[:, :n].cpu()
    return got

def run(job):
    global dev
    rate, N, parts = job["rate"], job["frames"], list(job["out"])
    src = np.memmap(job["pcm"], dtype="<f4", mode="r", shape=(N, 2)); step, edge = CHUNK * rate, EDGE * rate
    tails = {}; fade = torch.linspace(0, 1, edge); files = {p: open(job["out"][p], "wb") for p in parts}
    try:
        for a in range(0, N, step):
            b = min(N, a + step + edge); x = torch.from_numpy(np.array(src[a:b]).T.copy())
            try: got = lift(x, rate, parts)
            except torch.cuda.OutOfMemoryError:
                torch.cuda.empty_cache(); dev = "cpu"; got = lift(x, rate, parts)
            for p, v in got.items():
                if p in tails:
                    m = min(edge, v.shape[1]); v[:, :m] = v[:, :m] * fade[:m] + tails[p][:, :m] * (1 - fade[:m])
                keep = min(step, v.shape[1]); tails[p] = v[:, keep:].clone()
                files[p].write(v[:, :keep].T.contiguous().numpy().astype("<f4").tobytes())
            say(key=job["key"], progress=int(100 * min(N, a + step) / N))
    finally:
        for f in files.values(): f.close()
    say(key=job["key"], ok={"device": dev})

lines = queue.Queue()  # read on a thread: Windows cannot wait on a pipe with a time limit
def listen():
    for l in sys.stdin: lines.put(l)
    lines.put(None)
threading.Thread(target=listen, daemon=True).start()

while True:
    try: line = lines.get(timeout=90)
    except queue.Empty: break  # idle: give the graphics memory back
    if line is None: break
    job = json.loads(line)
    try: run(job)
    except Exception as e: say(key=job["key"], error=f"{type(e).__name__}: {e}")
