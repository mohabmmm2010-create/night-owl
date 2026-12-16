/* NightOwl immersive study room: scenes, dock, panels, invite link */
(() => {
  const $ = id => document.getElementById(id);
  const stage = $('roomStage'), ov = $('roomOverlay');
  if(!stage || !ov) return;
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