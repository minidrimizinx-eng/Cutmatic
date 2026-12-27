import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';

const target = path.resolve('.cache/corta-build/ffmpeg.exe');
if (fs.existsSync(target) && fs.statSync(target).size > 1000000) {
  console.log('FFmpeg para Windows já está disponível.');
  process.exit(0);
}
fs.mkdirSync(path.dirname(target), { recursive: true });
const url = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-win32-x64.gz';
console.log('Baixando FFmpeg 6.1.1 para Windows…');
const response = await fetch(url, { headers: { 'User-Agent': 'CortaRapido-Build/1.0' } });
if (!response.ok) throw new Error(`Não foi possível baixar FFmpeg: ${response.status}`);
await pipeline(response.body, zlib.createGunzip(), fs.createWriteStream(target));
console.log(`FFmpeg pronto: ${(fs.statSync(target).size / 1024 / 1024).toFixed(1)} MB`);
