import {app,BrowserWindow,ipcMain,screen,session} from 'electron';
import path from 'node:path';
import {Workspace} from '../../../packages/domain/workspace';
import {overlayBounds,parseOverlayPanel,validateOverlayOrigin} from '../../../packages/contracts/overlay';

// Development shell only. The verified Personal browser supervisor must supply
// the one-time grant; this host does not implement an alternative data API.
if(process.env.POCKET_NATIVE_OVERLAY_APPROVED!=='1')throw new Error('Native overlay activation is gated');
const root=process.env.POCKET_WORKSPACE;
if(!root||!path.isAbsolute(root)||!['win32','darwin'].includes(process.platform))throw new Error('Approved portable workspace required');
const ws=new Workspace(root);
if(ws.deploymentProfile!=='personal'||!ws.integrity())throw new Error('Invalid Personal workspace');
const origin=validateOverlayOrigin(process.env.POCKET_OVERLAY_ORIGIN);
const grant=process.env.POCKET_OVERLAY_GRANT;
delete process.env.POCKET_OVERLAY_GRANT;
delete process.env.POCKET_OVERLAY_ORIGIN;
if(!grant||!(/^[A-Za-z0-9_-]{43}$/.test(grant)))throw new Error('One-time session grant required');

for(const directory of ['runtime/overlay/profile','runtime/overlay/session','runtime/overlay/crash','runtime/overlay/logs','cache/overlay','temp/overlay'])ws.createDirectory(directory);
app.setPath('appData',ws.resolve('runtime/overlay/profile'));
app.setPath('userData',ws.resolve('runtime/overlay/profile'));
app.setPath('sessionData',ws.resolve('runtime/overlay/session'));
app.setPath('temp',ws.resolve('temp/overlay'));
app.setPath('crashDumps',ws.resolve('runtime/overlay/crash'));
app.setAppLogsPath(ws.resolve('runtime/overlay/logs'));
app.commandLine.appendSwitch('disk-cache-dir',ws.resolve('cache/overlay'));
for(const flag of ['disable-background-networking','disable-http-cache','disable-component-update','disable-sync','no-pings','disable-quic'])app.commandLine.appendSwitch(flag);
app.commandLine.appendSwitch('disable-features','MediaRouter,OptimizationHints,AutofillServerCommunication,Translate');
app.enableSandbox();

let window:BrowserWindow|null=null;
app.whenReady().then(async()=>{
  const local=session.fromPartition('pocket-overlay-memory',{cache:false});
  local.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  local.setPermissionCheckHandler(()=>false);
  local.webRequest.onBeforeRequest((details,callback)=>{
    let allowed=false;
    try{allowed=new URL(details.url).origin===origin||details.url.startsWith('data:image/');}catch{/* deny malformed request */}
    callback({cancel:!allowed});
  });
  const area=screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const loginSize={width:Math.min(560,area.width),height:Math.min(650,area.height)};
  window=new BrowserWindow({...loginSize,x:area.x+Math.floor((area.width-loginSize.width)/2),y:area.y+Math.floor((area.height-loginSize.height)/2),
    show:false,frame:false,transparent:true,backgroundColor:'#00000000',alwaysOnTop:true,skipTaskbar:true,resizable:false,movable:true,hasShadow:false,
    title:'Looping AI Pocket',webPreferences:{preload:path.join(__dirname,'preload.cjs'),session:local,sandbox:true,contextIsolation:true,nodeIntegration:false,spellcheck:false,devTools:false}});
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',event=>event.preventDefault());
  window.webContents.on('will-attach-webview',event=>event.preventDefault());
  window.webContents.on('render-process-gone',()=>app.quit());
  window.on('closed',()=>{window=null;});
  function authorize(event:Electron.IpcMainInvokeEvent){
    if(!window||event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||new URL(event.senderFrame.url).origin!==origin)throw new Error('Overlay caller denied');
    return window;
  }
  ipcMain.handle('pocket-overlay:layout',(event,input)=>{
    const window=authorize(event);
    ws.assertPresent();
    const panel=parseOverlayPanel(input),prior=window.getBounds(),display=screen.getDisplayMatching(prior);
    window.setResizable(panel==='workspace');window.setAlwaysOnTop(panel!=='workspace');window.setSkipTaskbar(panel!=='workspace');
    if(process.platform==='darwin'){if(panel==='workspace')void app.dock?.show();else app.dock?.hide();}
    window.setBounds(overlayBounds(panel,display.workArea,prior),false);
  });
  ipcMain.handle('pocket-overlay:close',event=>{authorize(event);setImmediate(()=>app.quit());});
  await window.loadURL(origin+'/#'+grant);
  window.show();
}).catch(()=>app.exit(1));
app.on('window-all-closed',()=>app.quit());
