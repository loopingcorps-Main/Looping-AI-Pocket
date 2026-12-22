import {contextBridge,ipcRenderer,webUtils} from 'electron';
import {createPocketAPI} from '../../../packages/contracts/pocket-client';
const api=createPocketAPI((channel,...args)=>ipcRenderer.invoke(channel,...args),file=>webUtils.getPathForFile(file));
contextBridge.exposeInMainWorld('pocket',api);