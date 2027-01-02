import type {CompanionPreferences,CompanionAlivePreferences} from './companion.ts';
import type { DeploymentProfile, Language } from './deployment.ts';
import type { BackendAssessment, EngineAssessment, HardwareSnapshot, InferenceRecommendation, PerformanceProfile } from './hardware.ts';
import type { InferenceAPI } from './inference.ts';
import type { ProjectsAPI } from './projects.ts';
import type { UpdatesAPI } from './updates.ts';
import type { ModelHubAPI } from './model-hub.ts';
import type { WorkflowAPI } from './workflows.ts';
import type { PrivacyCleanupAPI } from './privacy-cleanup.ts';
export const NAVIGATION = ['Home', 'AI Chat', 'Assistants', 'Agent Studio', 'Documents', 'Model Hub', 'Knowledge', 'Privacy Centre', 'Settings'] as const;
export type Section = typeof NAVIGATION[number] | 'Procedures' | 'Conciliation' | 'Drafts' | 'Journal' | 'Administration' | 'Maintenance' | 'Library';
export type Theme = 'dark' | 'light';
export interface Preferences {
  companion?:CompanionPreferences;
  companionAlive?:CompanionAlivePreferences;
  schemaVersion: 1;
  theme: Theme;
  diagnostics: boolean;
  setupComplete: boolean;
  network: 'offline';
  language?: Language;
  performanceProfile?: PerformanceProfile;
  nvidiaMonitoring?: boolean;
}
export type EditablePreferences = Pick<Preferences, 'theme' | 'diagnostics' | 'language' | 'performanceProfile' | 'nvidiaMonitoring' | 'companion' | 'companionAlive'>;
export interface Status {
  version: string;
  runtimeMode?: 'desktop'|'browser-test';
  developmentBuild?:string;
  os: string;
  architecture: string;
  root: string;
  workspaceId: string;
  deploymentProfile: DeploymentProfile;
  authentication: 'not-required' | 'planned-locked' | 'password-unlocked';
  protectedStorage?:boolean;
  personalProfile?:{id:string;name:string};
  storageBytes: number | null;
  valid: boolean;
  initialized: boolean;
  error: string | null;
  recovery: string | null;
  processes: { pid: number; type: string }[];
  hardware: HardwareSnapshot;
  backends: BackendAssessment[];
  recommendation: InferenceRecommendation;
  engines: EngineAssessment[];
  preferences: Preferences;
  policy: { offline: true; profile: string; temporary: string; session: 'memory-only'|'portable-browser-profile' };
}
export interface PocketAPI {
  status(): Promise<Status>;
  initialize(settings: EditablePreferences): Promise<Status>;
  preferences(settings: EditablePreferences): Promise<Status>;
  prepareEject(): Promise<{ ready: boolean; error?: string; closing?: boolean }>;
  inference: InferenceAPI;
  projects: ProjectsAPI;
  updates: UpdatesAPI;
  modelHub: ModelHubAPI;
  workflows: WorkflowAPI;
  privacyCleanup: PrivacyCleanupAPI;
}
