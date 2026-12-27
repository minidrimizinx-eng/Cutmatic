const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { probe, analyze, thumbnail, exportVideo, tempDir } = require('./engine');
const { analyzeFrames, defaults, waveformFromFrames } = require('./analysis');

function createBackend() {
  const items = new Map(), jobs = new Map();
  const root = path.join(__dirname, '..');
  const add = async (file, name, demo = false) => {
    const meta = await probe(file);
    const id = crypto.randomUUID();
    const dir = tempDir();
    const item = { id, path: file, name: name || path.basename(file), demo, dir, meta, frames: null, waveform: [], cuts: [], thumbnails: [], preview: file };
    items.set(id, item);
    if (!demo && (path.extname(file).toLowerCase() !== '.mp4' || !/h264|avc/i.test(meta.codec))) {
      // A lightweight proxy makes MOV, MKV and HEVC viewable in Chromium without changing the original.
      const proxy = path.join(dir, 'preview.mp4');
      const { spawn } = require('node:child_process');
      const { getFFmpeg } = require('./engine');
      await new Promise((resolve, reject) => {
        const child = spawn(getFFmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vf', 'scale=1280:-2', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '25', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', proxy], { windowsHide: true });
        let error = ''; child.stderr.on('data', x => error += x.toString());
        child.on('error', reject); child.on('close', code => code === 0 ? resolve() : reject(new Error(error || 'Não foi possível preparar a prévia.')));
      });
      item.preview = proxy;
    }
    const thumb = path.join(dir, 'poster.jpg');
    await thumbnail(file, Math.min(.5, meta.duration / 3), thumb);
    item.poster = thumb;
    return { id, name: item.name, demo, ...meta };
  };
  const get = id => {
    const item = items.get(id);
    if (!item) throw new Error('Vídeo não encontrado. Importe o arquivo novamente.');
    return item;
  };
  const api = {
    async import(file, name) { return add(file, name); },
    async demo() {
      const packaged = process.resourcesPath && path.join(process.resourcesPath, 'demo.mp4');
      const file = packaged && fs.existsSync(packaged) ? packaged : path.join(root, 'assets', 'demo.mp4');
      if (!fs.existsSync(file)) throw new Error('O vídeo de demonstração não está disponível. Importe um vídeo para começar.');
      return add(file, 'podcast-demo.mp4', true);
    },
    async analyze(id, options) {
      const item = get(id);
      if (!item.frames || (options.speech !== false && !item.speechChecked)) {
        const result = await analyze(item.path, options);
        item.frames = result.frames; item.waveform = result.waveform; item.meta = { ...item.meta, ...result }; if (options.speech !== false) item.speechChecked = true;
      }
      item.cuts = item.meta.hasAudio ? analyzeFrames(item.frames, item.meta.duration, defaults(options)) : [];
      return { cuts: item.cuts, waveform: item.waveform, noAudio: !item.meta.hasAudio };
    },
    async thumbnails(id, count = 8) {
      const item = get(id);
      count = Math.max(1, Math.min(16, Number(count) || 8));
      // Keep FFmpeg concurrency bounded for modest Windows PCs.
      for (let batch = 0; batch < count; batch += 3) {
        const jobs = [];
        for (let i = batch; i < Math.min(batch + 3, count); i++) {
          const index = i, time = (i + .35) / count * item.meta.duration;
          jobs.push((async () => {
            const file = path.join(item.dir, `thumb-${index}.jpg`);
            await thumbnail(item.path, time, file);
            item.thumbnails[index] = file;
            return index;
          })());
        }
        await Promise.all(jobs);
      }
      return item.thumbnails.map((_, i) => i);
    },
    export(id, options = {}, output) {
      const item = get(id);
      const jobId = crypto.randomUUID();
      const destination = output || path.join(item.dir, 'corta-rapido-export.mp4');
      if (path.resolve(destination) === path.resolve(item.path)) throw new Error('Escolha outro nome: o vídeo original não pode ser sobrescrito.');
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      const job = { id: jobId, status: 'running', percent: 0, message: 'Preparando exportação…', output: destination, name: path.basename(destination) };
      jobs.set(jobId, job);
      exportVideo(item.path, destination, { ...options, duration: item.meta.duration, hasAudio: item.meta.hasAudio, onProgress: p => Object.assign(job, p) }).then(result => {
        Object.assign(job, { status: 'done', percent: 100, message: 'Vídeo exportado!', duration: result.duration });
      }).catch(error => { job.status = 'error'; job.message = error.message; });
      return { jobId };
    },
    job(id) {
      const job = jobs.get(id);
      if (!job) throw new Error('Exportação não encontrada.');
      return { id: job.id, status: job.status, percent: job.percent, message: job.message, name: job.name, duration: job.duration };
    },
    get,
    output(id) { const job = jobs.get(id); if (!job || job.status !== 'done') throw new Error('Exportação ainda não está pronta.'); return job.output; },
    reveal(id) { const job = jobs.get(id); if (job) return job.output; return null; }
  };
  return api;
}

module.exports = { createBackend };
