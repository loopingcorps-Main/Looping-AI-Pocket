import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {createDocumentParser} from '../packages/domain/document-parser.ts';
import {generateWordDraft} from '../packages/domain/document-formats.ts';
import {pdfFixture,workbookFixture} from '../tests/fixtures/phase06-documents.mjs';
import {WorkflowService} from '../packages/domain/workflows.ts';
import {ConversationService} from '../packages/domain/conversation-service.ts';
import {HardwareMonitor,emptyGraphics} from '../packages/domain/hardware.ts';
import {ModelHub} from '../packages/domain/model-hub.ts';
import {PortableOllamaSupervisor} from '../packages/domain/ollama-portable.ts';
import {OllamaEngine} from '../packages/domain/ollama-engine.ts';
import {InferenceCoordinator} from '../packages/domain/inference-coordinator.ts';
import {inferenceSettings} from '../packages/domain/llama-runtime.ts';

if(!process.argv.includes('--owner-approved-personal-test'))throw new Error('Personal development authorization required');
const fixtureArg=process.argv.indexOf('--fixture');
const onlyArg=process.argv.indexOf('--only');
const requested=new Set(onlyArg<0?['source-report','draft-report','comparison','translation','summary','cancellation']:process.argv[onlyArg+1].split(','));
const root=path.resolve(fixtureArg<0?'test-output/development-phase06-344fd68d':process.argv[fixtureArg+1]);
if(!root.startsWith(path.resolve('test-output')+path.sep)||!path.basename(root).startsWith('development-phase06-'))throw new Error('Use an existing synthetic Phase 06 test workspace');
const ws=new Workspace(root);if(ws.deploymentProfile!=='personal')throw new Error('Personal workspace required');ws.initialize();
const parser=createDocumentParser(path.resolve('dist/app/document-worker.cjs')),projects=new ProjectStore(ws,parser);
const project=projects.createProject('Phase 07 fictional workflows',null).projects[0],chat=project.conversations[0];
const inputDirectory='workspace/phase07-test/'+randomUUID();ws.createDirectory(inputDirectory);
const inputs=[['Invoice.pdf',pdfFixture()],['Notes.docx',generateWordDraft('Cedar grows tomatoes on Mars. The delivery date is 17 May.')],['Budget.xlsx',workbookFixture()]];
const files=inputs.map(([name,bytes])=>{const file=ws.resolve(inputDirectory+'/'+name,true);fs.writeFileSync(file,bytes);return file;});
projects.importFiles(project.id,chat.id,files);
const hardware=()=>new HardwareMonitor().sample(emptyGraphics(),null,null);
const hub=new ModelHub(ws,hardware,()=> 'cpu-only');
const engine=new OllamaEngine(ws,new PortableOllamaSupervisor(ws,true)),coordinator=new InferenceCoordinator(ws,[engine]);
const conversationService=new ConversationService(projects,coordinator,()=>hub.status().selected,()=>false,result=>hub.recordInferenceValidation(result));
const workflow=new WorkflowService(ws,projects,conversationService,()=>coordinator.status().state==='ready');
const evidence={workspace:root,projectId:project.id,conversationId:chat.id,sourceReport:null,aiWorkflows:[],cancellation:null,shutdown:null};
const output=ws.resolve('logs/phase07-native-'+randomUUID().slice(0,8)+'.json',true);
const save=()=>fs.writeFileSync(output,JSON.stringify(evidence,null,2));
const currentProject=()=>projects.list().projects.find(item=>item.id===project.id);
const resultMessage=record=>currentProject().conversations[0].messages.find(message=>message.id===record.messageId);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
try{
  if(requested.has('source-report')){
  const plan=workflow.prepare(chat.id,'source-report','');const countBefore=currentProject().generatedDocuments.length;
  const start=Date.now(),review=await workflow.run(plan.id);
  if(review.state!=='awaiting-approval')throw new Error('Source report failed: '+review.error);
  const beforeApproval=currentProject().generatedDocuments.length;
  const approved=workflow.approve(plan.id),repeated=workflow.approve(plan.id);
  const reportFile=currentProject().generatedDocuments.find(file=>file.id===approved.draftId);
  evidence.sourceReport={plan,review,approved,repeated,beforeApproval,countBefore,afterApproval:currentProject().generatedDocuments.length,elapsedMs:Date.now()-start,message:resultMessage(review),file:reportFile,preview:await projects.previewGenerated(project.id,reportFile.id)};save();
  if(beforeApproval!==countBefore||evidence.sourceReport.afterApproval!==countBefore+1||approved.draftId!==repeated.draftId)throw new Error('Approval or idempotency validation failed');
  console.log('Source report passed; no draft before approval; one after repeated approval.');
  }
  await hub.refresh();const model=hub.status().installed.find(item=>item.model?.sha256==='6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e');
  if(!model?.model||model.blocked)throw new Error('Verified Qwen model missing');
  const measured=hardware();inferenceSettings(model.model,measured,'cpu-only','CPU',hub.configuration(model.model.relativePath)?.context);
  await hub.select(model.id);await coordinator.scan();
  const ready=await coordinator.load(model.model.relativePath,'CPU',measured,'cpu-only',model.model.sha256,hub.configuration(model.model.relativePath),'ollama');
  evidence.load={state:ready.state,model:model.model.sha256,backend:ready.settings?.backend,error:ready.error};save();
  if(ready.state!=='ready')throw new Error('Native local model load failed: '+ready.error);
  for(const [recipe,instruction] of [
    ['draft-report','Report the invoice total, delivery date, and Budget B1 value as three concise facts with source labels.'],
    ['comparison','Compare the PDF invoice total with Budget B1. State whether they agree and give the values.'],
    ['translation','Traduis en français les notes Word sur Cedar et la date de livraison. Conserve le nom et la date.'],
    ['summary','Summarise the PDF invoice and Word notes in two concise sentences. Include the invoice total and delivery date.']
  ].filter(([recipe])=>requested.has(recipe))){
    const plan=workflow.prepare(chat.id,recipe,instruction),before=currentProject().generatedDocuments.length,started=Date.now();
    const review=await workflow.run(plan.id),elapsedMs=Date.now()-started;
    const message=resultMessage(review),status=coordinator.status();
    const generatedBeforeApproval=currentProject().generatedDocuments.length;
    const item={recipe,review,message,generation:status.generation,timings:status.timings,elapsedMs,before,generatedBeforeApproval};
    evidence.aiWorkflows.push(item);save();
    if(review.state!=='awaiting-approval'||!message?.engine||status.generation!=='complete'||before!==generatedBeforeApproval)throw new Error('Genuine workflow failed: '+review.error);
    if(recipe==='draft-report'){
      item.approved=workflow.approve(plan.id);const file=currentProject().generatedDocuments.find(file=>file.id===item.approved.draftId);
      item.file=file;item.preview=await projects.previewGenerated(project.id,file.id);
    }else item.cancelled=await workflow.cancel(plan.id);
    save();console.log(recipe+': '+message.text);
  }
  if(requested.has('cancellation')){
  const pendingPlan=workflow.prepare(chat.id,'draft-report','Write a long numbered fictional report about the source facts and possible gardening scenarios, with at least 100 numbered points.');
  const before=currentProject().generatedDocuments.length,pending=workflow.run(pendingPlan.id);let observed=false;
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){const state=coordinator.status();if(state.state==='generating'&&state.response){observed=true;break;}if(!workflow.isRunning())break;await wait(25);}
  if(observed){await workflow.cancel(pendingPlan.id);}
  const terminal=await pending;
  evidence.cancellation={observedActualDelta:observed,terminal,completedAssistant:currentProject().conversations[0].messages.some(message=>message.workflowId===pendingPlan.id&&message.role==='assistant'),before,after:currentProject().generatedDocuments.length,engine:coordinator.status().state};save();
  if(!observed||terminal.state!=='cancelled'||evidence.cancellation.completedAssistant||evidence.cancellation.after!==before)throw new Error('Genuine generation cancellation was not confirmed');
  console.log('Genuine workflow generation cancelled after an observed delta.');
  }
}catch(error){evidence.error=String(error.message??error);console.error(evidence.error);process.exitCode=1;}
finally{
  try{await workflow.shutdown();await coordinator.unload();evidence.shutdown={state:coordinator.status().state,enginePid:coordinator.status().enginePid};}
  catch(error){evidence.shutdown={error:String(error.message??error)};process.exitCode=1;}
  await hub.shutdown();await parser.shutdown();save();console.log('Evidence:',output);
}
