import { contextBridge, ipcRenderer } from 'electron';
import type { PocketAPI } from '../../../packages/contracts/pocket';
const api: PocketAPI = {
  status: () => ipcRenderer.invoke('pocket:status'),
  initialize: preferences => ipcRenderer.invoke('pocket:initialize', preferences),
  preferences: preferences => ipcRenderer.invoke('pocket:preferences', preferences),
  prepareEject: () => ipcRenderer.invoke('pocket:eject')
};
contextBridge.exposeInMainWorld('pocket', api);
