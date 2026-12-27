const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const icon = window.icons.icon;
const api = window.cortaAPI || (() => {
  async function request(url, data) {
    const res = await fetch(url, data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const result = await res.json(); if (!res.ok) throw new Error(result.error || 'Não foi possível concluir a operação.'); return result;
  }
  return { isDesktop: false, demo: () => request('/api/demo'), openVideo: async () => { $('#file-input').click(); return null; }, preparePreview: id => request('/api/prepare-preview', { id }), analyze: (id, options) => request('/api/analyze', { id, options }), thumbnails: (id, count) => request('/api/thumbnails', { id, count }), mediaUrl: id => `/api/media/${id}`, posterUrl: id => `/api/poster/${id}`, thumbnailUrl: (id, index) => `/api/thumb/${id}/${index}`, export: (id, options) => request('/api/export', { id, options }), job: id => request(`/api/job/${id}`), download: id => { const a = document.createElement('a'); a.href = `/api/download/${id}`; a.download = ''; a.click(); }, reveal: id => { const a = document.createElement('a'); a.href = `/api/download/${id}`; a.download = ''; a.click(); } };
})();
const state = { meta: null, cuts: [], manual: [], waveform: [], thumbs: [], selection: null, fastRegions: [], current: 0, mode: 'result', zoom: 1, snap: true, playing: false, muted: false, history: [], future: [], loading: false, quality: 'high', padding: .08, options: { silence: true, speech: true, speechThreshold: .4, threshold: -35, minSilence: .5, padding: .08, fade: false, fadeThreshold: -28, fadeMin: .4, bass: false, bassThreshold: -34, bassMin: .4, fast: false, fastSpeed: 1.5, fastMin: .15, fastRegions: [] } };
const video = $('#video');
let toastTimer, analyzeTimer, drag = null, exportJob = null, exportTimer = null, importToken = 0, activeImportStream = null;
let timingCache = null, playbackFrame = 0, playbackUiAt = 0, playbackSkip = null;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const duration = () => state.meta?.duration || 24;
const format = (t, decimals = false) => { const n = Math.max(0, Number(t) || 0); const m = Math.floor(n / 60).toString().padStart(2, '0'); const s = Math.floor(n % 60).toString().padStart(2, '0'); return `${m}:${s}${decimals ? '.' + Math.floor((n % 1) * 100).toString().padStart(2, '0') : ''}`; };
const short = t => `${Math.max(0, t).toFixed(1).replace('.', ',')} s`;
const seconds = t => `${Math.max(0, t).toFixed(1).replace('.', ',')} s`;
const escapeHTML = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
function toast(message, error = false) { const el = $('#toast'); el.innerHTML = `${icon(error ? 'info' : 'circle-check', 17)}<span>${escapeHTML(message)}</span>`; el.classList.toggle('error', error); el.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => el.hidden = true, 4200); }
function status(message, loading = false) { $('#status-text').textContent = message; document.body.classList.toggle('loading', loading); }
function snapshot() { state.history.push(JSON.stringify({ cuts: state.cuts, manual: state.manual, fastRegions: state.fastRegions, fast: state.options.fast })); if (state.history.length > 50) state.history.shift(); state.future = []; renderHistory(); }
function restore(snapshot) { const s = JSON.parse(snapshot); state.cuts = s.cuts; state.manual = s.manual; state.fastRegions = s.fastRegions; state.options.fast = s.fast; syncToggles(); renderAll(); }
function undo() { if (!state.history.length) return; state.future.push(JSON.stringify({ cuts: state.cuts, manual: state.manual, fastRegions: state.fastRegions, fast: state.options.fast })); restore(state.history.pop()); }
function redo() { if (!state.future.length) return; state.history.push(JSON.stringify({ cuts: state.cuts, manual: state.manual, fastRegions: state.fastRegions, fast: state.options.fast })); restore(state.future.pop()); }
function renderHistory() { $('#undo').disabled = !state.history.length; $('#redo').disabled = !state.future.length; }
function allCuts() { return [...state.cuts, ...state.manual].sort((a,b) => a.start - b.start); }
function mergedCuts() { const ranges = allCuts().filter(c => c.enabled !== false).sort((a,b) => a.start - b.start); const out = []; for (const r of ranges) { const p = out[out.length - 1]; if (p && r.start <= p.end) p.end = Math.max(p.end, r.end); else out.push({ start: r.start, end: r.end }); } return out; }
function keepSegments(cuts = mergedCuts()) { let pos = 0; const kept = []; for (const r of cuts) { if (r.start > pos + .01) kept.push({ start: pos, end: r.start }); pos = Math.max(pos, r.end); } if (pos < duration() - .01) kept.push({ start: pos, end: duration() }); if (!state.options.fast) return kept.map(s => ({ ...s, speed: 1 })); const out = []; for (const s of kept) { const points = [s.start, s.end]; for (const r of state.fastRegions) { if (r.start > s.start && r.start < s.end) points.push(r.start); if (r.end > s.start && r.end < s.end) points.push(r.end); } const sorted = [...new Set(points)].sort((a,b) => a-b); for (let i=0;i<sorted.length-1;i++) { const a=sorted[i],b=sorted[i+1],r=state.fastRegions.find(r => (a+b)/2 >= r.start && (a+b)/2 < r.end); if (b-a>.01) out.push({ start:a,end:b,speed:r?.speed || 1 }); } } return out; }
function getTiming() {
  if (timingCache) return timingCache;
  const cuts = mergedCuts(), segments = keepSegments(cuts);
  timingCache = { cuts, segments, output: segments.reduce((n,s) => n + (s.end-s.start)/s.speed, 0) };
  return timingCache;
}
function outputDuration() { return getTiming().output; }
function mappedTime(t) { let n = 0; for (const s of getTiming().segments) { if (t < s.start) return n; if (t <= s.end) return n + (t-s.start)/s.speed; n += (s.end-s.start)/s.speed; } return n; }
function mappedOriginal(t) { let n = 0; for (const s of getTiming().segments) { const len = (s.end-s.start)/s.speed; if (t <= n+len) return s.start+(t-n)*s.speed; n += len; } return duration(); }
function speedAt(t) { return state.options.fast ? state.fastRegions.find(r => t >= r.start && t < r.end)?.speed || 1 : 1; }
function syncToggles() { $$('[data-toggle]').forEach(b => { const on = !!state.options[b.dataset.toggle]; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }); $('#active-count').textContent = `${['silence','fade','bass'].filter(k => state.options[k]).length} ativo${['silence','fade','bass'].filter(k => state.options[k]).length === 1 ? '' : 's'}`; $('#threshold').value = state.options.threshold; $('#threshold-value').textContent = `${state.options.threshold} dB`; $('#min-silence').value = state.options.minSilence; $('#fast-speed').value = state.options.fastSpeed; }
function renderCuts() {
  const list = allCuts(), timing = getTiming(), removed = timing.cuts.reduce((n,c) => n+c.end-c.start,0), total = timing.output, percent = duration() ? Math.round((1-total/duration())*100) : 0;
  $('#cut-count').textContent = list.length; $('#saved-time').textContent = `−${short(duration()-total)}`; $('#duration-original').textContent = format(duration()); $('#duration-final').textContent = format(total); $('#savings-percent').textContent = `${percent}% mais curto`;
  if (!list.length) { $('#cut-list').innerHTML = `<div class="empty-cuts">${icon('scissors',30)}<strong>${state.meta ? 'Nenhum corte detectado.' : 'Seu próximo corte começa aqui.'}</strong><p>${state.meta ? 'Ajuste a sensibilidade ou marque um trecho manualmente.' : 'Importe um vídeo e detecte as pausas automaticamente.'}</p></div>`; return; }
  $('#cut-list').innerHTML = list.map((c,i) => { const label = { silence: state.options.speech ? 'Sem fala' : 'Silêncio', fade:'Queda de volume', bass:'Queda de grave', manual:'Corte manual' }[c.type] || 'Silêncio'; const ico = { silence:'volume-x', fade:'trending-down', bass:'audio-lines', manual:'scissors' }[c.type] || 'volume-x'; return `<div class="cut-row ${c.enabled === false ? 'disabled' : ''}" data-cut="${c.id}" tabindex="0" role="button" aria-label="${label} ${i+1}, ${format(c.start)} a ${format(c.end)}"><span class="cut-icon ${c.type}">${icon(ico,16)}</span><div><strong>${label} ${String(i+1).padStart(2,'0')}</strong><small>${format(c.start,true)} – ${format(c.end,true)}</small></div><span class="cut-duration">${short(c.end-c.start)}</span><button class="cut-check ${c.enabled !== false ? 'checked' : ''}" data-check="${c.id}" title="${c.enabled !== false ? 'Manter este trecho' : 'Remover este trecho'}" aria-label="${c.enabled !== false ? 'Manter este trecho' : 'Remover este trecho'}">${icon('check',11)}</button></div>`; }).join('');
  $$('.cut-row').forEach(row => { row.addEventListener('click', e => { const c = list.find(c => c.id === row.dataset.cut); if (e.target.closest('[data-check]')) { snapshot(); c.enabled = c.enabled === false; renderAll(); return; } setMode('original'); seek(c.start); $$('.cut-row').forEach(r => r.classList.toggle('selected',r === row)); }); row.addEventListener('keydown', e => { if (e.key === 'Enter') row.click(); }); });
}
function waveformPath(values, scale = 1) {
  if (!values.length) return '';
  let max = .001;
  for (const value of values) max = Math.max(max, Number(value) || 0);
  const top = [], bottom = [];
  for (let i = 0; i < values.length; i++) {
    const x = values.length === 1 ? 0 : i / (values.length - 1) * 1000;
    const h = Math.max(1, Math.pow((Number(values[i]) || 0) / max, .7) * 27 * scale);
    top.push(`${x.toFixed(2)},${(32-h).toFixed(2)}`);
    bottom.push(`${x.toFixed(2)},${(32+h).toFixed(2)}`);
  }
  return `M${top.join(' L')} L${bottom.reverse().join(' L')} Z`;
}
function renderTimeline() {
  const d = duration(), inner = $('#timeline-inner'); inner.style.width = `${state.zoom*100}%`; state.timelineWidth = inner.clientWidth || 1; $('#zoom-label').textContent = `${Math.round(state.zoom*100)}%`;
  const steps = Math.max(4, Math.round(8*state.zoom)); $('#ruler').innerHTML = Array.from({length:steps+1},(_,i) => `<span style="left:${i/steps*100}%">${format(d*i/steps)}</span>`).join('');
  const list = allCuts().filter(c => c.enabled !== false); const overlays = list.map((c,i) => `<div class="cut-region ${c.type}" style="left:${c.start/d*100}%;width:${(c.end-c.start)/d*100}%"><span>${String(i+1).padStart(2,'0')}</span></div>`).join(''); $('#video-cuts').innerHTML = overlays; $('#audio-cuts').innerHTML = overlays;
  $('#fast-regions').innerHTML = state.options.fast ? state.fastRegions.map(r => `<div class="fast-region" style="left:${r.start/d*100}%;width:${(r.end-r.start)/d*100}%"><span>${String(r.speed).replace('.',',')}×</span></div>`).join('') : '';
  const values = state.waveform.length ? state.waveform : Array(220).fill(.02);
  $('#waveform').innerHTML = `<path class="waveform-shape" d="${waveformPath(values)}"></path><path class="waveform-core" d="${waveformPath(values,.52)}"></path><line class="waveform-center" x1="0" y1="32" x2="1000" y2="32"></line>`;
  renderSelection(); renderPlayhead();
}
function renderSelection() { const el = $('#selection-range'); el.hidden = !state.selection; if (state.selection) { const d=duration(); el.style.left = `${state.selection.start/d*100}%`; el.style.width = `${(state.selection.end-state.selection.start)/d*100}%`; $('#selection-duration').textContent = short(state.selection.end-state.selection.start); $('#selection-label').textContent = `${format(state.selection.start,true)} – ${format(state.selection.end,true)}`; } else $('#selection-label').textContent = 'Arraste para selecionar um trecho'; }
function setText(selector, value) { const el = $(selector); if (el.textContent !== value) el.textContent = value; }
function renderPlayhead() {
  const d = duration(), progress = clamp(state.current / d, 0, 1), width = state.timelineWidth || $('#timeline-inner').clientWidth || 1;
  $('#playhead').style.transform = `translate3d(${progress * width}px,0,0)`;
  setText('#playhead-time', format(state.current,true).slice(0,-1));
  const time = state.mode === 'result' ? mappedTime(state.current) : state.current;
  const total = state.mode === 'result' ? getTiming().output : d;
  setText('#current-time', format(time,true)); setText('#total-time', format(total,true));
}
function renderAll() { timingCache = null; syncToggles(); renderCuts(); renderTimeline(); renderHistory(); }
function setMode(mode) {
  state.mode=mode; $('#mode-original').classList.toggle('active',mode === 'original'); $('#mode-result').classList.toggle('active',mode === 'result');
  $('#preview-note').textContent = mode === 'result' ? 'Prévia do resultado • cortes removidos' : 'Prévia do original • todos os trechos';
  const speed = mode === 'result' ? speedAt(state.current) : 1;
  if (Number.isFinite(video.duration)) video.playbackRate = speed;
  setText('#preview-speed', `${String(speed).replace('.',',')}×`); renderPlayhead(); schedulePlayback();
}
function seek(t) { if (!state.meta) return; playbackSkip=null; state.current=clamp(t,0,duration()); if (Number.isFinite(video.duration) && Math.abs(video.currentTime-state.current)>.001) video.currentTime=state.current; renderPlayhead(); }
function cancelPlayback() { if (playbackFrame) cancelAnimationFrame(playbackFrame); playbackFrame = 0; }
function schedulePlayback() { if (state.playing && !video.paused && !video.ended && !playbackFrame) playbackFrame = requestAnimationFrame(playbackTick); }
function playbackTick(now) {
  playbackFrame = 0;
  if (!state.meta || !state.playing || video.paused || video.ended) { renderPlayhead(); return; }
  if (!video.seeking) {
    if (playbackSkip !== null) {
      if (video.currentTime >= playbackSkip-.005) playbackSkip = null;
      else { schedulePlayback(); return; }
    }
    const current = video.currentTime;
    if (state.mode === 'result') {
      const cut = getTiming().cuts.find(c => current >= c.start && current < c.end - .005);
      if (cut && cut.end > current) { playbackSkip = cut.end; state.current = cut.end; video.currentTime = cut.end; renderPlayhead(); schedulePlayback(); return; }
    }
    state.current = clamp(current,0,duration());
    const speed = state.mode === 'result' ? speedAt(state.current) : 1;
    if (Math.abs(video.playbackRate-speed)>.001) video.playbackRate = speed;
    setText('#preview-speed', `${String(speed).replace('.',',')}×`);
    if (now-playbackUiAt>50) { renderPlayhead(); playbackUiAt = now; }
  }
  schedulePlayback();
}
function setPlaying(playing) {
  state.playing=playing; $('#play').innerHTML=icon(playing?'pause':'play',19); $('#play').classList.toggle('playing',playing); $('#play').setAttribute('aria-label',playing?'Pausar':'Reproduzir'); $('#big-play').hidden=playing;
  if (playing) schedulePlayback(); else { cancelPlayback(); renderPlayhead(); }
}
async function play() {
  if (!state.meta) return;
  if (!video.paused) { video.pause(); return; }
  const metaId=state.meta.id;
  if (state.meta.needsProxy && !state.meta.previewReady) {
    if (state.preparingPreview) return;
    state.preparingPreview=true; status('Preparando prévia…',true);
    try {
      const result=await api.preparePreview(metaId);
      if (state.meta?.id!==metaId) return;
      state.meta={...state.meta,previewReady:true,previewUrl:result.url};
      video.src=result.url; video.preload='auto'; video.load(); seek(state.current);
      status('Prévia pronta');
    } catch(e) {
      toast('Não foi possível preparar a prévia deste formato. Tente exportar o original.',true); status('Não foi possível preparar a prévia');
    } finally {
      if (state.meta?.id===metaId) state.preparingPreview=false;
    }
    if (state.meta?.id!==metaId || !state.meta.previewReady) return;
  }
  if (state.current>=duration()-.05) seek(0);
  if (state.mode === 'result') { const cut = getTiming().cuts.find(c => state.current >= c.start && state.current < c.end - .005); if (cut) { seek(cut.end); playbackSkip = cut.end; } }
  const speed = state.mode === 'result' ? speedAt(state.current) : 1;
  if (Math.abs(video.playbackRate-speed)>.001) video.playbackRate = speed;
  setText('#preview-speed', `${String(speed).replace('.',',')}×`); video.preload='auto';
  video.play().then(schedulePlayback).catch(() => toast('Não foi possível reproduzir este vídeo. Tente importar novamente.',true));
}
function setZoom(z) { state.zoom=clamp(z,1,4); $('#zoom').value=state.zoom; renderTimeline(); }
function setSelection(a,b) { if (!state.meta) return; const start=clamp(Math.min(a,b),0,duration()),end=clamp(Math.max(a,b),0,duration()); if (end-start<.05) return; state.selection={start,end}; renderSelection(); }
function removeSelection() { if (!state.selection) return toast('Arraste na linha do tempo ou use I e O para selecionar um trecho.',true); snapshot(); state.manual.push({ ...state.selection, id:`manual-${Date.now()}`, type:'manual', enabled:true }); state.selection=null; renderAll(); toast('Trecho removido. Você pode restaurá-lo na lista.'); }
function applyFast() { if (!state.selection) return toast('Selecione um trecho na linha do tempo primeiro.',true); snapshot(); state.options.fast=true; const region={ ...state.selection, speed:state.options.fastSpeed }; state.fastRegions=state.fastRegions.filter(r => r.end<=region.start || r.start>=region.end); state.fastRegions.push(region); state.fastRegions.sort((a,b)=>a.start-b.start); syncToggles(); renderAll(); analyze(false); toast(`Ritmo rápido aplicado ao trecho (${String(region.speed).replace('.',',')}×).`); }
function restoreAll() { snapshot(); state.cuts.forEach(c=>c.enabled=false); state.manual.forEach(c=>c.enabled=false); renderAll(); toast('Todos os trechos foram restaurados no vídeo.'); }
async function analyze(notify=true) { if (!state.meta) return; if (state.loading) { state.reanalyze=true; return; } const metaId=state.meta.id; state.loading=true; $('#analyze-text').textContent='Analisando…'; $('#analyze').disabled=true; status('Analisando o áudio…',true); try { const result=await api.analyze(metaId,{...state.options,fastRegions:state.fastRegions}); if (state.meta?.id!==metaId) return; if (result.duration) state.meta={...state.meta,duration:result.duration}; const old=state.cuts; state.cuts=result.cuts.map(c=>{ const match=old.find(o=>o.type===c.type && Math.abs(o.start-c.start)<.15 && Math.abs(o.end-c.end)<.15); return match ? {...c,enabled:match.enabled} : c; }); state.waveform=result.waveform; renderAll(); status(`${state.cuts.length} cortes detectados • pronto para exportar`); if (notify) toast(result.noAudio ? 'Este vídeo não tem áudio. Você ainda pode fazer cortes manuais.' : `${state.cuts.length} cortes detectados. Revise na linha do tempo.`); } catch(e) { toast(e.message,true); status('Não foi possível analisar o áudio'); } finally { state.loading=false; $('#analyze-text').textContent='Detectar cortes'; $('#analyze').disabled=false; document.body.classList.remove('loading'); if (state.reanalyze) { state.reanalyze=false; setTimeout(()=>analyze(false),0); } } }
async function loadMeta(meta) {
  if (!meta) return;
  state.meta=meta; state.preparingPreview=false; state.loading=false; state.reanalyze=false; timingCache=null; playbackSkip=null;
  document.body.classList.toggle('demo-mode',!!meta.demo); state.cuts=[]; state.manual=[]; state.waveform=[]; state.fastRegions=[]; state.selection=null; state.history=[]; state.future=[];
  const start=meta.demo ? 6.4 : 0; state.current=start; state.mode='result'; state.timelineWidth=0;
  $('#file-name').textContent=meta.name; $('#clip-title').textContent=meta.name; $('#file-meta').textContent=`${Math.round(meta.duration)} s • ${meta.width} × ${meta.height} • ${Math.round(meta.fps)} fps`;
  $('#project-tag').hidden=!meta.demo; $('#demo-badge').hidden=!meta.demo; $('.video-bottom').hidden=!meta.demo; $('#quality-badge').textContent=`${meta.height}p`;
  const ratio=meta.width/meta.height; $('#aspect-badge').textContent=Math.abs(ratio-16/9)<.05?'16:9':Math.abs(ratio-9/16)<.05?'9:16':Math.abs(ratio-1)<.05?'1:1':`${meta.width}:${meta.height}`;
  $('#video-frame').style.aspectRatio=`${meta.width}/${meta.height}`;
  const posterUrl=api.isDesktop && meta.posterUrl ? meta.posterUrl : api.posterUrl(meta.id);
  video.onloadedmetadata=()=>{ if (state.meta?.id===meta.id) { seek(state.current); if (!state.loading) status(meta.demo ? 'Pronto para cortar' : 'Vídeo pronto • clique em Detectar cortes'); } };
  video.poster=posterUrl; video.src=api.isDesktop && meta.previewUrl ? meta.previewUrl : api.mediaUrl(meta.id);
  video.preload='metadata'; video.volume=.8; video.load(); setPlaying(false); setMode('result'); renderAll(); status(meta.demo ? 'Preparando demonstração…' : 'Vídeo pronto para prévia');
  if (video.readyState>=1) seek(state.current);
  if (meta.demo) await analyze(false); else status('Vídeo pronto • clique em Detectar cortes');

  const token=importToken, container=$('#thumbs'), cssUrl=String(posterUrl || '').replace(/\\/g,'\\\\').replace(/"/g,'\\"');
  container.replaceChildren();
  for (let index=0; index<8; index++) { const cell=document.createElement('div'); cell.className='thumb-cell'; cell.style.backgroundImage=`url("${cssUrl}")`; cell.style.backgroundSize='cover'; cell.style.backgroundPosition='center'; container.append(cell); }
  const loadThumbnails=()=>{
    if (token!==importToken) return;
    if (!video.paused) { video.addEventListener('pause',loadThumbnails,{once:true}); return; }
    api.thumbnails(meta.id,8).then(sprite=>{
      if (token!==importToken || !sprite) return;
      state.thumbs=sprite; container.replaceChildren();
      if (sprite.items) {
        sprite.items.forEach((entry,index)=>{ const img=document.createElement('img'); img.src=entry.url; img.alt=`Miniatura ${index+1}`; img.draggable=false; container.append(img); });
      } else {
        const count=sprite.count || 8, safeUrl=String(sprite.url || '').replace(/\\/g,'\\\\').replace(/"/g,'\\"');
        for (let index=0; index<count; index++) {
          const cell=document.createElement('div'); cell.className='thumb-cell';
          cell.style.backgroundImage=`url("${safeUrl}")`; cell.style.backgroundSize=`${count*100}% 100%`; cell.style.backgroundPosition=`${count===1?0:index/(count-1)*100}% 0`; container.append(cell);
        }
      }
    }).catch(()=>{});
  };
  setTimeout(loadThumbnails,300);
}
async function loadDemo() { try { importToken++; status('Carregando demonstração…',true); const meta=await api.demo(); await loadMeta(meta); } catch(e) { status('Importe um vídeo para começar'); toast(e.message,true); } }
async function openVideo() { if (api.isDesktop) { try { status('Importando vídeo…',true); const meta=await api.openVideo(); if (meta) { importToken++; await loadMeta(meta); } else status('Pronto para cortar'); } catch(e) { toast(e.message,true); status('Não foi possível importar o vídeo'); } } else $('#file-input').click(); }
async function importFileInChunks(file) {
  if (activeImportStream) await api.importStreamAbort(activeImportStream).catch(()=>{});
  const id=await api.importStreamStart(file.name); activeImportStream=id;
  try {
    if (file.stream) {
      const reader=file.stream().getReader();
      while (true) { const {done,value}=await reader.read(); if (done) break; await api.importStreamWrite(id,value); }
    } else {
      for (let start=0; start<file.size; start+=1024*1024) await api.importStreamWrite(id,await file.slice(start,start+1024*1024).arrayBuffer());
    }
    const meta=await api.importStreamFinish(id); activeImportStream=null; return meta;
  } catch(e) {
    if (activeImportStream===id) activeImportStream=null;
    await api.importStreamAbort(id).catch(()=>{}); throw e;
  }
}
async function upload(file) { if (!file) return; const token=++importToken; status('Importando vídeo…',true); try { let meta; if (api.isDesktop) { meta=await api.importDropped(file); if (!meta) meta=await importFileInChunks(file); } else { const res=await fetch('/api/import',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Filename':encodeURIComponent(file.name)},body:file}); meta=await res.json(); if (!res.ok) throw new Error(meta.error); } if (token!==importToken) return; await loadMeta(meta); if (token===importToken) toast('Vídeo importado. Tudo fica no seu computador.'); } catch(e) { if (token!==importToken) return; toast(e.message,true); status('Não foi possível importar o vídeo'); } }
function showModal(html) { $('#modal-content').innerHTML=html; $('#modal-backdrop').hidden=false; window.icons.hydrateIcons($('#modal-content')); $('#modal-close').focus(); }
function closeModal() { $('#modal-backdrop').hidden=true; }
function exportModal() { if (!state.meta) return toast('Importe um vídeo antes de exportar.',true); const total=outputDuration(); if (total<=0) return toast('Restaure pelo menos um trecho antes de exportar.',true); showModal(`<div class="modal-icon">${icon('arrow-up-right',23)}</div><h2 id="modal-title">Pronto para publicar?</h2><p>Seu vídeo será exportado em MP4, com os cortes aplicados. O original continua intacto.</p><div class="modal-summary"><div>Original<strong>${format(duration(),true)}</strong></div><div>Removido<strong>−${short(duration()-total)}</strong></div><div>Resultado<strong>${format(total,true)}</strong></div></div><label class="modal-label">Qualidade<select id="export-quality"><option value="high" ${state.quality==='high'?'selected':''}>Alta • H.264 / CRF 19</option><option value="fast" ${state.quality==='fast'?'selected':''}>Rápida • H.264 / CRF 23</option></select></label><div class="modal-label"><span>Resolução</span><span>${state.meta.width} × ${state.meta.height} • original</span></div><div class="modal-label"><span>Áudio</span><span>${state.meta.hasAudio?'AAC • 192 kbps':'Sem áudio'}</span></div><button class="button primary" id="confirm-export">${icon('download',18)} Exportar MP4</button>`); $('#confirm-export').onclick=exportNow; }
async function exportNow() { state.quality=$('#export-quality').value; const name=($('#project-name').value.trim() || 'corta-rapido').replace(/[<>:"/\\|?*]/g,'-')+'-cortado.mp4'; let output; if (api.isDesktop) { output=await api.saveDialog(name); if (!output) return; } showModal(`<div class="modal-icon">${icon('download',23)}</div><h2 id="modal-title">Exportando seu vídeo</h2><p>Os cortes estão sendo aplicados. Você pode deixar esta janela aberta.</p><div class="progress"><i id="export-progress"></i></div><div class="progress-text"><span id="export-message">Preparando exportação…</span><span id="export-percent">0%</span></div>`); try { const {jobId}=await api.export(state.meta.id,{cuts:state.cuts,manual:state.manual,fast:state.options.fast,fastRegions:state.fastRegions,quality:state.quality},output); exportJob=jobId; clearInterval(exportTimer); exportTimer=setInterval(async()=>{ try { const job=await api.job(jobId); $('#export-progress').style.width=`${job.percent}%`; $('#export-percent').textContent=`${job.percent}%`; $('#export-message').textContent=job.message; if (job.status==='done') { clearInterval(exportTimer); showModal(`<div class="modal-icon success-icon">${icon('circle-check',23)}</div><h2 id="modal-title">Seu vídeo está pronto!</h2><p>${escapeHTML(job.name)}<br>Os cortes foram aplicados e o original está intacto.</p><button class="button primary" id="download-result">${icon(api.isDesktop?'folder':'download',18)} ${api.isDesktop?'Abrir pasta':'Baixar vídeo'}</button>`); $('#download-result').onclick=()=>api.download(jobId); toast('Vídeo exportado com sucesso!'); } else if (job.status==='error') { clearInterval(exportTimer); showModal(`<div class="modal-icon">${icon('info',23)}</div><h2 id="modal-title">Não foi possível exportar</h2><p>${escapeHTML(job.message)}</p><button class="button primary" id="retry-export">Tentar novamente</button>`); $('#retry-export').onclick=exportModal; } } catch(e) { clearInterval(exportTimer); toast(e.message,true); } },450); } catch(e) { toast(e.message,true); closeModal(); } }
function help() { showModal(`<div class="modal-icon">${icon('keyboard',23)}</div><h2 id="modal-title">Corte no seu ritmo.</h2><p>Importe um vídeo, detecte as pausas e revise os cortes. Arraste na linha do tempo para selecionar um trecho.</p><div class="shortcut-list"><span>Reproduzir / pausar</span><kbd>Espaço</kbd><span>Marcar início / fim</span><kbd>I / O</kbd><span>Remover seleção</span><kbd>Delete</kbd><span>Desfazer / refazer</span><kbd>Ctrl + Z / Ctrl + Shift + Z</kbd><span>Zoom</span><kbd>+ / −</kbd><span>Limpar seleção</span><kbd>Esc</kbd></div><div class="help-note"><strong>Silêncio:</strong> detecta pausas por volume e voz com IA local (Silero). <strong>Queda de grave:</strong> acompanha frequências abaixo de 200 Hz. <strong>Cortes rápidos:</strong> detecta pausas menores e acelera somente a seleção. O app não transcreve fala nem envia vídeos para a nuvem.</div>`); }
function settings() { showModal(`<div class="modal-icon">${icon('settings',23)}</div><h2 id="modal-title">Ajustes de edição</h2><p>O editor mantém a resolução original e não altera seu arquivo de origem.</p><label class="modal-label">Margem dos cortes<select id="padding"><option value="0" ${state.padding===0?'selected':''}>Sem margem</option><option value="0.08" ${state.padding===.08?'selected':''}>0,08 s • recomendado</option><option value="0.15" ${state.padding===.15?'selected':''}>0,15 s</option><option value="0.25" ${state.padding===.25?'selected':''}>0,25 s</option></select></label><label class="modal-label">Qualidade de exportação<select id="settings-quality"><option value="high" ${state.quality==='high'?'selected':''}>Alta • H.264 / CRF 19</option><option value="fast" ${state.quality==='fast'?'selected':''}>Rápida • H.264 / CRF 23</option></select></label><label class="modal-label">Detectar voz (IA local)<input id="speech-toggle" type="checkbox" ${state.options.speech?'checked':''} style="accent-color:var(--orange);width:16px;height:16px"></label><div class="help-note">A margem evita cortes abruptos. A detecção de voz identifica trechos sem fala mesmo com música de fundo; desative para usar apenas volume. Tudo é processado localmente.</div><button class="button primary" id="save-settings">Salvar ajustes</button>`); $('#save-settings').onclick=()=>{state.padding=Number($('#padding').value);state.options.padding=state.padding;state.options.speech=$('#speech-toggle').checked;state.quality=$('#settings-quality').value;closeModal();analyze(false);toast('Ajustes salvos.');}; }
function initEvents() {
  $('#brand').onclick=e=>{e.preventDefault();toast('Corta Rápido • editor portátil de cortes.');}; $('#project-name').addEventListener('keydown',e=>{if(e.key==='Enter')e.target.blur();});
  $('#import-card').onclick=openVideo; $('#replace-file').onclick=openVideo; $('#nav-media').onclick=openVideo; $('#file-input').onchange=e=>upload(e.target.files[0]);
  ['dragenter','dragover'].forEach(name=>document.addEventListener(name,e=>{e.preventDefault();if(e.dataTransfer?.types.includes('Files'))$('#import-card').classList.add('dragover');})); document.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('#import-card').classList.remove('dragover');}); document.addEventListener('drop',e=>{e.preventDefault();$('#import-card').classList.remove('dragover');const file=e.dataTransfer?.files[0];if(file)upload(file);});
  $$('[data-toggle]').forEach(b=>b.onclick=()=>{const key=b.dataset.toggle;state.options[key]=!state.options[key];syncToggles();if(key!=='fast')analyze(false);else renderAll();});
  $('#threshold').oninput=e=>{state.options.threshold=Number(e.target.value);$('#threshold-value').textContent=`${e.target.value} dB`;clearTimeout(analyzeTimer);analyzeTimer=setTimeout(()=>analyze(false),350);}; $('#min-silence').onchange=e=>{state.options.minSilence=Number(e.target.value);analyze(false);}; $('#fast-speed').onchange=e=>{state.options.fastSpeed=Number(e.target.value);}; $('#mark-fast').onclick=applyFast; $('#analyze').onclick=()=>analyze(true);
  $('#mode-original').onclick=()=>setMode('original'); $('#mode-result').onclick=()=>setMode('result'); $('#play').onclick=play; $('#big-play').onclick=play; $('#previous').onclick=()=>seek(state.current-5); $('#next').onclick=()=>seek(state.current+5); $('#mute').onclick=()=>{state.muted=!state.muted;video.muted=state.muted;$('#mute').innerHTML=icon(state.muted?'volume-x':'volume-2',19);}; $('#volume').oninput=e=>{video.volume=Number(e.target.value);state.muted=video.volume===0;video.muted=state.muted;$('#mute').innerHTML=icon(state.muted?'volume-x':'volume-2',19);}; $('#fullscreen').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen?.();else $('#preview-stage').requestFullscreen?.();};
  video.addEventListener('play',()=>setPlaying(true)); video.addEventListener('playing',schedulePlayback); video.addEventListener('pause',()=>setPlaying(false)); video.addEventListener('ended',()=>{state.current=duration();setPlaying(false);}); video.addEventListener('seeked',()=>{state.current=video.currentTime;renderPlayhead();schedulePlayback();}); video.addEventListener('timeupdate',()=>{if(!state.playing){state.current=video.currentTime;renderPlayhead();}}); video.addEventListener('error',()=>{if(state.meta)toast('A prévia deste formato não pôde ser reproduzida. A exportação ainda pode funcionar.',true);});
  $('#undo').onclick=undo; $('#redo').onclick=redo; $('#remove-selection').onclick=removeSelection; $('#snap').onclick=()=>{state.snap=!state.snap;$('#snap').classList.toggle('active',state.snap);toast(state.snap?'Ajuste magnético ativado.':'Ajuste magnético desativado.');}; $('#zoom').oninput=e=>setZoom(Number(e.target.value)); $('#zoom-in').onclick=()=>setZoom(state.zoom+.25); $('#zoom-out').onclick=()=>setZoom(state.zoom-.25); $('#fit').onclick=()=>setZoom(1);
  const tracks=$('#timeline-tracks'); tracks.addEventListener('pointerdown',e=>{if(!state.meta)return;const rect=tracks.getBoundingClientRect();const at=x=>clamp((x-rect.left)/rect.width*duration(),0,duration());const handle=e.target.dataset.handle;if(handle&&state.selection){drag={handle,start:state.selection.start,end:state.selection.end,at};e.preventDefault();tracks.setPointerCapture(e.pointerId);return;}drag={start:at(e.clientX),x:e.clientX,at,moved:false};tracks.setPointerCapture(e.pointerId);}); tracks.addEventListener('pointermove',e=>{if(!drag)return;const t=drag.at(e.clientX);if(drag.handle){if(drag.handle==='start')setSelection(Math.min(t,drag.end-.05),drag.end);else setSelection(drag.start,Math.max(t,drag.start+.05));return;}if(Math.abs(e.clientX-drag.x)>5)drag.moved=true;if(drag.moved)setSelection(drag.start,t);}); tracks.addEventListener('pointerup',e=>{if(!drag)return;if(!drag.handle&&!drag.moved){state.selection=null;renderSelection();let t=drag.at(e.clientX);if(state.snap){const point=[0,duration(),...allCuts().flatMap(c=>[c.start,c.end])].find(p=>Math.abs(p-t)<.2);if(point!==undefined)t=point;}seek(t);}drag=null;}); tracks.addEventListener('pointercancel',()=>drag=null);
  $('#restore-all').onclick=restoreAll; $('#cuts-menu-button').onclick=()=>$('#cuts-menu').hidden=!$('#cuts-menu').hidden; $('#enable-all').onclick=()=>{snapshot();allCuts().forEach(c=>c.enabled=true);renderAll();$('#cuts-menu').hidden=true;}; $('#disable-all').onclick=()=>{restoreAll();$('#cuts-menu').hidden=true;}; $('#clear-manual').onclick=()=>{snapshot();state.manual=[];renderAll();$('#cuts-menu').hidden=true;}; document.addEventListener('click',e=>{if(!e.target.closest('.cuts-heading'))$('#cuts-menu').hidden=true;});
  $('#export-top').onclick=exportModal; $('#help-top').onclick=help; $('#nav-help').onclick=help; $('#nav-settings').onclick=settings; $('#nav-cuts').onclick=()=>{$('#left-panel').classList.toggle('open');}; $('#menu-toggle').onclick=()=>{$('#left-panel').classList.toggle('open');}; $('.preview-title').onclick=()=>{if(window.innerWidth<=680)$('#left-panel').classList.toggle('open');}; $('#modal-close').onclick=closeModal; $('#modal-backdrop').onclick=e=>{if(e.target===$('#modal-backdrop'))closeModal();};
  document.addEventListener('keydown',e=>{if(['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName))return;if(e.key==='Escape'){if(!$('#modal-backdrop').hidden)closeModal();else {state.selection=null;renderSelection();}return;}if(e.key===' '){e.preventDefault();play();}if(e.key.toLowerCase()==='i'){state.selection={start:state.current,end:state.selection?.end||Math.min(state.current+1,duration())};renderSelection();}if(e.key.toLowerCase()==='o'){state.selection={start:state.selection?.start||Math.max(0,state.current-1),end:state.current};if(state.selection.end<state.selection.start)[state.selection.start,state.selection.end]=[state.selection.end,state.selection.start];renderSelection();}if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();removeSelection();}if(e.ctrlKey&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();}if(e.key==='+'||e.key==='=')setZoom(state.zoom+.25);if(e.key==='-')setZoom(state.zoom-.25);if(e.key==='?')help();});
}
function sizePreview() { const stage=$('#preview-stage'), frame=$('#video-frame'); const ratio=state.meta ? state.meta.width/state.meta.height : 16/9; const width=Math.min(stage.clientWidth,stage.clientHeight*ratio); frame.style.width=`${Math.max(1,width)}px`; frame.style.height=`${Math.max(1,width/ratio)}px`; state.timelineWidth=$('#timeline-inner').clientWidth || state.timelineWidth || 1; renderPlayhead(); }
window.addEventListener('resize',sizePreview); new ResizeObserver(sizePreview).observe($('#preview-stage')); window.icons.hydrateIcons(); initEvents(); syncToggles(); renderTimeline(); sizePreview(); loadDemo();
