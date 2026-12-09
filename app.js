const $ = (id) => document.getElementById(id);
const todayKey = new Date().toISOString().slice(0,10);
const store = {
  read(){try{return JSON.parse(localStorage.getItem('nightowl-data'))||{tasks:[],sessions:[],daily:{}}}catch{return {tasks:[],sessions:[],daily:{}}}},
  save(data){localStorage.setItem('nightowl-data',JSON.stringify(data))}
};
let data=store.read(), currentMinutes=25, remaining=1500, timer=null, running=false;
const fmt = s => `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
function toast(msg){const el=$('toast');el.textContent=msg;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2300)}
function navigate(view){document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===view));document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.view===view));$('pageName').textContent=({overview:'Overview',focus:'Focus timer',rooms:'Study rooms',tasks:'My tasks',stats:'Statistics'})[view];$('sidebar').classList.remove('open');if(view==='tasks'||view==='overview')renderTasks();if(view==='stats')renderStats();window.scrollTo(0,0)}
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>navigate(b.dataset.view)));
document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>navigate(b.dataset.go)));
$('menuBtn').addEventListener('click',()=>$('sidebar').classList.toggle('open'));
$('todayLabel').textContent=new Intl.DateTimeFormat('en',{weekday:'short',month:'short',day:'numeric'}).format(new Date()).toUpperCase();
window.data=data;window.store=store;window.renderTasks=renderTasks;window.renderStats=renderStats;
function renderTasks(){
 const pending=data.tasks.filter(t=>!t.done), completed=data.tasks.filter(t=>t.done);
 $('taskCount').innerHTML=`${completed.length}<span> / <i id="allTaskCount">${data.tasks.length}</i></span>`;
 $('allTaskCount').textContent=data.tasks.length;
 $('taskSummary').textContent=`${pending.length} remaining · ${completed.length} completed`;
 const row=t=>`<div class="task-row ${t.done?'done':''}"><input class="task-check" type="checkbox" data-task="${t.id}" ${t.done?'checked':''}><div class="task-copy"><b>${escapeHtml(t.title)}</b><small>${escapeHtml(t.subject)} · ${t.done?'Completed':'To do'}</small></div></div>`;
 $('overviewTasks').innerHTML=data.tasks.length?data.tasks.slice(0,4).map(row).join(''):'<div class="empty">No tasks yet. Add your first task.</div>';
 $('allTasks').innerHTML=data.tasks.length?data.tasks.map(row).join(''):'<div class="empty">Your list is clear. Add something you want to accomplish.</div>';
 document.querySelectorAll('[data-task]').forEach(c=>c.addEventListener('change',()=>{const t=data.tasks.find(x=>x.id===c.dataset.task);if(t){t.done=c.checked;store.save(data);window.NightOwlCloud?.updateTask(t);renderTasks();renderStats()}}));
}
function escapeHtml(s){return s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
$('taskForm').addEventListener('submit',e=>{e.preventDefault();const title=$('newTask').value.trim();if(!title)return;const task={id:crypto.randomUUID(),title,subject:$('taskSubject').value,done:false};data.tasks.unshift(task);store.save(data);$('newTask').value='';renderTasks();if(window.NightOwlCloud?.user){window.NightOwlCloud.saveTask(task).then(ok=>{if(ok)store.save(data)})}toast('Task added to your list ✦')});
/* ---- Focus stopwatch (counts up) ---- */
let elapsed=0,startedAt=0;
const baseTitle=document.title;
const clock=s=>s>=3600?`${Math.floor(s/3600)}:${String(Math.floor(s%3600/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`:`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
const secs=()=>Math.floor((elapsed+(running?Date.now()-startedAt:0))/1000);
function updateTimer(){
 const s=secs();
 $('timerDisplay').textContent=clock(s);$('timerDisplay').classList.toggle('long',s>=3600);
 $('previewTime').textContent=s>=3600?`${Math.floor(s/3600)}h ${Math.floor(s%3600/60)}m`:clock(s);
 document.documentElement.style.setProperty('--p',(s%60)/60*100+'%');
 document.title=running?`${clock(s)} · NightOwl`:baseTitle;
}
function setUi(){
 $('startPause').textContent=running?'Pause':(elapsed?'Resume':'Start');
 $('timerCaption').textContent=running?'FOCUSING':(elapsed?'PAUSED':'READY');
}
function pause(){if(running){elapsed+=Date.now()-startedAt;running=false}clearInterval(timer);timer=null;setUi();updateTimer()}
function start(){running=true;startedAt=Date.now();timer=setInterval(updateTimer,250);setUi();updateTimer()}
$('startPause').addEventListener('click',()=>running?pause():start());
$('resetTimer').addEventListener('click',()=>{if(secs()>=60&&!confirm('Reset the stopwatch without saving this session?'))return;pause();elapsed=0;setUi();updateTimer()});
$('finishTimer').addEventListener('click',()=>{
 const s=secs();pause();elapsed=0;setUi();updateTimer();
 const minutes=Math.min(240,Math.floor(s/60));
 if(minutes<1){toast('Under a minute, nothing to save yet');return}
 const session={date:todayKey,minutes,subject:$('subjectSelect').value,note:$('sessionNote').value};
 data.sessions.push(session);store.save(data);
 if(window.NightOwlCloud?.user)window.NightOwlCloud.saveSession(session);
 toast(`Saved ${minutes} min of focus ✦`);renderStats();
});
window.addEventListener('beforeunload',e=>{if(secs()>0){e.preventDefault();e.returnValue=''}});
function renderStats(){
 const today=data.sessions.filter(s=>s.date===todayKey), total=data.sessions.reduce((n,s)=>n+s.minutes,0);
 $('todayFocus').innerHTML=`${today.reduce((n,s)=>n+s.minutes,0)}<span> min</span>`;$('sessionCount').textContent=today.length;
 $('totalFocus').innerHTML=`${total}<span> min</span>`;$('totalSessions').textContent=data.sessions.length;$('totalTasks').textContent=data.tasks.filter(t=>t.done).length;
 const days=Array.from({length:7},(_,i)=>{const d=new Date();d.setDate(d.getDate()-(6-i));const key=d.toISOString().slice(0,10);return {key,label:d.toLocaleDateString('en',{weekday:'short'}),value:data.sessions.filter(s=>s.date===key).reduce((n,s)=>n+s.minutes,0)}});
 const dset=new Set(data.sessions.map(s=>s.date));let streak=0;const sc=new Date();if(!dset.has(sc.toISOString().slice(0,10)))sc.setDate(sc.getDate()-1);while(dset.has(sc.toISOString().slice(0,10))){streak++;sc.setDate(sc.getDate()-1)}$('streakText').textContent=streak?`🔥 ${streak}-day streak`:'Start a streak today';
 const max=Math.max(25,...days.map(d=>d.value));$('weekChart').innerHTML=days.map(d=>`<div class="bar-col"><b>${d.value||''}</b><div class="bar" style="height:${Math.max(3,d.value/max*100)}%"></div><small>${d.label}</small></div>`).join('');
}
$('createRoom').addEventListener('click',()=>{if(window.NightOwlCloud?.configured)window.NightOwlCloud.createRoom();else toast('Configure Supabase to create live rooms.')});
document.querySelectorAll('.join-btn').forEach(b=>b.addEventListener('click',()=>{if(window.NightOwlCloud?.configured)toast('Sign in and select a live room to join.');else toast('Configure Supabase to join live rooms.')}));
renderTasks();renderStats();updateTimer();
/* ---- Sahar check: Yes + right pass = love screen, wrong pass or No = red screen + "get out" + back to home ---- */
(()=>{
 const overlay=$('saharOverlay'), out=$('getOut');
 let busy=false;
 const open=()=>{if(busy)return;overlay.hidden=false;$('saharYes').focus()};
 const close=()=>{overlay.hidden=true};
 function siren(){
  try{
   const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
   const ctx=new AC(),osc=ctx.createOscillator(),gain=ctx.createGain(),t=ctx.currentTime;
   osc.type='sawtooth';osc.frequency.setValueAtTime(140,t);
   osc.frequency.linearRampToValueAtTime(70,t+0.5);osc.frequency.linearRampToValueAtTime(140,t+1);osc.frequency.linearRampToValueAtTime(70,t+1.5);
   gain.gain.setValueAtTime(0.0001,t);gain.gain.exponentialRampToValueAtTime(0.25,t+0.05);gain.gain.exponentialRampToValueAtTime(0.0001,t+1.7);
   osc.connect(gain).connect(ctx.destination);osc.start(t);osc.stop(t+1.8);
   osc.onended=()=>ctx.close();
  }catch{}
 }
 function kickOut(){
  busy=true;close();
  window.NightOwlCloud?.leaveRoom?.();
  out.classList.remove('leaving');out.hidden=false;document.body.classList.add('shake');
  try{navigator.vibrate?.([200,100,200,100,400])}catch{}
  siren();
  setTimeout(()=>out.classList.add('leaving'),2700);
  setTimeout(()=>{out.hidden=true;out.classList.remove('leaving');document.body.classList.remove('shake');navigate('overview');busy=false},3200);
 }
 $('saharBtn').addEventListener('click',open);
 const love=$('loveScreen'), hearts=$('loveHearts'), burst=$('loveBurst');
 let loveTimer=null;
 const EMO=['❤️','💖','💗','💕','💘','💝'];
 const rnd=(a,b)=>a+Math.random()*(b-a);
 function heartbeat(){
  try{
   const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
   const ctx=new AC(),t0=ctx.currentTime;
   for(let i=0;i<4;i++)[0,0.22].forEach(off=>{
    const o=ctx.createOscillator(),g=ctx.createGain(),t=t0+i*0.95+off;
    o.type='sine';o.frequency.setValueAtTime(off?55:70,t);
    g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(0.5,t+0.03);g.gain.exponentialRampToValueAtTime(0.0001,t+0.2);
    o.connect(g).connect(ctx.destination);o.start(t);o.stop(t+0.25);
   });
   setTimeout(()=>ctx.close(),4500);
  }catch{}
 }
 function closeLove(){clearTimeout(loveTimer);love.classList.add('leaving');setTimeout(()=>{love.hidden=true;love.classList.remove('leaving');hearts.innerHTML='';burst.innerHTML='';busy=false},900)}
 function loveScreen(){
  busy=true;close();
  hearts.innerHTML=Array.from({length:42},()=>`<i class="heart-float" style="left:${rnd(0,100)}%;font-size:${rnd(16,46)}px;animation-duration:${rnd(5,10)}s;animation-delay:${-rnd(0,8)}s;--sway:${rnd(-70,70)}px">${EMO[Math.floor(Math.random()*EMO.length)]}</i>`).join('');
  burst.innerHTML=Array.from({length:26},(_,i)=>{const ang=i/26*Math.PI*2,r=rnd(140,320);return `<i class="heart-burst" style="--dx:${Math.cos(ang)*r}px;--dy:${Math.sin(ang)*r}px;animation-delay:${rnd(0,.25)}s">${EMO[i%EMO.length]}</i>`}).join('');
  love.hidden=false;
  try{navigator.vibrate?.([120,90,120,500,120,90,120])}catch{}
  heartbeat();
  loveTimer=setTimeout(closeLove,10000);
 }
 love.addEventListener('click',closeLove);
 /* "Do you love me ?" — No runs away from the pointer and Yes keeps growing */
 const qOverlay=$('loveQOverlay'),yesBtn=$('loveYes'),noBtn=$('loveNo');
 let yesScale=1,px=-999,py=-999,dodges=0,lastTrail=0;
 const qHearts=$('loveQHearts'),qCard=$('loveQCard'),hint=$('lqHint');
 const HINTS=['Be honest 😌','Hehe, nice try 😏','The No button is shy 🙈','Just say yes 🥺','You can\'t catch it 😂','Yes is getting bigger… 👀','Resistance is futile ❤️','Okay okay, just click Yes 💖'];
 const setHint=()=>{hint.textContent=HINTS[Math.min(dodges,HINTS.length-1)];hint.classList.remove('pop');void hint.offsetWidth;hint.classList.add('pop')};
 function sparks(x,y,n,spread){for(let i=0;i<n;i++){const s=document.createElement('i');s.className='lq-spark';s.textContent=['✦','♥','✧','💖'][i%4];const an=Math.random()*Math.PI*2,r=rnd(spread*.4,spread);s.style.cssText=`left:${x}px;top:${y}px;--dx:${Math.cos(an)*r}px;--dy:${Math.sin(an)*r}px`;qOverlay.append(s);setTimeout(()=>s.remove(),800)}}
 function openQuestion(){
  busy=true;yesScale=1;yesBtn.style.transform='';noBtn.classList.remove('run');noBtn.style.left=noBtn.style.top='';
  dodges=0;hint.textContent=HINTS[0];
  qHearts.innerHTML=Array.from({length:30},()=>`<i class="heart-float" style="left:${rnd(0,100)}%;font-size:${rnd(14,38)}px;animation-duration:${rnd(6,12)}s;animation-delay:${-rnd(0,10)}s;--sway:${rnd(-60,60)}px">${EMO[Math.floor(Math.random()*EMO.length)]}</i>`).join('');
  qOverlay.hidden=false;yesBtn.focus({preventScroll:true});
 }
 function dodge(){
  const old=noBtn.getBoundingClientRect();sparks(old.left+old.width/2,old.top+old.height/2,9,70);
  dodges++;setHint();qCard.classList.remove('shake');void qCard.offsetWidth;qCard.classList.add('shake');
  yesScale=Math.min(yesScale+0.35,6);yesBtn.style.transform=`scale(${yesScale})`;
  noBtn.classList.add('run');
  const pad=10,w=noBtn.offsetWidth,h=noBtn.offsetHeight;let x,y,tries=0;
  do{x=rnd(pad,Math.max(pad,innerWidth-w-pad));y=rnd(pad,Math.max(pad,innerHeight-h-pad));tries++}
  while(tries<15&&Math.hypot(x+w/2-px,y+h/2-py)<170);
  noBtn.style.left=x+'px';noBtn.style.top=y+'px';
 }
 qOverlay.addEventListener('pointermove',e=>{
  px=e.clientX;py=e.clientY;
  const now=performance.now();if(now-lastTrail>70){lastTrail=now;sparks(px,py,1,28)}
  if(!noBtn.classList.contains('run')&&!e.target.closest('#loveNo'))return;
  const r=noBtn.getBoundingClientRect();
  if(Math.hypot(px-(r.left+r.width/2),py-(r.top+r.height/2))<95)dodge();
 });
 ['pointerenter','pointerdown'].forEach(ev=>noBtn.addEventListener(ev,e=>{px=e.clientX;py=e.clientY;dodge()}));
 noBtn.addEventListener('touchstart',e=>{e.preventDefault();const t=e.touches[0];px=t.clientX;py=t.clientY;dodge()},{passive:false});
 noBtn.addEventListener('click',e=>{e.preventDefault();dodge()});
 yesBtn.addEventListener('click',()=>{qOverlay.hidden=true;qHearts.innerHTML='';qOverlay.querySelectorAll('.lq-spark').forEach(s=>s.remove());loveScreen()});
 const PASS='10/20', passOverlay=$('passOverlay'), passInput=$('passInput');
 const openPass=()=>{close();passInput.value='';passOverlay.hidden=false;setTimeout(()=>passInput.focus(),50)};
 const closePass=()=>{passOverlay.hidden=true};
 $('saharYes').addEventListener('click',openPass);
 $('passForm').addEventListener('submit',e=>{
  e.preventDefault();
  const ok=passInput.value.trim()===PASS;
  closePass();
  if(ok)openQuestion();else kickOut();
 });
 $('saharNo').addEventListener('click',kickOut);
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(!overlay.hidden)close();if(!passOverlay.hidden)closePass()}});
})();

/* ---- Landing page ---- */
(()=>{
 const landing=$('landing'),KEY='nightowl-entered';
 const enter=()=>{try{localStorage.setItem(KEY,'1')}catch{}landing.hidden=true;document.body.classList.remove('on-landing')};
 const show=()=>{landing.hidden=false;landing.scrollTop=0;document.body.classList.add('on-landing')};
 let entered=false;try{entered=!!localStorage.getItem(KEY)}catch{}
 if(entered)landing.hidden=true;else document.body.classList.add('on-landing');
 document.querySelectorAll('[data-enter]').forEach(b=>b.addEventListener('click',enter));
 document.querySelector('.sidebar .brand').addEventListener('click',e=>{e.preventDefault();show()});
 const els=landing.querySelectorAll('.reveal');
 if('IntersectionObserver'in window){const io=new IntersectionObserver(es=>es.forEach(x=>{if(x.isIntersecting){x.target.classList.add('in');io.unobserve(x.target)}}),{root:landing,threshold:.12});els.forEach(el=>io.observe(el))}
 else els.forEach(el=>el.classList.add('in'));
})();
