const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('cortaAPI', {
  isDesktop: true,
  openVideo: () => ipcRenderer.invoke('open-video'),
  importDropped: file => { try { const filePath = webUtils.getPathForFile(file); return filePath ? ipcRenderer.invoke('import-path', filePath) : Promise.resolve(null); } catch (_) { return Promise.resolve(null); } },
  importStreamStart: name => ipcRenderer.invoke('import-stream-start', name),
  importStreamWrite: (id, data) => ipcRenderer.invoke('import-stream-write', id, data),
  importStreamFinish: id => ipcRenderer.invoke('import-stream-finish', id),
  importStreamAbort: id => ipcRenderer.invoke('import-stream-abort', id),
  demo: () => ipcRenderer.invoke('demo'),
  preparePreview: id => ipcRenderer.invoke('prepare-preview', id),
  analyze: (id, options) => ipcRenderer.invoke('analyze', id, options),
  thumbnails: (id, count) => ipcRenderer.invoke('thumbnails', id, count),
  addOverlayAsset: (id, name, data, dimensions) => ipcRenderer.invoke('add-overlay-asset', id, name, data, dimensions),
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
