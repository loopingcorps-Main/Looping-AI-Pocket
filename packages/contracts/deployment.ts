export type DeploymentProfile = 'personal' | 'institutional';
export type Language = 'en' | 'fr';

export const INSTITUTIONAL_DIRECTORIES = [
  'Utilisation/Lecture/Procedures', 'Utilisation/Lecture/Modeles', 'Utilisation/Lecture/Decisions',
  'Utilisation/Brouillons', 'Structure/Reglages', 'Structure/Journaux',
  'Structure/Registre', 'Sauvegardes', 'Tests_Fictifs'
] as const;

export const DEPLOYMENT_PROFILES = {
  personal: { defaultLanguage: 'en', permanentOffline: false, authenticationRequired: false,
    sourceReferencesRequired: false, humanValidationRequired: false, maintenanceOnlyModels: false,
    deployment: 'portable-usb', intendedPlatforms: ['windows-x64','macos-arm64'],
    conversationHistory: 'optional', customAssistants: true, multiAgentWorkflows: true, privateLibraries: true },
  institutional: { defaultLanguage: 'fr', permanentOffline: true, authenticationRequired: true,
    sourceReferencesRequired: true, humanValidationRequired: true, maintenanceOnlyModels: true,
    deployment: 'managed-workstation', intendedPlatforms: ['macos-arm64'],
    conversationHistory: 'approved-retention', customAssistants: false, multiAgentWorkflows: false, privateLibraries: false }
} as const;

export function parseProfile(value: unknown): DeploymentProfile {
  if (value !== 'personal' && value !== 'institutional') throw new Error('Invalid deployment profile');
  return value;
}

export function validateDeployment(config: unknown, workspaceProfile: DeploymentProfile): DeploymentProfile {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Invalid bundled deployment');
  const value = config as Record<string, unknown>;
  if (value.schemaVersion !== 1 || Object.keys(value).some(key => !['schemaVersion', 'profile'].includes(key)))
    throw new Error('Invalid bundled deployment');
  const profile = parseProfile(value.profile);
  if (profile !== workspaceProfile) throw new Error('Workspace profile does not match the application deployment');
  return profile;
}
