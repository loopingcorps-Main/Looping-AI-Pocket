import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {spawn} from 'node:child_process';
import {Workspace} from '../../packages/domain/workspace';
import {HardwareMonitor,emptyGraphics} from '../../packages/domain/hardware';
import {ModelHub} from '../../packages/domain/model-hub';
import {PortableOllamaSupervisor} from '../../packages/domain/ollama-portable';
import {OllamaEngine} from '../../packages/domain/ollama-engine';
import {InferenceCoordinator} from '../../packages/domain/inference-coordinator';
import {ProjectStore} from '../../packages/domain/projects';
import {ConversationService} from '../../packages/domain/conversation-service';
import {desktopPortableEnvironment} from '../../packages/domain/portable-environment';

const QWEN_SHA='6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e';
const MAX_BODY=64*1024;
function secret(){return randomBytes(32).toString('base64url');}
function authentic(header:string|undefined,expected:string|null):boolean{
  if(!header||!expected)return false;
  const a=Buffer.from(header),b=Buffer.from('Bearer '+expected);
  return a.length===b.length&&timingSafeEqual(a,b);
}
const root=process.argv[2];
if(!root||!path.isAbsolute(root)||!process.argv.includes('--owner-approved-personal-test'))throw new Error('An approved Personal workspace is required');
const workspace=new Workspace(root);
if(workspace.deploymentProfile!=='personal'||!workspace.integrity())throw new Error('Valid Personal workspace required');
for(const name of ['runtime/browser-test','runtime/browser-test/profile','cache/browser-test','temp/browser-test'])workspace.createDirectory(name);
const lockPath=workspace.resolve('runtime/browser-test/session.lock',true);
const lock=fs.openSync(lockPath,'wx',0o600);fs.writeFileSync(lock,String(process.pid));fs.closeSync(lock);
let closing=false,busy=false,lastSeen=Date.now(),browserOpened=false;
let browserGrant:string|null=secret();const token=secret();
const monitor=new HardwareMonitor();
const hardware=()=>monitor.sample(emptyGraphics(),process.memoryUsage().rss);
const hub=new ModelHub(workspace,hardware,()=> 'cpu-only');
const engine=new OllamaEngine(workspace,new PortableOllamaSupervisor(workspace,true));
const inference=new InferenceCoordinator(workspace,[engine]);
const projects=new ProjectStore(workspace);
const conversations=new ConversationService(projects,inference,()=>hub.status().selected,()=>closing,result=>hub.recordInferenceValidation(result));
let origin='';let server:http.Server;
function state(){return {inference:inference.status(),chats:projects.list(),hardware:hardware(),model:hub.status().installed.find(item=>item.model?.sha256===QWEN_SHA)?.name??'Qwen2.5-1.5B-Instruct Q4_K_M',busy};}
async function exclusive<T>(work:()=>Promise<T>):Promise<T>{
  if(busy||closing)throw new Error('A local operation is already active');
  busy=true;try{return await work();}finally{busy=false;}
}
async function load(){return exclusive(async()=>{
  if(inference.status().state==='ready')return state();
  await hub.refresh();const model=hub.status().installed.find(item=>item.model?.sha256===QWEN_SHA);
  if(!model?.model||model.blocked)throw new Error('Verified Qwen model is unavailable');
  if(hub.status().selected!==model.model.relativePath)await hub.select(model.id);
  const ready=await inference.load(model.model.relativePath,'CPU',hardware(),'cpu-only',QWEN_SHA,hub.configuration(model.model.relativePath),'ollama');
  if(ready.state!=='ready')throw new Error(ready.error??'Local model did not load');return state();
});}
const headers={'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin','Cross-Origin-Opener-Policy':'same-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=()'};
function json(res:http.ServerResponse,code:number,data:unknown){res.writeHead(code,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
async function body(req:http.IncomingMessage):Promise<Record<string,unknown>>{
  if(req.headers['content-type']!=='application/json')throw new Error('Expected JSON request');
  let total=0;const parts:Buffer[]=[];for await(const part of req){total+=part.length;if(total>MAX_BODY)throw new Error('Request exceeds limit');parts.push(part);}
  const value=JSON.parse(Buffer.concat(parts).toString('utf8'));if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Expected JSON object');return value;
}
function removeLock(){try{if(fs.readFileSync(workspace.resolve('runtime/browser-test/session.lock'),'utf8')===String(process.pid))fs.unlinkSync(lockPath);}catch{/* USB unavailable */}}
async function stop(){
  if(closing)return;closing=true;
  try{await inference.unload();await hub.shutdown();}
  finally{removeLock();server.close();server.closeAllConnections();}
}
const actions:Record<string,(input:Record<string,unknown>)=>unknown|Promise<unknown>>={
  '/api/status':()=>state(),'/api/load':()=>load(),
  '/api/new':()=>exclusive(async()=>projects.createConversation(null)),
  '/api/send':input=>exclusive(async()=>{if(inference.status().state!=='ready')throw new Error('Load the local model first');return conversations.send(input.chat,input.text);}),
  '/api/retry':input=>exclusive(async()=>conversations.retry(input.chat,'retry')),
  '/api/regenerate':input=>exclusive(async()=>conversations.retry(input.chat,'regenerate')),
  '/api/cancel':()=>inference.cancel(),'/api/unload':()=>exclusive(async()=>inference.unload()),
  '/api/stop':async()=>{await inference.unload();setTimeout(()=>void stop(),100);return {stopped:true};}
};
const assets:Record<string,[string,string]>={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8']};
server=http.createServer(async(req,res)=>{
  try{
    if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==new URL(origin).host){json(res,403,{error:'Local host required'});return;}
    const route=req.url??'';
    if(req.method==='GET'&&Object.hasOwn(assets,route)){
      const [file,type]=assets[route];const relative='runtime/browser-test/'+file;const contents=fs.readFileSync(workspace.resolve(relative));res.writeHead(200,{...headers,'Content-Type':type});res.end(contents);return;
    }
    if(req.method!=='POST'||(!Object.hasOwn(actions,route)&&route!=='/api/session')){json(res,404,{error:'Unknown request'});return;}
    if(req.headers.origin!==origin||req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin'){json(res,403,{error:'Origin denied'});return;}
    if(route==='/api/session'){
      if(!authentic(req.headers.authorization,browserGrant)){json(res,401,{error:'Invalid or expired test session'});return;}
      await body(req);browserGrant=null;lastSeen=Date.now();json(res,200,{token});return;
    }
    if(!authentic(req.headers.authorization,token)){json(res,401,{error:'Authentication required'});return;}
    if(closing){json(res,503,{error:'Session closing'});return;}
    lastSeen=Date.now();workspace.assertPresent();const input=await body(req);const result=await actions[route](input);json(res,200,result);
  }catch(error){if(!res.headersSent)json(res,400,{error:(error instanceof Error?error.message:'Operation failed').replaceAll(workspace.root,'<USB workspace>').slice(0,500)});else res.end();}
});
server.on('connect',(_request,socket)=>socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'));
server.requestTimeout=180000;server.headersTimeout=10000;server.maxHeadersCount=40;
const idle=setInterval(()=>{if(browserOpened&&!busy&&Date.now()-lastSeen>120000)void stop().catch(()=>{});},5000);idle.unref();
process.on('SIGINT',()=>void stop());process.on('SIGTERM',()=>void stop());
server.on('close',()=>clearInterval(idle));
async function main(){
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();if(!address||typeof address==='string')throw new Error('Local server unavailable');origin='http://127.0.0.1:'+address.port;
  const request=(route:string,input:unknown={},auth:string|undefined=token,requestOrigin=origin)=>fetch(origin+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:requestOrigin,...auth?{Authorization:'Bearer '+auth}:{}},body:JSON.stringify(input)});
  const unauthorized=await request('/api/status',{},'invalid');const foreign=await request('/api/status',{},token,'https://example.invalid');
  if(unauthorized.status!==401||foreign.status!==403)throw new Error('Browser access control test failed');
  console.log('Browser access controls passed; loopback only.');
  if(process.argv.includes('--validate')){
    console.log('Loading the verified USB model for genuine inference validation.');await load();
    const chat=projects.createConversation(null).conversations[0];await exclusive(()=>conversations.send(chat.id,'Reply in one short sentence: a fictional robot called Cedar grows tomatoes on Mars.'));
    const result=inference.status();if(result.generation!=='complete'||!result.response.trim())throw new Error(result.error??'Genuine model test failed');
    workspace.atomicWrite('logs/browser-test-validation.json',JSON.stringify({at:new Date().toISOString(),model:QWEN_SHA,authorization:'PASS',response:result.response,timings:result.timings,acceleration:result.acceleration},null,2));
    console.log('Genuine model response:',result.response);console.log('Measured tokens/s:',result.timings.tokensPerSecond);
  }
  const edge='C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  if(!fs.existsSync(edge))throw new Error('Microsoft Edge is not available');
  const env=desktopPortableEnvironment(workspace,process.env);env.TEMP=env.TMP=env.TMPDIR=workspace.resolve('temp/browser-test');
  const child=spawn(edge,['--user-data-dir='+workspace.resolve('runtime/browser-test/profile'),'--disk-cache-dir='+workspace.resolve('cache/browser-test'),'--disable-background-networking','--disable-sync','--disable-component-update','--no-first-run','--no-default-browser-check','--proxy-server='+origin,'--app='+origin+'/#'+browserGrant],{cwd:workspace.root,env,windowsHide:false,stdio:'ignore'});
  child.once('error',error=>{console.error('Browser failed to start:',error.message);void stop();});
  child.once('spawn',()=>{browserOpened=true;lastSeen=Date.now();console.log('Personal browser test started.');});
}
void main().catch(async error=>{console.error(error instanceof Error?error.message:error);await stop();process.exitCode=1;});
