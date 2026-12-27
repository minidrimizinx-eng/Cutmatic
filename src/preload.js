const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('cortaAPI', {
  isDesktop: true,
  openVideo: () => ipcRenderer.invoke('open-video'),
  importDropped: file => { try { const filePath = webUtils.getPathForFile(file); return filePath ? ipcRenderer.invoke('import-path', filePath) : Promise.resolve(null); } catch (_) { return Promise.resolve(null); } },
  importBytes: (name, data) => ipcRenderer.invoke('import-bytes', name, data), 
  demo: () => ipcRenderer.invoke('demo'),
  analyze: (id, options) => ipcRenderer.invoke('analyze', id, options),
  thumbnails: (id, count) => ipcRenderer.invoke('thumbnails', id, count),
  mediaUrl: id => `corta-media://local/media/${id}`,
  posterUrl: id => `corta-media://local/poster/${id}`,
  thumbnailUrl: (id, index) => `corta-media://local/thumb/${id}/${index}`,
  saveDialog: name => ipcRenderer.invoke('save-dialog', name),
  export: (id, options, output) => ipcRenderer.invoke('export', id, options, output),
  job: id => ipcRenderer.invoke('job', id),
  download: id => ipcRenderer.invoke('reveal', id),
  reveal: id => ipcRenderer.invoke('reveal', id),
  platform: process.platform
});
