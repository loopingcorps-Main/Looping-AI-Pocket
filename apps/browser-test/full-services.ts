import os from 'node:os';
import path from 'node:path';
import type {Workspace} from '../../packages/domain/workspace';
import {HardwareMonitor,emptyGraphics,assessBackends,assessEngines,recommendInference} from '../../packages/domain/hardware';
import {NvidiaMonitor} from '../../packages/domain/nvidia-monitor';
import {requireOnlineApproval} from '../../packages/contracts/online-consent';
import {HuggingFaceTransport} from '../../packages/domain/hugging-face';
import {GitHubReleaseTransport} from '../../packages/domain/update-manager';
import {ModelHub} from '../../packages/domain/model-hub';
import {PortableOllamaSupervisor} from '../../packages/domain/ollama-portable';
import {OllamaEngine} from '../../packages/domain/ollama-engine';
import {LocalLlamaEngine} from '../../packages/domain/llama-engine';
import {InferenceCoordinator} from '../../packages/domain/inference-coordinator';
import {ProjectStore} from '../../packages/domain/projects';
import {ProfileReset} from '../../packages/domain/profile-reset';
import {ConversationService} from '../../packages/domain/conversation-service';
import {WorkflowService} from '../../packages/domain/workflows';
import {createDocumentParser} from '../../packages/domain/document-parser';
import {PrivacyCleanupManager} from '../../packages/domain/privacy-cleanup';
import {UpdateManager,UpdateSlots,APPROVED_RELEASE_PUBLIC_KEY} from '../../packages/domain/update-manager';
import {compareVersions} from '../../packages/domain/update-package';
import type {ManagedLaunch} from '../../packages/domain/update-supervisor';
import {loadConfig,saveConfig,defaults,logEvent} from '../../packages/domain/config';
import {parseSettings} from '../../packages/domain/application-policy';
import type {BackendId} from '../../packages/contracts/hardware';
import type {EngineSelection} from '../../packages/contracts/inference';
import type {Preferences,Status} from '../../packages/contracts/pocket';

declare const __POCKET_BROWSER_BUILD_VERSION__:string|undefined;

type Method=(...args:any[])=>unknown|Promise<unknown>;
export class BrowserPersonalServices {
  private config:{preferences:Preferences;recovery:string|null}={preferences:defaults(),recovery:null};
  private configError:string|null=null;
  private readonly monitor=new HardwareMonitor();
  private readonly nvidia:NvidiaMonitor;
  readonly hub:ModelHub;
  readonly inference:InferenceCoordinator;
  readonly projects:ProjectStore;
  readonly conversations:ConversationService;
  readonly workflows:WorkflowService;
  updates:UpdateManager;
  readonly cleanup:PrivacyCleanupManager;
  private readonly parser:ReturnType<typeof createDocumentParser>;
  private readonly methods:Record<string,Method>;
  private readonly workspace:Workspace;
  private readonly version:string;
  private readonly developmentBuild?:string;
  private readonly browserRoot:string;
  private closing=false;
  private shutdownTask:Promise<void>|null=null;
  private importing=false;
  private readonly profileReset:ProfileReset;
  constructor(workspace:Workspace,browserRoot:string,assetRoot=browserRoot,managed?:ManagedLaunch|null){
    if(workspace.deploymentProfile!=='personal')throw new Error('Personal browser mode only');
    this.workspace=workspace;this.browserRoot=browserRoot;
    this.profileReset=new ProfileReset(workspace);
    const target={platform:managed?process.platform==='darwin'?'darwin-browser':'win32-browser':process.platform,arch:process.arch,profile:'personal' as const,dataSchema:1 as const};
    const slots=new UpdateSlots(workspace,target,APPROVED_RELEASE_PUBLIC_KEY);this.version=managed?.slot.version??slots.current().active.version;
    if(!managed&&typeof __POCKET_BROWSER_BUILD_VERSION__==='string')this.developmentBuild=__POCKET_BROWSER_BUILD_VERSION__;
    try{this.config=loadConfig(workspace);}catch(error){this.configError=(error as Error).message;}
    this.nvidia=new NvidiaMonitor(workspace);
    this.hub=new ModelHub(workspace,()=>this.status().hardware,()=>this.config.preferences.performanceProfile??'automatic',new HuggingFaceTransport(fetch));
    this.inference=new InferenceCoordinator(workspace,[new OllamaEngine(workspace,new PortableOllamaSupervisor(workspace,true),()=>this.status().hardware),new LocalLlamaEngine(workspace),new LocalLlamaEngine(workspace,120000,'llamafile')]);
    this.parser=createDocumentParser(path.join(assetRoot,'document-worker.cjs'));
    this.projects=new ProjectStore(workspace,this.parser);
    this.conversations=new ConversationService(this.projects,this.inference,()=>this.hub.status().selected,()=>this.closing,result=>this.hub.recordInferenceValidation(result),()=>this.hub.embeddingCandidate());
    this.workflows=new WorkflowService(workspace,this.projects,this.conversations,chat=>this.conversations.modelReady(chat));
    this.updates=new UpdateManager(workspace,this.version,target,APPROVED_RELEASE_PUBLIC_KEY,new GitHubReleaseTransport(fetch));
    this.cleanup=new PrivacyCleanupManager(workspace,()=>!this.closing&&!this.importing&&!this.workflows.isRunning()&&!this.conversations.isBusy()&&!this.parser.isBusy()&&!this.projects.isDocumentLinkScanBusy()&&!this.inference.isBusy()&&this.inference.status().state==='stopped'&&!this.hub.isBusy()&&!this.updates.isBusy());
    // Do not retain any legacy online grant, even after the host reconnects.
    const approve=requireOnlineApproval;
    const guard=(method:Method):Method=>(...args)=>{this.allowed();return method(...args);};
    const idle=(method:Method):Method=>(...args)=>{this.allowed();if(this.workflows.isRunning()||this.importing||this.projects.isDocumentLinkScanBusy())throw new Error('Another local task is active');return method(...args);};
    const stopped=()=>{if(!['stopped','error'].includes(this.inference.status().state))throw new Error('Unload the engine first');};
    this.methods={
      'status':()=>this.status(),'initialize':input=>this.save(input,true),'preferences':input=>this.save(input,false),
      'models-status':guard(()=>this.hub.status()),'models-refresh':guard((verifyContent=true)=>this.hub.refresh(verifyContent)),
      'models-authorize':guard(approval=>{approve(approval,'models-enable');return this.hub.authorizeOnline();}),'models-revoke':guard(()=>this.hub.revokeOnline()),
      'models-search':guard((query,approval)=>{approve(approval,'models-search:'+query);return this.hub.search(query);}),'models-inspect':guard((repo,approval)=>{approve(approval,'models-inspect:'+repo);return this.hub.inspect(repo);}),
      'models-download':guard((id,approval)=>{approve(approval,'models-download:'+id);return this.hub.download(id);}),'models-pause':guard(id=>this.hub.pause(id)),
      'models-resume':guard((id,approval)=>{approve(approval,'models-resume:'+id);return this.hub.resume(id);}),'models-cancel':guard(id=>this.hub.cancel(id)),
      'models-remove':idle(async id=>{stopped();const result=this.hub.remove(id,this.inference.status().activeModel?.id??null);await this.inference.scan();return result;}),
      'models-select':idle(async id=>{const result=await this.hub.select(id);await this.inference.scan();return result;}),
      'models-configure':idle((id,context,temperature)=>{stopped();return this.hub.configure(id,context,temperature);}),
      'updates-status':guard(()=>{const status=this.updates.status();return {...status,canRestore:status.canRestore&&!!status.previousVersion&&compareVersions(status.previousVersion,'0.4.0')>=0};}),'updates-authorize':guard(approval=>{approve(approval,'updates-enable');return this.updates.authorizeOnline();}),'updates-revoke':guard(()=>this.updates.revokeOnline()),
      'updates-check':guard(approval=>{approve(approval,'updates-check');return this.updates.check();}),'updates-download':guard(approval=>{approve(approval,'updates-download:'+this.updates.approvalIdentity());return this.updates.download();}),'updates-cancel':guard(()=>this.updates.cancel()),
      'updates-install':guard(()=>{throw new Error('Native verified application restart is unavailable in browser testing mode');}),
      'updates-restore':guard(()=>{throw new Error('Native previous-version activation is unavailable in browser testing mode');}),
      'updates-import-offline':guard(()=>{throw new Error('Institutional operation is locked');}),
      'privacy-status':()=>{this.setup();return this.cleanup.status();},'privacy-preview':guard(categories=>this.cleanup.preview(categories)),
      'privacy-execute':guard(id=>{this.cleanup.approvalPreview(id);return this.cleanup.execute(id);}),
      'privacy-cancel':()=>{this.setup();return this.cleanup.cancel();},
      'projects-list':guard(()=>this.projects.list()),'projects-create':idle((name,id)=>this.projects.createProject(name,id)),
      'profile-reset':idle((profileId,confirmation,keepBackup)=>{
        if(this.isBusy()||this.projects.activity.snapshot().task)throw new Error('Finish or cancel all local tasks before resetting this profile');
        if(!this.workspace.activePersonalProfile()||profileId!==this.workspace.activePersonalProfile()?.id||confirmation!=='RESET'||typeof keepBackup!=='boolean')throw new Error('Confirm reset for the active profile');
        this.inference.clear();
        const archive=this.profileReset.reset(profileId,confirmation,keepBackup);
        return {snapshot:this.projects.list(),archive};
      }),
      'chats-create':idle(id=>this.projects.createConversation(id)),
      'projects-delete':idle(id=>{if(this.parser.isBusy()||this.inference.isBusy())throw new Error('Finish the active local task before deleting a project');return this.workflows.deleteProject(id);}),
      'project-settings':idle((id,instructions,model,memory)=>{if(this.conversations.isBusy()||this.parser.isBusy())throw new Error('Another local task is active');return this.projects.projectSettings(id,instructions,model,memory);}),
      'versions-compare':idle((id,before,after)=>{if(this.conversations.isBusy()||this.parser.isBusy()||this.inference.isBusy())throw new Error('Another local task is active');return this.projects.compareVersions(id,before,after);}),
      'chats-delete':idle(chat=>{if(this.parser.isBusy()||this.inference.isBusy())throw new Error('Finish the active local task before deleting a conversation');return this.workflows.deleteConversation(chat);}),
      'projects-open':guard(id=>{const project=this.projects.list().projects.find(item=>item.id===id);return project?this.projects.openFolder(workspace.resolve(project.folder)):null;}),
      'attachment-existing':idle((chat,file)=>this.projects.attachExisting(chat,file)),'attachment-remove':idle((chat,file)=>this.projects.removeAttachment(chat,file)),
      'chat-select':idle((chat,assistant,model)=>this.projects.select(chat,assistant,model)),
      'chat-message':idle((chat,text,scope)=>this.conversations.send(chat,text,undefined,scope)),'chat-retry':idle(chat=>this.conversations.retry(chat,'retry')),'chat-regenerate':idle(chat=>this.conversations.retry(chat,'regenerate')),
      'assistant-draft':guard(input=>this.projects.assistantDraft(input)),
      'project-instructions':idle((project,text)=>this.projects.projectInstructions(project,text)),
      'template-approve':guard((project,file,kind)=>this.projects.approveTemplate(project,file,kind)),
      'form-analyse':idle((chat,input)=>this.projects.analyseForm(chat,input)),'form-ai-check':idle((chat,input)=>{if(this.parser.isBusy())throw new Error('Another document is being checked');return this.conversations.checkForm(chat,input); }),'form-save':idle((chat,review,text)=>this.projects.saveFormReview(chat,review,text)),
      'documents-inspect':idle(chat=>this.projects.inspectDocuments(chat)),'word-save':idle((chat,message)=>this.projects.saveWordDraft(chat,message)),
      'project-document-links':idle(id=>{if(this.conversations.isBusy()||this.parser.isBusy()||this.inference.isBusy())throw new Error('Another local task is active');return this.projects.analyseDocumentLinks(id);}),
      'spreadsheet-inspect':idle((project,file)=>{if(this.conversations.isBusy()||this.parser.isBusy())throw new Error('Another local task is active');return this.projects.inspectSpreadsheet(project,file);}),
      'report-create':idle((chat,input)=>{if(this.conversations.isBusy()||this.parser.isBusy())throw new Error('Another local task is active');return this.projects.createReport(chat,input);}),
      'report-review':idle((chat,input)=>{if(this.parser.isBusy()||this.conversations.isBusy())throw new Error('Another local task is active');return this.projects.reviewReport(chat,input);}),
      'generated-preview':idle((project,file)=>this.projects.previewGenerated(project,file)),
      'project-export':idle((project,file,approved)=>this.projects.exportProjectFile(project,file,approved)),
      'storage-preview':idle((project,file)=>{if(this.conversations.isBusy()||this.parser.isBusy()||this.inference.isBusy())throw new Error('Another local task is active');return this.projects.storagePreview(project,file);}),
      'storage-action':idle((project,file,input)=>{if(this.conversations.isBusy()||this.parser.isBusy()||this.inference.isBusy())throw new Error('Another local task is active');return this.projects.storageAction(project,file,input);}),
      'workflows-list':guard(chat=>this.workflows.list(chat)),'workflows-prepare':idle((chat,recipe,instruction)=>this.workflows.prepare(chat,recipe,instruction)),
      'workflows-run':guard(id=>{if(this.conversations.isBusy()||this.projects.isDocumentLinkScanBusy())throw new Error('Another local task is active');return this.workflows.run(id);}),
      'workflows-approve':idle(id=>this.workflows.approve(id)),'workflows-cancel':guard(id=>this.workflows.cancel(id)),
      'inference-status':guard(()=>({...this.inference.status(),companion:this.projects.activity.snapshot(),documentProgress:this.workspace.isProtectedStorageUnlocked()?this.conversations.progress():null})),'inference-scan':idle(()=>this.inference.scan()),
      'inference-load':idle(async(id,backend,selection='automatic')=>{
        if(typeof id!=='string'||id.length>512||!['CPU','CUDA','Vulkan','Metal'].includes(backend)||!['automatic','llama.cpp','llamafile','ollama'].includes(selection))throw new Error('Invalid inference selection');
        const result=await this.inference.load(id,backend as BackendId,this.status().hardware,this.config.preferences.performanceProfile??'automatic',this.hub.expectedDigest(id),this.hub.configuration(id),selection as EngineSelection);this.hub.recordLoadVerification(result);return result;
      }),
      'inference-unload':idle(()=>this.inference.unload()),'inference-cancel':guard(()=>this.inference.cancel()),'inference-clear':idle(()=>this.inference.clear()),
      'inference-generate':idle(async prompt=>{if(typeof prompt!=='string')throw new Error('Invalid prompt');const result=await this.inference.generate(prompt);this.hub.recordInferenceValidation(result);return result;})
    };
  }
  private setup(){if(this.closing||!this.config.preferences.setupComplete)throw new Error('Complete Personal setup first');this.workspace.assertPresent();}
  private allowed(){this.setup();if(this.profileReset.pending())throw new Error('Reopen Pocket to finish profile reset recovery');if(this.cleanup.isRunning())throw new Error('Privacy cleanup is running');}
  status():Status{
    this.workspace.assertPresent();const enabled=this.config.preferences.nvidiaMonitoring!==false;
    const nvidia=this.nvidia.current(true,enabled);
    const graphics=nvidia.state==='measured'?{...emptyGraphics(),state:'detected' as const,devices:nvidia.devices.map(device=>({vendor:'NVIDIA',vendorId:0x10de,deviceId:device.deviceId,name:device.name,driverVersion:device.driverVersion,active:null,dedicatedMemoryBytes:device.dedicatedMemoryBytes}))}:emptyGraphics();
    const hardware=this.monitor.sample(graphics,process.memoryUsage().rss,nvidia);
    const enginePid=this.inference.status().enginePid;
    return {version:this.version,developmentBuild:this.developmentBuild,runtimeMode:'browser-test',os:os.type()+' '+os.release(),architecture:process.arch,root:this.workspace.root,workspaceId:this.workspace.id,deploymentProfile:'personal',authentication:this.workspace.isProtectedStorageUnlocked()?'password-unlocked':'not-required',protectedStorage:this.workspace.isProtectedStorageUnlocked(),personalProfile:this.workspace.activePersonalProfile()??undefined,storageBytes:this.workspace.availableBytes(),valid:!this.configError,initialized:this.workspace.integrity(),error:this.configError,recovery:this.config.recovery,processes:[{pid:process.pid,type:'Local browser server'},...(enginePid?[{pid:enginePid,type:'Local inference engine'}]:[])],hardware,backends:assessBackends(hardware),recommendation:recommendInference(hardware,this.config.preferences.performanceProfile),engines:assessEngines(this.workspace,hardware.platform,hardware.architecture),preferences:this.config.preferences,policy:{offline:true,profile:path.join(this.browserRoot,process.platform==='darwin'?'darwin-'+process.arch+'-profile':'profile'),temporary:this.workspace.resolve('temp/browser-full'),session:'portable-browser-profile'}};
  }
  private save(input:unknown,setup:boolean):Status{
    if(this.closing||this.cleanup.isRunning()||this.configError)throw new Error(this.configError??'Preferences unavailable');
    if(!setup&&!this.config.preferences.setupComplete)throw new Error('Complete setup first');const value=parseSettings(input);
    if(setup)this.workspace.initialize();
    const preferences:Preferences={...this.config.preferences,...(value.companion?{companion:value.companion}:{}),...(value.companionAlive?{companionAlive:value.companionAlive}:{}),theme:value.theme,diagnostics:value.diagnostics,language:value.language??this.config.preferences.language??'en',performanceProfile:value.performanceProfile??this.config.preferences.performanceProfile??'automatic',nvidiaMonitoring:value.nvidiaMonitoring??this.config.preferences.nvidiaMonitoring??true,setupComplete:setup||this.config.preferences.setupComplete};
    saveConfig(this.workspace,preferences);this.config={preferences,recovery:null};logEvent(this.workspace,preferences.diagnostics,setup?'workspace_initialized':'preferences_updated');return this.status();
  }
  async invoke(channel:unknown,args:unknown):Promise<unknown>{
    if(typeof channel!=='string'||!channel.startsWith('pocket:')||!Array.isArray(args)||args.length>5||!Object.hasOwn(this.methods,channel.slice(7)))throw new Error('Unsupported browser operation');
    if(this.closing)throw new Error('Browser session is closing');return this.methods[channel.slice(7)](...args);
  }
  enableManaged(launch:ManagedLaunch){
    const target={platform:process.platform==='darwin'?'darwin-browser':'win32-browser',arch:process.arch,profile:'personal' as const,dataSchema:1 as const};
    this.updates=new UpdateManager(this.workspace,launch.slot.version,target,APPROVED_RELEASE_PUBLIC_KEY,new GitHubReleaseTransport(fetch),{slots:new UpdateSlots(this.workspace,target,APPROVED_RELEASE_PUBLIC_KEY),runId:launch.runId});
  }
  async restartForUpdate(kind:'install'|'restore'){
    this.allowed();const before=this.updates.status();if(kind==='restore'&&(!before.previousVersion||compareVersions(before.previousVersion,'0.4.0')<0))throw new Error('Previous version does not support encrypted data');if(kind==='install'?!before.canInstall:!before.canRestore)throw new Error('Verified browser restart is unavailable');
    await this.shutdown();const result=kind==='install'?await this.updates.install():await this.updates.restore();
    if(result.phase!==(kind==='install'?'installing':'restoring'))throw new Error('Verified restart was not queued');return result;
  }
  async importLocal(kind:'documents'|'models'|'update',files:string[],project?:unknown,chat?:unknown){
    this.allowed();if(this.importing||this.workflows.isRunning()||this.conversations.isBusy())throw new Error('Another local task is active');this.importing=true;
    try{if(kind==='documents')return this.projects.importFiles(project,chat,files,true);if(kind==='models')return await this.hub.importLocal(files);if(files.length!==1)throw new Error('Select one verified update');return this.updates.importLocal(files[0]);}finally{this.importing=false;}
  }
  isBusy(){return this.importing||this.workflows.isRunning()||this.conversations.isBusy()||this.inference.isBusy()||this.parser.isBusy()||this.projects.isDocumentLinkScanBusy()||this.hub.isBusy()||this.updates.isBusy()||this.cleanup.isRunning();}
  shutdown():Promise<void>{
    if(this.shutdownTask)return this.shutdownTask;
    this.closing=true;
    this.shutdownTask=(async()=>{
      const cleanup=await Promise.allSettled([this.cleanup.shutdown()]);
      const services=await Promise.allSettled([this.workflows.shutdown().finally(()=>this.inference.unload()),this.nvidia.stop(),this.updates.shutdown(),this.hub.shutdown(),this.parser.shutdown()]);
      const failed=[...cleanup,...services].find(result=>result.status==='rejected');if(failed?.status==='rejected')throw failed.reason;
    })();
    return this.shutdownTask;
  }
}
