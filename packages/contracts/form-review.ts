export type TemplateKind = 'reference-form' | 'checklist' | 'general-template';
export interface ApprovedTemplate {
  fileId:string;
  kind:TemplateKind;
  sha256:string;
  approvedAt:string;
}
export interface FormReviewInput {
  referenceId:string;
  completedId:string;
  checklistId:string|null;
  supportingIds:string[];
}
export interface AIFormCheckInput {
  completedId:string;
  referenceId:string|null;
  checklistId:string|null;
  supportingIds:string[];
  language:'en'|'fr';
}
export interface FormFinding {
  kind:'missing'|'incomplete-section'|'inconsistency'|'missing-support'|'extra-field';
  field:string;
  sources:string[];
}
export interface FormReview {
  id:string;
  createdAt:string;
  referenceName:string;
  completedName:string;
  checklistName:string|null;
  completedFields:number;
  missingFields:number;
  incompleteSections:number;
  potentialInconsistencies:number;
  missingSupportingDocuments:number;
  findings:FormFinding[];
  unparsedSupportingFiles:string[];
}
