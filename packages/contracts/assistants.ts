export type AssistantCapability = 'search' | 'summarize' | 'extract' | 'draft-docx' | 'translate' | 'analyze-table';
export const ASSISTANTS = [
  { id: 'general', name: 'General Assistant', capabilities: ['search','summarize'] },
  { id: 'secretary', name: 'Administrative Secretary', capabilities: ['search','draft-docx'] },
  { id: 'document', name: 'Document Analyst', capabilities: ['search','summarize','extract'] },
  { id: 'procedure', name: 'Procedure Assistant', capabilities: ['search','summarize'] },
  { id: 'conciliation', name: 'Conciliation Assistant', capabilities: ['search','summarize','draft-docx'] },
  { id: 'writer', name: 'Document Writer', capabilities: ['search','draft-docx'] },
  { id: 'data', name: 'Data Analyst', capabilities: ['search','extract','analyze-table'] },
  { id: 'translator', name: 'Translator', capabilities: ['search','translate'] }
] as const satisfies readonly { id: string; name: string; capabilities: readonly AssistantCapability[] }[];
export type AssistantId = typeof ASSISTANTS[number]['id'];
