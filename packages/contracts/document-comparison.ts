import type {DocumentExcerpt} from './documents.ts';

export const VERSION_COMPARE_EXTENSIONS=/\.(pdf|docx|xlsx|txt|csv|md|markdown)$/i;
export const PROJECT_MEMORY_LIMIT=2000;

export type VersionChange={kind:'added'|'removed'|'changed';before:DocumentExcerpt|null;after:DocumentExcerpt|null};
export interface VersionComparison {
  before:{name:string;sha256:string};
  after:{name:string;sha256:string};
  changes:VersionChange[];
  counts:{added:number;removed:number;changed:number;unchanged:number};
  identicalBytes:boolean;
  limited:boolean;
  warnings:string[];
}
