import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {saveConfig} from '../packages/domain/config.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {createDocumentParser} from '../packages/domain/document-parser.ts';
import {generateWordDraft} from '../packages/domain/document-formats.ts';
import {pdfFixture,workbookFixture} from '../tests/fixtures/phase06-documents.mjs';
import {HardwareMonitor,emptyGraphics} from '../packages/domain/hardware.ts';
import {ModelHub} from '../packages/domain/model-hub.ts';
import {PortableOllamaSupervisor} from '../packages/domain/ollama-portable.ts';
import {OllamaEngine} from '../packages/domain/ollama-engine.ts';
import {InferenceCoordinator} from '../packages/domain/inference-coordinator.ts';
import {ConversationService} from '../packages/domain/conversation-service.ts';
import {inferenceSettings} from '../packages/domain/llama-runtime.ts';

if(!process.argv.includes('--owner-approved-personal-test'))throw new Error('Personal development authorization required');
const source=new Workspace(path.resolve('test-output/development-phase05b-ollama'));
const fixtureIndex=process.argv.indexOf('--fixture');
const root=fixtureIndex<0?path.resolve('test-output/development-phase06-'+randomUUID().slice(0,8)):path.resolve(process.argv[fixtureIndex+1]);
if(!root.startsWith(path.resolve('test-output')+path.sep)||!path.basename(root).startsWith('development-phase06-'))throw new Error('Use an isolated Phase 06 fixture');
if(fixtureIndex<0){fs.mkdirSync(root);fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));}
const workspace=new Workspace(root);workspace.initialize();
if(workspace.deploymentProfile!=='personal')throw new Error('Personal workspace required');
saveConfig(workspace,{schemaVersion:1,theme:'light',diagnostics:false,setupComplete:true,network:'offline',language:'en',performanceProfile:'cpu-only',nvidiaMonitoring:false});
const parse=createDocumentParser(path.resolve('dist/app/document-worker.cjs'));
const projects=new ProjectStore(workspace,parse);
const project=projects.createProject('Cedar fictional document review',null).projects[0],chat=project.conversations[0];
const inputs=[['Invoice.pdf',pdfFixture()],['Notes.docx',generateWordDraft('Cedar grows tomatoes on Mars. The delivery date is 17 May.')],['Budget.xlsx',workbookFixture()]];
const inputDirectory='workspace/synthetic-inputs/'+randomUUID();
workspace.createDirectory(inputDirectory);
const files=inputs.map(([name,bytes])=>{const file=workspace.resolve(inputDirectory+'/'+name,true);fs.writeFileSync(file,bytes);return file;});
projects.importFiles(project.id,chat.id,files);
const report={root,projectId:project.id,conversationId:chat.id,extraction:null,inference:null,generated:null,shutdown:null};
const evidence=workspace.resolve(fixtureIndex<0?'logs/phase06-native.json':'logs/phase06-native-retest-'+randomUUID().slice(0,8)+'.json',true);
const save=()=>fs.writeFileSync(evidence,JSON.stringify(report,null,2));
console.log('Personal synthetic workspace:',root);
fs.writeFileSync(path.resolve('test-output/phase06-native-workspace.txt'),root);
let coordinator,hub;
try{
  const inspected=await projects.inspectDocuments(chat.id);
  const extracted=inspected.projects[0].conversations[0].messages.at(-1);
  report.extraction=extracted;save();
  console.log('Extracted',extracted.sources.length,'source excerpts');
  // A separate disposable workspace prevents changes to the existing Phase 05B test evidence.
  if(fixtureIndex<0)fs.cpSync(source.resolve('engines/ollama'),workspace.resolve('engines/ollama',true),{recursive:true,errorOnExist:true,force:false});
  for(const entry of fs.readdirSync(source.resolve('models'),{withFileTypes:true})){
    if(fixtureIndex<0&&entry.isDirectory()&&(/^(hub-[a-f0-9]{32}|\.model-hub)$/.test(entry.name)))fs.cpSync(source.resolve('models/'+entry.name),workspace.resolve('models/'+entry.name,true),{recursive:true,errorOnExist:true,force:false});
  }
  const hardware=()=>new HardwareMonitor().sample(emptyGraphics(),null,null);
  hub=new ModelHub(workspace,hardware,()=> 'cpu-only');await hub.refresh();
  const model=hub.status().installed.find(item=>item.model?.sha256==='6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e');
  if(!model?.model||model.blocked)throw new Error('Verified Qwen model missing');
  const measured=hardware();inferenceSettings(model.model,measured,'cpu-only','CPU',hub.configuration(model.model.relativePath)?.context);
  await hub.select(model.id);
  const engine=new OllamaEngine(workspace,new PortableOllamaSupervisor(workspace,true));
  coordinator=new InferenceCoordinator(workspace,[engine]);
  await coordinator.scan();const state=await coordinator.load(model.model.relativePath,'CPU',measured,'cpu-only',model.model.sha256,hub.configuration(model.model.relativePath),'ollama');
  if(state.state!=='ready')throw new Error('Native Ollama model load failed: '+state.error);
  const service=new ConversationService(projects,coordinator,()=>hub.status().selected,()=>false,result=>hub.recordInferenceValidation(result));
  const started=Date.now();
  const result=await service.send(chat.id,'According to the attached PDF, Word and Excel files, what is the invoice total, delivery date, and Budget B1 value? Cite [S#] after each fact.');
  const response=result.projects[0].conversations[0].messages.at(-1);
  report.inference={response,state:coordinator.status(),elapsedMs:Date.now()-started};save();
  if(response.role!=='assistant'||!response.sources?.length||coordinator.status().generation!=='complete')throw new Error('No genuine completed document answer');
  const output=projects.saveWordDraft(chat.id,response.id).projects[0].generatedDocuments.at(-1);
  report.generated={file:output,preview:await projects.previewGenerated(project.id,output.id)};save();
  console.log('Genuine answer:',response.text);console.log('Generated:',output.relativePath);
}catch(error){report.error=String(error.message??error);console.error(report.error);process.exitCode=1;}
finally{
  try{await coordinator?.unload();report.shutdown=coordinator?coordinator.status():null;}
  catch(error){report.shutdown={error:String(error.message??error)};process.exitCode=1;}
  await hub?.shutdown();await parse.shutdown();save();console.log('Evidence:',evidence);
}
