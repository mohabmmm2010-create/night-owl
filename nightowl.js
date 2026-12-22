window.NIGHTOWL_LOGIN_ERROR = new URLSearchParams(location.search).get("error_description") || new URLSearchParams(location.hash.slice(1)).get("error_description");
/* NightOwl: all scripts in one file, in their original load order */

/* ===== supabase-config.js ===== */

window.NIGHTOWL_SUPABASE_URL = "https://fqrfwzowvcvyrvpaains.supabase.co";

window.NIGHTOWL_SUPABASE_ANON_KEY = "sb_publishable_1j7qrWgZpg1-r0ID7aLHJA_WN5i4j56";
;

/* ===== cloud.js ===== */
/* NightOwl Supabase client + account, cloud sync, live rooms and presence */
(() => {
  const url = window.NIGHTOWL_SUPABASE_URL;
  const key = window.NIGHTOWL_SUPABASE_ANON_KEY;
  const configured = !!(window.supabase && url && key && !url.includes("YOUR_") && !key.includes("YOUR_"));
  // "Remember me": on = session survives closing the browser; off = it lives only in this tab
  const keep = () => { try { return localStorage.getItem('nightowl-remember') !== '0'; } catch { return true; } };
  const authStore = {
    getItem: k => { try { return localStorage.getItem(k) ?? sessionStorage.getItem(k); } catch { return null; } },
    setItem: (k, v) => { try { const [on, off] = keep() ? [localStorage, sessionStorage] : [sessionStorage, localStorage]; on.setItem(k, v); off.removeItem(k); } catch {} },
    removeItem: k => { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch {} }
  };
  const client = configured ? window.supabase.createClient(url, key, { auth: { storage: authStore } }) : null;
  let user = null, profileName = "Student", roomChannel = null, currentRoom = null, presence = {}, peopleTicker = null, profiles = {}, peopleSig = '', seenPv = {}, myPv = 0, tasksTimer = null;
  let pendingRoom = (location.hash.match(/^#room=([0-9a-fA-F-]{36})$/) || [])[1] || null;
  const $ = id => document.getElementById(id);
  const hue = n => { let h = 0; for (const ch of String(n)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
  const validAv = u => (typeof u === 'string' && u.length < 80000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(u)) ? u : null;
  const fmtT = s => { const h = Math.floor(s/3600), m = Math.floor(s%3600/60), x = s%60; return h ? `${h}:${String(m).padStart(2,'0')}:${String(x).padStart(2,'0')}` : `${m}:${String(x).padStart(2,'0')}`; };
  const toDataUrl = (file, size) => new Promise((res, rej) => { const img = new Image(), u = URL.createObjectURL(file); img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d'), s = Math.min(img.width, img.height); x.drawImage(img, (img.width-s)/2, (img.height-s)/2, s, s, 0, 0, size, size); URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', .82)); }; img.onerror = () => rej(new Error('Could not read that image')); img.src = u; });
  const Cloud = {
    configured, client, get user(){return user}, get roomChannel(){return roomChannel}, get presence(){return presence}, get displayName(){return profileName},

    async init(){
      this.bindUI();

      if(!configured){
        $('authOverlay').hidden=true;
        $('authError')?.remove();
        return;
      }

      try{
        const {data:{session}} = await client.auth.getSession();
        if(session) await this.setUser(session.user);
        else { $('authOverlay').hidden=true; this.paintGuest(); } // guest: the app opens without an account
      }catch(err){
        console.warn('NightOwl auth init:', err);
        $('authOverlay').hidden=true; this.paintGuest();
      }

      client.auth.onAuthStateChange((_event, session) => {
        if(session){
          if(user && session.user.id === user.id){ this.updateAccount(); return; }
          // defer: running queries inside the auth callback can deadlock supabase-js
          setTimeout(() => this.setUser(session.user), 0);
        }else{
          setTimeout(() => {
            user = null; profileName = 'Student';
            if(_event === 'SIGNED_OUT') this.clearLocal();
            if(_event === 'SIGNED_OUT') $('authOverlay').hidden = false;
            this.leaveRoom();
            this.updateAccount();
            document.dispatchEvent(new Event('nightowl:auth'));
          }, 0);
        }
      });
    },

    bindUI(){
      $('authForm')?.addEventListener('submit', e => this.submitAuth(e));
      document.querySelectorAll('#authForm [data-mode]').forEach(b => b.addEventListener('click', () => this.toggleAuth(b.dataset.mode)));
      document.querySelectorAll('#authForm [data-provider]').forEach(b => b.addEventListener('click', () => this.oauth(b.dataset.provider)));
      // guests are automatic: the login screen is only there if someone chooses it, and Esc leaves it
      document.addEventListener('keydown', e => { if (e.key === 'Escape' && !user && !$('authOverlay').hidden) { $('authOverlay').hidden = true; $('authError').textContent = ''; } });
      if($('authRemember')) $('authRemember').checked = keep();
      $('closeRoom')?.addEventListener('click', () => this.leaveRoom());
      $('roomMessageForm')?.addEventListener('submit', e => this.sendMessage(e));
      $('crForm')?.addEventListener('submit', e => this.submitRoom(e));
      $('crCancel')?.addEventListener('click', () => { $('crOverlay').hidden = true; });
      $('crOverlay')?.addEventListener('click', e => { if(e.target.id === 'crOverlay') $('crOverlay').hidden = true; });
      document.addEventListener('keydown', e => { if(e.key === 'Escape' && $('crOverlay')) $('crOverlay').hidden = true; });
      $('sharedTimerStart')?.addEventListener('click', () => $('startPause').click());
      $('rsFinish')?.addEventListener('click', () => $('finishTimer').click());
      $('rsReset')?.addEventListener('click', () => $('resetTimer').click());
      document.addEventListener('nightowl:timer', () => this.trackMe());
      document.addEventListener('nightowl:tasks', () => { clearTimeout(tasksTimer); tasksTimer = setTimeout(() => this.trackMe(), 400); });
      document.addEventListener('nightowl:callstate', () => this.trackMe());
      $('roomPeople')?.addEventListener('click', e => { const o = e.target.closest('[data-open]'); if(o) this.openProfile(o.dataset.open); });
      $('roomChat')?.addEventListener('click', e => { const o = e.target.closest('[data-open]'); if(o) this.openProfile(o.dataset.open, o.dataset.name); });
      $('pfOverlay')?.addEventListener('click', e => { if(e.target.id === 'pfOverlay') this.closeProfile(); });
      document.addEventListener('keydown', e => { if(e.key === 'Escape') this.closeProfile(); });
      ['pfChange','pfCam'].forEach(id => $(id)?.addEventListener('click', () => $('avatarFile').click()));
      $('avatarFile')?.addEventListener('change', e => { this.setPhoto(e.target.files[0]); e.target.value = ''; });
      $('pfRemove')?.addEventListener('click', () => this.removePhoto());
      $('pfSaveBio')?.addEventListener('click', () => this.saveBio());
      $('pwForm')?.addEventListener('submit', e => this.changePassword(e));
      $('rsTag')?.addEventListener('change', () => { if($('rsTag').value) $('subjectSelect').value = $('rsTag').value; this.trackMe(); });
    },

    async setUser(u){
      user = u;
      const meta = u.user_metadata || {};
      profileName = String(meta.display_name || meta.full_name || meta.name || u.email?.split('@')[0] || 'Student').trim().slice(0, 30) || 'Student';
      $('authOverlay').hidden = true;
      await client.from('profiles').upsert({id:u.id, display_name:profileName}, {onConflict:'id', ignoreDuplicates:true});
      await this.fetchProfiles([u.id], true);
      // the profiles table is what everyone else sees, so it wins over a stale session
      profileName = profiles[u.id]?.name || profileName;
      document.dispatchEvent(new Event('nightowl:auth'));
      this.updateAccount();
      await this.syncTasks();
      await this.syncSessions();
      if(window.renderTasks) window.renderTasks();
      if(window.renderStats) window.renderStats();
      await this.loadRooms();
      await this.openFromHash();
    },

    async openFromHash(){
      const id = pendingRoom; if(!id) return; pendingRoom = null;
      history.replaceState(null, '', location.href.split('#')[0]);
      const {data} = await client.from('rooms').select('id,name').eq('id', id).maybeSingle();
      if(data) this.joinRoom(data.id, data.name); else toast('That room was not found.');
    },

    paintTop(){
      const ta = $('topAvatar'); if(!ta) return;
      if(user){ ta.dataset.uid = user.id; ta.textContent = (profileName[0] || 'S').toUpperCase(); this.paintAv(ta); }
      else{ delete ta.dataset.uid; ta.textContent = 'M'; ta.style.backgroundImage = ''; ta.classList.remove('has-img'); }
    },

    paintGuest(){
      const guest = configured && !user;
      document.body.classList.toggle('guest', guest);
      // a guest who was sitting on a members-only page goes back to Overview
      if(guest && document.querySelector('.nav-item.active[data-members]')) document.querySelector('.nav-item[data-view="overview"]')?.click();
    },
    updateAccount(){
      this.paintGuest();
      const profile = document.querySelector('.profile');
      this.paintTop();
      const pc = $('pwCard'); if(pc) pc.hidden = !user;
      if(!profile) return;
      profile.innerHTML = `<span class="avatar"${user ? ` data-uid="${user.id}"` : ''}>${this.safe(user ? profileName[0]?.toUpperCase()||'S' : configured ? 'G' : 'M')}</span><span><b>${this.safe(user ? profileName : configured ? 'Guest' : 'My workspace')}</b></span><span class="profile-more">•••</span>`;
      if(user) this.paintAv(profile.querySelector('.avatar'));
    },

    toggleAuth(mode){
      const o = $('authOverlay'), signup = mode ? mode === 'signup' : o.dataset.mode !== 'signup';
      o.dataset.mode = signup ? 'signup' : 'signin';
      document.querySelectorAll('#authForm [data-mode]').forEach(b => { b.setAttribute('aria-selected', String((b.dataset.mode === 'signup') === signup)); b.tabIndex = (b.dataset.mode === 'signup') === signup ? 0 : -1; });
      $('authSubmit').textContent = signup ? 'Sign up' : 'Login';
      $('authPassword').autocomplete = signup ? 'new-password' : 'current-password';
      const e = $('authError'); if(e){ e.textContent = ''; e.classList.remove('ok'); }
    },

    async submitAuth(e){
      e.preventDefault();
      const errEl = $('authError');
      const say = (m, ok) => { if(errEl){ errEl.classList.toggle('ok', !!ok); errEl.textContent = m; } return false; };
      say('');
      if(!client) return say('Cloud sync is not configured.');
      const signup = $('authOverlay').dataset.mode === 'signup';
      const email = $('authEmail').value.trim(), password = $('authPassword').value, name = $('authName').value.trim(), phone = $('authPhone').value.trim();
      if(signup && !/^\+?[0-9 -]{8,20}$/.test(phone)) return say('Enter a valid phone number.');
      if(signup && name.length < 2) return say('Choose a username (at least 2 characters).');
      if(!/^\S+@\S+\.\S+$/.test(email)) return say('Enter a valid email address.');
      if(!password) return say('Enter your password.');
      if(signup && password.length < 6) return say('The password must be at least 6 characters.');
      if(signup && password !== $('authConfirm').value) return say('The passwords do not match.');
      const submit = $('authSubmit');
      submit.disabled = true;
      try{ localStorage.setItem('nightowl-remember', $('authRemember')?.checked === false ? '0' : '1'); }catch{}
      try{
        const result = signup
          ? await client.auth.signUp({email, password, options:{data:{display_name: name || 'Student', phone}}})
          : await client.auth.signInWithPassword({email, password});
        if(result.error) throw result.error;
        $('authPassword').value = ''; $('authConfirm').value = '';
        if(signup && !result.data.session){
          this.toggleAuth('signin');
          say('Check your email to confirm your account, then log in.', true);
        }else if(signup){
          toast('Account created. Welcome to NightOwl!');
        }
      }catch(err){
        say(err.message || 'Could not authenticate.');
      }finally{
        submit.disabled = false;
      }
    },

    // Google / Facebook / Discord: Supabase sends the person to the provider and back to this page
    async oauth(provider){
      const errEl = $('authError'), btns = document.querySelectorAll('#authForm [data-provider]');
      const say = m => { if(errEl){ errEl.classList.remove('ok'); errEl.textContent = m; } };
      say('');
      if(!client) return say('Cloud sync is not configured.');
      // the page reloads after the provider, so keep "Remember me" and skip the landing page for the return trip
      try{ localStorage.setItem('nightowl-remember', $('authRemember')?.checked === false ? '0' : '1'); localStorage.setItem('nightowl-entered', '1'); }catch{}
      btns.forEach(b => b.disabled = true);
      const {error} = await client.auth.signInWithOAuth({provider, options:{redirectTo: location.origin + location.pathname}});
      if(error){ btns.forEach(b => b.disabled = false); say(error.message || 'Could not sign in with ' + provider + '.'); }
    },

    async changePassword(e){
      e.preventDefault();
      const msg = $('pwMsg'), btn = $('pwSubmit');
      msg.classList.remove('ok'); msg.textContent = '';
      const cur = $('pwCurrent').value, nw = $('pwNew').value, cf = $('pwConfirm').value;
      if(!client || !user){ msg.textContent = 'Sign in first.'; return; }
      if(nw.length < 6){ msg.textContent = 'The new password must be at least 6 characters.'; return; }
      if(nw !== cf){ msg.textContent = 'The new passwords do not match.'; return; }
      if(nw === cur){ msg.textContent = 'Choose a password different from the current one.'; return; }
      btn.disabled = true;
      try{
        if(!user.email){ msg.textContent = 'This account has no email to verify.'; return; }
        const {error:e1} = await client.auth.signInWithPassword({email:user.email, password:cur});
        if(e1) throw new Error('The current password is incorrect.');
        const {error:e2} = await client.auth.updateUser({password:nw});
        if(e2) throw e2;
        $('pwForm').reset();
        msg.classList.add('ok'); msg.textContent = 'Password updated ✦';
        toast('Password changed ✦');
      }catch(err){
        msg.textContent = err.message || 'Could not change the password.';
      }finally{
        btn.disabled = false;
      }
    },

    async signOut(scope = 'local'){
      if(client) await client.auth.signOut({scope});
      user = null; profileName = 'Student';
      this.clearLocal();
      this.updateAccount();
      $('authOverlay').hidden = false;
      this.leaveRoom();
    },

    // signed-out devices should not keep the previous person's tasks and sessions
    clearLocal(){
      if(!window.data) return;
      window.data.tasks.length = 0; window.data.sessions.length = 0;
      window.store.save(window.data);
      window.renderTasks?.(); window.renderStats?.();
    },

    safe(s){ return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); },

    async syncTasks(){
      if(!user) return;
      const {data, error} = await client.from('tasks').select('*').order('created_at', {ascending:false});
      if(error){ console.warn(error.message); return; }
      const old = new Map((window.data.tasks || []).map(t => [String(t.id), t])); // keep extras if the database has no such columns yet
      window.data.tasks = data.map(t => { const o = old.get(String(t.id)) || {}; return {id:t.id, title:t.title, subject:t.subject, done:t.done, cloud:true, status:t.status ?? o.status, priority:t.priority ?? o.priority, due:t.due_date ?? o.due ?? null, subs:t.subtasks ?? o.subs ?? [], focus:t.focus_min ?? o.focus ?? 0}; });
      window.store.save(window.data);
    },

    taskExtra(task){
      return {status: task.done ? 'done' : task.status === 'doing' ? 'doing' : 'todo', priority: task.priority || 'med', due_date: task.due || null, subtasks: task.subs || [], focus_min: Math.round(task.focus || 0)};
    },
    // columns added by nightowl_tasks_v2.sql: until it is run, fall back to the basic fields
    noCols(error){
      if(!/42703|PGRST204|schema cache|does not exist/.test((error.code || '') + (error.message || ''))) return false;
      if(!this.tasksBasic){ this.tasksBasic = true; toast('Run nightowl_tasks_v2.sql in Supabase to save priority, steps and due dates online.'); }
      return true;
    },

    async saveTask(task){
      if(!user) return false;
      const base = {user_id:user.id, title:task.title, subject:task.subject, done:task.done}, ins = v => client.from('tasks').insert(v).select().single();
      let res = await ins(this.tasksBasic ? base : {...base, ...this.taskExtra(task)});
      if(res.error && !this.tasksBasic && this.noCols(res.error)) res = await ins(base);
      if(res.error){ toast(res.error.message); return false; }
      task.id = res.data.id; task.cloud = true; return true;
    },

    async updateTask(task){
      if(!user || !task.cloud) return;
      const base = {title:task.title, subject:task.subject, done:task.done}, upd = v => client.from('tasks').update(v).eq('id', task.id);
      let {error} = await upd(this.tasksBasic ? base : {...base, ...this.taskExtra(task)});
      if(error && !this.tasksBasic && this.noCols(error)) ({error} = await upd(base));
      if(error) toast(error.message);
    },

    async deleteTask(task){
      if(!user || !task.cloud) return true;
      const {data, error} = await client.from('tasks').delete().eq('id', task.id).select();
      if(error || !data?.length){ toast(error?.message || 'Could not remove this task.'); return false; }
      return true;
    },

    async syncSessions(){
      if(!user) return;
      const {data, error} = await client.from('focus_sessions').select('*').order('created_at', {ascending:false});
      if(error){ console.warn(error.message); return; }
      window.data.sessions = data.map(s => ({date:window.dayKey(new Date(s.created_at)), minutes:s.minutes, subject:s.subject, note:s.note, at:s.created_at}));
      window.store.save(window.data);
    },

    async saveSession(s){
      if(!user) return false;
      const {error} = await client.from('focus_sessions').insert({user_id:user.id, minutes:s.minutes, subject:s.subject, note:s.note});
      if(error){ toast(error.message); return false; }
      return true;
    },

    createRoom(){
      if(!user){ toast('Guests can’t create rooms. Sign in to continue.'); return; }
      $('crForm').reset(); $('crError').textContent = '';
      $('crOverlay').hidden = false; $('crName').focus();
    },

    async joinRoom(id, name){
      if(!user){ toast('Guests can’t join study rooms. Sign in to continue.'); return; }
      this.leaveRoom(false);
      currentRoom = id;
      $('activeRoomName').textContent = name;
      $('roomOverlay').dataset.room = id;
      $('roomOverlay').classList.add('open');
      $('roomChat').innerHTML = '<div class="empty">Loading room chat…</div>';
      $('roomPeople').innerHTML = '';
      $('roomPresence').textContent = 'Connecting…';
      const channel = client.channel('room-' + id, {config:{presence:{key:user.id}}});
      roomChannel = channel;
      channel.on('presence', {event:'sync'}, () => { presence = channel.presenceState(); this.renderPeople(); });
      channel.on('broadcast', {event:'call'}, ({payload}) => document.dispatchEvent(new CustomEvent('nightowl:callsignal', {detail:payload})));
      channel.on('postgres_changes', {event:'INSERT', schema:'public', table:'room_messages', filter:`room_id=eq.${id}`}, payload => this.appendMessage(payload.new));
      await channel.subscribe(async status => {
        if(roomChannel !== channel) return;
        if(status === 'SUBSCRIBED'){ await this.trackMe(); await this.loadMessages(); }
        else if(status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') $('roomPresence').textContent = 'Connection problem. Retrying…';
      });
      peopleTicker = setInterval(() => this.renderPeople(), 1000);
      document.dispatchEvent(new CustomEvent('nightowl:roomopen', {detail:{id, name}}));
    },

    trackMe(){
      if(!roomChannel || !user) return;
      const T = window.NightOwlTimer;
      const s = (T && typeof T.secs === 'function') ? T.secs() : 0;
      const running = (T && typeof T.running === 'function') ? T.running() : false;
      const D = window.data || {tasks:[], sessions:[]}, day = window.dayKey();
      return roomChannel.track({
        name: profileName,
        subject: $('rsTag').value || $('subjectSelect')?.value || 'General study',
        status: running ? 'focusing' : (s ? 'paused' : 'idle'),
        base: s, ts: Date.now(),
        td: D.tasks.filter(t => t.done).length,
        tt: D.tasks.length,
        today: D.sessions.filter(x => x.date === day).reduce((n, x) => n + x.minutes, 0),
        pv: myPv,
        call: window.NightOwlCall ? window.NightOwlCall.state() : 0,
        vid: window.NightOwlCall?.video() || ''
      });
    },

    paintAv(el){
      if(!el) return;
      const p = profiles[el.dataset.uid];
      if(p && p.avatar){ el.style.backgroundImage = `url("${p.avatar}")`; el.classList.add('has-img'); }
      else{ el.style.backgroundImage = ''; el.classList.remove('has-img'); }
    },

    paintAvatars(){ document.querySelectorAll('.av[data-uid],.avatar[data-uid],.pf-av[data-uid]').forEach(el => this.paintAv(el)); },

    async fetchProfiles(ids, force){
      const need = [...new Set(ids)].filter(i => i && (force || !(i in profiles)));
      if(!need.length) return;
      need.forEach(i => { if(!profiles[i]) profiles[i] = {}; });
      const {data, error} = await client.from('profiles').select('id,display_name,avatar_url,bio').in('id', need);
      if(error){ console.warn(error.message); return; }
      (data || []).forEach(p => { profiles[p.id] = {name:p.display_name, avatar:validAv(p.avatar_url), bio:p.bio || ''}; });
      peopleSig = '';
      this.paintNames();
      this.paintAvatars();
      if(roomChannel) this.renderPeople();
    },

    paintNames(){
      document.querySelectorAll('.msg [data-who]').forEach(el => { const n = profiles[el.dataset.who]?.name; if(n) el.textContent = n; });
      document.querySelectorAll('.msg .av[data-uid]').forEach(el => {
        const n = profiles[el.dataset.uid]?.name; if(!n) return;
        el.textContent = n[0].toUpperCase(); el.dataset.name = n; el.style.backgroundColor = `hsl(${hue(n)} 45% 38%)`;
      });
    },

    async saveName(raw){
      const name = String(raw).replace(/\s+/g, ' ').trim();
      if(!client || !user) return 'Sign in first.';
      if(name.length < 2 || name.length > 40) return 'Use 2 to 40 characters.';
      const {error} = await client.from('profiles').upsert({id:user.id, display_name:name});
      if(error) return error.message;
      const {data, error:authError} = await client.auth.updateUser({data:{display_name:name}});
      if(authError) console.warn('NightOwl name metadata:', authError.message);
      else user = data.user;
      profileName = name;
      profiles[user.id] = {...profiles[user.id], name};
      myPv = Date.now(); // tells others in the room to reload this profile
      peopleSig = '';
      this.updateAccount(); this.paintNames(); this.trackMe();
      if(roomChannel) this.renderPeople();
      document.dispatchEvent(new Event('nightowl:auth')); // refresh friends and leaderboard
      return '';
    },

    closeProfile(){
      const o = $('pfOverlay');
      if(!o || o.hidden || o.classList.contains('closing')) return;
      o.classList.add('closing');
      const wait = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 380;
      this.pfTimer = setTimeout(() => { o.hidden = true; o.classList.remove('closing'); }, wait);
    },

    openProfile(uid, fb){
      if(!uid) return;
      const p = profiles[uid] || {}, pr = presence[uid], m = pr ? pr[pr.length - 1] : null;
      const me = uid === user?.id, D = window.data || {tasks:[], sessions:[]}, day = window.dayKey();
      const name = (me ? profileName : (m?.name || p.name || fb)) || 'Student';
      $('pfName').textContent = name;
      $('pfYou').hidden = !me;
      $('pfBio').textContent = p.bio || (me ? 'Add a short line about you below.' : 'No bio yet.');
      const live = m ? (m.status === 'focusing' ? (m.base || 0) + Math.max(0, Math.floor((Date.now() - (m.ts || Date.now())) / 1000)) : (m.base || 0)) : 0;
      $('pfStatus').textContent = m
        ? (m.status === 'focusing' ? '● Focusing · ' + fmtT(live) : m.status === 'paused' ? 'Paused · ' + fmtT(live) : 'In the room · not started')
        : 'Not in this room right now';
      const src = me
        ? {today: D.sessions.filter(x => x.date === day).reduce((n, x) => n + x.minutes, 0), td: D.tasks.filter(t => t.done).length, tt: D.tasks.length, subject: m?.subject || $('subjectSelect')?.value}
        : (m || {});
      $('pfToday').textContent = src.today ?? '—';
      $('pfTasks').textContent = src.tt != null ? `${src.td}/${src.tt}` : '—';
      $('pfSubject').textContent = src.subject || '—';
      const av = $('pfAv');
      av.dataset.uid = uid;
      av.textContent = name[0].toUpperCase();
      av.style.backgroundColor = `hsl(${hue(name)} 45% 38%)`;
      this.paintAv(av);
      $('pfOwn').hidden = !me;
      $('pfCam').hidden = !me;
      if(me) $('pfBioInput').value = p.bio || '';
      clearTimeout(this.pfTimer); // reopened while it was still closing
      $('pfOverlay').classList.remove('closing');
      $('pfOverlay').hidden = false;
      document.dispatchEvent(new CustomEvent('nightowl:profile', {detail:uid}));
    },

    async saveProfile(fields, okMsg){
      if(!user) return;
      const {error} = await client.from('profiles').upsert({id:user.id, display_name:profileName, ...fields});
      if(error){
        toast(/avatar_url|bio|constraint/i.test(error.message) ? 'Run supabase/update_v2.sql in Supabase to enable photos and bio.' : error.message);
        return false;
      }
      toast(okMsg); return true;
    },

    async setPhoto(file){
      if(!file || !user) return;
      let url;
      try{ url = await toDataUrl(file, 192); }catch(err){ toast(err.message); return; }
      if(!await this.saveProfile({avatar_url:url}, 'Photo updated ✦')) return;
      profiles[user.id] = {...profiles[user.id], name:profileName, avatar:validAv(url)};
      myPv = Date.now();
      peopleSig = '';
      this.paintAvatars(); this.renderPeople(); this.trackMe();
    },

    async removePhoto(){
      if(!await this.saveProfile({avatar_url:null}, 'Photo removed')) return;
      profiles[user.id] = {...profiles[user.id], avatar:null};
      myPv = Date.now();
      peopleSig = '';
      this.paintAvatars(); this.renderPeople(); this.trackMe();
    },

    async saveBio(){
      const bio = $('pfBioInput').value.trim().slice(0, 160);
      if(!await this.saveProfile({bio}, 'Saved ✦')) return;
      profiles[user.id] = {...profiles[user.id], bio};
      $('pfBio').textContent = bio || 'Add a short line about you below.';
    },

    renderPeople(){
      const now = Date.now(), rank = {focusing:0, paused:1, idle:2};
      const list = Object.entries(presence).map(([key, a]) => ({key, ...a[a.length - 1]}));
      list.sort((x, y) => (rank[x.status] ?? 3) - (rank[y.status] ?? 3) || String(x.name).localeCompare(String(y.name)));
      list.forEach(p => { if(p.pv && p.key !== user?.id && seenPv[p.key] !== p.pv){ seenPv[p.key] = p.pv; this.fetchProfiles([p.key], true); } });
      this.fetchProfiles(list.map(p => p.key));
      const live = p => p.status === 'focusing' ? (p.base || 0) + Math.max(0, Math.floor((now - (p.ts || now)) / 1000)) : (p.base || 0);
      const sig = JSON.stringify(list.map(p => [p.key, p.name, p.subject, p.status, p.base, p.ts, p.call, profiles[p.key]?.avatar ? 1 : 0]));
      if(sig !== peopleSig){
        peopleSig = sig;
        $('roomPeople').innerHTML = list.map(p => {
          const name = String(p.name || 'Student');
          const st = p.status === 'focusing'
            ? `<span class="st on"><i></i><span data-live="${this.safe(p.key)}">${fmtT(live(p))}</span></span>`
            : p.status === 'paused'
              ? `<span class="st">Paused ${fmtT(live(p))}</span>`
              : '<span class="st">Not started</span>';
          const ci = p.call ? `<span class="callico" title="In the call">${p.call === 2 ? '🔇' : '🎙'}</span>` : '';
          return `<div class="person"><span class="av" data-uid="${this.safe(p.key)}" data-open="${this.safe(p.key)}" role="button" tabindex="0" title="View profile" style="background-color:hsl(${hue(name)} 45% 38%)">${this.safe(name[0].toUpperCase())}</span><div class="pn" data-open="${this.safe(p.key)}"><b>${this.safe(name)}${p.key === user?.id ? ' <em>you</em>' : ''}</b><small>${this.safe(p.subject || '')}</small></div>${ci}${st}</div>`;
        }).join('');
        this.paintAvatars();
        window.NightOwlCall?.paint();
      }else{
        $('roomPeople').querySelectorAll('[data-live]').forEach(el => {
          const p = list.find(x => x.key === el.dataset.live);
          if(p) el.textContent = fmtT(live(p));
        });
      }
      document.dispatchEvent(new CustomEvent('nightowl:people', {detail:list.map(p => p.key)}));
      const n = list.length;
      $('roomPresence').textContent = `${n} in this room`;
      $('focusingCount').textContent = `${list.filter(p => p.status === 'focusing').length} focusing`;
      $('rsBadge').textContent = n;
    },

    async loadMessages(){
      const {data, error} = await client.from('room_messages').select('*').eq('room_id', currentRoom).order('created_at', {ascending:true}).limit(80);
      if(error){ $('roomChat').innerHTML = `<div class="empty">${this.safe(error.message)}</div>`; return; }
      $('roomChat').innerHTML = '';
      data.forEach(m => this.appendMessage(m));
      $('roomChat').scrollTop = $('roomChat').scrollHeight;
      this.fetchProfiles(data.map(m => m.user_id));
    },

    appendMessage(m){
      if(!m || document.querySelector(`[data-message="${m.id}"]`)) return;
      const mine = m.user_id === user?.id, nm = String(m.display_name || 'Student');
      const el = document.createElement('div');
      el.className = 'msg' + (mine ? ' mine' : '');
      el.dataset.message = m.id;
      const av = document.createElement('span');
      av.className = 'av';
      av.dataset.uid = m.user_id;
      av.dataset.open = m.user_id;
      av.dataset.name = nm;
      av.setAttribute('role', 'button');
      av.title = 'View profile';
      av.style.backgroundColor = `hsl(${hue(nm)} 45% 38%)`;
      av.textContent = nm[0].toUpperCase();
      this.paintAv(av);
      this.fetchProfiles([m.user_id]);
      const box = document.createElement('div'), head = document.createElement('div');
      head.className = 'msg-head';
      const b = document.createElement('b'); b.textContent = mine ? 'You' : (profiles[m.user_id]?.name || nm);
      if(!mine) b.dataset.who = m.user_id;
      const t = document.createElement('small'); t.textContent = new Date(m.created_at).toLocaleTimeString([], {hour:'numeric', minute:'2-digit'});
      head.append(b, t);
      const p = document.createElement('p');
      String(m.body).split(/(https?:\/\/[^\s]+)/g).forEach(part => {
        if(/^https?:\/\//.test(part)){
          const a = document.createElement('a'); a.href = part; a.textContent = part; a.target = '_blank'; a.rel = 'noopener noreferrer'; p.append(a);
        }else p.append(part);
      });
      box.append(head, p);
      el.append(av, box);
      $('roomChat').append(el);
      this.paintNames();
      $('roomChat').scrollTop = $('roomChat').scrollHeight;
    },

    async sendMessage(e){
      e.preventDefault();
      const input = $('roomMessage'), body = input.value.trim();
      if(!body || !currentRoom) return;
      input.value = ''; // clear at once so a fast second Enter cannot send it twice
      const {error} = await client.from('room_messages').insert({room_id:currentRoom, user_id:user.id, display_name:profileName, body});
      if(error){ toast(error.message); if(!input.value) input.value = body; }
    },

    leaveRoom(close = true){
      document.dispatchEvent(new Event('nightowl:roomleave'));
      if(roomChannel){ client.removeChannel(roomChannel); roomChannel = null; }
      clearInterval(peopleTicker); peopleTicker = null;
      presence = {}; peopleSig = ''; currentRoom = null;
      if(close){
        $('roomOverlay').classList.remove('open');
        if(document.fullscreenElement) document.exitFullscreen?.();
      }
    }
  };
  window.NightOwlCloud = Cloud;
  document.addEventListener('DOMContentLoaded', () => Cloud.init());
})();
;

/* ===== sounds.js ===== */
/* NightOwl ambient sounds — generated in the browser with Web Audio (no downloads) */
(() => {
  const chips = document.querySelectorAll('[data-sound]');
  const vols = [...document.querySelectorAll('[data-vol]')], vol = vols[0];
  if (!chips.length || !vol) return;
  let ctx, master, noiseBufs = {}, nodes = {}, chordTimer = null, lofiVoices = [], step = 0;
  const CHORDS = [[174.61,220,261.63,329.63],[164.81,196,246.94,293.66],[146.83,174.61,220,261.63],[130.81,164.81,196,246.94]];

  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = vol.value / 100; master.connect(ctx.destination);
  }
  function noise(kind) {
    if (noiseBufs[kind]) return noiseBufs[kind];
    const len = ctx.sampleRate * 3, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return (noiseBufs[kind] = buf);
  }
  function loop(kind, filters, level) {
    const src = ctx.createBufferSource(); src.buffer = noise(kind); src.loop = true;
    const g = ctx.createGain(); g.gain.value = 0;
    let n = src; filters.forEach(f => { const x = ctx.createBiquadFilter(); x.type = f[0]; x.frequency.value = f[1]; n.connect(x); n = x; });
    n.connect(g); g.connect(master); src.start();
    return { gain: g, level };
  }
  function build(name) {
    if (name === 'rain') return loop('white', [['highpass', 900], ['lowpass', 7500]], 0.22);
    if (name === 'brown') return loop('brown', [['lowpass', 600]], 0.9);
    const g = ctx.createGain(); g.gain.value = 0; g.connect(master);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 800; lp.connect(g);
    const lfo = ctx.createOscillator(), lfoG = ctx.createGain(); lfo.frequency.value = 0.15; lfoG.gain.value = 0.03;
    lfo.connect(lfoG); lfoG.connect(g.gain); lfo.start();
    CHORDS[0].forEach(f => [0, 6].forEach(det => {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f; o.detune.value = det;
      const v = ctx.createGain(); v.gain.value = 0.12; o.connect(v); v.connect(lp); o.start(); lofiVoices.push({ o, i: lofiVoices.length >> 1 });
    }));
    return { gain: g, level: 0.35 };
  }
  function chordTick() {
    step = (step + 1) % CHORDS.length;
    lofiVoices.forEach(v => v.o.frequency.linearRampToValueAtTime(CHORDS[step][v.i], ctx.currentTime + 2.5));
  }
  chips.forEach(btn => btn.addEventListener('click', () => {
    init();
    const name = btn.dataset.sound, on = !btn.classList.contains('on');
    if (!nodes[name]) nodes[name] = build(name);
    const n = nodes[name];
    n.gain.gain.cancelScheduledValues(ctx.currentTime);
    n.gain.gain.linearRampToValueAtTime(on ? n.level : 0, ctx.currentTime + 1);
    document.querySelectorAll('[data-sound="' + name + '"]').forEach(b => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    if (name === 'lofi') { clearInterval(chordTimer); if (on) chordTimer = setInterval(chordTick, 8000); }
  }));
  vols.forEach(v => v.addEventListener('input', () => { vols.forEach(o => o.value = v.value); if (master) master.gain.value = v.value / 100; }));
})();
;

/* ===== room.js ===== */
/* NightOwl immersive study room: scenes, dock, panels, invite link */
(() => {
  const $ = id => document.getElementById(id);
  const stage = $('roomStage'), ov = $('roomOverlay');
  if(!stage || !ov) return;
  // room bar: one floating capsule, thin dividers between the button groups
  const R = '#roomStage .rs-dock';
  document.head.insertAdjacentHTML('beforeend', `<style>
  ${R}{gap:0;padding:6px;width:max-content;max-width:calc(100% - 12px);border-radius:999px;background:#0c0c0ed9;border:1px solid #ffffff17;box-shadow:0 18px 45px #0009,inset 0 1px 0 #ffffff12;-webkit-backdrop-filter:blur(18px) saturate(1.4);backdrop-filter:blur(18px) saturate(1.4)}
  ${R} .rs-pill{position:relative;gap:4px;padding:0;background:none;border:0;border-radius:0;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none}
  ${R} .rs-pill+.rs-pill{margin-left:6px;padding-left:7px}
  ${R} .rs-pill+.rs-pill::before{content:"";position:absolute;left:0;top:10px;bottom:10px;width:1px;background:#ffffff1f}
  ${R} .rs-pill button{width:40px;min-width:40px;height:40px;padding:0;border-radius:50%;transition:background .18s,color .18s,transform .18s}
  @media (hover:hover){${R} .rs-pill button:not(.live):hover{background:#a78bfa40;color:#fff;transform:translateY(-2px)}}
  ${R} .rs-pill button:focus-visible{outline:2px solid #a78bfa;outline-offset:1px}
  ${R} :is(#rsTasksBtn,#rsPeopleBtn,#rsChatBtn){opacity:1}
  ${R} :is(#rsTasksBtn,#rsPeopleBtn,#rsChatBtn):not(.off){background:#a78bfa33;color:#d8c9ff}
  ${R} #rsMute.off{opacity:1;background:#e5484d33;color:#ff9a9d}
  ${R} .rs-pill em{top:-3px;right:-3px;background:#8f70ff;border:2px solid #0c0c0e;font-weight:700}
  ${R} .rs-clock{padding:0 10px;font:600 14px var(--display);font-variant-numeric:tabular-nums;white-space:nowrap}
  @media (max-width:520px){${R}{padding:4px}${R} .rs-pill{gap:0}${R} .rs-pill+.rs-pill{margin-left:3px;padding-left:4px}${R} .rs-pill button{width:34px;min-width:34px;height:38px}}
  </style>`);
  const SCENES = [['twilight', 'Twilight'], ['night', 'Starry night'], ['aurora', 'Aurora'], ['golden', 'Golden hour']];
  let si = 0;
  try { si = Math.max(0, SCENES.findIndex(s => s[0] === localStorage.getItem('nightowl-scene'))); } catch {}
  const setScene = (i, say) => {
    si = (i + SCENES.length) % SCENES.length;
    stage.dataset.scene = SCENES[si][0];
    try { localStorage.setItem('nightowl-scene', SCENES[si][0]); } catch {}
    if(say && window.toast) window.toast('Scene: ' + SCENES[si][1]);
  };
  setScene(si);
  $('rsStars').innerHTML = Array.from({length:80}, () => `<i style="left:${Math.random()*100}%;top:${Math.random()*62}%;width:${1+Math.random()*2}px;height:${1+Math.random()*2}px;animation-delay:${-Math.random()*4}s"></i>`).join('');
  $('rsFlies').innerHTML = Array.from({length:16}, () => `<i style="left:${Math.random()*100}%;top:${62+Math.random()*33}%;animation-duration:${6+Math.random()*8}s;animation-delay:${-Math.random()*10}s"></i>`).join('');
  const pines = Array.from({length:70}, (_, i) => { const x = i * 21 + Math.random() * 14, edge = Math.abs(x - 720) / 720, h = 25 + edge * edge * 150 + Math.random() * 35, w = h * .22; return `M${x} ${220-h}l${w*.6} ${h*.4}h${-w*.25}l${w*.65} ${h*.35}h${-w*2}l${w*.65} ${-h*.35}h${-w*.25}Z`; }).join('');
  $('rsFlies').insertAdjacentHTML('beforebegin', `<i class="rs-shoot"></i><svg class="rs-pines" viewBox="0 0 1440 220" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><path d="${pines}M0 205Q720 185 1440 205V220H0Z"/><g transform="translate(1040 160)"><path class="hut" d="M0 25L30 0L60 25V55H0Z"/><path class="win" d="M12 30h13v13H12zM36 30h13v13H36z"/></g></svg>`);
  const tick = () => { $('rsClock').textContent = new Date().toLocaleTimeString([], {hour:'numeric', minute:'2-digit'}); };
  tick(); setInterval(tick, 20000);
  $('rsScene').addEventListener('click', () => setScene(si + 1, true));
  $('rsFull').addEventListener('click', () => { if(document.fullscreenElement) document.exitFullscreen(); else stage.requestFullscreen?.().catch(() => {}); });
  $('rsMusic').addEventListener('click', () => $('rsSounds')?.classList.toggle('open'));
  const narrow = () => innerWidth < 900;
  const panels = {people:['rsPeopleBtn', 'hide-people'], chat:['rsChatBtn', 'hide-chat'], tasks:['rsTasksBtn', 'hide-tasks']};
  const setHidden = (k, hide) => { const [b, cls] = panels[k]; stage.classList.toggle(cls, hide); $(b).classList.toggle('off', hide); };
  Object.keys(panels).forEach(k => $(panels[k][0]).addEventListener('click', () => {
    const hide = !stage.classList.contains(panels[k][1]);
    setHidden(k, hide);
    if(!hide && narrow()) Object.keys(panels).filter(o => o !== k).forEach(o => setHidden(o, true));
  }));
  $('rsInvite').addEventListener('click', async () => {
    const id = ov.dataset.room; if(!id) return;
    const link = location.href.split('#')[0] + '#room=' + id;
    try { await navigator.clipboard.writeText(link); window.toast?.('Invite link copied ✦'); }
    catch { prompt('Copy the invite link:', link); }
  });
  document.addEventListener('nightowl:roomopen', () => {
    $('rsSounds')?.classList.remove('open');
    setHidden('tasks', true);
    if(narrow()){ setHidden('people', true); setHidden('chat', true); }
    else { setHidden('people', false); setHidden('chat', false); }
  });
})();
;

/* ===== call.js ===== */
/* NightOwl voice call: WebRTC mesh, signaled over the room's Supabase Realtime channel.
   Add TURN servers to ICE below if some users sit behind strict networks. */
(() => {
  const $ = id => document.getElementById(id);
  const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
  const MAX_IN_CALL = 6;
  let stream = null, active = false, muted = false, ctx = null, timer = null;
  let video = null, kind = '', busy = false;
  const vids = {}, pcs = {}, meters = {}, speak = {}, pend = {}, queue = {};
  const C = () => window.NightOwlCloud, me = () => C()?.user?.id;
  const say = m => window.toast && window.toast(m);
  const send = p => C()?.roomChannel?.send({ type: 'broadcast', event: 'call', payload: { from: me(), ...p } });
  const announce = () => document.dispatchEvent(new Event('nightowl:callstate'));

  function ui() {
    const b = $('rsCall'), m = $('rsMute');
    b.classList.toggle('live', active); b.title = active ? 'Leave call' : 'Join voice call'; b.setAttribute('aria-label', b.title);
    m.hidden = !active; m.innerHTML = window.nightIcon(muted ? 'micOff' : 'mic'); m.classList.toggle('off', muted);
    $('rsCam').hidden = !active; $('rsShare').hidden = !active || !navigator.mediaDevices?.getDisplayMedia;
    $('rsCam').classList.toggle('live', kind === 'cam'); $('rsShare').classList.toggle('live', kind === 'screen');
  }
  function tiles() {
    const box = $('rsVideos'), want = {};
    if (active && video) want[me()] = { s: new MediaStream([video]), k: kind, n: 'You' };
    if (active) Object.entries(vids).forEach(([id, s]) => { const p = C()?.presence?.[id]?.at(-1); if (p?.vid) want[id] = { s, k: p.vid, n: p.name }; });
    [...box.children].forEach(el => { if (!want[el.dataset.id]) el.remove(); });
    Object.entries(want).forEach(([id, w]) => {
      let el = box.querySelector(`[data-id="${id}"]`);
      if (!el) {
        el = document.createElement('figure'); el.dataset.id = id; el.title = 'Click to enlarge';
        el.innerHTML = '<video autoplay muted playsinline></video><figcaption></figcaption>';
        el.onclick = () => el.classList.toggle('big'); box.append(el);
      }
      el.classList.toggle('mirror', id === me() && w.k === 'cam');
      el.lastChild.textContent = w.n + (w.k === 'screen' ? ' (screen)' : '');
      const v = el.firstChild; if (v.srcObject?.getVideoTracks()[0] !== w.s.getVideoTracks()[0]) { v.srcObject = w.s; v.play?.().catch(() => {}); }
    });
  }
  function setVideo(track, k) {
    video?.stop(); video = track; kind = track ? k : '';
    Object.values(pcs).forEach(st => { if (st.vs) st.vs.replaceTrack(track).catch(console.warn); else if (track) st.vs = st.pc.addTrack(track, stream); });
    ui(); tiles(); announce();
  }
  async function toggle(k) {
    if (!active || busy) return;
    if (kind === k) return setVideo(null);
    busy = true;
    try {
      const md = navigator.mediaDevices;
      const s = await (k === 'cam' ? md.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { max: 24 } } }) : md.getDisplayMedia({ video: { frameRate: { max: 15 } } }));
      const t = s.getVideoTracks()[0];
      if (!active) return t.stop();
      t.onended = () => { if (video === t) setVideo(null); };
      setVideo(t, k);
    } catch { say(k === 'cam' ? 'Camera blocked. Allow it in your browser settings.' : 'Screen sharing was cancelled or blocked.'); }
    finally { busy = false; }
  }
  function paint() { document.querySelectorAll('.person .av[data-uid]').forEach(el => el.classList.toggle('speaking', !!speak[el.dataset.uid])); }
  function meter(id, s) {
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); ctx.resume?.();
      const an = ctx.createAnalyser(); an.fftSize = 256; ctx.createMediaStreamSource(s).connect(an);
      meters[id] = { an, buf: new Uint8Array(an.frequencyBinCount) };
    } catch {}
  }
  function tick() {
    for (const [id, m] of Object.entries(meters)) {
      m.an.getByteTimeDomainData(m.buf); let s = 0; for (const v of m.buf) { const x = (v - 128) / 128; s += x * x; }
      const on = Math.sqrt(s / m.buf.length) > 0.04 && !(id === me() && muted);
      if (speak[id] !== on) { speak[id] = on; paint(); }
    }
  }
  function attach(id, s) {
    let a = document.getElementById('ca-' + id);
    if (!a) { a = document.createElement('audio'); a.id = 'ca-' + id; a.autoplay = true; a.setAttribute('playsinline', ''); $('callAudio').append(a); }
    a.srcObject = s; a.play?.().catch(() => {}); meter(id, s);
  }
  function drop(id) {
    const st = pcs[id]; if (st) { try { st.pc.close(); } catch {} delete pcs[id]; }
    document.getElementById('ca-' + id)?.remove(); delete meters[id]; delete speak[id]; delete pend[id]; delete vids[id]; tiles(); paint();
  }
  function peer(id) {
    if (pcs[id]) return pcs[id];
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const st = pcs[id] = { pc, making: false, ignore: false, polite: me() > id };
    stream?.getTracks().forEach(t => pc.addTrack(t, stream));
    if (video) st.vs = pc.addTrack(video, stream);
    pc.onicecandidate = e => {
      if (!e.candidate) return;
      (pend[id] = pend[id] || []).push(e.candidate);
      if (pend[id].length === 1) setTimeout(() => { const list = pend[id]; pend[id] = []; if (list && list.length) send({ t: 'ice', to: id, list }); }, 200);
    };
    pc.ontrack = e => { if (e.track.kind === 'video') { vids[id] = new MediaStream([e.track]); tiles(); } else attach(id, e.streams[0]); };
    pc.onnegotiationneeded = async () => {
      try { st.making = true; await pc.setLocalDescription(); send({ t: 'sdp', to: id, description: pc.localDescription }); }
      catch (err) { console.warn(err); } finally { st.making = false; }
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') { say('A call connection failed. Strict networks may need a TURN server.'); drop(id); } else if (pc.connectionState === 'closed') drop(id); };
    return st;
  }
  async function onSdp({ from, description }) {
    const st = peer(from), pc = st.pc;
    const collision = description.type === 'offer' && (st.making || pc.signalingState !== 'stable');
    st.ignore = !st.polite && collision; if (st.ignore) return;
    await pc.setRemoteDescription(description);
    if (description.type === 'offer') { await pc.setLocalDescription(); send({ t: 'sdp', to: from, description: pc.localDescription }); }
  }
  async function onIce({ from, list }) {
    const st = pcs[from]; if (!st) return;
    for (const c of list || []) { try { await st.pc.addIceCandidate(c); } catch (e) { if (!st.ignore) console.warn(e); } }
  }
  document.addEventListener('nightowl:callsignal', e => {
    const m = e.detail || {}; if (!active || !m.from || m.from === me()) return;
    if (m.to && m.to !== me()) return;
    if (m.t === 'leave') return drop(m.from);
    if (m.t === 'join') { peer(m.from); return; }
    queue[m.from] = (queue[m.from] || Promise.resolve()).then(() => m.t === 'sdp' ? onSdp(m) : m.t === 'ice' ? onIce(m) : null).catch(err => console.warn(err));
  });
  async function join() {
    if (active) return;
    if (!C()?.roomChannel) { say('Join a room first.'); return; }
    if (!navigator.mediaDevices?.getUserMedia) { say('Calls need a secure (https) connection.'); return; }
    const inCall = Object.values(C().presence || {}).filter(a => a[a.length - 1]?.call).length;
    if (inCall >= MAX_IN_CALL) { say('This call is full (' + MAX_IN_CALL + ' people).'); return; }
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch { say('Microphone blocked. Allow it in your browser settings.'); return; }
    active = true; muted = false; ui(); meter(me(), stream); timer = setInterval(tick, 150);
    send({ t: 'join' }); announce(); say('You joined the call 🎙');
  }
  function leave(silent) {
    if (!active) return;
    send({ t: 'leave' }); video?.stop(); video = null; kind = '';
    Object.keys(pcs).forEach(drop); stream?.getTracks().forEach(t => t.stop()); stream = null;
    clearInterval(timer); delete meters[me()]; delete speak[me()]; active = false; muted = false; ui(); tiles(); paint(); announce();
    if (!silent) say('You left the call');
  }
  $('rsCam').addEventListener('click', () => toggle('cam'));
  $('rsShare').addEventListener('click', () => toggle('screen'));
  $('rsCall').addEventListener('click', () => active ? leave() : join());
  $('rsMute').addEventListener('click', () => { if (!stream) return; muted = !muted; stream.getAudioTracks().forEach(t => t.enabled = !muted); ui(); announce(); });
  document.addEventListener('nightowl:roomleave', () => leave(true));
  document.addEventListener('nightowl:people', e => { const keys = e.detail || []; Object.keys(pcs).forEach(id => { if (!keys.includes(id)) drop(id); }); tiles(); });
  window.addEventListener('beforeunload', () => { if (active) send({ t: 'leave' }); });
  window.NightOwlCall = { state: () => active ? (muted ? 2 : 1) : 0, paint, video: () => kind };
})();
;

/* ===== friends.js ===== */
/* NightOwl friend requests (needs update_v3.sql) */
(() => {
  const $ = id => document.getElementById(id);
  const C = () => window.NightOwlCloud, me = () => C()?.user?.id;
  const say = m => window.toast?.(m);
  let list = [], found = [], searchSeq = 0, profileId = null, typing = null;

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
    await load();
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
      chip.parentElement.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === chip));
    }
  });
  $('pfFriend').addEventListener('click', () => { const f = rel(profileId); act(f ? 'accept' : 'add', f ? f.id : profileId); });
  document.addEventListener('nightowl:profile', e => { profileId = e.detail; paintProfile(); });
  document.addEventListener('nightowl:auth', () => { found = []; $('frSearch').value = ''; load(); });
  document.querySelector('.nav-item[data-view="friends"]').addEventListener('click', load);
  setInterval(() => { if (me() && !document.hidden) load(); }, 45000);
})();
;

/* ===== app.js ===== */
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
// phone-style notifications: newest goes under the others, each leaves when its own time is up
const tnStack = document.createElement('div');
tnStack.id = 'tnStack';
document.body.append(tnStack);
// in fullscreen only the fullscreen element is drawn, so the stack has to move inside it
document.addEventListener('fullscreenchange', () => (document.fullscreenElement || document.body).append(tnStack));
function toast(msg, detail) {
  const text = String(msg).replace(/\s*[✦✧]/g, '').trim();
  const path = /removed|deleted/i.test(text) ? 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6'
    : /[✦✧]/.test(msg) ? 'M5 12l5 5 9-10' : 'M12 11v6M12 7h.01';
  const make = (tag, cls, value) => { const e = document.createElement(tag); e.className = cls; if (value) e.textContent = value; return e; };
  const card = make('div', 'tn-card'), icon = make('span', 'tn-ico'), body = make('div', 'tn-body');
  card.setAttribute('role', 'status');
  icon.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  body.append(make('b', '', text), make('small', '', detail || 'NightOwl'));
  card.append(icon, body, make('span', 'tn-time', 'now'));
  tnStack.append(card);
  const live = tnStack.querySelectorAll('.tn-card.timed:not(.out)');
  if (live.length >= 5) live[0].remove(); // keep the screen clear
  card.classList.add('timed');
  setTimeout(() => {
    card.style.marginBottom = `-${card.offsetHeight + 10}px`; // the ones below slide up
    card.classList.add('out');
    setTimeout(() => card.remove(), 350);
  }, 4000);
}
document.head.insertAdjacentHTML('beforeend', `<style>
  #tnStack{position:fixed;z-index:10001;top:calc(24px + env(safe-area-inset-top,0px));right:24px;width:min(340px,calc(100vw - 24px));display:flex;flex-direction:column;gap:10px;pointer-events:none}
  #tnStack .tn-card{box-sizing:border-box;display:flex;align-items:center;gap:13px;padding:14px 18px 14px 14px;background:#fff;color:#0d0d10;border:1px solid #0000000f;border-radius:24px;box-shadow:0 14px 36px #0005;transition:opacity .25s,transform .3s,margin .35s;animation:tn-in .35s cubic-bezier(.2,.9,.25,1)}
  #tnStack .tn-card.out{opacity:0;transform:translateX(28px)}
  #tnStack .tn-ico{flex:none;width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:#f1f1f3}
  #tnStack svg{width:20px;height:20px;fill:none;stroke:#0d0d10;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
  #tnStack .tn-body{flex:1;min-width:0;overflow-wrap:anywhere}
  #tnStack b{display:block;font:700 14px/1.35 var(--font)}
  #tnStack small{display:block;margin-top:2px;font:400 12px var(--font);color:#8b8b93;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  #tnStack .tn-time{align-self:flex-start;margin-top:4px;font:400 12px var(--font);color:#9a9aa2}
  /* the admin announcement is the same card; it stays until closed */
  #tnStack #admNews{position:static;width:auto;margin:0;transform:none;align-items:flex-start;pointer-events:auto}
  #tnStack #admNews[hidden]{display:none}
  #tnStack #admNews p{margin:3px 0 0;font:400 12px/1.5 var(--font);color:#55555d;white-space:pre-wrap;max-height:30vh;overflow:auto}
  #tnStack #admNewsX{flex:none;width:28px;height:28px;padding:0;display:grid;place-items:center;border:0;border-radius:50%;background:#f1f1f3;cursor:pointer}
  #tnStack #admNewsX svg{width:13px;height:13px}
  @keyframes tn-in{from{opacity:0;transform:translateX(28px)}}
  @media (max-width:520px){#tnStack{right:12px;top:calc(16px + env(safe-area-inset-top,0px))}}
  @media (prefers-reduced-motion:reduce){#tnStack .tn-card{animation:none;transition:none}}
</style>`);
function navigate(view) {
  const toTasks = view === 'tasks'; if (toTasks) view = 'stats'; // tasks now live inside Statistics
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === view));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.tab[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $('pageName').textContent = ({
    overview: 'Overview',
    focus: 'Focus timer',
    rooms: 'Study rooms',
    friends: 'Friends',
    leaderboard: 'Leaderboard',
    stats: 'Statistics',
    cards: 'Surprise cards',
    plans: 'Plans',
    settings: 'Options'
  })[view];
  $('sidebar').classList.remove('open');
  if (view === 'stats' || view === 'overview') renderTasks();
  if (view === 'stats') renderStats();
  if (toTasks) document.getElementById('tasks')?.scrollIntoView(); else window.scrollTo(0, 0);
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
/* ---- Tasks: board columns, priority, due date, steps, focus, ••• menu (main page + study room) ---- */
const TK_PRI = { high: 3, med: 2, low: 1 }, TK_PRI_NAME = { high: 'High', med: 'Medium', low: 'Low' };
const TK_COLS = [['todo', 'To do', 'Nothing planned yet'], ['doing', 'In progress', 'Drag a task here when you start it'], ['done', 'Done', 'Finished tasks land here']];
const tkSvg = p => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const TK_I = {
  play: tkSvg('<path d="M8 5.500v13L18.500 12z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'),
  more: tkSvg('<circle cx="5" cy="12" r="1.700" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.700" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.700" fill="currentColor" stroke="none"/>'),
  steps: tkSvg('<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>'),
  clock: tkSvg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  grip: tkSvg('<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3"/>')
};
let tkMode = 'board', tkFocusId = null, tkFold = true, tkDrag = null;
try { tkMode = localStorage.getItem('nightowl-taskview') === 'list' ? 'list' : 'board'; } catch {}
const tkOpen = new Set();
const tkFind = id => data.tasks.find(t => String(t.id) === String(id));
const tkStatus = t => t.done ? 'done' : t.status === 'doing' ? 'doing' : 'todo';
const tkNorm = t => { t.priority = TK_PRI[t.priority] ? t.priority : 'med'; t.subs = Array.isArray(t.subs) ? t.subs : []; t.focus = +t.focus || 0; t.status = tkStatus(t); return t; };
const tkSort = list => list.slice().sort((a, b) => TK_PRI[b.priority] - TK_PRI[a.priority] || (a.due || '9999').localeCompare(b.due || '9999'));
const tkTime = m => m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
function tkDue(t) {
  if (!t.due) return null;
  const today = dayKey(), tomorrow = dayKey(new Date(Date.now() + 864e5)), label = new Date(t.due + 'T00:00').toLocaleDateString('en', { month: 'short', day: 'numeric' });
  if (t.done) return { cls: '', txt: label };
  if (t.due < today) return { cls: 'late', txt: 'Overdue · ' + label };
  if (t.due === today) return { cls: 'today', txt: 'Today' };
  if (t.due === tomorrow) return { cls: 'soon', txt: 'Tomorrow' };
  return { cls: '', txt: label };
}
function tkCard(t) {
  const due = tkDue(t), n = t.subs.length, d = t.subs.filter(s => s.d).length, esc = escapeHtml;
  const steps = tkOpen.has(String(t.id)) ? `<div class="tk-subs">${t.subs.map((s, i) => `<label class="tk-step ${s.d ? 'on' : ''}"><input type="checkbox" data-step="${t.id}|${i}" ${s.d ? 'checked' : ''}><span>${esc(s.t)}</span><button type="button" data-stepdel="${t.id}|${i}" aria-label="Remove step">✕</button></label>`).join('')}<form class="tk-add" data-stepadd="${t.id}"><input maxlength="60" placeholder="Add a step…" aria-label="Add a step" autocomplete="off"><button aria-label="Add step">＋</button></form></div>` : '';
  return `<div class="tk ${t.done ? 'done' : ''} ${String(t.id) === tkFocusId ? 'now' : ''}" data-tk="${t.id}">
    <span class="tk-grip" draggable="true" title="Drag to another column" aria-hidden="true">${TK_I.grip}</span>
    <div class="tk-body">
      <div class="tk-top"><input class="task-check" type="checkbox" data-task="${t.id}" ${t.done ? 'checked' : ''} aria-label="Mark as done"><b class="tk-title">${esc(t.title)}</b>
        <button type="button" class="tk-btn" data-focus="${t.id}" title="Focus on this task" aria-label="Focus on this task">${TK_I.play}</button>
        <button type="button" class="tk-btn" data-tkmenu="${t.id}" title="More options" aria-label="More options">${TK_I.more}</button></div>
      <div class="tk-meta"><span class="tk-chip pri ${t.priority}">${TK_PRI_NAME[t.priority]}</span><span class="tk-chip">${esc(t.subject)}</span>${due ? `<span class="tk-chip due ${due.cls}">${due.txt}</span>` : ''}<button type="button" class="tk-chip steps" data-steps="${t.id}">${TK_I.steps}${n ? `${d}/${n}` : 'Steps'}</button>${t.focus ? `<span class="tk-chip">${TK_I.clock}${tkTime(t.focus)}</span>` : ''}</div>
      ${n ? `<div class="tk-bar"><i style="width:${Math.round(d / n * 100)}%"></i></div>` : ''}${steps}
    </div></div>`;
}
function tkBoard(list, mode) {
  const cols = TK_COLS.map(([k, name, hint]) => {
    const items = tkSort(list.filter(t => t.status === k)), room = mode === 'room', fold = room && k === 'done' && tkFold;
    return `<section class="tk-col ${k} ${fold ? 'folded' : ''}" data-col="${k}"><header ${room && k === 'done' ? 'data-fold tabindex="0" role="button" title="Show or hide finished tasks"' : ''}><i class="tk-dot ${k}"></i><span>${name}</span><b>${items.length}</b></header>${fold ? '' : `<div class="tk-cards">${items.length ? items.map(tkCard).join('') : `<p class="tk-hint">${hint}</p>`}</div>`}</section>`;
  }).join('');
  return `<div class="tk-board ${mode}">${cols}</div>`;
}
// save a changed task everywhere
function tkSave(t, stats) { store.save(data); window.NightOwlCloud?.updateTask(t); renderTasks(); if (stats) renderStats(); }
function tkMove(t, st) { t.status = st; t.done = st === 'done'; if (t.done && String(t.id) === tkFocusId) tkFocusId = null; tkSave(t, true); }
function tkAdd(task) {
  data.tasks.unshift(tkNorm(task)); store.save(data); renderTasks();
  if (window.NightOwlCloud?.user) {
    window.NightOwlCloud.saveTask(task).then(ok => {
      if (ok && task.removed) window.NightOwlCloud.deleteTask(task); // removed while it was still saving
      if (ok) { store.save(data); renderTasks(); }
    });
  }
}
function tkPaintNow() {
  const t = tkFocusId && tkFind(tkFocusId); if (!t) tkFocusId = null;
  ['tkNow', 'rsNow'].forEach(id => { const el = $(id); if (!el) return; el.hidden = !t; if (t) el.innerHTML = `<span>Focusing on</span><b>${escapeHtml(t.title)}</b><button type="button" data-unfocus aria-label="Stop focusing on this task">✕</button>`; });
}
function tkFocus(id) {
  const t = tkFind(id); if (!t) return;
  tkFocusId = String(t.id);
  if (tkStatus(t) !== 'doing') tkMove(t, 'doing'); else renderTasks();
  if (!window.NightOwlTimer.running()) $('startPause').click();
}
// minutes of a saved session go to the task being focused on
function tkCredit(min) {
  const t = tkFocusId && tkFind(tkFocusId); tkFocusId = null;
  if (t) { t.focus += min; store.save(data); window.NightOwlCloud?.updateTask(t); renderTasks(); } else tkPaintNow();
}

window.renderTasks = renderTasks;
window.renderStats = renderStats;
function renderTasks() {
  data.tasks.forEach(tkNorm);
  const pending = data.tasks.filter(t => !t.done), completed = data.tasks.filter(t => t.done);
  $('taskCount').innerHTML = `${completed.length}<span> / <i id="allTaskCount">${data.tasks.length}</i></span>`;
  $('allTaskCount').textContent = data.tasks.length;
  $('taskSummary').textContent = `${pending.length} remaining · ${completed.length} completed`;
  document.querySelectorAll('[data-tkview]').forEach(b => b.classList.toggle('on', b.dataset.tkview === tkMode));
  const row = t => `<div class="task-row ${t.done ? 'done' : ''}"><input class="task-check" type="checkbox" data-task="${t.id}" ${t.done ? 'checked' : ''}><div class="task-copy"><b>${escapeHtml(t.title)}</b><small>${escapeHtml(t.subject)} · ${t.done ? 'Completed' : t.status === 'doing' ? 'In progress' : 'To do'}</small></div><button type="button" class="task-del" data-del="${t.id}" aria-label="Remove task"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/></svg></button></div>`;
  $('overviewTasks').innerHTML = data.tasks.length ? [...tkSort(pending), ...completed].slice(0, 4).map(row).join('') : '<div class="empty">No tasks yet. Add your first task.</div>';
  $('allTasks').innerHTML = data.tasks.length ? tkBoard(data.tasks, tkMode) : '<div class="empty">Your list is clear. Add something you want to accomplish.</div>';
  window.renderRoomTasks?.();
  tkPaintNow();
  document.dispatchEvent(new Event('nightowl:tasks'));
}
document.head.insertAdjacentHTML('beforeend', `<style>
  .task-del{flex:none;width:28px;height:28px;padding:0;border:0;border-radius:8px;background:none;color:var(--muted);cursor:pointer;display:grid;place-items:center;transition:background .18s,color .18s}
  .task-del svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
  .task-del:hover,.task-del:focus-visible{background:#e5484d26;color:#ff7b80}
</style>`);
// remove a task, from any of the task lists
document.addEventListener('click', async e => {
  const button = e.target.closest('[data-del]');
  if (!button) return;
  e.preventDefault();
  const i = data.tasks.findIndex(t => String(t.id) === button.dataset.del);
  if (i < 0) return;
  const [task] = data.tasks.splice(i, 1);
  task.removed = true;
  const refresh = () => { store.save(data); renderTasks(); renderStats(); };
  refresh();
  if (await window.NightOwlCloud?.deleteTask(task) === false) {
    task.removed = false;
    if (!data.tasks.some(t => t.id === task.id)) data.tasks.splice(i, 0, task);
    refresh();
  } else toast('Task removed', task.title);
});
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
$('taskForm').addEventListener('submit', e => {
  e.preventDefault();
  const title = $('newTask').value.trim();
  if (!title) return;
  tkAdd({ id: uid(), title, subject: $('taskSubject').value, done: false, status: 'todo', priority: $('taskPriority').value, due: $('taskDue').value || null, subs: [], focus: 0 });
  $('newTask').value = ''; $('taskPriority').value = 'med'; $('taskDue').value = '';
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
const ROOM_PLAY = '<svg class="emo" viewBox="0 0 24 24" aria-hidden="true"><path d="M7.600 5.600v12.800L18.400 12z" fill="currentColor" stroke="currentColor" stroke-width="2.600" stroke-linejoin="round"/></svg>';
const ROOM_PAUSE = '<svg class="emo" viewBox="0 0 24 24" aria-hidden="true"><rect x="5.800" y="4.200" width="4.200" height="15.600" rx="1.500" fill="currentColor" stroke="none"/><rect x="14" y="4.200" width="4.200" height="15.600" rx="1.500" fill="currentColor" stroke="none"/></svg>';
function setUi() {
  $('startPause').textContent = running ? 'Pause' : (elapsed ? 'Resume' : 'Start');
  $('timerCaption').textContent = running ? 'FOCUSING' : (elapsed ? 'PAUSED' : 'READY');
  const rb = $('sharedTimerStart');
  if (rb) rb.innerHTML = running ? ROOM_PAUSE : ROOM_PLAY; // solid, rounded play / pause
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
  const session = { at: new Date().toISOString(),
    date: dayKey(),
    minutes,
    subject: $('subjectSelect').value,
    note: $('sessionNote').value.trim().slice(0, 200)
  };
  data.sessions.push(session);
  store.save(data);
  tkCredit(minutes);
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
  const today = data.sessions.filter(s => s.date === dayKey());
  $('todayFocus').innerHTML = `${today.reduce((n, s) => n + s.minutes, 0)}<span> min</span>`;
  $('sessionCount').textContent = today.length;
  const dset = new Set(data.sessions.map(s => s.date));
  let streak = 0;
  const sc = new Date();
  if (!dset.has(dayKey(sc))) sc.setDate(sc.getDate() - 1);
  while (dset.has(dayKey(sc))) {
    streak++;
    sc.setDate(sc.getDate() - 1);
  }
  $('streakText').textContent = streak ? `🔥 ${streak}-day streak` : 'Start a streak today';
  window.updateGoal?.();
}
$('createRoom').addEventListener('click', () => {
  if (window.NightOwlCloud?.configured) window.NightOwlCloud.createRoom();
  else toast('Configure Supabase to create live rooms.');
});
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
  const login = () => { const c = window.NightOwlCloud; if (c?.configured && !c.user) $('authOverlay').hidden = false; };
  const show = () => { landing.hidden = false; landing.scrollTop = 0; document.body.classList.add('on-landing'); };
  let entered = false; try { entered = !!localStorage.getItem(KEY); } catch {}
  if (/^#room=/.test(location.hash)) entered = true;
  if (entered) landing.hidden = true; else document.body.classList.add('on-landing');
  document.querySelectorAll('[data-enter]').forEach(b => b.addEventListener('click', () => { enter(); if (b.hasAttribute('data-signin')) login(); }));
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
  window.renderRoomTasks = () => {
    const list = $('roomTasks'); if (!list) return;
    data.tasks.forEach(tkNorm);
    const done = data.tasks.filter(t => t.done).length;
    $('rtCount').textContent = data.tasks.length ? `${done}/${data.tasks.length}` : '';
    list.innerHTML = data.tasks.length ? tkBoard(data.tasks, 'room') : '<div class="empty">No tasks yet. Add your first one above.</div>';
  };
  $('roomTaskForm').addEventListener('submit', e => {
    e.preventDefault(); const v = $('roomTaskInput').value.trim(); if (!v) return;
    const tag = $('rsTag').value; $('newTask').value = v; $('taskSubject').value = ['Mathematics', 'Science', 'English', 'Computer science'].includes(tag) ? tag : 'General';
    $('taskPriority').value = 'med'; $('taskDue').value = '';
    $('taskForm').requestSubmit(); $('roomTaskInput').value = '';
  });
  window.renderRoomTasks();
})();

/* ---- Task actions: one set of listeners for the Tasks page and the room ---- */
(() => {
  const menuClose = () => document.getElementById('tkMenu')?.remove();
  let openedAt = 0;
  function menuOpen(btn) {
    menuClose();
    const t = tkFind(btn.dataset.tkmenu); if (!t) return;
    const item = (label, attrs, cls = '') => `<button type="button" role="menuitem" class="${cls}" ${attrs}>${label}</button>`;
    const m = document.createElement('div'); m.id = 'tkMenu'; m.className = 'tk-menu'; m.setAttribute('role', 'menu'); m.dataset.id = t.id;
    m.innerHTML = item('Edit', 'data-mact="edit"') + item('Duplicate', 'data-mact="dup"')
      + TK_COLS.filter(c => c[0] !== tkStatus(t)).map(c => item('Move to ' + c[1], `data-mact="move" data-to="${c[0]}"`)).join('')
      + item('Delete', `data-del="${t.id}"`, 'danger');
    document.body.append(m); openedAt = Date.now();
    const r = btn.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + 'px';
    m.style.top = (r.bottom + h + 8 > innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4) + 'px';
  }
  function editOpen(t) {
    let d = $('tkEdit');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'tkEdit'; d.className = 'tk-dialog';
      d.innerHTML = `<form id="tkEditForm"><h3>Edit task</h3><label>Task<input id="tkeTitle" maxlength="90" required autocomplete="off"></label>
        <div class="row"><label>Subject<select id="tkeSubject">${$('taskSubject').innerHTML}</select></label><label>Priority<select id="tkePri"><option value="high">High</option><option value="med">Medium</option><option value="low">Low</option></select></label></div>
        <label>Due date<input id="tkeDue" type="date"></label><div class="acts"><button type="button" class="secondary-btn" data-x>Cancel</button><button class="primary-btn">Save</button></div></form>`;
      document.body.append(d);
      d.querySelector('[data-x]').onclick = () => d.close();
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
      $('tkEditForm').addEventListener('submit', e => {
        e.preventDefault(); const x = tkFind(d.dataset.id); if (!x) return d.close();
        const title = $('tkeTitle').value.trim(); if (!title) return;
        Object.assign(x, { title, subject: $('tkeSubject').value, priority: $('tkePri').value, due: $('tkeDue').value || null });
        d.close(); tkSave(x);
      });
    }
    d.dataset.id = t.id; $('tkeTitle').value = t.title; $('tkeSubject').value = t.subject; $('tkePri').value = t.priority; $('tkeDue').value = t.due || '';
    d.showModal();
  }
  document.addEventListener('click', e => {
    const q = s => e.target.closest(s); let b;
    if ((b = q('[data-mact]'))) {
      const t = tkFind(q('#tkMenu').dataset.id), a = b.dataset.mact; menuClose(); if (!t) return;
      if (a === 'edit') editOpen(t);
      else if (a === 'move') tkMove(t, b.dataset.to);
      else if (a === 'dup') { tkAdd({ id: uid(), title: t.title, subject: t.subject, done: false, status: 'todo', priority: t.priority, due: t.due, subs: t.subs.map(s => ({ t: s.t, d: false })), focus: 0 }); toast('Task duplicated'); }
      return;
    }
    if (q('#tkMenu')) return menuClose(); // Delete: the remove handler does the work
    menuClose();
    if ((b = q('[data-tkmenu]'))) return menuOpen(b);
    if ((b = q('[data-tkview]'))) { tkMode = b.dataset.tkview; try { localStorage.setItem('nightowl-taskview', tkMode); } catch {} return renderTasks(); }
    if ((b = q('[data-focus]'))) return tkFocus(b.dataset.focus);
    if (q('[data-unfocus]')) { tkFocusId = null; return renderTasks(); }
    if ((b = q('[data-fold]'))) { tkFold = !tkFold; return renderTasks(); }
    if ((b = q('[data-steps]'))) {
      const id = b.dataset.steps; tkOpen.has(id) ? tkOpen.delete(id) : tkOpen.add(id); renderTasks();
      document.querySelector(`[data-stepadd="${id}"] input`)?.focus(); return;
    }
    if ((b = q('[data-stepdel]'))) {
      e.preventDefault(); const [id, i] = b.dataset.stepdel.split('|'), t = tkFind(id);
      if (t) { t.subs.splice(+i, 1); tkSave(t); } return;
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') menuClose();
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-fold]')) { e.preventDefault(); tkFold = !tkFold; renderTasks(); }
  });
  addEventListener('scroll', () => { if (Date.now() - openedAt > 250) menuClose(); }, true); addEventListener('resize', menuClose);
  document.addEventListener('change', e => {
    let c = e.target.closest?.('[data-task]');
    if (c) { const t = tkFind(c.dataset.task); if (t) tkMove(t, c.checked ? 'done' : 'todo'); return; }
    c = e.target.closest?.('[data-step]');
    if (c) { const [id, i] = c.dataset.step.split('|'), t = tkFind(id); if (t?.subs[+i]) { t.subs[+i].d = c.checked; tkSave(t); } }
  });
  document.addEventListener('submit', e => {
    const f = e.target.closest?.('[data-stepadd]'); if (!f) return;
    e.preventDefault(); const t = tkFind(f.dataset.stepadd), v = f.querySelector('input').value.trim();
    if (!t || !v || t.subs.length >= 20) return;
    t.subs.push({ t: v, d: false }); tkSave(t);
    document.querySelector(`[data-stepadd="${t.id}"] input`)?.focus();
  });
  // drag a card by its handle to another column
  document.addEventListener('dragstart', e => {
    const g = e.target.closest?.('.tk-grip'), c = g?.closest('[data-tk]'); if (!c) return;
    tkDrag = c.dataset.tk; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', tkDrag);
    e.dataTransfer.setDragImage(c, 18, 18); c.classList.add('drag');
  });
  document.addEventListener('dragend', () => { tkDrag = null; document.querySelectorAll('.tk.drag,.tk-col.over').forEach(x => x.classList.remove('drag', 'over')); });
  document.addEventListener('dragover', e => { const col = tkDrag && e.target.closest?.('[data-col]'); if (!col) return; e.preventDefault(); col.classList.add('over'); });
  document.addEventListener('dragleave', e => { const col = e.target.closest?.('[data-col]'); if (col && !col.contains(e.relatedTarget)) col.classList.remove('over'); });
  document.addEventListener('drop', e => {
    const col = tkDrag && e.target.closest?.('[data-col]'); if (!col) return;
    e.preventDefault(); col.classList.remove('over');
    const t = tkFind(tkDrag); tkDrag = null;
    if (t && tkStatus(t) !== col.dataset.col) tkMove(t, col.dataset.col);
  });
  document.addEventListener('nightowl:timer', tkPaintNow);
})();
;

/* ===== settings.js ===== */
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
      <section data-pane="profile"><div id="stAccount">${row('Name', '', `<span class="st-end"><b id="stName"></b>${pill('stRename', 'Change')}</span>`)}<form id="stNameForm" hidden><input class="auth-input" id="stNameInput" maxlength="40" autocomplete="nickname" aria-label="New name" required /><button type="submit" class="primary-btn" id="stNameSave">Save name</button><p class="auth-error" id="stNameMsg" role="status"></p></form>${row('Email address', 'stEmail')}${row('Photo and bio', '', pill('stEdit', 'Edit'))}${row('Password', '', pill('stPass', 'Change'))}<div id="stPw" hidden></div>${row('Log out of all devices', '', pill('stOutAll', 'Log out', true))}</div><div id="stGuest">${row('You are not signed in', '', pill('stIn', 'Sign in'))}</div></section>
      <section data-pane="data">${row('Export tasks and sessions', '', pill('stExport', 'Export'))}<div id="stReset"></div></section>
      <section data-pane="about"><div class="st-row"><span>NightOwl</span><b>Study and focus together</b></div>${row('Developed by', '', '<b>Mohab</b>')}<p class="muted">Join a study room to focus with others. Save a session with ✓ to count it in your stats and the leaderboard.</p>${FEEDBACK_EMAIL ? row('Feedback', '', `<a class="st-pill" href="mailto:${FEEDBACK_EMAIL}">Send feedback</a>`) : ''}</section>
    </div></div></div>`);

  // Reuse the existing option controls so their saved values keep working
  const opts = [...document.querySelectorAll('#settings .opt')];
  const reset = opts.pop();
  $('stOpts').append(...opts); $('stReset').append(reset);
  if ($('pwCard')) $('stPw').append($('pwCard'));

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
    if (u) { $('stName').textContent = C().displayName; $('stEmail').textContent = mask(u.email || ''); }
    document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    document.querySelectorAll('[data-pane]').forEach(s => s.hidden = s.dataset.pane !== tab);
    glide(wasOpen);
  }
  const close = () => { $('stOverlay').hidden = true; $('accMenu').hidden = true; };
  const signIn = () => { close(); if (C()?.configured) $('authOverlay').hidden = false; else say('Connect Supabase to sign in.'); };

  function menu(anchor) {
    const m = $('accMenu');
    if (!m.hidden) { m.hidden = true; return; }
    m.innerHTML = `<button type="button" data-menu="general">${I.gear}Settings</button><button type="button" data-menu="about">${I.help}Help &amp; Feedback</button>${window.nightAdmin?.role() ? `<button type="button" data-menu="admin">${svg('<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"/>')}Admin panel</button>` : ''}<button type="button" data-menu="${user() ? 'out' : 'in'}">${I.out}${user() ? 'Log out' : 'Log in'}</button>`;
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
      if (k === 'admin') { $('sidebar').classList.remove('open'); window.nightAdmin.open(); } else if (k === 'out') C().signOut(); else if (k === 'in') signIn(); else open(k);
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
;

/* ===== admin.js ===== */
/* Admin / co-admin panel. Every action is checked again in the database (see nightowl_full.sql). */
(() => {
  const C = () => window.NightOwlCloud, $ = id => document.getElementById(id), say = m => window.toast?.(m);
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let role = null, tab = 'users', filter = 'all', expanded = null, run = 0, shown = '';

  document.body.insertAdjacentHTML('beforeend', `<div id="admBox" hidden><div class="adm" role="dialog" aria-modal="true" aria-labelledby="admTitle">
    <header><span class="adm-ico" id="admIco" aria-hidden="true"></span><div><b id="admTitle"></b><small id="admSub"></small></div><button type="button" class="adm-x" id="admClose" aria-label="Close">✕</button></header>
    <nav class="adm-tabs" role="tablist"><button type="button" class="adm-tab on" role="tab" data-t="users">Users</button><button type="button" class="adm-tab" role="tab" data-t="rooms">Rooms</button><button type="button" class="adm-tab" role="tab" data-t="news">Announcement</button><button type="button" class="adm-tab" role="tab" data-t="codes">Codes</button></nav>
    <div class="adm-bar"><input class="auth-input" id="admSearch" type="search" autocomplete="off" aria-label="Search">
      <div class="adm-filters" id="admFilters"><button type="button" class="adm-chip on" data-f="all">All</button><button type="button" class="adm-chip" data-f="staff">Staff</button><button type="button" class="adm-chip" data-f="banned">Banned</button></div></div>
    <div class="adm-list" id="admList"></div><p class="adm-count" id="admNote" hidden></p></div></div>
    <div id="admNews" class="tn-card" role="status" hidden><span class="tn-ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10v4h4l11 5V5L7 10zM7 14l2 6h3l-2-5"/></svg></span><div class="tn-body"><b>Announcement</b><p id="admNewsText"></p></div><button type="button" id="admNewsX" aria-label="Dismiss announcement"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`);

  $('tnStack').prepend($('admNews')); // top of the notification stack

  const rpc = async (fn, args) => {
    const { data, error } = await C().client.rpc(fn, args);
    if (error) say(error.code === 'PGRST202' ? 'Run the latest nightowl_full.sql in Supabase first.' : error.message);
    return { data, ok: !error };
  };
  const hue = n => { let h = 0; for (const ch of String(n)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
  const empty = t => make('p', 'adm-empty', t);
  const note = t => { $('admNote').hidden = !t; $('admNote').textContent = t || ''; };
  const badge = (text, cls) => make('span', 'adm-badge ' + cls, text);
  const roleName = r => r === 'admin' ? 'Admin' : 'Co-admin';
  const copy = async text => { try { await navigator.clipboard.writeText(text); say('Copied ✦'); } catch { prompt('Copy it:', text); } };
  function avatar(name) {
    const a = make('span', 'adm-av', (name || 'S')[0].toUpperCase());
    a.style.background = `hsl(${hue(name)} 45% 38%)`; return a;
  }

  // A button that runs fn() and, for risky actions, asks to be tapped twice instead of using a popup
  function action(label, fn, { ask, danger, primary } = {}) {
    const b = make('button', 'adm-btn' + (danger ? ' danger' : '') + (primary ? ' primary' : ''), label); b.type = 'button';
    let timer;
    b.onclick = async () => {
      if (ask && !b.classList.contains('armed')) {
        b.classList.add('armed'); b.textContent = ask + ' Tap again';
        timer = setTimeout(() => { b.classList.remove('armed'); b.textContent = label; }, 4000); return;
      }
      clearTimeout(timer); b.disabled = true; b.textContent = 'Working…';
      if (await fn()) { say('Done ✦'); await render(); }
      else { b.disabled = false; b.classList.remove('armed'); b.textContent = label; }
    };
    return b;
  }
  const call = (fn, args) => async () => (await rpc(fn, args)).ok;

  // Passwords are stored only as hashes, so the admin either emails a reset link or sets a new one here
  function passwordForm(u) {
    const f = make('form', 'adm-pw'); f.hidden = true;
    f.innerHTML = '<input class="auth-input" type="text" minlength="8" autocomplete="off" aria-label="New password" placeholder="At least 8 characters" required><button type="button" class="adm-btn" data-gen>Generate</button><button class="adm-btn primary">Save password</button>';
    const input = f.querySelector('input');
    f.querySelector('[data-gen]').onclick = () => {
      const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', r = crypto.getRandomValues(new Uint32Array(12));
      input.value = [...r].map(n => chars[n % chars.length]).join('');
    };
    f.onsubmit = async e => {
      e.preventDefault();
      const save = f.querySelector('.primary'); save.disabled = true;
      const pw = input.value;
      if (!(await rpc('admin_set_password', { target: u.id, new_password: pw })).ok) { save.disabled = false; return; }
      f.replaceChildren(make('span', 'adm-hint', `Password changed. Copy it and give it to ${u.name}:`), make('code', '', pw), action('Copy', async () => { await copy(pw); return false; }));
      say('Password changed');
    };
    return f;
  }
  function userRow(u) {
    const el = make('div', 'adm-user' + (expanded === u.id ? ' open' : '')), head = make('button', 'adm-head'), who = make('div', 'adm-who'), name = make('b', '', u.name);
    head.type = 'button'; head.setAttribute('aria-expanded', expanded === u.id);
    if (u.role) name.append(badge(roleName(u.role), u.role));
    if (u.banned) name.append(badge('Banned', 'ban'));
    who.append(name); if (u.email) who.append(make('small', '', u.email));
    head.append(avatar(u.name), who, make('span', 'adm-chev', '›'));
    head.onclick = () => {
      expanded = expanded === u.id ? null : u.id;
      $('admList').querySelectorAll('.adm-user.open').forEach(x => x !== el && x.classList.remove('open'));
      el.classList.toggle('open', expanded === u.id); head.setAttribute('aria-expanded', expanded === u.id);
    };
    const acts = make('div', 'adm-acts'), pw = role === 'admin' && u.role !== 'admin' ? passwordForm(u) : null;
    if (role === 'admin' && u.role !== 'admin')
      acts.append(action(u.role === 'co' ? 'Remove co-admin' : 'Make co-admin', call('set_coadmin', { target: u.id, make: u.role !== 'co' }), { ask: `Change co-admin access for ${u.name}?` }));
    if (u.role !== 'admin' && (role === 'admin' || u.role !== 'co'))
      acts.append(action(u.banned ? 'Unban' : 'Ban', call('set_ban', { target: u.id, make: !u.banned }), { ask: u.banned ? '' : `Ban ${u.name}?`, danger: !u.banned }));
    if (role === 'admin' && u.email)
      acts.append(action('Email reset link', async () => {
        const { error } = await C().client.auth.resetPasswordForEmail(u.email, { redirectTo: location.origin + location.pathname });
        if (error) say(error.message); return !error;
      }, { ask: `Send a link to ${u.email}?` }));
    if (pw) { const b = make('button', 'adm-btn', 'Set password'); b.type = 'button'; b.onclick = () => { pw.hidden = !pw.hidden; if (!pw.hidden) pw.querySelector('input').focus(); }; acts.append(b); }
    const body = make('div', 'adm-body', null);
    body.append(acts.children.length ? acts : make('p', 'adm-hint', 'No actions available for this person.'));
    if (pw) body.append(pw);
    el.append(head, body); return el;
  }
  function roomRow(r, creator) {
    const el = make('div', 'adm-room'), who = make('div', 'adm-who'), name = make('b', '', r.name);
    if (r.is_private) name.append(badge('Private', 'ban'));
    who.append(name, make('small', '', `${r.room_type || 'Study'} · by ${creator} · ${new Date(r.created_at).toLocaleDateString('en', { month: 'short', day: 'numeric' })}`));
    const acts = make('div', 'adm-acts flat');
    acts.append(action('Clear chat', call('clear_chat', { room: String(r.id) }), { ask: `Delete all messages in ${r.name}?` }));
    if (role === 'admin') acts.append(action('Delete room', async () => { const ok = (await rpc('delete_room', { room: String(r.id) })).ok; if (ok) C().loadRooms?.(); return ok; }, { ask: `Delete ${r.name} for everyone?`, danger: true }));
    el.append(who, acts); return el;
  }

  async function users() {
    const { data, ok } = await rpc('staff_users', { q: $('admSearch').value.trim() });
    if (!ok) return [empty('Could not load users.')];
    const all = data || [], list = all.filter(u => filter === 'staff' ? u.role : filter === 'banned' ? u.banned : true);
    note(all.length >= 50 ? 'Showing the first 50. Search to find someone else.' : `${all.length} user${all.length === 1 ? '' : 's'}`);
    return list.length ? list.map(userRow) : [empty(filter === 'all' ? 'No users found.' : 'No one here.')];
  }
  async function rooms() {
    const { data, error } = await C().client.from('rooms').select('*').order('created_at', { ascending: false });
    if (error) return [empty(error.message)];
    const names = {}, ids = [...new Set(data.map(r => r.created_by))];
    if (ids.length) (await C().client.from('profiles').select('id,display_name').in('id', ids)).data?.forEach(p => names[p.id] = p.display_name);
    const q = $('admSearch').value.trim().toLowerCase(), list = data.filter(r => r.name.toLowerCase().includes(q));
    note(`${data.length} room${data.length === 1 ? '' : 's'}`);
    return list.length ? list.map(r => roomRow(r, names[r.created_by] || 'Unknown')) : [empty('No rooms found.')];
  }
  async function announcement() {
    note('');
    const { data } = await C().client.rpc('get_announcement'), wrap = make('div', 'adm-news'), live = data || '';
    const box = make('textarea', 'auth-input'), count = make('small', 'adm-count'), send = make('button', 'adm-btn primary', 'Publish'), cur = make('div', 'adm-live');
    cur.append(make('small', '', live ? 'LIVE NOW' : 'NOTHING PUBLISHED'), make('p', '', live || 'Everyone can see a message here once you publish it.'));
    Object.assign(box, { id: 'admMsg', maxLength: 300, rows: 4, value: live, placeholder: 'Message for everyone' }); box.setAttribute('aria-label', 'Announcement');
    const sync = () => { count.textContent = `${box.value.length}/300`; send.disabled = !box.value.trim(); };
    box.oninput = sync; sync(); send.type = 'button';
    const publish = msg => async () => { const ok = (await rpc('announce', { msg })).ok; if (ok) { remember(''); news(); } return ok; };
    send.onclick = async () => { send.disabled = true; if (await publish(box.value.trim())()) { say('Published ✦'); render(); } else sync(); };
    const row = make('div', 'adm-acts flat'); row.append(send);
    if (live) row.append(action('Remove announcement', publish(''), { ask: 'Remove it for everyone?', danger: true }));
    wrap.append(cur, box, count, row); return [wrap];
  }

  async function render() {
    const n = ++run, list = $('admList');
    document.querySelector('.adm-tab[data-t="codes"]').hidden = role !== 'admin';
    $('admSearch').hidden = tab === 'news' || tab === 'codes'; $('admFilters').hidden = tab !== 'users';
    $('admSearch').placeholder = tab === 'rooms' ? 'Search rooms' : role === 'admin' ? 'Search by name or email' : 'Search by name';
    if (shown !== tab) { list.replaceChildren(empty('Loading…')); note(''); shown = tab; }
    const rows = await { users, rooms, news: announcement, codes: async () => { note(''); return role === 'admin' ? [window.nightGive] : []; } }[tab]();
    if (n === run) list.replaceChildren(...rows);
  }

  // The person who opens the emailed link chooses a new password here
  function newPassword() {
    if (document.getElementById('npBox')) return;
    const f = document.createElement('form'); f.id = 'npBox';
    f.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;place-content:center;gap:10px;padding:20px;background:#0b0d14f2;color:#f1f3f9';
    f.innerHTML = '<b>Choose a new password</b><input class="auth-input" type="password" minlength="8" autocomplete="new-password" aria-label="New password" required><button class="primary-btn">Save password</button>';
    f.onsubmit = async e => {
      e.preventDefault();
      const { error } = await C().client.auth.updateUser({ password: f.querySelector('input').value });
      if (error) return say(error.message);
      f.remove(); say('Password changed');
    };
    document.body.append(f);
  }
  if (location.hash.includes('type=recovery')) newPassword();
  C()?.client?.auth.onAuthStateChange(event => { if (event === 'PASSWORD_RECOVERY') newPassword(); });

  // a closed announcement stays closed on this device until the message changes
  const SEEN = 'nightowl-news-seen';
  let current = '';
  const seen = () => { try { return localStorage.getItem(SEEN); } catch { return null; } };
  const remember = text => { try { localStorage.setItem(SEEN, text); } catch {} };
  async function news() {
    const { data, error } = await C().client.rpc('get_announcement');
    if (error) return;
    current = data || '';
    if (!current) remember('');
    $('admNewsText').textContent = current;
    $('admNews').hidden = !current || current === seen();
  }
  document.addEventListener('nightowl:auth', async () => {
    role = null; $('admBox').hidden = true; $('admList').replaceChildren(); shown = ''; expanded = null;
    const id = C()?.user?.id; if (!id) { $('admNews').hidden = true; return; }
    news();
    const { data } = await C().client.rpc('my_role');
    if (id !== C().user?.id) return;
    role = data;
  });

  const close = () => { $('admBox').hidden = true; };
  const open = () => {
    $('admTitle').textContent = role === 'admin' ? 'Admin panel' : 'Co-admin panel';
    $('admSub').textContent = role === 'admin' ? 'Full access: users, rooms and announcements' : 'Moderation: ban users and clear chats';
    $('admIco').innerHTML = window.nightIcon?.('shield') || '';
    document.querySelector('[data-t="news"]').hidden = role !== 'admin';
    if (role !== 'admin' && tab === 'news') tab = 'users';
    document.querySelectorAll('.adm-tab').forEach(t => { t.classList.toggle('on', t.dataset.t === tab); t.setAttribute('aria-selected', t.dataset.t === tab); });
    shown = ''; $('admBox').hidden = false; render();
    if (matchMedia('(pointer:fine)').matches && tab !== 'news') $('admSearch').focus();
  };
  window.nightAdmin = { role: () => role, open };
  $('admClose').onclick = close;
  $('admBox').addEventListener('click', e => { if (e.target.id === 'admBox') close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('admBox').hidden) close(); });
  $('admNewsX').onclick = () => { remember(current); $('admNews').hidden = true; };
  $('admBox').querySelectorAll('.adm-tab').forEach(t => t.onclick = () => {
    tab = t.dataset.t; $('admSearch').value = '';
    $('admBox').querySelectorAll('.adm-tab').forEach(x => { x.classList.toggle('on', x === t); x.setAttribute('aria-selected', x === t); });
    render();
  });
  $('admBox').querySelectorAll('.adm-chip').forEach(c => c.onclick = () => {
    filter = c.dataset.f; $('admBox').querySelectorAll('.adm-chip').forEach(x => x.classList.toggle('on', x === c)); render();
  });
  let wait; $('admSearch').oninput = () => { clearTimeout(wait); wait = setTimeout(render, 300); };
})();
;

/* ===== dash.js ===== */
/* Line icons + statistics dashboard */
(() => {
  const $ = id => document.getElementById(id);
  const P = {
    overview:'M5.5 3h3.0a2.5 2.5 0 0 1 2.5 2.5v3.0a2.5 2.5 0 0 1-2.5 2.5h-3.0a2.5 2.5 0 0 1-2.5-2.5v-3.0a2.5 2.5 0 0 1 2.5-2.5zM15.5 3h3.0a2.5 2.5 0 0 1 2.5 2.5v3.0a2.5 2.5 0 0 1-2.5 2.5h-3.0a2.5 2.5 0 0 1-2.5-2.5v-3.0a2.5 2.5 0 0 1 2.5-2.5zM5.5 13h3.0a2.5 2.5 0 0 1 2.5 2.5v3.0a2.5 2.5 0 0 1-2.5 2.5h-3.0a2.5 2.5 0 0 1-2.5-2.5v-3.0a2.5 2.5 0 0 1 2.5-2.5zM15.5 13h3.0a2.5 2.5 0 0 1 2.5 2.5v3.0a2.5 2.5 0 0 1-2.5 2.5h-3.0a2.5 2.5 0 0 1-2.5-2.5v-3.0a2.5 2.5 0 0 1 2.5-2.5z',
    rooms:'M12 7v13M12 7c-1.500-2-4-3-8-3v13c4 0 6.500 1 8 3 1.500-2 4-3 8-3V4c-4 0-6.500 1-8 3z',
    friends:'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2.500 21v-1A5.500 5.500 0 0 1 8 14.500h2A5.500 5.500 0 0 1 15.500 20v1M16 3.200a4 4 0 0 1 0 7.600M18.500 14.700A5.500 5.500 0 0 1 21.500 20v1',
    leaderboard:'M8 21h8M12 17v4M7 4h10v6a5 5 0 0 1-10 0zM7 6H4.500a1 1 0 0 0-1 1v1a3.500 3.500 0 0 0 3.500 3.500M17 6h2.500a1 1 0 0 1 1 1v1a3.500 3.500 0 0 1-3.500 3.500',
    tasks:'M7.5 3h9.0a4.5 4.5 0 0 1 4.5 4.5v9.0a4.5 4.5 0 0 1-4.5 4.5h-9.0a4.5 4.5 0 0 1-4.5-4.5v-9.0a4.5 4.5 0 0 1 4.5-4.5zM8 12.500l3 3 5-6',
    stats:'M4 20h16M7 20v-6M12 20V5M17 20v-9',
    cards:'M5.5 8h13.0a2.5 2.5 0 0 1 2.5 2.5v7.0a2.5 2.5 0 0 1-2.5 2.5h-13.0a2.5 2.5 0 0 1-2.5-2.5v-7.0a2.5 2.5 0 0 1 2.5-2.5zM6.500 8V6.500A2.500 2.500 0 0 1 9 4h6a2.500 2.500 0 0 1 2.500 2.500V8',
    invite:'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2.500 21v-1A5.500 5.500 0 0 1 8 14.500h2A5.500 5.500 0 0 1 15.500 20v1M19 8v6M16 11h6',
    check:'M4.500 12.500l5 5L19.500 7',
    reset:'M4 12a8 8 0 1 0 2.500-5.800M4 4v5h5',
    scene:'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4h-10a4 4 0 0 1-4-4v-10a4 4 0 0 1 4-4zM3 16l5-5 4 4 3-3 6 6M15.500 8h.01',
    full:'M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3',
    call:'M22 16.900v3a2 2 0 0 1-2.200 2 19.800 19.800 0 0 1-8.600-3.100 19.500 19.500 0 0 1-6-6A19.800 19.800 0 0 1 2.100 4.200 2 2 0 0 1 4.100 2h3a2 2 0 0 1 2 1.700c.1 1 .4 1.900.7 2.800a2 2 0 0 1-.5 2.100L8.100 9.900a16 16 0 0 0 6 6l1.300-1.300a2 2 0 0 1 2.100-.4c.9.300 1.800.6 2.800.7a2 2 0 0 1 1.700 2z',
    mic:'M12 2a3.500 3.500 0 0 0-3.500 3.500v6a3.500 3.500 0 0 0 7 0v-6A3.500 3.500 0 0 0 12 2zM5 11a7 7 0 0 0 14 0M12 18v4M8.500 22h7',
    micOff:'M12 2a3.500 3.500 0 0 0-3.500 3.500v6a3.500 3.500 0 0 0 7 0v-6A3.500 3.500 0 0 0 12 2zM5 11a7 7 0 0 0 14 0M12 18v4M8.500 22h7M3 3l18 18',
    cam:'M5 6h7a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM15 10.500l5.500-3.200a.5.5 0 0 1 .8.4v8.600a.5.5 0 0 1-.8.400L15 13.500',
    share:'M5.5 4h13.0a2.5 2.5 0 0 1 2.5 2.5v8.0a2.5 2.5 0 0 1-2.5 2.5h-13.0a2.5 2.5 0 0 1-2.5-2.5v-8.0a2.5 2.5 0 0 1 2.5-2.5zM8 21h8M12 17v4M9.500 10.500L12 8l2.500 2.500M12 8v5',
    music:'M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
    chat:'M21 11.500a8.500 8.500 0 0 1-12.600 7.400L3 20.500l1.600-4.700A8.500 8.500 0 1 1 21 11.500z',
    shield:'M12 3l7.500 2.800v5.700c0 4.600-3.100 8.200-7.500 9.500-4.400-1.300-7.500-4.900-7.500-9.500V5.800z'
  };
  const icon = window.nightIcon = n => `<svg class="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n]}"/></svg>`;
  document.querySelectorAll('.nav-item[data-view]').forEach(b => { const s = b.querySelector('span'); if (s && P[b.dataset.view]) s.innerHTML = icon(b.dataset.view); });
  Object.entries({ Invite:'invite', Finish:'check', Reset:'reset', Scene:'scene', Full:'full', Call:'call', Mute:'mic', Cam:'cam', Share:'share', Music:'music', TasksBtn:'tasks', PeopleBtn:'friends', ChatBtn:'chat' })
    .forEach(([id, n]) => { const b = $('rs' + id); if (b) b.innerHTML = icon(n); });

  const box = $('dash'); if (!box) return;
  const safe = t => String(t).replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' })[c]);
  const key = d => window.dayKey(d), ago = n => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
  const sum = a => a.reduce((n, s) => n + s.minutes, 0);
  const time = m => m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
  const date = d => d.toLocaleDateString('en', { month:'short', day:'2-digit', year:'numeric' });
  const trend = (a, b) => !b ? '' : `<em class="${a < b ? 'down' : ''}">${a < b ? '↘' : '↗ +'}${Math.round((a - b) / b * 100)}%</em>`;
  let offset = 0;
  function render() {
    const all = window.data?.sessions || [];
    let goal = 60; try { goal = JSON.parse(localStorage.getItem('nightowl-settings')).goal || 60; } catch {}
    const from = key(ago(29)), before = key(ago(59));
    const now = all.filter(s => s.date >= from), prev = all.filter(s => s.date >= before && s.date < from);
    const daily = {}; all.forEach(s => daily[s.date] = (daily[s.date] || 0) + s.minutes);
    const hits = (a, b) => Object.entries(daily).filter(([d, m]) => d >= a && d < b && m >= goal).length;
    let streak = 0, best = 0, run = 0, last = 0;
    Object.keys(daily).filter(d => daily[d] > 0).sort().forEach(d => { const t = Date.parse(d); run = t - last === 864e5 ? run + 1 : 1; last = t; best = Math.max(best, run); });
    for (let i = daily[key()] ? 0 : 1; daily[key(ago(i))]; i++) streak++;
    const range = `From ${date(ago(29))} to ${date(new Date())}`;
    const card = (t, v, badge, sub) => `<article class="panel kpi"><div><span>${t}</span>${badge}</div><strong>${v}</strong><small>${sub}</small></article>`;

    const grid = Array.from({ length:8 }, () => Array(7).fill(0));
    all.forEach(s => { if (!s.at) return; const d = new Date(s.at); grid[Math.floor(d.getHours() / 3)][(d.getDay() + 6) % 7] += s.minutes; });
    const top = Math.max(1, ...grid.flat());
    const hours = grid.map((r, i) => `<b>${i * 3 % 12 || 12} ${i < 4 ? 'am' : 'pm'}</b>` + r.map(m => `<i class="h${m ? Math.ceil(m / top * 3) : 0}" title="${time(m)}"></i>`).join('')).join('') + '<b></b>' + ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d => `<b>${d}</b>`).join('');

    const t = new Date();
    const months = Array.from({ length:6 }, (_, i) => {
      const d = new Date(t.getFullYear(), t.getMonth() - 5 + i, 1), k = key(d).slice(0, 7);
      return { name: d.toLocaleDateString('en', { month:'short' }), v: sum(all.filter(s => s.date.startsWith(k))), g: goal * new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() };
    });
    // chart scale: round the top up to a tidy number of hours so the gridlines read cleanly
    const peak = Math.max(60, ...months.flatMap(m => [m.v, m.g])), mag = 60 * Math.pow(10, Math.floor(Math.log10(peak / 60)));
    const topV = [1, 2, 4, 8, 10].map(k => k * mag).find(v => v >= peak) || 10 * mag;
    const x = i => 64 + i * 110.4, y = v => 200 - v / topV * 170;
    const tick = v => v >= 60 ? `${+(v / 60).toFixed(1)}h` : `${Math.round(v)}m`;
    const curve = k => months.map((m, i) => i ? `C${x(i) - 55.2} ${y(months[i-1][k])} ${x(i) - 55.2} ${y(m[k])} ${x(i)} ${y(m[k])}` : `M${x(0)} ${y(m[k])}`).join('');
    const flat = k => months.map((m, i) => `${i ? 'L' : 'M'}${x(i)} ${y(m[k])}`).join('');
    const chart = `<svg class="mp" viewBox="0 0 640 236" role="img" aria-label="Monthly focus and target"><defs><linearGradient id="mpFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a78bfa" stop-opacity=".38"/><stop offset="1" stop-color="#a78bfa" stop-opacity="0"/></linearGradient></defs>${[0, .25, .5, .75, 1].map(f => `<path class="mp-gl" d="M58 ${y(topV * f)}H626"/><text class="mp-y" x="48" y="${y(topV * f) + 4}">${tick(topV * f)}</text>`).join('')}<path class="mp-a" d="${curve('v')}L${x(5)} 200L${x(0)} 200Z" fill="url(#mpFill)"/><path class="mp-t" d="${flat('g')}"/><path class="mp-f" d="${curve('v')}"/>${months.map((m, i) => `<g><rect x="${x(i) - 42}" y="8" width="84" height="200" rx="10"><title>${m.name}: focus ${time(m.v)}, target ${time(m.g)}</title></rect><circle class="mp-h" cx="${x(i)}" cy="${y(m.v)}" r="8"/><circle cx="${x(i)}" cy="${y(m.v)}" r="4"/>${m.v ? `<text class="mp-v" x="${x(i)}" y="${Math.max(14, y(m.v) - 14)}">${time(m.v)}</text>` : ''}<text class="mp-x" x="${x(i)}" y="226">${m.name}</text></g>`).join('')}</svg>`;

    const names = [...new Set(all.map(s => s.subject || 'General study'))];
    const subs = names.map(n => { const f = a => a.filter(s => (s.subject || 'General study') === n); return { n, m: sum(f(all)), c: f(all).length, a: sum(f(now)), b: sum(f(prev)) }; }).sort((a, b) => b.m - a.m).slice(0, 6);

    const born = window.NightOwlCloud?.user?.created_at || all.map(s => s.date).sort()[0];
    const age = born ? Math.floor((Date.now() - new Date(born)) / 864e5) : 0;
    const older = age > 365 ? Math.floor(age / 365) : 0;
    offset = Math.min(offset, older);
    const end = offset * 365, start = end + 364, pad = (ago(start).getDay() + 6) % 7;
    const cells = Array.from({ length:371 }, (_, i) => {
      const n = start + pad - i;
      if (n > start || n < end) return '<i class="a0"></i>';
      const d = ago(n), m = daily[key(d)] || 0;
      const lv = !m ? 0 : m >= goal * 1.5 ? 4 : m >= goal ? 3 : m >= goal / 2 ? 2 : 1;
      return `<i class="a${lv}" title="${date(d)}: ${time(m)}"></i>`;
    }).join('');
    const arrow = (step, label, d, on) => `<button type="button" data-m="${step}" aria-label="${label}" ${on ? '' : 'disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></button>`;

    box.innerHTML = `<div class="kpis">${card('Focus time', time(sum(now)), trend(sum(now), sum(prev)), range)}${card('Sessions', now.length, trend(now.length, prev.length), range)}${card('Current streak', `🔥 ${streak} day${streak === 1 ? '' : 's'}`, '', `Best: ${best} days`)}${card('Goal days', hits(from, '9'), trend(hits(from, '9'), hits(before, from)), `${goal} min daily goal, last 30 days`)}</div>
    <article class="panel act"><header><h2>Activity</h2><span>${arrow(1, 'Older 365 days', 'M3 12L20 3L17 12L20 21Z', offset < older)}${arrow(-1, 'Newer 365 days', 'M21 12L4 3L7 12L4 21Z', offset > 0)}</span></header>
      <div class="cal"><div>${['M','T','W','T','F','S','S'].map(d => `<b>${d}</b>`).join('')}</div><div class="days">${cells}</div></div></article>
    <div class="dgrid"><article class="panel"><h2>Focus by time</h2><div class="hours">${hours}</div></article><article class="panel mp-panel"><h2>Monthly performance</h2><div class="mp-key"><span class="f">Focus</span><span class="t">Target</span></div><div class="mp-wrap">${chart}</div></article>
    <article class="panel wide"><h2>Top subjects</h2><table><tr><th>Subject</th><th>Focus</th><th>Sessions</th><th>Average</th><th>Growth</th></tr>${subs.map(s => `<tr><td>${safe(s.n)}</td><td>${time(s.m)}</td><td>${s.c}</td><td>${time(Math.round(s.m / s.c))}</td><td>${trend(s.a, s.b) || '–'}</td></tr>`).join('')}</table></article></div>`;
    const grid365 = box.querySelector('.days'); grid365.scrollLeft = grid365.scrollWidth;
  }
  box.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) { offset = Math.max(0, offset + +b.dataset.m); render(); } });
  const old = window.renderStats; window.renderStats = () => { old(); render(); };
  document.querySelector('.nav-item[data-view="stats"]').addEventListener('click', () => { offset = 0; render(); });
  document.addEventListener('nightowl:auth', () => { offset = 0; render(); });
  render();
})();
;

/* ===== roombg.js ===== */
/* Room window (Settings style), Pixabay backgrounds, creator-only editing. Needs update_v7.sql */
(() => {
  const KEY = '59214250-9eb298a31ccb6580647210a3b';
  const $ = id => document.getElementById(id), C = () => window.NightOwlCloud, say = m => window.toast?.(m);
  const phone = matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 600;
  let editing = null, room = null, pick, kind = 'images', run = 0;
  const create = C().createRoom, join = C().joinRoom;

  // sliding highlight behind the active tab, as in the sidebar and Settings
  function glide(snap) {
    const g = $('crGlide'), a = document.querySelector('[data-cr].on');
    if (!g || !a?.offsetWidth) return;
    g.classList.toggle('snap', !!snap);
    Object.assign(g.style, { width: a.offsetWidth + 'px', height: a.offsetHeight + 'px', transform: `translate(${a.offsetLeft}px,${a.offsetTop}px)` });
    g.classList.add('ready');
    if (snap) { void g.offsetWidth; g.classList.remove('snap'); }
  }
  addEventListener('resize', () => glide(true));
  function pane(name, snap) {
    document.querySelectorAll('[data-cr]').forEach(b => b.classList.toggle('on', b.dataset.cr === name));
    glide(snap);
    document.querySelectorAll('[data-crpane]').forEach(p => p.hidden = p.dataset.crpane !== name);
    if (name === 'bg') search();
  }
  function open(r) {
    editing = r; pick = undefined; $('crForm').reset(); $('crError').textContent = '';
    if (r) { $('crName').value = r.name; $('crDesc').value = r.description || ''; $('crType').value = r.room_type; $('crPrivate').checked = !!r.is_private; }
    $('crTitle').textContent = r ? 'Room settings' : 'Create a room'; $('crSubmit').textContent = r ? 'Save changes' : 'Create room';
    $('crOverlay').hidden = false; pane('general', true);
  }
  C().createRoom = function () { create.call(this); if (!$('crOverlay').hidden) open(null); };

  async function cached(url) {
    const k = 'px3:' + url.replace(KEY, '');
    try { const c = JSON.parse(localStorage.getItem(k)); if (Date.now() - c.at < 864e5) return c.hits; } catch {}
    const res = await fetch(url); if (!res.ok) throw new Error();
    const hits = (await res.json()).hits.map(h => h.videos
      ? { id: h.id, type: 'video', full: h.videos.tiny.url, thumb: h.videos.tiny.thumbnail, w: h.videos.tiny.width, h: h.videos.tiny.height }
      : { id: h.id, type: 'image', full: h.largeImageURL, thumb: h.webformatURL, w: h.imageWidth, h: h.imageHeight })
      .filter(x => x.type === 'video' && phone ? true : phone ? x.h > x.w : x.w > x.h);
    try { localStorage.setItem(k, JSON.stringify({ at: Date.now(), hits })); } catch {}
    return hits;
  }
  async function search() {
    const n = ++run, grid = $('pxGrid'); grid.textContent = 'Loading…';
    const p = new URLSearchParams({ key: KEY, q: $('pxQ').value.trim(), category: $('pxCat').value, safesearch: 'true', per_page: kind === 'videos' ? 200 : 60 });
    if (kind === 'images') { p.set('image_type', 'photo'); p.set('orientation', phone ? 'vertical' : 'horizontal'); p.set(phone ? 'min_height' : 'min_width', 1920); }
    try {
      const hits = await cached(`https://pixabay.com/api/${kind === 'videos' ? 'videos/' : ''}?${p}`);
      if (n !== run) return;
      grid.textContent = hits.length ? '' : 'Nothing found. Try another word or category.';
      hits.slice(0, 24).forEach(h => {
        const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-label', 'Choose this ' + h.type);
        const img = new Image(); img.src = h.thumb; img.loading = 'lazy'; img.alt = ''; b.append(img);
        b.classList.toggle('on', pick?.full === h.full);
        b.onclick = () => { pick = h; [...grid.children].forEach(x => x.classList.toggle('on', x === b)); };
        grid.append(b);
      });
    } catch { if (n === run) grid.textContent = 'Could not reach Pixabay. Try again.'; }
  }
  // One file per Pixabay item: the name is its Pixabay id, so everyone who picks it shares that file.
  async function upload(h) {
    const video = h.type === 'video', store = C().client.storage.from('room-bg');
    const path = `shared/${h.id}.${video ? 'mp4' : 'jpg'}`;
    const url = store.getPublicUrl(path).data.publicUrl;
    const saved = await fetch(url, { method: 'HEAD', cache: 'no-store' }).then(r => r.ok, () => false);
    if (!saved) {
      const res = await fetch(h.full); if (!res.ok) throw new Error('Could not download that file.');
      const { error } = await store.upload(path, await res.blob(), { contentType: video ? 'video/mp4' : 'image/jpeg' });
      // someone else may have saved it a moment ago: that copy is used
      if (error && !/exists|duplicate/i.test(error.message)) throw error;
    }
    return { type: h.type, url };
  }
  // Regular users: 1 public + 1 private room. Admins and co-admins have no limit. (The database enforces it too.)
  async function limitMsg(priv, skipId) {
    const [mine, role] = await Promise.all([C().client.from('rooms').select('id').eq('created_by', C().user.id).eq('is_private', priv), C().client.rpc('my_role')]);
    if (role.data === 'admin' || role.data === 'co' || role.error || mine.error) return ''; // staff: no limit; if unsure, the database decides
    return mine.data.some(r => r.id !== skipId) ? `You can only have 1 ${priv ? 'private' : 'public'} room. Delete your existing one to make another.` : '';
  }
  C().submitRoom = async function (e) {
    e.preventDefault();
    const name = $('crName').value.trim(), description = $('crDesc').value.trim() || 'Study together';
    const err = $('crError'), btn = $('crSubmit'); err.textContent = '';
    if (name.length < 2) { pane('general'); err.textContent = 'Give the room a name (at least 2 characters).'; return; }
    btn.disabled = true;
    try {
      const values = { name, description, room_type: $('crType').value, is_private: $('crPrivate').checked };
      if (!editing || !!editing.is_private !== values.is_private) { const msg = await limitMsg(values.is_private, editing?.id); if (msg) { pane('general'); throw new Error(msg); } }
      const chosen = pick;
      if (chosen === null) values.bg = null;
      const t = C().client.from('rooms');
      const { data, error } = await (editing ? t.update(values).eq('id', editing.id) : t.insert({ ...values, created_by: C().user.id })).select().single();
      if (error) throw error;
      $('crOverlay').hidden = true;
      if (data.name !== name || data.description !== description) say('Blocked words were removed.');
      await C().loadRooms();
      if (editing) show(data); else C().joinRoom(data.id, data.name);
      if (chosen) saveBackground(data.id, chosen); // not awaited, so the room opens right away
    } catch (x) { err.textContent = x.message || 'Something went wrong. Try again.'; }
    finally { btn.disabled = false; }
  };
  async function saveBackground(id, h) {
    say('Uploading background…');
    try {
      const bg = await upload(h);
      const { error } = await C().client.from('rooms').update({ bg }).eq('id', id).select().single();
      if (error) throw error;
      say('Background ready ✦'); C().loadRooms();
      if (id === current) await refresh();
    } catch (x) { say('Background not saved: ' + (x.message || 'try again')); }
  }
  function show(r) {
    room = r; $('rsEdit').hidden = !r || r.created_by !== C().user?.id;
    $('rsLock').hidden = !r?.is_private; $('rsInvite').hidden = !!r?.is_private; // nobody else could open the link anyway
    const url = r?.bg?.url || '', old = $('rsMedia');
    if (r) $('activeRoomName').textContent = r.name;
    if (old?.dataset.url === url) return;
    old?.remove(); if (!url) return;
    const el = document.createElement(r.bg.type === 'video' ? 'video' : 'img');
    Object.assign(el, { id: 'rsMedia', src: url, muted: true, loop: true, autoplay: true, playsInline: true }); el.dataset.url = url;
    document.querySelector('#roomStage .rs-bg').append(el);
  }
  let current = null;
  async function refresh() {
    const id = current; if (!id) return;
    const { data } = await C().client.from('rooms').select('*').eq('id', id).maybeSingle();
    if (data && id === current) show(data);
  }
  // Private rooms: the creator and the admin may enter. A co-admin can see the room but not join it.
  async function allowed(id) {
    const [room, mine] = await Promise.all([C().client.from('rooms').select('id,is_private,created_by').eq('id', id).maybeSingle(), C().client.rpc('my_role')]);
    if (room.error) { say(room.error.message); return false; }
    const r = room.data;
    if (!r) { say('That room was not found.'); return false; }
    if (r.is_private && r.created_by !== C().user?.id && mine.data !== 'admin') {
      say(mine.data === 'co' ? 'Private room: co-admins can see it but can’t join.' : 'This room is private.'); return false;
    }
    return true;
  }
  C().joinRoom = async function (id, name) {
    if (C().user && !(await allowed(id))) return;
    const joining = join.call(this, id, name); // leaves the old room first, which clears current
    current = id;
    await joining; await refresh();
  };
  setInterval(() => { if (!document.hidden) refresh(); }, 20000);
  document.addEventListener('nightowl:roomleave', () => { current = null; show(null); });

  document.querySelectorAll('[data-cr]').forEach(b => b.onclick = () => pane(b.dataset.cr));
  document.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => {
    kind = b.dataset.kind; document.querySelectorAll('[data-kind]').forEach(x => x.classList.toggle('on', x === b));
    $('pxTabs').classList.toggle('v', kind === 'videos'); search();
  });
  let wait; $('pxQ').oninput = () => { clearTimeout(wait); wait = setTimeout(search, 500); };
  $('pxQ').onkeydown = e => { if (e.key === 'Enter') e.preventDefault(); };
  $('pxCat').onchange = search;
  $('pxNone').onclick = () => { pick = null; [...$('pxGrid').children].forEach(x => x.classList?.remove('on')); say('Default background selected'); };
  $('crX').onclick = () => { $('crOverlay').hidden = true; };
  $('rsEdit').onclick = () => open(room);
})();
;

/* ===== lobby.js ===== */
/* Room cards, All / Favorites / Hosted filters, live head count, delete (creator or admin) */
(() => {
  const C = () => window.NightOwlCloud, $ = id => document.getElementById(id), say = m => window.toast?.(m);
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let rooms = [], role = null, tab = 'all', lobby = null, lobbyUser = null, here = null, ready = false;
  const LOCK = '<svg class="emo" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4"/></svg>';

  document.head.append(make('style', '', `
  .rc-bar{display:flex;gap:6px;align-items:center;margin:0 0 14px;flex-wrap:wrap}
  .rc-bar #createRoom{margin-left:auto}
  .room-grid .rc{min-width:0;padding:6px;background:var(--panel);border:1px solid var(--line);border-radius:18px;display:flex;flex-direction:column}
  .rc-cover{position:relative;aspect-ratio:16/9;border-radius:13px;overflow:hidden;cursor:pointer;background:linear-gradient(#1b1d4a,#6a3a8c 60%,#d35f8d)}
  .rc-cover>img,.rc-cover>video{width:100%;height:100%;object-fit:cover;display:block}
  .rc-cover:after{content:"";position:absolute;inset:0;background:linear-gradient(#0000 45%,#000c);pointer-events:none}
  .rc-name{position:absolute;left:16px;right:16px;bottom:14px;z-index:1;margin:0;font-size:18px;color:#fff;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;background:none;border:0;text-align:left;cursor:pointer;font-weight:700}
  .rc-star,.rc-count,.rc-del{position:absolute;top:10px;z-index:1;background:#000a;color:#fff;border:0;border-radius:10px;padding:7px 11px;font-size:13px}
  .rc-star{left:10px;cursor:pointer}.rc-star.on{color:#ffd36a}.rc-count{right:10px}.rc-del{left:52px;cursor:pointer}
  .rc p{margin:12px 10px 8px;min-height:18px;font-size:13px;color:var(--muted);overflow-wrap:anywhere}
  .rc-chips{display:flex;flex-wrap:wrap;gap:6px;margin:auto 10px 8px}
  .rc-chip{padding:5px 12px;border-radius:99px;background:var(--panel2);font-size:12px;color:var(--muted)}
  .rc-chip.priv{display:inline-flex;align-items:center;gap:5px;background:#a78bfa24;color:#c4b5fd;border:1px solid #a78bfa55}
  .rc-chip.viewonly{background:#ffd36a1f;color:#ffd36a;border:1px solid #ffd36a55}
  .rc-priv{position:absolute;top:10px;right:72px;z-index:1;display:inline-flex;align-items:center;gap:5px;background:#2a1b5acc;color:#e4dcff;border:1px solid #a78bfa88;border-radius:10px;padding:7px 10px;font-size:12px;font-weight:600;backdrop-filter:blur(4px)}
  .rc.locked .rc-cover{cursor:not-allowed}.rc.locked .rc-cover>img,.rc.locked .rc-cover>video{filter:saturate(.5) brightness(.8)}
  .room-grid>.empty{grid-column:1/-1}`));

  const bar = make('div', 'rc-bar');
  [['all', 'All Rooms'], ['fav', 'Favorites'], ['mine', 'Hosted']].forEach(([id, label]) => {
    const b = make('button', 'rc-tab' + (id === tab ? ' on' : ''), label); b.type = 'button';
    b.onclick = () => { tab = id; bar.querySelectorAll('.rc-tab').forEach(x => x.classList.toggle('on', x === b)); paint(); };
    bar.append(b);
  });
  bar.append($('createRoom'));
  $('roomGrid').before(bar);

  const favKey = () => 'nightowl-fav-' + C().user?.id;
  const favs = () => { try { return JSON.parse(localStorage.getItem(favKey())) || []; } catch { return []; } };
  const count = id => lobby ? Object.values(lobby.presenceState()).filter(m => m.at(-1)?.room === id).length : 0;
  const counts = () => document.querySelectorAll('[data-count]').forEach(e => e.textContent = '👥 ' + count(e.dataset.count));

  function card(r) {
    const el = make('article', 'rc'), cover = make('div', 'rc-cover'), fav = favs().includes(r.id);
    if (r.bg?.url) {
      const video = r.bg.type === 'video', m = make(video ? 'video' : 'img');
      if (video) { m.muted = true; m.playsInline = true; m.preload = 'metadata'; m.src = r.bg.url + '#t=0.1'; }
      else { m.loading = 'lazy'; m.alt = ''; m.src = r.bg.url; }
      cover.append(m);
    }
    const star = make('button', 'rc-star' + (fav ? ' on' : ''), fav ? '★' : '☆'); star.type = 'button'; star.setAttribute('aria-label', 'Favorite');
    star.onclick = e => {
      e.stopPropagation();
      try { localStorage.setItem(favKey(), JSON.stringify(fav ? favs().filter(x => x !== r.id) : [...favs(), r.id])); } catch {}
      paint();
    };
    const num = make('span', 'rc-count', '👥 ' + count(r.id)); num.dataset.count = r.id;
    const name = make('button', 'rc-name', r.name); name.type = 'button';
    cover.append(star, num, name);
    const locked = r.is_private && r.created_by !== C().user?.id && role !== 'admin'; // a co-admin sees it, cannot enter
    if (r.is_private) { const p = make('span', 'rc-priv'); p.insertAdjacentHTML('beforeend', LOCK); p.append('Private'); cover.append(p); }
    if (r.created_by === C().user?.id || role === 'admin') {
      const del = make('button', 'rc-del', '🗑'); del.type = 'button'; del.setAttribute('aria-label', 'Delete room');
      del.onclick = e => { e.stopPropagation(); remove(r, del); };
      cover.append(del);
    }
    cover.onclick = () => locked ? say('Private room: co-admins can see it but can’t join.') : C().joinRoom(r.id, r.name);
    const chips = make('div', 'rc-chips'); chips.append(make('span', 'rc-chip', r.room_type || 'Study'));
    if (r.is_private) { const c = make('span', 'rc-chip priv'); c.insertAdjacentHTML('beforeend', LOCK); c.append('Private room'); chips.append(c); }
    if (locked) chips.append(make('span', 'rc-chip viewonly', 'View only'));
    el.classList.toggle('locked', locked);
    el.append(cover, make('p', '', r.description || ''), chips);
    return el;
  }
  function paint() {
    if (!C().user) return;
    const f = favs(), list = rooms.filter(r => tab === 'fav' ? f.includes(r.id) : tab === 'mine' ? r.created_by === C().user.id : true);
    const empty = { all: 'No rooms yet. Be the first: tap “Create a room”.', fav: 'No favorites yet. Tap ☆ on a room.', mine: 'You haven’t created a room yet.' }[tab];
    $('roomGrid').replaceChildren(...(list.length ? list.map(card) : [make('div', 'empty', empty)]));
  }
  async function remove(r, button) {
    if (!confirm(`Delete "${r.name}" and its chat for everyone?`)) return;
    button.disabled = true;
    const mine = r.created_by === C().user.id;
    const { data, error } = await (mine ? C().client.from('rooms').delete().eq('id', r.id).select() : C().client.rpc('delete_room', { room: String(r.id) }));
    if (error || (mine && !data?.length)) { say(error?.message || 'Could not delete this room.'); button.disabled = false; return; }
    say('Room deleted'); await C().loadRooms();
  }
  function watch() {
    const id = C().user.id;
    if (lobbyUser === id) return;
    if (lobby) C().client.removeChannel(lobby);
    lobbyUser = id; ready = false;
    lobby = C().client.channel('lobby', { config: { presence: { key: id } } });
    lobby.on('presence', { event: 'sync' }, counts).subscribe(s => { ready = s === 'SUBSCRIBED'; if (ready && here) lobby.track({ room: here }); });
  }
  C().loadRooms = async function () {
    if (!C().user) { // guests: everything else works, live rooms need an account
      const go = make('button', 'primary-btn', 'Sign in or sign up'); go.type = 'button'; go.addEventListener('click', () => { $('authOverlay').hidden = false; });
      $('roomGrid').replaceChildren(make('div', 'empty', 'Live rooms are for signed-in students. The timer, tasks and stats work without an account.'), go);
      return;
    }
    watch();
    const [list, mine] = await Promise.all([C().client.from('rooms').select('*').order('created_at', { ascending: false }), C().client.rpc('my_role')]);
    if (list.error) return console.warn(list.error.message);
    rooms = list.data; role = mine.data;
    if ($('roomNotice')) $('roomNotice').hidden = true;
    paint();
  };
  document.addEventListener('nightowl:roomopen', e => { here = e.detail.id; if (ready) lobby.track({ room: here }); });
  document.addEventListener('nightowl:roomleave', () => { here = null; if (ready) lobby.untrack(); });
  document.addEventListener('nightowl:auth', () => {
    if (C().user) return;
    if (lobby) C().client.removeChannel(lobby);
    lobby = lobbyUser = null; rooms = []; role = null; $('roomGrid').replaceChildren(); C().loadRooms();
  });
  document.querySelectorAll('.nav-item[data-view="rooms"],.tab[data-view="rooms"]').forEach(b => b.addEventListener('click', () => C().loadRooms()));
})();
;

/* ===== lbfx.js ===== */
/* Leaderboard: filters sit in the top bar */
(() => {
  const C = () => window.NightOwlCloud, $ = id => document.getElementById(id), list = $('lbList'), page = $('leaderboard');
  if (!list || !page) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const time = m => m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
  let run = 0, timers = [];

  document.head.append(make('style', '', `

  #lbFx{color:var(--text);min-height:520px;padding:4px 0 30px}
  .fx-top{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px}
  .fx-top .chips-row{margin:0}.fx-filters{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center}
  .fx-progress{height:3px;margin-top:12px;background:#a78bfa;transform-origin:left;animation:fx-grow 4.8s linear both}
  .fx-scene{min-height:440px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:14px}
  .fx-scene h2{font-size:clamp(28px,5vw,46px);line-height:1.15;margin:0;max-width:600px;animation:fx-up .5s both}
  .fx-accent{color:var(--purple);text-shadow:0 0 24px #8f70ff99}
  .fx-big{font-size:clamp(54px,10vw,104px);font-weight:800;line-height:1.05;overflow-wrap:anywhere;max-width:100%;animation:fx-pop .6s cubic-bezier(.2,1.6,.4,1) both}
  .fx-small{font-size:12px;letter-spacing:.3em;color:var(--purple);animation:fx-up .4s both}
  .fx-late{animation:fx-up .5s .45s both}
  .fx-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:32px;max-width:1500px;margin:auto}
  .fx-col{min-width:0}
  @media (min-width:760px){.fx-grid{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}}
  #leaderboard .fr-wrap{max-width:none;width:100%}
  .fx-graph{display:grid;grid-template-columns:repeat(18,1fr);grid-template-rows:repeat(5,1fr);aspect-ratio:18/5;gap:5px;margin-bottom:14px}
  .fx-week{display:grid;grid-template-columns:repeat(7,1fr);gap:6px;aspect-ratio:18/5;margin-bottom:14px}
  .fx-week i{display:flex;align-items:flex-end;justify-content:center;padding-bottom:6px;border-radius:6px;background:#8f70ff14;color:var(--muted);font-style:normal;font-size:11px}
  .fx-week i.on{background:#8f70ff;color:#fff}
  .fx-graph i{border-radius:6px;background:#8f70ff14}.fx-graph i.on{background:#8f70ff}
  .fx-person{display:flex;align-items:center;gap:10px;min-width:0}.fx-person .avatar{flex:none;width:34px;height:34px}
  .fx-head{margin:24px 0 14px;animation:fx-up .4s both}
  .fx-head h2{margin:0;font-size:clamp(24px,4vw,34px)}.fx-head small{letter-spacing:.2em;color:var(--muted)}
  .fx-row{display:grid;grid-template-columns:22px minmax(0,1.5fr) minmax(30px,1fr) 66px;gap:10px;align-items:center;margin:8px 0;padding:12px 14px;border-radius:12px;background:#8f70ff12;border:1px solid transparent;animation:fx-up .45s var(--d) both}
  .fx-row.first{border-color:#a78bfa;background:#8f70ff2e}
  .fx-row.me .fr-name:after{content:" (you)";color:var(--muted);font-weight:400}
  .fx-row .fr-name{background:none;border:0;color:var(--text);font:inherit;font-weight:700;text-align:left;padding:0;cursor:pointer;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;min-width:0}
  .fx-bar{height:10px;border-radius:9px;background:#8f70ff1f;overflow:hidden}
  .fx-bar i{display:block;height:100%;width:var(--w);border-radius:9px;background:#8d87a3;transform-origin:left;animation:fx-grow .9s var(--d) cubic-bezier(.2,.8,.2,1) both}
  .first .fx-bar i{background:linear-gradient(90deg,#8f70ff,#d8c9ff)}
  .fx-row b{text-align:right;font-variant-numeric:tabular-nums}
  .fx-big.fr-name{display:block;flex:none;text-align:center;width:100%}
  @keyframes fx-up{from{opacity:0;translate:0 16px}}
  @keyframes fx-pop{from{opacity:0;scale:.4;filter:blur(8px)}}
  @keyframes fx-grow{from{scale:0 1}}
  @media (prefers-reduced-motion:reduce){#lbFx *{animation:none!important}}`));

  // top bar: the page's own filter buttons are moved here, so they keep working
  const box = make('div'), top = make('div', 'fx-top'), filters = make('div', 'fx-filters'), stage = make('div');
  box.id = 'lbFx';
  page.querySelectorAll('.chips-row').forEach(row => filters.append(row));
  top.append(filters); box.append(top, stage); list.before(box);

  const on = (attr, fallback) => filters.querySelector(`[data-${attr}].on`)?.dataset[attr] || fallback;
  const periodName = () => ({ today: 'TODAY', all: 'ALL TIME' })[on('period', 'week')] || 'LAST 7 DAYS';
  const scene = (...items) => { const s = make('div', 'fx-scene'); s.append(...items); return s; };

  const dayKey = ago => new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10); // UTC, like the database

  // label for one day: only the time of whoever focused most
  let tops = {};
  const dayTip = key => tops ? time(tops[key]?.minutes || 0) : '';

  // your own last 90 days, one square each, oldest first and today last
  function blocks(days) {
    const set = new Set(days), wrap = make('div', 'fx-graph');
    for (let ago = 89; ago >= 0; ago--) {
      const key = dayKey(ago), i = make('i', set.has(key) ? 'on' : ''); i.title = dayTip(key); wrap.append(i);
    }
    return wrap;
  }
  // one bar per day for your last 7 days, today on the right
  function week(days) {
    const set = new Set(days), wrap = make('div', 'fx-week');
    for (let ago = 6; ago >= 0; ago--) {
      const key = dayKey(ago), label = new Date(key).toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' });
      const bar = make('i', set.has(key) ? 'on' : '', label); bar.title = dayTip(key); wrap.append(bar);
    }
    return wrap;
  }
  function column(title, subtitle, rows, format, visual, message) {
    const col = make('section', 'fx-col'), head = make('div', 'fx-head'), id = run;
    head.append(make('h2', '', title), make('small', '', subtitle));
    col.append(head);
    if (visual) col.append(visual);
    if (message) { col.append(make('p', '', message)); return col; }
    const best = Math.max(1, ...rows.map(r => r.value));
    const shown = rows.slice(0, 7);
    col.append(...shown.map((r, i) => {
      const el = make('div', `fx-row${i === 0 && r.value ? ' first' : ''}${r.user_id === C().user.id ? ' me' : ''}`);
      el.style.cssText = `--d:${i * .18}s;--w:${r.value / best * 100}%`;
      const person = make('div', 'fx-person'), pfp = make('span', 'avatar', (r.name || 'S')[0].toUpperCase()); pfp.dataset.uid = r.user_id;
      const name = make('button', 'fr-name', r.name); name.type = 'button'; name.dataset.viewProfile = r.user_id; name.dataset.name = r.name;
      person.append(pfp, name);
      const bar = make('div', 'fx-bar'); bar.append(make('i'));
      const value = make('b', '', format(calm.matches ? r.value : 0));
      if (!calm.matches) {
        const start = performance.now() + i * 180;
        const step = now => {
          if (id !== run) return;
          const k = Math.min(1, Math.max(0, (now - start) / 900));
          value.textContent = format(Math.round(r.value * k));
          if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }
      el.append(make('span', '', String(i + 1)), person, bar, value);
      return el;
    }));
    return col;
  }
  function board(rows, streak) {
    const me = C().user.id, people = streak.data || [], myDays = people.find(p => p.user_id === me)?.days || [];
    const focus = rows.map(r => ({ ...r, value: r.minutes }));
    const mine = people.find(p => p.user_id === me);
    const missing = streak.error && (streak.error.code === 'PGRST202' ? 'Run nightowl_streaks.sql in Supabase to turn this on.' : streak.error.message);
    const longest = people.map(p => ({ ...p, value: p.longest }));
    const grid = make('div', 'fx-grid');
    grid.append(
      column(`TOP ${Math.min(7, focus.length)}`, `FOCUS TIME · ${periodName()}`, focus, time, week(myDays)),
      column('STREAKS', `LONGEST STREAK · YOURS: ${mine?.longest || 0}`, longest,
        n => `${n} day${n === 1 ? '' : 's'}`, missing ? null : blocks(myDays), missing));
    stage.replaceChildren(grid);
    C().fetchProfiles?.([...new Set([...focus.slice(0, 7), ...longest.slice(0, 7)].map(r => r.user_id))]); C().paintAvatars?.();
  }

  async function play() {
    const id = ++run; timers.forEach(clearTimeout); timers = [];
    if (!C()?.user) { box.hidden = true; list.hidden = false; return; }
    box.hidden = false; list.hidden = true; stage.replaceChildren();
    const friends_only = on('scope', 'friends') === 'friends';
    const [{ data, error }, streak, daily] = await Promise.all([
      C().client.rpc('leaderboard', { period: on('period', 'week'), friends_only }),
      C().client.rpc('streaks', { friends_only }),
      C().client.rpc('daily_top', { friends_only })
    ]);
    if (id !== run) return;
    tops = daily.error ? null : Object.fromEntries((daily.data || []).map(d => [d.day, d]));
    if (error) return stage.replaceChildren(scene(make('p', '', error.message)));
    const rows = data || [], champ = rows[0], studying = rows.filter(r => r.minutes > 0).length;
    if (calm.matches) return board(rows, streak);
    const q = make('h2', '', 'Who focused the most? '); q.append(make('span', 'fx-accent', 'Guess…'));
    stage.replaceChildren(make('div', 'fx-progress'), scene(q, make('div', 'fx-big fx-accent fx-late', '?')));
    const line = stage.firstChild;
    timers.push(setTimeout(() => stage.replaceChildren(line, studying
      ? scene(make('div', 'fx-small', `${studying} STUDYING · ${periodName()}`), make('div', 'fx-big fx-accent fr-name', champ.name), make('h2', 'fx-late', `${time(champ.minutes)} of focus.`))
      : scene(make('div', 'fx-small', periodName()), make('div', 'fx-big fx-accent', 'No one yet'), make('h2', 'fx-late', 'Save a session to take first place.'))), 1800));
    timers.push(setTimeout(() => board(rows, streak), 4800));
  }

  filters.addEventListener('click', e => { if (e.target.closest('[data-period],[data-scope]')) setTimeout(play); });
  document.querySelector('.nav-item[data-view="leaderboard"]').addEventListener('click', () => {
    filters.querySelector('[data-scope="all"]')?.click(); // open on Everyone; the click starts the animation
  });
  document.addEventListener('nightowl:auth', () => { play(); });
  play();
})();
;

/* ===== profilecard.js ===== */
/* Profile card: streak, focus this month, followers, online + current room (private marked), admin badge,
   Follow / Friend buttons. Needs nightowl_profile_card.sql */
(() => {
  const $ = id => document.getElementById(id), C = () => window.NightOwlCloud, say = m => window.toast?.(m);
  const card = $('pfOverlay'); if (!card) return;

  // closing effect: the opening "island" in reverse, then the background fades
  document.head.insertAdjacentHTML('beforeend', `<style>
  #pfOverlay.closing{pointer-events:none;animation:pf-fade .18s .2s both}
  #pfOverlay.closing .pf-card{animation:pf-shrink .36s cubic-bezier(.5,0,.6,1) both}
  #pfOverlay.closing .pf-card>*{animation:pf-fade .12s both}
  @keyframes pf-fade{to{opacity:0}}
  @keyframes pf-shrink{55%{opacity:1;transform:scale(1,.16);border-radius:60px}100%{opacity:0;transform:scale(.5,.16);border-radius:60px}}
  @media (prefers-reduced-motion:reduce){#pfOverlay.closing,#pfOverlay.closing *{animation:none!important}}
  </style>`);
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const hm = m => m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
  const LOCK = '<svg class="emo" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4"/></svg>';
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
;

/* ===== dropdown.js ===== */
/* NightOwl dropdowns: replaces the browser's menu for every <select> (also ones added later).
   The real <select> stays in the page, so values, change events and your other code keep working. */
(() => {
  let pop = null, back = null, sel = null, items = [], active = -1, typed = '', typedAt = 0;
  const sheet = () => matchMedia('(max-width:560px)').matches;
  const tick = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>';
  const usable = s => s && s.tagName === 'SELECT' && !s.disabled && !s.multiple && !(s.size > 1);

  function mark(i, scroll = true) {
    items.forEach((el, n) => el.classList.toggle('on', n === i));
    active = i;
    const el = items[i];
    if (el) { sel.setAttribute('aria-activedescendant', el.id); if (scroll) el.scrollIntoView({ block: 'nearest' }); }
  }
  function step(dir) {
    let i = active;
    do i += dir; while (i >= 0 && i < items.length && items[i].getAttribute('aria-disabled'));
    if (i >= 0 && i < items.length) mark(i);
  }
  function place() {
    const r = sel.getBoundingClientRect(), gap = 6, edge = 10;
    if (pop.classList.contains('sheet')) return;
    const below = innerHeight - r.bottom - gap - edge, above = r.top - gap - edge, want = Math.min(pop.scrollHeight, 300);
    const up = below < want && above > below, room = Math.max(120, Math.min(300, up ? above : below));
    pop.style.maxHeight = room + 'px';
    pop.style.minWidth = r.width + 'px';
    const w = pop.offsetWidth, h = Math.min(pop.scrollHeight, room);
    pop.style.left = Math.max(edge, Math.min(r.left, innerWidth - w - edge)) + 'px';
    pop.style.top = (up ? r.top - gap - h : r.bottom + gap) + 'px';
    pop.style.transformOrigin = up ? 'bottom' : 'top';
  }
  function open(select) {
    if (sel === select && pop) return close();
    close();
    sel = select;
    pop = document.createElement('div');
    pop.className = 'nsel-pop' + (sheet() ? ' sheet' : '');
    pop.setAttribute('role', 'listbox');
    const label = select.getAttribute('aria-label') || select.labels?.[0]?.textContent.trim();
    if (pop.classList.contains('sheet')) {
      back = document.createElement('div'); back.className = 'nsel-back'; document.body.append(back);
      if (label) { const t = document.createElement('p'); t.className = 'nsel-title'; t.textContent = label; pop.append(t); }
    }
    const uid = 'nsel' + Date.now();
    items = [...select.options].map((o, i) => {
      const el = document.createElement('div'), text = document.createElement('span');
      el.id = uid + '-' + i; el.className = 'nsel-opt'; el.setAttribute('role', 'option'); el.dataset.i = i;
      el.setAttribute('aria-selected', o.selected); if (o.disabled) el.setAttribute('aria-disabled', 'true');
      text.textContent = o.textContent; el.append(text); el.insertAdjacentHTML('beforeend', tick);
      pop.append(el); return el;
    });
    document.body.append(pop);
    select.setAttribute('aria-expanded', 'true');
    place(); mark(Math.max(0, select.selectedIndex));
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', keys, true);
    addEventListener('resize', close); addEventListener('scroll', scrolled, true);
  }
  function close() {
    if (!pop) return;
    pop.remove(); back?.remove();
    sel.removeAttribute('aria-expanded'); sel.removeAttribute('aria-activedescendant');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', keys, true);
    removeEventListener('resize', close); removeEventListener('scroll', scrolled, true);
    pop = back = sel = null; items = []; active = -1;
  }
  function choose(i) {
    const s = sel, changed = s.selectedIndex !== i;
    close();
    if (changed) {
      s.selectedIndex = i;
      s.dispatchEvent(new Event('input', { bubbles: true }));
      s.dispatchEvent(new Event('change', { bubbles: true }));
    }
    s.focus({ preventScroll: true });
  }
  const outside = e => { if (!pop.contains(e.target) && e.target !== sel) close(); };
  const scrolled = e => { if (pop && !pop.contains(e.target)) close(); };
  function keys(e) {
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); const s = sel; close(); s.focus(); }
    else if (k === 'ArrowDown') { e.preventDefault(); step(1); }
    else if (k === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (k === 'Home') { e.preventDefault(); mark(0); }
    else if (k === 'End') { e.preventDefault(); mark(items.length - 1); }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); if (active >= 0 && !items[active].getAttribute('aria-disabled')) choose(active); }
    else if (k === 'Tab') close();
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { // type a few letters to jump
      const now = Date.now(); typed = now - typedAt > 700 ? k.toLowerCase() : typed + k.toLowerCase(); typedAt = now;
      const opts = [...sel.options], from = typed.length === 1 ? active + 1 : active;
      const hit = [...opts.slice(from), ...opts.slice(0, from)].find(o => !o.disabled && o.textContent.trim().toLowerCase().startsWith(typed));
      if (hit) { e.preventDefault(); mark(opts.indexOf(hit)); }
    }
  }

  // Delegated, so selects created later work too
  const target = e => { const s = e.target.closest?.('select'); return usable(s) ? s : null; };
  document.addEventListener('mousedown', e => { if (target(e)) e.preventDefault(); }, true); // stops the native menu
  document.addEventListener('click', e => {
    const s = target(e); if (!s) return;
    e.preventDefault(); s.focus({ preventScroll: true }); open(s);
  }, true);
  document.addEventListener('keydown', e => {
    if (pop) return;
    const s = target(e); if (!s) return;
    if (e.key === 'Enter' || e.key === ' ' || (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp'))) { e.preventDefault(); open(s); }
  }, true);
  document.addEventListener('pointerup', e => {
    const o = pop && e.target.closest?.('.nsel-opt');
    if (o && pop.contains(o) && !o.getAttribute('aria-disabled')) choose(+o.dataset.i);
    else if (pop && e.target === back) close();
  });
  document.addEventListener('pointermove', e => {
    const o = pop && e.target.closest?.('.nsel-opt');
    if (o && pop.contains(o) && +o.dataset.i !== active && !o.getAttribute('aria-disabled')) mark(+o.dataset.i, false);
  });
})();
;

/* ===== datepicker.js ===== */
/* NightOwl date picker: replaces the browser's calendar for every <input type="date"> (also ones added later).
   The real input stays in the page, so values (YYYY-MM-DD), change events and your other code keep working.
   Looks like the dropdowns: same popup, same bottom sheet on phones. */
(() => {
  let pop = null, back = null, inp = null, grid = null, title = null, clearBtn = null, cur = null, uid = '';
  const sheet = () => matchMedia('(max-width:560px)').matches;
  const usable = el => el && el.tagName === 'INPUT' && el.type === 'date' && !el.disabled;
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
  const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const addMonths = (d, n) => {
    const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
    t.setDate(Math.min(d.getDate(), new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()));
    return t;
  };
  const MONTH = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' });
  const LONG = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const arrow = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const btn = (cls, label, data) => { const b = el('button', cls); b.type = 'button'; b.tabIndex = -1; if (label) b.setAttribute('aria-label', label); Object.assign(b.dataset, data); return b; };

  function paint() {
    const first = new Date(cur.getFullYear(), cur.getMonth(), 1), start = addDays(first, -first.getDay());
    const sel = parse(inp.value), now = today();
    title.textContent = MONTH.format(cur);
    clearBtn.disabled = !inp.value;
    grid.replaceChildren(...Array.from({ length: 42 }, (_, i) => { // always 6 weeks, so the popup never changes height
      const d = addDays(start, i), b = btn('dp-day', LONG.format(d), { d: iso(d) });
      b.textContent = d.getDate(); b.id = uid + iso(d); b.setAttribute('role', 'gridcell');
      b.setAttribute('aria-selected', !!sel && +d === +sel);
      if (d.getMonth() !== cur.getMonth()) b.classList.add('out');
      if (+d === +now) { b.classList.add('today'); b.setAttribute('aria-current', 'date'); }
      if (+d === +cur) { b.classList.add('on'); inp.setAttribute('aria-activedescendant', b.id); }
      return b;
    }));
  }
  function place() {
    if (pop.classList.contains('sheet')) return;
    const r = inp.getBoundingClientRect(), gap = 6, edge = 10;
    const below = innerHeight - r.bottom - gap - edge, above = r.top - gap - edge, want = pop.scrollHeight;
    const up = below < want && above > below, room = Math.max(160, up ? above : below);
    pop.style.maxHeight = room + 'px';
    const w = pop.offsetWidth, h = Math.min(want, room);
    pop.style.left = Math.max(edge, Math.min(r.left, innerWidth - w - edge)) + 'px';
    pop.style.top = (up ? r.top - gap - h : r.bottom + gap) + 'px';
    pop.style.transformOrigin = up ? 'bottom' : 'top';
  }
  function open(input) {
    if (inp === input && pop) return close();
    close();
    inp = input; cur = parse(input.value) || today(); uid = 'dp' + Date.now() + '-';
    pop = el('div', 'nsel-pop dp-pop' + (sheet() ? ' sheet' : ''));
    const label = input.getAttribute('aria-label') || input.labels?.[0]?.textContent.trim() || 'Choose a date';
    pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', label);
    if (pop.classList.contains('sheet')) {
      back = el('div', 'nsel-back');
      pop.append(el('p', 'nsel-title', label));
    }
    const top = el('div', 'dp-top'), nav = el('div', 'dp-nav');
    const prev = btn('dp-step', 'Previous month', { go: -1 }), next = btn('dp-step', 'Next month', { go: 1 });
    prev.innerHTML = arrow('M15 5l-7 7 7 7'); next.innerHTML = arrow('M9 5l7 7-7 7');
    title = el('div', 'dp-title'); title.setAttribute('aria-live', 'polite');
    nav.append(prev, next); top.append(title, nav);
    const week = el('div', 'dp-week'); week.setAttribute('aria-hidden', 'true');
    ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].forEach(n => week.append(el('span', '', n)));
    grid = el('div', 'dp-grid'); grid.setAttribute('role', 'grid');
    const foot = el('div', 'dp-foot');
    clearBtn = btn('', null, { dp: 'clear' }); clearBtn.textContent = 'Clear';
    const todayBtn = btn('', null, { dp: 'today' }); todayBtn.textContent = 'Today';
    foot.append(clearBtn, todayBtn);
    pop.append(top, week, grid, foot);
    // inside an open <dialog> the popup has to live in the dialog, or it would sit behind it
    const host = input.closest('dialog') || document.body;
    if (back) host.append(back);
    host.append(pop);
    if (host !== document.body) host.addEventListener('close', close, { once: true });
    input.setAttribute('aria-expanded', 'true'); input.setAttribute('aria-haspopup', 'dialog');
    paint(); place();
    pop.addEventListener('mousedown', e => e.preventDefault()); // keeps focus on the field
    pop.addEventListener('click', onPop);
    pop.addEventListener('pointermove', () => pop.classList.remove('kbd'));
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', keys, true);
    addEventListener('resize', close); addEventListener('scroll', scrolled, true);
  }
  function close() {
    if (!pop) return;
    pop.remove(); back?.remove();
    inp.removeAttribute('aria-expanded'); inp.removeAttribute('aria-activedescendant');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', keys, true);
    removeEventListener('resize', close); removeEventListener('scroll', scrolled, true);
    pop = back = inp = grid = title = clearBtn = cur = null;
  }
  function set(input, value) {
    if (input.value === value) return;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function pick(d) {
    const i = inp; close();
    set(i, d ? iso(d) : '');
    i.focus({ preventScroll: true });
  }
  function move(d) { cur = d; pop.classList.add('kbd'); paint(); }
  function onPop(e) {
    const b = e.target.closest?.('button'); if (!b || !pop.contains(b) || b.disabled) return;
    if (b.dataset.d) pick(parse(b.dataset.d));
    else if (b.dataset.go) { cur = addMonths(cur, +b.dataset.go); paint(); }
    else if (b.dataset.dp === 'today') pick(today());
    else if (b.dataset.dp === 'clear') pick(null);
  }
  const outside = e => { if (e.target === back || (!pop.contains(e.target) && e.target !== inp)) close(); };
  const scrolled = e => { if (pop && !pop.contains(e.target)) close(); };
  function keys(e) {
    const k = e.key, days = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[k];
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); const i = inp; close(); i.focus(); }
    else if (days) { e.preventDefault(); move(addDays(cur, days)); }
    else if (k === 'PageUp' || k === 'PageDown') { e.preventDefault(); move(addMonths(cur, (k === 'PageUp' ? -1 : 1) * (e.shiftKey ? 12 : 1))); }
    else if (k === 'Home') { e.preventDefault(); move(addDays(cur, -cur.getDay())); }
    else if (k === 'End') { e.preventDefault(); move(addDays(cur, 6 - cur.getDay())); }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); pick(cur); }
    else if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); pick(null); }
    else if (k === 'Tab') close();
  }

  // Delegated, so inputs created later (like the edit-task dialog) work too
  const target = e => { const i = e.target.closest?.('input[type="date"]'); return usable(i) ? i : null; };
  document.addEventListener('focusin', e => { const i = target(e); if (i) i.readOnly = true; }, true); // no typing into the browser's date fields
  document.addEventListener('mousedown', e => { if (target(e)) e.preventDefault(); }, true);          // stops the native calendar
  document.addEventListener('click', e => {
    const i = target(e); if (!i) return;
    e.preventDefault(); i.readOnly = true; i.focus({ preventScroll: true }); open(i);
  }, true);
  document.addEventListener('keydown', e => {
    if (pop) return;
    const i = target(e); if (!i) return;
    if (e.key === 'Enter' || e.key === ' ' || (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp'))) { e.preventDefault(); open(i); }
    else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); set(i, ''); }
  }, true);
})();
;

/* ===== icons.js ===== */
/* NightOwl: shows every emoji and symbol icon as an inline SVG. Text typed by users is left as written. */
(() => {
  const face = x => '<circle cx="12" cy="12" r="10"/>' + x, p = d => `<path d="${d}"/>`;
  const heart = p('M12 21C5 16 2 12 2 8.5 2 3 10 2 12 7c2-5 10-4 10 1.500C22 12 19 16 12 21z');
  const star = 'M12 3l2.8 5.8 6.2.8-4.500 4.400 1.100 6.200L12 17.200l-5.600 3 1.100-6.200L3 9.600l6.200-.8z';
  const spark = p('M12 2c1 7 3 9 10 10-7 1-9 3-10 10-1-7-3-9-10-10 7-1 9-3 10-10z');
  const eyes = p('M9 9.500h.01M15 9.500h.01');
  const animal = ears => ears + '<circle cx="12" cy="14" r="8"/>' + p('M9 12.500h.01M15 12.500h.01M10 17q2 1.500 4 0');
  const people = '<circle cx="9" cy="8" r="3.500"/>' + p('M3 20c0-7 12-7 12 0M16 5a3 3 0 0 1 0 6M18 15c2 1 3 2 3 5');
  const medal = n => p('M8 2l4 7 4-7') + '<circle cx="12" cy="15" r="7"/>' + `<text x="12" y="18.500" text-anchor="middle" font-size="9" fill="currentColor" stroke="none">${n}</text>`;
  const I = {
    '✕✗': p('M6 6l12 12M18 6L6 18'), '✓': p('M5 12l5 5 9-10'), '✦✧': spark, '●': '<circle cx="12" cy="12" r="6" fill="currentColor"/>',
    '▶': p('M7 4l13 8-13 8z'), '❚': p('M10 5v14M15 5v14'), '❤💖💗💕💘💝🩷♥♡': heart, '🌸': '<circle cx="12" cy="12" r="2.500"/>' + p('M12 9c-5-9 5-9 0 0M15 12c9-5 9 5 0 0M12 15c5 9-5 9 0 0M9 12c-9 5-9-5 0 0'),
    '😌': face(p('M7 10q2-2 3 0M14 10q2-2 3 0M8 15q4 3 8 0')), '😏': face(eyes + p('M9 16q4 0 7-3')), '🙈': face(p('M6 8l5 3M18 8l-5 3M9 16h6')),
    '🥺': face('<circle cx="8.500" cy="10" r="2"/><circle cx="15.500" cy="10" r="2"/>' + p('M9 17q3-3 6 0')), '🥹': face(eyes + p('M8 14q4 4 8 0M7 12v2M17 12v2')),
    '😂': face(p('M7 9l3 1-3 1M17 9l-3 1 3 1M7 14h10q-1 5-5 5t-5-5z')), '👀': '<ellipse cx="7" cy="12" rx="4" ry="6"/><ellipse cx="17" cy="12" rx="4" ry="6"/>' + p('M8 13h.01M18 13h.01'),
    '🐻': animal('<circle cx="6" cy="7" r="3"/><circle cx="18" cy="7" r="3"/>'), '🐰': animal(p('M8 7C3-2 10-1 11 6M16 7c5-9-2-8-3-1')),
    '🐼': animal('<circle cx="6" cy="6" r="3" fill="currentColor"/><circle cx="18" cy="6" r="3" fill="currentColor"/>'), '🦉': p('M5 3l4 3h6l4-3v11a7 8 0 0 1-14 0zM11 14l1 2 1-2') + '<circle cx="9" cy="11" r="2"/><circle cx="15" cy="11" r="2"/>',
    '🎙': p('M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3'), '🔇': p('M3 9h4l5-5v16l-5-5H3zM16 9l5 6M21 9l-5 6'), '🔈': p('M3 9h4l5-5v16l-5-5H3zM16 9q3 3 0 6'),
    '📣': p('M3 10v4h4l11 5V5L7 10zM7 14l2 6h3l-2-5'), '🔥': p('M12 2c1 5 7 7 7 13a7 7 0 0 1-14 0c0-3 2-5 3-7 0 2 1 3 2 3 2-3 2-6 2-9z'),
    '↘': p('M6 6l12 12M8 18h10V8'), '↗': p('M6 18L18 6M8 6h10v10'), '🥇': medal(1), '🥈': medal(2), '🥉': medal(3),
    '→➤': p('M4 12h16M14 6l6 6-6 6'), '‹': p('M15 5l-7 7 7 7'), '↻': p('M19 12a7 7 0 1 1-2-5M19 3v5h-5'), '↺': p('M5 12a7 7 0 1 0 2-5M5 3v5h5'), '⤢': p('M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7'),
    '◎': face('<circle cx="12" cy="12" r="4"/>'), '◷': face(p('M12 6v6l4 2')), '♫': p('M9 18V5l11-2v13') + '<circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    '☷': p('M4 4h16v16H4zM8 12l3 3 5-6'), '▥': p('M4 20h16M6 20v-7M12 20V4M18 20v-11'), '◫': p('M4 4h16v16H4zM12 4v16M4 12h16'), '♧👥': people, '♕': p('M4 19h16M4 16L3 6l5 4 4-6 4 6 5-4-1 10z'),
    '⚙': '<circle cx="12" cy="12" r="3"/>' + p('M12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3'), '☰': p('M4 6h16M4 12h16M4 18h16'), 'ⓘ': face(p('M12 11v6M12 7h.01')), '＋': p('M12 5v14M5 12h14'),
    '🌧': p('M7 15a5 5 0 1 1 1-10 6 6 0 0 1 11 4 3 3 0 0 1-1 6zM8 18l-1 3M13 18l-1 3M18 18l-1 3'), '🌊': p('M2 8q3-4 6 0t6 0 6 0M2 14q3-4 6 0t6 0 6 0M2 20q3-4 6 0t6 0 6 0'), '🎹': p('M3 5h18v14H3zM9 5v14M15 5v14M7 5v8M13 5v8'),
    '💍': '<circle cx="12" cy="15" r="7"/>' + p('M9 4h6l2 2-5 4-5-4z'), '💌': p('M3 6h18v13H3zM3 6l9 8 9-8'), '📚': p('M3 4h5v16H3zM8 6h5v14H8zM14 7l4-1 4 13-4 1z'), '💬': p('M21 12a9 8 0 0 1-13 7l-5 2 2-5a9 8 0 1 1 16-4z'),
    '👤': '<circle cx="12" cy="8" r="4"/>' + p('M4 21c1-9 15-9 16 0'), '🏷': p('M3 3h8l10 10-8 8L3 11zM7.500 7.500h.01'), '🏞': p('M3 4h18v16H3zM3 18l6-7 5 6 3-3 4 4M16 8h.01'),
    '📞': p('M5 3h4l2 5-3 2c1 3 3 5 6 6l2-3 5 2v4l-2 2C10 21 3 14 3 5z'), '📷': p('M3 7h4l2-3h6l2 3h4v13H3z') + '<circle cx="12" cy="13" r="4"/>', '🖥🖵': p('M3 4h18v13H3zM8 21h8M12 17v4'),
    '🔒': p('M7 11h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4'), '★': `<path d="${star}" fill="currentColor"/>`, '☆': p(star), '🗑': p('M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6'),
    '☼': '<circle cx="12" cy="12" r="4"/>' + p('M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2'), '☾': p('M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11z'), '⌘': p('M9 9h6v6H9zM9 9H6a3 3 0 1 1 3-3zM15 9V6a3 3 0 1 1 3 3zM15 15h3a3 3 0 1 1-3 3zM9 15v3a3 3 0 1 1-3-3z')
  };
  Object.assign(I, {
    "\u25b6": "<path d=\"M7.600 5.600v12.800L18.400 12z\" fill=\"currentColor\" stroke=\"currentColor\" stroke-width=\"2.600\" stroke-linejoin=\"round\"/>",
    "\u275a": "<rect x=\"5.800\" y=\"4.200\" width=\"4.200\" height=\"15.600\" rx=\"1.500\" fill=\"currentColor\" stroke=\"none\"/><rect x=\"14\" y=\"4.200\" width=\"4.200\" height=\"15.600\" rx=\"1.500\" fill=\"currentColor\" stroke=\"none\"/>",
    "\u2764\ud83d\udc96\ud83d\udc97\ud83d\udc95\ud83d\udc98\ud83d\udc9d\ud83e\ude77\u2665\u2661": "<path d=\"M12 20.500C6 16.500 3 13 3 9.200A4.700 4.700 0 0 1 12 7.200a4.700 4.700 0 0 1 9 2C21 13 18 16.500 12 20.500z\"/>",
    "\u2713": "<path d=\"M4.500 12.500l5 5L19.500 7\"/>",
    "\ud83c\udf99": "<path d=\"M12 2a3.500 3.500 0 0 0-3.500 3.500v6a3.500 3.500 0 0 0 7 0v-6A3.500 3.500 0 0 0 12 2zM5 11a7 7 0 0 0 14 0M12 18v4M8.500 22h7\"/>",
    "\ud83d\udcde": "<path d=\"M22 16.900v3a2 2 0 0 1-2.200 2 19.800 19.800 0 0 1-8.600-3.100 19.500 19.500 0 0 1-6-6A19.800 19.800 0 0 1 2.100 4.200 2 2 0 0 1 4.100 2h3a2 2 0 0 1 2 1.700c.1 1 .4 1.900.7 2.800a2 2 0 0 1-.5 2.100L8.100 9.900a16 16 0 0 0 6 6l1.300-1.300a2 2 0 0 1 2.100-.4c.9.300 1.800.6 2.800.7a2 2 0 0 1 1.700 2z\"/>",
    "\ud83d\udcac": "<path d=\"M21 11.500a8.500 8.500 0 0 1-12.600 7.400L3 20.500l1.600-4.700A8.500 8.500 0 1 1 21 11.500z\"/>",
    "\ud83d\udcf7": "<path d=\"M4 7h3l1.500-2h7L17 7h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z\"/>",
    "\ud83d\udda5\ud83d\uddb5": "<path d=\"M5.5 4h13.0a2.5 2.5 0 0 1 2.5 2.5v8.0a2.5 2.5 0 0 1-2.5 2.5h-13.0a2.5 2.5 0 0 1-2.5-2.5v-8.0a2.5 2.5 0 0 1 2.5-2.5zM8 21h8M12 17v4\"/>",
    "\ud83c\udff7": "<path d=\"M12.600 2.600A2 2 0 0 0 11.200 2H4a2 2 0 0 0-2 2v7.200a2 2 0 0 0 .6 1.400l8.700 8.700a2.400 2.400 0 0 0 3.400 0l6.600-6.600a2.400 2.400 0 0 0 0-3.400zM7.500 7.500h.01\"/>",
    "\ud83c\udfde": "<path d=\"M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4h-10a4 4 0 0 1-4-4v-10a4 4 0 0 1 4-4zM3 16l5-5 4 4 3-3 6 6M15.500 8h.01\"/>",
    "\ud83d\udd12": "<path d=\"M7 11h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4\"/>",
    "\ud83d\uddd1": "<path d=\"M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M5 6l1 14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-14M10 11v6M14 11v6\"/>",
    "\u2699": "<path d=\"M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.2a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.700.7l-.2.4a2 2 0 0 0 .7 2.700l.2.1a2 2 0 0 1 1 1.700v.5a2 2 0 0 1-1 1.700l-.2.1a2 2 0 0 0-.7 2.700l.2.4a2 2 0 0 0 2.700.7l.2-.1a2 2 0 0 1 2 0l.4.2a2 2 0 0 1 1 1.700V20a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.700l.4-.2a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.700-.7l.2-.4a2 2 0 0 0-.7-2.700l-.2-.1a2 2 0 0 1-1-1.700v-.5a2 2 0 0 1 1-1.700l.2-.1a2 2 0 0 0 .7-2.700l-.2-.4a2 2 0 0 0-2.700-.7l-.2.1a2 2 0 0 1-2 0l-.4-.2a2 2 0 0 1-1-1.700V4a2 2 0 0 0-2-2z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
    "\u2637": "<path d=\"M7.5 3h9.0a4.5 4.5 0 0 1 4.5 4.5v9.0a4.5 4.5 0 0 1-4.5 4.5h-9.0a4.5 4.5 0 0 1-4.5-4.5v-9.0a4.5 4.5 0 0 1 4.5-4.5zM8 12.500l3 3 5-6\"/>",
    "\u2667\ud83d\udc65": "<path d=\"M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2.500 21v-1A5.500 5.500 0 0 1 8 14.500h2A5.500 5.500 0 0 1 15.500 20v1M16 3.200a4 4 0 0 1 0 7.600M18.500 14.700A5.500 5.500 0 0 1 21.500 20v1\"/>",
    "\u266b": "<path d=\"M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z\"/>",
    "\u2922": "<path d=\"M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3\"/>",
    "\u21bb": "<path d=\"M20 12a8 8 0 1 1-2.500-5.800M20 4v5h-5\"/>",
    "\u21ba": "<path d=\"M4 12a8 8 0 1 0 2.500-5.800M4 4v5h5\"/>",
    "\u2192\u27a4": "<path d=\"M5 12h14M13 6l6 6-6 6\"/>",
    "\ud83d\udd07": "<path d=\"M3 9.500h3.500L12 4.500v15l-5.500-5H3zM16 9.500l5 5M21 9.500l-5 5\"/>",
    "\ud83d\udd08": "<path d=\"M3 9.500h3.500L12 4.500v15l-5.500-5H3zM15.500 9a4 4 0 0 1 0 6\"/>",
    "\u25eb": "<path d=\"M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4h-10a4 4 0 0 1-4-4v-10a4 4 0 0 1 4-4zM12 3v18M3 12h18\"/>"
  });
  const map = {};
  Object.entries(I).forEach(([chars, d]) => [...chars].forEach(c => map[c] = d));
  const rx = new RegExp('(?:' + Object.keys(map).join('|') + ')\\uFE0F?', 'gu');
  const skip = 'script,style,textarea,svg,#roomChat .msg,.task-copy b,.tk-title,.tk-step span,.tk-now b,.fr-name,.rc-name,.rc p,#pfName,#pfBio,#activeRoomName';
  const svg = c => {
    const s = document.createElement('span');
    s.innerHTML = `<svg class="emo" viewBox="0 0 24 24" aria-hidden="true">${map[c]}</svg>`;
    return s.firstChild;
  };
  function swap(node) {
    const text = node.nodeValue, parent = node.parentElement;
    rx.lastIndex = 0;
    if (!parent || !rx.test(text) || parent.closest(skip)) return;
    if (parent.tagName === 'OPTION') { node.nodeValue = text.replace(rx, '').trim(); return; } // options cannot hold SVG
    const out = document.createDocumentFragment(); let last = 0;
    text.replace(rx, (m, at) => { out.append(text.slice(last, at), svg(m.replace('\uFE0F', ''))); last = at + m.length; return m; });
    out.append(text.slice(last));
    node.replaceWith(out);
  }
  function scan(root) {
    if (root.nodeType === 3) return swap(root);
    if (root.nodeType !== 1) return;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), list = [];
    while (walk.nextNode()) list.push(walk.currentNode);
    list.forEach(swap);
  }
  const style = document.createElement('style');
  style.textContent = '.emo{width:1em;height:1em;vertical-align:-.125em;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;display:inline-block;flex:none}.lq-heart .emo,.love-heart .emo,.love-text .emo,.lq-spark .emo,.cc-petal .emo{color:#ff6b9d;fill:#ff6b9d55}';
  document.head.append(style);
  scan(document.body);
  new MutationObserver(list => list.forEach(m => m.type === 'characterData' ? swap(m.target) : m.addedNodes.forEach(scan)))
    .observe(document.body, { childList: true, subtree: true, characterData: true });
})();
;

/* ===== tips.js ===== */
/* Instant label on the calendar squares: hover with a mouse, tap on a phone */
(() => {
  const tip = document.createElement('div');
  tip.className = 'nt-tip';
  const style = document.createElement('style');
  style.textContent = `
  .nt-tip{position:fixed;z-index:10000;pointer-events:none;display:none;box-sizing:border-box;padding:8px 13px;text-align:center;white-space:nowrap;color:var(--text);background:var(--panel2);border:1px solid color-mix(in srgb,var(--purple) 45%,var(--line));border-radius:11px;box-shadow:0 10px 28px #0007,0 0 18px #8f70ff33}
  .nt-tip small{display:block;margin-bottom:2px;font:500 11px var(--font);color:var(--muted)}
  .nt-tip b{font:700 15px var(--display);color:var(--purple)}`;
  document.head.append(style);
  document.body.append(tip);
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  function show(e) {
    const el = e.target.closest?.('.days i, .hours i, .fx-week i, .fx-graph i' + (e.pointerType === 'mouse' ? ', .rs-dock button' : ''));
    if (el?.title) {
      let text = el.title;
      if (el.parentElement.classList.contains('hours')) {
        const n = [...el.parentElement.children].indexOf(el), h = Math.floor(n / 8) * 3;
        text = `${DAYS[n % 8 - 1]}, ${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}: ${text}`;
      }
      el.dataset.tip = text; el.removeAttribute('title'); // stops the slow browser label showing too
    }
    if (!el?.dataset.tip) { tip.style.display = 'none'; return; }
    const cut = el.dataset.tip.lastIndexOf(': '), value = document.createElement('b');
    value.textContent = cut < 0 ? el.dataset.tip : el.dataset.tip.slice(cut + 2);
    tip.replaceChildren(value);
    if (cut >= 0) { const label = document.createElement('small'); label.textContent = el.dataset.tip.slice(0, cut); tip.prepend(label); }
    tip.style.display = 'block';
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(6, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 6)) + 'px';
    tip.style.top = (r.top - h - 8 < 6 ? r.bottom + 28 : r.top - h - 8) + 'px';
  }
  document.addEventListener('pointerover', show);
  document.addEventListener('pointerdown', show);
  addEventListener('scroll', () => { tip.style.display = 'none'; }, true);
})();
;

/* ===== frames.js ===== */
/* NightOwl: profile frames, weekly champions and the Plans page. Needs nightowl_frames_plans.sql */
(() => {
  const C = () => window.NightOwlCloud, $ = id => document.getElementById(id), say = m => window.toast?.(m);
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const c0 = C(); if (!c0) return;


  /* Every frame. "need" says who gets it; the picker groups frames by it.
     The keys must also exist in nightowl_frames_plans.sql (see README). */
  const CAT = {
    wreath:    { name: 'Moon Spirit',        need: 'Pro' },
    butterfly: { name: 'Butterfly Crescent', need: 'Pro' },
    polar:     { name: 'Polar Hood',         need: 'Pro' },
    owl:       { name: 'Night Owl',          need: 'Pro' },
    cat:       { name: 'Midnight Cat',       need: 'Pro+' },
    ghost:     { name: 'Little Ghosts',      need: 'Pro+' },
    roses:     { name: 'Thorn Roses',        need: 'Pro+' },
    fangs:     { name: 'Vampire Fangs',      need: 'Pro+' },
    bones:     { name: 'Bone Thorns',        need: 'Pro+' },
    anger:     { name: 'Rage',               need: 'Ultra' },
    akatsuki:  { name: 'Dawn Clouds',        need: 'Ultra' },
    dragon:    { name: 'Golden Dragon',      need: 'Ultra' },
    watchers:  { name: 'Void Watchers',      need: 'Ultra' },
    halo:      { name: 'Angel Halo',         need: 'Ultra' },
    wings:     { name: 'Dark Wings',         need: 'Admin only' },
    spikes:    { name: 'Spiked Eyes',        need: 'Only for you' },
    week1:     { name: 'Gold Champion',      need: 'Week’s #1' },
    week2:     { name: 'Silver Champion',    need: 'Week’s #2' },
    week3:     { name: 'Bronze Champion',    need: 'Week’s #3' }
  };
  const ORDER = Object.keys(CAT);
  const TIERS = [{ label: 'Pro', need: 'Pro' }, { label: 'Pro+', need: 'Pro+' }, { label: 'Ultra', need: 'Ultra' }];
  const inTier = need => ORDER.filter(f => CAT[f].need === need);
  const PLANS = [
    { id: 'pro', name: 'Pro', price: 59, sub: 'For students who want to stand out.', incl: '',
      list: [`${inTier('Pro').length} exclusive profile frames`, 'Pro badge on your profile', 'Max 5 rooms instead of 3'],
      frames: inTier('Pro') },
    { id: 'proplus', name: 'Pro+', price: 89, sub: 'For focused students who want more style.', incl: 'All Pro plan features, plus:',
      list: [`${inTier('Pro').length + inTier('Pro+').length} profile frames in total`, 'Pro+ badge on your profile', 'Purple name colour on your profile', 'Max 7 rooms instead of 3'],
      frames: [...inTier('Pro'), ...inTier('Pro+')] },
    { id: 'ultra', name: 'Ultra', price: 99, sub: 'For night owls who want everything.', incl: 'All Pro+ plan features, plus:', hot: true,
      list: ['All profile frames', 'Golden name on your profile', 'Ultra badge on your profile', 'Unlimited rooms'],
      frames: [...inTier('Pro'), ...inTier('Pro+'), ...inTier('Ultra')] }
  ];
  const planName = p => PLANS.find(x => x.id === p)?.name || '';
  const missing = e => e && /frames_of|plans_of|my_frames|set_frame|PGRST|42P01|42883/.test((e.code || '') + (e.message || ''));

  /* ---------- Which frame / plan does each person have ---------- */
  const fr = {}, pl = {}, queue = new Set(); let timer = 0, warned = false;
  function want(uid) { if (!(uid in fr)) { queue.add(uid); clearTimeout(timer); timer = setTimeout(flush, 40); } }
  async function flush() {
    const ids = [...queue]; queue.clear(); const cl = C()?.client; if (!ids.length || !cl) return;
    ids.forEach(i => { fr[i] = null; pl[i] = null; });
    const [a, b] = await Promise.all([
      cl.rpc('frames_of', { ids }),
      cl.rpc('plans_of', { ids })
    ]);
    if (a.error || b.error) { if (!warned && missing(a.error || b.error)) { warned = true; console.warn('Run nightowl_frames_plans.sql in Supabase to enable frames.'); } return; }
    a.data.forEach(r => { fr[r.user_id] = r.frame === 'none' ? null : r.frame; });
    b.data.forEach(r => { pl[r.user_id] = r.plan; });
    C().paintAvatars?.(); paintCard();
  }

  /* Small pictures get a tighter frame (nf-sm), the profile card a roomier one (nf-lg).
     Hidden pictures can't be measured, so they are guessed from what they are. */
  function sizeClass(el, w) {
    if (!w) return el.classList.contains('pf-av') ? 'nf-lg' : 'nf-sm';
    return w <= 48 ? 'nf-sm' : w >= 80 ? 'nf-lg' : 'nf-md';
  }
  function applyFrame(el) {
    const uid = el.dataset.uid; if (!uid) return;
    el.className = el.className.replace(/\s*\bnf-[\w-]+/g, '').replace(/\s*\bhas-frame\b/g, '');
    const f = fr[uid]; want(uid);
    if (!f || !CAT[f]) { el.style.removeProperty('--sz'); if (el.classList.contains('pf-av')) el.parentElement?.style.removeProperty('--fo'); return; }
    const w = el.offsetWidth;
    el.classList.add('has-frame', 'nf-' + f, sizeClass(el, w));
    if (w) el.style.setProperty('--sz', w + 'px');
    if (pl[uid] === 'ultra') el.classList.add('nf-glow');
    // the profile card makes room around the picture for the part of the frame that sticks out
    if (el.classList.contains('pf-av') && w) {
      const cs = getComputedStyle(el), s = parseFloat(cs.getPropertyValue('--s')) || 1.5, k = parseFloat(cs.getPropertyValue('--k')) || .82;
      el.parentElement?.style.setProperty('--fo', Math.max(0, s - 1) * k / 2 * w + 'px');
    }
  }
  const c = C(), paintAv0 = c.paintAv;
  c.paintAv = function (el) { paintAv0.call(this, el); if (el) applyFrame(el); };
  const fetch0 = c.fetchProfiles;
  c.fetchProfiles = async function (ids, force) { (ids || []).forEach(i => i && want(i)); return fetch0.call(this, ids, force); };

  /* ---------- Profile card: plan chip and name colour ---------- */
  let shownUid = null;
  function paintCard() {
    const uid = shownUid, card = $('pfOverlay'); if (!uid || !card || card.hidden) return;
    const name = $('pfName'), plan = pl[uid], line = name.parentElement;
    name.classList.remove('nf-name-ultra', 'nf-name-proplus');
    if (plan === 'ultra') name.classList.add('nf-name-ultra'); else if (plan === 'proplus') name.classList.add('nf-name-proplus');
    let chip = $('pfPlan'); if (!chip) { chip = make('span', 'pf-plan'); chip.id = 'pfPlan'; line.append(chip); }
    chip.hidden = !plan; chip.className = 'pf-plan ' + (plan || ''); chip.textContent = plan ? planName(plan) : '';
  }
  document.addEventListener('nightowl:profile', e => { shownUid = e.detail; want(shownUid); if (shownUid in fr) paintCard(); });
  document.addEventListener('nightowl:auth', () => { for (const k in fr) delete fr[k]; for (const k in pl) delete pl[k]; });

  /* ---------- Settings > Profile > Profile frame ---------- */
  const SPECIAL = ['wings', 'spikes'];   // only shown to the people who can use them
  let owned = [], loaded = false;
  document.body.insertAdjacentHTML('beforeend', '<div class="st-overlay nf-modal" id="nfModal" hidden><div class="st-box nf-box" role="dialog" aria-modal="true" aria-label="Profile frames"><h2>Profile frames</h2><p class="nf-sub" id="nfSub"></p><button type="button" class="st-x" id="nfClose" aria-label="Close">✕</button><div id="nfBody"></div></div></div>');
  const closeModal = () => { $('nfModal').hidden = true; };
  $('nfClose').addEventListener('click', closeModal);
  $('nfModal').addEventListener('click', e => { if (e.target.id === 'nfModal') closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('nfModal').hidden) closeModal(); });

  function option(f, has) {
    const me = C().user?.id, on = f ? fr[me] === f : !fr[me], src = $('topAvatar');
    const b = make('button', 'nf-opt' + (f ? '' : ' nf-none') + (on ? ' on' : '') + (has ? '' : ' locked')); b.type = 'button'; b.dataset.f = f;
    b.setAttribute('aria-pressed', String(on));
    const stage = make('span', 'nf-stage'), p = make('span', 'nf-prev nf-md' + (f ? ' has-frame nf-' + f : '')), pic = make('span', 'nf-pic');
    p.style.setProperty('--sz', f ? '58px' : '42px');
    if (src) { pic.style.backgroundImage = src.style.backgroundImage; pic.style.backgroundColor = getComputedStyle(src).backgroundColor; pic.textContent = src.classList.contains('has-img') ? '' : src.textContent; }
    p.append(pic); stage.append(p);
    const state = f ? (has ? (on ? 'Equipped' : 'Unlocked') : '🔒 ' + CAT[f].need) : (on ? 'Equipped' : 'Default');
    b.append(stage, make('span', 'nf-name', f ? CAT[f].name : 'No frame'), make('small', '', state));
    if (on) b.append(make('i', 'nf-check', '✓'));
    return b;
  }
  function group(title, state, cards, tier) {
    const g = make('section', 'nf-group'), head = make('div', 'nf-ghead'), grid = make('div', 'nf-grid');
    head.append(make('h3', '', title));
    if (tier && !tier.open) { const up = make('button', 'nf-up', 'Get ' + tier.label + ' →'); up.type = 'button'; up.dataset.go = 'plans'; head.append(up); }
    else if (state) head.append(make('span', 'nf-state' + (state === 'Unlocked' ? ' ok' : ''), state));
    grid.append(...cards); g.append(head, grid); return g;
  }
  /* Order: no frame, your exclusive frames, then plan frames (the plans you have first, then the cheapest), weekly champion frames last */
  function render() {
    const has = f => owned.includes(f), kids = [option('', true)];
    const exclusive = ORDER.filter(f => (SPECIAL.includes(f) || CAT[f].need.startsWith('Week')) && has(f));
    if (exclusive.length) kids.push(group('Exclusive', 'Yours', exclusive.map(f => option(f, true))));
    const tiers = TIERS.map(t => { const list = inTier(t.need); return { ...t, list, open: list.every(has) }; }).sort((a, b) => b.open - a.open);
    tiers.forEach(t => kids.push(group(t.label, t.open ? 'Unlocked' : '', t.list.map(f => option(f, has(f))), t)));
    const weekly = ORDER.filter(f => CAT[f].need.startsWith('Week') && !has(f));
    if (weekly.length) kids.push(group('Weekly champions', 'Top 3 focusers each week', weekly.map(f => option(f, false))));
    $('nfSub').textContent = loaded ? `${owned.length} unlocked · the frame you pick shows on every picture of you` : 'Loading your frames…';
    $('nfBody').replaceChildren(...kids);
  }
  $('nfBody').addEventListener('click', async e => {
    if (e.target.closest('.nf-up')) { closeModal(); $('stClose')?.click(); window.navigate?.('plans'); return; }
    const b = e.target.closest('.nf-opt'); if (!b) return;
    const f = b.dataset.f, me = C().user?.id; if (!me) return;
    if (b.classList.contains('locked')) {
      say(`${CAT[f].name} needs ${CAT[f].need}.`);
      if (/^(Pro|Pro\+|Ultra)$/.test(CAT[f].need)) { closeModal(); $('stClose')?.click(); window.navigate?.('plans'); }
      return;
    }
    const { error } = await C().client.rpc('set_frame', { f: f || 'none' });
    if (error) return say(missing(error) ? 'Run nightowl_frames_plans.sql in Supabase first.' : error.message);
    fr[me] = f || null; C().paintAvatars(); render(); say(f ? 'Frame equipped ✦' : 'Frame removed');
  });
  const photoRow = $('stEdit')?.closest('.st-row');
  if (photoRow) {
    const r = make('div', 'st-row'), btn = make('button', 'st-pill', 'Choose'); btn.type = 'button'; btn.id = 'stFrame';
    r.append(make('span', '', 'Profile frame'), btn); photoRow.after(r);
    const pr = make('div', 'st-row'), num = make('input', 'auth-input'), save = make('button', 'st-pill', 'Save'); save.type = 'button';
    num.type = 'tel'; num.maxLength = 20; num.placeholder = 'Phone number'; num.setAttribute('aria-label', 'Phone number'); num.style.cssText = 'flex:1;min-width:0;margin:0 10px';
    pr.append(make('span', '', 'Phone number'), num, save); r.after(pr);
    let typed = false;
    const fill = () => { if (!typed) num.value = C().user?.user_metadata?.phone || ''; };
    num.addEventListener('input', () => { typed = true; });
    document.addEventListener('click', () => setTimeout(fill, 0));
    document.addEventListener('nightowl:auth', () => { typed = false; setTimeout(fill, 0); });
    save.addEventListener('click', async () => {
      const phone = num.value.trim();
      if (!C().user) return say('Sign in first.');
      if (!/^\+?[0-9 -]{8,20}$/.test(phone)) return say('Enter a valid phone number.');
      const { error } = await C().client.auth.updateUser({ data: { phone } });
      say(error ? error.message : 'Phone number saved');
    });
    btn.addEventListener('click', async () => {
      if (!C().user) return say('Sign in first.');
      owned = []; loaded = false; render(); $('nfModal').hidden = false;
      const [fm, rl] = await Promise.all([C().client.rpc('my_frames'), C().client.rpc('my_role')]);
      if (fm.error) return say(missing(fm.error) ? 'Run nightowl_frames_plans.sql in Supabase first.' : fm.error.message);
      // admins and co-admins have every frame open: plan, champion and special ones
      owned = rl.data ? [...ORDER] : (fm.data || []); loaded = true; render();
    });
  }

  /* ---------- Last week's champions, on the leaderboard ---------- */
  const hm = m => m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
  async function champs() {
    const lb = $('leaderboard'); if (!lb || !C().user) return;
    let box = $('nfChamps');
    if (!box) { box = make('article', 'panel nf-champs'); box.id = 'nfChamps'; lb.querySelector('.section-heading').after(box); }
    const { data, error } = await C().client.rpc('weekly_winners');
    if (error || !data?.length) { box.hidden = true; return; }
    box.hidden = false;
    const ends = new Date(data[0].frame_ends), row = make('div', 'row');
    data.forEach(w => {
      const a = make('span', 'avatar', (w.name || 'S')[0].toUpperCase()); a.dataset.uid = w.user_id;
      const t = make('div'); t.append(make('b', '', w.name), make('small', '', `${['🥇', '🥈', '🥉'][w.rank - 1]} ${hm(w.minutes)} last week`));
      const d = make('div', 'nf-champ'); d.append(a, t); row.append(d);
    });
    box.replaceChildren(make('p', 'eyebrow', 'LAST WEEK’S CHAMPIONS'), make('h2', '', 'Top 3 wear a champion frame this week'),
      make('p', 'muted', `Gold, silver and bronze frames stay until ${ends.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}.`), row);
    C().fetchProfiles?.(data.map(w => w.user_id)); C().paintAvatars();
  }
  document.querySelector('.nav-item[data-view="leaderboard"]')?.addEventListener('click', champs);

  /* ---------- Plans page ---------- */
  const side = document.querySelector('.nav-item[data-view="cards"]') || document.querySelector('.nav-item[data-view="leaderboard"]');
  const nav = make('button', 'nav-item'); nav.type = 'button'; nav.dataset.view = 'plans';
  nav.innerHTML = '<span>✦</span> Plans';
  const cat = make('div', 'workspace-label nav-cat', 'BILLING'); side?.after(cat); cat.after(nav);
  nav.addEventListener('click', () => window.navigate?.('plans'));

  const sec = make('section', 'view'); sec.id = 'plans';
  const grid = make('div', 'pl-grid');
  PLANS.forEach(p => {
    const card = make('article', 'pl-card' + (p.hot ? ' hot' : '')); card.dataset.plan = p.id;
    if (p.hot) { const t = make('span', 'pl-tag'); t.innerHTML = '👑 Most Popular'; card.append(t); }
    const price = make('div', 'pl-price'); price.append(make('em', '', 'EGP'), document.createTextNode(p.price), make('small', '', '/ month'));
    const btn = make('button', 'pl-btn', 'Get ' + p.name); btn.type = 'button';
    btn.addEventListener('click', async () => {
      if (!C().user) return say('Sign in first, then choose a plan.');
      const label = btn.textContent; btn.disabled = true; btn.textContent = 'Opening checkout…';
      try {
        const { data, error } = await C().client.functions.invoke('create-checkout', { body: { plan: p.id } });
        let msg = data?.error;
        if (error && !msg) { try { msg = (await error.context.json()).error; } catch { msg = error.message; } }
        if (!data?.url) throw new Error(msg || 'Could not start the payment.');
        location.href = data.url;                       // Fawaterak checkout: card (Visa / Meeza) or mobile wallet
      } catch (e) { say(e.message || 'Could not start the payment.'); btn.disabled = false; btn.textContent = label; }
    });
    const ul = make('ul'); p.list.forEach(t => ul.append(make('li', '', t)));
    card.append(make('h3', '', p.name), price, make('p', 'pl-sub', p.sub), btn, make('p', 'pl-bill', '30 days per payment'));
    if (p.incl) card.append(make('p', 'pl-incl', p.incl)); else card.append(make('p', 'pl-incl', 'Includes:'));
    card.append(ul); grid.append(card);
  });
  const manual = make('section', 'pl-manual');
  const pmAdmin = make('div', 'pm-admin'); pmAdmin.hidden = true;   // old transfer requests still waiting
  manual.append(pmAdmin);
  /* ---------- Plan codes, and admin gives plans ---------- */
  document.head.append(make('style', '', `
.cd-card{margin-top:22px;padding:22px;border-radius:18px;background:linear-gradient(160deg,#211845,#141522 60%);border:1px solid #4b3a86;display:grid;gap:12px;text-align:left}
.adm-tab[hidden]{display:none}.cd-card h3{margin:0;font:700 20px var(--display);color:#fff}.cd-card p{margin:0;color:#a7a3bd;font-size:14px}
.cd-line{display:flex;gap:10px;flex-wrap:wrap}.cd-line>input{flex:1;min-width:0}
.cd-in{width:100%;box-sizing:border-box;padding:13px 15px;border-radius:12px;border:1px solid #38325a;background:#0c0d16;color:#fff;font:inherit}
.cd-in:focus-visible{outline:2px solid #a58bff;outline-offset:1px}
.cd-btn{padding:13px 20px;border:0;border-radius:12px;background:#8b74f0;color:#fff;font-weight:700;cursor:pointer}.cd-btn:disabled{opacity:.5}
.cd-pick{display:grid;grid-template-columns:repeat(auto-fit,minmax(70px,1fr));gap:8px}
.cd-pick button{padding:11px;border-radius:12px;border:1px solid #38325a;background:#0c0d16;color:#c9c5dd;font-weight:700;cursor:pointer}
.cd-pick button[aria-pressed=true]{background:#3a2a78;border-color:#a58bff;color:#fff}
.cd-code{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:16px;border:2px dashed #a58bff;border-radius:14px}
.cd-code[hidden]{display:none}.cd-code strong{font:700 22px monospace;color:#fff;letter-spacing:1px;user-select:all}
.cd-person{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:12px;background:#0c0d16;color:#e6e3f5;overflow-wrap:anywhere}`));
  const field = hint => { const i = make('input', 'cd-in'); i.placeholder = hint; i.setAttribute('aria-label', hint); return i; };
  const button = (text, fn) => { const b = make('button', 'cd-btn', text); b.type = 'button'; b.addEventListener('click', async () => { b.disabled = true; await fn(); b.disabled = false; }); return b; };
  const line = (...kids) => { const d = make('div', 'cd-line'); d.append(...kids); return d; };
  const picker = (items, start) => {
    const el = make('div', 'cd-pick'); el.value = start;
    const paint = () => [...el.children].forEach((b, i) => b.setAttribute('aria-pressed', String(items[i][0] === el.value)));
    items.forEach(([v, label]) => { const b = make('button', '', label); b.type = 'button'; b.addEventListener('click', () => { el.value = v; paint(); }); el.append(b); });
    paint(); return el;
  };
  const codeIn = field('OWL-XXXXXXXXXXXX');
  const redeem = make('div', 'cd-card');
  redeem.append(make('h3', '', '🎁 Have a code?'), make('p', '', 'Enter it here and your plan switches on right away.'), line(codeIn, button('Use code', async () => {
    if (!C().user) return say('Sign in first.');
    if (!codeIn.value.trim()) return say('Enter a code.');
    const { data, error } = await C().client.rpc('redeem_code', { p_code: codeIn.value });
    if (error) return say(error.message);
    say(`${planName(data)} is now on`); setTimeout(() => location.reload(), 1200);
  })));
  const give = make('div', 'cd-card'); window.nightGive = give;
  const planSel = picker(PLANS.map(p => [p.id, p.name]), 'pro');
  const days = picker([[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year']], 30);
  const shown = make('strong'), codeBox = make('div', 'cd-code'); codeBox.hidden = true;
  const copy = () => navigator.clipboard?.writeText(shown.textContent).then(() => say('Code copied'), () => {});
  codeBox.append(shown, button('Copy', copy));
  const create = button('✨ Create code', async () => {
    const { data, error } = await C().client.rpc('admin_create_code', { p_plan: planSel.value, p_days: days.value });
    if (error) return say(error.message);
    shown.textContent = data; codeBox.hidden = false;
  });
  const who = field('Name or email'), found = make('div', 'cd-pick'); found.style.gridTemplateColumns = '1fr';
  const search = button('Search', async () => {
    const { data, error } = await C().client.rpc('staff_users', { q: who.value.trim() });
    if (error) return say(error.message);
    found.replaceChildren(...(data.length ? data.slice(0, 8).map(u => {
      const row = make('div', 'cd-person');
      row.append(make('span', '', `${u.name} · ${u.email || ''}`), button('Give plan', async () => {
        const res = await C().client.rpc('admin_set_plan', { target: u.id, p: planSel.value, days: days.value });
        say(res.error ? res.error.message : `${u.name} now has ${planName(planSel.value)}`);
      }));
      return row;
    }) : [make('p', '', 'Nobody found. Try another name.')]));
  });
  give.append(make('h3', '', '👑 Admin: codes and gifts'), make('p', '', '1. Choose the plan and how long it lasts.'), planSel, days,
    make('p', '', '2. Create a code to send to someone…'), create, codeBox,
    make('p', '', '…or give the plan straight to a person.'), line(who, search), found);
  manual.append(redeem);
  const WHEN = d => new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const STATE = { pending: 'Waiting for approval', approved: 'Approved', rejected: 'Rejected' };
  async function loadManual() {
    if (manual.hidden || !C().user) return;
    const rl = await C().client.rpc('my_role');
    pmAdmin.textContent = ''; pmAdmin.hidden = rl.data !== 'admin';
    if (rl.data !== 'admin') return;
    const { data } = await C().client.rpc('admin_manual_payments');
    const pending = (data || []).filter(r => r.status === 'pending');
    pmAdmin.hidden = !pending.length;
    if (pending.length) pmAdmin.append(make('h3', '', 'Wallet payments to check'));
    pending.forEach(r => {
      const row = make('div', 'pm-req'), ok = make('button', 'pm-ok', 'Approve'), no = make('button', 'pm-no', 'Reject');
      ok.type = no.type = 'button';
      const act = async yes => {
        ok.disabled = no.disabled = true;
        const res = await C().client.rpc('admin_review_payment', { p_id: r.id, p_approve: yes });
        if (res.error) { say(res.error.message); ok.disabled = no.disabled = false; return; }
        say(yes ? 'Plan switched on' : 'Request rejected'); loadManual();
      };
      ok.addEventListener('click', () => act(true)); no.addEventListener('click', () => act(false));
      row.append(make('span', '', `${r.name} · ${planName(r.plan)} · ${r.amount_egp} EGP · from ${r.sender}${r.txn_ref ? ' · ref ' + r.txn_ref : ''} · ${WHEN(r.created_at)}`), ok, no);
      pmAdmin.append(row);
    });
  }

  const head = make('div', 'pl-head');
  head.innerHTML = '<h1>Plans made for every <span>night owl</span></h1><p>Pick a plan, unlock profile frames and badges, and show them off in every room.</p>';
  const wrap = make('div', 'pl-wrap'); wrap.append(head, grid, manual, make('p', 'pl-note')); wrap.lastChild.id = 'plMine'; sec.append(wrap);
  document.getElementById('leaderboard')?.after(sec);

  async function mine() {
    const out = $('plMine'), me = C().user?.id; if (!out) return;
    grid.querySelectorAll('.pl-btn').forEach(b => { b.disabled = false; b.textContent = 'Get ' + b.closest('.pl-card').querySelector('h3').textContent; });
    out.textContent = ''; if (!me) return;
    loadManual();
    const rl = await C().client.rpc('my_role');
    if (rl.data) {
      grid.querySelectorAll('.pl-btn').forEach(b => { b.disabled = true; b.textContent = 'Included'; });
      return;
    }
    const { data, error } = await C().client.rpc('my_plan'); if (error || !data) return;
    const card = grid.querySelector(`[data-plan="${data.plan}"]`), b = card?.querySelector('.pl-btn');
    if (b) { b.disabled = true; b.textContent = 'Your plan'; }
    out.textContent = `You have ${planName(data.plan)} until ${new Date(data.expires_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}.`;
  }
  nav.addEventListener('click', mine);

  /* Sidebar "Upgrade to unlock more" card: hidden only for people who already have a plan */
  const upCard = $('upgradeCard');
  async function syncUpgrade() {
    if (!upCard) return;
    if (!C().user) { upCard.hidden = false; return; }
    try {
      const { data } = await C().client.rpc('my_plan');
      upCard.hidden = !!(data && data.plan && data.plan !== 'none');
    } catch { upCard.hidden = false; }
  }
  document.addEventListener('nightowl:auth', syncUpgrade);
  syncUpgrade();

  /* Back from checkout: Fawaterak redirects to ?checkout=success|pending|fail.
     The page never switches a plan on by itself; it only waits for the verified webhook to do it, then shows the result. */
  (async function backFromCheckout() {
    const q = new URLSearchParams(location.search);
    const state = q.get('checkout');
    if (!state) return;
    const done = state === 'success', pending = state === 'pending';
    history.replaceState(null, '', location.pathname + location.hash);
    for (let i = 0; i < 30 && !C().user; i++) await new Promise(r => setTimeout(r, 500));
    if (!C().user) return;
    window.navigate?.('plans');
    if (pending) return say('Your payment is pending. Your plan switches on as soon as it is confirmed.');
    if (!done) return say('The payment was not completed.');
    say('Payment received. Activating your plan…');
    for (let i = 0; i < 15; i++) {
      const { data } = await C().client.rpc('my_plan');
      if (data && data.plan) {
        for (const k in fr) delete fr[k]; for (const k in pl) delete pl[k];
        C().paintAvatars?.(); mine(); syncUpgrade();
        return say(`Your ${planName(data.plan)} plan is active ✦`);
      }
      await new Promise(r => setTimeout(r, 2000));
    }
    say('Payment confirmed. Your plan will show up in a minute; refresh if it does not.');
  })();
})();

/* ===== frames-code.js: frames drawn in code (SVG), no picture files ===== */
(() => {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rep = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
  const anim = (type, values, dur, begin = 0) => still ? '' :
    `<animateTransform attributeName="transform" type="${type}" values="${values}" dur="${dur}s" begin="-${begin}s" repeatCount="indefinite" additive="sum"/>`;
  const fade = (dur, begin) => still ? '' :
    `<animate attributeName="opacity" values="1;.2;1" dur="${dur}s" begin="-${begin}s" repeatCount="indefinite"/>`;
  const at = (deg, r, inner) => `<g transform="rotate(${deg} 100 100) translate(100 ${100 - r})">${inner}</g>`;
  const ring = (c, w, r = 77, extra = '') => `<circle cx="100" cy="100" r="${r}" fill="none" stroke="${c}" stroke-width="${w}" ${extra}/>`;
  const spin = (inner, dur, back) => `<g>${anim('rotate', back ? '360 100 100;0 100 100' : '0 100 100;360 100 100', dur)}${inner}</g>`;
  const star = (c, s) => `<path d="M0 -${s}Q0 0 ${s} 0Q0 0 0 ${s}Q0 0 -${s} 0Q0 0 0 -${s}Z" fill="${c}"/>`;
  const fly = (c, i) => `<g>${anim('scale', '1 1;.35 1;1 1', 1.1, i * .3)}<path d="M0 0C-4-12-18-11-13-1C-17 8-5 10 0 2C5 10 17 8 13-1C18-11 4-12 0 0Z" fill="${c}"/></g><path d="M0-4V7" stroke="#fff" stroke-width="1.5"/>`;
  const rose = () => `<circle r="10" fill="#8e1230"/><path d="M-6-2Q0-10 6-2Q6 6-1 6Q-6 3-3-2Q1-5 3 0Q1 3-1 1" fill="none" stroke="#ff6b86" stroke-width="1.6"/>`;
  const leaf = c => `<path d="M0 0Q8-9 18 0Q8 8 0 0Z" fill="${c}"/>`;

  const feather = (x, y, tx, ty, w, fill) => {
    const dx = tx - x, dy = ty - y, l = Math.hypot(dx, dy), nx = -dy / l * w, ny = dx / l * w, mx = x + dx * .5, my = y + dy * .5;
    return `<path d="M${x} ${y}Q${mx + nx} ${my + ny} ${tx} ${ty}Q${mx - nx} ${my - ny} ${x} ${y}Z" fill="${fill}" stroke="#c9b6d6" stroke-width=".7"/><path d="M${x} ${y}L${x + dx * .8} ${y + dy * .8}" stroke="#8c7596" stroke-width=".6"/>`;
  };
  const row = (list, w, fill) => list.map(f => feather(...f, w, fill)).join('');
  const lerp = (a, b, t) => a + (b - a) * t;
  const layer = (n, reach, w, fill, edge, lift, begin) => `<g>${anim('rotate', `0 62 92;${lift} 62 92;0 62 92`, 2.6, begin)}` + rep(n, i => {
    const t = i / (n - 1), u = 1 - t, x = lerp(42, 58, t), y = lerp(24, 108, t);
    const tx = lerp(x, u * u * 3 - 2 * u * t * 8 + t * t * 58, reach), ty = lerp(y, u * u * 34 + 2 * u * t * 165 + t * t * 188, reach);
    const mx = (x + tx) / 2, my = (y + ty) / 2, l = Math.hypot(tx - x, ty - y), nx = -(ty - y) / l * w, ny = (tx - x) / l * w;
    return `<path d="M${x} ${y}Q${mx + nx} ${my + ny} ${tx} ${ty}Q${mx - nx * .5} ${my - ny * .5} ${x} ${y}Z" fill="${fill}" stroke="${edge}" stroke-width=".8"/>`;
  }) + '</g>';
  const wing = () => `<defs><radialGradient id="wg" gradientUnits="userSpaceOnUse" cx="62" cy="90" r="115"><stop offset=".2" stop-color="#07040c"/><stop offset=".7" stop-color="#28123f"/><stop offset="1" stop-color="#7d3cc4"/></radialGradient></defs>` +
    `<g>${anim('rotate', '0 66 96;11 66 96;0 66 96', 2.6)}` + layer(11, 1, 10, 'url(#wg)', '#b98cff', 3, 2.3) + layer(10, .68, 9, '#1c0e2c', '#8a5cc8', 2, 2.45) + layer(9, .4, 8, '#2e1847', '#a879e0', 1, 0) +
    `<path d="M66 90C62 58 52 30 38 8C35 20 28 27 18 34C30 32 37 36 42 45C52 62 57 77 66 90Z" fill="#12081e" stroke="#e3ccff" stroke-width="1.5"/></g>`;
  // an eye that closes and opens
  const eye = (x, y, r, iris, begin = 0) => `<g transform="translate(${x} ${y})"><g>${still ? '' : `<animateTransform attributeName="transform" type="scale" values="1 1;1 1;1 .08;1 1;1 1" keyTimes="0;.88;.92;.96;1" dur="4s" begin="-${begin}s" repeatCount="indefinite"/>`}` +
    `<circle r="${r}" fill="${iris}"/><ellipse rx="${r * .28}" ry="${r * .75}" fill="#0b0714"/><circle cx="${r * .35}" cy="${-r * .35}" r="${r * .2}" fill="#fff"/></g></g>`;
  // an eyelid that drops over an eye in a picture frame
  const lid = (x, y, rx, ry, fill, begin = 0) => still ? '' : `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="0" fill="${fill}"><animate attributeName="ry" values="0;0;${ry};0;0" keyTimes="0;.88;.92;.96;1" dur="4s" begin="-${begin}s" repeatCount="indefinite"/></ellipse>`;
  const twinkle = (pts, c) => pts.map(([x, y], i) => `<g transform="translate(${x} ${y})"><g>${fade(1.8, i * .4)}${star(c, 5)}</g></g>`).join('');
  const ghost = (deg, i) => at(deg, 82, `<g>${anim('translate', '0 0;0 -5;0 0', 2.6, i)}<path d="M-12 12V-2A12 12 0 0 1 12-2V12L6 8L0 13L-6 8Z" fill="#eef0ff"/>${eye(-4, -2, 2.8, '#3b2a70', i)}${eye(4, -2, 2.8, '#3b2a70', i)}</g>`);

  const art = {
    owl: ring('#7c5cff', 5) + ring('#8fe3ff', 1.5, 84) +
      `<path d="M58 44L52 6L82 24Q100 16 118 24L148 6L142 44Q100 30 58 44Z" fill="#2a1a5e" stroke="#b9a4ff" stroke-width="2"/>` +
      eye(84, 30, 9, '#c9a6ff') + eye(116, 30, 9, '#c9a6ff') + `<path d="M95 38H105L100 49Z" fill="#8fe3ff"/>` +
      twinkle([[22, 62], [180, 80], [150, 178], [40, 165]], '#d9ccff'),

    cat: ring('#15101f', 8, 80) + ring('#ff9ad5', 1.5, 86) +
      `<path d="M46 50L42 6L82 28Q100 22 118 28L158 6L154 50Q100 24 46 50Z" fill="#15101f" stroke="#ff9ad5" stroke-width="1.5"/>` +
      eye(82, 33, 7, '#ffd84a') + eye(118, 33, 7, '#ffd84a') +
      `<g>${anim('rotate', '-7 150 165;9 150 165;-7 150 165', 2.4)}<path d="M145 165Q200 170 182 112" fill="none" stroke="#15101f" stroke-width="10" stroke-linecap="round"/></g>`,

    ghost: spin(ring('#8f86ff', 2, 80, 'stroke-dasharray="18 14"'), 20) + [40, 140, 230, 320].map(ghost).join(''),

    watchers: ring('#1b1030', 9, 80) + spin(ring('#8b5cf6', 2, 86, 'stroke-dasharray="60 30"'), 9) +
      [0, 52, 104, 156, 208, 260, 312].map((d, i) => at(d, 81, `<ellipse rx="14" ry="10" fill="#120a22" stroke="#8b5cf6"/>${eye(0, 0, 7, ['#ff4d6d', '#c9a6ff', '#5ee7ff'][i % 3], i * .7)}`)).join(''),

    wings: wing() + `<g transform="translate(200 0) scale(-1 1)">${wing()}</g>` + twinkle([[20, 20], [180, 26], [12, 150], [188, 140]], '#d9b8ff'),

    butterfly: `<path d="M62 30C8 62 12 162 92 180C130 189 165 172 178 142C150 168 104 176 70 158C24 132 24 66 62 30Z" fill="#6b3fd4" opacity=".85"/>` +
      spin(rep(14, i => at(i * 26, 80 + (i % 3) * 5, `<g>${fade(1.6 + i % 4 * .4, i * .3)}${star('#e6d5ff', 3 + i % 3)}</g>`)), 40) +
      [205, 250, 300, 125, 20].map((d, i) => at(d, 77, `<g>${anim('translate', '0 0;0 -5;0 0', 2.4, i)}${fly(i % 2 ? '#8f7bff' : '#d9a6ff', i)}</g>`)).join(''),

    wreath: ring('#a86be0', 4) + ring('#f1c6ff', 1.5, 83) +
      `<g transform="translate(47 45) rotate(-30)"><path d="M6-17A18 18 0 1 0 17 8A14 14 0 0 1 6-17Z" fill="#ffeefe"/></g>` +
      spin(rep(12, i => at(i * 30, 82, `<g>${fade(2, i * .35)}${star('#fff', 4)}</g>`)), 30) +
      [55, 100, 205, 250].map((d, i) => at(d, 79, fly(i % 2 ? '#8fb4ff' : '#eaa8ff', i))).join('') +
      `<g transform="translate(146 160)">${anim('translate', '0 0;0 -4;0 0', 3)}<path d="M-15-6L-13-25L-3-15H5L14-25L16-6Q18 13 0 14Q-18 13-15-6Z" fill="#fff" stroke="#c99be8"/>${eye(-6, -3, 3, '#7a4fd0')}${eye(7, -3, 3, '#7a4fd0')}<path d="M-2 4Q0 6 2 4" stroke="#8a4a78" fill="none"/></g>`,

    roses: ring('#6d1b2c', 2.5) + spin(ring('#9b8a90', 1.5, 83, 'stroke-dasharray="40 8"') + rep(20, i => at(i * 18, 83, '<path d="M-3 0L0-7L3 0Z" fill="#b9a7ad"/>')), 45) +
      [45, 118, 135, 300].map((d, i) => at(d, 78, `<g transform="rotate(${-d})">${leaf('#a9b3ad')}<g transform="rotate(180)">${leaf('#8d9a94')}</g><g>${anim('scale', '1;1.12;1', 3, i)}${rose()}</g></g>`)).join('') +
      rep(9, i => at(i * 40 + 10, 86, `<circle r="2.6" fill="#c92445">${fade(2.2, i * .5)}</circle>`)),

    fangs: (() => {
      const move = (d, inner) => `<g transform="translate(0 ${d > 0 ? 0 : 200}) scale(1 ${d})"><g transform="translate(0 ${still ? -78 : 0})">` +
        (still ? '' : `<animateTransform attributeName="transform" type="translate" values="0 -78;0 -78;0 0;0 0;0 -78" keyTimes="0;.55;.66;.8;1" dur="4.5s" repeatCount="indefinite"/>`) + inner + '</g></g>';
      const mouth = `<path d="M0 -20H200V101H0Z" fill="#2b0510"/>`;
      const teeth = `<path d="M0 -20H200V66Q100 84 0 66Z" fill="#5c0d1f"/><path d="M14 66L34 74L46 128L60 77L74 80L84 100L94 82L106 82L116 100L126 80L140 77L154 128L166 74L186 66Q100 90 14 66Z" fill="#fff" stroke="#2a2030" stroke-width="1.5"/>`;
      return `<defs><clipPath id="mouth"><circle cx="100" cy="100" r="88"/></clipPath></defs><g clip-path="url(#mouth)">` +
        move(1, mouth) + move(-1, mouth) + move(1, teeth) + move(-1, teeth) + '</g>' + ring('#0c0a10', 8, 90) + ring('#c9304a', 2, 95);
    })(),

    anger: spin(ring('#e3172b', 4, 77, 'stroke-linecap="round" stroke-dasharray="90 26 40 30"'), 7) + spin(ring('#ff6673', 2, 84, 'stroke-dasharray="22 60"'), 5, true) +
      `<g transform="translate(155 45)"><g>${anim('scale', '1;1.3;.95;1.2;1', .9)}<path d="M-20-6Q-6-6-6-20M6-20Q6-6 20-6M20 6Q6 6 6 20M-6 20Q-6 6-20 6" fill="none" stroke="#e3172b" stroke-width="6" stroke-linecap="round"/></g></g>` +
      `<g transform="translate(40 158)"><g>${anim('rotate', '-10;10;-10', .5)}<circle r="19" fill="#fff" stroke="#999"/><path d="M0-11V3M0 10v1" stroke="#c0182b" stroke-width="5" stroke-linecap="round"/></g></g>`,

    akatsuki: `<circle cx="100" cy="178" r="17" fill="#e2502f">${fade(4, 0)}</circle><path d="M62 180H138M74 188H126" stroke="#ffd9a0" stroke-width="3" stroke-linecap="round"/>` +
      spin(ring('#8f1626', 6, 77, 'stroke-linecap="round" stroke-dasharray="130 18 70 24"') + ring('#e8d8cf', 2, 83, 'stroke-dasharray="50 45"'), 18) +
      spin(rep(9, i => at(i * 40, 84 + i % 2 * 6, `<g>${anim('rotate', '0;360', 3 + i % 3)}<path d="M0-6Q7-2 0 7Q-5 0 0-6Z" fill="#ff8a7a"/></g>`)), 14, true)
  };

  const css = Object.entries(art).map(([k, body]) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="400" height="400">${body}</svg>`;
    return `.has-frame.nf-${k}{${k === 'wings' ? '' : '--s:1.5;'}--img:url("data:image/svg+xml,${encodeURIComponent(svg)}")}`;
  }).join('\n');
  const glow = (x, y, i) => `<circle cx="${x}" cy="${y}" r="4" fill="#ff2945">${still ? '' : `<animate attributeName="r" values="4;4;0;4;4" keyTimes="0;.88;.92;.96;1" dur="4s" begin="-${i * .2}s" repeatCount="indefinite"/>`}</circle>`;
  const extra = {
    polar: [2.1, lid(73.2, 23.6, 6.8, 7, '#e9e7e8') + lid(127, 23.6, 6.8, 7, '#e9e7e8')],
    bones: [1.51, [[47, 36], [146, 28], [83, 13], [98, 15]].map(([x, y], i) => glow(x, y, i)).join('')],
    dragon: [1.9, lid(150, 40, 6, 4, '#c97a00') + twinkle([[50, 30], [170, 120], [40, 150], [120, 175]], '#ffe58a')],
    halo: [1.87, twinkle([[100, 6], [20, 80], [182, 90], [55, 160], [150, 160]], '#fff')],
    spikes: [1.65, [[41, 54, 17, 12], [146, 54, 17, 17], [53, 155, 18, 18], [145, 152, 18, 19], [125, 18, 11, 7], [33, 82, 7, 7]].map(([x, y, a, b], i) => lid(x, y, a, b, '#16121c', i * .12)).join('')]
  };
  const probe = document.body.appendChild(document.createElement('i'));
  const pictures = Object.entries(extra).map(([k, [size, over]]) => {
    probe.className = 'nf-' + k;
    const src = getComputedStyle(probe).getPropertyValue('--img').match(/data:image\/webp;base64,[^)"']+/)?.[0];
    if (!src) return '';
    const float = k === 'halo' || k === 'dragon' ? anim('translate', '0 0;0 -3;0 0', 3.5) : anim('translate', '0 0;0 -1.2;0 0', 3);
    let body = `<g>${float}<image href="${src}" width="200" height="200"/>${over}</g>`;
    if (k === 'dragon') body = `<g transform="translate(3 15)"><g>${anim('rotate', '0 97 85;360 97 85', 10)}<image href="${src}" width="200" height="200"/>${over}</g></g>`;
    if (k === 'halo') {
      const clip = (id, d) => `<clipPath id="${id}"><path d="${d}"/></clipPath>`;
      const flap = (id, a, px) => `<g>${anim('rotate', `0 ${px} 66;${a} ${px} 66;0 ${px} 66`, 2.2)}<use href="#pic" clip-path="url(#${id})"/></g>`;
      body = `<defs><image id="pic" href="${src}" width="200" height="200"/>${clip('top', 'M0 0H200V56H0Z')}${clip('l', 'M0 52H100V200H0Z')}${clip('r', 'M100 52H200V200H100Z')}</defs>` +
        flap('l', 9, 58) + flap('r', -9, 142) + `<g>${float}<use href="#pic" clip-path="url(#top)"/></g>` + over;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="400" height="400">${body}</svg>`;
    return `.has-frame.nf-${k}{--s:${size};--img:url("data:image/svg+xml,${encodeURIComponent(svg)}")}`;
  }).join('\n');
  probe.remove();
  document.head.append(Object.assign(document.createElement('style'), { textContent: css + '\n' + pictures }));
})();

/* ===== feedback.js: people write to the admin, the admin replies or deletes. Needs nightowl_feedback.sql ===== */
(() => {
  const C = () => window.NightOwlCloud, say = m => window.toast?.(m);
  const pane = document.querySelector('[data-pane="about"]'); if (!pane) return;
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const btn = (text, fn) => { const b = make('button', 'st-pill', text); b.type = 'button'; b.onclick = async () => { b.disabled = true; try { await fn(); } finally { b.disabled = false; } }; return b; };
  const area = hint => { const t = make('textarea', 'auth-input'); t.maxLength = 1000; t.rows = 3; t.placeholder = hint; t.setAttribute('aria-label', hint); return t; };
  document.head.append(make('style', '', '.fb{display:grid;gap:10px;margin-top:16px}.fb h3{margin:6px 0 0;font:600 16px var(--display)}.fb textarea{width:100%;box-sizing:border-box;resize:vertical;margin:0}.fb>button{justify-self:start}.fb-item{display:grid;gap:8px;padding:12px;border:1px solid var(--line);border-radius:12px}.fb-item p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}.fb-acts{display:flex;gap:8px;flex-wrap:wrap}'));
  const box = make('div', 'fb'), text = area('Write your message'), list = make('div', 'fb');
  const table = () => C().client.from('feedback');
  const problem = e => say(/feedback|42P01|PGRST205/.test((e.code || '') + e.message) ? 'Run nightowl_feedback.sql in Supabase first.' : e.message);
  const done = async (query, msg) => { const { error } = await query; if (error) return problem(error); say(msg); await load(); };
  box.append(make('h3', '', 'Send feedback'), text, btn('Send', async () => {
    if (!C().user) return say('Sign in first.');
    const body = text.value.trim(); if (!body) return say('Write a message first.');
    const { error } = await table().insert({ body }); if (error) return problem(error);
    text.value = ''; say('Message sent'); await load();
  }), list);
  pane.append(box);

  async function fetchRows() {
    if (!C()?.user || !C().client) return null;
    const role = await C().client.rpc('my_role');
    const { data, error } = await table().select('*').order('created_at', { ascending: false }).limit(100);
    return error ? { error } : { admin: role.data === 'admin', rows: data, me: C().user.id };
  }
  async function load() {
    const r = await fetchRows(); list.replaceChildren(); if (!r) return; if (r.error) return problem(r.error);
    const mine = r.rows.filter(x => x.user_id === r.me && !(r.admin && x.admin_hidden));
    if (r.admin) {
      const inbox = r.rows.filter(x => !x.admin_hidden && x.user_id !== r.me);
      const names = {};
      if (inbox.length) (await C().client.from('profiles').select('id,display_name').in('id', inbox.map(x => x.user_id))).data?.forEach(p => { names[p.id] = p.display_name; });
      list.append(make('h3', '', `Inbox (${inbox.length})`));
      inbox.forEach(x => {
        const item = make('div', 'fb-item'), answer = area('Your reply'), acts = make('div', 'fb-acts'); answer.value = x.reply || '';
        acts.append(btn('Send reply', () => answer.value.trim() ? done(table().update({ reply: answer.value.trim() }).eq('id', x.id), 'Reply sent') : say('Write a reply first.')),
          // a replied message is only hidden from the inbox, so the person can still read the reply
          btn('Delete', () => done(x.reply ? table().update({ admin_hidden: true }).eq('id', x.id) : table().delete().eq('id', x.id), 'Deleted')));
        item.append(make('b', '', names[x.user_id] || 'Student'), make('p', '', x.body), answer, acts); list.append(item);
      });
    }
    if (mine.length) list.append(make('h3', '', 'Your messages'));
    mine.forEach(x => {
      const item = make('div', 'fb-item');
      item.append(make('p', '', x.body), make('p', '', x.reply ? 'Reply: ' + x.reply : 'No reply yet'), btn('Delete', () => done(table().delete().eq('id', x.id), 'Deleted')));
      list.append(item);
    });
  }
  document.addEventListener('click', e => { if (e.target.closest?.('[data-tab="about"],[data-menu="about"]')) setTimeout(load, 0); });
  let told = null;   // one notice per sign-in
  document.addEventListener('nightowl:auth', () => { list.replaceChildren(); setTimeout(async () => {
    const id = C()?.user?.id; if (!id || told === id) return; told = id;
    const r = await fetchRows(); if (!r || r.error) return;
    if (r.admin && r.rows.some(x => !x.reply && !x.admin_hidden && x.user_id !== r.me)) say('You have new feedback. Open Help & Feedback.');
    else if (r.rows.some(x => x.user_id === r.me && x.reply)) say('You have a reply. Open Help & Feedback.');
  }, 1500); });
})();

/* ===== Show why a Google / Facebook / Discord login failed ===== */
(() => {
  const why = new URLSearchParams(location.search).get('error_description') || new URLSearchParams(location.hash.slice(1)).get('error_description') || window.NIGHTOWL_LOGIN_ERROR;
  if (!why) return;
  setTimeout(() => {
    const box = document.getElementById('authOverlay'), line = document.getElementById('authError');
    if (box) box.hidden = false;
    if (line) line.textContent = 'Login failed: ' + why;
  }, 600);
})();

/* Phone login / sign-up: the card can't be dragged. Fields shrink to fit; only a screen far too short (landscape) scrolls. */
(() => {
  const box = document.getElementById('authOverlay');
  const card = box?.querySelector('.lg-card');
  if (!card) return;
  const field = () => card.contains(document.activeElement) && document.activeElement.matches('input:not([type=checkbox])');
  const over = () => card.scrollHeight > card.clientHeight + 1;
  function fit() {
    card.style.removeProperty('--fh'); card.style.overflowY = card.style.touchAction = '';
    if (box.hidden || innerWidth >= 900) return;
    for (let h = 46; h >= 40 && over() && !field(); h -= 2) card.style.setProperty('--fh', h + 'px');
    if (over() && !field()) return;
    card.style.overflowY = 'hidden'; card.style.touchAction = 'none';
    if (over()) document.activeElement.scrollIntoView({ block: 'nearest' }); // keyboard open: bring the field into view
    else card.scrollTop = 0;
  }
  const later = () => { fit(); setTimeout(fit, 650); }; // again once the open animation ends
  new MutationObserver(later).observe(box, { attributes: true, attributeFilter: ['hidden', 'data-mode'] });
  addEventListener('resize', later);
  card.addEventListener('focusin', later); card.addEventListener('focusout', later);
  box.addEventListener('touchmove', e => { if (!card.contains(e.target) || card.style.overflowY === 'hidden') e.preventDefault(); }, { passive: false });
  later();
})();
