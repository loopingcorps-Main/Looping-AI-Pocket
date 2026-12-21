import type { DocumentKind, DocumentResult, SourceReference } from '../contracts/document-intelligence.ts';

export interface ApprovedDocumentReference { documentId: string; filename: string; kind: DocumentKind; }
function validReference(source: SourceReference, approved: readonly ApprovedDocumentReference[]): boolean {
  const document = approved.find(item => item.documentId === source.documentId && item.filename === source.filename);
  if (!document || !source.location) return false;
  if (document.kind === 'pdf' || document.kind === 'scan')
    return source.location.kind === 'page' && Number.isInteger(source.location.page) && source.location.page >= 1;
  if (document.kind === 'xlsx')
    return source.location.kind === 'spreadsheet' && Boolean(source.location.sheet.trim()) &&
      /^[A-Z]{1,3}[1-9]\d*(?::[A-Z]{1,3}[1-9]\d*)?$/.test(source.location.cells);
  return (source.location.kind === 'section' && Boolean(source.location.section.trim())) ||
    (source.location.kind === 'page' && Number.isInteger(source.location.page) && source.location.page >= 1);
}

// Structural gate for a future retrieval/result service; source entailment and
// truthful refusal require real inference acceptance tests and human review.
export function validateInstitutionalResult(result: DocumentResult, approved: readonly ApprovedDocumentReference[]): void {
  if (!['answer','insufficient-evidence','decision-refused'].includes(result.outcome) ||
      typeof result.text !== 'string' || !result.text.trim() || !Array.isArray(result.sources) ||
      result.sources.some(source => !validReference(source, approved))) throw new Error('Invalid or unauthorized source attribution');
  if (result.outcome === 'answer' && result.sources.length === 0) throw new Error('Source attribution required');
}
