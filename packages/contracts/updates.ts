import type {OnlineApproval} from './online-consent.ts';
export const UPDATE_REPOSITORY='loopingcorps-Main/Looping-AI-Pocket';
export interface UpdateCandidate {
  version:string;
  tag:string;
  name:string;
  size:number;
  sha256:string;
  releaseNotes:string;
  url:string;
}
export interface UpdateStatus {
  currentVersion:string;
  latestCompatibleVersion:string|null;
  stagedVersion:string|null;
  releaseNotes:string|null;
  phase:'idle'|'checking'|'available'|'no-update'|'downloading'|'verified'|'installing'|'installed'|'restoring'|'restored'|'error'|'blocked';
  downloadedBytes:number;
  totalBytes:number|null;
  candidateBytes?:number|null;
  approvalIdentity?:string;
  message:string|null;
  onlineAuthorized:boolean;
  canCheck:boolean;
  canDownload:boolean;
  canInstall:boolean;
  canRestore:boolean;
  canImportOffline:boolean;
  canImportLocal:boolean;
  trustConfigured:boolean;
  managedRestart:boolean;
  lastResult:string|null;
  previousVersion:string|null;
}
export interface UpdatesAPI {
  status():Promise<UpdateStatus>;
  authorizeOnline(approval:OnlineApproval):Promise<UpdateStatus>;
  revokeOnline():Promise<UpdateStatus>;
  check(approval:OnlineApproval):Promise<UpdateStatus>;
  download(approval:OnlineApproval):Promise<UpdateStatus>;
  cancel():Promise<UpdateStatus>;
  install(approval:OnlineApproval):Promise<UpdateStatus>;
  restore(approval:OnlineApproval):Promise<UpdateStatus>;
  importOffline():Promise<UpdateStatus>;
  importLocal():Promise<UpdateStatus>;
}
