/* Profile card: streak, focus this month, followers, online + current room (private marked), admin badge,
   Follow / Friend buttons. Needs nightowl_profile_card.sql */
(() => {
  const $ = id => document.getElementById(id), C = () => window.NightOwlCloud, say = m => window.toast?.(m);
  const card = $('pfOverlay'); if (!card) return;
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const hm = m => m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
  const LOCK = '<svg class="emo" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  const missing = e => /profile_card|follows|PGRST202|PGRST205|42P01/.test((e.code || '') + (e.message || ''));
  let uid = null, info = null, seq = 0, whereSeq = 0, online = {}, chan = null, chanUser = null, here = null, ready = false;
  const rooms = {};

  // The Friend button is driven by friends.js; only its labels are shortened here
  const fb = $('pfFriend'), node = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
  const short = { 'Add friend': 'Friend', 'Request sent': 'Requested', 'Accept friend request': 'Accept' };
  Object.defineProperty(fb, 'textContent', { configurable: true, get() { return node.get.call(this); }, set(v) { node.set.call(this, short[v] || v); } });

  // Clicking a picture opens the profile, same as clicking the name
  document.addEventListener('click', e => {
    const a = e.target.closest('.fx-person .avatar[data-uid], .fr-row .avatar[data-uid]');
    if (a) a.parentElement.querySelector('[data-view-profile]')?.click();
  });

  // Who is online, and in which room: one presence channel for everyone who has the app open
  function watch() {
    const c = C(), id = c?.user?.id;
    if (!c?.client || chanUser === id) return;
    if (chan) c.client.removeChannel(chan);
    chan = null; chanUser = id; ready = false; online = {};
    if (!id) return;
    const ch = chan = c.client.channel('nightowl-online', { config: { presence: { key: id } } });
    ch.on('presence', { event: 'sync' }, () => { online = ch.presenceState(); paintWhere(); })
      .subscribe(s => { ready = s === 'SUBSCRIBED'; if (ready) ch.track({ room: here }); });
  }
  const setHere = id => { here = id; if (ready) chan.track({ room: here }); };
  document.addEventListener('nightowl:roomopen', e => setHere(e.detail.id));
  document.addEventListener('nightowl:roomleave', () => setHere(null));
  document.addEventListener('nightowl:auth', watch);
  watch();

  async function roomInfo(id) {
    const hit = rooms[id];
    if (hit && Date.now() - hit.at < 30000) return hit.r;
    const { data } = await C().client.from('rooms').select('*').eq('id', id).maybeSingle();
    rooms[id] = { at: Date.now(), r: data };
    return data;
  }
  async function paintWhere() {
    if (!uid || card.hidden) return;
    const n = ++whereSeq, me = C().user?.id, m = online[uid]?.at(-1);
    const state = m ? { room: m.room } : uid === me ? { room: here } : null, box = $('pfWhere');
    box.className = 'pf-where' + (state ? ' on' : '');
    box.replaceChildren(make('i', 'pf-dot'), make('span', '', state ? 'Online' : 'Offline'));
    if (!state?.room) return;
    const r = await roomInfo(state.room);
    if (n !== whereSeq || !r) return;
    const chip = make('span', 'pf-room'), name = make('span', '', 'In ' + r.name);
    if (r.is_private) { chip.insertAdjacentHTML('beforeend', LOCK); chip.append(name, make('span', 'pf-priv', 'Private')); }
    else chip.append(name);
    box.append(chip);
  }

  function paintFollow() {
    const b = $('pfFollow'), on = !!info?.is_following;
    b.textContent = on ? 'Following' : 'Follow'; b.className = on ? 'secondary-btn' : 'primary-btn'; b.disabled = !info;
  }
  function paintInfo() {
    const role = info?.role;
    $('pfStreak').textContent = info ? info.streak : '–';
    $('pfStreak').parentElement.title = info ? `Best streak: ${info.best_streak} days` : '';
    $('pfMonth').textContent = info ? hm(info.month_minutes) : '–';
    $('pfFollowers').textContent = info ? info.followers : '–';
    const badge = $('pfRole');
    badge.hidden = !role; badge.className = 'pf-role ' + (role || '');
    badge.innerHTML = role ? (window.nightIcon?.('shield') || '') + (role === 'admin' ? 'Admin' : 'Co-admin') : '';
    paintFollow();
  }

  document.addEventListener('nightowl:profile', async e => {
    uid = e.detail; info = null; const n = ++seq, me = C().user?.id;
    $('pfActions').hidden = !me || uid === me;
    $('pfStatus').hidden = !C().presence?.[uid]; // live focus line only when they share your room
    paintInfo(); paintWhere();
    if (!me) return;
    const since = new Date(); since.setDate(1); since.setHours(0, 0, 0, 0);
    const { data, error } = await C().client.rpc('profile_card', { target: uid, since: since.toISOString() });
    if (n !== seq) return;
    if (error) return say(missing(error) ? 'Run nightowl_profile_card.sql in Supabase first.' : error.message);
    info = data; paintInfo();
  });

  $('pfFollow').addEventListener('click', async () => {
    const me = C().user?.id, target = uid, was = info?.is_following;
    if (!me || !info) return;
    const b = $('pfFollow'), t = C().client.from('follows'); b.disabled = true;
    const { error } = await (was ? t.delete().eq('follower', me).eq('followed', target) : t.insert({ follower: me, followed: target }));
    if (error && error.code !== '23505') { b.disabled = false; return say(missing(error) ? 'Run nightowl_profile_card.sql in Supabase first.' : error.message); }
    if (target !== uid) return;
    info = { ...info, is_following: !was, followers: Math.max(0, info.followers + (error ? 0 : was ? -1 : 1)) };
    paintInfo(); say(was ? 'Unfollowed' : 'Following ✦');
  });
})();
