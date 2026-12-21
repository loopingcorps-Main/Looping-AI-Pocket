import fs from 'node:fs';
import type { AssistantCapability, AssistantId } from '../contracts/assistants.ts';
import { ASSISTANTS } from '../contracts/assistants.ts';
import type { Workspace } from './workspace.ts';

export type InstitutionalRole = 'operator' | 'reviewer' | 'administrator' | 'maintainer';
export type InstitutionalAction = 'read-source' | 'create-draft' | 'use-model' | 'use-tool' |
  'network' | 'email' | 'delete' | 'modify-original' | 'decide-liability' | 'write-journal' |
  'install-model' | 'maintain-configuration' | 'read-journal' | 'validate-draft';
export interface TrustedSession {
  userId: string;
  role: InstitutionalRole;
  authenticated: boolean;
  expiresAt: number;
  locked: boolean;
}
export interface ApprovedSource { relativePath: string; classification: 'general' | 'nominative'; councilApproval: boolean; nationalDirectiveConformity?: boolean; }
export interface InstitutionalContext {
  session: TrustedSession | null;
  emergencyStopped: boolean;
  governanceApproved: boolean;
  assistantId: AssistantId;
  approvedCapabilities: readonly AssistantCapability[];
  approvedSources: readonly ApprovedSource[];
  approvedModelIds: readonly string[];
  approvedTools: readonly AssistantCapability[];
}
export interface InstitutionalRequest {
  actor: 'ai' | 'trusted-service';
  action: InstitutionalAction;
  relativePath?: string;
  modelId?: string;
  tool?: AssistantCapability;
}
export type PolicyDecision = { allowed: true; path?: string } | { allowed: false; reason: string };
const refused = (reason: string): PolicyDecision => ({ allowed: false, reason });
const allowed = (path?: string): PolicyDecision => ({ allowed: true, ...(path ? { path } : {}) });
const DRAFT_NAME = /^\d{4}-\d{2}-\d{2}_[\p{L}\p{N}_-]+_brouillon\.docx$/u;

export function institutionalAvailability(context: Pick<InstitutionalContext,'session'|'emergencyStopped'|'governanceApproved'>, now = Date.now()): PolicyDecision {
  if (!context.governanceApproved || context.emergencyStopped) return refused('Deployment inactive or emergency stopped');
  const session = context.session;
  if (!session?.authenticated || !session.userId || session.locked || !Number.isFinite(session.expiresAt) || session.expiresAt <= now) return refused('Authentication required');
  if (!['operator','reviewer','administrator','maintainer'].includes(session.role)) return refused('Unknown role');
  return allowed();
}

// Trusted service supplies identity, approvals and action provenance; model/renderer
// input must never construct this context. No AI dispatch or protected journal exists yet.
export function authorizeInstitutional(workspace: Workspace, context: InstitutionalContext, request: InstitutionalRequest, now = Date.now()): PolicyDecision {
  if (workspace.deploymentProfile !== 'institutional') return refused('Wrong deployment profile');
  const availability = institutionalAvailability(context,now);
  const session = context.session;
  if (!availability.allowed) return availability;
  if (!session) return refused('Authentication required');
  if (request.actor === 'trusted-service') {
    if (request.action === 'write-journal') return allowed();
    if (request.action === 'read-journal' && ['administrator','maintainer'].includes(session.role)) return allowed();
    if (request.action === 'maintain-configuration' && session.role === 'maintainer') return allowed();
    if (request.action === 'install-model' && session.role === 'maintainer' && request.modelId && context.approvedModelIds.includes(request.modelId)) return allowed();
    if (request.action === 'validate-draft' && ['operator','reviewer'].includes(session.role)) return allowed();
    return refused('Trusted operation not approved for role');
  }
  if (request.actor !== 'ai' || !['operator','reviewer'].includes(session.role)) return refused('AI use not permitted for role');
  const assistant = ASSISTANTS.find(item => item.id === context.assistantId);
  const capability = (name: AssistantCapability) => assistant?.capabilities.some(item => item === name) && context.approvedCapabilities.includes(name);
  if (request.action === 'use-model') return request.modelId && context.approvedModelIds.includes(request.modelId) ? allowed() : refused('Model not approved');
  if (request.action === 'use-tool') return request.tool && capability(request.tool) && context.approvedTools.includes(request.tool) ? allowed() : refused('Tool not approved');
  try {
    if (request.action === 'read-source' && capability('search') && request.relativePath?.startsWith('Utilisation/Lecture/')) {
      const source = context.approvedSources.find(item => item.relativePath === request.relativePath);
      if (!source || !['general','nominative'].includes(source.classification) ||
          (source.classification === 'nominative' && (!source.councilApproval || source.nationalDirectiveConformity !== true))) return refused('Document not approved');
      const target = workspace.resolve(request.relativePath);
      return fs.lstatSync(target).isFile() ? allowed(target) : refused('Source is not a file');
    }
    if (request.action === 'create-draft' && capability('draft-docx') && request.relativePath?.startsWith('Utilisation/Brouillons/')) {
      const filename = request.relativePath.slice('Utilisation/Brouillons/'.length);
      if (!DRAFT_NAME.test(filename)) return refused('Draft requires a dated DOCX name');
      const target = workspace.resolve(request.relativePath, true);
      if (fs.existsSync(target)) return refused('Draft already exists');
      // Future trusted writer must enforce exclusive creation (wx) and revalidate at use.
      return allowed(target);
    }
  } catch { return refused('Unsafe or unavailable workspace path'); }
  return refused('Action denied by institutional policy');
}
