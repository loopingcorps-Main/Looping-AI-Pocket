export interface ActivityEvent {
  timestamp: string;
  userId: string;
  question?: string;
  consultedDocuments: readonly string[];
  generatedDrafts: readonly string[];
  result: 'completed' | 'refused' | 'failed' | 'cancelled';
  policyViolation?: string;
  maintenanceActivity?: string;
}
export interface JournalRetention {
  // Null until the council approves a duration. No automatic deletion preapproval.
  approvedMonths: number | null;
  approvalReference: string | null;
}
export const DEFAULT_JOURNAL_RETENTION: Readonly<JournalRetention> = { approvedMonths: null, approvalReference: null };
export function validateJournalRetention(value: JournalRetention): JournalRetention {
  if (value.approvedMonths === null && value.approvalReference === null) return { ...value };
  if (!Number.isSafeInteger(value.approvedMonths) || (value.approvedMonths ?? 0) < 1 ||
      typeof value.approvalReference !== 'string' || !value.approvalReference.trim())
    throw new Error('Retention requires an approved duration and governance reference');
  return { ...value };
}
export interface ProtectedJournalService {
  append(event: ActivityEvent): Promise<void>;
  // Authorized maintenance only. AI receives no journal capability.
  retain(policy: JournalRetention): Promise<void>;
}
