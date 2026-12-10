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
