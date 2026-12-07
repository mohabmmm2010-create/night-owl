/* NightOwl Supabase client + account, cloud sync, live rooms and presence */
(() => {
  const url = window.NIGHTOWL_SUPABASE_URL;
  const key = window.NIGHTOWL_SUPABASE_ANON_KEY;
  const configured = !!(window.supabase && url && key && !url.includes("YOUR_") && !key.includes("YOUR_"));
  const client = configured ? window.supabase.createClient(url, key) : null;
  let user = null, profileName = "Student", roomChannel = null, currentRoom = null, sharedSeconds = 0, sharedRunning = false, sharedTicker = null;
  const $ = id => document.getElementById(id);
  const clock = s => s>=3600?`${Math.floor(s/3600)}:${String(Math.floor(s%3600/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`:`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
  const Cloud = {
    configured, client, get user(){return user}, get displayName(){return profileName},
    async init(){
      if(!configured){$('authOverlay').hidden=true; $('authError')?.remove(); return;}
      const {data:{session}} = await client.auth.getSession();
      if(session) await this.setUser(session.user);
      else $('authOverlay').hidden=false;
      client.auth.onAuthStateChange(async (_event,session)=>{
        if(session) await this.setUser(session.user);
        else {user=null;$('authOverlay').hidden=false;this.updateAccount();}
      });
      $('authForm').addEventListener('submit',e=>this.submitAuth(e));
      $('authSwitch').addEventListener('click',()=>this.toggleAuth());
      $('signOutBtn')?.addEventListener('click',()=>this.signOut());
      $('closeRoom').addEventListener('click',()=>this.leaveRoom());
      $('roomMessageForm').addEventListener('submit',e=>this.sendMessage(e));
      $('sharedTimerStart').addEventListener('click',()=>this.toggleSharedTimer());
    },
    async setUser(u){
      user=u;
      const meta=u.user_metadata||{};
      profileName=meta.display_name||u.email?.split('@')[0]||'Student';
      $('authOverlay').hidden=true;
      this.updateAccount();
      await this.syncTasks();
      await this.syncSessions();
      if(window.renderTasks) window.renderTasks();
      if(window.renderStats) window.renderStats();
      await this.loadRooms();
    },
    updateAccount(){
      const profile=document.querySelector('.profile');
      if(!profile)return;
      if(user){
        profile.innerHTML=`<span class="avatar">${this.safe(profileName[0]?.toUpperCase()||'S')}</span><span><b>${this.safe(profileName)}</b><small>${this.safe(user.email||'Signed in')}</small></span><button class="signout-btn" id="signOutBtn">Sign out</button>`;
        $('signOutBtn').addEventListener('click',()=>this.signOut());
      } else {
        profile.innerHTML='<span class="avatar">M</span><span><b>My workspace</b><small>Sign in to sync</small></span>';
        profile.onclick=()=>{$('authOverlay').hidden=false};
      }
    },
    toggleAuth(){
      const signup=$('authTitle').dataset.mode!=='signup';
      $('authTitle').dataset.mode=signup?'signup':'signin';
      $('authTitle').innerHTML=signup?'Create your <span>space.</span>':'Welcome <span>back.</span>';
      $('authSubtitle').textContent=signup?'Create an account to save your progress and study with others.':'Sign in to sync your progress and join study rooms.';
      $('nameLabel').hidden=!signup;$('authName').hidden=!signup;$('authName').required=signup;
      $('authPassword').autocomplete=signup?'new-password':'current-password';
      $('authSubmit').textContent=signup?'Create account':'Sign in';
      $('authSwitchText').textContent=signup?'Already have an account?':'New to NightOwl?';
      $('authSwitch').textContent=signup?'Sign in':'Create account';$('authError').textContent='';
    },
    async submitAuth(e){
      e.preventDefault();$('authSubmit').disabled=true;$('authError').textContent='';
      try{
        const email=$('authEmail').value.trim(),password=$('authPassword').value;
        const signup=$('authTitle').dataset.mode==='signup';
        const result=signup?await client.auth.signUp({email,password,options:{data:{display_name:$('authName').value.trim()||'Student'}}}):await client.auth.signInWithPassword({email,password});
        if(result.error)throw result.error;
        if(signup&&!result.data.session)$('authError').textContent='Check your email to confirm your account, then sign in.';
        else if(signup) toast('Account created. Welcome to NightOwl!');
      }catch(err){$('authError').textContent=err.message||'Could not authenticate.'}
      finally{$('authSubmit').disabled=false}
    },
    async signOut(){await client.auth.signOut();user=null;this.updateAccount();$('authOverlay').hidden=false;this.leaveRoom();},
    safe(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))},
    async syncTasks(){
      if(!user)return;
      const {data,error}=await client.from('tasks').select('*').order('created_at',{ascending:false});
      if(error){console.warn(error.message);return}
      window.data.tasks=data.map(t=>({id:t.id,title:t.title,subject:t.subject,done:t.done,cloud:true}));
      window.store.save(window.data);
    },
    async saveTask(task){
      if(!user)return false;
      const {data,error}=await client.from('tasks').insert({user_id:user.id,title:task.title,subject:task.subject,done:task.done}).select().single();
      if(error){toast(error.message);return false}
      task.id=data.id;task.cloud=true;return true;
    },
    async updateTask(task){
      if(!user||!task.cloud)return;
      const {error}=await client.from('tasks').update({done:task.done}).eq('id',task.id);
      if(error)toast(error.message);
    },
    async syncSessions(){
      if(!user)return;
      const {data,error}=await client.from('focus_sessions').select('*').order('created_at',{ascending:false});
      if(error){console.warn(error.message);return}
      window.data.sessions=data.map(s=>({date:s.created_at.slice(0,10),minutes:s.minutes,subject:s.subject,note:s.note}));
      window.store.save(window.data);
    },
    async saveSession(s){
      if(!user)return false;
      const {error}=await client.from('focus_sessions').insert({user_id:user.id,minutes:s.minutes,subject:s.subject,note:s.note});
      if(error){toast(error.message);return false}
      return true;
    },
    async loadRooms(){
      if(!user)return;
      const {data,error}=await client.from('rooms').select('id,name,description,room_type').order('created_at',{ascending:false});
      if(error){console.warn(error.message);return}
      const grid=$('roomGrid');
      if($('roomNotice'))$('roomNotice').hidden=true;
      if(!data.length){grid.innerHTML='<div class="empty">No rooms yet. Be the first: tap “Create a room”.</div>';return}
      grid.innerHTML=data.map(r=>`<article class="room-card"><div class="room-card-top"><span class="room-tag">${this.safe(r.room_type.toUpperCase())}</span><span class="room-online">● LIVE</span></div><div class="room-symbol violet">✧</div><h2>${this.safe(r.name)}</h2><p>${this.safe(r.description||'A place to focus together')}</p><div class="room-people"><button class="join-btn" data-room="${r.id}" data-name="${this.safe(r.name)}">Join room →</button></div></article>`).join('');
      grid.querySelectorAll('[data-room]').forEach(b=>b.addEventListener('click',()=>this.joinRoom(b.dataset.room,b.dataset.name)));
    },
    async createRoom(){
      if(!user){toast('Sign in first to create a room.');return}
      const name=prompt('Give your study room a name:');if(!name||name.trim().length<2)return;
      const description=prompt('What are you studying?')||'Study together';
      const {data,error}=await client.from('rooms').insert({name:name.trim(),description,created_by:user.id}).select().single();
      if(error){toast(error.message);return}
      await this.loadRooms();this.joinRoom(data.id,data.name);
    },
    async joinRoom(id,name){
      if(!user){toast('Sign in to join a live room.');return}
      this.leaveRoom(false);currentRoom=id;$('activeRoomName').textContent=name;$('roomOverlay').classList.add('open');$('roomChat').innerHTML='<div class="empty">Loading room chat…</div>';
      const channel=client.channel('room-'+id,{config:{presence:{key:user.id}}});
      roomChannel=channel;
      channel.on('presence',{event:'sync'},()=>{const state=channel.presenceState();const count=Object.keys(state).length;$('roomPresence').textContent=`${count} ${count===1?'person':'people'} here`;$('roomPeople').innerHTML=Object.values(state).map(a=>a[0]).map(p=>`<span class="person-chip"><i></i>${this.safe(p.name||'Student')} · ${this.safe(p.subject||'Studying')}</span>`).join('')});
      channel.on('broadcast',{event:'shared-timer'},({payload})=>{sharedSeconds=payload.seconds;sharedRunning=payload.running;this.paintSharedTimer()});
      channel.on('postgres_changes',{event:'INSERT',schema:'public',table:'room_messages',filter:`room_id=eq.${id}`},payload=>this.appendMessage(payload.new));
      await channel.subscribe(async status=>{if(status==='SUBSCRIBED'){await channel.track({name:profileName,subject:($('subjectSelect')?.value||'General study'),online_at:new Date().toISOString()});await this.loadMessages()}});
    },
    async loadMessages(){
      const {data,error}=await client.from('room_messages').select('*').eq('room_id',currentRoom).order('created_at',{ascending:true}).limit(80);
      if(error){$('roomChat').innerHTML=`<div class="empty">${this.safe(error.message)}</div>`;return}
      $('roomChat').innerHTML='';data.forEach(m=>this.appendMessage(m));$('roomChat').scrollTop=$('roomChat').scrollHeight;
    },
    appendMessage(m){
      if(!m||document.querySelector(`[data-message="${m.id}"]`))return;
      const el=document.createElement('div');el.className='chat-message'+(m.user_id===user?.id?' mine':'');el.dataset.message=m.id;
      const name=document.createElement('b');name.textContent=m.display_name;
      const body=document.createElement('p');body.textContent=m.body;
      const time=document.createElement('small');time.textContent=new Date(m.created_at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
      el.append(name,body,time);$('roomChat').append(el);$('roomChat').scrollTop=$('roomChat').scrollHeight;
    },
    async sendMessage(e){
      e.preventDefault();const body=$('roomMessage').value.trim();if(!body||!currentRoom)return;
      const {error}=await client.from('room_messages').insert({room_id:currentRoom,user_id:user.id,display_name:profileName,body});
      if(error){toast(error.message);return}$('roomMessage').value='';
    },
    leaveRoom(close=true){
      if(roomChannel){client.removeChannel(roomChannel);roomChannel=null}
      currentRoom=null;if(close)$('roomOverlay').classList.remove('open');
      if(sharedTicker)clearInterval(sharedTicker);sharedTicker=null;sharedRunning=false;sharedSeconds=0;
    },
    async toggleSharedTimer(){
      if(!roomChannel)return;
      sharedRunning=!sharedRunning;
      await roomChannel.send({type:'broadcast',event:'shared-timer',payload:{seconds:sharedSeconds,running:sharedRunning}});
      this.paintSharedTimer();
    },
    paintSharedTimer(){
      $('sharedTimerDisplay').textContent=clock(sharedSeconds);
      $('sharedTimerStart').textContent=sharedRunning?'Pause together':(sharedSeconds?'Resume together':'Start together');
      if(sharedTicker)clearInterval(sharedTicker);sharedTicker=null;
      if(sharedRunning)sharedTicker=setInterval(()=>{sharedSeconds++;$('sharedTimerDisplay').textContent=clock(sharedSeconds)},1000);
    }
  };
  window.NightOwlCloud=Cloud;
  document.addEventListener('DOMContentLoaded',()=>Cloud.init());
})();