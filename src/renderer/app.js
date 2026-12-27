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
const state = { meta: null, cuts: [], manual: [], waveform: [], thumbs: [], overlays: [], tracks: [], pan: false, speechRanges: [], selection: null, fastRegions: [], current: 0, mode: 'result', zoom: 1, snap: true, playing: false, muted: false, history: [], future: [], loading: false, quality: 'high', padding: .08, options: { silence: true, speech: true, speechThreshold: .4, threshold: -35, minSilence: .5, padding: .08, fade: false, fadeThreshold: -28, fadeMin: .4, bass: false, bassThreshold: -34, bassMin: .4, fast: false, fastSpeed: 1.5, fastMin: .15, fastRegions: [] } };
const video = $('#video');
let toastTimer, analyzeTimer, drag = null, exportJob = null, exportTimer = null, importToken = 0, activeImportStream = null;
let timingCache = null, playbackFrame = 0, playbackUiAt = 0, playbackSkip = null, overlayPreviewSignature = '', overlayPreviewTime = -1, overlayDraft = null, panDrag = null;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const numberOr = (value, fallback) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : fallback;
const duration = () => state.meta?.duration || 24;
const format = (t, decimals = false) => {
  const n = Math.max(0, Number(t) || 0);
  if (decimals) {
    const cents = Math.round(n * 100), m = Math.floor(cents / 6000), s = Math.floor((cents % 6000) / 100), fraction = cents % 100;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(fraction).padStart(2, '0')}`;
  }
  const m = Math.floor(n / 60).toString().padStart(2, '0'), s = Math.floor(n % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
};
const short = t => `${Math.max(0, t).toFixed(1).replace('.', ',')} s`;
const seconds = t => `${Math.max(0, t).toFixed(1).replace('.', ',')} s`;
const escapeHTML = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
function setTheme(light, persist = true) {
  document.body.classList.toggle('theme-light', light);
  document.documentElement.style.colorScheme = light ? 'light' : 'dark';
  const button = $('#theme-toggle');
  if (button) {
    button.innerHTML = icon(light ? 'moon' : 'sun', 18);
    button.setAttribute('aria-pressed', String(light));
    button.setAttribute('aria-label', light ? 'Alternar para tema escuro' : 'Alternar para tema branco clean');
    button.title = light ? 'Tema branco clean ativo' : 'Alternar para tema branco clean';
  }
  if (persist) { try { localStorage.setItem('corta-rapido-theme', light ? 'light' : 'dark'); } catch (_) {} }
}
function initTheme() {
  let saved = null; try { saved = localStorage.getItem('corta-rapido-theme'); } catch (_) {}
  setTheme(saved === 'light', false);
}
function toast(message, error = false) { const el = $('#toast'); el.innerHTML = `${icon(error ? 'info' : 'circle-check', 17)}<span>${escapeHTML(message)}</span>`; el.classList.toggle('error', error); el.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => el.hidden = true, 4200); }
function status(message, loading = false) { $('#status-text').textContent = message; document.body.classList.toggle('loading', loading); }
function historyState() { return { cuts: state.cuts, manual: state.manual, fastRegions: state.fastRegions, fast: state.options.fast, overlays: state.overlays, tracks: state.tracks, speechRanges: state.speechRanges }; }
function snapshot() { state.history.push(JSON.stringify(historyState())); if (state.history.length > 50) state.history.shift(); state.future = []; renderHistory(); }
function restore(snapshot) { const s = JSON.parse(snapshot); state.cuts = s.cuts; state.manual = s.manual; state.fastRegions = s.fastRegions; state.options.fast = s.fast; state.overlays = s.overlays || []; state.tracks = Array.isArray(s.tracks) ? s.tracks : []; state.speechRanges = s.speechRanges || []; overlayPreviewSignature = ''; syncToggles(); renderAll(); }
function undo() { if (!state.history.length) return; state.future.push(JSON.stringify(historyState())); restore(state.history.pop()); }
function redo() { if (!state.future.length) return; state.history.push(JSON.stringify(historyState())); restore(state.future.pop()); }
function renderHistory() { $('#undo').disabled = !state.history.length; $('#redo').disabled = !state.future.length; }
function allCuts() { return [...state.cuts, ...state.manual].sort((a,b) => a.start - b.start); }
function mergedCuts() { const effective = OverlayUtils.applyOverlayCutBehavior(allCuts(), state.overlays, state.speechRanges, duration()); const ranges = effective.filter(c => c.enabled !== false).sort((a,b) => a.start - b.start); const out = []; for (const r of ranges) { const p = out[out.length - 1]; if (p && r.start <= p.end) p.end = Math.max(p.end, r.end); else out.push({ start: r.start, end: r.end }); } return out; }
function effectiveCutsForExport() { return OverlayUtils.applyOverlayCutBehavior([...state.cuts, ...state.manual], state.overlays, state.speechRanges, duration()); }
function exportableOverlays() {
  return orderedOverlays().flatMap(overlay => {
    if (overlay.enabled === false) return [];
    const { src, ...config } = overlay;
    return OverlayUtils.overlayIntervals(overlay, state.speechRanges, duration()).map(interval => ({ ...config, start: interval.start, end: interval.end }));
  });
}
function createTrackObject() { return { id: `track-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: `Imagem ${state.tracks.length + 1}`, hidden: false }; }
function normalizeTracks() {
  if (!Array.isArray(state.tracks)) state.tracks = [];
  const known = new Set(state.tracks.map(track => track.id));
  for (const overlay of state.overlays) {
    if (!overlay.trackId || !known.has(overlay.trackId)) {
      const track = createTrackObject();
      state.tracks.push(track); overlay.trackId = track.id; known.add(track.id);
    }
  }
}
// Layer order for preview and export: bottom lane first, so the top lane is
// composited last and stays visible on top of the ones below.
function orderedOverlays() { normalizeTracks(); return OverlayUtils.orderedOverlays(state.overlays, state.tracks); }
function resolveTrackSelection(value) {
  normalizeTracks();
  const track = state.tracks.find(item => item.id === value);
  if (track) return track.id;
  const created = createTrackObject();
  state.tracks.push(created);
  return created.id;
}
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
  const list = allCuts(), effective = OverlayUtils.applyOverlayCutBehavior(list, state.overlays, state.speechRanges, duration()), timing = getTiming(), removed = timing.cuts.reduce((n,c) => n+c.end-c.start,0), total = timing.output, percent = duration() ? Math.round((1-total/duration())*100) : 0;
  $('#cut-count').textContent = list.length; $('#saved-time').textContent = `−${short(duration()-total)}`; $('#duration-original').textContent = format(duration()); $('#duration-final').textContent = format(total); $('#savings-percent').textContent = `${percent}% mais curto`;
  if (!list.length) { $('#cut-list').innerHTML = `<div class="empty-cuts">${icon('scissors',30)}<strong>${state.meta ? 'Nenhum corte detectado.' : 'Seu próximo corte começa aqui.'}</strong><p>${state.meta ? 'Ajuste a sensibilidade ou marque um trecho manualmente.' : 'Importe um vídeo e detecte as pausas automaticamente.'}</p></div>`; return; }
  $('#cut-list').innerHTML = list.map((c,i) => { const label = { silence: state.options.speech ? 'Sem fala' : 'Silêncio', fade:'Queda de volume', bass:'Queda de grave', manual:'Corte manual' }[c.type] || 'Silêncio'; const ico = { silence:'volume-x', fade:'trending-down', bass:'audio-lines', manual:'scissors' }[c.type] || 'volume-x'; const held = effective.some(item => item.heldByOverlay && item.id === c.id), adjusted = state.overlays.some(overlay => { const interval = OverlayUtils.overlayInterval(overlay, state.speechRanges, duration()); return interval && overlay.cutBehavior !== 'keep' && OverlayUtils.overlaps(c, interval); }), stateLabel = held ? ' • mantido pela imagem' : adjusted ? ' • ajustado pela imagem' : ''; return `<div class="cut-row ${c.enabled === false || held ? 'disabled' : ''}${adjusted ? ' overlay-adjusted' : ''}" data-cut="${c.id}" tabindex="0" role="button" aria-label="${label} ${i+1}, ${format(c.start)} a ${format(c.end)}"><span class="cut-icon ${c.type}">${icon(ico,16)}</span><div><strong>${label} ${String(i+1).padStart(2,'0')}${stateLabel}</strong><small>${format(c.start,true)} – ${format(c.end,true)}</small></div><span class="cut-duration">${short(c.end-c.start)}</span><button class="cut-check ${c.enabled !== false ? 'checked' : ''}" data-check="${c.id}" title="${c.enabled !== false ? 'Manter este trecho' : 'Remover este trecho'}" aria-label="${c.enabled !== false ? 'Manter este trecho' : 'Remover este trecho'}">${icon('check',11)}</button></div>`; }).join('');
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
  normalizeTracks();
  const d = duration(), inner = $('#timeline-inner'); inner.style.width = `${state.zoom*100}%`; state.timelineWidth = inner.clientWidth || 1; $('#zoom-label').textContent = `${Math.round(state.zoom*100)}%`;
  const steps = Math.max(4, Math.round(8*state.zoom)); $('#ruler').innerHTML = Array.from({length:steps+1},(_,i) => `<span style="left:${i/steps*100}%">${format(d*i/steps)}</span>`).join('');
  const raw = allCuts(), heldIds = new Set(OverlayUtils.applyOverlayCutBehavior(raw, state.overlays, state.speechRanges, d).filter(c => c.heldByOverlay).map(c => c.id));
  const overlays = raw.map((c,i) => { const off = c.enabled === false || heldIds.has(c.id); return `<div class="cut-region ${c.type || ''}${off ? ' held' : ''}" data-cut-id="${c.id}" style="left:${c.start/d*100}%;width:${(c.end-c.start)/d*100}%"><span>${off ? '✦' : String(i+1).padStart(2,'0')}</span><i class="cut-edge left" data-edge="left"></i><i class="cut-edge right" data-edge="right"></i></div>`; }).join(''); $('#video-cuts').innerHTML = overlays; $('#audio-cuts').innerHTML = overlays;
  $('#fast-regions').innerHTML = state.options.fast ? state.fastRegions.map(r => `<div class="fast-region" style="left:${r.start/d*100}%;width:${(r.end-r.start)/d*100}%"><span>${String(r.speed).replace('.',',')}×</span></div>`).join('') : '';
  $('#overlay-regions').innerHTML = state.overlays.filter(o => o.enabled !== false).map(o => { const interval = OverlayUtils.overlayInterval(o, state.speechRanges, d); if (!interval) return ''; return `<div class="overlay-region" style="left:${interval.start/d*100}%;width:${(interval.end-interval.start)/d*100}%" title="${escapeHTML(o.name || o.phrase || 'Imagem')}"><span>${escapeHTML(o.emoji || '✦')}</span></div>`; }).join('');
  const values = state.waveform.length ? state.waveform : Array(220).fill(.02);
  $('#waveform').innerHTML = `<path class="waveform-shape" d="${waveformPath(values)}"></path><path class="waveform-core" d="${waveformPath(values,.52)}"></path><line class="waveform-center" x1="0" y1="32" x2="1000" y2="32"></line>`;
  renderImageTracks(); renderTrackLabels();
  renderSelection(); renderPlayhead();
}
function renderImageTracks() {
  const container = $('#image-tracks'); if (!container) return;
  const d = duration();
  const lanes = state.tracks.map(track => {
    const clips = state.overlays.filter(o => o.trackId === track.id).flatMap(o => laneClips(o, d).map(clip => imageClipHTML(o, clip))).join('');
    return `<div class="image-track${track.hidden ? ' track-hidden' : ''}" data-track-id="${track.id}">${clips || '<span class="lane-hint">Faixa vazia — arraste um clipe para cá</span>'}</div>`;
  });
  container.innerHTML = lanes.join('') || '<div class="image-track"><span class="lane-hint">Adicione uma imagem em Falas & emojis para criar a primeira faixa</span></div>';
}
function imageClipHTML(overlay, clip) {
  const d = duration(), label = overlay.name || overlay.phrase || 'Imagem';
  const thumb = overlay.src ? `<img src="${escapeHTML(overlay.src)}" alt="" draggable="false">` : `<b>${escapeHTML(overlay.emoji || '✦')}</b>`;
  return `<div class="image-clip${clip.locked ? ' locked' : ''}" data-overlay-id="${overlay.id}" data-kind="${clip.kind}" data-speech-index="${clip.index ?? -1}" data-start="${clip.start}" data-end="${clip.end}" style="left:${clip.start/d*100}%;width:${Math.max(.4,(clip.end-clip.start)/d*100)}%" title="${escapeHTML(label)} • ${format(clip.start,true)}–${format(clip.end,true)}${clip.locked ? ' • desligue “todos os trechos” para mover individualmente' : ''}">${thumb}<span class="clip-label">${escapeHTML(label)}</span><i class="clip-edge left" data-edge="left"></i><i class="clip-edge right" data-edge="right"></i></div>`;
}
// Per-lane clip model: keeps manual and speech intervals identified so a drag
// edits the right fields. `speechAll` clones are locked to their speech range.
function laneClips(overlay, d) {
  if (overlay.enabled === false) return [];
  const trigger = ['manual', 'speech', 'both'].includes(overlay.trigger) ? overlay.trigger : 'manual';
  const clips = [];
  if (trigger === 'manual' || trigger === 'both') {
    const manual = OverlayUtils.manualInterval(overlay, d);
    if (manual) clips.push({ ...manual, kind: 'manual' });
  }
  if (trigger === 'speech' || trigger === 'both') {
    const source = overlay.speechAll ? state.speechRanges.map((_, index) => index) : [Number(overlay.speechSegment) || 0];
    for (const index of source) {
      const interval = OverlayUtils.overlayIntervals({ ...overlay, trigger: 'speech', speechAll: false, speechSegment: index }, state.speechRanges, d)[0];
      if (interval) clips.push({ ...interval, kind: 'speech', index, locked: !!overlay.speechAll });
    }
  }
  return clips;
}
function renderTrackLabels() {
  const container = $('#track-labels-extra'); if (!container) return;
  container.innerHTML = state.tracks.map((track, index) => `<div class="image-track-label${track.hidden ? ' track-hidden' : ''}"><button class="icon-button" data-track-eye="${track.id}" title="${track.hidden ? 'Mostrar camada' : 'Ocultar camada no vídeo'}" aria-label="${track.hidden ? 'Mostrar camada' : 'Ocultar camada no vídeo'}">${icon(track.hidden ? 'eye-off' : 'eye', 13)}</button><span class="track-name" data-track-rename="${track.id}" title="Clique duas vezes para renomear">${escapeHTML(track.name)}</span><button class="icon-button" data-track-up="${track.id}" title="Mover camada para cima" aria-label="Mover camada para cima" ${index === 0 ? 'disabled' : ''}>${icon('arrow-up', 13)}</button><button class="icon-button" data-track-down="${track.id}" title="Mover camada para baixo" aria-label="Mover camada para baixo" ${index === state.tracks.length - 1 ? 'disabled' : ''}>${icon('arrow-down', 13)}</button><button class="icon-button" data-track-delete="${track.id}" title="Excluir faixa vazia" aria-label="Excluir faixa" ${state.overlays.some(o => o.trackId === track.id) ? '' : ''}>${icon('trash', 13)}</button></div>`).join('');
}
function trackAction(action, id) {
  normalizeTracks();
  const index = state.tracks.findIndex(track => track.id === id);
  if (index < 0) return;
  const track = state.tracks[index];
  if (action === 'eye') { track.hidden = !track.hidden; snapshot(); renderAll(); return; }
  if (action === 'up' && index > 0) { [state.tracks[index - 1], state.tracks[index]] = [state.tracks[index], state.tracks[index - 1]]; snapshot(); renderAll(); return; }
  if (action === 'down' && index < state.tracks.length - 1) { [state.tracks[index + 1], state.tracks[index]] = [state.tracks[index], state.tracks[index + 1]]; snapshot(); renderAll(); return; }
  if (action === 'delete') {
    if (state.overlays.some(o => o.trackId === track.id)) return toast('Mova ou exclua as imagens desta faixa antes de removê-la.', true);
    state.tracks.splice(index, 1); snapshot(); renderAll();
  }
}
function snapPoints() { return [0, duration(), state.current, ...allCuts().flatMap(c => [c.start, c.end]), ...state.speechRanges.flatMap(r => [r.start, r.end])]; }
function revealTimelineTracks() {
  const viewport = $('#timeline-viewport'), inner = $('#timeline-inner');
  if (!viewport || !inner) return;
  if (inner.getBoundingClientRect().height > viewport.clientHeight + 2) requestAnimationFrame(() => { const lanes = $$('#image-tracks .image-track'); const target = lanes[lanes.length - 1]; if (target) target.scrollIntoView({ block: 'nearest' }); });
}
function addImageTrack() {
  normalizeTracks();
  state.tracks.push(createTrackObject());
  snapshot(); renderAll(); revealTimelineTracks();
  toast('Nova faixa de imagem criada. Arraste clipes para ela para montar camadas.');
}
function snapTime(t) { if (!state.snap) return t; const point = snapPoints().find(p => Math.abs(p - t) < .2); return point === undefined ? t : point; }
function timeAtX(x) { const rect = $('#timeline-inner').getBoundingClientRect(); return clamp((x - rect.left) / Math.max(1, rect.width) * duration(), 0, duration()); }
function nearestSpeechIndex(t) {
  let best = -1, dist = Infinity;
  state.speechRanges.forEach((range, index) => { const d = Math.abs(range.start - t) + Math.abs(range.end - t); if (d < dist) { dist = d; best = index; } });
  return best;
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
  renderOverlayPreview();
}
function renderAll() { timingCache = null; syncToggles(); renderCuts(); renderTimeline(); renderHistory(); overlayPreviewSignature = ''; renderOverlayPreview(); }
function setMode(mode) {
  state.mode=mode; $('#mode-original').classList.toggle('active',mode === 'original'); $('#mode-result').classList.toggle('active',mode === 'result');
  $('#preview-note').textContent = mode === 'result' ? 'Prévia do resultado • cortes removidos' : 'Prévia do original • todos os trechos';
  const speed = mode === 'result' ? speedAt(state.current) : 1;
  if (Number.isFinite(video.duration)) video.playbackRate = speed;
  setText('#preview-speed', `${String(speed).replace('.',',')}×`); renderPlayhead(); schedulePlayback();
}
function seek(t) { if (!state.meta) return; playbackSkip=null; overlayPreviewSignature=''; overlayPreviewTime=-1; state.current=clamp(t,0,duration()); if (Number.isFinite(video.duration) && Math.abs(video.currentTime-state.current)>.001) video.currentTime=state.current; renderPlayhead(); }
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
      if (cut && cut.end > current) { playbackSkip = cut.end; overlayPreviewSignature=''; overlayPreviewTime=-1; state.current = cut.end; video.currentTime = cut.end; renderPlayhead(); schedulePlayback(); return; }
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
function setZoom(z) { state.zoom=Math.round(clamp(z,.5,8)*100)/100; $('#zoom').value=state.zoom; renderTimeline(); }
function setSelection(a,b) { if (!state.meta) return; const start=clamp(Math.min(a,b),0,duration()),end=clamp(Math.max(a,b),0,duration()); if (end-start<.05) return; state.selection={start,end}; renderSelection(); }
function removeSelection() { if (!state.selection) return toast('Arraste na linha do tempo ou use I e O para selecionar um trecho.',true); snapshot(); state.manual.push({ ...state.selection, id:`manual-${Date.now()}`, type:'manual', enabled:true }); state.selection=null; renderAll(); toast('Trecho removido. Você pode restaurá-lo na lista.'); }
function applyFast() { if (!state.selection) return toast('Selecione um trecho na linha do tempo primeiro.',true); snapshot(); state.options.fast=true; const region={ ...state.selection, speed:state.options.fastSpeed }; state.fastRegions=state.fastRegions.filter(r => r.end<=region.start || r.start>=region.end); state.fastRegions.push(region); state.fastRegions.sort((a,b)=>a.start-b.start); syncToggles(); renderAll(); analyze(false); toast(`Ritmo rápido aplicado ao trecho (${String(region.speed).replace('.',',')}×).`); }
function restoreAll() { snapshot(); state.cuts.forEach(c=>c.enabled=false); state.manual.forEach(c=>c.enabled=false); renderAll(); toast('Todos os trechos foram restaurados no vídeo.'); }
async function analyze(notify=true) { if (!state.meta) return; if (state.loading) { state.reanalyze=true; return; } const metaId=state.meta.id; state.loading=true; $('#analyze-text').textContent='Analisando…'; $('#analyze').disabled=true; status('Analisando o áudio…',true); try { const result=await api.analyze(metaId,{...state.options,fastRegions:state.fastRegions}); if (state.meta?.id!==metaId) return; if (result.duration) state.meta={...state.meta,duration:result.duration}; const old=state.cuts; state.cuts=result.cuts.map(c=>{ const match=old.find(o=>o.type===c.type && Math.abs(o.start-c.start)<.15 && Math.abs(o.end-c.end)<.15); return match ? {...c,enabled:match.enabled} : c; }); state.waveform=result.waveform; state.speechRanges=result.speechRanges||[]; renderAll(); status(`${state.cuts.length} cortes detectados • pronto para exportar`); if (notify) toast(result.noAudio ? 'Este vídeo não tem áudio. Você ainda pode fazer cortes manuais.' : `${state.cuts.length} cortes detectados. Revise na linha do tempo.`); } catch(e) { toast(e.message,true); status('Não foi possível analisar o áudio'); } finally { state.loading=false; $('#analyze-text').textContent='Detectar cortes'; $('#analyze').disabled=false; document.body.classList.remove('loading'); if (state.reanalyze) { state.reanalyze=false; setTimeout(()=>analyze(false),0); } } }
async function loadMeta(meta) {
  if (!meta) return;
  state.meta=meta; state.preparingPreview=false; state.loading=false; state.reanalyze=false; timingCache=null; playbackSkip=null; overlayPreviewSignature='';
  document.body.classList.toggle('demo-mode',!!meta.demo); state.cuts=[]; state.manual=[]; state.waveform=[]; state.overlays=[]; state.tracks=[]; state.speechRanges=[]; state.fastRegions=[]; state.selection=null; state.history=[]; state.future=[];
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
function showModal(html, wide = false) { $('#modal').classList.toggle('overlay-modal',wide); $('#modal-content').innerHTML=html; $('#modal-backdrop').hidden=false; window.icons.hydrateIcons($('#modal-content')); $('#modal-close').focus(); }
function closeModal() { $('#modal-backdrop').hidden=true; $('#modal').classList.remove('overlay-modal'); overlayDraft=null; }
function exportModal() { if (!state.meta) return toast('Importe um vídeo antes de exportar.',true); const total=outputDuration(); if (total<=0) return toast('Restaure pelo menos um trecho antes de exportar.',true); showModal(`<div class="modal-icon">${icon('arrow-up-right',23)}</div><h2 id="modal-title">Pronto para publicar?</h2><p>Seu vídeo será exportado em MP4, com os cortes e overlays aplicados. O original continua intacto.</p><div class="modal-summary"><div>Original<strong>${format(duration(),true)}</strong></div><div>Removido<strong>−${short(duration()-total)}</strong></div><div>Resultado<strong>${format(total,true)}</strong></div></div><label class="modal-label">Qualidade<select id="export-quality"><option value="high" ${state.quality==='high'?'selected':''}>Alta • H.264 / CRF 19</option><option value="fast" ${state.quality==='fast'?'selected':''}>Rápida • H.264 / CRF 23</option></select></label><div class="modal-label"><span>Resolução</span><span>${state.meta.width} × ${state.meta.height} • original</span></div><div class="modal-label"><span>Áudio</span><span>${state.meta.hasAudio?'AAC • 192 kbps':'Sem áudio'}</span></div><button class="button primary" id="confirm-export">${icon('download',18)} Exportar MP4</button>`); $('#confirm-export').onclick=exportNow; }
async function exportNow() { state.quality=$('#export-quality').value; const name=($('#project-name').value.trim() || 'corta-rapido').replace(/[<>:"/\\|?*]/g,'-')+'-cortado.mp4'; let output; if (api.isDesktop) { output=await api.saveDialog(name); if (!output) return; } showModal(`<div class="modal-icon">${icon('download',23)}</div><h2 id="modal-title">Exportando seu vídeo</h2><p>Os cortes e os overlays estão sendo aplicados. Você pode deixar esta janela aberta.</p><div class="progress"><i id="export-progress"></i></div><div class="progress-text"><span id="export-message">Preparando exportação…</span><span id="export-percent">0%</span></div>`); try { const {jobId}=await api.export(state.meta.id,{cuts:effectiveCutsForExport(),manual:[],overlays:exportableOverlays(),fast:state.options.fast,fastRegions:state.fastRegions,quality:state.quality},output); exportJob=jobId; clearInterval(exportTimer); exportTimer=setInterval(async()=>{ try { const job=await api.job(jobId); $('#export-progress').style.width=`${job.percent}%`; $('#export-percent').textContent=`${job.percent}%`; $('#export-message').textContent=job.message; if (job.status==='done') { clearInterval(exportTimer); showModal(`<div class="modal-icon success-icon">${icon('circle-check',23)}</div><h2 id="modal-title">Seu vídeo está pronto!</h2><p>${escapeHTML(job.name)}<br>Os cortes e overlays foram aplicados e o original está intacto.</p><button class="button primary" id="download-result">${icon(api.isDesktop?'folder':'download',18)} ${api.isDesktop?'Abrir pasta':'Baixar vídeo'}</button>`); $('#download-result').onclick=()=>api.download(jobId); toast('Vídeo exportado com sucesso!'); } else if (job.status==='error') { clearInterval(exportTimer); showModal(`<div class="modal-icon">${icon('info',23)}</div><h2 id="modal-title">Não foi possível exportar</h2><p>${escapeHTML(job.message)}</p><button class="button primary" id="retry-export">Tentar novamente</button>`); $('#retry-export').onclick=exportModal; } } catch(e) { clearInterval(exportTimer); toast(e.message,true); } },450); } catch(e) { toast(e.message,true); closeModal(); } }
function help() { showModal(`<div class="modal-icon">${icon('keyboard',23)}</div><h2 id="modal-title">Corte no seu ritmo.</h2><p>Importe um vídeo, detecte as pausas e revise os cortes. Arraste na linha do tempo para selecionar um trecho.</p><div class="shortcut-list"><span>Reproduzir / pausar</span><kbd>Espaço</kbd><span>Marcar início / fim</span><kbd>I / O</kbd><span>Remover seleção</span><kbd>Delete</kbd><span>Desfazer / refazer</span><kbd>Ctrl + Z / Ctrl + Shift + Z</kbd><span>Zoom da linha do tempo</span><kbd>Ctrl + roda / + / −</kbd><span>Mover clipes e cortes</span><kbd>arrastar</kbd><span>Navegar com a mão</span><kbd>botão da mão</kbd><span>Limpar seleção</span><kbd>Esc</kbd></div><div class="help-note"><strong>Silêncio:</strong> detecta pausas por volume e voz com IA local (Silero). <strong>Queda de grave:</strong> acompanha frequências abaixo de 200 Hz. <strong>Cortes rápidos:</strong> detecta pausas menores e acelera somente a seleção. <strong>Falas & emojis:</strong> use tempo manual, fala detectada ou ambos; as palavras exatas não são transcritas. O app não envia vídeos para a nuvem.</div>`); }
function settings() { showModal(`<div class="modal-icon">${icon('settings',23)}</div><h2 id="modal-title">Ajustes de edição</h2><p>O editor mantém a resolução original e não altera seu arquivo de origem.</p><label class="modal-label">Margem dos cortes<select id="padding"><option value="0" ${state.padding===0?'selected':''}>Sem margem</option><option value="0.08" ${state.padding===.08?'selected':''}>0,08 s • recomendado</option><option value="0.15" ${state.padding===.15?'selected':''}>0,15 s</option><option value="0.25" ${state.padding===.25?'selected':''}>0,25 s</option></select></label><label class="modal-label">Qualidade de exportação<select id="settings-quality"><option value="high" ${state.quality==='high'?'selected':''}>Alta • H.264 / CRF 19</option><option value="fast" ${state.quality==='fast'?'selected':''}>Rápida • H.264 / CRF 23</option></select></label><label class="modal-label">Tema<select id="settings-theme"><option value="dark">Escuro minimalista</option><option value="light">Branco clean</option></select></label><label class="modal-label">Detectar voz (IA local)<input id="speech-toggle" type="checkbox" ${state.options.speech?'checked':''} style="accent-color:var(--orange);width:16px;height:16px"></label><div class="help-note">A margem evita cortes abruptos. A detecção de voz identifica trechos sem fala mesmo com música de fundo; desative para usar apenas volume. Tudo é processado localmente.</div><button class="button primary" id="save-settings">Salvar ajustes</button>`); $('#settings-theme').value=document.body.classList.contains('theme-light')?'light':'dark'; $('#save-settings').onclick=()=>{setTheme($('#settings-theme').value==='light');state.padding=Number($('#padding').value);state.options.padding=state.padding;state.options.speech=$('#speech-toggle').checked;state.quality=$('#settings-quality').value;closeModal();analyze(false);toast('Ajustes salvos.');}; }
function renderOverlayPreview() {
  const layer = $('#overlay-layer'); if (!layer) return;
  const active = OverlayUtils.activeOverlays(orderedOverlays(), state.speechRanges, state.current, duration());
  const signature = active.map(overlay => [overlay.id, overlay.interval.start, overlay.interval.end, overlay.src, overlay.x, overlay.y, overlay.size, overlay.rotation, overlay.opacity, overlay.animation, overlay.animationDuration].join(':')).join('|');
  const pausedSeek = !state.playing && Math.abs(state.current - overlayPreviewTime) > .001;
  // Rebuild when visibility or appearance changes. While playing, keep the
  // same DOM node so its CSS animation is not restarted on every frame.
  if (signature === overlayPreviewSignature && layer.childElementCount === active.length && !pausedSeek) return;
  overlayPreviewSignature = signature; overlayPreviewTime = state.current; layer.replaceChildren();
  active.forEach(overlay => {
    const interval = overlay.interval, element = document.createElement('div'), content = document.createElement('div'), image = document.createElement('img');
    const x = clamp(numberOr(overlay.x, 50), 0, 100), y = clamp(numberOr(overlay.y, 60), 0, 100), size = clamp(numberOr(overlay.size, 25), 1, 90);
    element.className = 'preview-overlay'; element.dataset.overlayId = overlay.id || '';
    // translate percentages are relative to the overlay itself. This matches
    // FFmpeg's (main_w-overlay_w)*x/100 positioning, including at the edges.
    element.style.left = `${x}%`; element.style.top = `${y}%`;
    element.style.width = `${size}%`;
    element.style.opacity = String(clamp(numberOr(overlay.opacity, 1), .05, 1));
    element.style.transform = `translate(${-x}%,${-y}%) rotate(${numberOr(overlay.rotation, 0)}deg)`;
    const animation = ['zoom', 'pop', 'fade', 'slide'].includes(overlay.animation) ? overlay.animation : 'none';
    content.className = `overlay-content${animation === 'none' ? '' : ` animate-${animation}`}`;
    const elapsed = Math.max(0, state.current - interval.start), intervalLength = interval.end - interval.start;
    content.style.setProperty('--overlay-slide-distance', `${100 / size * 100}%`);
    if (animation === 'fade') {
      const fade = Math.min(Math.max(.05, numberOr(overlay.animationDuration, .35)), Math.max(.05, intervalLength / 2));
      content.style.setProperty('--overlay-fade-duration', `${fade}s`);
      content.style.animationDelay = `-${Math.min(elapsed, fade)}s`;
      image.classList.add('overlay-fade-image'); image.style.setProperty('--overlay-fade-duration', `${fade}s`);
      image.style.animationDelay = `${intervalLength - fade - elapsed}s`;
    } else {
      const animationDuration = Math.max(.05, numberOr(overlay.animationDuration, .35));
      content.style.setProperty('--overlay-anim-duration', `${animationDuration}s`);
      content.style.animationDelay = `-${Math.min(elapsed, animationDuration)}s`;
    }
    if (overlay.src) image.src = overlay.src; else if (overlay.emoji) image.src = emojiDataUrl(overlay.emoji);
    image.alt = ''; image.draggable = false;
    content.append(image); element.append(content); layer.append(element);
  });
}
function newOverlayDraft() {
  return { id: null, name: '', phrase: '', trigger: 'manual', start: state.current || 0, duration: 2.5, speechDuration: null, speechSegment: 0, speechAll: false, trackId: null, assetId: null, src: '', emoji: '', width: 0, height: 0, x: 50, y: 60, size: 25, animation: 'zoom', animationDuration: .35, rotation: 0, opacity: 1, cutBehavior: 'whole', enabled: true };
}

function imageSize(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error('Não foi possível ler esta imagem.'));
    image.src = source;
  });
}

function dataUrlBuffer(dataUrl) {
  const binary = atob(dataUrl.split(',')[1]), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function emojiDataUrl(emoji) {
  const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 256;
  const context = canvas.getContext('2d'); context.clearRect(0, 0, 256, 256);
  context.font = '180px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
  context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillText(emoji, 128, 138);
  return canvas.toDataURL('image/png');
}

async function storeOverlayAsset({ data, name, width, height, emoji = '' }) {
  if (!state.meta) return toast('Importe um vídeo antes de adicionar imagens.', true);
  const save = $('#save-overlay'); if (save) save.disabled = true;
  try {
    let result;
    if (api.isDesktop) result = await api.addOverlayAsset(state.meta.id, name, data, { width, height });
    else {
      const query = new URLSearchParams({ video: state.meta.id, name, width: String(width || 0), height: String(height || 0) });
      const response = await fetch(`/api/overlay-asset?${query}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: data });
      result = await response.json(); if (!response.ok) throw new Error(result.error || 'Não foi possível salvar a imagem.');
    }
    if (!overlayDraft) return;
    overlayDraft.assetId = result.id; overlayDraft.src = result.url; overlayDraft.width = result.width || width; overlayDraft.height = result.height || height; overlayDraft.emoji = emoji;
    if (!overlayDraft.name) overlayDraft.name = emoji || name;
    if ($('#overlay-name')) $('#overlay-name').value = overlayDraft.name;
    updateOverlayDraftPreview(); toast('Imagem pronta para usar no overlay.');
  } catch (error) { toast(error.message, true); }
  finally { if (save) save.disabled = false; }
}

function updateOverlayDraftPreview() {
  const preview = $('#overlay-draft-preview'); if (!preview || !overlayDraft) return;
  preview.innerHTML = overlayDraft.src ? `<img src="${escapeHTML(overlayDraft.src)}" alt="Prévia do overlay">` : `<span>${icon('image', 28)}</span>`;
}

function updateOverlayTimingSummary() {
  const element = $('#overlay-timing-summary'); if (!element || !overlayDraft) return;
  element.textContent = overlayTimingLabel(overlayDraft);
  element.classList.toggle('empty', !OverlayUtils.overlayIntervals(overlayDraft, state.speechRanges, duration()).length);
}

function updateOverlayFormVisibility(syncSpeech = false) {
  if (!overlayDraft) return;
  const trigger = overlayDraft.trigger, speech = trigger === 'speech' || trigger === 'both';
  $$('.speech-only').forEach(element => { element.hidden = !speech; });
  $$('.manual-only').forEach(element => { element.hidden = trigger === 'speech'; });
  const start = $('#overlay-start'); if (start) start.disabled = trigger === 'speech';
  const durationLabel = $('#overlay-duration-label'); if (durationLabel) durationLabel.textContent = trigger === 'speech' ? (overlayDraft.speechAll ? 'duração em cada fala (s)' : 'máxima dentro da fala') : trigger === 'both' ? 'manual (s)' : 'em segundos';
  const length = $('#overlay-duration');
  if (length) length.value = Number(trigger === 'speech' ? (overlayDraft.speechDuration ?? overlayDraft.duration) : overlayDraft.duration).toFixed(2);
  const range = state.speechRanges[Number(overlayDraft.speechSegment) || 0];
  if (trigger === 'speech' && range) {
    overlayDraft.start = range.start;
    if (syncSpeech) overlayDraft.speechDuration = clamp(range.end - range.start, .1, Math.max(.1, duration()));
    if (start) start.value = Number(range.start).toFixed(2);
    if (length && syncSpeech) length.value = Number(overlayDraft.speechDuration).toFixed(2);
  } else if (trigger === 'both' && range && syncSpeech) {
    overlayDraft.speechDuration = range.end - range.start;
  }
  updateOverlayTimingSummary();
}

function updateOverlayOutputs() {
  if (!overlayDraft) return;
  const values = { 'overlay-x-value': `${overlayDraft.x}%`, 'overlay-y-value': `${overlayDraft.y}%`, 'overlay-size-value': `${overlayDraft.size}%`, 'overlay-rotation-value': `${overlayDraft.rotation}°`, 'overlay-opacity-value': `${Math.round(overlayDraft.opacity * 100)}%` };
  Object.entries(values).forEach(([id, value]) => { const element = $(`#${id}`); if (element) element.textContent = value; });
  updateOverlayTimingSummary();
}

function overlayTimingLabel(overlay) {
  const intervals = OverlayUtils.overlayIntervals(overlay, state.speechRanges, duration());
  if (!intervals.length) return overlay.trigger === 'speech' ? 'Detecte a fala para escolher o intervalo.' : 'Defina o início e a duração.';
  return intervals.map(interval => `${format(interval.start, true)} – ${format(interval.end, true)} (${short(interval.end - interval.start)})`).join(' + ');
}

function overlayModalHTML(editing) {
  const overlay = overlayDraft, selected = (value, current) => String(value) === String(current) ? 'selected' : '';
  const trigger = ['manual', 'speech', 'both'].includes(overlay.trigger) ? overlay.trigger : 'manual';
  const speechOptions = state.speechRanges.length ? state.speechRanges.map((range, index) => `<option value="${index}" ${selected(index, overlay.speechSegment)}>Fala ${index + 1} • ${format(range.start, true)}–${format(range.end, true)}</option>`).join('') : '<option value="0">Nenhum trecho detectado</option>';
  const trackOptions = state.tracks.map(track => `<option value="${track.id}" ${selected(track.id, overlay.trackId)}>${escapeHTML(track.name)}${track.hidden ? ' (oculta)' : ''}</option>`).join('') + `<option value="new" ${!overlay.trackId ? 'selected' : ''}>➕ Nova faixa de imagem</option>`;
  const list = state.overlays.length ? state.overlays.map(item => `<div class="overlay-list-row${item.enabled === false ? ' disabled' : ''}"><span class="overlay-list-thumb">${item.src ? `<img src="${escapeHTML(item.src)}" alt="">` : escapeHTML(item.emoji || '✦')}</span><div><strong>${escapeHTML(item.name || item.phrase || 'Overlay')}</strong><small>${escapeHTML(overlayTimingLabel(item))}</small></div><button class="icon-button" data-overlay-edit="${escapeHTML(item.id)}" title="Editar" aria-label="Editar overlay">${icon('settings', 15)}</button><button class="icon-button" data-overlay-delete="${escapeHTML(item.id)}" title="Excluir" aria-label="Excluir overlay">${icon('trash', 15)}</button></div>`).join('') : '<div class="overlay-empty">Nenhum overlay ainda. Escolha uma imagem ou emoji para começar.</div>';
  return `<div class="overlay-modal-heading"><div><span class="modal-icon">${icon('image', 23)}</span><h2 id="modal-title">Falas & emojis</h2><p>Escolha uma imagem e defina exatamente quando ela aparece.</p></div><button class="button secondary small" id="new-overlay">${icon('plus', 15)} Novo</button></div>
  <div class="overlay-list">${list}</div>
  <div class="overlay-editor">
    <div class="overlay-media-row"><div class="overlay-draft-preview" id="overlay-draft-preview">${overlay.src ? `<img src="${escapeHTML(overlay.src)}" alt="Prévia do overlay">` : `<span>${icon('image', 28)}</span>`}</div><div class="overlay-media-controls"><input type="file" id="overlay-image-input" accept="image/png,image/jpeg,image/webp,image/gif" hidden><button class="button secondary small" id="choose-overlay-image" type="button">${icon('upload', 15)} Escolher imagem</button><div class="emoji-entry"><input id="overlay-emoji" value="${escapeHTML(overlay.emoji || '😀')}" maxlength="16" aria-label="Emoji"><button class="button secondary small" id="use-overlay-emoji" type="button">Usar emoji</button></div><div class="emoji-shortcuts">${['😀','😂','😍','🔥','👏','❤️','🎉','🤯'].map(emoji => `<button type="button" data-emoji="${emoji}" aria-label="Usar ${emoji}">${emoji}</button>`).join('')}</div><small>PNG, JPG, WebP, GIF ou emoji. Tudo fica local.</small></div></div>
    <div class="overlay-form-grid overlay-basics"><label class="overlay-field full">Nome<input id="overlay-name" value="${escapeHTML(overlay.name)}" placeholder="Ex.: Reação ao oi"></label><label class="overlay-field full">Frase ou legenda <span class="field-hint">referência manual; o app não transcreve</span><input id="overlay-phrase" value="${escapeHTML(overlay.phrase)}" placeholder="Ex.: oi, tá beleza"></label><label class="overlay-field full">Quando a imagem aparece?<select id="overlay-trigger"><option value="manual" ${selected('manual', trigger)}>No tempo manual</option><option value="speech" ${selected('speech', trigger)}>Durante a fala detectada</option><option value="both" ${selected('both', trigger)}>Tempo manual + fala detectada</option></select></label><label class="overlay-field full">Faixa de imagem (camada)<select id="overlay-track">${trackOptions}</select></label></div>
    <div class="overlay-timing-summary" id="overlay-timing-summary">${escapeHTML(overlayTimingLabel(overlay))}</div>
    <div class="overlay-form-grid overlay-timing-grid"><label class="overlay-field manual-only">Início (s)<input id="overlay-start" type="number" min="0" max="3600" step="0.1" value="${numberOr(overlay.start, 0)}"></label><label class="overlay-field">Duração <span class="field-hint" id="overlay-duration-label">${trigger === 'speech' ? 'máxima dentro da fala' : trigger === 'both' ? 'manual (s)' : 'em segundos'}</span><input id="overlay-duration" type="number" min="0.1" max="3600" step="0.1" value="${numberOr(trigger === 'speech' ? (overlay.speechDuration ?? overlay.duration) : overlay.duration, 2.5)}"></label><label class="overlay-field speech-only">Trecho de fala<select id="overlay-speech-segment">${speechOptions}</select></label><label class="overlay-field check-field speech-only"><input id="overlay-speech-all" type="checkbox" ${overlay.speechAll ? 'checked' : ''}> Usar em todos os trechos de fala</label></div>
    <div class="overlay-timing-actions manual-only"><button class="button secondary small" id="overlay-now" type="button">${icon('clock', 14)} Início = tempo atual</button><button class="button secondary small" id="overlay-end-now" type="button">Fim = tempo atual</button></div>
    <button class="button secondary small speech-only" id="detect-speech" type="button">${icon('mic', 14)} Detectar fala novamente</button>
    <details class="overlay-appearance"><summary>Aparência, posição e animação</summary><div class="overlay-form-grid"><label class="overlay-field">Animação<select id="overlay-animation">${[['none','Sem animação'],['zoom','Zoom'],['pop','Pop'],['fade','Fade in/out'],['slide','Deslizar']].map(([value,label]) => `<option value="${value}" ${selected(value, overlay.animation)}>${label}</option>`).join('')}</select></label><label class="overlay-field">Duração da animação (s)<input id="overlay-animation-duration" type="number" min="0.05" max="3" step="0.05" value="${numberOr(overlay.animationDuration, .35)}"></label><label class="overlay-field full">Cortes sobrepostos<select id="overlay-cut-behavior"><option value="whole" ${selected('whole', overlay.cutBehavior)}>Desativar corte inteiro</option><option value="region" ${selected('region', overlay.cutBehavior)}>Desativar só a região</option><option value="keep" ${selected('keep', overlay.cutBehavior)}>Manter cortes</option></select></label></div><div class="overlay-sliders"><label>Posição horizontal <output id="overlay-x-value">${numberOr(overlay.x, 50)}%</output><input id="overlay-x" type="range" min="0" max="100" step="1" value="${numberOr(overlay.x, 50)}"></label><label>Posição vertical <output id="overlay-y-value">${numberOr(overlay.y, 60)}%</output><input id="overlay-y" type="range" min="0" max="100" step="1" value="${numberOr(overlay.y, 60)}"></label><label>Tamanho (largura) <output id="overlay-size-value">${numberOr(overlay.size, 25)}%</output><input id="overlay-size" type="range" min="1" max="90" step="1" value="${numberOr(overlay.size, 25)}"></label><label>Rotação <output id="overlay-rotation-value">${numberOr(overlay.rotation, 0)}°</output><input id="overlay-rotation" type="range" min="-180" max="180" step="1" value="${numberOr(overlay.rotation, 0)}"></label><label>Opacidade <output id="overlay-opacity-value">${Math.round(numberOr(overlay.opacity, 1) * 100)}%</output><input id="overlay-opacity" type="range" min="5" max="100" step="5" value="${Math.round(numberOr(overlay.opacity, 1) * 100)}"></label></div></details>
    <label class="overlay-field check-field overlay-active-field"><input id="overlay-enabled" type="checkbox" ${overlay.enabled !== false ? 'checked' : ''}> Overlay ativo</label>
    <p class="overlay-note">O tempo manual define a frase ou palavra exata. A fala detectada indica somente presença de voz; não há transcrição. No modo combinado, a imagem aparece nos dois intervalos.</p>
  </div>
  <div class="overlay-modal-actions"><button class="button primary" id="save-overlay" type="button">${icon('check', 16)} ${editing ? 'Salvar alterações' : 'Adicionar overlay'}</button>${editing ? '<button class="button secondary small" id="delete-current-overlay" type="button">Excluir</button>' : ''}</div>`;
}

function openOverlays(editId = null) {
  if (!state.meta) return toast('Importe um vídeo antes de adicionar overlays.', true);
  if (!video.paused) video.pause();
  const existing = editId ? state.overlays.find(item => item.id === editId) : null;
  overlayDraft = existing ? { ...existing } : newOverlayDraft();
  if (!['manual', 'speech', 'both'].includes(overlayDraft.trigger)) overlayDraft.trigger = 'manual';
  showModal(overlayModalHTML(!!existing), true);
  updateOverlayFormVisibility(!existing); updateOverlayOutputs(); bindOverlayEditor(!!existing);
}

async function detectOverlaySpeech() {
  const draft = overlayDraft;
  if (!draft || !state.meta || state.loading) return;
  const button = $('#detect-speech'); if (button) button.disabled = true;
  await analyze(false);
  if (overlayDraft !== draft) return;
  draft.speechSegment = clamp(Number(draft.speechSegment) || 0, 0, Math.max(0, state.speechRanges.length - 1));
  showModal(overlayModalHTML(!!draft.id), true);
  updateOverlayFormVisibility(false); updateOverlayOutputs(); bindOverlayEditor(!!draft.id);
  toast(state.speechRanges.length ? `${state.speechRanges.length} trechos de fala prontos para usar.` : 'Nenhum trecho de fala foi detectado. Você pode usar o tempo manual.', !state.speechRanges.length);
}

function bindOverlayEditor(editing) {
  if ($('#new-overlay')) $('#new-overlay').onclick = () => openOverlays();
  $$('[data-overlay-edit]').forEach(button => { button.onclick = () => openOverlays(button.dataset.overlayEdit); });
  $$('[data-overlay-delete]').forEach(button => { button.onclick = () => deleteOverlay(button.dataset.overlayDelete); });
  const bind = (id, key, parse = value => value, event = 'input') => {
    const element = $(`#${id}`); if (!element) return;
    element.addEventListener(event, () => {
      if (!overlayDraft) return;
      overlayDraft[key] = parse(element.type === 'checkbox' ? element.checked : element.value);
      if (id === 'overlay-trigger') updateOverlayFormVisibility(true);
      if (id === 'overlay-start' || id === 'overlay-duration') updateOverlayTimingSummary();
      if (element.type === 'range') updateOverlayOutputs();
    });
  };
  bind('overlay-name', 'name'); bind('overlay-phrase', 'phrase'); bind('overlay-trigger', 'trigger', value => value, 'change'); bind('overlay-start', 'start', Number); bind('overlay-animation', 'animation', value => value, 'change'); bind('overlay-animation-duration', 'animationDuration', Number); bind('overlay-cut-behavior', 'cutBehavior', value => value, 'change'); bind('overlay-enabled', 'enabled', value => value, 'change'); bind('overlay-track', 'trackId', value => value, 'change');
  $('#overlay-speech-all')?.addEventListener('change', event => { if (!overlayDraft) return; overlayDraft.speechAll = event.target.checked; updateOverlayFormVisibility(false); updateOverlayTimingSummary(); });
  bind('overlay-x', 'x', Number); bind('overlay-y', 'y', Number); bind('overlay-size', 'size', Number); bind('overlay-rotation', 'rotation', Number); bind('overlay-opacity', 'opacity', value => Number(value) / 100);
  $('#overlay-duration')?.addEventListener('input', event => {
    if (!overlayDraft) return;
    if (overlayDraft.trigger === 'speech') overlayDraft.speechDuration = Number(event.target.value);
    else overlayDraft.duration = Number(event.target.value);
    updateOverlayTimingSummary();
  });
  $('#overlay-speech-segment')?.addEventListener('change', event => {
    if (!overlayDraft) return;
    overlayDraft.speechSegment = Number(event.target.value) || 0;
    updateOverlayFormVisibility(true); updateOverlayTimingSummary();
  });
  $('#overlay-now')?.addEventListener('click', () => {
    if (!overlayDraft || overlayDraft.trigger === 'speech') return;
    overlayDraft.start = state.current; $('#overlay-start').value = overlayDraft.start.toFixed(2); updateOverlayTimingSummary();
  });
  $('#overlay-end-now')?.addEventListener('click', () => {
    if (!overlayDraft || overlayDraft.trigger === 'speech') return;
    overlayDraft.duration = clamp(state.current - overlayDraft.start, .1, Math.max(.1, duration() - overlayDraft.start));
    $('#overlay-duration').value = overlayDraft.duration.toFixed(2); updateOverlayTimingSummary();
  });
  $('#detect-speech')?.addEventListener('click', detectOverlaySpeech);
  $('#choose-overlay-image').onclick = () => $('#overlay-image-input').click();
  $('#overlay-image-input').onchange = async event => { const file = event.target.files[0]; if (!file) return; try { const url = URL.createObjectURL(file); let dimensions; try { dimensions = await imageSize(url); } finally { URL.revokeObjectURL(url); } await storeOverlayAsset({ data: await file.arrayBuffer(), name: file.name, ...dimensions }); } catch (error) { toast(error.message, true); } };
  const useEmoji = async () => { const emoji = $('#overlay-emoji').value.trim(); if (!emoji) return toast('Digite ou escolha um emoji.', true); if (Array.from(emoji).length > 8) return toast('Use um emoji ou uma sequência curta.', true); const dataUrl = emojiDataUrl(emoji); await storeOverlayAsset({ data: dataUrlBuffer(dataUrl), name: 'emoji.png', width: 256, height: 256, emoji }); };
  $('#use-overlay-emoji').onclick = useEmoji; $$('[data-emoji]').forEach(button => { button.onclick = () => { $('#overlay-emoji').value = button.dataset.emoji; useEmoji(); }; });
  $('#save-overlay').onclick = saveOverlayDraft;
  if (editing && $('#delete-current-overlay')) $('#delete-current-overlay').onclick = () => deleteOverlay(overlayDraft.id);
}

function saveOverlayDraft() {
  if (!overlayDraft || !state.meta) return;
  if (!overlayDraft.assetId) return toast('Escolha uma imagem ou use um emoji antes de salvar.', true);
  const value = (id, fallback) => numberOr($(`#${id}`)?.value, fallback);
  overlayDraft.phrase = $('#overlay-phrase').value.trim();
  overlayDraft.name = $('#overlay-name').value.trim() || overlayDraft.phrase || 'Overlay';
  overlayDraft.trigger = $('#overlay-trigger').value;
  overlayDraft.speechSegment = Number($('#overlay-speech-segment')?.value) || 0;
  overlayDraft.speechAll = $('#overlay-speech-all')?.checked === true;
  overlayDraft.trackId = resolveTrackSelection($('#overlay-track')?.value);
  overlayDraft.start = clamp(value('overlay-start', overlayDraft.start), 0, duration());
  const durationValue = clamp(value('overlay-duration', overlayDraft.trigger === 'speech' ? (overlayDraft.speechDuration ?? overlayDraft.duration) : overlayDraft.duration), .1, Math.max(.1, duration()));
  if (overlayDraft.trigger === 'speech') {
    overlayDraft.speechDuration = durationValue;
    const range = state.speechRanges[overlayDraft.speechSegment];
    if (range) overlayDraft.speechDuration = clamp(overlayDraft.speechDuration, .1, Math.max(.1, range.end - range.start));
  } else overlayDraft.duration = durationValue;
  overlayDraft.x = clamp(value('overlay-x', overlayDraft.x), 0, 100); overlayDraft.y = clamp(value('overlay-y', overlayDraft.y), 0, 100); overlayDraft.size = clamp(value('overlay-size', overlayDraft.size), 1, 90);
  overlayDraft.rotation = clamp(value('overlay-rotation', overlayDraft.rotation), -180, 180); overlayDraft.opacity = clamp(value('overlay-opacity', overlayDraft.opacity * 100) / 100, .05, 1); overlayDraft.animationDuration = clamp(value('overlay-animation-duration', overlayDraft.animationDuration), .05, 3);
  overlayDraft.id = overlayDraft.id || `overlay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  overlayDraft.enabled = $('#overlay-enabled')?.checked !== false;
  delete overlayDraft.end;
  snapshot(); const index = state.overlays.findIndex(item => item.id === overlayDraft.id);
  if (index >= 0) state.overlays[index] = { ...overlayDraft }; else state.overlays.push({ ...overlayDraft });
  const trigger = overlayDraft.trigger; closeModal(); renderAll(); revealTimelineTracks();
  toast(trigger !== 'manual' && !state.speechRanges.length ? 'Overlay salvo. Detecte a fala para ativar o intervalo automático.' : 'Overlay salvo na linha do tempo.');
}

function deleteOverlay(id) {
  snapshot(); state.overlays = state.overlays.filter(item => item.id !== id); renderAll(); openOverlays(); toast('Overlay excluído.');
}

function initOverlayEvents() {
  $('#nav-overlays').onclick = () => openOverlays(); $('#open-overlays').onclick = () => openOverlays();
}

function initEvents() {
  initOverlayEvents();
  $('#theme-toggle').onclick = () => setTheme(!document.body.classList.contains('theme-light'));
  $('#brand').onclick=e=>{e.preventDefault();toast('Corta Rápido • editor portátil de cortes.');}; $('#project-name').addEventListener('keydown',e=>{if(e.key==='Enter')e.target.blur();});
  $('#import-card').onclick=openVideo; $('#replace-file').onclick=openVideo; $('#nav-media').onclick=openVideo; $('#file-input').onchange=e=>upload(e.target.files[0]);
  ['dragenter','dragover'].forEach(name=>document.addEventListener(name,e=>{e.preventDefault();if(e.dataTransfer?.types.includes('Files'))$('#import-card').classList.add('dragover');})); document.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('#import-card').classList.remove('dragover');}); document.addEventListener('drop',e=>{e.preventDefault();$('#import-card').classList.remove('dragover');const file=e.dataTransfer?.files[0];if(file)upload(file);});
  $$('[data-toggle]').forEach(b=>b.onclick=()=>{const key=b.dataset.toggle;state.options[key]=!state.options[key];syncToggles();if(key!=='fast')analyze(false);else renderAll();});
  $('#threshold').oninput=e=>{state.options.threshold=Number(e.target.value);$('#threshold-value').textContent=`${e.target.value} dB`;clearTimeout(analyzeTimer);analyzeTimer=setTimeout(()=>analyze(false),350);}; $('#min-silence').onchange=e=>{state.options.minSilence=Number(e.target.value);analyze(false);}; $('#fast-speed').onchange=e=>{state.options.fastSpeed=Number(e.target.value);}; $('#mark-fast').onclick=applyFast; $('#analyze').onclick=()=>analyze(true);
  $('#mode-original').onclick=()=>setMode('original'); $('#mode-result').onclick=()=>setMode('result'); $('#play').onclick=play; $('#big-play').onclick=play; $('#previous').onclick=()=>seek(state.current-5); $('#next').onclick=()=>seek(state.current+5); $('#mute').onclick=()=>{state.muted=!state.muted;video.muted=state.muted;$('#mute').innerHTML=icon(state.muted?'volume-x':'volume-2',19);}; $('#volume').oninput=e=>{video.volume=Number(e.target.value);state.muted=video.volume===0;video.muted=state.muted;$('#mute').innerHTML=icon(state.muted?'volume-x':'volume-2',19);}; $('#fullscreen').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen?.();else $('#preview-stage').requestFullscreen?.();};
  video.addEventListener('play',()=>setPlaying(true)); video.addEventListener('playing',schedulePlayback); video.addEventListener('pause',()=>setPlaying(false)); video.addEventListener('ended',()=>{state.current=duration();setPlaying(false);}); video.addEventListener('seeked',()=>{state.current=video.currentTime;renderPlayhead();schedulePlayback();}); video.addEventListener('timeupdate',()=>{if(!state.playing){state.current=video.currentTime;renderPlayhead();}}); video.addEventListener('error',()=>{if(state.meta)toast('A prévia deste formato não pôde ser reproduzida. A exportação ainda pode funcionar.',true);});
  $('#undo').onclick=undo; $('#redo').onclick=redo; $('#remove-selection').onclick=removeSelection; $('#snap').onclick=()=>{state.snap=!state.snap;$('#snap').classList.toggle('active',state.snap);toast(state.snap?'Ajuste magnético ativado.':'Ajuste magnético desativado.');}; $('#zoom').oninput=e=>setZoom(Number(e.target.value)); $('#zoom-in').onclick=()=>setZoom(state.zoom+.25); $('#zoom-out').onclick=()=>setZoom(state.zoom-.25); $('#fit').onclick=()=>setZoom(1);
  $('#pan-tool').onclick=()=>{state.pan=!state.pan;$('#pan-tool').classList.toggle('active',state.pan);$('#timeline-tracks').classList.toggle('panning',state.pan);toast(state.pan?'Ferramenta mão ativa: arraste para navegar pela linha do tempo.':'Ferramenta mão desativada: arrastar volta a selecionar trechos.');};
  $('#add-track').onclick=addImageTrack;
  const trackLabels=$('#track-labels-extra');
  trackLabels.addEventListener('click',e=>{const eye=e.target.closest('[data-track-eye]');if(eye)return trackAction('eye',eye.dataset.trackEye);const up=e.target.closest('[data-track-up]');if(up)return trackAction('up',up.dataset.trackUp);const down=e.target.closest('[data-track-down]');if(down)return trackAction('down',down.dataset.trackDown);const del=e.target.closest('[data-track-delete]');if(del)return trackAction('delete',del.dataset.trackDelete);});
  trackLabels.addEventListener('dblclick',e=>{const name=e.target.closest('[data-track-rename]');if(!name)return;const track=state.tracks.find(item=>item.id===name.dataset.trackRename);if(!track)return;const value=window.prompt('Nome da faixa de imagem',track.name);if(value===null)return;track.name=value.trim()||track.name;snapshot();renderTrackLabels();renderImageTracks();});
  const viewport=$('#timeline-viewport'), tracksEl=$('#timeline-tracks');
  tracksEl.addEventListener('mousedown',e=>{if(e.button===1)e.preventDefault();});
  tracksEl.addEventListener('pointerdown',e=>{
    if(!state.meta)return;
    const lane=e.target.closest('.image-track'), clipEl=e.target.closest('.image-clip'), cutEl=e.target.closest('.cut-region');
    if(e.button===1||state.pan||(lane&&!clipEl)){
      panDrag={x:e.clientX,scroll:viewport.scrollLeft,moved:false,seek:lane&&!clipEl&&e.button!==1&&!state.pan?timeAtX(e.clientX):null};
      e.preventDefault();try{tracksEl.setPointerCapture(e.pointerId);}catch(_){}return;
    }
    if(e.button!==0)return;
    if(clipEl&&!clipEl.classList.contains('locked')){
      const overlay=state.overlays.find(o=>o.id===clipEl.dataset.overlayId);
      if(overlay){
        const edge=e.target.closest('.clip-edge')?.dataset.edge;
        drag={mode:edge?`trim-${edge}`:'move-clip',overlay,el:clipEl,kind:clipEl.dataset.kind,index:Number(clipEl.dataset.speechIndex),lane:clipEl.closest('.image-track'),t0:timeAtX(e.clientX),orig:{start:Number(clipEl.dataset.start),end:Number(clipEl.dataset.end)},newStart:Number(clipEl.dataset.start),newEnd:Number(clipEl.dataset.end),moved:false};
        e.preventDefault();try{tracksEl.setPointerCapture(e.pointerId);}catch(_){}return;
      }
    }
    if(cutEl&&cutEl.dataset.cutId&&!cutEl.classList.contains('held')){
      const cut=allCuts().find(c=>c.id===cutEl.dataset.cutId);
      if(cut&&cut.enabled!==false){
        const edge=e.target.closest('.cut-edge')?.dataset.edge;
        drag={mode:edge?`cut-${edge}`:'move-cut',cut,el:cutEl,t0:timeAtX(e.clientX),orig:{start:cut.start,end:cut.end},newStart:cut.start,newEnd:cut.end,moved:false};
        e.preventDefault();try{tracksEl.setPointerCapture(e.pointerId);}catch(_){}return;
      }
    }
    const rect=tracksEl.getBoundingClientRect(),at=x=>clamp((x-rect.left)/rect.width*duration(),0,duration()),handle=e.target.dataset.handle;
    if(handle&&state.selection){drag={mode:'select',handle,start:state.selection.start,end:state.selection.end,at};e.preventDefault();try{tracksEl.setPointerCapture(e.pointerId);}catch(_){}return;}
    drag={mode:'select',start:at(e.clientX),x:e.clientX,at,moved:false};try{tracksEl.setPointerCapture(e.pointerId);}catch(_){}
  });
  tracksEl.addEventListener('pointermove',e=>{
    if(panDrag){const dx=e.clientX-panDrag.x;if(Math.abs(dx)>3)panDrag.moved=true;viewport.scrollLeft=panDrag.scroll-dx;return;}
    if(!drag)return;
    const d=duration(),t=timeAtX(e.clientX);
    if(drag.mode==='select'){
      if(drag.handle){if(drag.handle==='start')setSelection(Math.min(t,drag.end-.05),drag.end);else setSelection(drag.start,Math.max(t,drag.start+.05));return;}
      if(Math.abs(e.clientX-drag.x)>5)drag.moved=true;
      if(drag.moved)setSelection(drag.start,t);
      return;
    }
    if(drag.mode==='move-clip'){
      drag.moved=true;
      const length=drag.orig.end-drag.orig.start;
      let start=clamp(drag.orig.start+(t-drag.t0),0,Math.max(0,d-length));
      if(drag.kind==='manual')start=clamp(snapTime(start),0,Math.max(0,d-length));
      else{const nearest=nearestSpeechIndex(start);if(nearest>=0)start=state.speechRanges[nearest].start;}
      drag.newStart=start;drag.newEnd=start+length;
      drag.el.style.left=`${start/d*100}%`;drag.el.style.width=`${Math.max(.4,length/d*100)}%`;
      const hovered=document.elementFromPoint(e.clientX,e.clientY)?.closest('.image-track');
      $$('.image-track').forEach(el=>el.classList.toggle('drop-hover',!!hovered&&el===hovered&&el!==drag.lane));
      drag.targetLane=hovered;
      return;
    }
    if(drag.mode==='trim-left'||drag.mode==='trim-right'){
      drag.moved=true;
      let{start,end}=drag.orig;
      if(drag.mode==='trim-left'){start=clamp(snapTime(t),0,end-.1);if(drag.kind==='speech'){const range=state.speechRanges[drag.index];if(range)start=Math.max(start,range.start);}}
      else{end=clamp(snapTime(t),start+.1,d);if(drag.kind==='speech'){const range=state.speechRanges[drag.index];if(range)end=Math.min(end,range.end);}}
      drag.newStart=start;drag.newEnd=end;
      drag.el.style.left=`${start/d*100}%`;drag.el.style.width=`${Math.max(.4,(end-start)/d*100)}%`;
      return;
    }
    if(drag.mode==='move-cut'){
      drag.moved=true;
      let dt=t-drag.t0;
      if(state.snap){const s=snapTime(drag.orig.start+dt),en=snapTime(drag.orig.end+dt);dt=Math.abs(s-(drag.orig.start+dt))<=Math.abs(en-(drag.orig.end+dt))?s-drag.orig.start:en-drag.orig.end;}
      dt=clamp(dt,-drag.orig.start,d-drag.orig.end);
      drag.newStart=drag.orig.start+dt;drag.newEnd=drag.orig.end+dt;
      drag.el.style.left=`${drag.newStart/d*100}%`;drag.el.style.width=`${(drag.orig.end-drag.orig.start)/d*100}%`;
      return;
    }
    if(drag.mode==='cut-left'||drag.mode==='cut-right'){
      drag.moved=true;
      let{start,end}=drag.orig;
      if(drag.mode==='cut-left')start=clamp(snapTime(t),0,end-.05);else end=clamp(snapTime(t),start+.05,d);
      drag.newStart=start;drag.newEnd=end;
      drag.el.style.left=`${start/d*100}%`;drag.el.style.width=`${Math.max(.2,(end-start)/d*100)}%`;
      return;
    }
  });
  tracksEl.addEventListener('pointerup',e=>{
    if(panDrag){
      if(!panDrag.moved&&panDrag.seek!==null){let t=panDrag.seek;if(state.snap){const point=snapPoints().find(p=>Math.abs(p-t)<.2);if(point!==undefined)t=point;}seek(t);}
      panDrag=null;return;
    }
    if(!drag)return;
    const apply=drag;drag=null;
    $$('.image-track').forEach(el=>el.classList.remove('drop-hover'));
    if(apply.mode==='select'){
      if(!apply.handle&&!apply.moved){state.selection=null;renderSelection();let t=apply.at(e.clientX);if(state.snap){const point=snapPoints().find(p=>Math.abs(p-t)<.2);if(point!==undefined)t=point;}seek(t);}
      return;
    }
    if(apply.mode==='move-clip'){
      const overlay=apply.overlay;
      if(!apply.moved){openOverlays(overlay.id);return;}
      snapshot();
      if(apply.kind==='manual'){overlay.start=apply.newStart;overlay.duration=Math.max(.1,apply.newEnd-apply.newStart);}
      else{const nearest=nearestSpeechIndex(apply.newStart);if(nearest>=0){const range=state.speechRanges[nearest];overlay.speechSegment=nearest;if(overlay.speechDuration!==null&&overlay.speechDuration!==undefined)overlay.speechDuration=clamp(overlay.speechDuration,.1,Math.max(.1,range.end-range.start));}}
      const laneId=apply.targetLane?.dataset.trackId;
      if(laneId&&laneId!==apply.lane?.dataset.trackId)overlay.trackId=laneId;
      renderAll();return;
    }
    if(apply.mode==='trim-left'||apply.mode==='trim-right'){
      const overlay=apply.overlay,length=apply.newEnd-apply.newStart;
      snapshot();
      if(apply.kind==='manual'){overlay.start=apply.newStart;overlay.duration=Math.max(.1,length);}
      else{const range=state.speechRanges[apply.index];if(range)overlay.speechDuration=clamp(length,.1,Math.max(.1,range.end-range.start));}
      renderAll();return;
    }
    if(apply.mode==='move-cut'||apply.mode==='cut-left'||apply.mode==='cut-right'){
      if(!apply.moved)return;
      snapshot();
      apply.cut.start=apply.newStart;apply.cut.end=apply.newEnd;
      timingCache=null;renderAll();return;
    }
  });
  tracksEl.addEventListener('pointercancel',()=>{panDrag=null;drag=null;$$('.image-track').forEach(el=>el.classList.remove('drop-hover'));});
  viewport.addEventListener('wheel',e=>{
    if(!state.meta)return;
    if(e.ctrlKey){
      e.preventDefault();
      const d=duration(),rect=viewport.getBoundingClientRect(),x=e.clientX-rect.left,width=$('#timeline-inner').getBoundingClientRect().width;
      const anchor=(viewport.scrollLeft+x)/Math.max(1,width)*d;
      setZoom(state.zoom*(e.deltaY<0?1.2:1/1.2));
      requestAnimationFrame(()=>{const w=$('#timeline-inner').getBoundingClientRect().width;viewport.scrollLeft=clamp(anchor/d*w-x,0,Math.max(0,w-viewport.clientWidth));});
    }else{
      e.preventDefault();
      viewport.scrollLeft+=Math.abs(e.deltaY)>=Math.abs(e.deltaX)?e.deltaY:e.deltaX;
    }
  },{passive:false});
  $('#restore-all').onclick=restoreAll; $('#cuts-menu-button').onclick=()=>$('#cuts-menu').hidden=!$('#cuts-menu').hidden; $('#enable-all').onclick=()=>{snapshot();allCuts().forEach(c=>c.enabled=true);renderAll();$('#cuts-menu').hidden=true;}; $('#disable-all').onclick=()=>{restoreAll();$('#cuts-menu').hidden=true;}; $('#clear-manual').onclick=()=>{snapshot();state.manual=[];renderAll();$('#cuts-menu').hidden=true;}; document.addEventListener('click',e=>{if(!e.target.closest('.cuts-heading'))$('#cuts-menu').hidden=true;});
  $('#export-top').onclick=exportModal; $('#help-top').onclick=help; $('#nav-help').onclick=help; $('#nav-settings').onclick=settings; $('#nav-cuts').onclick=()=>{$('#left-panel').classList.toggle('open');}; $('#menu-toggle').onclick=()=>{$('#left-panel').classList.toggle('open');}; $('.preview-title').onclick=()=>{if(window.innerWidth<=680)$('#left-panel').classList.toggle('open');}; $('#modal-close').onclick=closeModal; $('#modal-backdrop').onclick=e=>{if(e.target===$('#modal-backdrop'))closeModal();};
  document.addEventListener('keydown',e=>{if(!$('#modal-backdrop').hidden){if(e.key==='Escape')closeModal();return;}if(['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName))return;if(e.key==='Escape'){if(!$('#modal-backdrop').hidden)closeModal();else {state.selection=null;renderSelection();}return;}if(e.key===' '){e.preventDefault();play();}if(e.key.toLowerCase()==='i'){state.selection={start:state.current,end:state.selection?.end||Math.min(state.current+1,duration())};renderSelection();}if(e.key.toLowerCase()==='o'){state.selection={start:state.selection?.start||Math.max(0,state.current-1),end:state.current};if(state.selection.end<state.selection.start)[state.selection.start,state.selection.end]=[state.selection.end,state.selection.start];renderSelection();}if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();removeSelection();}if(e.ctrlKey&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();}if(e.key==='+'||e.key==='=')setZoom(state.zoom+.25);if(e.key==='-')setZoom(state.zoom-.25);if(e.key==='?')help();});
}
function sizePreview() { const stage=$('#preview-stage'), frame=$('#video-frame'); const ratio=state.meta ? state.meta.width/state.meta.height : 16/9; const width=Math.min(stage.clientWidth,stage.clientHeight*ratio); frame.style.width=`${Math.max(1,width)}px`; frame.style.height=`${Math.max(1,width/ratio)}px`; state.timelineWidth=$('#timeline-inner').clientWidth || state.timelineWidth || 1; renderPlayhead(); }
window.addEventListener('resize',sizePreview); new ResizeObserver(sizePreview).observe($('#preview-stage')); window.icons.hydrateIcons(); initTheme(); initEvents(); syncToggles(); renderTimeline(); sizePreview(); loadDemo();
