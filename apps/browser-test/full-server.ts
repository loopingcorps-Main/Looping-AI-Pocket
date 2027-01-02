import fs from 'node:fs';
import {requireOnlineApproval} from '../../packages/contracts/online-consent';
import path from 'node:path';
import http from 'node:http';
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {spawn} from 'node:child_process';
import {Workspace} from '../../packages/domain/workspace';
import {desktopPortableEnvironment} from '../../packages/domain/portable-environment';
import {MAX_MODEL_BYTES} from '../../packages/domain/hugging-face';
import {MAX_UPDATE_BYTES} from '../../packages/domain/update-package';
import {PersonalVault} from '../../packages/domain/personal-vault';
import {PersonalProfiles} from '../../packages/domain/personal-profiles';
import {launchDisplayMode} from '../../packages/contracts/display-mode';
import {BrowserPersonalServices} from './full-services';
import {replyBeforeClose,closeHttpGracefully,ejectAcknowledgement} from './graceful-close';
import {runBrowserChecks} from './full-validation';
import {runNeuroApiSelfTest} from './neuro-validation';
import {APPROVED_RELEASE_PUBLIC_KEY} from '../../packages/domain/update-manager';
import {managedChildLaunch,publishManagedHealth,awaitManagedAcknowledgement,MANAGED_RESTART_EXIT} from '../../packages/domain/update-supervisor';

const root=process.argv[2];
if(!root||!path.isAbsolute(root)||!process.argv.includes('--owner-approved-personal-test'))throw new Error('Approved Personal workspace required');
const ws=new Workspace(root);if(ws.deploymentProfile!=='personal'||!ws.integrity())throw new Error('Invalid Personal workspace');
for(const directory of ['runtime/browser-full/profile','cache/browser-full','temp/browser-full/import','runtime/browser-test'])ws.createDirectory(directory);
const browserRoot=ws.resolve('runtime/browser-full');
const target={platform:process.platform==='darwin'?'darwin-browser':'win32-browser',arch:process.arch,profile:'personal' as const,dataSchema:1 as const};
const assetRoot=__dirname;
const version=process.env.POCKET_MANAGED_CHILD==='1'?JSON.parse(fs.readFileSync(path.join(assetRoot,'browser-version.json'),'utf8')).version:'';
const managed=managedChildLaunch(ws,target,APPROVED_RELEASE_PUBLIC_KEY,version,__filename,process.env);
const lockPath=ws.resolve('runtime/browser-test/session.lock',true);
if(!managed){const lock=fs.openSync(lockPath,'wx',0o600);fs.writeFileSync(lock,String(process.pid));fs.closeSync(lock);}
let services:BrowserPersonalServices;
try{services=new BrowserPersonalServices(ws,browserRoot,assetRoot,managed);}catch(error){if(!managed)fs.unlinkSync(lockPath);throw error;}
const secret=()=>randomBytes(32).toString('base64url');
const vault=new PersonalVault(ws),profiles=new PersonalProfiles(ws);let token:string|null=null,challenge:string|null=null,profileToken:string|null=null;let grant:string|null=secret(),origin='',closing=false,lastSeen=Date.now(),opened=false;
function authentic(header:string|undefined,expected:string|null){if(!header||!expected)return false;const a=Buffer.from(header),b=Buffer.from('Bearer '+expected);return a.length===b.length&&timingSafeEqual(a,b);}
const security={'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin','Cross-Origin-Opener-Policy':'same-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=()'};
function json(res:http.ServerResponse,code:number,data:unknown){res.writeHead(code,{...security,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
async function body(req:http.IncomingMessage){if(req.headers['content-type']!=='application/json')throw new Error('JSON request required');const parts:Buffer[]=[];let size=0;for await(const part of req){size+=part.length;if(size>1024**2)throw new Error('Request too large');parts.push(part);}const value=JSON.parse(Buffer.concat(parts).toString('utf8'));if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid request');return value;}
const assets:Record<string,[string,string]>={'/':['index.html','text/html; charset=utf-8'],'/bridge.js':['bridge.js','text/javascript; charset=utf-8'],'/renderer.js':['renderer.js','text/javascript; charset=utf-8'],'/renderer.css':['renderer.css','text/css; charset=utf-8']};
type Kind='documents'|'models'|'update';
type UploadFile={name:string;size:number;complete:boolean};
type Batch={id:string;kind:Kind;project?:unknown;chat?:unknown;files:UploadFile[];active:http.IncomingMessage|null;committing:boolean};
let batch:Batch|null=null;
const batchDirectory=(id:string)=>'temp/browser-full/import/'+id;
function cleanBatch(value:Batch){
  for(const file of value.files){const relative=batchDirectory(value.id)+'/'+file.name,target=ws.resolve(relative,true);if(fs.existsSync(target))fs.unlinkSync(ws.resolve(relative));}
  fs.rmdirSync(ws.resolve(batchDirectory(value.id)));if(batch===value)batch=null;
}
function startBatch(input:any){
  if(batch||services.isBusy())throw new Error('Another file operation is active');
  if(!services.status().preferences.setupComplete)throw new Error('Complete setup first');
  const kind=input.kind as Kind;if(!['documents','models','update'].includes(kind)||!Array.isArray(input.files)||input.files.length<1||input.files.length>(kind==='documents'?16:kind==='models'?64:1))throw new Error('Invalid file selection');
  const max=kind==='documents'?32*1024**2:kind==='models'?MAX_MODEL_BYTES:MAX_UPDATE_BYTES+1024**2+128;
  const files:UploadFile[]=[],names=new Set<string>();let total=0;
  for(const item of input.files){
    if(!item||typeof item.name!=='string'||item.name.length>220||item.name!==path.basename(item.name)||item.name.includes('/')||item.name.includes('\\')||!Number.isSafeInteger(item.size)||item.size<1||item.size>max)throw new Error('Invalid selected file');
    ws.resolve('temp/browser-full/import/'+item.name,true);const extension=path.extname(item.name).toLowerCase();
    if(kind==='models'&&extension!=='.gguf'||kind==='update'&&extension!=='.pocket-update'||kind==='documents'&&!['.pdf','.docx','.xlsx','.pptx','.csv','.txt','.md','.markdown','.jpg','.jpeg','.png','.webp','.gif','.bmp'].includes(extension))throw new Error('Unsupported selected file');
    const folded=item.name.normalize('NFC').toLowerCase();if(names.has(folded))throw new Error('Duplicate file selection');names.add(folded);total+=item.size;files.push({name:item.name,size:item.size,complete:false});
  }
  if((kind==='models'&&total>MAX_MODEL_BYTES)||ws.availableBytes()<total*2+128*1024**2)throw new Error('Insufficient portable storage for import');
  const id=randomUUID();ws.createDirectory(batchDirectory(id));batch={id,kind,files,project:input.project,chat:input.chat,active:null,committing:false};return {id};
}
async function receive(req:http.IncomingMessage,value:Batch,index:number){
  const file=value.files[index];if(!file||file.complete||value.active||value.committing||req.headers['content-type']!=='application/octet-stream'||Number(req.headers['content-length'])!==file.size)throw new Error('Invalid file upload');
  value.active=req;const relative=batchDirectory(value.id)+'/'+file.name;
  let fd:number|undefined,count=0;
  const documentBytes=value.kind==='documents'?Buffer.alloc(file.size):null;
  try{
    if(!documentBytes)fd=fs.openSync(ws.resolve(relative,true),'wx',0o600);req.setTimeout(60000,()=>req.destroy());
    for await(const chunk of req){ws.assertPresent();count+=chunk.length;if(count>file.size)throw new Error('File exceeded declared size');if(documentBytes){chunk.copy(documentBytes,count-chunk.length);}else{let offset=0;while(offset<chunk.length){const written=fs.writeSync(fd!,chunk,offset,chunk.length-offset);if(written<=0)throw new Error('USB write failed');offset+=written;}}}
    if(count!==file.size)throw new Error('Interrupted file transfer');if(documentBytes)ws.writeProtectedFile(relative,documentBytes,true);else fs.fsyncSync(fd!);file.complete=true;return {bytes:count};
  }catch(error){if(fd!==undefined){fs.closeSync(fd);fd=undefined;}try{if(fs.existsSync(ws.resolve(relative,true)))fs.unlinkSync(ws.resolve(relative));}catch{/* removal */}throw error;}
  finally{documentBytes?.fill(0);if(fd!==undefined)fs.closeSync(fd);value.active=null;}
}
let shutdownTask:Promise<void>|null=null,drainTask:Promise<void>|null=null;
function stopLocalServices():Promise<void>{
  if(shutdownTask)return shutdownTask;
  closing=true;token=null;challenge=null;profileToken=null;grant=null;
  shutdownTask=(async()=>{
    try{
      while(vault.isBusy())await new Promise(resolve=>setTimeout(resolve,100));
      if(batch?.active)batch.active.destroy();
      while(batch?.active||batch?.committing)await new Promise(resolve=>setTimeout(resolve,100));
      if(batch)cleanBatch(batch);
    }finally{try{await services.shutdown();}finally{vault.lock();}}
    console.log('Browser services safely closed.');
  })();return shutdownTask;
}
function drain(exitCode=0):Promise<void>{
  if(drainTask)return drainTask;
  drainTask=(async()=>{
    let code=exitCode;
    try{await stopLocalServices();}catch{code=1;console.error('Pocket shutdown could not be fully confirmed.');}
    finally{
      if(!managed)try{if(fs.readFileSync(ws.resolve('runtime/browser-test/session.lock'),'utf8')===String(process.pid))fs.unlinkSync(lockPath);}catch{}
      await closeHttpGracefully(server);
      process.exitCode=code;if(managed&&process.connected)process.disconnect?.();
    }
  })();return drainTask;
}
function acknowledgeAndDrain(res:http.ServerResponse,code:number,data:unknown,exitCode=0){replyBeforeClose(res,security,code,data,()=>void drain(exitCode));}
async function shutdownReply(res:http.ServerResponse,data:{ready:true}|{closed:true}){
  try{await stopLocalServices();acknowledgeAndDrain(res,200,'ready' in data?ejectAcknowledgement(data):data);}
  catch(error){const message=error instanceof Error?error.message:'Local services could not be stopped';const failure={ready:false,closing:true,error:message.replaceAll(ws.root,'<USB workspace>').slice(0,600)};acknowledgeAndDrain(res,'ready' in data?200:500,'ready' in data?ejectAcknowledgement(failure):failure,1);}
}
const passive=new Set(['pocket:models-revoke','pocket:models-pause','pocket:models-cancel','pocket:updates-revoke','pocket:updates-cancel','pocket:status','pocket:inference-status','pocket:models-status','pocket:updates-status','pocket:projects-list','pocket:workflows-list','pocket:privacy-status']);
const server=http.createServer(async(req,res)=>{
  try{
    if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==new URL(origin).host){json(res,403,{error:'Local host required'});return;}
    const route=req.url??'';
    if(req.method==='GET'&&Object.hasOwn(assets,route)){const [file,type]=assets[route];const assetRelative=path.relative(ws.root,path.join(assetRoot,file)).split(path.sep).join('/');res.writeHead(200,{...security,'Content-Type':type});res.end(fs.readFileSync(ws.resolve(assetRelative)));return;}
    if(req.method!=='POST'&&req.method!=='PUT'){json(res,404,{error:'Unknown request'});return;}
    if(req.headers.origin!==origin||req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin'){json(res,403,{error:'Origin denied'});return;}
    if(route==='/api/session'&&req.method==='POST'){if(!authentic(req.headers.authorization,grant)){json(res,401,{error:'Invalid session grant'});return;}await body(req);grant=null;lastSeen=Date.now();if(managed){publishManagedHealth(ws,managed,process.pid);await awaitManagedAcknowledgement(ws,managed,process.pid);services.enableManaged(managed);}challenge=secret();json(res,200,{challenge,setupRequired:vault.setupRequired(),displayMode:launchDisplayMode(process.argv)});return;}
    if(route==='/api/locked-close'&&req.method==='POST'){
      if(!authentic(req.headers.authorization,challenge)||vault.isBusy()){json(res,403,{error:'Unlock operation active or unauthorized'});return;}
      await body(req);await shutdownReply(res,{closed:true});return;
    }
    if(route==='/api/unlock'&&req.method==='POST'){
      if(closing||!authentic(req.headers.authorization,challenge)){json(res,401,{error:'Launch authorization required'});return;}
      const input=await body(req);lastSeen=Date.now();
      try{await vault.unlock(input.password,input.confirmation);profiles.prepare();}catch(error){vault.lock();json(res,403,{error:error instanceof Error?error.message:'Unlock failed',setupRequired:vault.setupRequired()});return;}
      if(closing){vault.lock();json(res,503,{error:'Session closing'});return;}
      challenge=null;profileToken=secret();json(res,200,{profileToken,profiles:profiles.list(),preferredProfileId:profiles.preferredProfile()});return;
    }
    if(route==='/api/profiles'&&req.method==='POST'){
      if(closing||!authentic(req.headers.authorization,profileToken)){json(res,401,{error:'Profile selection authorization required'});return;}
      lastSeen=Date.now();const input=await body(req);
      if(input.action==='create'){json(res,200,{profiles:profiles.create(input.name)});return;}
      if(input.action==='rename'){json(res,200,{profiles:profiles.rename(input.id,input.name)});return;}
      if(input.action==='delete'){json(res,200,profiles.delete(input.id,input.approved));return;}
      if(input.action==='select'){
        profiles.select(input.id);profileToken=null;token=secret();json(res,200,{token});
        if(process.argv.includes('--validate'))void runBrowserChecks(ws,origin,token).catch(()=>console.error('Browser validation failed'));
        return;
      }
      if(input.action==='close'){await shutdownReply(res,{closed:true});return;}
      if(input.action==='list'){json(res,200,{profiles:profiles.list()});return;}
      json(res,400,{error:'Unknown profile operation'});return;
    }
    if(!authentic(req.headers.authorization,token)){json(res,401,{error:'Authentication required'});return;}
    if(closing){json(res,503,{error:'Session closing'});return;}lastSeen=Date.now();ws.assertPresent();
    if(route==='/api/invoke'&&req.method==='POST'){
      const input=await body(req);
      if(input.channel==='pocket:updates-install'||input.channel==='pocket:updates-restore'){
        if(!managed||batch)throw new Error('Managed browser restart unavailable or file transfer active');
        requireOnlineApproval(input.args?.[0],input.channel.slice('pocket:'.length)+':'+services.updates.approvalIdentity());
        const result=await services.restartForUpdate(input.channel==='pocket:updates-install'?'install':'restore');await stopLocalServices();acknowledgeAndDrain(res,200,{result},MANAGED_RESTART_EXIT);return;
      }
      if(input.channel==='pocket:eject'){if(batch){json(res,200,ejectAcknowledgement({ready:false,error:'Finish or cancel file transfer first'}));return;}await shutdownReply(res,{ready:true});return;}
      if(batch&&!passive.has(input.channel)){json(res,409,{error:'Finish the selected file import first'});return;}
      json(res,200,{result:await services.invoke(input.channel,input.args)});return;
    }
    if(route==='/api/upload/start'&&req.method==='POST'){json(res,200,startBatch(await body(req)));return;}
    const match=/^\/api\/upload\/([a-f0-9-]{36})\/(\d{1,2}|commit|cancel)$/.exec(route);
    if(match&&batch&&batch.id===match[1]){
      const value=batch,action=match[2];
      if(req.method==='PUT'&&/^\d+$/.test(action)){json(res,200,await receive(req,value,Number(action)));return;}
      if(req.method==='POST'&&action==='commit'){
        await body(req);if(value.active||value.committing||!value.files.every(file=>file.complete))throw new Error('Incomplete import');value.committing=true;
        try{const files=value.files.map(file=>ws.resolve(batchDirectory(value.id)+'/'+file.name));const result=await services.importLocal(value.kind,files,value.project,value.chat);json(res,200,{result});}
        finally{value.committing=false;cleanBatch(value);}return;
      }
      if(req.method==='POST'&&action==='cancel'){await body(req);if(value.committing)throw new Error('Wait for model registration to finish');if(value.active)value.active.destroy();const deadline=Date.now()+5000;while(value.active&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,50));if(value.active)throw new Error('Transfer is stopping');cleanBatch(value);json(res,200,{cancelled:true});return;}
    }
    json(res,404,{error:'Unknown request'});
  }catch(error){if(!res.headersSent)json(res,400,{error:(error instanceof Error?error.message:'Local operation failed').replaceAll(ws.root,'<USB workspace>').slice(0,600)});else res.end();}
});
server.on('connect',(_request,socket)=>{socket.on('error',()=>socket.destroy());socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');});
server.on('clientError',(_error,socket)=>socket.destroy());
server.requestTimeout=0;server.headersTimeout=10000;server.maxHeadersCount=40;
const timer=setInterval(()=>{try{ws.assertPresent();if(opened&&!closing&&!vault.isBusy()&&!services.isBusy()&&Date.now()-lastSeen>(token?120000:600000))void drain().catch(()=>{});}catch{void drain().catch(()=>{});}},5000);timer.unref();
server.on('close',()=>clearInterval(timer));process.on('SIGINT',()=>void drain());process.on('SIGTERM',()=>void drain());
process.on('message',message=>{if(managed&&message&&typeof message==='object'&&(message as {shutdown?:unknown}).shutdown===true)void drain();});
async function main(){
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});const address=server.address();if(!address||typeof address==='string')throw new Error('No loopback address');origin='http://127.0.0.1:'+address.port;
  const invoke=(channel:string,args:unknown[]=[],auth='invalid',source=origin)=>fetch(origin+'/api/invoke',{method:'POST',headers:{Authorization:'Bearer '+auth,Origin:source,'Content-Type':'application/json'},body:JSON.stringify({channel,args})});
  const invalid=await invoke('pocket:status'),foreign=await invoke('pocket:status',[],'invalid','https://example.invalid'),protectedData=await invoke('pocket:projects-list');
  if(invalid.status!==401||foreign.status!==403||protectedData.status!==401)throw new Error('Locked session access-control checks failed');
  for(const retired of ['pocket:arbitrary-command','pocket:chat-web-research','pocket:chat-web-cancel']){let denied=false;try{await services.invoke(retired,[]);}catch{denied=true;}if(!denied)throw new Error('Unsupported operation accepted');}
  console.log('Locked browser access-control checks passed.');
  if(process.argv.includes('--diagnostic-api-selftest')){
    // This is never a managed/USB activation route. Only a freshly created
    // disposable companion fixture may opt into the normal-auth HTTP exercise.
    if(managed||path.basename(path.dirname(root))!=='test-output'||!/^companion-ui-[A-Za-z0-9]+$/.test(path.basename(root))||!vault.setupRequired()||!grant)throw Error('Disposable NEURO diagnostic workspace required');
    await runNeuroApiSelfTest(ws,origin,grant,process.argv.includes('--diagnostic-seeded-model'),process.argv.includes('--diagnostic-model-load'));return;
  }
  const browsers=process.platform==='darwin'?['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']:['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'];
  const edge=browsers.find(filename=>fs.existsSync(filename));if(!edge)throw new Error('A compatible installed Edge or Chrome browser is required');
  const profile=process.platform==='darwin'?'runtime/browser-full/darwin-'+process.arch+'-profile':'runtime/browser-full/profile';
  const cache=process.platform==='darwin'?'cache/browser-full-darwin-'+process.arch:'cache/browser-full';ws.createDirectory(profile);ws.createDirectory(cache);
  // This is Pocket's dedicated browser profile, never the user's regular Edge profile.
  ws.createDirectory(profile+'/Default');const preferencePath=profile+'/Default/Preferences';
  const preferenceFile=ws.resolve(preferencePath,true);
  const preferences=fs.existsSync(preferenceFile)?JSON.parse(fs.readFileSync(preferenceFile,'utf8')):{};
  if(!preferences||typeof preferences!=='object'||Array.isArray(preferences))throw new Error('Invalid portable browser preferences');
  if(preferences.credentials_enable_service!==false||preferences.profile?.password_manager_enabled!==false){
    preferences.credentials_enable_service=false;preferences.profile={...preferences.profile,password_manager_enabled:false};
    ws.atomicWrite(preferencePath,JSON.stringify(preferences));
  }
  const env=desktopPortableEnvironment(ws,process.env);
  env.TEMP=env.TMP=env.TMPDIR=ws.resolve('temp/browser-full');
  // Explicit non-managed development diagnostic only: isolate GPU/compositor
  // problems without altering sandbox, proxy, authentication or USB settings.
  const diagnosticSoftwareRender=!managed&&process.argv.includes('--diagnostic-software-render');
  const child=spawn(edge,[
    '--no-pings','--disable-domain-reliability','--user-data-dir='+ws.resolve(profile),'--disk-cache-dir='+ws.resolve(cache),
    '--disable-background-networking','--disable-background-mode','--disable-sync','--disable-component-update',
    '--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp','--disable-features=Translate',
    ...(diagnosticSoftwareRender?['--disable-gpu','--window-size=1250,850']:[]),
    '--no-first-run','--no-default-browser-check','--proxy-server='+origin,'--app='+origin+'/#'+grant
  ],{cwd:root,env,windowsHide:false,stdio:'ignore'});
  child.unref();
  child.once('error',error=>{console.error(error.message);void drain();});child.once('spawn',()=>{opened=true;lastSeen=Date.now();console.log('Full Personal browser workspace opened.');});
}
void main().catch(error=>{console.error(error instanceof Error?error.message:error);process.exitCode=1;void drain(1);});
