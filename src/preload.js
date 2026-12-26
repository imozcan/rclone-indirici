'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  cancel: (id) => ipcRenderer.invoke('jobs:cancel', id),
  status: () => ipcRenderer.invoke('status'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (p) => ipcRenderer.invoke('settings:set', p),
  pickDest: () => ipcRenderer.invoke('pick:dest'),
  pickRclone: () => ipcRenderer.invoke('pick:rclone'),
  add: (text, choose) => ipcRenderer.invoke('jobs:add', text, choose),
  contents: (id) => ipcRenderer.invoke('jobs:contents', id),
  select: (id, excludes) => ipcRenderer.invoke('jobs:select', id, excludes),
  list: () => ipcRenderer.invoke('jobs:list'),
  stop: (id) => ipcRenderer.invoke('jobs:stop', id),
  resume: (id) => ipcRenderer.invoke('jobs:resume', id),
  remove: (id) => ipcRenderer.invoke('jobs:remove', id),
  rename: (id, name) => ipcRenderer.invoke('jobs:rename', id, name),
  openJob: (id) => ipcRenderer.invoke('open:job', id),
  openHistory: (k) => ipcRenderer.invoke('open:history', k),
  connect: (id, secret) => ipcRenderer.invoke('drive:connect', id, secret),
  openGuide: () => ipcRenderer.invoke('open:guide'),
  history: () => ipcRenderer.invoke('history:list'),
  historyRemove: (k) => ipcRenderer.invoke('history:remove', k),
  historyCopy: (k) => ipcRenderer.invoke('history:copy', k),
  historyClear: () => ipcRenderer.invoke('history:clear'),
  onJobs: (cb) => { ipcRenderer.removeAllListeners('jobs'); ipcRenderer.on('jobs', (_e, j) => cb(j)); },
});
