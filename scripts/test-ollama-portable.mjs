import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {ModelHub} from '../packages/domain/model-hub.ts';
import {HardwareMonitor,emptyGraphics} from '../packages/domain/hardware.ts';
import {NvidiaMonitor} from '../packages/domain/nvidia-monitor.ts';
import {PortableOllamaSupervisor} from '../packages/domain/ollama-portable.ts';
import {OllamaEngine} from '../packages/domain/ollama-engine.ts';
import {InferenceCoordinator} from '../packages/domain/inference-coordinator.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {ConversationService} from '../packages/domain/conversation-service.ts';
import {inferenceSettings} from '../packages/domain/llama-runtime.ts';
const root=path.resolve(process.argv[2]??'test-output/development-phase05b-ollama');
if(!process.argv.includes('--owner-approved-personal-test'))throw Error('Personal offline development approval required');
const backend=process.argv.includes('--cuda')?'CUDA':'CPU',profile=backend==='CUDA'?'balanced':'cpu-only';
const ws=new Workspace(root);if(ws.deploymentProfile!=='personal')throw Error('Personal workspace required');ws.initialize();
const logDir=ws.resolve('logs');const nvidia=new NvidiaMonitor(ws),hardwareMonitor=new HardwareMonitor();
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let gpu=nvidia.current(true,true);
for(let i=0;i<30&&gpu.state==='pending';i++){await wait(150);gpu=nvidia.current(true,true);}
const hardware=()=>hardwareMonitor.sample(emptyGraphics(),null,nvidia.current(true,true));
const hub=new ModelHub(ws,hardware,()=>profile);await hub.refresh();
const model=hub.status().installed.find(item=>item.model?.sha256==='6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e');
if(!model||model.blocked||!model.model)throw Error('Verified Qwen model not present');
await hub.select(model.id);
const supervisor=new PortableOllamaSupervisor(ws,true),engine=new OllamaEngine(ws,supervisor),coordinator=new InferenceCoordinator(ws,[engine]),projects=new ProjectStore(ws),chatService=new ConversationService(projects,coordinator,()=>hub.status().selected,()=>false,result=>hub.recordInferenceValidation(result));
const evidence={backend,hardware:hardware(),model:{id:model.id,sha256:model.model.sha256,configuration:model.configuration},load:null,turns:[],cancellation:null,shutdown:null};
const prefix=process.argv.includes('--phase08-cancel')?'phase08-usb-cancel':process.argv.includes('--phase08-cpu-selection')?'phase08-usb-explicit-cpu':process.argv.includes('--phase08-validation')?'phase08-usb':'phase05b';
const output=path.join(logDir,prefix+'-'+backend.toLowerCase()+'-native.json');
const save=()=>fs.writeFileSync(output,JSON.stringify(evidence,null,2));
try{
  let measured,preflightError;
  const deadline=Date.now()+90000;
  while(Date.now()<deadline){
    measured=hardware();
    try{inferenceSettings(model.model,measured,profile,backend,hub.configuration(model.model.relativePath)?.context);preflightError=null;break;}
    catch(error){preflightError=String(error.message??error);console.log('Waiting for safe measured resources:',preflightError,'RAM GiB',((measured.memory.freeBytes??0)/1024**3).toFixed(2));await wait(3000);}
  }
  if(preflightError)throw Error('Resource preflight prevented native launch: '+preflightError);
  evidence.hardware=measured;save();
  console.log('Probing official portable Ollama',backend);
  const started=Date.now();await coordinator.scan();
  const ready=await coordinator.load(model.model.relativePath,backend,measured,profile,model.model.sha256,hub.configuration(model.model.relativePath),'ollama');
  evidence.load={state:ready.state,error:ready.error,elapsedMs:Date.now()-started,status:ready};save();
  console.log('Load result',ready.state,ready.error??'',ready.actualModelVramBytes??'VRAM unavailable');
  if(ready.state!=='ready')throw Error('Native Ollama load blocked: '+ready.error);
  const id=projects.createConversation(null).conversations[0].id;
  async function turn(prompt){
    const start=Date.now();let first=null,changes=0,previous='';const samples=[];
    const poll=setInterval(()=>{const state=coordinator.status();if(state.conversationId===id&&state.response&&state.response!==previous){if(first===null)first=Date.now()-start;changes++;previous=state.response;}if(samples.length<40)samples.push({time:Date.now()-start,nvidia:nvidia.current(true,true)});},150);
    try{
      const snapshot=await chatService.send(id,prompt);
      const response=snapshot.conversations.find(x=>x.id===id).messages.at(-1);
      const status=coordinator.status(),result={prompt,role:response.role,text:response.text,generation:status.generation,timings:status.timings,elapsedMs:Date.now()-start,firstObservedDeltaMs:first,distinctObservedUpdates:changes,gpuSamples:samples};evidence.turns.push(result);save();
      console.log('Turn',result.role,result.generation,result.elapsedMs,'ms',result.timings.tokensPerSecond,'tokens/s',response.text);
      if(response.role!=='assistant'||status.generation!=='complete')throw Error('No genuine complete response');
    }finally{clearInterval(poll);}
  }
  if(!process.argv.includes('--cancel-only')){
    await turn('In exactly one English sentence, say that the fictional robot named Cedar grows tomatoes on Mars.');
    await turn('En une phrase en français, rappelle le nom du robot du message précédent et indique ce qu’il cultive.');
  }
  const lengthBefore=projects.list().conversations.find(x=>x.id===id).messages.length;
  let settled=false;
  const pending=chatService.send(id,'Write a long fictional numbered story, at least 100 items, about gardening robots.').finally(()=>{settled=true;});
  const start=Date.now();let observed=false;
  while(Date.now()-start<30000&&!settled){const state=coordinator.status();if(state.state==='generating'&&state.conversationId===id&&state.response){observed=true;break;}await wait(30);}
  if(observed)await coordinator.cancel();
  await pending;const after=projects.list().conversations.find(x=>x.id===id).messages;
  evidence.cancellation={observedDelta:observed,elapsedMs:Date.now()-start,generation:coordinator.status().generation,userRequestStored:after.length>=lengthBefore+1,partialAssistantStored:after.length>lengthBefore+1};save();
  console.log('Cancellation',JSON.stringify(evidence.cancellation));
}catch(error){evidence.error=String(error.message??error);save();console.error(evidence.error);process.exitCode=1;}
finally{
  try{await coordinator.unload();evidence.shutdown={state:coordinator.status().state,enginePid:coordinator.status().enginePid,complete:true};}
  catch(error){evidence.shutdown={complete:false,error:String(error.message??error)};process.exitCode=1;}
  await nvidia.stop();await hub.shutdown();
  const serverLog=ws.resolve('logs/ollama/server.log',true);
  if(fs.existsSync(serverLog))fs.copyFileSync(serverLog,path.join(logDir,prefix+'-'+backend.toLowerCase()+'-server.log'));
  save();console.log('Native evidence:',output);
}
