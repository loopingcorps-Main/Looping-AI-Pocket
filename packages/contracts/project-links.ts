export interface LinkEvidence {fileId:string;fileName:string;locator:string;excerpt:string;sha256:string}
export interface DocumentLink {id:string;from:string;to:string;kind:'filename'|'identifier';value:string;evidence:LinkEvidence[]}
export interface ProjectDocumentMap {projectId:string;fileIds:string[];analysedFileIds:string[];links:DocumentLink[];warnings:string[];scannedAt:string;limited:boolean}
