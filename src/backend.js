const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { probe, analyze, thumbnail, thumbnailSprite, createPreview, exportVideo, tempDir } = require('./engine');
const { analyzeFrames, defaults } = require('./analysis');

function createBackend({ desktop = false } = {}) {
  const items = new Map(), jobs = new Map();
  const root = path.join(__dirname, '..');

  const mediaUrl = (file, fallback) => desktop ? pathToFileURL(file).href : fallback;
  const spriteInfo = (item, count) => ({
    count,
    columns: count,
    rows: 1,
    url: mediaUrl(item.thumbnailSprite, `/api/thumb-sprite/${item.id}/${count}`)
  });
  const fallbackInfo = item => ({
    count: item.thumbnails.length,
    columns: item.thumbnails.length,
    rows: 1,
    items: item.thumbnails.map((file, index) => ({
      index,
      url: mediaUrl(file, `/api/thumb/${item.id}/${index}`)
    }))
  });

  const add = async (file, name, demo = false, workDir = null) => {
    const meta = await probe(file);
    const id = crypto.randomUUID();
    const dir = workDir || tempDir();
    fs.mkdirSync(dir, { recursive: true });
    const needsProxy = !demo && (path.extname(file).toLowerCase() !== '.mp4' || !/h264|avc/i.test(meta.codec));
    const item = {
      id, path: file, name: name || path.basename(file), demo, dir, meta, needsProxy,
      frames: null, waveform: [], cuts: [], thumbnails: [], thumbnailSprite: null,
      thumbnailCount: 0, thumbnailsPromise: null, analysisPromise: null, preview: file,
      previewPromise: null, previewReady: false, overlayAssets: new Map()
    };
    items.set(id, item);

    // Never transcode the whole video during import. The original is shown immediately;
    // createPreview runs only when the user asks to play an unsupported format.

    const poster = path.join(dir, 'poster.jpg');
    await thumbnail(file, Math.min(.5, meta.duration / 3), poster);
    item.poster = poster;
    return {
      id, name: item.name, demo, needsProxy, ...meta,
      ...(desktop ? { previewUrl: pathToFileURL(item.preview).href, posterUrl: pathToFileURL(poster).href } : {})
    };
  };

  const get = id => {
    const item = items.get(id);
    if (!item) throw new Error('Vídeo não encontrado. Importe o arquivo novamente.');
    return item;
  };

  const getOverlayAsset = (item, id) => {
    const asset = item.overlayAssets.get(String(id || ''));
    if (!asset) throw new Error('Imagem do overlay não encontrada. Adicione-a novamente.');
    return asset;
  };

  const api = {
    async import(file, name, { dir = null } = {}) { return add(file, name, false, dir); },
    async demo() {
      const packaged = process.resourcesPath && path.join(process.resourcesPath, 'demo.mp4');
      const file = packaged && fs.existsSync(packaged) ? packaged : path.join(root, 'assets', 'demo.mp4');
      if (!fs.existsSync(file)) throw new Error('O vídeo de demonstração não está disponível. Importe um vídeo para começar.');
      return add(file, 'podcast-demo.mp4', true);
    },

    async addOverlayAsset(id, source, name, dimensions = {}) {
      const item = get(id);
      let buffer = Buffer.isBuffer(source) ? source : null;
      if (!buffer && source instanceof ArrayBuffer) buffer = Buffer.from(source);
      if (!buffer && ArrayBuffer.isView(source)) buffer = Buffer.from(source.buffer, source.byteOffset, source.byteLength);
      const sourcePath = typeof source === 'string' ? source : null;
      if (!buffer && !sourcePath) throw new Error('Imagem inválida.');
      const size = buffer ? buffer.length : fs.statSync(sourcePath).size;
      if (size > 15 * 1024 * 1024) throw new Error('A imagem deve ter no máximo 15 MB.');
      const allowed = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
      const extension = allowed.has(path.extname(String(name || '')).toLowerCase()) ? path.extname(String(name)).toLowerCase() : '.png';
      const assetId = crypto.randomUUID();
      const file = path.join(item.dir, `overlay-${assetId}${extension}`);
      if (buffer) fs.writeFileSync(file, buffer); else fs.copyFileSync(sourcePath, file);
      const asset = {
        id: assetId, file, name: String(name || 'imagem').slice(0, 120),
        width: Math.max(0, Math.min(10000, Math.round(Number(dimensions.width) || 0))),
        height: Math.max(0, Math.min(10000, Math.round(Number(dimensions.height) || 0)))
      };
      item.overlayAssets.set(assetId, asset);
      return { id: assetId, name: asset.name, width: asset.width, height: asset.height, url: mediaUrl(file, `/api/overlay/${item.id}/${assetId}`) };
    },

    overlayFile(videoId, assetId) { return getOverlayAsset(get(videoId), assetId).file; },

    async preparePreview(id) {
      const item = get(id);
      if (!item.needsProxy || item.previewReady) return { url: mediaUrl(item.preview, `/api/media/${item.id}`), ready: true };
      if (!item.previewPromise) {
        item.previewPromise = createPreview(item.path, path.join(item.dir, 'preview.mp4')).then(() => {
          item.preview = path.join(item.dir, 'preview.mp4');
          item.previewReady = true;
        }).finally(() => { item.previewPromise = null; });
      }
      await item.previewPromise;
      return { url: mediaUrl(item.preview, `/api/media/${item.id}`), ready: true };
    },

    async analyze(id, options = {}) {
      const item = get(id);
      while (!item.frames || (options.speech !== false && !item.speechChecked)) {
        if (!item.analysisPromise) {
          const detectSpeech = options.speech !== false;
          item.analysisPromise = analyze(item.path, { ...options, speech: detectSpeech }).then(result => {
            item.frames = result.frames;
            item.waveform = result.waveform;
            const { frames, waveform, cuts, ...meta } = result;
            item.meta = { ...item.meta, ...meta };
            item.speechRanges = result.speechRanges || [];
            if (detectSpeech) item.speechChecked = true;
          }).finally(() => { item.analysisPromise = null; });
        }
        await item.analysisPromise;
      }
      item.cuts = item.meta.hasAudio ? analyzeFrames(item.frames, item.meta.duration, defaults(options)) : [];
      return { cuts: item.cuts, waveform: item.waveform, speechRanges: item.speechRanges || [], noAudio: !item.meta.hasAudio, duration: item.meta.duration };
    },

    async thumbnails(id, count = 8) {
      const item = get(id);
      count = Math.max(1, Math.min(16, Math.round(Number(count) || 8)));
      if (item.thumbnailSprite && item.thumbnailCount === count) return spriteInfo(item, count);
      if (!item.thumbnailSprite && item.thumbnailFallbackCount === count && item.thumbnails.length === count && item.thumbnails.every(Boolean)) return fallbackInfo(item);
      if (item.thumbnailsPromise) {
        await item.thumbnailsPromise;
        if (item.thumbnailSprite && item.thumbnailCount === count) return spriteInfo(item, count);
        if (item.thumbnailFallbackCount === count && item.thumbnails.length === count) return fallbackInfo(item);
      }

      item.thumbnailsPromise = (async () => {
        if (!item.demo) {
          // Fast input seeking avoids decoding the whole video just to build thumbnails.
          item.thumbnails = [];
          for (let index = 0; index < count; index++) {
            const file = path.join(item.dir, `thumb-${index}.jpg`);
            const time = (index + .35) / count * item.meta.duration;
            await thumbnail(item.path, time, file);
            item.thumbnails[index] = file;
          }
          item.thumbnailFallbackCount = count;
          return fallbackInfo(item);
        }
        const sprite = path.join(item.dir, `thumbs-${count}.jpg`);
        try {
          await thumbnailSprite(item.path, item.meta.duration, count, sprite);
          if (!fs.existsSync(sprite) || !fs.statSync(sprite).size) throw new Error('A imagem da timeline não foi gerada.');
          item.thumbnailSprite = sprite;
          item.thumbnailCount = count;
          item.thumbnailFallbackCount = null;
          item.thumbnails = [];
          return spriteInfo(item, count);
        } catch (error) {
          // Some unusual codecs do not support the fps/tile filter. Keep a compatible fallback.
          console.warn('Miniaturas em sprite indisponíveis; usando miniaturas individuais:', error.message);
          fs.rmSync(sprite, { force: true });
          item.thumbnailSprite = null;
          item.thumbnails = [];
          for (let index = 0; index < count; index++) {
            const file = path.join(item.dir, `thumb-${index}.jpg`);
            const time = (index + .35) / count * item.meta.duration;
            await thumbnail(item.path, time, file);
            item.thumbnails[index] = file;
          }
          item.thumbnailFallbackCount = count;
          return fallbackInfo(item);
        }
      })();
      try { return await item.thumbnailsPromise; }
      finally { item.thumbnailsPromise = null; }
    },

    export(id, options = {}, output) {
      const item = get(id);
      const jobId = crypto.randomUUID();
      const destination = output || path.join(item.dir, 'corta-rapido-export.mp4');
      if (path.resolve(destination) === path.resolve(item.path)) throw new Error('Escolha outro nome: o vídeo original não pode ser sobrescrito.');
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      const job = { id: jobId, status: 'running', percent: 0, message: 'Preparando exportação…', output: destination, name: path.basename(destination) };
      jobs.set(jobId, job);
      const overlays = (Array.isArray(options.overlays) ? options.overlays : []).map(overlay => ({ ...overlay, path: getOverlayAsset(item, overlay.assetId).file }));
      exportVideo(item.path, destination, { ...options, overlays, duration: item.meta.duration, width: item.meta.width, height: item.meta.height, fps: item.meta.fps, hasAudio: item.meta.hasAudio, onProgress: p => Object.assign(job, p) }).then(result => {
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
