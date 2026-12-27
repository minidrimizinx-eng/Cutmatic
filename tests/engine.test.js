const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { analyze, exportVideo, probe, thumbnailSprite, pcmFrames, pcmFramesAsync } = require('../src/engine');

test('processa PCM em blocos sem alterar a análise', async () => {
  const buffer = Buffer.alloc(16000 * 2 * 300);
  for (let i = 0; i < buffer.length; i += 2) buffer.writeInt16LE((i % 2000) - 1000, i);
  const syncFrames = pcmFrames(buffer), asyncFrames = await pcmFramesAsync(buffer);
  assert.equal(asyncFrames.length, syncFrames.length);
  assert.ok(asyncFrames.every((frame, i) => frame.rms === syncFrames[i].rms && frame.db === syncFrames[i].db));
});

test('gera um sprite leve para as miniaturas da timeline', async () => {
  const input = path.join(__dirname, '..', 'assets', 'demo.mp4');
  const output = path.join(os.tmpdir(), `corta-sprite-${Date.now()}.jpg`);
  const meta = await probe(input);
  await thumbnailSprite(input, meta.duration, 8, output);
  assert.ok(fs.statSync(output).size > 1000);
  fs.rmSync(output, { force: true });
});

test('exporta MP4 com cortes e velocidade local, mantendo áudio', async () => {
  const input = path.join(__dirname, '..', 'assets', 'demo.mp4');
  const output = path.join(os.tmpdir(), `corta-test-${Date.now()}.mp4`);
  const result = await analyze(input, { silence: true, speech: false, minSilence: .5, padding: .08 });
  assert.ok(result.cuts.length >= 3);
  const exported = await exportVideo(input, output, { cuts: result.cuts, duration: result.duration, fast: true, fastRegions: [{ start: 6, end: 8, speed: 1.5 }], quality: 'fast', hasAudio: true });
  const meta = await probe(output);
  assert.ok(Math.abs(meta.duration - exported.duration) < .2);
  assert.equal(meta.width, 1280); assert.equal(meta.height, 720); assert.equal(meta.hasAudio, true);
  assert.ok(fs.statSync(output).size > 10000);
  fs.rmSync(output, { force: true });
});

test('incorpora imagem animada no MP4 exportado', async () => {
  const input = path.join(__dirname, '..', 'assets', 'demo.mp4');
  const image = path.join(__dirname, '..', 'assets', 'icon.png');
  const output = path.join(os.tmpdir(), `corta-overlay-${Date.now()}.mp4`);
  await exportVideo(input, output, { duration: 2, width: 1280, height: 720, fps: 30, quality: 'fast', hasAudio: true, cuts: [], overlays: [{ path: image, start: .2, end: 1, size: 20, x: 50, y: 50, animation: 'zoom', animationDuration: .2, opacity: 1 }] });
  const meta = await probe(output);
  assert.ok(meta.duration >= 1.8 && meta.duration <= 2.2);
  assert.ok(fs.statSync(output).size > 10000);
  fs.rmSync(output, { force: true });
});
