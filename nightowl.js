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
  const client = configured ? window.supabase.createClient(url, key) : null;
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
        else $('authOverlay').hidden=false;
      }catch(err){
        console.warn('NightOwl auth init:', err);
        $('authOverlay').hidden=false;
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
            $('authOverlay').hidden = false;
            this.leaveRoom();
            this.updateAccount();
            document.dispatchEvent(new Event('nightowl:auth'));
          }, 0);
        }
      });
    },

    bindUI(){
      $('authForm')?.addEventListener('submit', e => this.submitAuth(e));
      $('authSwitch')?.addEventListener('click', () => this.toggleAuth());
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
      profileName = meta.display_name || u.email?.split('@')[0] || 'Student';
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

    updateAccount(){
      const profile = document.querySelector('.profile');
      this.paintTop();
      const pc = $('pwCard'); if(pc) pc.hidden = !user;
      if(!profile) return;
      profile.innerHTML = `<span class="avatar"${user ? ` data-uid="${user.id}"` : ''}>${this.safe(user ? profileName[0]?.toUpperCase()||'S' : 'M')}</span><span><b>${this.safe(user ? profileName : 'My workspace')}</b></span><span class="profile-more">•••</span>`;
      if(user) this.paintAv(profile.querySelector('.avatar'));
    },

    toggleAuth(){
      const signup = $('authTitle').dataset.mode !== 'signup';
      $('authTitle').dataset.mode = signup ? 'signup' : 'signin';
      $('authTitle').innerHTML = signup ? 'Create your <span>space.</span>' : 'Welcome <span>back.</span>';
      $('authSubtitle').textContent = signup ? 'Create an account to save your progress and study with others.' : 'Sign in to sync your progress and join study rooms.';
      $('nameLabel').hidden = !signup; $('authName').hidden = !signup; $('authName').required = signup;
      $('authPassword').autocomplete = signup ? 'new-password' : 'current-password';
      $('authSubmit').textContent = signup ? 'Create account' : 'Sign in';
      $('authSwitchText').textContent = signup ? 'Already have an account?' : 'New to NightOwl?';
      $('authSwitch').textContent = signup ? 'Sign in' : 'Create account';
      const e = $('authError'); if(e) e.textContent = '';
    },

    async submitAuth(e){
      e.preventDefault();
      if(!client){ const el = $('authError'); if(el) el.textContent = 'Cloud sync is not configured.'; return; }
      const submit = $('authSubmit');
      submit.disabled = true;
      const errEl = $('authError'); if(errEl) errEl.textContent = '';
      try{
        const email = $('authEmail').value.trim(), password = $('authPassword').value;
        const signup = $('authTitle').dataset.mode === 'signup';
        const result = signup
          ? await client.auth.signUp({email, password, options:{data:{display_name: $('authName').value.trim() || 'Student'}}})
          : await client.auth.signInWithPassword({email, password});
        if(result.error) throw result.error;
        if(signup && !result.data.session){
          if(errEl) errEl.textContent = 'Check your email to confirm your account, then sign in.';
        }else if(signup){
          toast('Account created. Welcome to NightOwl!');
        }
      }catch(err){
        const el = $('authError'); if(el) el.textContent = err.message || 'Could not authenticate.';
      }finally{
        submit.disabled = false;
      }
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
      window.data.tasks = data.map(t => ({id:t.id, title:t.title, subject:t.subject, done:t.done, cloud:true}));
      window.store.save(window.data);
    },

    async saveTask(task){
      if(!user) return false;
      const {data, error} = await client.from('tasks').insert({user_id:user.id, title:task.title, subject:task.subject, done:task.done}).select().single();
      if(error){ toast(error.message); return false; }
      task.id = data.id; task.cloud = true; return true;
    },

    async updateTask(task){
      if(!user || !task.cloud) return;
      const {error} = await client.from('tasks').update({done:task.done}).eq('id', task.id);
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
      if(!user){ toast('Sign in first to create a room.'); return; }
      $('crForm').reset(); $('crError').textContent = '';
      $('crOverlay').hidden = false; $('crName').focus();
    },

    async joinRoom(id, name){
      if(!user){ toast('Sign in to join a live room.'); return; }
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
  const row = t => `<div class="task-row ${t.done ? 'done' : ''}"><input class="task-check" type="checkbox" data-task="${t.id}" ${t.done ? 'checked' : ''}><div class="task-copy"><b>${escapeHtml(t.title)}</b><small>${escapeHtml(t.subject)} · ${t.done ? 'Completed' : 'To do'}</small></div><button type="button" class="task-del" data-del="${t.id}" aria-label="Remove task"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/></svg></button></div>`;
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
  const task = { id: uid(), title, subject: $('taskSubject').value, done: false };
  data.tasks.unshift(task);
  store.save(data);
  $('newTask').value = '';
  renderTasks();
  if (window.NightOwlCloud?.user) {
    window.NightOwlCloud.saveTask(task).then(ok => {
      if (ok && task.removed) window.NightOwlCloud.deleteTask(task); // removed while it was still saving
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
  const session = { at: new Date().toISOString(),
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
    list.innerHTML = data.tasks.length ? data.tasks.map(t => `<label class="rt ${t.done ? 'done' : ''}"><input type="checkbox" data-rtask="${t.id}" ${t.done ? 'checked' : ''}><span>${escapeHtml(t.title)}</span><small>${escapeHtml(t.subject)}</small><button type="button" class="task-del" data-del="${t.id}" aria-label="Remove task"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/></svg></button></label>`).join('') : '<div class="empty">No tasks yet. Add your first one above.</div>';
  };
  list.addEventListener('change', e => { const c = e.target.closest('[data-rtask]'); if (!c) return; const t = data.tasks.find(x => x.id === c.dataset.rtask); if (t) { t.done = c.checked; store.save(data); window.NightOwlCloud?.updateTask(t); renderTasks(); renderStats(); } });
  $('roomTaskForm').addEventListener('submit', e => {
    e.preventDefault(); const v = $('roomTaskInput').value.trim(); if (!v) return;
    const tag = $('rsTag').value; $('newTask').value = v; $('taskSubject').value = ['Mathematics', 'Science', 'English', 'Computer science'].includes(tag) ? tag : 'General';
    $('taskForm').requestSubmit(); $('roomTaskInput').value = '';
  });
  window.renderRoomTasks();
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
      <section data-pane="profile"><div id="stAccount">${row('Name', '', `<span class="st-end"><b id="stName"></b>${pill('stRename', 'Change')}</span>`)}<form id="stNameForm" hidden><input class="auth-input" id="stNameInput" maxlength="40" autocomplete="nickname" aria-label="New name" required /><button type="submit" class="primary-btn" id="stNameSave">Save name</button><p class="auth-error" id="stNameMsg" role="status"></p></form>${row('Email address', 'stEmail')}${row('Phone number', 'stPhone')}${row('Photo and bio', '', pill('stEdit', 'Edit'))}${row('Password', '', pill('stPass', 'Change'))}<div id="stPw" hidden></div>${row('Log out of all devices', '', pill('stOutAll', 'Log out', true))}</div><div id="stGuest">${row('You are not signed in', '', pill('stIn', 'Sign in'))}</div></section>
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
    <nav class="adm-tabs" role="tablist"><button type="button" class="adm-tab on" role="tab" data-t="users">Users</button><button type="button" class="adm-tab" role="tab" data-t="rooms">Rooms</button><button type="button" class="adm-tab" role="tab" data-t="news">Announcement</button></nav>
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
    $('admSearch').hidden = tab === 'news'; $('admFilters').hidden = tab !== 'users';
    $('admSearch').placeholder = tab === 'rooms' ? 'Search rooms' : role === 'admin' ? 'Search by name or email' : 'Search by name';
    if (shown !== tab) { list.replaceChildren(empty('Loading…')); note(''); shown = tab; }
    const rows = await { users, rooms, news: announcement }[tab]();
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
    overview:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', rooms:'M3 6c4-2 7-1 9 1 2-2 5-3 9-1v13c-4-2-7-1-9 1-2-2-5-3-9-1zM12 7v13',
    friends:'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-7 12-7 12 0M16 5a3 3 0 0 1 0 6M18 15c2 1 3 2 3 5', leaderboard:'M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 4 3 4M17 6h3c0 3-1 4-3 4M12 14v6M8 20h8',
    tasks:'M4 4h16v16H4zM8 12l3 3 5-6', stats:'M4 20h16M5 20v-7h4v7M10 20V4h4v16M15 20v-11h4v11', cards:'M4 9h16v11H4zM3 6h18v3H3zM12 6v14M12 6C8 1 5 6 12 6c7 0 4-5 0 0', invite:'M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-7 11-7 13-2M19 13v7M15.500 16.500h7', check:'M5 12l5 5 9-10',
    reset:'M5 12a7 7 0 1 0 2-5M5 3v5h5', scene:'M4 4h16v16H4zM4 17l5-6 5 6 3-3 3 3M16 8h.1', full:'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
    call:'M5 3h4l2 5-3 2c1 3 3 5 6 6l2-3 5 2v4c0 1-1 2-2 2C10 21 3 14 3 5c0-1 1-2 2-2z', mic:'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3', micOff:'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16',
    cam:'M3 7h12v10H3zM15 10l6-3v10l-6-3', share:'M3 4h18v13H3zM8 21h8M12 14V8M9 11l3-3 3 3', music:'M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zM20 16a3 3 0 1 1-3-3 3 3 0 0 1 3 3z',
    chat:'M21 12a9 8 0 0 1-13 7l-5 2 2-5a9 8 0 1 1 16-4z', shield:'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z'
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
      return { name: d.toLocaleDateString('en', { month:'short' }), v: sum(all.filter(s => s.date.startsWith(k))), g: goal * (i === 5 ? t.getDate() : new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()) };
    });
    const max = Math.max(...months.flatMap(m => [m.v, m.g])), x = i => 50 + i * 108, y = v => 190 - v / max * 170;
    const line = k => months.map((m, i) => i ? `C${x(i) - 54} ${y(months[i-1][k])} ${x(i) - 54} ${y(m[k])} ${x(i)} ${y(m[k])}` : `M${x(0)} ${y(m[k])}`).join('');
    const chart = `<svg viewBox="0 0 640 220" role="img" aria-label="Monthly focus and target">${[0, .5, 1].map(f => `<path class="gl" d="M45 ${y(max * f)}H600"/><text x="0" y="${y(max * f) + 4}">${Math.round(max * f / 60)}h</text>`).join('')}<path class="lv" d="${line('v')}"/><path class="lg" d="${line('g')}"/>${months.map((m, i) => `<g><rect x="${x(i) - 30}" y="10" width="60" height="185"><title>${m.name}: focus ${time(m.v)}, target ${time(m.g)}</title></rect><circle cx="${x(i)}" cy="${y(m.v)}" r="4"/><text x="${x(i) - 10}" y="215">${m.name}</text></g>`).join('')}</svg>`;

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
    <div class="dgrid"><article class="panel"><h2>Focus by time</h2><div class="hours">${hours}</div></article><article class="panel"><h2>Monthly performance</h2><p class="key"><span>● Focus</span><span>● Target</span></p>${chart}</article>
    <article class="panel"><h2>Focus by subject</h2><div class="subs">${subs.map(s => `<div><span>${safe(s.n)}</span><b>${time(s.m)}</b></div>`).join('') || 'No sessions yet.'}</div></article>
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
    if (r) { $('crName').value = r.name; $('crDesc').value = r.description || ''; $('crType').value = r.room_type; }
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
  C().submitRoom = async function (e) {
    e.preventDefault();
    const name = $('crName').value.trim(), description = $('crDesc').value.trim() || 'Study together';
    const err = $('crError'), btn = $('crSubmit'); err.textContent = '';
    if (name.length < 2) { pane('general'); err.textContent = 'Give the room a name (at least 2 characters).'; return; }
    btn.disabled = true;
    try {
      const values = { name, description, room_type: $('crType').value };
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
  C().joinRoom = async function (id, name) {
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
  .rc-chip{align-self:flex-start;margin:auto 10px 8px;padding:5px 12px;border-radius:99px;background:var(--panel2);font-size:12px;color:var(--muted)}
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
    if (r.created_by === C().user?.id || role === 'admin') {
      const del = make('button', 'rc-del', '🗑'); del.type = 'button'; del.setAttribute('aria-label', 'Delete room');
      del.onclick = e => { e.stopPropagation(); remove(r, del); };
      cover.append(del);
    }
    cover.onclick = () => C().joinRoom(r.id, r.name);
    el.append(cover, make('p', '', r.description || ''), make('span', 'rc-chip', r.room_type || 'Study'));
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
    if (!C().user) return;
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
    lobby = lobbyUser = null; rooms = []; role = null; $('roomGrid').replaceChildren();
  });
  document.querySelector('.nav-item[data-view="rooms"]')?.addEventListener('click', () => C().loadRooms());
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
    '🔒': p('M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4'), '★': `<path d="${star}" fill="currentColor"/>`, '☆': p(star), '🗑': p('M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6'),
    '☼': '<circle cx="12" cy="12" r="4"/>' + p('M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2'), '☾': p('M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11z'), '⌘': p('M9 9h6v6H9zM9 9H6a3 3 0 1 1 3-3zM15 9V6a3 3 0 1 1 3 3zM15 15h3a3 3 0 1 1-3 3zM9 15v3a3 3 0 1 1-3-3z')
  };
  const map = {};
  Object.entries(I).forEach(([chars, d]) => [...chars].forEach(c => map[c] = d));
  const rx = new RegExp('(?:' + Object.keys(map).join('|') + ')\\uFE0F?', 'gu');
  const skip = 'script,style,textarea,svg,#roomChat .msg,.task-copy b,.fr-name,.rc-name,.rc p,#pfName,#pfBio,#activeRoomName';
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
  style.textContent = '.emo{width:1em;height:1em;vertical-align:-.125em;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;display:inline-block;flex:none}.lq-heart .emo,.love-heart .emo,.love-text .emo,.lq-spark .emo,.cc-petal .emo{color:#ff6b9d;fill:#ff6b9d55}';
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
