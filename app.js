const $ = (id) => document.getElementById(id);
// Local calendar day (not UTC), read fresh each time so it rolls over at midnight
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
window.dayKey = dayKey;
const uid = () => crypto.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
const store = {
  read() {
    try {
      return JSON.parse(localStorage.getItem('nightowl-data')) || { tasks: [], sessions: [], daily: {} };
    } catch {
      return { tasks: [], sessions: [], daily: {} };
    }
  },
  save(data) {
    try { localStorage.setItem('nightowl-data', JSON.stringify(data)); } catch { /* storage full or blocked: keep working in memory */ }
  }
};
let data = store.read(), timer = null, running = false, toastTimer = null;
const fmt = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
function toast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2300);
}
function navigate(view) {
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === view));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.tab[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $('pageName').textContent = ({
    overview: 'Overview',
    focus: 'Focus timer',
    rooms: 'Study rooms',
    friends: 'Friends',
    leaderboard: 'Leaderboard',
    tasks: 'My tasks',
    stats: 'Statistics',
    cards: 'Surprise cards',
    settings: 'Options'
  })[view];
  $('sidebar').classList.remove('open');
  if (view === 'tasks' || view === 'overview') renderTasks();
  if (view === 'stats') renderStats();
  window.scrollTo(0, 0);
  window.glideNav?.();
}
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => navigate(b.dataset.view)));
document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => navigate(b.dataset.go)));
$('menuBtn').addEventListener('click', () => $('sidebar').classList.toggle('open'));
$('tabMore').addEventListener('click', () => $('sidebar').classList.toggle('open'));
$('scrim').addEventListener('click', () => $('sidebar').classList.remove('open'));
$('topAvatar').addEventListener('click', () => {
  const C = window.NightOwlCloud;
  if (C?.user) C.openProfile(C.user.id);
  else if (C?.configured) $('authOverlay').hidden = false;
  else toast('Connect Supabase to set a profile photo.');
});
const DAY_LINES = ['SUNDAY, YOUR RESET DAY', 'MONDAY, A FRESH START', 'TUESDAY, BUILD MOMENTUM', 'WEDNESDAY, MIDWEEK PUSH', 'THURSDAY, KEEP IT GOING', 'FRIDAY, FINISH STRONG', 'SATURDAY, EASY DOES IT'];
let shownDay = '';
function paintDate() {
  const now = new Date();
  shownDay = dayKey(now);
  $('todayLabel').textContent = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric' }).format(now).toUpperCase();
  const hello = document.querySelector('#overview .welcome-row .eyebrow');
  if (hello) hello.textContent = DAY_LINES[now.getDay()];
}
paintDate();
// a tab left open past midnight starts a fresh day
const rollover = () => { if (!document.hidden && dayKey() !== shownDay) { paintDate(); renderStats(); } };
document.addEventListener('visibilitychange', rollover);
setInterval(rollover, 60000);
window.data = data;
window.store = store;
window.renderTasks = renderTasks;
window.renderStats = renderStats;
function renderTasks() {
  const pending = data.tasks.filter(t => !t.done), completed = data.tasks.filter(t => t.done);
  $('taskCount').innerHTML = `${completed.length}<span> / <i id="allTaskCount">${data.tasks.length}</i></span>`;
  $('allTaskCount').textContent = data.tasks.length;
  $('taskSummary').textContent = `${pending.length} remaining · ${completed.length} completed`;
  const row = t => `<div class="task-row ${t.done ? 'done' : ''}"><input class="task-check" type="checkbox" data-task="${t.id}" ${t.done ? 'checked' : ''}><div class="task-copy"><b>${escapeHtml(t.title)}</b><small>${escapeHtml(t.subject)} · ${t.done ? 'Completed' : 'To do'}</small></div></div>`;
  $('overviewTasks').innerHTML = data.tasks.length ? data.tasks.slice(0, 4).map(row).join('') : '<div class="empty">No tasks yet. Add your first task.</div>';
  $('allTasks').innerHTML = data.tasks.length ? data.tasks.map(row).join('') : '<div class="empty">Your list is clear. Add something you want to accomplish.</div>';
  document.querySelectorAll('[data-task]').forEach(c => c.addEventListener('change', () => {
    const t = data.tasks.find(x => x.id === c.dataset.task);
    if (t) {
      t.done = c.checked;
      store.save(data);
      window.NightOwlCloud?.updateTask(t);
      renderTasks();
      renderStats();
    }
  }));
  window.renderRoomTasks?.();
  document.dispatchEvent(new Event('nightowl:tasks'));
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
$('taskForm').addEventListener('submit', e => {
  e.preventDefault();
  const title = $('newTask').value.trim();
  if (!title) return;
  const task = { id: uid(), title, subject: $('taskSubject').value, done: false };
  data.tasks.unshift(task);
  store.save(data);
  $('newTask').value = '';
  renderTasks();
  if (window.NightOwlCloud?.user) {
    window.NightOwlCloud.saveTask(task).then(ok => {
      if (ok) {
        store.save(data);
        renderTasks();
      }
    });
  }
  toast('Task added to your list ✦');
});
/* ---- Focus stopwatch (counts up) ---- */
let elapsed = 0, startedAt = 0;
const baseTitle = document.title;
const clock = s => s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const secs = () => Math.floor((elapsed + (running ? Date.now() - startedAt : 0)) / 1000);
function updateTimer() {
  const s = secs();
  $('timerDisplay').textContent = clock(s);
  $('timerDisplay').classList.toggle('long', s >= 3600);
  document.documentElement.style.setProperty('--p', (s % 60) / 60 * 100 + '%');
  document.title = running ? `${clock(s)} · NightOwl` : baseTitle;
  const rd = $('sharedTimerDisplay');
  if (rd) rd.textContent = s >= 3600 ? clock(s) : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
window.NightOwlTimer = { secs: () => secs(), running: () => running };
function setUi() {
  $('startPause').textContent = running ? 'Pause' : (elapsed ? 'Resume' : 'Start');
  $('timerCaption').textContent = running ? 'FOCUSING' : (elapsed ? 'PAUSED' : 'READY');
  const rb = $('sharedTimerStart');
  if (rb) rb.textContent = running ? '❚❚' : '▶';
  document.dispatchEvent(new Event('nightowl:timer'));
}
function pause() {
  if (running) {
    elapsed += Date.now() - startedAt;
    running = false;
  }
  clearInterval(timer);
  timer = null;
  setUi();
  updateTimer();
}
function start() {
  running = true;
  startedAt = Date.now();
  timer = setInterval(updateTimer, 250);
  setUi();
  updateTimer();
}
$('startPause').addEventListener('click', () => running ? pause() : start());
$('resetTimer').addEventListener('click', () => {
  if (secs() >= 60 && !confirm('Reset the stopwatch without saving this session?')) return;
  pause();
  elapsed = 0;
  setUi();
  updateTimer();
});
$('finishTimer').addEventListener('click', () => {
  const s = secs();
  pause();
  elapsed = 0;
  setUi();
  updateTimer();
  const minutes = Math.min(240, Math.floor(s / 60));
  if (minutes < 1) {
    toast('Under a minute, nothing to save yet');
    return;
  }
  const session = {
    date: dayKey(),
    minutes,
    subject: $('subjectSelect').value,
    note: $('sessionNote').value.trim().slice(0, 200)
  };
  data.sessions.push(session);
  store.save(data);
  if (window.NightOwlCloud?.user) window.NightOwlCloud.saveSession(session);
  toast(`Saved ${minutes} min of focus ✦`);
  renderStats();
  document.dispatchEvent(new Event('nightowl:timer'));
});
window.addEventListener('beforeunload', e => {
  if (secs() > 0 && window.nightowlSettings?.warn !== false) {
    e.preventDefault();
    e.returnValue = '';
  }
});
function renderStats() {
  const today = data.sessions.filter(s => s.date === dayKey()), total = data.sessions.reduce((n, s) => n + s.minutes, 0);
  $('todayFocus').innerHTML = `${today.reduce((n, s) => n + s.minutes, 0)}<span> min</span>`;
  $('sessionCount').textContent = today.length;
  $('totalFocus').innerHTML = `${total}<span> min</span>`;
  $('totalSessions').textContent = data.sessions.length;
  $('totalTasks').textContent = data.tasks.filter(t => t.done).length;
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    const key = dayKey(d);
    return { key, label: d.toLocaleDateString('en', { weekday: 'short' }), value: data.sessions.filter(s => s.date === key).reduce((n, s) => n + s.minutes, 0) };
  });
  const dset = new Set(data.sessions.map(s => s.date));
  let streak = 0;
  const sc = new Date();
  if (!dset.has(dayKey(sc))) sc.setDate(sc.getDate() - 1);
  while (dset.has(dayKey(sc))) {
    streak++;
    sc.setDate(sc.getDate() - 1);
  }
  $('streakText').textContent = streak ? `🔥 ${streak}-day streak` : 'Start a streak today';
  const max = Math.max(25, ...days.map(d => d.value));
  $('weekChart').innerHTML = days.map(d => `<div class="bar-col"><b>${d.value || ''}</b><div class="bar" style="height:${Math.max(3, d.value / max * 100)}%"></div><small>${d.label}</small></div>`).join('');
  window.updateGoal?.();
}
$('createRoom').addEventListener('click', () => {
  if (window.NightOwlCloud?.configured) window.NightOwlCloud.createRoom();
  else toast('Configure Supabase to create live rooms.');
});
document.querySelectorAll('.join-btn').forEach(b => b.addEventListener('click', () => {
  if (window.NightOwlCloud?.configured) toast('Sign in and select a live room to join.');
  else toast('Configure Supabase to join live rooms.');
}));
renderTasks();
renderStats();
updateTimer();
/* ---- Sahar check: Yes + right pass = love screen, wrong pass or No = red screen + "get out" + back to home ---- */
(() => {
  const overlay = $('saharOverlay'), out = $('getOut');
  let busy = false;
  const open = () => { if (busy) return; overlay.hidden = false; $('saharYes').focus(); };
  const close = () => { overlay.hidden = true; };
  function siren() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const ctx = new AC(), osc = ctx.createOscillator(), gain = ctx.createGain(), t = ctx.currentTime;
      osc.type = 'sawtooth'; osc.frequency.setValueAtTime(140, t);
      osc.frequency.linearRampToValueAtTime(70, t + 0.5); osc.frequency.linearRampToValueAtTime(140, t + 1); osc.frequency.linearRampToValueAtTime(70, t + 1.5);
      gain.gain.setValueAtTime(0.0001, t); gain.gain.exponentialRampToValueAtTime(0.25, t + 0.05); gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.7);
      osc.connect(gain).connect(ctx.destination); osc.start(t); osc.stop(t + 1.8);
      osc.onended = () => ctx.close();
    } catch {}
  }
  function kickOut() {
    busy = true; close();
    window.NightOwlCloud?.leaveRoom?.();
    out.classList.remove('leaving'); out.hidden = false; document.body.classList.add('shake');
    try { navigator.vibrate?.([200, 100, 200, 100, 400]); } catch {}
    siren();
    setTimeout(() => out.classList.add('leaving'), 2700);
    setTimeout(() => { out.hidden = true; out.classList.remove('leaving'); document.body.classList.remove('shake'); navigate('overview'); busy = false; }, 3200);
  }
  $('saharBtn').addEventListener('click', open);
  const SAHAR = ['saharhaytham20@gmail.com', 'mohab.mmm2010@gmail.com'];
  document.addEventListener('nightowl:auth', () => { $('saharBtn').hidden = !SAHAR.includes(window.NightOwlCloud?.user?.email?.toLowerCase()); });
  const love = $('loveScreen'), hearts = $('loveHearts'), burst = $('loveBurst');
  let loveTimer = null;
  const EMO = ['❤️', '💖', '💗', '💕', '💘', '💝'];
  const rnd = (a, b) => a + Math.random() * (b - a);
  function heartbeat() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const ctx = new AC(), t0 = ctx.currentTime;
      for (let i = 0; i < 4; i++)[0, 0.22].forEach(off => {
        const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + i * 0.95 + off;
        o.type = 'sine'; o.frequency.setValueAtTime(off ? 55 : 70, t);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.25);
      });
      setTimeout(() => ctx.close(), 4500);
    } catch {}
  }
  function closeLove() { clearTimeout(loveTimer); love.classList.add('leaving'); setTimeout(() => { love.hidden = true; love.classList.remove('leaving'); hearts.innerHTML = ''; burst.innerHTML = ''; busy = false; }, 900); }
  function loveScreen() {
    busy = true; close();
    hearts.innerHTML = Array.from({ length: 42 }, () => `<i class="heart-float" style="left:${rnd(0, 100)}%;font-size:${rnd(16, 46)}px;animation-duration:${rnd(5, 10)}s;animation-delay:${-rnd(0, 8)}s;--sway:${rnd(-70, 70)}px">${EMO[Math.floor(Math.random() * EMO.length)]}</i>`).join('');
    burst.innerHTML = Array.from({ length: 26 }, (_, i) => { const ang = i / 26 * Math.PI * 2, r = rnd(140, 320); return `<i class="heart-burst" style="--dx:${Math.cos(ang) * r}px;--dy:${Math.sin(ang) * r}px;animation-delay:${rnd(0, .25)}s">${EMO[i % EMO.length]}</i>`; }).join('');
    love.hidden = false;
    try { navigator.vibrate?.([120, 90, 120, 500, 120, 90, 120]); } catch {}
    heartbeat();
    loveTimer = setTimeout(closeLove, 10000);
  }
  love.addEventListener('click', closeLove);
  const qOverlay = $('loveQOverlay'), yesBtn = $('loveYes'), noBtn = $('loveNo');
  let yesScale = 1, px = -999, py = -999, dodges = 0, lastTrail = 0;
  const qHearts = $('loveQHearts'), qCard = $('loveQCard'), hint = $('lqHint');
  const HINTS = ['Be honest 😌', 'Hehe, nice try 😏', 'The No button is shy 🙈', 'Just say yes 🥺', 'You can\'t catch it 😂', 'Yes is getting bigger… 👀', 'Resistance is futile ❤️', 'Okay okay, just click Yes 💖'];
  const setHint = () => { hint.textContent = HINTS[Math.min(dodges, HINTS.length - 1)]; hint.classList.remove('pop'); void hint.offsetWidth; hint.classList.add('pop'); };
  function sparks(x, y, n, spread) { for (let i = 0; i < n; i++) { const s = document.createElement('i'); s.className = 'lq-spark'; s.textContent = ['✦', '♥', '✧', '💖'][i % 4]; const an = Math.random() * Math.PI * 2, r = rnd(spread * .4, spread); s.style.cssText = `left:${x}px;top:${y}px;--dx:${Math.cos(an) * r}px;--dy:${Math.sin(an) * r}px`; qOverlay.append(s); setTimeout(() => s.remove(), 800); } }
  function openQuestion() {
    busy = true; yesScale = 1; yesBtn.style.transform = ''; noBtn.classList.remove('run'); noBtn.style.left = noBtn.style.top = '';
    dodges = 0; hint.textContent = HINTS[0];
    qHearts.innerHTML = Array.from({ length: 30 }, () => `<i class="heart-float" style="left:${rnd(0, 100)}%;font-size:${rnd(14, 38)}px;animation-duration:${rnd(6, 12)}s;animation-delay:${-rnd(0, 10)}s;--sway:${rnd(-60, 60)}px">${EMO[Math.floor(Math.random() * EMO.length)]}</i>`).join('');
    qOverlay.hidden = false; yesBtn.focus({ preventScroll: true });
  }
  function dodge() {
    const old = noBtn.getBoundingClientRect(); sparks(old.left + old.width / 2, old.top + old.height / 2, 9, 70);
    dodges++; setHint(); qCard.classList.remove('shake'); void qCard.offsetWidth; qCard.classList.add('shake');
    yesScale = Math.min(yesScale + 0.35, 6); yesBtn.style.transform = `scale(${yesScale})`;
    noBtn.classList.add('run');
    const pad = 10, w = noBtn.offsetWidth, h = noBtn.offsetHeight; let x, y, tries = 0;
    do { x = rnd(pad, Math.max(pad, innerWidth - w - pad)); y = rnd(pad, Math.max(pad, innerHeight - h - pad)); tries++; }
    while (tries < 15 && Math.hypot(x + w / 2 - px, y + h / 2 - py) < 170);
    noBtn.style.left = x + 'px'; noBtn.style.top = y + 'px';
  }
  qOverlay.addEventListener('pointermove', e => {
    px = e.clientX; py = e.clientY;
    const now = performance.now(); if (now - lastTrail > 70) { lastTrail = now; sparks(px, py, 1, 28); }
    if (!noBtn.classList.contains('run') && !e.target.closest('#loveNo')) return;
    const r = noBtn.getBoundingClientRect();
    if (Math.hypot(px - (r.left + r.width / 2), py - (r.top + r.height / 2)) < 95) dodge();
  });
  ['pointerenter', 'pointerdown'].forEach(ev => noBtn.addEventListener(ev, e => { px = e.clientX; py = e.clientY; dodge(); }));
  noBtn.addEventListener('touchstart', e => { e.preventDefault(); const t = e.touches[0]; px = t.clientX; py = t.clientY; dodge(); }, { passive: false });
  noBtn.addEventListener('click', e => { e.preventDefault(); dodge(); });
  yesBtn.addEventListener('click', () => { qOverlay.hidden = true; qHearts.innerHTML = ''; qOverlay.querySelectorAll('.lq-spark').forEach(s => s.remove()); loveScreen(); });
  const PASS = '10/20', passOverlay = $('passOverlay'), passInput = $('passInput');
  const openPass = () => { close(); passInput.value = ''; passOverlay.hidden = false; setTimeout(() => passInput.focus(), 50); };
  const closePass = () => { passOverlay.hidden = true; };
  $('saharYes').addEventListener('click', openPass);
  $('passForm').addEventListener('submit', e => {
    e.preventDefault();
    const ok = passInput.value.trim() === PASS;
    closePass();
    if (ok) openQuestion(); else kickOut();
  });
  $('saharNo').addEventListener('click', kickOut);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!overlay.hidden) close(); if (!passOverlay.hidden) closePass(); } });
})();

/* ---- Landing page ---- */
(() => {
  const landing = $('landing'), KEY = 'nightowl-entered';
  const enter = () => { try { localStorage.setItem(KEY, '1'); } catch {} landing.hidden = true; document.body.classList.remove('on-landing'); };
  const show = () => { landing.hidden = false; landing.scrollTop = 0; document.body.classList.add('on-landing'); };
  let entered = false; try { entered = !!localStorage.getItem(KEY); } catch {}
  if (/^#room=/.test(location.hash)) entered = true;
  if (entered) landing.hidden = true; else document.body.classList.add('on-landing');
  document.querySelectorAll('[data-enter]').forEach(b => b.addEventListener('click', enter));
  document.querySelector('.sidebar .brand').addEventListener('click', e => { e.preventDefault(); show(); });
  const els = landing.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) { const io = new IntersectionObserver(es => es.forEach(x => { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } }), { root: landing, threshold: .12 }); els.forEach(el => io.observe(el)); }
  else els.forEach(el => el.classList.add('in'));
})();

/* ---- Options (saved on this device) ---- */
(() => {
  const KEY = 'nightowl-settings'; let s = { goal: 60, subject: 'General study', warn: true, sword: true };
  try { Object.assign(s, JSON.parse(localStorage.getItem(KEY)) || {}); } catch {}
  window.nightowlSettings = s;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
  $('optGoal').value = s.goal; $('optSubject').value = s.subject; $('optWarn').checked = s.warn; $('optSword').checked = s.sword; document.body.classList.toggle('sword', s.sword); $('subjectSelect').value = s.subject;
  window.updateGoal = () => { const t = data.sessions.filter(x => x.date === dayKey()).reduce((n, x) => n + x.minutes, 0), p = Math.min(100, Math.round(t / s.goal * 100)); $('goalFill').style.width = p + '%'; $('goalText').textContent = `${p}% of your ${s.goal}-min goal`; };
  $('optGoal').addEventListener('change', () => { s.goal = Math.max(10, Math.min(600, +$('optGoal').value || 60)); $('optGoal').value = s.goal; save(); window.updateGoal(); toast('Goal saved ✦'); });
  $('optSubject').addEventListener('change', () => { s.subject = $('optSubject').value; $('subjectSelect').value = s.subject; save(); toast('Saved ✦'); });
  $('optWarn').addEventListener('change', () => { s.warn = $('optWarn').checked; save(); });
  $('optSword').addEventListener('change', () => { s.sword = $('optSword').checked; document.body.classList.toggle('sword', s.sword); save(); });
  $('optReset').addEventListener('click', () => { if (!confirm('Clear tasks and sessions saved on this device?')) return; data.tasks.length = 0; data.sessions.length = 0; store.save(data); renderTasks(); renderStats(); toast('Local data cleared'); });
  window.updateGoal();
})();

/* ---- Surprise cards ---- */
(() => {
  const DEF = { q: 'Will you marry me? 🥺❤️', yes: 'Yes', no: 'No', hints: "baby... the other button 👀\ni said DON'T press no 😤\nokay now you're doing it on purpose 😂", final: 'forever starts now 🩷', mascot: 'cat', theme: 'cream', mode: 'grow' };
  const IDS = { q: 'cardQ', yes: 'cardYes', no: 'cardNo', hints: 'cardHints', final: 'cardFinal', mascot: 'cardMascot', theme: 'cardTheme', mode: 'cardMode' };
  const EMOJI = { bear: '🐻', bunny: '🐰', panda: '🐼', owl: '🦉', heart: '❤️' }, PET = ['🩷', '💗', '🌸', '❤️', '💖'];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clean = c => { if (!c || typeof c !== 'object') return null; const o = {}; for (const k in DEF) { const v = c[k]; o[k] = typeof v === 'string' && v.trim() ? v.slice(0, k === 'hints' ? 500 : 120) : DEF[k]; } if (o.mascot !== 'cat' && !EMOJI[o.mascot]) o.mascot = 'cat'; if (!['cream', 'night'].includes(o.theme)) o.theme = 'cream'; if (!['grow', 'run'].includes(o.mode)) o.mode = 'grow'; return o; };
  const read = () => clean(Object.fromEntries(Object.entries(IDS).map(([k, id]) => [k, $(id).value])));
  Object.entries(IDS).forEach(([k, id]) => $(id).value = DEF[k]);
  const enc = c => btoa(unescape(encodeURIComponent(JSON.stringify(c)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const dec = s => { try { return JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))))); } catch { return null; } };
  const ov = $('ccOverlay'), card = $('ccCard'), yes = $('ccYes'), no = $('ccNo');
  let cfg = null, count = 0, px = 0, py = 0, last = 0, rec = false, hints = [];
  function openCard(c, recipient) {
    cfg = c; rec = recipient; count = 0; hints = c.hints.split('\n').map(x => x.trim()).filter(Boolean);
    ov.dataset.theme = c.theme; card.classList.remove('done', 'shake'); card.style.setProperty('--g', 0);
    no.classList.remove('run'); no.style.left = no.style.top = '';
    $('ccQ').textContent = c.q; $('ccHint').textContent = ''; yes.textContent = c.yes; no.textContent = c.no; $('ccFinal').textContent = c.final;
    const cat = c.mascot === 'cat'; $('ccSvg').style.display = cat ? '' : 'none'; $('ccEmoji').hidden = cat; if (!cat) $('ccEmoji').textContent = EMOJI[c.mascot];
    ov.hidden = false; document.body.classList.add('cc-open');
  }
  function closeCard() { ov.hidden = true; document.body.classList.remove('cc-open'); ov.querySelectorAll('.cc-petal').forEach(p => p.remove()); if (rec && location.hash.startsWith('#card=')) history.replaceState(null, '', location.href.split('#')[0]); }
  function runAway() { no.classList.add('run'); const w = no.offsetWidth, h = no.offsetHeight; let x, y, t = 0; do { x = rnd(10, Math.max(11, innerWidth - w - 10)); y = rnd(10, Math.max(11, innerHeight - h - 10)); t++; } while (t < 15 && Math.hypot(x + w / 2 - px, y + h / 2 - py) < 150); no.style.left = x + 'px'; no.style.top = y + 'px'; }
  function pressNo() {
    const n = performance.now(); if (n - last < 250) return; last = n;
    count++; card.style.setProperty('--g', Math.min(count, 6));
    $('ccHint').textContent = hints.length ? hints[Math.min(count - 1, hints.length - 1)] : '';
    card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
    if (cfg.mode === 'run') runAway();
  }
  function chime() { try { const AC = window.AudioContext || window.webkitAudioContext, c = new AC(), t0 = c.currentTime; [659, 784, 988, 1319].forEach((f, i) => { const o = c.createOscillator(), g = c.createGain(), t = t0 + i * .13; o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.25, t + .03); g.gain.exponentialRampToValueAtTime(.0001, t + .6); o.connect(g).connect(c.destination); o.start(t); o.stop(t + .65); }); setTimeout(() => c.close(), 1500); } catch {} }
  function petals() { for (let i = 0; i < 70; i++) { const p = document.createElement('i'); p.className = 'cc-petal'; p.textContent = PET[i % PET.length]; p.style.cssText = `left:${rnd(0, 100)}%;font-size:${rnd(14, 34)}px;animation-duration:${rnd(4, 8)}s;animation-delay:${rnd(0, 3)}s;--sw:${rnd(-80, 80)}px`; ov.append(p); setTimeout(() => p.remove(), 12000); } }
  yes.addEventListener('click', () => { card.classList.add('done'); petals(); chime(); try { navigator.vibrate?.([100, 60, 100]); } catch {} });
  no.addEventListener('click', e => { e.preventDefault(); pressNo(); });
  ['pointerenter', 'pointerdown'].forEach(ev => no.addEventListener(ev, e => { px = e.clientX; py = e.clientY; if (cfg?.mode === 'run') pressNo(); }));
  no.addEventListener('touchstart', e => { if (cfg?.mode === 'run') { e.preventDefault(); const t = e.touches[0]; px = t.clientX; py = t.clientY; pressNo(); } }, { passive: false });
  ov.addEventListener('pointermove', e => { px = e.clientX; py = e.clientY; });
  $('ccClose').addEventListener('click', closeCard);
  $('cardPreview').addEventListener('click', () => openCard(read(), false));
  $('cardIdeas').addEventListener('click', e => { const b = e.target.closest('[data-q]'); if (b) $('cardQ').value = b.dataset.q; });
  $('cardCopy').addEventListener('click', async () => { const link = location.href.split('#')[0] + '#card=' + enc(read()), box = $('cardLink'); box.value = link; box.hidden = false; try { await navigator.clipboard.writeText(link); toast('Link copied ✦'); } catch { box.select(); toast('Select the link and copy it'); } });
  const m = location.hash.match(/^#card=(.+)$/);
  if (m) { const c = clean(dec(m[1])); if (c) { $('landing').hidden = true; document.body.classList.remove('on-landing'); openCard(c, true); } }
})();

/* ---- Sliding nav highlight ---- */
(() => {
  const g = $('navGlide');
  window.glideNav = () => { const a = document.querySelector('.nav-item.active'); if (!a || !g) return; g.style.height = a.offsetHeight + 'px'; g.style.transform = `translateY(${a.offsetTop}px)`; g.classList.add('ready'); };
  window.glideNav();
  addEventListener('load', window.glideNav); addEventListener('resize', window.glideNav);
  if (document.fonts?.ready) document.fonts.ready.then(window.glideNav);
})();

/* ---- Tasks inside the study room ---- */
(() => {
  const list = $('roomTasks');
  window.renderRoomTasks = () => {
    const done = data.tasks.filter(t => t.done).length;
    $('rtCount').textContent = data.tasks.length ? `${done}/${data.tasks.length}` : '';
    list.innerHTML = data.tasks.length ? data.tasks.map(t => `<label class="rt ${t.done ? 'done' : ''}"><input type="checkbox" data-rtask="${t.id}" ${t.done ? 'checked' : ''}><span>${escapeHtml(t.title)}</span><small>${escapeHtml(t.subject)}</small></label>`).join('') : '<div class="empty">No tasks yet. Add your first one above.</div>';
  };
  list.addEventListener('change', e => { const c = e.target.closest('[data-rtask]'); if (!c) return; const t = data.tasks.find(x => x.id === c.dataset.rtask); if (t) { t.done = c.checked; store.save(data); window.NightOwlCloud?.updateTask(t); renderTasks(); renderStats(); } });
  $('roomTaskForm').addEventListener('submit', e => {
    e.preventDefault(); const v = $('roomTaskInput').value.trim(); if (!v) return;
    const tag = $('rsTag').value; $('newTask').value = v; $('taskSubject').value = ['Mathematics', 'Science', 'English', 'Computer science'].includes(tag) ? tag : 'General';
    $('taskForm').requestSubmit(); $('roomTaskInput').value = '';
  });
  window.renderRoomTasks();
})();