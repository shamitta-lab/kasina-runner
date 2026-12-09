# Kasina Session Runner · v0.8

**Built by Tessa Maneewong and Peter Skov Anderson for Shamitta Lab.**

The Kasina Session Runner is a laptop app for running one-to-one fire kasina EEG sessions. It connects to a g.tec Unicorn BCI Core-8 headset, shows the researcher's script on screen, times every part of the session, collects ratings, and records the EEG. Every transition, click and key press is stamped on the same clock as the EEG. Each session is saved in its own folder, `data/<session id>/`.

It was built for the *Seeing With Eyes Closed* pilot study at Edge City India (October 2026), and the default script comes from that study. The script, timings and body-scan lines can all be changed in **Settings**.

App version 0.8 · session protocol 7. Tested on macOS.

## What's in this folder

| File | What it does |
|---|---|
| **start.command** | Starts the runner. Opens it in your default browser (Chrome recommended) at http://localhost:8765, and opens the headset window. |
| **headset.command** | Opens the headset window on its own: finds the headset over Bluetooth, shows the live signal, and records the raw EEG to `data/eeg_raw/`. |
| `helper.py` | The local server behind the runner. Saves session files, sends marker codes to the headset window, and cuts the EEG into one file per task. |
| `headset.py` | The headset window, built on g.tec's g.Pype software. |
| `montage.txt` | Electrode positions in device channel order. |
| `app/` | The runner's web page (`index.html`, `app.js`, `style.css`). |
| `start.bat` | Starts the runner on Windows. There is no Windows version of `headset.command` yet. |

The `data/` folder is created on first run. It holds participant data, so never commit or share it.

## First-time setup (Mac)

1. Put the folder somewhere permanent, not Downloads.
2. If macOS blocks a `.command` file, go to System Settings → Privacy & Security → **Open Anyway**. Or open Terminal, type `bash `, drag the file in, and press Enter.
3. **Python:** the runner needs Python 3; the headset software needs **Python 3.10 or newer**. If `headset.command` says so, install Python 3.12 from python.org and try again.
4. **First run:** double-click `headset.command` once. It takes a few minutes to install g.tec's software (g.Pype) into a local `.venv-headset` folder. `start.command` sets up its own `.venv` folder the same way. Neither folder belongs in the repository; both are rebuilt automatically on a new computer.
5. **Bluetooth permission:** the first time the headset window runs, macOS asks whether Terminal can use Bluetooth. Click **Allow**. If you missed it, go to System Settings → Privacy & Security → Bluetooth, turn Terminal on, then quit and reopen Terminal. Without this, the headset is never found and no error is shown.

## Every day: start the runner

Double-click **start.command**. It opens the runner in your browser **and** the headset window. Keep both Terminal windows open for the whole session; the headset window is what records the EEG. Minimise it between checks if you like.

- If the headset drops out or its window closes, press **Restart headset window** in the runner.
- Press Control+C in the runner's Terminal window to close both.
- If a headset window is already open and recording, the runner uses it instead of opening a second one.

## Connect the headset

1. Charge the Core-8 on its basestation. The USB cable only charges it.
2. Switch the headset on. You don't need to pair it in Bluetooth settings; the software finds it by scanning.
3. Start the runner (or double-click `headset.command`). After a few seconds the headset window shows 8 traces, labelled from `montage.txt`: **Fp1, PO7, O1, Fz, Pz, O2, PO8, Oz**.
4. **Check contact:**
   - Flat lines mean no contact. Adjust the electrodes and the fit.
   - Ask the person to close their eyes. Within a few seconds, slow regular waves (alpha, about 10 per second) should appear on the back channels: **O1, Oz, O2, PO7, PO8** and Pz. If nothing changes between eyes open and eyes closed, contact at the back is poor.
5. In the runner's **Setup check**, "EEG stream visible" turns green.

**More than one Core-8 nearby:** the software takes the first one it finds. To choose one: `bash headset.command --serial=<serial on the device>`.

**Electrode labels:** `montage.txt` holds the montage in device channel order (`Fp1/ch1, PO7/ch2, O1/ch3, Fz/ch4, Pz/ch5, O2/ch6, PO8/ch7, Oz/ch8`). The headset window, the raw file and the task files all use it. If you move electrodes, edit that one line.

## Run a session

One recording session per participant. You read every instruction aloud from the screen; there is no computer voice. A soft bell ends each timed part.

1. **Setup check:** test the bell, the participant's mouse, the candle, the lighting and the EEG signal.
2. **Participants:** add each person. Codes are `sub01`, `sub02` and so on; keep the list matching names to codes somewhere else. Tap **+** after each practice session. Each participant does 3 practice sessions before recording.
3. **Session:** pick the participant → check-in → fit the headset → **Start session**. EEG recording starts automatically. For each part the screen shows **SAY** with your script; read it, then press the button (or **Space**) to start the timer.

The session runs in this order (default lengths; change them in Settings):

| Part | Length | What happens |
|---|---|---|
| Check-in | — | Hours slept, caffeine, substances, notes, and **sleepiness** on the 9-point Karolinska scale |
| Eyes-closed rest | 5 min | They silently narrate a recent experience, eyes closed → **sleepiness** |
| Eyes-open rest | 5 min | The same, eyes open on the unlit candle → **sleepiness** |
| Body scan | 5 min | You read each line at its time → **attention** (1–10) → **sleepiness** |
| Light the candle | — | Their eyes stay closed. You give the full instructions for the rounds here |
| Kasina rounds | open-ended | Each round: 90 s candle gaze → bell → you say the close cue → they **click as they close their eyes** → nimitta → they **click when it fades and they open their eyes** → three ratings, 1–10: **attention**, **vividness**, **stability** |
| After the last round | — | **Sleepiness** |
| Journal | — | They write freely on the laptop, or you paste a transcript |

**The two rests are counterbalanced.** Each new participant gets whichever order is behind; when the two are level, the opposite of the previous participant. The Ready screen shows the order and the tally so far, with a **Swap** button for exceptions (logged). Test sessions don't count. The order is saved in `checkin.csv` (`rest_order`), `notes.txt`, `session.json` and as a `rest_order=…` marker, and the spoken lines adjust to it.

**Ratings after each round, in this order:**
1. **Attention:** "Where was your attention?" 1 = completely elsewhere, lost in thought; 10 = fully absorbed in the nimitta.
2. **Vividness:** "How clear and bright was the nimitta?" 1 = faint or barely visible; 10 = clear and bright, as much as the flame.
3. **Stability:** "When you were attending to it, how steady was the nimitta?" 1 = constantly flickering, shifting or fading; 10 = completely stable in shape, position and presence.

**Sleepiness (Karolinska):** you read the 9 descriptions aloud, they answer, you tap. 1 = extremely alert … 9 = extremely sleepy, fighting sleep.

**Kasina:** the right-hand panel shows the nimitta time collected against the 5:00 target. Rounds repeat until you press **End kasina after this round** (or **E**); the round finishes, ratings are taken, and the journal follows.

**Review:** add notes and press **Save and finish**. This writes all session files, including one EEG file per task.

### Keys and clicks

| Input | What it does |
|---|---|
| Any mouse button, or **F** / **J** | Participant click: first = eyes closed, next = eyes open. A second click within 1 s is ignored |
| **M** | Click on the participant's behalf (logged as "researcher") |
| **Space** | Start the timer for the current part |
| **E** | End kasina after this round |
| **Esc** | During gaze and nimitta the screen is locked so clicks can't hit a button. Esc unlocks it for 15 s |

## Rehearse without a participant

- **Quick mode** (Settings): timed parts last 10 s and the nimitta target is 30 s.
- **Test mode** (Settings): start without a headset.
- **Fake signal:** run `bash headset.command --test` in Terminal. It streams a fake 10 Hz signal under the same name as the headset.

Quick and test sessions are marked `_TEST` and don't count as a participant's recording.

## How the EEG is recorded

The headset window writes `Time, Ch01–Ch08, Ch09 = marker code` to `data/eeg_raw/eeg_raw_<date>_<time>.csv`. The runner sends a marker code to it (over UDP, port 50765) at every task start and end and every click, so the codes land in the same file as the EEG. At the end of a session, the runner matches the codes it sent to the codes in the file. That puts every EEG row on the same clock as `markers.csv` (typically within 4 ms), and the runner cuts one EEG file per task.

The runner also records its own backup copy over LSL (`eeg.csv`), and publishes its markers as an LSL stream called `KasinaMarkers`. LabRecorder isn't needed.

During the session, the EEG card shows the file growing and a ✓ when each marker lands in it. A red alert appears if the file stops or markers don't arrive. The review and Saved screens say **EEG OK** or **EEG MISSING**, task by task.

| Code | Event | Code | Event |
|---|---|---|---|
| 1 / 2 | session start / end | 41 | kasina gaze start |
| 3 | session resumed | 42 | eyes closed (click) |
| 11 / 12 | eyes-closed rest start / end | 43 | eyes open (click) |
| 21 / 22 | eyes-open rest start / end | 44 | gaze end (90 s bell) |
| 31 / 32 | body scan start / end | 70 / 71 | journal start / end |
| 40 | candle lit | 80 / 81 / 90 | pause / resume / problem flagged |

## What gets saved

`data/<code>_<date>_<time>/`, for example `data/sub03_2026oct20_1630/`

| File | What's in it |
|---|---|
| `eeg_data_<date>_<time>_<code>_<task>_<n>.csv` | EEG for one task window. Tasks: `rest_closed_1`, `rest_open_1`, `bodyscan_1`, `kasina_candle_<round>`, `kasina_nimitta_<round>`. Columns: `lsl_time`, 8 channels (µV, 250 Hz, raw, unfiltered), `marker` |
| `eeg_session.csv` | The whole session from the headset file: `lsl_time, file_time, channels…, marker` |
| `eeg_alignment.json`, `eeg_codes.csv` | Which headset file was used, how well the codes matched, and every code sent |
| `eeg.csv` | The runner's backup copy via LSL (clock-corrected) |
| `markers.csv` | Every event with its LSL time, on the same clock as the EEG |
| `segments.csv` | Index of the task files: start, end and length of each |
| `kasina_rounds.csv` | Per round: gaze length, nimitta length, closed early?, `attention_1_10`, `vividness_1_10`, `stability_1_10`, who clicked |
| `task_ratings.csv` | The body-scan attention rating (1–10) with its LSL time |
| `sleepiness.csv` | Karolinska score (1–9) at each point, with LSL time |
| `clicks.csv` | Every click, with who made it (mouse / key / researcher) |
| `checkin.csv`, `journal.txt`, `notes.txt`, `session.json` | Check-in answers, the participant's journal, your flags and notes, and everything in one file |

Task windows: rests and body scan run from timer start to timer end (your spoken instruction is excluded). `kasina_candle_n` runs from gaze start to the eyes-closed click; `kasina_nimitta_n` from the eyes-closed click to the eyes-open click.

**Markers:** `session_start`, `session_end`; `<task>_cue/_start/_end` for `rest_closed`, `rest_open`, `bodyscan`; `bodyscan_prompt_<k>`; `candle_cue`, `candle_lit`; per round `kasina_gaze_cue_<n>`, `kasina_gaze_start_<n>`, `kasina_gaze_end_<n>` (absent if they closed their eyes early), `kasina_eyes_closed_<n>`, `kasina_eyes_open_<n>`, `rating_<n>_attention=<1–10|none>`, `rating_<n>_vividness=…`, `rating_<n>_stability=…`; `kss_after_<rest_closed|rest_open|bodyscan|kasina>=<1–9|none>`; `rating_bodyscan_attention=<1–10|none>`; `kasina_end_requested`, `kasina_end_total_s=<seconds>`; `journal_start`, `journal_end`; `pause`, `resume`, `problem: <note>`, `eeg_signal_lost`, `eeg_signal_back`, `click_ignored_<part>`.

## If something goes wrong

- **Headset not found:** check it's on and charged, and that Terminal has Bluetooth permission (see setup). Close the headset window and start it again.
- **Red bar "helper isn't responding":** the `start.command` window was closed. Double-click it again and reload the page.
- **Laptop crashed or the page reloaded mid-session:** open the Session tab and choose **Continue it**. The interrupted part restarts from the beginning, EEG continues in the same session, and a `session_resume_at_…` marker is logged.
- **Keep the laptop awake:** the runner asks the browser to keep the screen on during a session. Plug the laptop in.

## Notes for data from the Edge City India 2026 pilot

The protocol changed during the pilot. When reading older sessions:

- **Ratings:** before Oct 21, rehearsals used `vividness_0_10` + `stability_0_10` on a 0–10 scale. Oct 21–23 used `absorption_1_10` + `difficulty_1_10` (e.g. sub06, sub09), with markers `rating_<n>_absorption` and `rating_<n>_difficulty`. The current three ratings start Oct 23.
- **EEG method:** the headset-window raw recording with marker codes starts Oct 22.
- **Counterbalancing** starts Oct 24. sub09–sub12 all had eyes-closed rest first (this history is built into the app); sub05 and sub06 were pilots and don't count.
- **Body-scan attention rating** starts Oct 26.
