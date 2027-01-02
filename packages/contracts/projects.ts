import type {DocumentReadReport} from './document-progress.ts';
import type {VersionComparison} from './document-comparison.ts';
import type {ApprovedTemplate,FormReview,FormReviewInput,AIFormCheckInput,TemplateKind} from './form-review.ts';
import type {DocumentSource} from './documents.ts';
import type {ProjectReportInput,SpreadsheetInspection} from './reports.ts';
import type {ProjectDocumentMap} from './project-links.ts';
export const ASSISTANTS = ['General assistant','Administrative assistant','Document analyst','Data analyst','Procedure assistant','Conciliation assistant','Writing assistant','Custom assistant'] as const;
export interface ChatMessage { id:string; role:'user'|'assistant'|'tool'; text:string; createdAt:string; formReview?:FormReview; engine?:string; modelId?:string; replaces?:string; sources?:DocumentSource[]; documentWarnings?:string[]; documentRead?:DocumentReadReport; policyRefusal?:true; policyRefusalSource?:'local-policy'|'model'|'model-decline'; workflowId?:string; webSources?:DocumentSource[]; webWarnings?:string[]; projectFileIds?:string[] }
export interface ProjectFile { reviewId?:string;reviewRevision?:number; id:string; name:string; relativePath:string; bytes:number; importedAt:string }
export interface TrashedProjectFile {file:ProjectFile;kind:'document'|'generated';deletedAt:string;attachmentIds:string[];purging?:boolean}
export type StoragePreview={kind:'text';text:string;editable:boolean;truncated:boolean;sha256:string}|{kind:'image';dataUrl:string}|{kind:'unavailable';reason:string};
export type StorageAction={action:'edit';text:string;sha256:string}|{action:'trash'|'restore'|'purge';confirmed:true};
export interface Conversation { id:string; title:string; projectId:string|null; assistant:string; modelId:string|null; messages:ChatMessage[]; attachmentIds:string[]; createdAt:string; modifiedAt:string; formCheck?:AIFormCheckInput }
export interface ReviewDraft {id:string;body:string;evidence:string;revision:number;createdAt:string;modifiedAt:string}
export type ReviewAction={action:"new";fromFile?:string;fr:boolean}|{action:"save";id:string;revision:number;body:string}|{action:"approve";id:string;revision:number;format:"pdf"|"docx"|"xlsx";approved:true};
export interface Project { reviewDrafts?:ReviewDraft[]; id:string; name:string; folder:string; documents:ProjectFile[]; generatedDocuments:ProjectFile[]; trashedFiles?:TrashedProjectFile[]; approvedTemplates?:ApprovedTemplate[]; conversations:Conversation[]; assistant:string; modelId:string|null; instructions:string; memory?:string; createdAt:string; modifiedAt:string }
export interface AssistantDraft { id:string; name:string; instructions:string; modelId:string|null; tools:string[]; knowledgeProjectIds:string[] }
export interface ChatSnapshot { projects:Project[]; conversations:Conversation[]; assistants:AssistantDraft[] }
export interface ProjectsAPI {
  list():Promise<ChatSnapshot>;
  resetProfile(profileId:string,confirmation:string,keepBackup:boolean):Promise<{snapshot:ChatSnapshot;archive:string|null}>;
  createProject(name:string,conversationId:string|null):Promise<ChatSnapshot>;
  createConversation(projectId:string|null):Promise<ChatSnapshot>;
  deleteConversation(conversationId:string):Promise<ChatSnapshot>;
  deleteProject(projectId:string):Promise<ChatSnapshot>;
  projectSettings(projectId:string,instructions:string,modelId:string|null,memory?:string):Promise<ChatSnapshot>;
  compareVersions(projectId:string,beforeId:string,afterId:string):Promise<VersionComparison>;
  openFolder():Promise<string|null>;
  importFiles(projectId:string,conversationId:string|null):Promise<ChatSnapshot>;
  dropFiles(projectId:string,conversationId:string|null,files:File[]):Promise<ChatSnapshot>;
  storagePreview(projectId:string,fileId:string):Promise<StoragePreview>;
  storageAction(projectId:string,fileId:string,input:StorageAction):Promise<ChatSnapshot>;
  removeAttachment(conversationId:string,fileId:string):Promise<ChatSnapshot>;
  attachExisting(conversationId:string,fileId:string):Promise<ChatSnapshot>;
  select(conversationId:string,assistant:string,modelId:string|null):Promise<ChatSnapshot>;
  addMessage(conversationId:string,text:string,scope?:'project'|'none'):Promise<ChatSnapshot>;
  retry(conversationId:string):Promise<ChatSnapshot>;
  regenerate(conversationId:string):Promise<ChatSnapshot>;
  assistantDraft(input:Omit<AssistantDraft,'id'>):Promise<ChatSnapshot>;
  projectInstructions(projectId:string,instructions:string):Promise<ChatSnapshot>;
  approveTemplate(projectId:string,fileId:string,kind:TemplateKind):Promise<ChatSnapshot>;
  analyseForm(conversationId:string,input:FormReviewInput):Promise<ChatSnapshot>;
  checkForm(conversationId:string,input:AIFormCheckInput):Promise<ChatSnapshot>;
  saveFormReview(conversationId:string,reviewId:string,text:string):Promise<ChatSnapshot>;
  inspectDocuments(conversationId:string):Promise<ChatSnapshot>;
  analyseDocumentLinks(projectId:string):Promise<ProjectDocumentMap>;
  saveWordDraft(conversationId:string,messageId:string):Promise<ChatSnapshot>;
  inspectSpreadsheet(projectId:string,fileId:string):Promise<SpreadsheetInspection>;
  createReport(conversationId:string,input:ProjectReportInput):Promise<ChatSnapshot>;
  reviewReport(chatId:string,input:ReviewAction):Promise<ChatSnapshot>;
  previewGenerated(projectId:string,fileId:string):Promise<string>;
  exportProjectFile(projectId:string,fileId:string,approved:boolean):Promise<string>;
}
