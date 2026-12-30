import {contextBridge,ipcRenderer} from 'electron';
import type {OverlayPanel} from '../../../packages/contracts/overlay';

// This bridge only changes the presentation geometry. The authenticated local
// web bridge remains the sole route to conversations, files and models.
contextBridge.exposeInMainWorld('pocketOverlay',Object.freeze({
  layout:(panel:OverlayPanel)=>ipcRenderer.invoke('pocket-overlay:layout',panel),
  close:()=>ipcRenderer.invoke('pocket-overlay:close')
}));
