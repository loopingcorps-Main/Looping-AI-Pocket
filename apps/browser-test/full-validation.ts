import type {Workspace} from '../../packages/domain/workspace';
import {randomUUID} from 'node:crypto';
import {generateWordDraft} from '../../packages/domain/document-formats';
// The same harmless synthetic PDF/XLSX fixtures used by the native document regression.
// @ts-expect-error The existing test fixture is a JavaScript module.
import {pdfFixture,workbookFixture} from '../../tests/fixtures/phase06-documents.mjs';

export async function runBrowserChecks(workspace:Workspace,origin:string,token:string){
  const headers={Authorization:'Bearer '+token,Origin:origin,'Content-Type':'application/json'};
  async function post(route:string,input:unknown){const response=await fetch(origin+route,{method:'POST',headers,body:JSON.stringify(input)});const data=await response.json();if(!response.ok)throw new Error(data.error??'Validation request failed');return data;}
  const invoke=async(channel:string,...args:unknown[])=>(await post('/api/invoke',{channel:'pocket:'+channel,args})).result;
  const evidence:Record<string,unknown>={startedAt:new Date().toISOString()};
  const record=()=>workspace.atomicWrite('logs/browser-full-validation.json',JSON.stringify(evidence,null,2));
  const status=await invoke('status');if(!status.preferences.setupComplete)await invoke('initialize',{theme:'dark',diagnostics:false,language:'en',performanceProfile:'cpu-only',nvidiaMonitoring:true});
  const title='Browser test — fictional documents '+randomUUID().slice(0,8);
  const project=(await invoke('projects-create',title,null)).projects.find((item:any)=>item.name===title);
  if(!project)throw new Error('Synthetic project was not created');
  const chat=project.conversations[0],docs=[{name:'Invoice.pdf',bytes:pdfFixture() as Buffer},{name:'Notes.docx',bytes:generateWordDraft('Cedar delivery date is 17 May.')},{name:'Budget.xlsx',bytes:workbookFixture() as Buffer}];
  const upload=await post('/api/upload/start',{kind:'documents',project:project.id,chat:chat.id,files:docs.map(item=>({name:item.name,size:item.bytes.length}))});
  for(const [i,file] of docs.entries()){
    const response=await fetch(origin+'/api/upload/'+upload.id+'/'+i,{method:'PUT',headers:{...headers,'Content-Type':'application/octet-stream'},body:new Uint8Array(file.bytes)});if(!response.ok)throw new Error('Synthetic document transfer failed');
  }
  await post('/api/upload/'+upload.id+'/commit',{});
  const analysed=await invoke('documents-inspect',chat.id),stored=analysed.projects.find((item:any)=>item.id===project.id).conversations[0];
  const report=stored.messages.at(-1),sources=report.sources??[];
  if(!['Invoice.pdf','Notes.docx','Budget.xlsx'].every(name=>sources.some((source:any)=>source.fileName===name)))throw new Error('Missing genuine PDF, DOCX or XLSX source');
  evidence.documents={sourceCount:sources.length,files:[...new Set(sources.map((source:any)=>source.fileName))],citations:sources.map((source:any)=>({file:source.fileName,locator:source.locator,sha256:source.sha256}))};record();console.log('Actual browser API document import and PDF/DOCX/XLSX extraction passed.');
  const workflow=await invoke('workflows-prepare',chat.id,'source-report','');const reviewed=await invoke('workflows-run',workflow.id);
  if(reviewed.state!=='awaiting-approval')throw new Error('Source workflow failed');const approved=await invoke('workflows-approve',workflow.id);
  const updated=(await invoke('projects-list')).projects.find((item:any)=>item.id===project.id);
  if(!updated.generatedDocuments.some((file:any)=>file.id===approved.draftId))throw new Error('Approved Word draft is missing');
  evidence.workflow={state:approved.state,draftId:approved.draftId,path:updated.generatedDocuments.find((file:any)=>file.id===approved.draftId).relativePath};record();console.log('Workflow approval and editable Word generation passed.');
  const models=await invoke('models-refresh');const model=models.installed.find((item:any)=>item.model?.sha256==='6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e');
  if(!model||models.online)throw new Error('Offline model library check failed');
  const update=await invoke('updates-status');if(!update.trustConfigured||update.onlineAuthorized||!update.stagedVersion||update.canInstall)throw new Error('Update staging or native activation policy mismatch');
  const denied=await fetch(origin+'/api/upload/start',{method:'POST',headers,body:JSON.stringify({kind:'documents',files:[{name:'../escape.txt',size:10}]})});if(denied.ok)throw new Error('Unsafe filename accepted');
  const preview=await invoke('privacy-preview',['technical-logs']);evidence.privacy={preview:preview.groups.map((item:any)=>({id:item.id,files:item.files})),deleted:false};
  evidence.models={selected:models.selected,integrity:model.model.sha256,online:models.online};evidence.updates={staged:update.stagedVersion,online:update.onlineAuthorized,nativeActivation:update.canInstall};record();
  console.log('Offline model library, staged update, cleanup preview and path denial passed.');
  const ready=await invoke('inference-load',model.model.relativePath,'CPU','ollama');if(ready.state!=='ready')throw new Error(ready.error??'Local CPU model load failed');
  const actual=await invoke('chat-message',chat.id,'Réponds en français, en une courte phrase : quel est le total de la facture Cedar et la date de livraison ?');
  const final=actual.projects.find((item:any)=>item.id===project.id).conversations[0].messages.at(-1);const inference=await invoke('inference-status');
  if(final.role!=='assistant'||!final.text||inference.generation!=='complete')throw new Error('Genuine document conversation failed');
  evidence.inference={response:final.text,sources:final.sources?.length??0,timings:inference.timings,acceleration:inference.acceleration};record();console.log('Genuine browser document response:',final.text);console.log('Measured tokens/s:',inference.timings.tokensPerSecond);
}
