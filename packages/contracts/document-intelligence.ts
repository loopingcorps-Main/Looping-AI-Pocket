export type DocumentKind = 'pdf' | 'docx' | 'xlsx' | 'scan';
export type SourceLocation =
  | { kind: 'page'; page: number }
  | { kind: 'section'; section: string }
  | { kind: 'spreadsheet'; sheet: string; cells: string };
export interface SourceReference { documentId: string; filename: string; location: SourceLocation; }
export interface DocumentFragment { source: SourceReference; content: string; }
export interface DocumentRequest { question: string; approvedDocumentIds: readonly string[]; }
export interface DocumentResult {
  outcome: 'answer' | 'insufficient-evidence' | 'decision-refused';
  text: string;
  sources: readonly SourceReference[];
}
export interface DraftRequest { approvedTemplateId: string; sourceDocumentIds: readonly string[]; relativeOutput: string; }
export interface DraftArtifact { relativePath: string; status: 'awaiting-human-review'; sources: readonly SourceReference[]; }

export interface LocalDocumentIntelligence {
  extract(documentId: string, kind: DocumentKind): AsyncIterable<DocumentFragment>;
  ocr(documentId: string): AsyncIterable<DocumentFragment>;
  search(request: DocumentRequest): Promise<readonly DocumentFragment[]>;
  summarize(request: DocumentRequest): Promise<DocumentResult>;
  extractInformation(request: DocumentRequest): Promise<DocumentResult>;
  generateDocx(request: DraftRequest): Promise<DraftArtifact>;
}
