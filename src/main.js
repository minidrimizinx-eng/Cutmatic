const { app, BrowserWindow, ipcMain, dialog, protocol, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { createBackend } = require('./backend');

app.setPath('userData', path.join(os.tmpdir(), 'corta-rapido-profile'));
app.commandLine.appendSwitch('disable-features', 'MediaRouter');
protocol.registerSchemesAsPrivileged([{ scheme: 'corta-media', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
const backend = createBackend({ desktop: true });
let window;


function createWindow() {
  window = new BrowserWindow({ width: 1440, height: 940, minWidth: 1050, minHeight: 720, title: 'Corta Rápido — editor de cortes', backgroundColor: '#101115', icon: path.join(__dirname, '..', 'assets', 'icon.png'), autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true } });
  window.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

app.whenReady().then(() => {
  protocol.registerFileProtocol('corta-media', (request, callback) => {
    try {
      const parts = new URL(request.url).pathname.split('/').filter(Boolean);
      const item = backend.get(parts[1]);
      const file = parts[0] === 'poster' ? item.poster : parts[0] === 'thumb' ? item.thumbnails[Number(parts[2])] : parts[0] === 'sprite' ? item.thumbnailSprite : item.preview;
      if (!file || !fs.existsSync(file)) return callback({ error: -6 });
      callback({ path: file });
    } catch (error) { console.error('Media protocol:', error.message); callback({ error: -6 }); }
  });
  ipcMain.handle('open-video', async () => {
    const result = await dialog.showOpenDialog(window, { title: 'Importar vídeo', filters: [{ name: 'Vídeos', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'wmv'] }, { name: 'Todos os arquivos', extensions: ['*'] }], properties: ['openFile'] });
    if (result.canceled || !result.filePaths.length) return null;
    return backend.import(result.filePaths[0]);
  });
  ipcMain.handle('import-path', (_, file) => { if (typeof file !== 'string' || !fs.existsSync(file)) throw new Error('Arquivo não encontrado.'); return backend.import(file); });
  ipcMain.handle('import-bytes', (_, name, data) => { const dir = require('./engine').tempDir(); const safe = String(name || 'video.mp4').replace(/[\\/]/g, '_'); const file = path.join(dir, safe); fs.writeFileSync(file, Buffer.from(data)); return backend.import(file, safe); });
  ipcMain.handle('demo', () => backend.demo());
  ipcMain.handle('analyze', (_, id, options) => backend.analyze(id, options));
  ipcMain.handle('thumbnails', (_, id, count) => backend.thumbnails(id, count));
  ipcMain.handle('save-dialog', async (_, name) => {
    const result = await dialog.showSaveDialog(window, { title: 'Exportar vídeo', defaultPath: path.join(app.getPath('videos'), name || 'corta-rapido.mp4'), filters: [{ name: 'Vídeo MP4', extensions: ['mp4'] }] });
    return result.canceled ? null : result.filePath;
  });
  ipcMain.handle('export', (_, id, options, output) => backend.export(id, options, output));
  ipcMain.handle('job', (_, id) => backend.job(id));
  ipcMain.handle('reveal', (_, id) => { const file = backend.reveal(id); if (file) shell.showItemInFolder(file); return true; });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
