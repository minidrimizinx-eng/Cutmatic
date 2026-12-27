const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { FRAME, db, defaults, analyzeFrames, activeCuts, keepSegments, waveformFromFrames, speechRangesFromFrames } = require('./analysis');
const { speechScores } = require('./vad');

let ffmpegPath;
function getFFmpeg() {
  if (ffmpegPath) return ffmpegPath;
  const local = process.resourcesPath && path.join(process.resourcesPath, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (local && fs.existsSync(local)) ffmpegPath = local;
  else if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) ffmpegPath = process.env.FFMPEG_PATH;
  else {
    try { ffmpegPath = require('ffmpeg-static'); } catch (_) {}
    if (!ffmpegPath) ffmpegPath = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  }
  return ffmpegPath;
}

function run(args, { onProgress, signal, collect = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(getFFmpeg(), args, { windowsHide: true, stdio: ['ignore', collect ? 'pipe' : 'ignore', 'pipe'] });
    let stderr = '', stdout = [];
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk.toString()).slice(-100000);
      const match = stderr.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g);
      if (match && onProgress) {
        const last = match[match.length - 1].match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
        onProgress(Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]));
      }
    });
    if (collect) child.stdout.on('data', chunk => stdout.push(chunk));
    child.on('error', reject);
    if (signal) signal.addEventListener('abort', () => child.kill('SIGTERM'), { once: true });
    child.on('close', code => code === 0 || (code === 1 && !args.includes('-y') && args.length === 3) ? resolve({ stderr, stdout: Buffer.concat(stdout) }) : reject(new Error(stderr.trim().split('\n').slice(-8).join('\n') || `FFmpeg encerrou com código ${code}`)));
  });
}

async function probe(file) {
  const result = await run(['-hide_banner', '-i', file]);
  const text = result.stderr;
  const match = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) throw new Error('Não foi possível ler a duração do vídeo. Verifique se o arquivo está corrompido.');
  const duration = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  const video = text.match(/Video:\s*([^\n]+)/);
  const size = video && video[1].match(/(\d{2,5})x(\d{2,5})/);
  const fps = video && video[1].match(/([\d.]+)\s+fps/);
  const audio = text.match(/Audio:\s*([^\n]+)/);
  return { duration, width: size ? Number(size[1]) : 1920, height: size ? Number(size[2]) : 1080, fps: fps ? Number(fps[1]) : 30, hasAudio: !!audio, codec: video ? video[1].split(/[ ,(]/)[0] : 'unknown', size: fs.statSync(file).size };
}

function pcmFrames(buffer, sampleRate = 16000, state = { filtered: 0 }) {
  const count = Math.max(1, Math.round(sampleRate * FRAME));
  const frames = [];
  let filtered = state.filtered || 0, alpha = (2 * Math.PI * 200) / (sampleRate + 2 * Math.PI * 200);
  for (let start = 0; start + 1 < buffer.length; start += count * 2) {
    let sum = 0, bassSum = 0, peak = 0, n = 0;
    const end = Math.min(start + count * 2, buffer.length - 1);
    for (let j = start; j < end; j += 2) {
      const sample = buffer.readInt16LE(j) / 32768;
      filtered += alpha * (sample - filtered);
      sum += sample * sample; bassSum += filtered * filtered; peak = Math.max(peak, Math.abs(sample)); n++;
    }
    const rms = Math.sqrt(sum / Math.max(1, n)), bass = Math.sqrt(bassSum / Math.max(1, n));
    frames.push({ rms, peak, db: db(rms), bassDb: db(bass) });
  }
  state.filtered = filtered;
  return frames;
}

async function pcmFramesAsync(buffer, sampleRate = 16000) {
  const count = Math.max(1, Math.round(sampleRate * FRAME)), chunkBytes = count * 2 * 256;
  const frames = [], state = { filtered: 0 };
  for (let start = 0; start + 1 < buffer.length; start += chunkBytes) {
    frames.push(...pcmFrames(buffer.subarray(start, start + chunkBytes), sampleRate, state));
    await new Promise(resolve => setImmediate(resolve));
  }
  return frames;
}

async function analyze(file, options = {}, progress = () => {}) {
  const meta = await probe(file);
  if (!meta.hasAudio) return { ...meta, cuts: [], waveform: [], frames: [], noAudio: true };
  progress({ phase: 'audio', percent: 8, message: 'Analisando o áudio…' });
  const { stdout } = await run(['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'], { collect: true, onProgress: t => progress({ phase: 'audio', percent: Math.min(65, 8 + Math.round(t / meta.duration * 57)), message: 'Analisando o áudio…' }) });
  const frames = await pcmFramesAsync(stdout);
  if (options.speech !== false) {
    progress({ phase: 'speech', percent: 70, message: 'Detectando voz…' });
    const scores = await speechScores(stdout, 16000, t => progress({ phase: 'speech', percent: Math.min(95, 70 + Math.round(t / meta.duration * 25)), message: 'Detectando voz…' }));
    if (scores.some(s => s.probability > .55)) {
      let scoreIndex = 0;
      for (let i = 0; i < frames.length; i++) {
        const time = i * FRAME;
        while (scoreIndex < scores.length && scores[scoreIndex].end <= time) scoreIndex++;
        let probability = 0;
        for (let j = scoreIndex; j < scores.length && scores[j].time < time + FRAME; j++) probability = Math.max(probability, scores[j].probability);
        frames[i].speech = probability;
      }
    }
  }
  const cuts = analyzeFrames(frames, meta.duration, defaults(options));
  progress({ phase: 'done', percent: 100, message: 'Análise concluída.' });
  const speechRanges = options.speech !== false ? speechRangesFromFrames(frames, meta.duration, options.speechThreshold) : [];
  return { ...meta, cuts, waveform: waveformFromFrames(frames, 320), frames, speechRanges };
}

async function thumbnail(file, time, output) {
  await run(['-hide_banner', '-loglevel', 'error', '-y', '-threads', '1', '-ss', String(Math.max(0, time)), '-i', file, '-frames:v', '1', '-vf', 'scale=320:180:force_original_aspect_ratio=increase,crop=320:180', '-threads', '1', '-q:v', '3', output]);
  return output;
}

async function thumbnailSprite(file, duration, count, output) {
  const total = Math.max(.001, Number(duration) || .001);
  const amount = Math.max(1, Math.min(16, Math.round(Number(count) || 8)));
  const start = Math.min(total * .35 / amount, Math.max(0, total - .001));
  const filter = `fps=fps=${amount / total}:start_time=${start}:round=near,scale=320:180:force_original_aspect_ratio=increase,crop=320:180,tile=${amount}x1:nb_frames=${amount}`;
  await run(['-hide_banner', '-loglevel', 'error', '-y', '-threads', '1', '-i', file, '-vf', filter, '-threads', '1', '-frames:v', '1', '-q:v', '3', output]);
  return output;
}

async function createPreview(file, output) {
  await run(['-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', '-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-vf', "scale='trunc(min(1280,iw)/2)*2':-2", '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-g', '15', '-keyint_min', '15', '-sc_threshold', '0', '-c:a', 'aac', '-b:a', '128k', '-threads', '2', '-movflags', '+faststart', output]);
  return output;
}

function ffTime(n) { return Math.max(0, n).toFixed(3); }

function filterQuote(value) {
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function overlayScaleExpression(overlay, baseWidth, start) {
  const animation = overlay.animation || 'none';
  if (!['zoom', 'pop'].includes(animation)) return null;
  const anim = Math.max(.05, Number(overlay.animationDuration) || .3);
  const progress = `min(1,max(0,(t-${start})/${anim}))`;
  if (animation === 'zoom') return `max(2,trunc((${baseWidth})*(0.55+0.45*${progress})/2)*2)`;
  const settle = `min(1,max(0,(t-${start}-${anim})/${anim}))`;
  return `max(2,trunc((${baseWidth})*if(lt(t,${start + anim}),1.15*${progress},1.15-0.15*${settle})/2)*2)`;
}

function addOverlayFilters(currentVideo, overlays, videoWidth, filters) {
  overlays.forEach((overlay, index) => {
    const start = Math.max(0, Number(overlay.start) || 0);
    const end = Math.max(start + .1, Number(overlay.end) || start + 1);
    const animation = ['none', 'zoom', 'pop', 'fade', 'slide'].includes(overlay.animation) ? overlay.animation : 'none';
    const anim = Math.max(.05, Number(overlay.animationDuration) || .3);
    const baseWidth = Math.max(2, Math.round(videoWidth * Math.max(1, Math.min(90, Number(overlay.size) || 25)) / 100));
    const input = `[${index + 1}:v]`, image = `[overlay-image-${index}]`, next = `[overlay-base-${index}]`;
    let chain = `${input}setpts=PTS+${start}/TB,format=rgba`;
    if (animation === 'fade') {
      const fade = Math.min(anim, Math.max(.05, (end - start) / 2));
      chain += `,fade=t=in:st=${start}:d=${fade}:alpha=1,fade=t=out:st=${Math.max(start, end - fade)}:d=${fade}:alpha=1`;
    }
    const scaleExpression = overlayScaleExpression(overlay, baseWidth, start);
    chain += scaleExpression ? `,scale=w=${filterQuote(scaleExpression)}:h=-2:eval=frame` : `,scale=${baseWidth}:-2`;
    chain += `,colorchannelmixer=aa=${Math.max(.05, Math.min(1, Number(overlay.opacity) || 1))}`;
    const rotation = Number(overlay.rotation) || 0;
    if (Math.abs(rotation) > .01) chain += `,rotate=${rotation}*PI/180:ow=rotw(iw):oh=roth(ih):c=0x00000000`;
    filters.push(`${chain}${image}`);
    const x = Math.max(0, Math.min(100, Number(overlay.x) || 50));
    const y = Math.max(0, Math.min(100, Number(overlay.y) || 50));
    let xExpression = `(main_w-overlay_w)*${x}/100`, yExpression = `(main_h-overlay_h)*${y}/100`;
    if (animation === 'slide') {
      const progress = `min(1,max(0,(t-${start})/${anim}))`;
      xExpression = `(main_w-overlay_w)*${x}/100+(1-${progress})*main_w`;
    }
    const enable = filterQuote(`between(t,${start},${end})`);
    filters.push(`${currentVideo}${image}overlay=x=${filterQuote(xExpression)}:y=${filterQuote(yExpression)}:enable=${enable}:eof_action=repeat:shortest=1${next}`);
    currentVideo = next;
  });
  return currentVideo;
}

async function exportVideo(file, output, { cuts = [], manual = [], duration, fast = false, fastRegions = [], quality = 'high', hasAudio = true, overlays = [], width = 1920, height = 1080, fps = 30, onProgress = () => {} } = {}) {
  const merged = activeCuts(cuts, manual, duration);
  const segments = keepSegments(duration, merged, fastRegions, fast);
  if (!segments.length) throw new Error('Todos os trechos foram removidos. Restaure pelo menos um corte antes de exportar.');
  const validOverlays = (Array.isArray(overlays) ? overlays : []).filter(overlay => overlay && overlay.enabled !== false && overlay.path && Number.isFinite(Number(overlay.start)) && Number(overlay.end) > Number(overlay.start)).slice(0, 30);
  const args = ['-hide_banner', '-y', '-i', file];
  for (const overlay of validOverlays) args.push('-loop', '1', '-framerate', String(Math.max(1, Math.min(60, Number(fps) || 30))), '-i', overlay.path);
  const filters = [], video = [], audio = [];
  const currentVideo = addOverlayFilters('[0:v]', validOverlays, Math.max(16, Number(width) || 1920), filters);
  const split = segments.length > 1 ? `split=${segments.length}` : 'null';
  const asplit = segments.length > 1 ? `asplit=${segments.length}` : 'anull';
  filters.push(`${currentVideo}${split}${segments.length > 1 ? segments.map((_,i) => `[v${i}]`).join('') : '[v0]'}`);
  if (hasAudio) filters.push(`[0:a:0]${asplit}${segments.length > 1 ? segments.map((_,i) => `[a${i}]`).join('') : '[a0]'}`);
  segments.forEach((s, i) => {
    const speed = Math.max(.5, Math.min(2, Number(s.speed) || 1));
    filters.push(`[v${i}]trim=start=${ffTime(s.start)}:end=${ffTime(s.end)},setpts=(PTS-STARTPTS)${speed !== 1 ? `/${speed}` : ''}[vc${i}]`);
    video.push(`[vc${i}]`);
    if (hasAudio) {
      filters.push(`[a${i}]atrim=start=${ffTime(s.start)}:end=${ffTime(s.end)},asetpts=PTS-STARTPTS${speed !== 1 ? `,atempo=${speed}` : ''}[ac${i}]`);
      audio.push(`[ac${i}]`);
    }
  });
  if (segments.length > 1) filters.push(`${segments.map((_,i) => `${video[i]}${hasAudio ? audio[i] : ''}`).join('')}concat=n=${segments.length}:v=1:a=${hasAudio ? 1 : 0}[outv]${hasAudio ? '[outa]' : ''}`);
  else filters.push(`${video[0]}null[outv]`);
  if (segments.length === 1 && hasAudio) filters.push(`${audio[0]}anull[outa]`);
  args.push('-filter_complex', filters.join(';'), '-map', '[outv]');
  if (hasAudio) args.push('-map', '[outa]');
  else args.push('-an');
  args.push('-c:v', 'libx264', '-preset', quality === 'fast' ? 'veryfast' : 'fast', '-crf', quality === 'fast' ? '23' : '19', '-pix_fmt', 'yuv420p', '-movflags', '+faststart');
  if (hasAudio) args.push('-c:a', 'aac', '-b:a', '192k');
  args.push(output);
  const total = segments.reduce((n,s) => n + (s.end - s.start) / s.speed, 0);
  await run(args, { onProgress: t => onProgress({ percent: Math.min(99, Math.round(t / total * 100)), message: 'Exportando seu vídeo…' }) });
  onProgress({ percent: 100, message: 'Vídeo exportado!' });
  return { output, duration: total };
}

function tempDir() {
  const dir = path.join(os.tmpdir(), 'corta-rapido', crypto.randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

module.exports = { getFFmpeg, probe, analyze, thumbnail, thumbnailSprite, createPreview, exportVideo, tempDir, pcmFrames, pcmFramesAsync };
