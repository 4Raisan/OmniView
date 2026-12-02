const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  readLegacyDoc: bytes => ipcRenderer.invoke('read-legacy-doc', bytes),
  getVersion: () => ipcRenderer.invoke('get-version'),
  checkUpdates: (force = false) => ipcRenderer.invoke('check-updates', Boolean(force)),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  cancelUpdate: () => ipcRenderer.invoke('cancel-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  openUpdateRelease: () => ipcRenderer.invoke('open-update-release'),
  supportProject: () => ipcRenderer.invoke('support-project'),
  openDiscussions: () => ipcRenderer.invoke('open-discussions'),
  onUpdateStatus: callback => ipcRenderer.on('update-status', (_event, status) => callback(status)),
  showMenu: (name, x, y) => ipcRenderer.send('show-menu', { name, x, y }),
  openFiles: () => ipcRenderer.invoke('pick-files'),
  recentFiles: () => ipcRenderer.invoke('recent-files'),
  openRecent: id => ipcRenderer.invoke('open-recent', id),
  clearRecents: () => ipcRenderer.invoke('clear-recents'),
  openDropped: files => {
    const paths = Array.from(files).map(file => webUtils.getPathForFile(file));
    return paths.every(Boolean) ? ipcRenderer.invoke('open-dropped', paths).then(() => true) : Promise.resolve(false);
  },
  fullscreen: () => ipcRenderer.invoke('fullscreen'),
  print: () => ipcRenderer.invoke('print'),
  saveFile: (name, bytes) => ipcRenderer.invoke('save-file', { name, bytes }),
  saveText: payload => ipcRenderer.invoke('save-text', payload),
  saveDraft: payload => ipcRenderer.invoke('save-draft', payload),
  discardDraft: token => ipcRenderer.send('discard-draft', token),
  confirmEditClose: name => ipcRenderer.invoke('confirm-edit-close', name),
  releaseEditFile: token => ipcRenderer.send('release-edit-file', token),
  releaseMedia: token => ipcRenderer.send('release-media', token),
  onMedia: callback => ipcRenderer.on('open-media', (_event, file) => callback(file)),
  onImage: callback => ipcRenderer.on('open-image', (_event, file) => callback(file)),
  allowClose: () => ipcRenderer.send('allow-close'),
  cancelClose: () => ipcRenderer.send('cancel-close'),
  onRequestClose: callback => ipcRenderer.on('request-close', () => callback()),
  allowReload: () => ipcRenderer.send('allow-reload'),
  cancelReload: () => ipcRenderer.send('cancel-reload'),
  onRequestReload: callback => ipcRenderer.on('request-reload', () => callback()),
  onFile: callback => {
    ipcRenderer.on('open-file', (_event, file) => callback(file));
    ipcRenderer.send('viewer-ready');
  },
  onPrint: callback => ipcRenderer.on('print-document', () => callback()),
  onSave: callback => ipcRenderer.on('save-document', (_event, saveAs) => callback(saveAs)),
  onClose: callback => ipcRenderer.on('close-document', () => callback())
});
