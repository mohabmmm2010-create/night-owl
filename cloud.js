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
      $('pfClose')?.addEventListener('click', () => { $('pfOverlay').hidden = true; });
      $('pfOverlay')?.addEventListener('click', e => { if(e.target.id === 'pfOverlay') $('pfOverlay').hidden = true; });
      document.addEventListener('keydown', e => { if(e.key === 'Escape' && $('pfOverlay')) $('pfOverlay').hidden = true; });
      ['pfChange','pfCam'].forEach(id => $(id)?.addEventListener('click', () => $('avatarFile').click()));
      $('avatarFile')?.addEventListener('change', e => { this.setPhoto(e.target.files[0]); e.target.value = ''; });
      $('pfRemove')?.addEventListener('click', () => this.removePhoto());
      $('pfSaveBio')?.addEventListener('click', () => this.saveBio());
      $('pwForm')?.addEventListener('submit', e => this.changePassword(e));
      $('rsTag')?.addEventListener('change', () => { if($('rsTag').value) $('subjectSelect').value = $('rsTag').value; this.trackMe(); });

      // make the static demo cards do something useful in local mode
      $('roomGrid')?.addEventListener('click', e => {
        const b = e.target.closest('.join-btn');
        if(!b || b.dataset.room) return;
        toast(configured ? 'Sign in to join a live room.' : 'Supabase is not configured — see README.');
      });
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

    async syncSessions(){
      if(!user) return;
      const {data, error} = await client.from('focus_sessions').select('*').order('created_at', {ascending:false});
      if(error){ console.warn(error.message); return; }
      window.data.sessions = data.map(s => ({date:window.dayKey(new Date(s.created_at)), minutes:s.minutes, subject:s.subject, note:s.note}));
      window.store.save(window.data);
    },

    async saveSession(s){
      if(!user) return false;
      const {error} = await client.from('focus_sessions').insert({user_id:user.id, minutes:s.minutes, subject:s.subject, note:s.note});
      if(error){ toast(error.message); return false; }
      return true;
    },

    async loadRooms(){
      if(!user) return;
      const {data, error} = await client.from('rooms').select('id,name,description,room_type').order('created_at', {ascending:false});
      if(error){ console.warn(error.message); return; }
      const grid = $('roomGrid');
      if($('roomNotice')) $('roomNotice').hidden = true;
      if(!data.length){
        grid.innerHTML = '<div class="empty">No rooms yet. Be the first: tap “Create a room”.</div>';
        return;
      }
      grid.innerHTML = data.map(r => `<article class="room-card"><div class="room-card-top"><span class="room-tag">${this.safe(String(r.room_type || 'study').toUpperCase())}</span><span class="room-online">● LIVE</span></div><div class="room-symbol violet">✧</div><h2>${this.safe(r.name)}</h2><p>${this.safe(r.description || 'A place to focus together')}</p><div class="room-people"><button class="join-btn" data-room="${r.id}" data-name="${this.safe(r.name)}">Join room →</button></div></article>`).join('');
      grid.querySelectorAll('[data-room]').forEach(b => b.addEventListener('click', () => this.joinRoom(b.dataset.room, b.dataset.name)));
      if(user.email?.toLowerCase() === 'mohab.mmm2010@gmail.com') grid.querySelectorAll('[data-room]').forEach(b => {
        const x = document.createElement('button'); x.type = 'button'; x.className = 'secondary-btn admin-del'; x.textContent = 'Delete room (admin)';
        x.onclick = async () => {
          if(!confirm('Delete "' + b.dataset.name + '" for everyone?')) return;
          await client.from('room_messages').delete().eq('room_id', b.dataset.room);
          const res = await client.from('rooms').delete().eq('id', b.dataset.room).select();
          toast(res.data?.length ? 'Room deleted' : 'Not deleted. Run update_v5.sql in Supabase.');
          this.loadRooms();
        };
        b.closest('.room-card').append(x);
      });
    },

    createRoom(){
      if(!user){ toast('Sign in first to create a room.'); return; }
      $('crForm').reset(); $('crError').textContent = '';
      $('crOverlay').hidden = false; $('crName').focus();
    },

    async submitRoom(e){
      e.preventDefault();
      const name = $('crName').value.trim(), description = $('crDesc').value.trim() || 'Study together', type = $('crType').value;
      const err = $('crError'), btn = $('crSubmit'); err.textContent = '';
      if(name.length < 2){ err.textContent = 'Give the room a name (at least 2 characters).'; $('crName').focus(); return; }
      btn.disabled = true;
      const {data, error} = await client.from('rooms').insert({name, description, created_by:user.id, room_type:type}).select().single();
      btn.disabled = false;
      if(error){ err.textContent = error.message; return; }
      $('crOverlay').hidden = true;
      await this.loadRooms();
      this.joinRoom(data.id, data.name);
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
      av.style.background = `hsl(${hue(name)} 45% 38%)`;
      this.paintAv(av);
      $('pfOwn').hidden = !me;
      $('pfCam').hidden = !me;
      if(me) $('pfBioInput').value = p.bio || '';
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
          return `<div class="person"><span class="av" data-uid="${this.safe(p.key)}" data-open="${this.safe(p.key)}" role="button" tabindex="0" title="View profile" style="background:hsl(${hue(name)} 45% 38%)">${this.safe(name[0].toUpperCase())}</span><div class="pn" data-open="${this.safe(p.key)}"><b>${this.safe(name)}${p.key === user?.id ? ' <em>you</em>' : ''}</b><small>${this.safe(p.subject || '')}</small></div>${ci}${st}</div>`;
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
      av.style.background = `hsl(${hue(nm)} 45% 38%)`;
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