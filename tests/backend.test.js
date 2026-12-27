const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBackend } = require('../src/backend');

const demo = path.join(__dirname, '..', 'assets', 'demo.mp4');
const clean = item => fs.rmSync(item.dir, { recursive: true, force: true });

test('importa MP4 sem transcodificar antes da reprodução', async () => {
  const backend = createBackend({ desktop: true });
  const meta = await backend.import(demo, 'teste.mp4');
  const item = backend.get(meta.id);
  try {
    assert.equal(meta.needsProxy, false);
    assert.equal(item.preview, item.path);
    assert.equal(fs.existsSync(path.join(item.dir, 'preview.mp4')), false);
    const prepared = await backend.preparePreview(meta.id);
    assert.equal(prepared.ready, true);
    assert.equal(fs.existsSync(path.join(item.dir, 'preview.mp4')), false);
    const thumbs = await backend.thumbnails(meta.id, 8);
    assert.equal(thumbs.items.length, 8);
    assert.equal(item.thumbnailSprite, null);
  } finally { clean(item); }
});

test('mantém a cópia por blocos no diretório de trabalho do item', async () => {
  const backend = createBackend({ desktop: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corta-work-'));
  const input = path.join(dir, 'teste.mp4');
  fs.copyFileSync(demo, input);
  const meta = await backend.import(input, 'teste.mp4', { dir });
  const item = backend.get(meta.id);
  try {
    assert.equal(item.dir, dir);
    assert.equal(item.path, input);
    assert.ok(fs.existsSync(path.join(dir, 'poster.jpg')));
  } finally { clean(item); }
});

test('converte formato compativel somente quando preparePreview é chamado', async () => {
  const backend = createBackend({ desktop: true });
  const input = path.join(os.tmpdir(), `corta-formato-${Date.now()}.mov`);
  fs.copyFileSync(demo, input);
  const meta = await backend.import(input, 'teste.mov');
  const item = backend.get(meta.id);
  try {
    assert.equal(meta.needsProxy, true);
    assert.equal(fs.existsSync(path.join(item.dir, 'preview.mp4')), false);
    const prepared = await backend.preparePreview(meta.id);
    assert.equal(prepared.ready, true);
    assert.equal(item.previewReady, true);
    assert.ok(fs.existsSync(item.preview));
  } finally {
    clean(item);
    fs.rmSync(input, { force: true });
  }
});

test('armazena imagens de overlay localmente e expõe o arquivo para o player', async () => {
  const backend = createBackend({ desktop: true });
  const meta = await backend.import(demo, 'teste.mp4');
  const item = backend.get(meta.id);
  try {
    const image = fs.readFileSync(path.join(__dirname, '..', 'assets', 'icon.png'));
    const asset = await backend.addOverlayAsset(meta.id, image, 'emoji.png', { width: 64, height: 64 });
    assert.equal(asset.width, 64); assert.ok(asset.url.startsWith('file:'));
    assert.equal(backend.overlayFile(meta.id, asset.id), path.join(item.dir, `overlay-${asset.id}.png`));
    assert.ok(fs.existsSync(backend.overlayFile(meta.id, asset.id)));
  } finally { clean(item); }
});
