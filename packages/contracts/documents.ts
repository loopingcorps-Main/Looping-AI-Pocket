export interface DocumentExcerpt {
  locator:string;
  text:string;
}
export interface DocumentSource extends DocumentExcerpt {
  label:string;
  fileId:string;
  fileName:string;
  sha256:string;
  webUrl?:string;
  retrievedAt?:string;
}
export interface DocumentExtraction {
  excerpts:DocumentExcerpt[];
  truncated:boolean;
  warnings:string[];
}
