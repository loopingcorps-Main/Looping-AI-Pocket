import type { DeploymentProfile, Language } from './deployment.ts';
export const NAVIGATION = ['Home', 'AI Chat', 'Assistants', 'Agent Studio', 'Documents', 'Model Hub', 'Knowledge', 'Privacy Centre', 'Settings'] as const;
export type Section = typeof NAVIGATION[number] | 'Procedures' | 'Conciliation' | 'Drafts' | 'Journal' | 'Administration' | 'Maintenance' | 'Library';
export type Theme = 'dark' | 'light';
export interface Preferences {
  schemaVersion: 1;
  theme: Theme;
  diagnostics: boolean;
  setupComplete: boolean;
  network: 'offline';
  language?: Language;
}
export interface Status {
  version: string;
  os: string;
  architecture: string;
  root: string;
  workspaceId: string;
  deploymentProfile: DeploymentProfile;
  authentication: 'not-required' | 'planned-locked';
  storageBytes: number | null;
  valid: boolean;
  initialized: boolean;
  error: string | null;
  recovery: string | null;
  processes: { pid: number; type: string }[];
  engines: { name: string; availability: string }[];
  preferences: Preferences;
  policy: { offline: true; profile: string; temporary: string; session: 'memory-only' };
}
export interface PocketAPI {
  status(): Promise<Status>;
  initialize(settings: Pick<Preferences, 'theme' | 'diagnostics' | 'language'>): Promise<Status>;
  preferences(settings: Pick<Preferences, 'theme' | 'diagnostics' | 'language'>): Promise<Status>;
  prepareEject(): Promise<{ ready: boolean; error?: string }>;
}
