#!/usr/bin/env python3
"""
Kasina Session Runner — local helper.

Runs on the researcher's laptop. It does three jobs:
  1. Serves the session-runner web page at http://localhost:8765
  2. Sends event markers from the page into Lab Streaming Layer (LSL),
     as a stream called "KasinaMarkers", so LabRecorder saves them on
     the same clock as the EEG.
  3. Saves every session's files into the data/ folder next to this file.

Start it with start.command (Mac) or:  python3 helper.py
"""

import json
import os
import re
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PORT = int(os.environ.get("KASINA_PORT", "8765"))
ROOT = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.join(ROOT, "app")
AUDIO_DIR = os.path.join(APP_DIR, "audio")
DATA_DIR = os.path.join(ROOT, "data")
STREAM_NAME = "KasinaMarkers"

SAFE_NAME = re.compile(r"^[A-Za-z0-9_.\-]{1,120}$")
ROOT_FILES = {"participants.json", "settings.json"}

RAW_DIR = os.path.join(DATA_DIR, "eeg_raw")          # written by headset.py (Peter's method)
UDP_PORT = int(os.environ.get("KASINA_UDP_PORT", "50765"))
MONTAGE_FILE = os.path.join(ROOT, "montage.txt")       # one line: 8 electrode names, comma separated

os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(AUDIO_DIR, exist_ok=True)
os.makedirs(RAW_DIR, exist_ok=True)

# ---------------------------------------------------------------- LSL setup
try:
    import pylsl

    LSL_OK = True
except Exception as exc:  # pragma: no cover - depends on the machine
    pylsl = None
    LSL_OK = False
    LSL_ERROR = str(exc)

outlet = None
if LSL_OK:
    info = pylsl.StreamInfo(
        STREAM_NAME,
        "Markers",
        1,
        pylsl.IRREGULAR_RATE,
        pylsl.cf_string,
        "kasina-runner-" + socket.gethostname(),
    )
    outlet = pylsl.StreamOutlet(info)

lock = threading.Lock()
write_lock = threading.Lock()
streams_seen = {"list": [], "checked": 0.0}


def lsl_time():
    return pylsl.local_clock() if LSL_OK else time.monotonic()


def watch_streams():
    """Every few seconds, list the LSL streams on the network (EEG etc.)."""
    while True:
        if LSL_OK:
            try:
                found = pylsl.resolve_streams(wait_time=1.5)
                items = []
                for s in found:
                    if s.name() == STREAM_NAME:
                        continue
                    items.append(
                        {
                            "name": s.name(),
                            "type": s.type(),
                            "channels": s.channel_count(),
                            "rate": s.nominal_srate(),
                        }
                    )
                streams_seen["list"] = items
                streams_seen["checked"] = time.time()
            except Exception:
                pass
        time.sleep(3)


threading.Thread(target=watch_streams, daemon=True).start()


def session_dir(session_id):
    if not session_id or not SAFE_NAME.match(session_id):
        raise ValueError("bad session id")
    path = os.path.join(DATA_DIR, session_id)
    os.makedirs(path, exist_ok=True)
    return path


def append_marker_csv(session_id, ts, marker):
    path = os.path.join(session_dir(session_id), "markers.csv")
    new = not os.path.exists(path)
    with open(path, "a", encoding="utf-8") as f:
        if new:
            f.write("lsl_time,wall_time_utc,marker\n")
        wall = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
        safe = marker.replace('"', "'")
        f.write(f'{ts:.6f},{wall},"{safe}"\n')


# ---------------------------------------------------------------- marker codes -> headset window
# The headset window (headset.py) writes each code into the marker column of its raw EEG file,
# on the exact row it arrives. The runner later finds these codes to cut the task files.
FIXED_CODES = {
    "session_start": 1, "session_end": 2,
    "rest_closed_start": 11, "rest_closed_end": 12, "rest_open_start": 21, "rest_open_end": 22,
    "bodyscan_start": 31, "bodyscan_end": 32, "candle_lit": 40,
    "journal_start": 70, "journal_end": 71, "pause": 80, "resume": 81,
}
PREFIX_CODES = [("session_resume", 3), ("kasina_gaze_start_", 41), ("kasina_eyes_closed_", 42),
                ("kasina_eyes_open_", 43), ("kasina_gaze_end_", 44), ("problem", 90)]


def marker_code(marker):
    if marker in FIXED_CODES:
        return FIXED_CODES[marker]
    for pre, code in PREFIX_CODES:
        if marker.startswith(pre):
            return code
    return None


class CodeSender:
    """Sends codes over UDP, at least 50 ms apart so two never land on the same EEG row,
    and logs the exact send time (LSL clock) to data/<session>/eeg_codes.csv."""

    def __init__(self):
        import queue
        self.q = queue.Queue()
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.last = {"code": None, "marker": None, "wall": None}
        threading.Thread(target=self._run, daemon=True).start()

    def send(self, session_id, code, marker):
        self.q.put((session_id, code, marker))

    def _run(self):
        prev = 0.0
        while True:
            sid, code, marker = self.q.get()
            wait = 0.05 - (time.monotonic() - prev)
            if wait > 0:
                time.sleep(wait)
            ts = lsl_time()
            try:
                self.sock.sendto(str(code).encode(), ("127.0.0.1", UDP_PORT))
            except OSError:
                pass
            prev = time.monotonic()
            self.last = {"code": code, "marker": marker, "wall": time.time()}
            if sid:
                try:
                    path = os.path.join(session_dir(sid), "eeg_codes.csv")
                    new = not os.path.exists(path)
                    with open(path, "a", encoding="utf-8") as f:
                        if new:
                            f.write("lsl_time,wall_time_utc,code,marker\n")
                        wall = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
                        f.write(f"{ts:.6f},{wall},{code},{marker}\n")
                except Exception:
                    pass


codes = CodeSender()


def raw_files():
    try:
        names = [n for n in os.listdir(RAW_DIR) if n.startswith("eeg_raw") and n.endswith(".csv")]
    except FileNotFoundError:
        return []
    return sorted((os.path.join(RAW_DIR, n) for n in names), key=os.path.getmtime)


def parse_row(line):
    """Return (file_time, values, code) for a data row of a g.Pype CSV, else None."""
    if not line or line[0] in "#T\n":
        return None
    parts = line.rstrip("\n").split(",")
    try:
        return float(parts[0]), parts[1:-1], float(parts[-1])
    except (ValueError, IndexError):
        return None


class RawWatcher:
    """Live check of the headset window's raw EEG file: is it growing, at what rate,
    and do the runner's codes actually land in it?"""

    def __init__(self):
        self.path, self.pos, self.partial = None, 0, ""
        self.rows, self.last_time, self.events, self.window = 0, None, [], []
        self.channels = None
        self.landed = {"code": None, "wall": None}
        self.mtime = None

    def run(self):
        while True:
            try:
                self._tick()
            except Exception:
                pass
            time.sleep(1.0)

    def _tick(self):
        files = raw_files()
        if not files:
            self.path = None
            return
        newest = files[-1]
        if newest != self.path:
            self.path, self.pos, self.partial = newest, 0, ""
            self.rows, self.last_time, self.events, self.window, self.channels = 0, None, [], [], None
        self.mtime = os.path.getmtime(newest)
        with open(newest, encoding="utf-8", errors="replace") as f:
            f.seek(self.pos)
            chunk = f.read(8_000_000)
            self.pos = f.tell()
        if not chunk:
            return
        text = self.partial + chunk
        lines = text.split("\n")
        self.partial = lines.pop()
        n = 0
        now = time.time()
        for line in lines:
            if line.startswith("Time"):
                self.channels = [c.strip() for c in line.split(",")[1:]]
                continue
            r = parse_row(line)
            if not r:
                continue
            n += 1
            self.last_time = r[0]
            if r[2] != 0:
                self.events.append((r[0], int(r[2])))
                self.events = self.events[-40:]
                self.landed = {"code": int(r[2]), "wall": now}
        self.rows += n
        self.window.append((now, n))
        self.window = [w for w in self.window if now - w[0] <= 5.0]

    def status(self):
        if not self.path:
            return {"file": None, "writing": False}
        now = time.time()
        span = (self.window[-1][0] - self.window[0][0]) if len(self.window) > 1 else 0
        rate = sum(w[1] for w in self.window[1:]) / span if span > 0 else 0.0
        writing = self.mtime is not None and now - self.mtime < 4
        sent = codes.last
        marker_ok = None
        if sent["wall"] and now - sent["wall"] < 600:
            if self.landed["wall"] and self.landed["wall"] >= sent["wall"] - 0.5:
                marker_ok = True
            elif now - sent["wall"] > 4:
                marker_ok = False
        return {
            "file": os.path.basename(self.path), "writing": writing, "rate": round(rate, 1),
            "recorded_s": round(self.last_time or 0, 1), "rows": self.rows,
            "size_mb": round(os.path.getsize(self.path) / 1e6, 1) if os.path.exists(self.path) else 0,
            "channels": self.channels, "last_sent": sent["marker"], "marker_ok": marker_ok,
            "age": round(now - self.mtime, 1) if self.mtime else None,
        }


watcher = RawWatcher()
threading.Thread(target=watcher.run, daemon=True).start()


def montage(n, fallback):
    try:
        with open(MONTAGE_FILE, encoding="utf-8") as f:
            names = [x.strip() for x in f.read().replace("\n", ",").split(",") if x.strip()]
        if len(names) == n:
            return names
    except FileNotFoundError:
        pass
    return fallback


def fit_clock(file_events, sent):
    """Match the codes found in a raw file to the codes the runner sent.
    Returns (a, b, matched, max_residual_s) so that lsl_time = a + b * file_time, or None."""
    diffs = sorted((tl - tf, tf, tl) for tf, c in file_events for tl, cs in sent if cs == c)
    if not diffs:
        return None
    best, j = (0, 0, 0), 0
    for i in range(len(diffs)):
        while diffs[i][0] - diffs[j][0] > 0.25:
            j += 1
        if i - j + 1 > best[0]:
            best = (i - j + 1, j, i)
    if best[0] < 2:
        return None
    centre = sorted(d[0] for d in diffs[best[1]:best[2] + 1])[best[0] // 2]
    pairs, used = [], set()
    for d, tf, tl in diffs:
        if abs(d - centre) < 0.25 and tf not in used:
            used.add(tf)
            pairs.append((tf, tl))
    a, b = centre, 1.0
    if len(pairs) >= 3:
        xs = [p[0] for p in pairs]
        if max(xs) - min(xs) > 60:
            mx = sum(xs) / len(xs)
            my = sum(p[1] for p in pairs) / len(pairs)
            sxx = sum((x - mx) ** 2 for x in xs)
            b = sum((x - mx) * (p[1] - my) for x, p in zip(xs, pairs)) / sxx
            if abs(b - 1) > 0.002:      # more than 0.2 % drift is not a clock, it's a mismatch
                b = 1.0
            a = my - b * mx
            if b == 1.0:
                a = centre
    res = max(abs(a + b * tf - tl) for tf, tl in pairs)
    return a, b, len(pairs), res


def split_from_raw(session_id, prefix, segs):
    """Cut the task files out of the headset window's raw file(s), using the codes to
    put every EEG row on the runner's clock. Returns (files, info) or None."""
    folder = session_dir(session_id)
    log = os.path.join(folder, "eeg_codes.csv")
    if not os.path.exists(log):
        return None
    sent = []
    walls = []
    with open(log, encoding="utf-8") as f:
        next(f, None)
        for line in f:
            p = line.rstrip("\n").split(",")
            try:
                sent.append((float(p[0]), int(p[2])))
                walls.append(datetime.fromisoformat(p[1]).timestamp())
            except (ValueError, IndexError):
                continue
    if not sent:
        return None
    t_first, t_last = min(walls), max(walls)
    # raw files that could hold this session: still being written after it began, created before it ended
    cands = []
    for path in raw_files():
        m = re.search(r"(\d{8}_\d{6})", os.path.basename(path))
        try:
            born = datetime.strptime(m.group(1), "%Y%m%d_%H%M%S").timestamp() if m else 0
        except ValueError:
            born = 0
        if os.path.getmtime(path) >= t_first - 5 and born <= t_last + 5:
            cands.append(path)
    fits = []
    for path in cands:
        events = []
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                if line[-3:-1] == ",0" or line.endswith(",0\n"):
                    continue
                r = parse_row(line)
                if r and r[2] != 0:
                    events.append((r[0], int(r[2])))
        fit = fit_clock(events, sent)
        if fit:
            fits.append((path, fit))
    if not fits:
        return None
    lo, hi = min(t for t, _ in sent) - 5, max(t for t, _ in sent) + 5
    outs = {name: open(os.path.join(folder, f"{prefix}{name}.csv"), "w", encoding="utf-8") for name, _, _ in segs}
    counts = {name: 0 for name, _, _ in segs}
    full = open(os.path.join(folder, "eeg_session.csv"), "w", encoding="utf-8")
    header_done = False
    try:
        for path, (a, b, _, _) in fits:
            with open(path, encoding="utf-8", errors="replace") as f:
                for line in f:
                    if line.startswith("Time"):
                        if not header_done:
                            raw = [c.strip() for c in line.rstrip("\n").split(",")[1:]]
                            labels = montage(len(raw) - 1, raw[:-1])
                            hdr = "lsl_time," + ",".join(labels) + ",marker\n"
                            for fh in outs.values():
                                fh.write(hdr)
                            full.write("lsl_time,file_time," + ",".join(labels) + ",marker\n")
                            header_done = True
                        continue
                    r = parse_row(line)
                    if not r:
                        continue
                    t = a + b * r[0]
                    if t < lo or t > hi:
                        continue
                    vals = ",".join(r[1]) + f",{int(r[2])}"
                    full.write(f"{t:.6f},{r[0]:.4f},{vals}\n")
                    for name, s0, s1 in segs:
                        if s0 <= t < s1:
                            outs[name].write(f"{t:.6f},{vals}\n")
                            counts[name] += 1
    finally:
        full.close()
        for fh in outs.values():
            fh.close()
    info = {"source": "headset raw file", "files": [os.path.basename(p) for p, _ in fits],
            "codes_matched": sum(fit[2] for _, fit in fits), "codes_sent": len(sent),
            "max_error_ms": round(max(fit[3] for _, fit in fits) * 1000, 1)}
    with open(os.path.join(folder, "eeg_alignment.json"), "w", encoding="utf-8") as f:
        json.dump({**info, "fits": [{"file": os.path.basename(p), "lsl_time = a + b*file_time": {"a": fit[0], "b": fit[1]},
                                      "codes_matched": fit[2], "max_error_s": fit[3]} for p, fit in fits]}, f, indent=2)
    files = [{"file": f"{prefix}{name}.csv", "samples": counts[name], "seconds": round(s1 - s0, 3)} for name, s0, s1 in segs]
    return files, info


# ---------------------------------------------------------------- the headset window, opened by the runner
class HeadsetWindow:
    """Opens headset.py (live signal view + raw recording) with the headset's own Python, so one
    double-click on start.command opens everything. Restart = close any headset window, open a new one."""

    def __init__(self):
        self.proc, self.test, self.error = None, False, None

    @staticmethod
    def python():
        for c in (os.path.join(ROOT, ".venv-headset", "bin", "python"),
                  os.path.join(ROOT, ".venv-headset", "Scripts", "python.exe")):
            if os.path.exists(c):
                return c
        return None

    def running(self):
        return self.proc is not None and self.proc.poll() is None

    def other_window_recording(self):
        files = raw_files()
        return bool(files) and time.time() - os.path.getmtime(files[-1]) < 3 and not self.running()

    def close_all(self):
        if self.running():
            self.proc.terminate()
            try:
                self.proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        if os.name != "nt" and not os.environ.get("KASINA_NO_PKILL"):
            # a window opened with headset.command
            subprocess.run(["pkill", "-f", r"python[0-9.]* .*headset\.py"], check=False)
        self.proc = None

    def open(self, test=False):
        py = self.python()
        if not py:
            self.error = "The headset software isn't installed yet. Double-click headset.command once."
            return False
        self.close_all()
        time.sleep(1.5)        # let Bluetooth let go of the headset
        log = open(os.path.join(DATA_DIR, "headset.log"), "a", encoding="utf-8")
        log.write(f"\n===== {datetime.now().isoformat(timespec='seconds')} opening headset window{' (TEST)' if test else ''}\n")
        log.flush()
        self.proc = subprocess.Popen([py, os.path.join(ROOT, "headset.py")] + (["--test"] if test else []),
                                     cwd=ROOT, stdout=log, stderr=subprocess.STDOUT)
        self.test, self.error = test, None
        print(f"  headset window opened{' (TEST signal)' if test else ''} · log: data/headset.log")
        return True

    def status(self):
        st = {"opened_by_runner": self.running(), "test": self.test and self.running(),
              "installed": bool(self.python()), "error": self.error}
        if self.proc is not None and self.proc.poll() is not None:
            st["exited"] = self.proc.returncode
        return st


headset = HeadsetWindow()


# ---------------------------------------------------------------- EEG recorder (LSL backup copy)
DEFAULT_MONTAGE_8 = ["Fz", "C3", "Cz", "C4", "Pz", "PO7", "POz", "PO8"]


class EEGRecorder:
    """Records the EEG LSL stream to data/<session>/eeg.csv on the same clock as the markers."""

    def __init__(self):
        self.thread = None
        self.stop_flag = threading.Event()
        self.state = {"recording": False, "session_id": None, "stream": None, "samples": 0,
                      "rate": 0.0, "last_sample_age": None, "error": None, "file": None}

    def status(self):
        s = dict(self.state)
        last = s.pop("_last_wall", None)
        if s["recording"] and last:
            s["last_sample_age"] = round(time.time() - last, 2)
        return s

    def start(self, session_id):
        if self.state["recording"]:
            if self.state["session_id"] == session_id:
                return self.status()
            self.stop()
        path = os.path.join(session_dir(session_id), "eeg.csv")
        self.stop_flag.clear()
        self.state.update(recording=True, session_id=session_id, samples=0, rate=0.0,
                          error=None, file=path, stream=None, _last_wall=None)
        self.thread = threading.Thread(target=self._run, args=(path,), daemon=True)
        self.thread.start()
        return self.status()

    def stop(self):
        self.stop_flag.set()
        if self.thread:
            self.thread.join(timeout=5)
        self.state["recording"] = False
        return self.status()

    def _find_eeg(self, tries):
        for _ in range(tries):
            if self.stop_flag.is_set():
                return None
            found = [x for x in pylsl.resolve_byprop("type", "EEG", timeout=1.0) if x.name() != STREAM_NAME]
            if found:
                return found[0]
        return None

    def _run(self, path):
        """Record until stopped. If the headset drops out and is restarted, reconnect to the new
        stream and keep appending to the same file (gaps are marked with a '#' comment line)."""
        try:
            info = self._find_eeg(10)
            if info is None:
                self.state.update(error="No EEG stream found. Is the headset window open?", recording=False)
                return
            new = not os.path.exists(path)
            header_written = not new
            window = []
            with open(path, "a", encoding="utf-8") as f:
                if not new:
                    f.write("# recording resumed\n")
                while not self.stop_flag.is_set():
                    inlet = pylsl.StreamInlet(info, max_buflen=360, recover=False,
                                              processing_flags=pylsl.proc_clocksync)
                    try:
                        full = inlet.info(timeout=5.0)
                    except Exception:
                        inlet.close_stream()
                        info = self._find_eeg(5)
                        continue
                    n = full.channel_count()
                    if not header_written:
                        labels = []
                        try:
                            ch = full.desc().child("channels").child("channel")
                            while not ch.empty() and len(labels) < n:
                                labels.append(ch.child_value("label") or f"ch{len(labels) + 1}")
                                ch = ch.next_sibling()
                        except Exception:
                            labels = []
                        if len(labels) != n:
                            labels = DEFAULT_MONTAGE_8 if n == 8 else [f"ch{i + 1}" for i in range(n)]
                        f.write("lsl_time," + ",".join(labels) + "\n")
                        header_written = True
                    self.state.update(stream=f"{full.name()} · {n} ch · {full.nominal_srate():g} Hz", error=None)
                    last_data = time.time()
                    corr, mode = None, None
                    while not self.stop_flag.is_set():
                        try:
                            chunk, stamps = inlet.pull_chunk(timeout=0.5, max_samples=1024)
                        except Exception:          # stream lost
                            break
                        now = time.time()
                        if not stamps:
                            if now - last_data > 5.0:
                                break              # silent for 5 s: look for a restarted headset
                            continue
                        last_data = now
                        # g.Pype on a Mac stamps samples with time.perf_counter, which pauses while the
                        # Mac sleeps; LSL's clock does not. Put every sample on the LSL clock.
                        lc = pylsl.local_clock()
                        if corr is None:
                            pc = lc - time.perf_counter()
                            if abs(lc - stamps[-1]) < 5:
                                corr, mode = 0.0, "lsl"
                            elif abs(lc - (stamps[-1] + pc)) < 5:
                                corr, mode = pc, "perf_counter"
                            else:
                                corr, mode = lc - stamps[-1], "arrival"
                            f.write(f"# clock: sender stamps on {mode} clock; {corr:+.6f} s added\n")
                            self.state["clock"] = mode
                        elif mode == "perf_counter":
                            corr = lc - time.perf_counter()
                        f.write("".join(
                            f"{t + corr:.6f}," + ",".join(f"{v:.3f}" for v in row) + "\n"
                            for row, t in zip(chunk, stamps)))
                        self.state["samples"] += len(stamps)
                        self.state["_last_wall"] = now
                        window.append((now, len(stamps)))
                        window = [w for w in window if now - w[0] <= 2.0]
                        span = max(0.5, now - window[0][0]) if len(window) > 1 else 1.0
                        self.state["rate"] = round(sum(w[1] for w in window[1:]) / span, 1) if len(window) > 1 else 0.0
                        f.flush()
                    try:
                        inlet.close_stream()
                    except Exception:
                        pass
                    if self.stop_flag.is_set():
                        break
                    self.state["error"] = "Headset signal lost, waiting for it to come back…"
                    f.write("# signal lost, reconnecting\n"); f.flush()
                    info = None
                    while info is None and not self.stop_flag.is_set():
                        info = self._find_eeg(3)
                    if info is not None:
                        f.write("# headset reconnected\n"); f.flush()
        except Exception as e:  # keep the runner alive whatever happens
            self.state.update(error=str(e), recording=False)

eeg = EEGRecorder() if LSL_OK else None


def split_eeg(session_id, prefix, segments):
    """One EEG file per task window. Uses the headset window's raw file (Peter's method) when its
    codes can be matched; otherwise the runner's own LSL copy (eeg.csv)."""
    if not SAFE_NAME.match(prefix + "x"):
        raise ValueError("bad prefix")
    segs = []
    for sg in segments:
        name = str(sg.get("name", ""))
        if not SAFE_NAME.match(name):
            raise ValueError(f"bad segment name {name!r}")
        segs.append((name, float(sg["start"]), float(sg["end"])))
    got = split_from_raw(session_id, prefix, segs)
    if got and sum(f["samples"] for f in got[0]) > 0:
        return got
    files = split_lsl_copy(session_id, prefix, segs)
    return files, {"source": "runner LSL copy (eeg.csv)", "raw_file_problem": "no matching headset raw file" if not got else "raw file had no samples in the task windows"}


def split_lsl_copy(session_id, prefix, segs):
    folder = session_dir(session_id)
    src = os.path.join(folder, "eeg.csv")
    if not os.path.exists(src):
        raise FileNotFoundError(src)
    header = None
    outs = {}
    counts = {name: 0 for name, _, _ in segs}
    try:
        for name, _, _ in segs:
            outs[name] = open(os.path.join(folder, f"{prefix}{name}.csv"), "w", encoding="utf-8")
        with open(src, encoding="utf-8") as f:
            for line in f:
                if line.startswith("#"):
                    continue
                if header is None:
                    header = line
                    for fh in outs.values():
                        fh.write(header)
                    continue
                try:
                    t = float(line.split(",", 1)[0])
                except ValueError:
                    continue
                for name, a, b in segs:
                    if a <= t < b:
                        outs[name].write(line)
                        counts[name] += 1
    finally:
        for fh in outs.values():
            fh.close()
    return [{"file": f"{prefix}{name}.csv", "samples": counts[name], "seconds": round(b - a, 3)} for name, a, b in segs]


class EEGMonitor:
    """Always-on light listener: is EEG data actually arriving right now, and how fast?"""

    def __init__(self):
        self.name = None
        self.last = None
        self.window = []

    def status(self):
        now = time.time()
        rate = round(sum(n for t, n in self.window if now - t <= 2.0) / 2.0, 1)
        return {"name": self.name, "rate": rate,
                "age": round(now - self.last, 1) if self.last else None}

    def run(self):
        while True:
            try:
                found = [s for s in pylsl.resolve_byprop("type", "EEG", timeout=2.0) if s.name() != STREAM_NAME]
                if not found:
                    self.name, self.last, self.window = None, None, []
                    time.sleep(1)
                    continue
                info = found[0]
                inlet = pylsl.StreamInlet(info, max_buflen=5, recover=False)
                self.name, self.last, self.window = info.name(), None, []
                while True:
                    try:
                        _, stamps = inlet.pull_chunk(timeout=1.0, max_samples=512)
                    except Exception:      # stream gone
                        break
                    now = time.time()
                    if stamps:
                        self.last = now
                        self.window.append((now, len(stamps)))
                    self.window = [w for w in self.window if now - w[0] <= 2.0]
                    if self.last is None or now - self.last > 8:
                        # no data for a while: is the stream still there at all?
                        if not [s for s in pylsl.resolve_byprop("name", info.name(), timeout=1.0)]:
                            break
                try:
                    inlet.close_stream()
                except Exception:
                    pass
            except Exception:
                time.sleep(2)


monitor = EEGMonitor() if LSL_OK else None
if monitor:
    threading.Thread(target=monitor.run, daemon=True).start()


# ---------------------------------------------------------------- HTTP
class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=APP_DIR, **kwargs)

    def log_message(self, fmt, *args):  # keep the terminal quiet; markers print below
        return

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b"{}"
        return json.loads(raw.decode("utf-8") or "{}")

    def do_GET(self):
        url = urlparse(self.path)
        if url.path == "/api/status":
            consumers = bool(outlet.have_consumers()) if outlet else False
            return self._json(
                200,
                {
                    "ok": True,
                    "lsl": LSL_OK,
                    "lsl_error": None if LSL_OK else LSL_ERROR,
                    "stream_name": STREAM_NAME,
                    "recorder_connected": consumers,
                    "streams": streams_seen["list"],
                    "streams_checked": streams_seen["checked"],
                    "lsl_time": lsl_time(),
                    "data_dir": DATA_DIR,
                    "eeg_rec": eeg.status() if eeg else None,
                    "eeg_live": monitor.status() if monitor else None,
                    "eeg_file": watcher.status(),
                    "headset": headset.status(),
                },
            )
        if url.path == "/api/load":
            q = parse_qs(url.query)
            name = (q.get("name") or [""])[0]
            sid = (q.get("session_id") or [""])[0]
            try:
                if sid:
                    path = os.path.join(session_dir(sid), name)
                elif name in ROOT_FILES:
                    path = os.path.join(DATA_DIR, name)
                else:
                    raise ValueError("bad name")
                if not SAFE_NAME.match(name):
                    raise ValueError("bad name")
            except ValueError as e:
                return self._json(400, {"ok": False, "error": str(e)})
            if not os.path.exists(path):
                return self._json(404, {"ok": False, "error": "not found"})
            with open(path, encoding="utf-8") as f:
                return self._json(200, {"ok": True, "content": f.read()})
        if url.path == "/api/audio":
            files = sorted(
                f for f in os.listdir(AUDIO_DIR)
                if f.lower().endswith((".mp3", ".m4a", ".wav", ".ogg"))
            )
            return self._json(200, {"ok": True, "files": files})
        return super().do_GET()

    def do_POST(self):
        url = urlparse(self.path)
        try:
            body = self._body()
        except Exception:
            return self._json(400, {"ok": False, "error": "bad json"})

        if url.path == "/api/marker":
            marker = str(body.get("marker", "")).strip()
            sid = str(body.get("session_id", "") or "")
            if not marker:
                return self._json(400, {"ok": False, "error": "empty marker"})
            with lock:
                ts = lsl_time()
                if outlet:
                    outlet.push_sample([marker], ts)
                try:
                    if sid:
                        append_marker_csv(sid, ts, marker)
                except ValueError as e:
                    return self._json(400, {"ok": False, "error": str(e)})
                code = marker_code(marker)
                if code is not None:
                    codes.send(sid, code, marker)
            print(f"  marker  {ts:12.3f}  {marker}")
            return self._json(200, {"ok": True, "lsl_time": ts, "sent_to_lsl": bool(outlet)})

        if url.path == "/api/headset/open":
            ok = headset.open(test=bool(body.get("test")))
            return self._json(200 if ok else 400, {"ok": ok, "error": headset.error, "headset": headset.status()})

        if url.path in ("/api/eeg/start", "/api/eeg/stop"):
            if not eeg:
                return self._json(400, {"ok": False, "error": "LSL is not available"})
            try:
                st = eeg.start(str(body.get("session_id", ""))) if url.path.endswith("start") else eeg.stop()
            except ValueError as e:
                return self._json(400, {"ok": False, "error": str(e)})
            print(f"  eeg     {'recording -> ' + st['file'] if st['recording'] else 'stopped'}")
            return self._json(200, {"ok": True, "eeg_rec": st})

        if url.path == "/api/split":
            try:
                files, how = split_eeg(str(body.get("session_id", "")), str(body.get("prefix", "eeg_data_")), body.get("segments") or [])
            except FileNotFoundError:
                return self._json(400, {"ok": False, "error": "No EEG found for this session: no matching file from the headset window and no eeg.csv."})
            except ValueError as e:
                return self._json(400, {"ok": False, "error": str(e)})
            empty = [f["file"] for f in files if not f["samples"]]
            print(f"  split   {len(files)} task files from {how['source']}" + (f"  ·  EMPTY: {', '.join(empty)}" if empty else "  ·  all have data"))
            return self._json(200, {"ok": True, "files": files, "how": how})

        if url.path == "/api/save":
            name = str(body.get("name", ""))
            sid = str(body.get("session_id", "") or "")
            content = body.get("content", "")
            if not isinstance(content, str):
                content = json.dumps(content, indent=2)
            try:
                if not SAFE_NAME.match(name):
                    raise ValueError("bad file name")
                if sid:
                    path = os.path.join(session_dir(sid), name)
                elif name in ROOT_FILES:
                    path = os.path.join(DATA_DIR, name)
                else:
                    raise ValueError("file must belong to a session")
            except ValueError as e:
                return self._json(400, {"ok": False, "error": str(e)})
            tmp = f"{path}.{threading.get_ident()}.tmp"
            with write_lock:
                with open(tmp, "w", encoding="utf-8") as f:
                    f.write(content)
                os.replace(tmp, path)
            return self._json(200, {"ok": True, "path": path})

        return self._json(404, {"ok": False, "error": "unknown endpoint"})


def main():
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print()
    print("  Kasina Session Runner")
    print(f"  Open  http://localhost:{PORT}  in Chrome")
    if LSL_OK:
        print(f"  LSL marker stream '{STREAM_NAME}' is live")
    else:
        print("  WARNING: LSL is not available, so markers will NOT reach LabRecorder.")
        print(f"  ({LSL_ERROR})")
        print("  Markers are still saved to data/<session>/markers.csv")
    print(f"  Data folder: {DATA_DIR}")
    print(f"  Headset raw files: {RAW_DIR}  (marker codes go to UDP port {UDP_PORT})")
    print("  Leave this window open during sessions. Ctrl+C to stop.")
    print()
    if "--no-headset" not in sys.argv:
        if headset.other_window_recording():
            print("  A headset window is already open and recording; using that one.")
        elif headset.python():
            headset.open(test="--test-headset" in sys.argv)
        else:
            print("  Headset software not installed yet: double-click headset.command once.")
    if "--no-browser" not in sys.argv:
        try:
            import webbrowser

            threading.Timer(1.0, lambda: webbrowser.open(f"http://localhost:{PORT}")).start()
        except Exception:
            pass
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  Stopped.")
    finally:
        if headset.running():
            print("  Closing the headset window…")
            headset.close_all()


if __name__ == "__main__":
    main()
