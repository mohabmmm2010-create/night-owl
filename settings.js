/* Account menu + Settings window */
(() => {
  const FEEDBACK_EMAIL = ''; // put your email here to show a "Send feedback" button
  const $ = id => document.getElementById(id), C = () => window.NightOwlCloud, user = () => C()?.user;
  const say = m => window.toast?.(m);
  const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const I = {
    gear: svg('<path d="M12 2l8.5 5v10L12 22l-8.5-5V7z"/><circle cx="12" cy="12" r="3.5"/>'),
    help: svg('<circle cx="12" cy="12" r="10"/><path d="M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2M12 17.500v.1"/>'),
    out: svg('<path d="M9 4H5v16h4M10 12h11M17 8l4 4-4 4"/>'),
    user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c1-9 15-9 16 0"/>'),
    data: svg('<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>'),
    info: svg('<path d="M5 3h14v18H5zM9 8h6M9 12h6M9 16h3"/>')
  };
  const row = (label, id, end) => `<div class="st-row"><span>${label}</span>${end || `<b id="${id}"></b>`}</div>`;
  const pill = (id, text, red) => `<button type="button" class="st-pill${red ? ' red' : ''}" id="${id}">${text}</button>`;
  const tabs = [['general', 'General', I.gear], ['profile', 'Profile', I.user], ['data', 'Data', I.data], ['about', 'About', I.info]];

  document.body.insertAdjacentHTML('beforeend', `<div class="acc-menu" id="accMenu" hidden></div>
  <div class="st-overlay" id="stOverlay" hidden><div class="st-box" role="dialog" aria-modal="true" aria-label="Settings">
    <h2>Settings</h2><button type="button" class="st-x" id="stClose" aria-label="Close">✕</button>
    <nav class="st-tabs"><i class="st-glide" id="stGlide" aria-hidden="true"></i>${tabs.map(t => `<button type="button" data-tab="${t[0]}">${t[2]}${t[1]}</button>`).join('')}</nav>
    <div class="st-body">
      <section data-pane="general"><p>Theme</p><div class="st-themes">${[['light', '☼'], ['dark', '☾'], ['system', '🖵']].map(([k, i]) => `<button type="button" data-mode="${k}"><i>${i}</i>${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div><div id="stOpts"></div></section>
      <section data-pane="profile"><div id="stAccount">${row('Name', '', `<span class="st-end"><b id="stName"></b>${pill('stRename', 'Change')}</span>`)}<form id="stNameForm" hidden><input class="auth-input" id="stNameInput" maxlength="40" autocomplete="nickname" aria-label="New name" required /><button type="submit" class="primary-btn" id="stNameSave">Save name</button><p class="auth-error" id="stNameMsg" role="status"></p></form>${row('Email address', 'stEmail')}${row('Phone number', 'stPhone')}${row('Photo and bio', '', pill('stEdit', 'Edit'))}${row('Password', '', pill('stPass', 'Change'))}<div id="stPw" hidden></div>${row('Log out of all devices', '', pill('stOutAll', 'Log out', true))}</div><div id="stGuest">${row('You are not signed in', '', pill('stIn', 'Sign in'))}</div></section>
      <section data-pane="data">${row('Export tasks and sessions', '', pill('stExport', 'Export'))}<div id="stReset"></div></section>
      <section data-pane="about"><div class="st-row"><span>NightOwl</span><b>Study and focus together</b></div>${row('Developed by', '', '<b>Mohab</b>')}<p class="muted">Join a study room to focus with others. Save a session with ✓ to count it in your stats and the leaderboard.</p>${FEEDBACK_EMAIL ? row('Feedback', '', `<a class="st-pill" href="mailto:${FEEDBACK_EMAIL}">Send feedback</a>`) : ''}</section>
    </div></div></div>`);

  // Reuse the existing option controls so their saved values keep working
  const opts = [...document.querySelectorAll('#settings .opt')];
  const reset = opts.pop();
  $('stOpts').append(...opts); $('stReset').append(reset);
  if ($('pwCard')) $('stPw').append($('pwCard'));
  document.querySelector('.nav-item[data-view="settings"]')?.remove();

  const mq = matchMedia('(prefers-color-scheme: light)');
  const mode = () => { try { return localStorage.getItem('nightowl-theme') || 'dark'; } catch { return 'dark'; } };
  function theme(m) {
    try { localStorage.setItem('nightowl-theme', m); } catch {}
    const resolved = m === 'system' ? (mq.matches ? 'light' : 'dark') : m;
    document.documentElement.dataset.theme = resolved;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', resolved === 'light' ? '#f6f5fb' : '#0b0d14');
    document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  }
  mq.addEventListener('change', () => theme(mode()));
  theme(mode());

  const mask = e => { const [n, d] = e.split('@'); return (n.length > 6 ? n.slice(0, 3) + '*******' + n.slice(-3) : n[0] + '***') + '@' + d; };
  // Sliding highlight behind the active tab (same spring as the sidebar)
  function glide(animate) {
    const g = $('stGlide'), a = document.querySelector('.st-tabs [data-tab].on');
    if (!g || !a) return;
    if (!animate) g.classList.add('snap');
    g.style.width = a.offsetWidth + 'px'; g.style.height = a.offsetHeight + 'px';
    g.style.transform = `translate(${a.offsetLeft}px,${a.offsetTop}px)`;
    g.classList.add('ready');
    if (!animate) { void g.offsetWidth; g.classList.remove('snap'); }
  }
  addEventListener('resize', () => { if (!$('stOverlay').hidden) glide(false); });
  function open(tab = 'general') {
    const u = user(), wasOpen = !$('stOverlay').hidden;
    $('accMenu').hidden = true; $('sidebar').classList.remove('open'); $('stOverlay').hidden = false;
    $('stAccount').hidden = !u; $('stGuest').hidden = !!u; $('stPw').hidden = true; $('stNameForm').hidden = true;
    if (u) { $('stName').textContent = C().displayName; $('stEmail').textContent = mask(u.email || ''); $('stPhone').textContent = u.phone || '-'; }
    document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    document.querySelectorAll('[data-pane]').forEach(s => s.hidden = s.dataset.pane !== tab);
    glide(wasOpen);
  }
  const close = () => { $('stOverlay').hidden = true; $('accMenu').hidden = true; };
  const signIn = () => { close(); if (C()?.configured) $('authOverlay').hidden = false; else say('Connect Supabase to sign in.'); };

  function menu(anchor) {
    const m = $('accMenu');
    if (!m.hidden) { m.hidden = true; return; }
    m.innerHTML = `<button type="button" data-menu="general">${I.gear}Settings</button><button type="button" data-menu="about">${I.help}Help &amp; Feedback</button><button type="button" data-menu="${user() ? 'out' : 'in'}">${I.out}${user() ? 'Log out' : 'Log in'}</button>`;
    const r = anchor.getBoundingClientRect();
    m.style.left = r.left + 'px'; m.style.width = r.width + 'px'; m.style.bottom = innerHeight - r.top + 8 + 'px';
    m.hidden = false;
  }
  document.addEventListener('click', e => {
    const chip = e.target.closest('.sidebar .profile');
    if (chip) return menu(chip);
    const item = e.target.closest('[data-menu]');
    if (item) {
      const k = item.dataset.menu; $('accMenu').hidden = true;
      if (k === 'out') C().signOut(); else if (k === 'in') signIn(); else open(k);
      return;
    }
    if (!e.target.closest('#accMenu')) $('accMenu').hidden = true;
  });
  document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => open(b.dataset.tab)));
  document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => theme(b.dataset.mode)));
  $('stClose').addEventListener('click', close);
  $('stOverlay').addEventListener('click', e => { if (e.target.id === 'stOverlay') close(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') close();
    // the account chip is a div with role=button, so keyboard users need Enter/Space too
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.sidebar .profile')) { e.preventDefault(); menu(e.target); }
  });
  $('stIn').addEventListener('click', signIn);
  $('stEdit').addEventListener('click', () => { close(); C().openProfile(user().id); });
  $('stRename').addEventListener('click', () => {
    const form = $('stNameForm');
    form.hidden = !form.hidden; $('stNameMsg').textContent = '';
    if (!form.hidden) { $('stNameInput').value = C().displayName; $('stNameInput').select(); }
  });
  $('stNameForm').addEventListener('submit', async e => {
    e.preventDefault();
    $('stNameSave').disabled = true; $('stNameMsg').textContent = '';
    const problem = await C().saveName($('stNameInput').value).catch(err => err.message);
    $('stNameSave').disabled = false;
    if (problem) { $('stNameMsg').textContent = problem; return; }
    $('stName').textContent = C().displayName; $('stNameForm').hidden = true; say('Name updated ✦');
  });
  $('stPass').addEventListener('click', () => { $('stPw').hidden = !$('stPw').hidden; });
  $('stOutAll').addEventListener('click', () => { if (confirm('Log out on every device?')) { close(); C().signOut('global'); } });
  $('stExport').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([localStorage.getItem('nightowl-data') || '{}'], { type: 'application/json' }));
    a.download = 'nightowl-data.json'; a.click(); URL.revokeObjectURL(a.href);
  });
})();
