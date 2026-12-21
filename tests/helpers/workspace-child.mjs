import { Workspace } from '../../packages/domain/workspace.ts';
import { loadConfig, saveConfig, defaults, logEvent } from '../../packages/domain/config.ts';
const [root, action] = process.argv.slice(2);
const workspace = new Workspace(root);
if (action === 'initialize') {
  workspace.initialize();
  saveConfig(workspace, { ...defaults(), setupComplete: true, theme: 'light', diagnostics: true });
  logEvent(workspace, true, 'integration_initialized');
} else if (action === 'read') {
  const config = loadConfig(workspace);
  console.log(JSON.stringify({ id: workspace.id, integrity: workspace.integrity(), ...config }));
} else if (action === 'invalid') {
  workspace.atomicWrite('config/../outside.json', 'blocked');
} else throw new Error('Unknown test action');
