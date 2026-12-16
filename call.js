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
    m.hidden = !active; m.textContent = muted ? '🔇' : '🎙'; m.classList.toggle('off', muted);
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