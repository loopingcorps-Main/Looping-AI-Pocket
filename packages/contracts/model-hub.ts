import type { LocalModel, InferenceSettings, EngineId } from './inference.ts';
import type {BackendId} from './hardware.ts';
export interface HubFile { path: string; bytes: number; sha256: string|null }
export interface HubModel { id: string; repository: string; revision: string; architecture: string|null; license: string|null; quantization: string; files: HubFile[]; bytes: number; blocked: string|null }
export interface ModelConfiguration { context: number; temperature: number; chatTemplate: 'embedded GGUF'|'embedding GGUF'; stopTokens: string[]; settings: InferenceSettings|null; repository: string|null; revision: string|null; ollamaModelfile: string|null }
export interface ModelInferenceEvidence {engine:EngineId;backend:BackendId;runtimeVersion:string;sha256:string;validatedAt:string}
export interface ManagedModel { id: string; name: string; files: HubFile[]; model: LocalModel|null; integrity: 'publisher-verified'|'local-sha256'|'unverified'; integrityPending?:boolean; configuration: ModelConfiguration; blocked: string|null; license?:string|null; inferenceEvidence?:ModelInferenceEvidence[] }
export interface ModelJob { id: string; model: HubModel; state: 'paused'|'downloading'|'verifying'|'complete'|'error'; received: number; speed: number|null; remaining: number; eta: number|null; error: string|null }
export interface ModelHubStatus { online: boolean; institutional: boolean; storage: number|null; jobs: ModelJob[]; installed: ManagedModel[]; selected: string|null; error: string|null; libraryBusy?:boolean; canImportOffline?:boolean }
import type {OnlineApproval} from './online-consent.ts';
export interface ModelHubAPI {
  status():Promise<ModelHubStatus>;
  refresh(verifyContent?:boolean):Promise<ModelHubStatus>;
  authorizeOnline(approval:OnlineApproval):Promise<ModelHubStatus>;
  revokeOnline():Promise<ModelHubStatus>;
  search(query:string,approval:OnlineApproval):Promise<{repository:string;gated:boolean}[]>;
  inspect(repository:string,approval:OnlineApproval):Promise<HubModel[]>;
  download(id:string,approval:OnlineApproval):Promise<ModelHubStatus>;
  pause(id:string):Promise<ModelHubStatus>;
  resume(id:string,approval:OnlineApproval):Promise<ModelHubStatus>;
  cancel(id:string):Promise<ModelHubStatus>;
  importLocal():Promise<ModelHubStatus>;
  remove(id:string):Promise<ModelHubStatus>;
  select(id:string):Promise<ModelHubStatus>;
  configure(id:string,context:number,temperature:number):Promise<ModelHubStatus>;
}
