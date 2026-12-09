#!/usr/bin/env python3
"""
Unicorn BCI Core-8: live signal view + RAW recording, the same way as Peter's
monitor_live_markers.py.

  BCICore ─┬─> Router(EEG + marker codes) ──> CsvWriter   data/eeg_raw/eeg_raw_<date>_<time>.csv
  UDP     ─┘        (codes from the session runner)          Time, Ch01..Ch08 (raw µV), Ch09 = marker code
  BCICore ──> LSLSender "UnicornCore8"   (only so the runner can see that the headset is live)
  BCICore ──> Bandpass ─> Notch ─> TimeSeriesScope   (view only)

The session runner sends a number for each event it cares about (session start,
task start/end, eyes closed/open clicks) over UDP to this window. g.Pype writes that
number into the marker column on the exact EEG row it arrived, just like a key press
in Peter's script. The runner then cuts each session's task files out of this file.

One file is written per run of this window: it records from the moment the window
opens until you close it. Keep it open for the whole session (minimise it if you like).
The runner opens this window by itself; headset.command still works too.

Start it with headset.command (Mac). For a rehearsal without the headset:
    python3 headset.py --test     (streams a fake 10 Hz signal instead)
"""

import os
import sys

import gpype as gp

STREAM_NAME = "UnicornCore8"
ROOT = os.path.dirname(os.path.abspath(__file__))
RAW_DIR = os.path.join(ROOT, "data", "eeg_raw")
UDP_PORT = int(os.environ.get("KASINA_UDP_PORT", "50765"))
FRAME_SIZE = 25          # 25 samples @ 250 Hz = 100 ms, as in Peter's script
ALL = gp.Router.ALL

# Electrode positions in DEVICE CHANNEL ORDER, from montage.txt (Peter's "kasina" montage:
# Fp1/ch1, PO7/ch2, O1/ch3, Fz/ch4, Pz/ch5, O2/ch6, PO8/ch7, Oz/ch8). Shared with the runner.
def load_montage():
    try:
        with open(os.path.join(ROOT, "montage.txt"), encoding="utf-8") as f:
            names = [x.strip() for x in f.read().replace("\n", ",").split(",") if x.strip()]
        return names if len(names) == 8 else None
    except FileNotFoundError:
        return None


MONTAGE = load_montage()


class LabeledCsvWriter(gp.CsvWriter):
    """g.Pype's CsvWriter with electrode-position headers (like Peter's labeled_csv_writer),
    keeping g.Pype's full-precision Time column. The 9th column is the marker code."""

    def _open_file(self, file_path, port_context_in):
        super()._open_file(file_path, port_context_in)
        if MONTAGE:
            self._channel_names = MONTAGE + ["Marker"]


class LabeledScope(gp.TimeSeriesScope):
    """Live view whose lanes show the electrode position (like Peter's labeled_scope)."""

    def _channel_label(self, channel):
        if MONTAGE and channel < len(MONTAGE):
            return MONTAGE[channel]
        return super()._channel_label(channel)


def main():
    test = "--test" in sys.argv
    serial = next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--serial=")), None)
    os.makedirs(RAW_DIR, exist_ok=True)

    app = gp.MainApp(caption=("Unicorn Core-8 · recording" + ("  ·  TEST SIGNAL" if test else "")), theme="system")
    p = gp.Pipeline()

    if test:
        source = gp.Generator(sampling_rate=250, channel_count=8, frame_size=FRAME_SIZE,
                              signal_frequency=10, signal_amplitude=20, noise_amplitude=5)
    else:
        source = gp.BCICore(serial=serial, frame_size=FRAME_SIZE)

    # 1) RAW EEG + marker codes -> CSV on disk (Peter's method)
    codes = gp.UDPReceiver(ip="127.0.0.1", port=UDP_PORT)
    router = gp.Router(input_channels={"in1": ALL, "in2": ALL})
    p.connect(source, router["in1"])
    p.connect(codes, router["in2"])
    p.connect(router, LabeledCsvWriter(os.path.join(RAW_DIR, "eeg_raw.csv")))

    # 2) Live copy for the runner's "headset is streaming" check
    p.connect(source, gp.LSLSender(stream_name=STREAM_NAME))

    # 3) Filtered copy to the screen, only for checking contact
    bandpass = gp.Bandpass(f_lo=1, f_hi=30)
    notch50 = gp.Bandstop(f_lo=48, f_hi=52)   # mains hum in India is 50 Hz
    scope = LabeledScope(amplitude_limit=50, time_window=10, name="Live EEG (filtered for view) · keep this window open")
    p.connect(source, bandpass)
    p.connect(bandpass, notch50)
    p.connect(notch50, scope)
    app.add_widget(scope)

    print()
    print("  Connecting to the headset… (a few seconds)" if not test else "  Streaming a TEST signal (no headset).")
    print(f"  Recording RAW EEG to: {RAW_DIR}")
    print("  Keep this window open for the whole session. Close it to stop.")
    print()
    p.start()
    app.run()
    p.stop()
    p.close()
    print("  Stopped. The recording is saved.")


if __name__ == "__main__":
    main()
