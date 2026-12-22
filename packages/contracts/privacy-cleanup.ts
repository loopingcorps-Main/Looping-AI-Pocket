export const CLEANUP_CATEGORIES=['engine-cache','engine-temp','technical-logs','crash-reports','renderer-session'] as const;
export type CleanupCategory=typeof CLEANUP_CATEGORIES[number];
export interface CleanupGroup {
  id:CleanupCategory;files:number;bytes:number|null;blocked:number;paths:string[];limited:boolean;
}
export interface CleanupPreview {
  id:string;expiresAt:string;groups:CleanupGroup[];files:number;bytes:number;blocked:number;session:boolean;
}
export interface CleanupIssue {path:string;reason:string}
export interface CleanupStatus {
  state:'idle'|'running'|'complete'|'partial'|'cancelled'|'failed';
  totalFiles:number;processedFiles:number;removedFiles:number;removedBytes:number;skippedFiles:number;
  blockedAtPreview:number;session:'not-selected'|'pending'|'cleared'|'failed';sessionCacheBefore:number|null;sessionCacheAfter:number|null;
  issues:CleanupIssue[];error:string|null;
}
export interface PrivacyCleanupAPI {
  preview(categories:CleanupCategory[]):Promise<CleanupPreview>;
  execute(planId:string):Promise<CleanupStatus>;
  status():Promise<CleanupStatus>;
  cancel():Promise<CleanupStatus>;
}
