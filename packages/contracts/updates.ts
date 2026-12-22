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
  authorizeOnline():Promise<UpdateStatus>;
  revokeOnline():Promise<UpdateStatus>;
  check():Promise<UpdateStatus>;
  download():Promise<UpdateStatus>;
  cancel():Promise<UpdateStatus>;
  install():Promise<UpdateStatus>;
  restore():Promise<UpdateStatus>;
  importOffline():Promise<UpdateStatus>;
  importLocal():Promise<UpdateStatus>;
}
