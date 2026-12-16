/* NightOwl friend requests + leaderboard (needs update_v3.sql) */
(() => {
  const $ = id => document.getElementById(id);
  const C = () => window.NightOwlCloud, me = () => C()?.user?.id;
  const say = m => window.toast?.(m);
  let list = [], found = [], period = 'week', friendsOnly = true, seq = 0, searchSeq = 0, profileId = null, typing = null;

  const problem = e => ['PGRST202', 'PGRST205', '42P01', '42883'].includes(e.code) ? 'Run update_v3.sql in Supabase to turn this on.' : e.message;
  const empty = t => `<div class="empty">${C().safe(t)}</div>`;
  const rel = uid => list.find(f => f.user_id === uid);
  const btn = (act, id, label, quiet) => `<button type="button" class="${quiet ? 'secondary-btn' : 'primary-btn'}" data-act="${act}" data-id="${id}">${label}</button>`;
  const actions = uid => {
    const f = rel(uid);
    if (!f) return btn('add', uid, 'Add friend');
    if (f.status === 'accepted') return btn('remove', f.id, 'Unfriend', true);
    return f.incoming ? btn('accept', f.id, 'Accept') + btn('remove', f.id, 'Decline', true) : btn('remove', f.id, 'Cancel request', true);
  };
  const person = (uid, name, sub, end) => `<span class="avatar" data-uid="${uid}">${C().safe((name || 'S')[0].toUpperCase())}</span><button type="button" class="fr-name" data-view-profile="${uid}" data-name="${C().safe(name || 'Student')}"><b>${C().safe(name || 'Student')}</b><small>${C().safe(sub || '')}</small></button>${end}`;
  const avatars = ids => { C().fetchProfiles(ids); C().paintAvatars(); };

  function paintFriends(error) {
    const groups = [['Requests for you', list.filter(f => f.status === 'pending' && f.incoming)], ['Your friends', list.filter(f => f.status === 'accepted')], ['Sent requests', list.filter(f => f.status === 'pending' && !f.incoming)]];
    $('frLists').innerHTML = error ? empty(error) : !me() ? empty('Sign in to add friends.') : groups.filter(g => g[1].length).map(([title, rows]) =>
      `<article class="panel"><h2>${title}</h2>${rows.map(f => `<div class="fr-row">${person(f.user_id, f.name, '', actions(f.user_id))}</div>`).join('')}</article>`).join('') || empty('No friends yet. Search a name above, or open someone’s profile in a study room.');
    const n = groups[0][1].length;
    $('frBadge').textContent = n; $('frBadge').hidden = !n; $('tabMore').classList.toggle('has-dot', !!n);
    paintResults(); paintProfile(); avatars(list.map(f => f.user_id));
  }
  function paintResults() {
    if (!me()) { $('frResults').innerHTML = ''; return; }
    $('frResults').innerHTML = found.map(p => `<div class="fr-row">${person(p.user_id, p.name, p.bio, actions(p.user_id))}</div>`).join('');
    avatars(found.map(p => p.user_id));
  }
  function paintProfile() {
    const b = $('pfFriend'), f = rel(profileId);
    b.hidden = !me() || !profileId || profileId === me();
    b.disabled = !!f && !(f.status === 'pending' && f.incoming);
    b.textContent = !f ? 'Add friend' : f.status === 'accepted' ? 'Friends ✓' : f.incoming ? 'Accept friend request' : 'Request sent';
  }
  async function load() {
    const uid = me();
    if (!uid) { list = []; found = []; paintFriends(); return; }
    const { data, error } = await C().client.rpc('my_friends');
    if (uid !== me()) return;
    list = data || []; paintFriends(error && problem(error));
  }
  async function act(kind, id) {
    if (!me()) return;
    const t = () => C().client.from('friendships');
    if (kind === 'remove' && list.find(f => f.id === id)?.status === 'accepted' && !confirm('Remove this friend?')) return;
    const { error } = await (kind === 'add' ? t().insert({ requester: me(), addressee: id }) : kind === 'accept' ? t().update({ status: 'accepted' }).eq('id', id) : t().delete().eq('id', id));
    if (error && error.code !== '23505') say(problem(error));
    else say(kind === 'add' ? (error ? 'You already have a request with this person.' : 'Friend request sent ✦') : kind === 'accept' ? 'You’re now friends ✦' : 'Removed');
    await load(); if ($('leaderboard').classList.contains('active')) board();
  }
  async function board() {
    const box = $('lbList'), run = ++seq;
    if (!me()) { box.innerHTML = C() ? empty('Sign in to see the leaderboard.') : ''; return; }
    const { data, error } = await C().client.rpc('leaderboard', { period, friends_only: friendsOnly });
    if (run !== seq) return;
    if (error) { box.innerHTML = empty(problem(error)); return; }
    const safeData = data || [];
    const top = Math.max(1, ...safeData.map(r => r.minutes));
    const time = m => m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
    box.innerHTML = safeData.map(r => `<div class="fr-row lb-row${r.user_id === me() ? ' me' : ''}" style="--w:${r.minutes / top * 100}%"><span class="lb-place">${r.minutes ? ['🥇', '🥈', '🥉'][r.place - 1] || r.place : '–'}</span>${person(r.user_id, r.name, r.user_id === me() ? 'you' : '', `<strong>${time(r.minutes)}</strong>`)}</div>`).join('') || empty('Nobody has focus time here yet. Finish a session to take first place.');
    avatars(data.map(r => r.user_id));
  }

  $('frSearch').addEventListener('input', e => {
    clearTimeout(typing); const q = e.target.value.trim(), run = ++searchSeq;
    if (q.length < 2 || !me()) { found = []; paintResults(); return; }
    typing = setTimeout(async () => {
      const { data, error } = await C().client.rpc('search_people', { q });
      if (run !== searchSeq) return;
      found = data || []; paintResults();
      if (error || !found.length) $('frResults').innerHTML = empty(error ? problem(error) : 'No one found with that name.');
    }, 300);
  });
  document.addEventListener('click', async e => {
    const a = e.target.closest('[data-act]');
    if (a) { a.disabled = true; await act(a.dataset.act, a.dataset.id); a.disabled = false; return; }
    const p = e.target.closest('[data-view-profile]');
    if (p) { await C().fetchProfiles([p.dataset.viewProfile]); C().openProfile(p.dataset.viewProfile, p.dataset.name); }
    const chip = e.target.closest('[data-period],[data-scope]');
    if (chip) {
      if (chip.dataset.period) period = chip.dataset.period; else friendsOnly = chip.dataset.scope === 'friends';
      chip.parentElement.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === chip)); board();
    }
  });
  $('pfFriend').addEventListener('click', () => { const f = rel(profileId); act(f ? 'accept' : 'add', f ? f.id : profileId); });
  document.addEventListener('nightowl:profile', e => { profileId = e.detail; paintProfile(); });
  document.addEventListener('nightowl:auth', () => { found = []; $('frSearch').value = ''; load(); board(); });
  document.querySelector('.nav-item[data-view="friends"]').addEventListener('click', load);
  document.querySelector('.nav-item[data-view="leaderboard"]').addEventListener('click', board);
  setInterval(() => { if (me() && !document.hidden) load(); }, 45000);
})();
