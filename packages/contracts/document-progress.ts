export type EmbeddingOutcome='pending'|'running'|'semantic'|'fallback'|'not-available'|'not-needed';
export interface DocumentReadReport {
  totalFiles:number;
  checkedFiles:number;
  readableFiles:number;
  chunks:number;
  embedding:EmbeddingOutcome;
  embeddingReason?:'adapter'|'memory'|'timeout'|'unavailable'|'invalid'|'model'|'space'|'runtime-api'|'failed';
  embeddingHttpStatus?:number;
  queryEmbedded:boolean;
  vectorsCreated:number;
  vectorsCached:number;
  vectorsPlanned:number;
  embeddingRetries?:number;
  vectorsSkipped?:number;
  summaryPassesCompleted?:number;
  summaryPassesPlanned?:number;
  filesUsed:number;
  excerptsUsed:number;
}
export interface DocumentReadProgress extends DocumentReadReport {
  conversationId:string;
  phase:'reading'|'embedding'|'ranking'|'summarising'|'generating';
  currentFile?:string;
}
