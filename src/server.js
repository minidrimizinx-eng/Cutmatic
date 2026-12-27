const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { createBackend } = require('./backend');
const { tempDir } = require('./engine');
const backend = createBackend();
const root = path.join(__dirname, '..');
const renderer = path.join(__dirname, 'renderer');
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/mp4' };
function json(res, data, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); }
function serve(res, file, req, download = false) {
  if (!file || !fs.existsSync(file)) { res.writeHead(404); return res.end('Não encontrado'); }
  const stat = fs.statSync(file), size = stat.size;
  const headers = { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (download) headers['Content-Disposition'] = `attachment; filename="${path.basename(file).replace(/[^a-zA-Z0-9._-]/g, '_')}"`;
  const range = req.headers.range;
  let start = 0, end = size - 1, status = 200;
  if (range) { const m = range.match(/bytes=(\d+)-(\d*)/); if (m) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; status = 206; } if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); } headers['Content-Range'] = `bytes ${start}-${end}/${size}`; }
  headers['Content-Length'] = end - start + 1; res.writeHead(status, headers); if (req.method === 'HEAD') return res.end(); fs.createReadStream(file, { start, end }).pipe(res);
}
async function body(req) { let data = ''; for await (const chunk of req) { data += chunk; if (data.length > 2000000) throw new Error('Pedido muito grande.'); } return data ? JSON.parse(data) : {}; }
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://preview.local');
    const p = decodeURIComponent(url.pathname);
    if (p === '/api/demo') return json(res, await backend.demo());
    if (p === '/api/import' && req.method === 'POST') {
      const name = decodeURIComponent(req.headers['x-filename'] || 'video.mp4').replace(/[\\/]/g, '_');
      const dir = tempDir(), file = path.join(dir, name); await pipeline(req, fs.createWriteStream(file)); return json(res, await backend.import(file, name));
    }
    if (p === '/api/overlay-asset' && req.method === 'POST') {
      const dir = tempDir(), temp = path.join(dir, 'asset');
      try {
        await pipeline(req, fs.createWriteStream(temp));
        const result = await backend.addOverlayAsset(url.searchParams.get('video'), temp, url.searchParams.get('name') || 'imagem.png', { width: Number(url.searchParams.get('width')), height: Number(url.searchParams.get('height')) });
        return json(res, result);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
    if (p.startsWith('/api/overlay/')) { const parts = p.split('/'); return serve(res, backend.overlayFile(parts[3], parts[4]), req); }
    if (p === '/api/prepare-preview' && req.method === 'POST') { const d = await body(req); return json(res, await backend.preparePreview(d.id)); }
    if (p === '/api/analyze' && req.method === 'POST') { const d = await body(req); return json(res, await backend.analyze(d.id, d.options)); }
    if (p === '/api/thumbnails' && req.method === 'POST') { const d = await body(req); return json(res, await backend.thumbnails(d.id, d.count)); }
    if (p === '/api/export' && req.method === 'POST') { const d = await body(req); return json(res, backend.export(d.id, d.options)); }
    if (p.startsWith('/api/job/')) return json(res, backend.job(p.split('/').pop()));
    if (p.startsWith('/api/download/')) return serve(res, backend.output(p.split('/').pop()), req, true);
    if (p.startsWith('/api/media/')) return serve(res, backend.get(p.split('/').pop()).preview, req);
    if (p.startsWith('/api/poster/')) return serve(res, backend.get(p.split('/').pop()).poster, req);
    if (p.startsWith('/api/thumb-sprite/')) return serve(res, backend.get(p.split('/')[3]).thumbnailSprite, req);
    if (p.startsWith('/api/thumb/')) { const parts = p.split('/'); return serve(res, backend.get(parts[3]).thumbnails[Number(parts[4])], req); }
    if (p.startsWith('/assets/')) { const file = path.join(root, p); if (file.startsWith(path.join(root, 'assets') + path.sep)) return serve(res, file, req); }
    if (p === '/' || p === '/index.html') return serve(res, path.join(renderer, 'index.html'), req);
    if (['/styles.css', '/theme.css', '/overlays.css', '/app.js', '/icons.js', '/overlay-utils.js'].includes(p)) return serve(res, path.join(renderer, p.slice(1)), req);
    res.writeHead(404); res.end('Não encontrado');
  } catch (error) { console.error(error.message); json(res, { error: error.message }, 400); }
});
const port = Number(process.env.PORT) || 3000;
server.listen(port, '0.0.0.0', () => console.log(`Corta Rápido disponível em http://0.0.0.0:${port}`));
