/* Kasina Session Runner — Seeing With Eyes Closed
 * The page talks to helper.py, which forwards every marker to LSL
 * and writes session files into data/<session id>/.
 */
'use strict';

/* ------------------------------------------------------------------ utils */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pad = (n, w = 2) => String(n).padStart(w, '0');
const clone = o => JSON.parse(JSON.stringify(o));
const fmtClock = s => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
const fmtSec = s => s == null ? '—' : (s >= 60 ? `${Math.floor(s / 60)}m ${pad(Math.round(s % 60))}s` : `${s.toFixed(1)}s`);
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off */ } };
const lsDel = k => { try { localStorage.removeItem(k); } catch { /* storage off */ } };

async function api(path, body) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await fetch(path, body === undefined ? { signal: ctl.signal } : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal,
    });
    const j = await r.json();
    if (!r.ok || j.ok === false) throw new Error(j.error || r.status);
    return j;
  } finally { clearTimeout(to); }
}

/* ------------------------------------------------------------------ settings */
const DEFAULTS = {
  minutes: { rest_closed: 5, rest_open: 5, bodyscan: 5, target: 5 },   // target = nimitta minutes to collect
  gazeSeconds: 90,
  quick: false,          // rehearsal: rests, body scan and gaze last quickSeconds; target = quickTarget
  quickSeconds: 10,
  quickTarget: 30,
  testMode: false,       // allow starting without a headset; session id gets _TEST
  bell: true,
  responseInput: 'mouse', // 'mouse' = any click toggles eyes closed / open; F or J keys always work too
  cues: {
    rest_closed: 'Close your eyes. For the next five minutes, silently narrate to yourself your experience at Edge so far: what you have done, who you have met, how it has felt. Keep the story going in your head until you hear the bell.',
    rest_open: 'Now open your eyes and rest your gaze on the unlit candle. Keep silently narrating your experience at Edge, picking up where you left off, until you hear the bell.',
    rest_open_first: 'Open your eyes and rest your gaze on the unlit candle. For the next five minutes, silently narrate to yourself your experience at Edge so far: what you have done, who you have met, how it has felt. Keep the story going in your head until you hear the bell.',
    rest_closed_second: 'Now close your eyes. Keep silently narrating your experience at Edge, picking up where you left off, until you hear the bell.',
    sleepy: 'How sleepy did you feel during that part? I will read you a scale from one to nine. Tell me the number that fits best.',
    bodyscan: 'Next is a short body scan, about five minutes. Close your eyes and just follow my voice.',
    candle: 'Keep your eyes closed while I light the candle. Here is how the practice works. When I say so, open your eyes and gaze softly at the flame. After ninety seconds I will tell you it is time to close your eyes. As you close them, click once. Stay with the after-image of the flame, the nimitta, for as long as it lasts. When it fades, open your eyes and click again. I will ask you three quick questions, and then we start the next round. We will repeat this a few times.',
    gaze: 'Open your eyes and gaze softly at the flame.',
    gaze_next: 'Gaze softly at the flame again.',
    close: 'Ninety seconds. Close your eyes and click.',
    attention: 'Where was your attention, from 1 to 10? 1 is completely elsewhere, lost in thought. 10 is fully absorbed in the nimitta.',
    vividness: 'How clear and bright was the nimitta, from 1 to 10? 1 is faint or barely visible. 10 is clear and bright, as much as the flame.',
    stability: 'When you were attending to it, how steady was the nimitta, from 1 to 10? 1 is constantly flickering, shifting, or fading. 10 is completely stable in shape, position, and presence.',
    bodyscan_attention: 'During the body scan, where was your attention, from 1 to 10? 1 is completely elsewhere, lost in thought. 10 is fully absorbed in the body scan.',
    journal: 'That is the end of the candle practice. Please take a few minutes to write freely about your experience.',
    end: 'Thank you. That is the end of the session.',
  },
  bodyscanSteps: [        // "m:ss text" = say it at that time (scaled in quick mode); lines without a time are spread evenly
    '0:00 Keep your eyes closed. It helps to sit with your spine erect and as still as you can. Settle into your posture. For the next few minutes, move your attention slowly through the body. Simply notice whatever sensations are present: warmth, coolness, pressure, tingling, pain, pleasure; it does not matter what sensations you feel. If you notice nothing at all, notice that. The goal is not to feel but simply to notice.',
    '0:35 Bring your attention to the top of the crown of your head… the forehead… the eyes… the cheeks… the lips… Notice what is there.',
    '1:05 Move to the neck… and shoulders… Notice any tension, or contact with clothing.',
    '1:35 Now the arms… down to the hands and fingers. Notice sensations in the palms and fingertips.',
    '2:05 Bring attention to the chest… and upper back. Notice the movement of breathing, without controlling it.',
    '2:35 Move down to the abdomen and lower back. Notice the sensations of your breath in your stomach.',
    '3:05 Now the hips, and the contact of the body with the seat.',
    '3:25 Move through the thighs… knees… and lower legs.',
    '3:55 Bring attention to the feet… the soles… the toes… the contact with the floor.',
    '4:25 Now let attention sweep slowly through the whole body, from head to feet. Just noticing sensations, calmly and evenly.',
  ],
};
// Asked after every round, in this order (protocol 5, Oct 23 2026)
// Asked once after the body scan (from Oct 26), before its sleepiness question
const BODYSCAN_Q = { key: 'bodyscan_attention', title: 'Where was your attention?', short: 'Attention', lo: '1 · completely elsewhere / lost in thought', hi: '10 · fully absorbed in the body scan' };
const RATINGS = [
  { key: 'attention', title: 'Where was your attention?', short: 'Attention', lo: '1 · completely elsewhere / lost in thought', hi: '10 · fully absorbed in the nimitta' },
  { key: 'vividness', title: 'How clear and bright?', short: 'Vivid', lo: '1 · faint or barely visible', hi: '10 · clear and bright, as much as the flame' },
  { key: 'stability', title: 'How steady?', short: 'Stable', lo: '1 · constantly flickering, shifting, or fading', hi: '10 · completely stable in shape, position, and presence' },
];
const CUE_LABELS = {
  rest_closed: 'Eyes-closed rest (when first)', rest_open: 'Eyes-open rest (when second)', rest_open_first: 'Eyes-open rest (when first)', rest_closed_second: 'Eyes-closed rest (when second)', sleepy: 'Sleepiness question (after rests, body scan, last round)', bodyscan: 'Body scan (intro)', candle: 'Light the candle (full instructions)',
  gaze: 'Candle gaze (round 1)', gaze_next: 'Candle gaze (later rounds)', close: 'Close eyes (at 90 s)', attention: 'Rating 1: attention', vividness: 'Rating 2: vividness', stability: 'Rating 3: stability',
  bodyscan_attention: 'After body scan: attention', journal: 'Journal', end: 'End of session',
};
function mergeSettings(saved) {
  const s = clone(DEFAULTS);
  if (!saved || saved.version !== 3) return s;      // settings from the old protocol are not carried over
  for (const k of Object.keys(s)) {
    if (saved[k] === undefined) continue;
    if (s[k] && typeof s[k] === 'object' && !Array.isArray(s[k])) Object.assign(s[k], saved[k]);
    else s[k] = saved[k];
  }
  return s;
}
DEFAULTS.version = 3;

// Karolinska Sleepiness Scale
const KSS = [
  [1, 'Extremely alert'], [2, 'Very alert'], [3, 'Alert'], [4, 'Rather alert / relatively wide awake'],
  [5, 'Neither alert nor sleepy'], [6, 'Some signs of sleepiness'], [7, 'Sleepy – but no difficulty remaining awake'],
  [8, 'Sleepy, but trying to stay awake'], [9, 'Extremely sleepy – fighting sleep'],
];
const KSS_POINT = { checkin: 'Check-in (right now)', rest_closed: 'After eyes-closed rest', rest_open: 'After eyes-open rest', bodyscan: 'After body scan', kasina: 'After the last kasina round' };
function kssList(name, val) {
  return `<div class="kss" data-scale="${name}">${KSS.map(([v, l]) => `<button type="button" data-v="${v}" class="${val === v ? 'on' : ''}"><b>${v}</b><span>${esc(l)}</span></button>`).join('')}</div>`;
}
// body scan prompts: [{at: seconds|null, text}]
function parseSteps(list) {
  return list.map(line => { const m = /^(\d+):(\d{2})\s+(.*)$/.exec(line); return m ? { at: +m[1] * 60 + +m[2], text: m[3] } : { at: null, text: line }; });
}

/* ------------------------------------------------------------------ state */
let ST = clone(DEFAULTS);
let PEOPLE = [];
let SESS = null;
let STATUS = { ok: false };
let ROUTE = 'setup';
const SETUP = { bell: false, click: false, candle: false, lights: false, signal: false, lastKey: '' };
const R = { token: 0, paused: false, pauseStart: 0, timed: null, waiter: null, clickPhase: null, lastClick: 0, wake: null, flagOpen: false, endAfterRound: false, eegStopP: null };

/* ------------------------------------------------------------------ protocol */
const STAGES = ['rest_closed', 'rest_open', 'bodyscan', 'candle', 'kasina', 'journal'];
// Counterbalancing of the two rests (from Oct 24). sub09–sub12 were all eyes-closed first;
// sub05/sub06 were pilots and don't count. Each new real participant gets whichever order is
// behind; when the two are level, the opposite of the last real participant.
const LEGACY_REST_ORDER = { sub09: 'closed_first', sub10: 'closed_first', sub11: 'closed_first', sub12: 'closed_first' };
const ORDER_LABEL = { closed_first: 'Eyes-closed rest first', open_first: 'Eyes-open rest first' };
function stagesFor(order) {
  return order === 'open_first' ? ['rest_open', 'rest_closed', 'bodyscan', 'candle', 'kasina', 'journal'] : STAGES.slice();
}
function stagesOf() { return SESS?.stageList || STAGES; }
function restTally() {
  const t = { closed_first: 0, open_first: 0, last: null };
  for (const p of PEOPLE) {          // participants are listed in the order they were added
    if (!p.session) continue;
    const o = p.session.rest_order || LEGACY_REST_ORDER[p.code];
    if (!o) continue;
    t[o]++; t.last = o;
  }
  return t;
}
function nextRestOrder() {
  const t = restTally();
  if (t.open_first < t.closed_first) return 'open_first';
  if (t.closed_first < t.open_first) return 'closed_first';
  return t.last === 'open_first' ? 'closed_first' : 'open_first';
}
const STAGE_LABEL = { rest_closed: 'Eyes-closed rest', rest_open: 'Eyes-open rest', bodyscan: 'Body scan', candle: 'Light the candle', kasina: 'Kasina', journal: 'Journal' };
const secFor = (st, k) => st.quick ? st.quickSeconds : Math.round(st.minutes[k] * 60);
const gazeSec = st => st.quick ? st.quickSeconds : st.gazeSeconds;
const targetSec = st => st.quick ? st.quickTarget : Math.round(st.minutes.target * 60);
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const stampOf = d => `${d.getFullYear()}${MONTHS[d.getMonth()]}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;

/* ------------------------------------------------------------------ bell */
let actx = null;
function bell() {
  if (!ST.bell) return Promise.resolve();
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime;
    [[528, 0.16], [792, 0.06], [1056, 0.03]].forEach(([f, v]) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(v, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 3.2);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 3.3);
    });
  } catch { /* no audio */ }
  return sleep(800);
}

/* ------------------------------------------------------------------ markers */
async function mark(marker) {
  const ev = { marker, lsl: null, wall: new Date().toISOString(), sent: false };
  try {
    const r = await api('/api/marker', { marker, session_id: SESS?.id || '' });
    ev.lsl = r.lsl_time; ev.sent = r.sent_to_lsl;
  } catch (e) {
    ev.error = String(e.message || e);
    STATUS.ok = false; renderPills(); renderBanner();
  }
  if (SESS) { SESS.events.push(ev); saveSoon(); }
  renderLog();
  return ev;
}

/* ------------------------------------------------------------------ persistence */
let saveTimer = null;
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 800); }
async function save() {
  if (!SESS) return;
  lsSet('kasina.current', SESS);
  try { await api('/api/save', { session_id: SESS.id, name: 'session.json', content: JSON.stringify(SESS, null, 2) }); }
  catch { /* banner shows helper state */ }
}
async function savePeople() {
  try { await api('/api/save', { name: 'participants.json', content: JSON.stringify(PEOPLE, null, 2) }); }
  catch { alertBar('Could not save participants — is the runner running?'); }
}
async function saveSettings() {
  try { await api('/api/save', { name: 'settings.json', content: JSON.stringify(ST, null, 2) }); }
  catch { alertBar('Could not save settings — is the runner running?'); }
}
async function loadAll() {
  try { ST = mergeSettings(JSON.parse((await api('/api/load?name=settings.json')).content)); } catch { ST = clone(DEFAULTS); }
  try { PEOPLE = JSON.parse((await api('/api/load?name=participants.json')).content); } catch { PEOPLE = []; }
}

/* ------------------------------------------------------------------ status polling */
async function poll() {
  try { STATUS = await api('/api/status'); } catch { STATUS = { ok: false }; }
  renderPills(); renderBanner();
  if (ROUTE === 'setup') renderSetupChecks();
  if (ROUTE === 'session' && SESS && SESS.state === 'ready') renderPreflight();
  if (SESS && SESS.state === 'running') { renderEEG(); watchEEG(); }
}
function eegLive() {
  const l = STATUS.eeg_live;
  if (!STATUS.ok || !l || !l.name) return { state: 'none' };
  if (l.age != null && l.age < 2.5) return { state: 'live', name: l.name, rate: l.rate };
  return { state: 'stalled', name: l.name, age: l.age };
}
function eegStreams() { return (STATUS.streams || []).filter(s => /eeg/i.test(s.type) || /unicorn/i.test(s.name)); }

/* ------------------------------------------------------------------ header */
function renderPills() {
  const items = [
    ['Runner', STATUS.ok ? 'ok' : 'bad'],
    ['LSL', !STATUS.ok ? '' : STATUS.lsl ? 'ok' : 'bad'],
    (() => { const L = eegLive(); return L.state === 'live' ? [`EEG · ${Math.round(L.rate)} Hz`, 'ok'] : L.state === 'stalled' ? ['EEG · no data', 'warn'] : ['EEG', STATUS.ok ? 'bad' : '']; })(),
    eegFilePill(),
  ];
  $('#pills').innerHTML = items.map(([l, c]) => `<span class="pill ${c}">${esc(l)}</span>`).join('');
}
const eegFile = () => STATUS.eeg_file || {};
function eegFilePill() {
  const F = eegFile();
  if (!STATUS.ok) return ['EEG file', ''];
  if (!F.file) return ['EEG file · none', 'bad'];
  if (!F.writing) return ['EEG file · stopped', 'bad'];
  if (F.marker_ok === false) return ['EEG file · markers missing', 'bad'];
  return [`EEG file · ${fmtClock(F.recorded_s || 0)}`, 'ok'];
}
function eegRecPill() {
  const r = STATUS.eeg_rec;
  if (!STATUS.ok || !r || !r.recording) return ['Not recording', ''];
  if (r.last_sample_age != null && r.last_sample_age > 3) return ['EEG lost', 'bad'];
  return [`Recording · ${Math.round(r.rate || 0)} Hz`, r.samples ? 'ok' : 'warn'];
}
let barMsg = '';
function alertBar(msg) { barMsg = msg; renderBanner(); setTimeout(() => { if (barMsg === msg) { barMsg = ''; renderBanner(); } }, 6000); }
function renderBanner() {
  let html = '';
  if (!STATUS.ok) html = `<div class="banner bad">The runner isn't responding, so nothing is being saved. Check the runner's Terminal window is still open, then reload this page.</div>`;
  else if (barMsg) html = `<div class="banner warn">${esc(barMsg)}</div>`;
  else if (SESS && SESS.state === 'running' && ROUTE !== 'session') html = `<div class="banner warn">A session is running. <a href="#session">Back to the session</a></div>`;
  $('#banner').innerHTML = html;
}
function renderTabs() {
  $$('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.route === ROUTE));
  $('#tabs').classList.toggle('locked', !!(SESS && SESS.state === 'running'));
}

/* ------------------------------------------------------------------ router */
function go(route) { if (location.hash !== '#' + route) location.hash = route; else render(); }
window.addEventListener('hashchange', () => {
  const r = location.hash.slice(1) || 'setup';
  if (SESS && SESS.state === 'running' && r !== 'session') { location.hash = 'session'; return; }
  ROUTE = r; render();
});
function render() {
  renderTabs(); renderBanner();
  const v = $('#view');
  if (ROUTE === 'participants') v.innerHTML = viewParticipants();
  else if (ROUTE === 'session') v.innerHTML = viewSession();
  else if (ROUTE === 'settings') v.innerHTML = viewSettings();
  else { ROUTE = 'setup'; v.innerHTML = viewSetup(); renderSetupChecks(); }
  if (ROUTE === 'session') afterSessionRender();
  renderCapture();
}

/* ================================================================== SETUP CHECK */
function viewSetup() {
  return `
  <h1>Setup check</h1>
  <p class="lede">Do this before the first session of the day, in this order.</p>
  <div id="setup-summary"></div>
  <div class="card"><ul class="checks" id="setup-checks"></ul></div>`;
}
function checkRow(state, title, sub, action = '') {
  const icon = state === 'ok' ? '✓' : state === 'bad' ? '!' : state === 'warn' ? '!' : '';
  return `<li><span class="tick ${state}">${icon}</span><div><div class="check-title">${title}</div><div class="check-sub">${sub}</div></div><div>${action}</div></li>`;
}
function tickBtn(k) { return `<button class="btn sm ghost" data-act="tick" data-k="${k}">${SETUP[k] ? 'Undo' : 'Done'}</button>`; }
function headsetBtns() {
  if (!STATUS.ok || (STATUS.headset && !STATUS.headset.installed)) return '';
  const label = eegFile().writing ? 'Restart headset window' : 'Open headset window';
  return `<div class="row"><button class="btn sm" data-act="headset-open">${label}</button>${ROUTE === 'setup' ? '<button class="btn sm ghost" data-act="headset-test">Test signal (no headset)</button>' : ''}</div>`;
}
async function openHeadset(test) {
  alertBar(test ? 'Opening the headset window with a TEST signal…' : 'Opening the headset window… the signal appears in ~10 s.');
  try { await api('/api/headset/open', { test }); } catch (e) { alertBar(String(e.message || e)); }
}
function renderSetupChecks() {
  const el = $('#setup-checks'); if (!el) return;
  const live = eegLive();
  const runnerOk = STATUS.ok && STATUS.lsl;
  const rows = [
    [runnerOk, checkRow(runnerOk ? 'ok' : 'bad', '1. Runner running',
      !STATUS.ok ? 'Open Terminal, run start.command, and keep that window open.'
        : !STATUS.lsl ? 'The timing library is missing. Close the runner window and run start.command again.'
        : `Saving sessions to <span class="mono">${esc(STATUS.data_dir)}</span>`)],
    [live.state === 'live', checkRow(!STATUS.ok ? '' : live.state === 'live' ? 'ok' : live.state === 'stalled' ? 'warn' : 'bad', '2. Headset streaming',
      live.state === 'live' ? `<span class="mono">${esc(live.name)}</span> · data arriving at ${Math.round(live.rate)} Hz`
        : live.state === 'stalled' ? `Found <span class="mono">${esc(live.name)}</span>, but no data for ${live.age == null ? 'a while' : Math.round(live.age) + ' s'}. The Bluetooth link dropped. It usually reconnects by itself within ~15 s. Move the laptop closer and turn off other Bluetooth devices.`
        : 'Snap the amplifier onto the cap (light fading). The headset window opens with the runner; if it isn’t there, use “Open headset window” below.')],
    [!!eegFile().writing, checkRow(!STATUS.ok ? '' : eegFile().writing ? 'ok' : 'bad', '3. Headset window is recording to file',
      eegFile().writing ? `<span class="mono">${esc(eegFile().file)}</span> · ${fmtClock(eegFile().recorded_s || 0)} recorded · ${Math.round(eegFile().rate || 0)} rows/s`
        : STATUS.headset && !STATUS.headset.installed ? 'The headset software isn’t installed yet. Double-click headset.command once (first time only).'
        : eegFile().file ? `The headset window isn’t recording (last file: <span class="mono">${esc(eegFile().file)}</span>).`
        : 'No recording yet. The headset window opens by itself with the runner. Wait ~10 s for the signal.', headsetBtns())],
    [SETUP.signal, checkRow(SETUP.signal ? 'ok' : '', '4. Signal looks good',
      'In the headset window: no flat lines. With eyes closed, the back channels show a steady ripple (alpha).', tickBtn('signal'))],
    [SETUP.bell, checkRow(SETUP.bell ? 'ok' : '', '5. Bell plays',
      'The soft bell that ends each timed block. Check it\'s audible but gentle.',
      `<div class="row"><button class="btn sm" data-act="test-bell">Play</button>${tickBtn('bell')}</div>`)],
    [SETUP.click, ST.responseInput === 'mouse'
      ? checkRow(SETUP.click ? 'ok' : '', '6. Participant mouse works',
        `With the participant's mouse, click once inside the box. Any button works. ${SETUP.click ? '<span class="tag good">received</span>' : ''}<div id="mouse-pad" class="mouse-pad">Click here</div>`)
      : checkRow(SETUP.click ? 'ok' : '', '6. Response key works', `Press <kbd>F</kbd> or <kbd>J</kbd>. ${SETUP.click ? '<span class="tag good">received</span>' : ''}`)],
    [SETUP.candle, checkRow(SETUP.candle ? 'ok' : '', '7. Candle placed', 'At eye level, at the agreed distance. Lighter within reach.', tickBtn('candle'))],
    [SETUP.lights, checkRow(SETUP.lights ? 'ok' : '', '8. Room ready', 'Lights at the agreed level, curtains drawn, phones on silent.', tickBtn('lights'))],
  ];
  el.innerHTML = rows.map(r => r[1]).join('');
  const done = rows.filter(r => r[0]).length;
  const sum = $('#setup-summary');
  if (sum) sum.innerHTML = done === rows.length
    ? `<div class="note good" style="margin-bottom:16px"><b>All set.</b> Ready for the first participant.</div>`
    : `<div class="note" style="margin-bottom:16px">${done} of ${rows.length} ready.</div>`;
}

/* ================================================================== PARTICIPANTS */
function nextCode() {
  const max = PEOPLE.reduce((a, p) => Math.max(a, parseInt(String(p.code).replace(/\D/g, ''), 10) || 0), 0);
  return 'sub' + pad(max + 1);
}
const isDone = p => !!(p.session || (p.recordings || []).length);
function viewParticipants() {
  const rows = PEOPLE.map((p, i) => {
    const ready = (p.practice || 0) >= 3;
    return `<tr>
      <td><b class="mono">${esc(p.code)}</b></td>
      <td><div class="row"><button class="btn sm" data-act="practice" data-i="${i}" data-d="-1" aria-label="One fewer practice">−</button><b style="min-width:20px;text-align:center">${p.practice || 0}</b><button class="btn sm" data-act="practice" data-i="${i}" data-d="1" aria-label="One more practice">+</button> <span class="tag ${ready ? 'good' : ''}">${ready ? 'ready' : 'of 3'}</span></div></td>
      <td><input type="text" value="${esc(p.notes || '')}" data-act="pnote" data-i="${i}" placeholder="Practice history, years, style…"></td>
      <td class="num">${isDone(p) ? `<span class="tag good">recorded${p.session ? ' · ' + esc(p.session.nimitta) : ''}</span>` : `<button class="btn sm ${ready ? 'accent' : ''}" data-act="record" data-i="${i}">Record</button>`}</td>
    </tr>`;
  }).join('');
  return `
  <div class="row"><div><h1>Participants</h1><p class="lede">Codes only — keep the name-to-code list somewhere else. Each person does 3 practice sessions, then one recording session.</p></div><div class="spacer"></div>
  <button class="btn primary" data-act="add-person">Add participant ${esc(nextCode())}</button></div>
  <div class="card">${PEOPLE.length ? `<table>
    <thead><tr><th>Code</th><th>Practice</th><th>Notes</th><th class="num">Session</th></tr></thead><tbody>${rows}</tbody></table>`
    : `<div class="empty">No participants yet. Add the first one once they've signed the consent form.</div>`}
  </div>`;
}

/* ================================================================== SESSION */
function newSession(code) {
  const d = new Date();
  const test = ST.testMode || ST.quick;
  const stamp = stampOf(d);
  SESS = {
    id: `${code}_${stamp}${test ? '_TEST' : ''}`,
    code, stamp, test, created: d.toISOString(), app_version: '0.8', protocol: 7,
    settings: clone(ST),
    checkin: { hours_slept: '', sleepiness: null, caffeine_today: null, caffeine_last: '', substances_24h: null, notes: '' },
    stageIdx: 0, stages: {}, segments: [], kasina: { rounds: [], nextN: 1 }, clicks: [], events: [], flags: [],
    sleepiness: [], journal: '', notes: '', state: 'checkin',
  };
  SESS.rest_order = nextRestOrder();
  SESS.stageList = stagesFor(SESS.rest_order);
}
function viewSession() {
  if (!SESS) return viewPick();
  if (SESS.state === 'checkin') return viewCheckin();
  if (SESS.state === 'ready') return viewReady();
  if (SESS.state === 'running') return viewRunner();
  if (SESS.state === 'review') return viewReview();
  if (SESS.state === 'done') return viewDone();
  return viewPick();
}
function planSummary(st) {
  const rests = [['Eyes-closed rest · narrate Edge', secFor(st, 'rest_closed')], ['Eyes-open rest · narrate Edge', secFor(st, 'rest_open')]];
  if (SESS?.rest_order === 'open_first') rests.reverse();
  return [
    ...rests,
    ['Body scan', secFor(st, 'bodyscan')],
    ['Light the candle', null],
    [`Kasina rounds · ${fmtClock(gazeSec(st))} gaze each, until ${fmtClock(targetSec(st))} of nimitta`, null],
    ['Journal', null],
  ];
}
function viewPick() {
  const unfinished = lsGet('kasina.current');
  const resume = unfinished && unfinished.state === 'running' && unfinished.protocol === 2 ? `
    <div class="card" style="border-color:var(--warn)"><h2>Unfinished session found</h2>
    <p class="muted">${esc(unfinished.id)} stopped during “${esc(STAGE_LABEL[(unfinished.stageList || STAGES)[unfinished.stageIdx]] || '')}”. Continuing restarts that part (finished kasina rounds are kept).</p>
    <div class="row"><button class="btn accent" data-act="resume">Continue it</button><button class="btn" data-act="resume-review">Close it and review</button><button class="btn ghost danger" data-act="discard">Discard</button></div></div>` : '';
  const opts = PEOPLE.filter(p => !isDone(p))
    .map(p => `<option value="${esc(p.code)}">${esc(p.code)} · practice ${p.practice || 0}/3</option>`).join('');
  return `
  <h1>Recording session</h1>
  <p class="lede">One session per participant. ${ST.quick ? '<b>Quick mode is on</b>: timed parts last ' + ST.quickSeconds + ' s, the nimitta target is ' + ST.quickTarget + ' s, and the session is marked TEST.' : ''}</p>
  ${resume}
  <div class="card" style="${resume ? 'margin-top:20px' : ''}">
    ${PEOPLE.length ? `
    <label class="field"><span>Participant</span><select id="pick">${opts || '<option value="">Everyone has been recorded</option>'}</select></label>
    <button class="btn primary" data-act="begin" ${opts ? '' : 'disabled'}>Start check-in</button>`
    : `<div class="empty">Add a participant first. <a href="#participants">Go to participants</a></div>`}
  </div>`;
}
function seg(name, val, opts) {
  return `<div class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${String(val) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}
function scale(name, val, min = 0, max = 10) {
  return `<div class="scale" data-scale="${name}" style="grid-template-columns:repeat(${max - min + 1},1fr)">${Array.from({ length: max - min + 1 }, (_, j) => { const i = min + j; return `<button type="button" data-v="${i}" class="${val === i ? 'on' : ''}">${i}</button>`; }).join('')}</div>`;
}
function viewCheckin() {
  const c = SESS.checkin; const p = PEOPLE.find(x => x.code === SESS.code) || {};
  const blocked = c.substances_24h === true;
  const lowPractice = (p.practice || 0) < 3;
  return `
  <div class="row"><div><h1>Check-in · ${esc(SESS.code)}</h1><p class="lede"><span class="mono">${esc(SESS.id)}</span></p></div><div class="spacer"></div><button class="btn ghost" data-act="cancel-session">Cancel</button></div>
  ${lowPractice ? `<div class="note" style="margin-bottom:20px">${esc(SESS.code)} has done ${p.practice || 0} of 3 practice sessions.</div>` : ''}
  <div class="grid">
    <div class="card">
      <label class="field"><span>Hours slept last night</span><input type="number" min="0" max="16" step="0.5" id="ci-sleep" value="${esc(c.hours_slept)}"></label>
      <div class="field"><span style="display:block;font-size:13px;font-weight:500;margin-bottom:6px">How sleepy are you right now? <span class="muted" style="font-weight:400">Read the scale aloud and tap their answer.</span></span>${kssList('sleepiness', c.sleepiness)}</div>
    </div>
    <div class="card">
      <div class="field"><span style="display:block;font-size:13px;font-weight:500;margin-bottom:6px">Caffeine today?</span>${seg('caffeine_today', c.caffeine_today, [[true, 'Yes'], [false, 'No']])}</div>
      ${c.caffeine_today ? `<label class="field"><span>Time of last caffeine</span><input type="time" id="ci-caf" value="${esc(c.caffeine_last)}"></label>` : ''}
      <div class="field" style="margin-top:16px"><span style="display:block;font-size:13px;font-weight:500;margin-bottom:6px">Alcohol, cannabis or other substances in the last 24 hours?</span>${seg('substances_24h', c.substances_24h, [[true, 'Yes'], [false, 'No']])}</div>
      ${blocked ? `<div class="note bad">Don't record today. Reschedule this session.</div>` : ''}
      <label class="field" style="margin-top:16px"><span>Anything else today (optional)</span><input type="text" id="ci-notes" value="${esc(c.notes)}" placeholder="Headache, very hot, just ate…"></label>
    </div>
  </div>
  <div class="row" style="margin-top:24px"><div class="spacer"></div><button class="btn primary big" data-act="checkin-done" ${checkinComplete() && !blocked ? '' : 'disabled'}>Next: fit the headset</button></div>`;
}
function checkinComplete() {
  const c = SESS.checkin;
  return c.hours_slept !== '' && c.sleepiness !== null && c.caffeine_today !== null && c.substances_24h !== null && (!c.caffeine_today || c.caffeine_last);
}
function preflight() {
  const test = SESS.test;
  const L = eegLive();
  return [
    { ok: STATUS.ok, need: true, t: 'Runner running', s: 'Keep the runner Terminal window open.' },
    { ok: !!STATUS.lsl, need: !test, t: 'Timing stream live', s: 'Markers share the EEG clock.' },
    { ok: !!eegFile().writing, need: !test, t: 'Headset window recording to file', s: eegFile().writing ? `${eegFile().file} · ${fmtClock(eegFile().recorded_s || 0)} recorded so far. Keep the headset window open (minimise it if you like).` : 'Open the headset window from the Setup check and wait for the signal.' },
    { ok: L.state === 'live', need: !test, t: 'Headset streaming', s: L.state === 'live' ? `${L.name}, data arriving. Recording starts automatically with the session.` : L.state === 'stalled' ? 'Headset found but no data right now (Bluetooth dropout). Wait for it to reconnect.' : 'Run headset.command and check the signal in its window.' },
  ];
}
function viewReady() {
  return `
  <div class="row"><div><h1>Ready · ${esc(SESS.code)}</h1><p class="lede">Fit the headset and check the signal in the headset window. Give the participant the mouse. Start unlocks once the headset is streaming.</p></div><div class="spacer"></div><button class="btn ghost" data-act="back-checkin">Back</button></div>
  <div class="grid">
    <div class="card"><h3>Before you start</h3><ul class="checks" id="preflight"></ul></div>
    <div class="card"><h3>This session</h3>
      <div class="note" style="margin-bottom:12px"><b>${esc(ORDER_LABEL[SESS.rest_order] || ORDER_LABEL.closed_first)}</b> (counterbalancing${SESS.order_swapped ? ', changed by hand' : ''}). ${(() => { const t = restTally(); return `So far: ${t.closed_first} closed-first, ${t.open_first} open-first.`; })()}
        <button class="btn sm ghost" data-act="swap-order" style="margin-left:6px">Swap</button></div>
      <table><tbody>${planSummary(SESS.settings).map(([l, s]) => `<tr><td>${esc(l)}</td><td class="num muted">${s ? fmtClock(s) : '—'}</td></tr>`).join('')}</tbody></table>
      <p class="small muted" style="margin-top:12px">Saved to <span class="mono">data/${esc(SESS.id)}/</span>, with one EEG file per task, e.g. <span class="mono">eeg_data_${esc(SESS.stamp)}_${esc(SESS.code)}_kasina_nimitta_1.csv</span></p>
    </div>
  </div>
  <div class="row" style="margin-top:24px">${SESS.test ? '<span class="tag warn">TEST session — headset not required</span>' : ''}<div class="spacer"></div><button class="btn accent big" data-act="start" id="start-btn">Start session</button></div>`;
}
function renderPreflight() {
  const el = $('#preflight'); if (!el) return;
  const items = preflight();
  el.innerHTML = items.map(i => checkRow(i.ok ? 'ok' : i.need ? 'bad' : 'warn', i.t, esc(i.s))).join('');
  $('#start-btn').disabled = items.some(i => i.need && !i.ok);
}

/* ---------- runner view */
function viewRunner() {
  return `
  <div class="runner">
    <section class="stage" id="stage"></section>
    <aside class="side">
      <div class="card" id="kasina-card"></div>
      <div class="card"><h3>EEG</h3><div id="eeg-box" class="small"></div></div>
      <div class="card controls">
        <button class="btn" data-act="pause" id="pause-btn">Pause</button>
        <button class="btn" data-act="flag">Flag a problem</button>
        <div id="flag-box"></div>
        <button class="btn" data-act="dim">${document.body.classList.contains('dim') ? 'Brighten screen' : 'Dim screen'}</button>
        ${SESS.test ? '<button class="btn" data-act="skip">Skip timer (test only)</button>' : ''}
        <button class="btn danger" data-act="end-early">End session early</button>
      </div>
      <div class="card"><h3>Markers</h3><ul class="log" id="log"></ul></div>
    </aside>
  </div>`;
}
const nimTotal = () => {
  const done = (SESS?.kasina?.rounds || []).reduce((a, r) => a + (r.nimitta_s || 0), 0);
  const live = R.clickPhase === 'nimitta' && R.closedPerf ? (performance.now() - R.closedPerf) / 1000 : 0;
  return done + live;
};
function renderKasinaCard() {
  const el = $('#kasina-card'); if (!el || !SESS) return;
  const inK = stagesOf()[SESS.stageIdx] === 'kasina' || SESS.kasina.rounds.length;
  if (!inK) { el.innerHTML = `<h3>Kasina</h3><p class="small muted">Starts after the body scan.</p>`; return; }
  const tgt = targetSec(SESS.settings), tot = nimTotal(), reached = tot >= tgt;
  const doneRounds = SESS.kasina.rounds.filter(r => r.nimitta_s != null).length;
  el.innerHTML = `<h3>Nimitta collected</h3>
    <div class="ktotal ${reached ? 'reached' : ''}"><span id="k-total">${fmtClock(tot)}</span><span class="ktarget"> / ${fmtClock(tgt)}</span></div>
    <div class="kbar"><i id="k-bar" style="width:${Math.min(100, tot / tgt * 100)}%"></i></div>
    <div class="small muted" style="margin:8px 0 12px">${doneRounds} round${doneRounds === 1 ? '' : 's'} complete${reached ? ' · <b>target reached</b>' : ''}</div>
    ${stagesOf()[SESS.stageIdx] === 'kasina' ? `<button class="btn ${R.endAfterRound ? 'primary' : reached ? 'accent' : ''}" style="width:100%" data-act="end-after-round">${R.endAfterRound ? 'Ending after this round ✓ (undo)' : 'End kasina after this round'} <kbd>E</kbd></button>` : ''}`;
}
function renderStage() {
  const el = $('#stage'); if (!el || !SESS) return;
  const v = R.view || {};
  const stage = stagesOf()[SESS.stageIdx];
  let body = '';
  if (v.say) body += `<div class="say"><div class="say-label">${esc(v.sayLabel || 'Say')}</div><div class="say-text">${esc(v.say)}</div></div>`;
  if (v.timer) body += `<div class="clock ${R.paused ? 'paused' : ''}" id="clock">${fmtClock(v.timer)}</div><div class="clock-sub" id="clock-sub"></div>`;
  if (v.live) body += `<div class="clock" id="clock-up">0:00</div><div class="clock-sub">${esc(v.liveSub || '')}</div>`;
  if (v.steps) body += `<div class="next-step" id="next-step"></div>`;
  if (v.wait) body += `<div class="waiting"><span class="dot"></span>${esc(v.wait)}</div>`;
  if (v.rating) body += `<div class="wait-panel"><div class="q">Tap the number they say</div>${scale('answer', null, 1, 10)}<div class="scale-ends"><span>${esc([...RATINGS, BODYSCAN_Q].find(x => x.key === v.rating)?.lo || '')}</span><span style="text-align:right">${esc([...RATINGS, BODYSCAN_Q].find(x => x.key === v.rating)?.hi || '')}</span></div><div class="row" style="margin-top:14px"><button class="btn ghost sm" data-act="answer-skip">No answer</button></div></div>`;
  if (v.kss) body += `<div class="wait-panel"><div class="q">Read the scale aloud, then tap the number they say</div>${kssList('answer', null)}<div class="row" style="margin-top:14px"><button class="btn ghost sm" data-act="answer-skip">No answer</button></div></div>`;
  if (v.journal) body += `<div class="wait-panel"><div class="q">Participant writes here (or paste a transcript)</div><textarea id="journal" rows="10" placeholder="What did you see? How did it change? What helped you hold it, and what made it fade?">${esc(SESS.journal || '')}</textarea></div>`;
  if (v.button) body += `<div class="row" style="margin-top:22px"><button class="btn accent big" data-act="${v.buttonAct || 'go'}">${esc(v.button)}</button>${v.buttonAct === 'go' || !v.buttonAct ? '<span class="small muted">or press <kbd>Space</kbd></span>' : ''}</div>`;
  el.innerHTML = `
    <div class="stage-top"><span class="phase">${esc(v.phase || '')}</span><span class="stage-id">${esc(SESS.id)}</span></div>
    <div class="block-name">${esc(v.title || STAGE_LABEL[stage] || '')}${v.eyes ? `<span class="eyes">eyes ${v.eyes}</span>` : ''}</div>
    ${v.hint ? `<div class="block-hint">${esc(v.hint)}</div>` : ''}
    ${body}
    <div class="stages">${stagesOf().map((s, i) => `<span class="stage-pill ${i < SESS.stageIdx ? 'done' : i === SESS.stageIdx ? 'now' : ''}">${esc(STAGE_LABEL[s])}</span>`).join('')}</div>`;
  renderClock(); renderKasinaCard();
}
function elapsed() {
  const t = R.timed; if (!t) return 0;
  const pausedNow = R.paused ? performance.now() - R.pauseStart : 0;
  return (performance.now() - t.startPerf - t.pausedMs - pausedNow) / 1000;
}
function renderClock() {
  const t = R.timed, c = $('#clock');
  if (c && t) {
    const el = elapsed();
    c.textContent = fmtClock(t.dur - el);
    c.classList.toggle('paused', R.paused);
    const sub = $('#clock-sub'); if (sub) sub.textContent = R.paused ? 'Paused' : `${fmtClock(el)} elapsed of ${fmtClock(t.dur)}`;
    const ns = $('#next-step');
    if (ns && R.steps) {
      const { list, times } = R.steps;
      let idx = 0; while (idx < list.length && el >= times[idx]) idx++;
      if (idx > R.steps.said) { R.steps.said = idx; mark(`bodyscan_prompt_${idx}`); }
      ns.innerHTML = idx >= 1 ? `<div class="say small-say"><div class="say-label">Say now</div><div class="say-text">${esc(list[idx - 1].text)}</div></div>` : '';
      if (idx < list.length) ns.innerHTML += `<div class="small muted" style="margin-top:8px">Next in ${fmtClock(times[idx] - el)}: “${esc(list[idx].text)}”</div>`;
    }
  }
  const up = $('#clock-up');
  if (up && R.closedPerf && R.clickPhase === 'nimitta') up.textContent = fmtClock((performance.now() - R.closedPerf) / 1000);
  const kt = $('#k-total');
  if (kt && SESS) { const tot = nimTotal(), tgt = targetSec(SESS.settings); kt.textContent = fmtClock(tot); const b = $('#k-bar'); if (b) b.style.width = Math.min(100, tot / tgt * 100) + '%'; if (tot >= tgt && !$('.ktotal.reached')) renderKasinaCard(); }
}
function eegFileBox() {
  const F = eegFile();
  const st = !F.file ? ['bad', 'no file'] : !F.writing ? ['bad', 'NOT recording'] : F.marker_ok === false ? ['bad', 'markers not landing'] : ['good', 'recording'];
  return `<div class="row"><span class="tag ${st[0]}">${st[1]}</span><span class="mono">${Math.round(F.rate || 0)} Hz</span></div>
    <div class="muted" style="margin-top:6px">Headset file: ${F.file ? `<span class="mono">${esc(F.file)}</span><br>${fmtClock(F.recorded_s || 0)} recorded · ${F.size_mb} MB` : '—'}
    ${!F.writing && STATUS.headset?.installed ? `<div style="margin-top:8px"><button class="btn sm" data-act="headset-open">Restart headset window</button></div>` : ''}
    ${F.last_sent ? `<br>Last marker: <span class="mono">${esc(F.last_sent)}</span> ${F.marker_ok === true ? '<span class="tag good">in file ✓</span>' : F.marker_ok === false ? '<span class="tag bad">not in file</span>' : '…'}` : ''}</div>`;
}
function renderEEG() {
  const el = $('#eeg-box'); if (!el) return;
  el.innerHTML = eegFileBox() + `<div id="eeg-backup" style="margin-top:10px;padding-top:8px;border-top:1px dashed var(--line)"></div>`;
  renderEEGBackup();
}
function renderEEGBackup() {
  const el = $('#eeg-backup'); if (!el) return;
  const r = STATUS.eeg_rec;
  if (!r || !r.recording) { el.innerHTML = `<span class="muted">Backup copy: not recording</span>${r?.error ? `<div class="muted">${esc(r.error)}</div>` : ''}`; return; }
  const lost = r.last_sample_age != null && r.last_sample_age > 3;
  el.innerHTML = `<span class="muted">Backup copy (runner): ${lost ? '<b>signal lost</b>' : `${(r.samples || 0).toLocaleString()} samples`}</span>`;
}
let eegLost = false;
function watchEEG() {
  if (!SESS || SESS.state !== 'running') return;
  const r = STATUS.eeg_rec;
  const lost = !!(r && r.recording && r.last_sample_age != null && r.last_sample_age > 3);
  if (lost && !eegLost) { eegLost = true; mark('eeg_signal_lost'); alertBar('EEG signal lost. Check the headset window and Bluetooth. The session keeps running.'); }
  if (!lost && eegLost && r?.recording) { eegLost = false; mark('eeg_signal_back'); }
  if (SESS.test) return;
  const F = eegFile();
  const stalled = !F.writing;
  if (stalled && !fileLost) { fileLost = true; mark('eeg_file_stalled'); alertBar('The headset window stopped recording. Check it: if it closed or froze, run headset.command again. The session keeps running.'); }
  if (!stalled && fileLost) { fileLost = false; mark('eeg_file_back'); }
  if (F.marker_ok === false && !codesLost) { codesLost = true; mark('eeg_codes_not_landing'); alertBar('Markers aren’t reaching the headset window. Is it the updated headset.command? The EEG is still recording.'); }
  if (F.marker_ok === true) codesLost = false;
}
let fileLost = false, codesLost = false;
async function startEEG() {
  if (!STATUS.lsl || !eegStreams().length) return !!SESS.test;
  try {
    await api('/api/eeg/start', { session_id: SESS.id });
    for (let i = 0; i < 20; i++) {
      await sleep(500);
      try { STATUS = await api('/api/status'); } catch { /* retry */ }
      const r = STATUS.eeg_rec;
      if (r?.samples > 0) { renderPills(); return true; }
      if (r && !r.recording && r.error) break;
    }
  } catch { /* falls through */ }
  return !!SESS.test;
}
function stopEEG() {
  return api('/api/eeg/stop', {}).then(r => { if (SESS) SESS.eeg = r.eeg_rec; }).catch(() => {});
}
function renderLog() {
  const el = $('#log'); if (!el || !SESS) return;
  el.innerHTML = SESS.events.slice(-14).reverse().map(e =>
    `<li class="${e.lsl == null ? 'unsent' : ''}"><span class="t">${e.lsl != null ? e.lsl.toFixed(2) : 'NOT SENT'}</span><span>${esc(e.marker)}</span></li>`).join('');
}
function renderFlagBox() {
  const el = $('#flag-box'); if (!el) return;
  el.innerHTML = R.flagOpen ? `<div class="row"><input type="text" id="flag-text" placeholder="Headset slipped, someone walked in…"><button class="btn sm primary" data-act="flag-save">Save flag</button></div>` : '';
  if (R.flagOpen) $('#flag-text').focus();
}
function afterSessionRender() {
  if (!SESS) return;
  if (SESS.state === 'ready') renderPreflight();
  if (SESS.state === 'running') { renderStage(); renderLog(); renderFlagBox(); renderEEG(); $('#pause-btn').textContent = R.paused ? 'Resume' : 'Pause'; }
}
function setView(v) { R.view = v; if (ROUTE === 'session') renderStage(); }

/* ---------- running the session */
function waitTimed(dur) {
  if (R.paused) R.pauseStart = performance.now();
  return new Promise(res => { R.timed = { dur, startPerf: performance.now(), pausedMs: 0, res, tok: R.token }; });
}
function waitFor(kind) {
  return new Promise(res => { R.waiter = { kind, res, tok: R.token }; });
}
function answer(kind, v) {
  const w = R.waiter; if (!w || (kind && w.kind !== kind)) return false;
  R.waiter = null; w.res(v); return true;
}
setInterval(() => {
  const t = R.timed;
  if (t) {
    if (t.tok !== R.token) { R.timed = null; return; }
    if (!R.paused && elapsed() >= t.dur) { R.timed = null; t.res('done'); }
  }
  if (ROUTE === 'session' && SESS?.state === 'running') renderClock();
}, 200);

const FILE_TASK = { rest_closed: 'rest_closed', rest_open: 'rest_open', bodyscan: 'bodyscan' };
function addSegment(task, n, start, end, extra = {}) {
  SESS.segments.push({ task, n, name: `${task}_${n}`, start, end, seconds: (start != null && end != null) ? +(end - start).toFixed(3) : null, ...extra });
}

async function runTimedStage(key, tok) {
  const dur = secFor(SESS.settings, key);
  const title = STAGE_LABEL[key];
  const eyes = key === 'rest_open' ? 'open' : 'closed';
  const hints = {
    rest_closed: 'Rumination baseline: they silently narrate their Edge experience, eyes closed.',
    rest_open: 'Rumination baseline: they keep narrating, eyes open on the unlit candle.',
    bodyscan: 'Control task. Read each line when it appears (until the recording is added).',
  };
  await mark(`${key}_cue`);
  const openFirst = SESS.rest_order === 'open_first';
  const cueKey = key === 'rest_open' && openFirst ? 'rest_open_first' : key === 'rest_closed' && openFirst ? 'rest_closed_second' : key;
  if (openFirst) { hints.rest_open = 'Rumination baseline: they silently narrate their Edge experience, eyes open on the unlit candle.'; hints.rest_closed = 'Rumination baseline: they keep narrating, eyes closed.'; }
  setView({ phase: 'Read aloud, then start the timer', title, eyes, hint: hints[key], say: SESS.settings.cues[cueKey] || DEFAULTS.cues[cueKey], button: 'Done speaking — start timer' });
  await waitFor('go'); if (tok !== R.token) return;
  const s = await mark(`${key}_start`);
  R.steps = null;
  if (key === 'bodyscan') {
    const list = parseSteps(SESS.settings.bodyscanSteps), planned = SESS.settings.minutes.bodyscan * 60, k = dur / planned;
    const gap = dur / (list.length + 1);
    R.steps = { list, times: list.map((st, i) => st.at != null ? st.at * k : (i + 1) * gap), said: 0 };
  }
  setView({ phase: 'Recording', title, eyes, hint: hints[key], timer: dur, steps: !!R.steps });
  const how = await waitTimed(dur);
  R.steps = null;
  if (tok !== R.token) return;
  const e = await mark(`${key}_end`);
  addSegment(FILE_TASK[key], 1, s.lsl, e.lsl, { planned: dur, skipped: how === 'skipped' });
  SESS.stages[key] = { start: s.lsl, end: e.lsl, planned: dur, actual: e.lsl != null && s.lsl != null ? e.lsl - s.lsl : null, status: how === 'skipped' ? 'skipped' : 'done' };
  save();
  await bell();
  if (key === 'bodyscan') await askBodyscanAttention(tok);
  await askSleepy(key, tok);
}

async function askBodyscanAttention(tok) {
  if (tok !== R.token) return;
  setView({ phase: 'Ask, then tap their answer', title: BODYSCAN_Q.title, hint: 'After the body scan', say: SESS.settings.cues.bodyscan_attention || DEFAULTS.cues.bodyscan_attention, sayLabel: 'Ask', rating: BODYSCAN_Q.key });
  const v = await waitFor('rating'); if (tok !== R.token) return;
  const ev = await mark(`rating_bodyscan_attention=${v == null ? 'none' : v}`);
  SESS.task_ratings = (SESS.task_ratings || []).filter(x => x.question !== BODYSCAN_Q.key);
  SESS.task_ratings.push({ task: 'bodyscan', question: BODYSCAN_Q.key, rating: v, lsl: ev.lsl, wall: ev.wall });
  save();
}

async function askSleepy(point, tok) {
  if (tok !== R.token) return;
  setView({ phase: 'Ask, then tap their answer', title: 'How sleepy?', hint: KSS_POINT[point], say: SESS.settings.cues.sleepy, sayLabel: 'Ask', kss: true });
  const v = await waitFor('rating'); if (tok !== R.token) return;
  const ev = await mark(`kss_after_${point}=${v == null ? 'none' : v}`);
  SESS.sleepiness = (SESS.sleepiness || []).filter(x => x.point !== point);
  SESS.sleepiness.push({ point, kss: v, lsl: ev.lsl, wall: ev.wall });
  save();
}

async function runCandle(tok) {
  await mark('candle_cue');
  setView({ phase: 'Read aloud', title: 'Light the candle', eyes: 'closed', say: SESS.settings.cues.candle, hint: 'Light the candle while their eyes stay closed.', button: 'Candle is lit — continue' });
  await waitFor('go'); if (tok !== R.token) return;
  await mark('candle_lit');
  SESS.stages.candle = { status: 'done' };
}

async function runKasina(tok) {
  const K = SESS.kasina;
  K.rounds = K.rounds.filter(r => r.done);           // after a crash, an unfinished round is dropped
  while (tok === R.token) {
    const n = K.nextN++;
    const round = { n };
    K.rounds.push(round); save();
    // 1 · gaze cue
    await mark(`kasina_gaze_cue_${n}`);
    setView({ phase: `Round ${n} · read aloud, then start the gaze`, title: `Candle gaze ${n}`, eyes: 'open', say: n === 1 ? SESS.settings.cues.gaze : SESS.settings.cues.gaze_next, button: 'Done speaking — start gaze' });
    await waitFor('go'); if (tok !== R.token) return;
    // 2 · gaze timer (a click now = eyes closed early)
    const g = await mark(`kasina_gaze_start_${n}`);
    round.gaze_start = g.lsl;
    R.round = round; R.clickPhase = 'gaze'; renderCapture();
    setView({ phase: `Round ${n} · gazing`, title: `Candle gaze ${n}`, eyes: 'open', timer: gazeSec(SESS.settings), hint: 'Exactly 90 s for everyone. At the bell, give the one-line close cue.' });
    let closeEv = await waitTimed(gazeSec(SESS.settings));
    if (tok !== R.token) return;
    if (closeEv && closeEv.marker) {
      round.early = true;
      alertBar(`Eyes closed early in round ${n} (gaze ${fmtSec(closeEv.lsl - g.lsl)}). Logged.`);
    } else {
      await mark(`kasina_gaze_end_${n}`);
      R.clickPhase = 'await_close';
      bell();
      setView({ phase: `Round ${n} · say`, title: 'Close your eyes', eyes: 'closing', say: SESS.settings.cues.close, wait: 'Waiting for their click as they close their eyes…' });
      closeEv = await waitFor('close'); if (tok !== R.token) return;
    }
    round.eyes_closed = closeEv.lsl; round.via_closed = closeEv.via;
    round.gaze_s = (closeEv.lsl != null && g.lsl != null) ? +(closeEv.lsl - g.lsl).toFixed(3) : null;
    addSegment('kasina_candle', n, g.lsl, closeEv.lsl, { early: !!round.early });
    // 3 · nimitta, until the second click
    R.closedPerf = closeEv.perf; R.clickPhase = 'nimitta';
    setView({ phase: `Round ${n} · nimitta`, title: `Nimitta ${n}`, eyes: 'closed', live: true, liveSub: 'this round', wait: 'Waiting for their click when the image fades and they open their eyes…' });
    const openEv = await waitFor('open'); if (tok !== R.token) return;
    round.eyes_open = openEv.lsl; round.via_open = openEv.via;
    round.nimitta_s = (openEv.lsl != null && closeEv.lsl != null) ? +(openEv.lsl - closeEv.lsl).toFixed(3) : (openEv.perf - closeEv.perf) / 1000;
    addSegment('kasina_nimitta', n, closeEv.lsl, openEv.lsl);
    R.clickPhase = null; R.closedPerf = null; renderCapture(); save();
    // 4 · ratings
    for (const [qi, q] of RATINGS.entries()) {
      const kind = q.key;
      setView({ phase: `Round ${n} · question ${qi + 1} of ${RATINGS.length}`, title: q.title, say: SESS.settings.cues[kind], sayLabel: 'Ask', rating: kind });
      const v = await waitFor('rating'); if (tok !== R.token) return;
      round[kind] = v;
      await mark(`rating_${n}_${kind}=${v == null ? 'none' : v}`);
    }
    round.done = true; save();
    if (R.endAfterRound) break;
  }
  if (tok !== R.token) return;
  R.endAfterRound = false;
  await mark(`kasina_end_total_s=${nimTotal().toFixed(1)}`);
  await askSleepy('kasina', tok); if (tok !== R.token) return;
  SESS.stages.kasina = { status: 'done', rounds: SESS.kasina.rounds.filter(r => r.done).length, nimitta_s: +nimTotal().toFixed(3) };
}

async function runJournal(tok) {
  await mark('journal_start');
  setView({ phase: 'Read aloud, then hand them the laptop', title: 'Journal', say: SESS.settings.cues.journal, journal: true, button: 'Journal done', buttonAct: 'journal-done' });
  await waitFor('journal'); if (tok !== R.token) return;
  SESS.journal = $('#journal')?.value ?? SESS.journal;
  await mark('journal_end');
  SESS.stages.journal = { status: 'done', chars: SESS.journal.length };
}

async function runSession(resuming = false) {
  if (!SESS.test || eegStreams().length) {
    const b = $('#start-btn'); if (b) { b.disabled = true; b.textContent = 'Starting EEG recording…'; }
    const ok = await startEEG();
    if (!ok) {
      alertBar(`EEG recording didn't start. ${STATUS.eeg_rec?.error || 'Check the headset window shows a signal, then try again.'}`);
      if (b) { b.disabled = false; b.textContent = 'Start session'; }
      if (resuming) { SESS.state = 'ready'; render(); }
      return;
    }
  }
  const tok = ++R.token;
  SESS.state = 'running'; eegLost = false; fileLost = false; codesLost = false;
  R.paused = false; R.waiter = null; R.timed = null; R.flagOpen = false; R.endAfterRound = false; R.clickPhase = null;
  R.view = {}; render();
  try { R.wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
  if (!resuming) { SESS.started = new Date().toISOString(); await mark('session_start'); await mark(`rest_order=${SESS.rest_order || 'closed_first'}${SESS.order_swapped ? '_by_hand' : ''}`); }
  else await mark(`session_resume_at_${stagesOf()[SESS.stageIdx]}`);
  save();
  for (let i = SESS.stageIdx; i < stagesOf().length; i++) {
    if (tok !== R.token) return;
    SESS.stageIdx = i; save();
    const st = stagesOf()[i];
    if (FILE_TASK[st]) await runTimedStage(st, tok);
    else if (st === 'candle') await runCandle(tok);
    else if (st === 'kasina') await runKasina(tok);
    else if (st === 'journal') await runJournal(tok);
    if (tok !== R.token) return;
  }
  await mark('session_end');
  finishRun('complete');
}
function finishRun(how) {
  R.eegStopP = stopEEG().then(() => splitEEG()).then(() => { save(); const el = $('#eeg-line'); if (el) el.innerHTML = eegLine(); renderVerdict(); });
  SESS.ended = new Date().toISOString();
  SESS.end_reason = how;
  SESS.state = 'review';
  R.token++; R.timed = null; R.waiter = null; R.steps = null; R.clickPhase = null; R.paused = false; R.closedPerf = null;
  try { R.wake?.release(); } catch { /* none */ }
  document.body.classList.remove('dim');
  save(); render();
}
async function endEarly() {
  if (!confirmInline('end')) return;
  if (stagesOf()[SESS.stageIdx] === 'journal') SESS.journal = $('#journal')?.value ?? SESS.journal;
  R.token++;
  await mark(`session_end_early_during_${stagesOf()[SESS.stageIdx]}`);
  finishRun('ended early');
}
let confirmArmed = null;
function confirmInline(what) {
  if (confirmArmed === what) { confirmArmed = null; return true; }
  confirmArmed = what;
  alertBar('Press “End session early” again to confirm.');
  setTimeout(() => { if (confirmArmed === what) confirmArmed = null; }, 4000);
  return false;
}
async function togglePause() {
  if (!R.paused) { R.paused = true; R.pauseStart = performance.now(); await mark('pause'); }
  else { if (R.timed) R.timed.pausedMs += performance.now() - R.pauseStart; R.paused = false; await mark('resume'); }
  const btn = $('#pause-btn'); if (btn) btn.textContent = R.paused ? 'Resume' : 'Pause';
  renderClock();
}

/* ---------- participant clicks: one button, toggles eyes closed → eyes open
 * Any mouse button, F or J. The researcher can press M to click on their behalf. */
async function toggleClick(via) {
  if (!SESS || SESS.state !== 'running') return;
  const now = performance.now();
  if (now - R.lastClick < 1000) return;              // ignore accidental double-clicks
  R.lastClick = now;
  const phase = R.clickPhase, n = R.round?.n;
  if (!['gaze', 'await_close', 'nimitta'].includes(phase)) {
    const ev = await mark(`click_ignored_${stagesOf()[SESS.stageIdx]}`);
    SESS.clicks.push({ kind: 'ignored', n: null, via, lsl: ev.lsl, phase: phase || stagesOf()[SESS.stageIdx] });
    return;
  }
  const kind = phase === 'nimitta' ? 'eyes_open' : 'eyes_closed';
  R.clickPhase = 'pending';
  flashClick();
  const ev = await mark(`kasina_${kind}_${n}`);
  ev.perf = now; ev.via = via;
  SESS.clicks.push({ kind, n, via, lsl: ev.lsl, phase });
  if (phase === 'gaze' && R.timed) { const t = R.timed; R.timed = null; t.res(ev); }
  else if (phase === 'await_close') answer('close', ev);
  else if (phase === 'nimitta') answer('open', ev);
}
function toggleEndAfterRound() {
  R.endAfterRound = !R.endAfterRound;
  mark(R.endAfterRound ? 'kasina_end_requested' : 'kasina_end_cancelled');
  alertBar(R.endAfterRound ? 'Kasina will end after this round’s rating. Press E again to undo.' : 'Kasina will keep going.');
  renderKasinaCard();
}
function flashClick() {
  const el = $('#stage'); if (!el) return;
  el.classList.add('flash-click'); setTimeout(() => el.classList.remove('flash-click'), 300);
}
function captureOn() {
  return ST.responseInput === 'mouse' && SESS?.state === 'running' && ['gaze', 'await_close', 'nimitta', 'pending'].includes(R.clickPhase) && !(R.releasedUntil > Date.now());
}
function renderCapture() {
  let el = $('#capture');
  if (!captureOn()) { if (el) el.remove(); return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'capture';
    el.innerHTML = '<div class="capture-hint">Mouse is in response mode · any click = eyes closed / eyes open · <kbd>M</kbd> click for them · <kbd>E</kbd> end after this round · <kbd>Esc</kbd> use the screen</div>';
    el.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); toggleClick('mouse'); });
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); });
    document.body.appendChild(el);
  }
}
setInterval(renderCapture, 500);
document.addEventListener('keydown', e => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (e.key === 'Escape' && $('#capture')) { R.releasedUntil = Date.now() + 15000; renderCapture(); alertBar('Screen released for 15 seconds. Mouse clicks won’t count until it re-locks. M still clicks for them.'); return; }
  if (typing) return;
  const k = e.key.toLowerCase();
  const running = SESS && SESS.state === 'running';
  if (k === ' ' && running && R.waiter?.kind === 'go') { e.preventDefault(); answer('go'); return; }
  if (k === 'm' && running) { e.preventDefault(); toggleClick('researcher'); return; }
  if (k === 'e' && running && stagesOf()[SESS.stageIdx] === 'kasina') { e.preventDefault(); toggleEndAfterRound(); return; }
  if (k === 'f' || k === 'j') {
    if (running) { e.preventDefault(); toggleClick('key'); }
    else if (ROUTE === 'setup' && ST.responseInput !== 'mouse') { SETUP.click = true; renderSetupChecks(); }
  }
});
document.addEventListener('contextmenu', e => { if (SESS?.state === 'running' || e.target.closest?.('#mouse-pad')) e.preventDefault(); });
document.addEventListener('mousedown', e => {
  if (!e.target.closest?.('#mouse-pad')) return;
  e.preventDefault(); SETUP.click = true; renderSetupChecks();
});
document.addEventListener('input', e => { if (e.target.id === 'journal' && SESS) { SESS.journal = e.target.value; saveSoon(); } });

/* ================================================================== REVIEW */
const eegLine = () => SESS.eeg ? `Backup copy: ${SESS.eeg.samples ? SESS.eeg.samples.toLocaleString() + ' samples' : 'not recorded'}.` : 'Backup copy: finishing…';
const sleepRows = () => [['checkin', SESS.checkin.sleepiness], ...[...stagesOf().filter(k => FILE_TASK[k]), 'kasina'].map(pt => [pt, (SESS.sleepiness || []).find(x => x.point === pt)?.kss])];
const roundsDone = () => (SESS?.kasina?.rounds || []).filter(r => r.nimitta_s != null);
function viewReview() {
  const issues = [];
  for (const s of stagesOf()) if (!SESS.stages[s]) issues.push(`${STAGE_LABEL[s]}: not completed`);
  if (SESS.events.some(e => e.marker === 'eeg_file_stalled')) issues.push(`Headset file stopped ${SESS.events.filter(e => e.marker === 'eeg_file_stalled').length}×`);
  if (SESS.events.some(e => e.marker === 'eeg_signal_lost')) issues.push(`EEG signal dropped ${SESS.events.filter(e => e.marker === 'eeg_signal_lost').length}×`);
  const early = roundsDone().filter(r => r.early).length; if (early) issues.push(`Eyes closed early in ${early} round${early > 1 ? 's' : ''}`);
  const byR = SESS.clicks.filter(c => c.via === 'researcher').length; if (byR) issues.push(`${byR} click${byR > 1 ? 's' : ''} made by researcher (M)`);
  if (SESS.events.some(e => e.lsl == null)) issues.push(`${SESS.events.filter(e => e.lsl == null).length} markers were not sent`);
  const tot = roundsDone().reduce((a, r) => a + r.nimitta_s, 0), tgt = targetSec(SESS.settings);
  return `
  <div class="say" style="margin-bottom:20px"><div class="say-label">Say</div><div class="say-text">${esc(SESS.settings.cues.end)}</div></div>
  <h1>Review · ${esc(SESS.code)}</h1>
  <p class="lede"><span class="mono">${esc(SESS.id)}</span> · ${esc(SESS.end_reason || '')}. <span id="eeg-line">${eegLine()}</span></p>
  <div id="eeg-verdict" class="note ${eegVerdict().cls}" style="margin-bottom:12px;font-size:16px">${eegVerdict().html}</div>
  ${issues.length ? `<div class="note" style="margin-bottom:20px"><b>Worth noting:</b> ${issues.map(esc).join(' · ')}</div>` : `<div class="note good" style="margin-bottom:20px">Every part completed and every marker was saved.</div>`}
  <div class="grid">
    <div class="card"><h3>Kasina · ${fmtClock(tot)} of nimitta ${tot >= tgt ? '<span class="tag good">target reached</span>' : `<span class="tag warn">target ${fmtClock(tgt)}</span>`}</h3>
      <table><thead><tr><th>Round</th><th class="num">Gaze</th><th class="num">Nimitta</th>${RATINGS.map(q => `<th class="num">${q.short}</th>`).join('')}</tr></thead><tbody>
      ${roundsDone().map(r => `<tr><td>${r.n}${r.early ? ' <span class="tag warn">early</span>' : ''}</td><td class="num">${fmtSec(r.gaze_s)}</td><td class="num">${fmtSec(r.nimitta_s)}</td>${RATINGS.map(q => `<td class="num">${r[q.key] ?? '—'}</td>`).join('')}</tr>`).join('') || '<tr><td colspan="6" class="muted">No complete rounds.</td></tr>'}
      </tbody></table>
    </div>
    <div class="card"><h3>Baselines</h3><table><thead><tr><th>Part</th><th class="num">Planned</th><th class="num">Actual</th></tr></thead><tbody>
      ${stagesOf().filter(k => FILE_TASK[k]).map(k => { const s = SESS.stages[k]; return `<tr><td>${esc(STAGE_LABEL[k])}</td><td class="num">${fmtSec(secFor(SESS.settings, k))}</td><td class="num">${s?.actual != null ? fmtSec(s.actual) : '—'}</td></tr>`; }).join('')}
    </tbody></table>
    <h3 style="margin-top:20px">Body scan attention (1 elsewhere – 10 absorbed): ${(SESS.task_ratings || []).find(x => x.question === BODYSCAN_Q.key)?.rating ?? '—'}</h3>
    <h3 style="margin-top:20px">Sleepiness (1 alert – 9 fighting sleep)</h3><table><tbody>
      ${sleepRows().map(([pt, v]) => `<tr><td>${esc(KSS_POINT[pt])}</td><td class="num">${v ?? '—'}</td></tr>`).join('')}
    </tbody></table>
    <h3 style="margin-top:20px">Journal</h3><p class="small">${SESS.journal ? esc(SESS.journal.slice(0, 280)) + (SESS.journal.length > 280 ? '…' : '') : '<span class="muted">Empty.</span>'}</p></div>
  </div>
  <div class="card" style="margin-top:20px">
    <h3>Flags</h3>${SESS.flags.length ? `<ul>${SESS.flags.map(f => `<li><b>${esc(f.block)}</b> — ${esc(f.note)}</li>`).join('')}</ul>` : '<p class="muted small">None.</p>'}
    <label class="field"><span>Researcher notes</span><textarea id="notes" placeholder="Headset slipped in round 3, someone walked in…">${esc(SESS.notes)}</textarea></label>
    <div class="row"><div class="spacer"></div><button class="btn primary big" data-act="finish" id="finish-btn">Save and finish</button></div>
  </div>`;
}
function csv(rows) {
  return rows.map(r => r.map(v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n') + '\n';
}
async function splitEEG() {
  SESS.split = null; SESS.splitHow = null;
  await sleep(1500);   // let the headset window write its last rows
  try {
    const segs = SESS.segments.filter(s => s.start != null && s.end != null).map(s => ({ name: s.name, start: s.start, end: s.end }));
    const r = await api('/api/split', { session_id: SESS.id, prefix: `eeg_data_${SESS.stamp}_${SESS.code}_`, segments: segs });
    SESS.split = r.files; SESS.splitHow = r.how;
  } catch (e) { SESS.split = { error: String(e.message || e) }; }
}
function eegVerdict() {
  const sp = SESS.split;
  if (sp === undefined || (sp === null && SESS.state === 'review')) return { cls: '', html: 'Checking the EEG files…' };
  if (!Array.isArray(sp)) return { cls: 'bad', html: `<b>EEG MISSING.</b> ${esc(sp?.error || 'No EEG files were made.')}` };
  const empty = sp.filter(f => !f.samples);
  const how = SESS.splitHow || {};
  const src = how.source ? ` From the ${esc(how.source)}${how.max_error_ms != null ? `, aligned to ±${how.max_error_ms} ms (${how.codes_matched}/${how.codes_sent} markers matched)` : ''}.` : '';
  if (!sp.length) return { cls: 'warn', html: 'No task windows to save.' };
  if (empty.length) return { cls: 'bad', html: `<b>EEG MISSING</b> in ${empty.length} of ${sp.length} task files: ${empty.map(f => esc(f.file.replace(/^eeg_data_[^_]+_[^_]+_[^_]+_/, ''))).join(', ')}.${src}` };
  const secs = sp.reduce((a, f) => a + f.samples, 0) / 250;
  return { cls: 'good', html: `<b>EEG OK.</b> All ${sp.length} task files have data (${fmtClock(secs)} in total).${src}` };
}
function renderVerdict() { const el = $('#eeg-verdict'); if (!el || !SESS) return; const v = eegVerdict(); el.className = `note ${v.cls}`; el.innerHTML = v.html; }
async function finishSession() {
  const btn = $('#finish-btn'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  SESS.notes = $('#notes')?.value || SESS.notes;
  await (R.eegStopP || Promise.resolve());
  const c = SESS.checkin, f3 = x => x == null ? '' : (+x).toFixed(3);
  const prefix = `eeg_data_${SESS.stamp}_${SESS.code}_`;
  const files = {
    'checkin.csv': csv([['session_id', 'code', 'recorded', 'rest_order', 'hours_slept', 'kss_1_9', 'caffeine_today', 'caffeine_last', 'substances_24h', 'notes'],
      [SESS.id, SESS.code, SESS.stamp, SESS.rest_order || 'closed_first', c.hours_slept, c.sleepiness, c.caffeine_today, c.caffeine_last, c.substances_24h, c.notes]]),
    'kasina_rounds.csv': csv([['round', 'gaze_start_lsl', 'eyes_closed_lsl', 'eyes_open_lsl', 'gaze_s', 'nimitta_s', 'closed_early', ...RATINGS.map(q => `${q.key}_1_10`), 'closed_click_by', 'open_click_by'],
      ...roundsDone().map(r => [r.n, r.gaze_start, r.eyes_closed, r.eyes_open, f3(r.gaze_s), f3(r.nimitta_s), r.early ? 'yes' : 'no', ...RATINGS.map(q => r[q.key]), r.via_closed, r.via_open])]),
    'task_ratings.csv': csv([['task', 'question', 'rating_1_10', 'lsl_time'],
      ...(SESS.task_ratings || []).map(x => [x.task, x.question, x.rating ?? '', x.lsl ?? ''])]),
    'sleepiness.csv': csv([['point', 'when', 'kss_1_9', 'lsl_time'],
      ['checkin', KSS_POINT.checkin, c.sleepiness, ''],
      ...['rest_closed', 'rest_open', 'bodyscan', 'kasina'].map(pt => { const x = (SESS.sleepiness || []).find(y => y.point === pt); return [pt, KSS_POINT[pt], x?.kss ?? '', x?.lsl ?? '']; })]),
    'segments.csv': csv([['file', 'task', 'number', 'start_lsl', 'end_lsl', 'seconds'],
      ...SESS.segments.map(s => [`${prefix}${s.name}.csv`, s.task, s.n, s.start, s.end, s.seconds])]),
    'clicks.csv': csv([['kind', 'round', 'by', 'lsl_time', 'phase'], ...SESS.clicks.map(k => [k.kind, k.n ?? '', k.via, k.lsl, k.phase])]),
    'journal.txt': SESS.journal || '',
    'notes.txt': `Session ${SESS.id}\nEnded: ${SESS.end_reason}\nRest order: ${ORDER_LABEL[SESS.rest_order || 'closed_first']}${SESS.order_swapped ? ' (changed by hand)' : ''}\nNimitta collected: ${fmtClock(roundsDone().reduce((a, r) => a + r.nimitta_s, 0))}\n\nFlags:\n${SESS.flags.map(f => `- [${f.block}] ${f.note} (lsl ${f.lsl})`).join('\n') || '- none'}\n\nNotes:\n${SESS.notes || '-'}\n`,
  };
  try {
    for (const [name, content] of Object.entries(files)) await api('/api/save', { session_id: SESS.id, name, content });
  } catch { alertBar('Could not write the session files. Is the runner running? Nothing was lost — try again.'); if (btn) { btn.disabled = false; btn.textContent = 'Save and finish'; } return; }
  if (!Array.isArray(SESS.split) || SESS.split.some(f => !f.samples)) await splitEEG();   // try again (e.g. headset file arrived late)
  SESS.state = 'done';
  await save();
  const p = PEOPLE.find(x => x.code === SESS.code);
  if (p && !SESS.test) { p.session = { id: SESS.id, when: SESS.created, rest_order: SESS.rest_order || 'closed_first', nimitta: fmtClock(roundsDone().reduce((a, r) => a + r.nimitta_s, 0)) }; await savePeople(); }
  lsDel('kasina.current');
  render();
}
function viewDone() {
  const sp = SESS.split;
  const list = Array.isArray(sp) ? `<table style="max-width:640px;margin:16px auto;text-align:left"><tbody>${sp.map(f => `<tr><td class="mono small">${esc(f.file)}</td><td class="num small ${f.samples ? 'muted' : ''}">${f.samples ? `${f.samples.toLocaleString()} samples · ${fmtClock(f.samples / 250)}` : '<span class="tag bad">EMPTY</span>'}</td></tr>`).join('')}</tbody></table>`
    : `<p class="note" style="max-width:52ch;margin:16px auto">${sp?.error ? 'Per-task EEG files weren’t made: ' + esc(sp.error) : 'No EEG was recorded, so there are no per-task EEG files.'}</p>`;
  const v = eegVerdict();
  return `<div class="card done-hero">
    <h1>Saved</h1>
    <div class="note ${v.cls}" style="max-width:640px;margin:12px auto;font-size:16px;text-align:left">${v.html}</div>
    <p class="muted">Session folder</p>
    <p><span class="copy mono">${esc(STATUS.data_dir || 'data')}/${esc(SESS.id)}/</span></p>
    ${list}
    <p class="muted small" style="max-width:56ch;margin:16px auto">Also in the folder: the full recording (<span class="mono">eeg.csv</span>), all markers, kasina rounds and ratings, the journal and your notes. Copy it to the encrypted drive.</p>
    <div class="row" style="justify-content:center;margin-top:20px"><button class="btn primary" data-act="new-session">Next session</button><a class="btn" href="#participants" style="text-decoration:none">Participants</a></div>
  </div>`;
}

/* ================================================================== SETTINGS */
function viewSettings() {
  const m = ST.minutes;
  return `
  <h1>Settings</h1>
  <p class="lede">Saved to <span class="mono">data/settings.json</span>. Changes apply to the next session, not one already running.</p>
  <div class="grid">
    <div class="card"><h3>Timing</h3>
      ${[['rest_closed', 'Eyes-closed rest (minutes)'], ['rest_open', 'Eyes-open rest (minutes)'], ['bodyscan', 'Body scan (minutes)']].map(([k, l]) =>
        `<label class="field"><span>${l}</span><input type="number" min="0.25" step="0.25" data-set="minutes.${k}" value="${m[k]}"></label>`).join('')}
      <label class="field"><span>Candle gaze each round (seconds)</span><input type="number" min="10" step="5" data-set="gazeSeconds" value="${ST.gazeSeconds}"></label>
      <label class="field"><span>Nimitta target (minutes)</span><input type="number" min="0.5" step="0.5" data-set="minutes.target" value="${m.target}"></label>
    </div>
    <div class="card"><h3>Rehearsal</h3>
      <div class="check-row"><input type="checkbox" id="s-quick" data-set="quick" ${ST.quick ? 'checked' : ''}><label for="s-quick"><b>Quick mode</b><br><span class="small muted">Rests, body scan and gaze last the seconds below, and the nimitta target shrinks. Sessions are marked TEST.</span></label></div>
      <label class="field"><span>Quick-mode timer (seconds)</span><input type="number" min="3" data-set="quickSeconds" value="${ST.quickSeconds}"></label>
      <label class="field"><span>Quick-mode nimitta target (seconds)</span><input type="number" min="5" data-set="quickTarget" value="${ST.quickTarget}"></label>
      <div class="check-row"><input type="checkbox" id="s-test" data-set="testMode" ${ST.testMode ? 'checked' : ''}><label for="s-test"><b>Test mode</b><br><span class="small muted">Start without a headset. Sessions are marked TEST and don't count as a participant's recording.</span></label></div>
      <hr><h3>Responses</h3>
      <label class="field"><span>Participant clicks with</span><select data-set="responseInput"><option value="mouse" ${ST.responseInput === 'mouse' ? 'selected' : ''}>Mouse: any click</option><option value="keys" ${ST.responseInput !== 'mouse' ? 'selected' : ''}>Keyboard: F or J</option></select></label>
      <p class="small muted">One click as they close their eyes, one as they open them. You can always press <kbd>M</kbd> to click on their behalf.</p>
      <hr><div class="check-row"><input type="checkbox" id="s-bell" data-set="bell" ${ST.bell ? 'checked' : ''}><label for="s-bell">Soft bell at the end of each timed part</label></div>
    </div>
  </div>
  <div class="card" style="margin-top:20px"><h3>What you say (cue sheet)</h3>
    <p class="small muted">Shown on screen at the right moment for you to read aloud.</p>
    ${Object.keys(DEFAULTS.cues).map(id => `<label class="field"><span>${esc(CUE_LABELS[id] || id)}</span><textarea data-set="cues.${id}" rows="2">${esc(ST.cues[id])}</textarea></label>`).join('')}
    <label class="field"><span>Body scan lines (one per line; start with m:ss to say it at that time)</span><textarea data-set="bodyscanSteps" rows="10">${esc(ST.bodyscanSteps.join('\n'))}</textarea></label>
    <div class="row"><button class="btn ghost danger" data-act="reset-settings">Reset to defaults</button></div>
  </div>`;
}
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.set === 'responseInput') { ST.responseInput = el.value; saveSettings(); SETUP.click = false; render(); return; }
  if (el.dataset.set) {
    const path = el.dataset.set.split('.');
    let v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? parseFloat(el.value) : el.value;
    if (el.type === 'number' && !Number.isFinite(v)) return;
    if (path[0] === 'bodyscanSteps') v = el.value.split('\n').map(s => s.trim()).filter(Boolean);
    let o = ST; for (const k of path.slice(0, -1)) o = o[k];
    o[path.at(-1)] = v;
    saveSettings();
    if (el.type === 'checkbox') render();
  }
  if (el.dataset.act === 'pnote') { PEOPLE[+el.dataset.i].notes = el.value; savePeople(); }
});
document.addEventListener('input', e => {
  if (!SESS || SESS.state !== 'checkin') return;
  const map = { 'ci-sleep': 'hours_slept', 'ci-caf': 'caffeine_last', 'ci-notes': 'notes' };
  const k = map[e.target.id]; if (!k) return;
  SESS.checkin[k] = e.target.value;
  const btn = $('[data-act="checkin-done"]'); if (btn) btn.disabled = !(checkinComplete() && SESS.checkin.substances_24h !== true);
});

/* ================================================================== CLICKS */
document.addEventListener('click', async e => {
  const segBtn = e.target.closest('[data-seg] button');
  if (segBtn && SESS?.state === 'checkin') {
    SESS.checkin[segBtn.parentElement.dataset.seg] = segBtn.dataset.v === 'true';
    render(); return;
  }
  const scaleBtn = e.target.closest('[data-scale] button');
  if (scaleBtn) {
    const name = scaleBtn.parentElement.dataset.scale, v = +scaleBtn.dataset.v;
    if (name === 'answer') { answer('rating', v); return; }
    if (SESS?.state === 'checkin') { SESS.checkin[name] = v; render(); }
    return;
  }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act;
  switch (act) {
    case 'headset-open': openHeadset(false); break;
    case 'swap-order': if (SESS && SESS.state === 'ready' && SESS.stageIdx === 0) {
      SESS.rest_order = SESS.rest_order === 'open_first' ? 'closed_first' : 'open_first';
      SESS.stageList = stagesFor(SESS.rest_order); SESS.order_swapped = !SESS.order_swapped; save(); render();
    } break;
    case 'headset-test': openHeadset(true); break;
    case 'test-bell': { const was = ST.bell; ST.bell = true; await bell(); ST.bell = was; break; }
    case 'tick': SETUP[el.dataset.k] = !SETUP[el.dataset.k]; renderSetupChecks(); break;
    case 'add-person': PEOPLE.push({ code: nextCode(), added: new Date().toISOString(), practice: 0, notes: '' }); await savePeople(); render(); break;
    case 'practice': { const p = PEOPLE[+el.dataset.i]; p.practice = Math.max(0, (p.practice || 0) + +el.dataset.d); await savePeople(); render(); break; }
    case 'record': newSession(PEOPLE[+el.dataset.i].code); go('session'); break;
    case 'begin': { const code = $('#pick').value; if (code) { newSession(code); render(); } break; }
    case 'cancel-session': SESS = null; lsDel('kasina.current'); render(); break;
    case 'checkin-done': SESS.checkin.hours_slept = $('#ci-sleep').value; SESS.state = 'ready'; render(); break;
    case 'back-checkin': SESS.state = 'checkin'; render(); break;
    case 'start': if (actx === null) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* none */ } } runSession(false); break;
    case 'go': answer('go'); break;
    case 'journal-done': SESS.journal = $('#journal')?.value ?? SESS.journal; answer('journal'); break;
    case 'answer-skip': answer('rating', null); break;
    case 'end-after-round': toggleEndAfterRound(); break;
    case 'pause': togglePause(); break;
    case 'skip': if (R.timed) { const t = R.timed; R.timed = null; t.res('skipped'); } break;
    case 'end-early': endEarly(); break;
    case 'dim': document.body.classList.toggle('dim'); el.textContent = document.body.classList.contains('dim') ? 'Brighten screen' : 'Dim screen'; break;
    case 'flag': R.flagOpen = !R.flagOpen; renderFlagBox(); break;
    case 'flag-save': {
      const note = $('#flag-text').value.trim() || 'problem';
      const ev = await mark(`problem: ${note.replace(/[\r\n]+/g, ' ').slice(0, 120)}`);
      SESS.flags.push({ note, block: R.view?.title || STAGE_LABEL[stagesOf()[SESS.stageIdx]] || '', lsl: ev.lsl, wall: ev.wall });
      R.flagOpen = false; renderFlagBox(); save(); break;
    }
    case 'finish': finishSession(); break;
    case 'new-session': SESS = null; render(); break;
    case 'resume': SESS = lsGet('kasina.current'); runSession(true); break;
    case 'resume-review': SESS = lsGet('kasina.current'); SESS.end_reason = 'stopped unexpectedly'; SESS.state = 'review'; save(); render(); break;
    case 'discard': lsDel('kasina.current'); render(); break;
    case 'reset-settings': ST = clone(DEFAULTS); await saveSettings(); render(); break;
  }
});

/* ================================================================== START */
window.addEventListener('beforeunload', e => { if (SESS && SESS.state === 'running') { e.preventDefault(); e.returnValue = ''; } });
(async function init() {
  await loadAll();
  ROUTE = location.hash.slice(1) || 'setup';
  render();
  poll(); setInterval(poll, 2000);
})();
