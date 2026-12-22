export const WORKFLOW_RECIPES = ['source-report','summary','comparison','translation','draft-report'] as const;
export type WorkflowRecipe = typeof WORKFLOW_RECIPES[number];
export function recommendWorkflow(instruction:string):WorkflowRecipe {
  const value=instruction.toLocaleLowerCase();
  if(/\b(translate|translation|traduis|traduire|traduction)\b/.test(value))return 'translation';
  if(/\b(compare|comparison|comparer|comparaison|écarts)\b/.test(value))return 'comparison';
  if(/\b(extract|extrait|extraire|extraction)\b/.test(value))return 'source-report';
  if(/\b(report|draft|rapport|rédige|rédiger|brouillon)\b/.test(value))return 'draft-report';
  return 'summary';
}
export type WorkflowState = 'planned'|'running'|'awaiting-approval'|'saving'|'complete'|'cancelled'|'failed'|'interrupted';
export type WorkflowStepId = 'extract'|'analyse'|'review'|'save';
export type WorkflowStepState = 'pending'|'running'|'waiting'|'complete'|'cancelled'|'failed'|'interrupted';
export interface WorkflowStep {id:WorkflowStepId;state:WorkflowStepState;startedAt?:string;finishedAt?:string;detail?:string}
export interface WorkflowEvent {sequence:number;at:string;state:WorkflowState;step:WorkflowStepId|null;detail:string}
export interface WorkflowRecord {
  id:string;projectId:string;conversationId:string;recipe:WorkflowRecipe;instruction:string;
  attachments:{id:string;name:string}[];state:WorkflowState;steps:WorkflowStep[];events:WorkflowEvent[];
  createdAt:string;updatedAt:string;messageId?:string;draftId?:string;approvedAt?:string;error?:string;
}
export interface WorkflowAPI {
  list(conversationId:string):Promise<WorkflowRecord[]>;
  prepare(conversationId:string,recipe:WorkflowRecipe,instruction:string):Promise<WorkflowRecord>;
  run(id:string):Promise<WorkflowRecord>;
  approve(id:string):Promise<WorkflowRecord>;
  cancel(id:string):Promise<WorkflowRecord>;
}
