import type {Workspace} from './workspace.ts';

// Native launchers mirror these app-specific paths before Electron is started.
// Keep the normal OS user context available for native dialogs and driver APIs.
export function desktopPortableEnvironment(workspace:Workspace,base:NodeJS.ProcessEnv):NodeJS.ProcessEnv {
  const environment={...base};
  for(const name of ['ELECTRON_RUN_AS_NODE','NODE_OPTIONS','NODE_PATH','ELECTRON_ENABLE_LOGGING','ELECTRON_LOG_FILE','ELECTRON_ENABLE_STACK_DUMPING','CHROME_LOG_FILE'])delete environment[name];
  for(const name of ['POCKET_MANAGED_BOOTSTRAP','POCKET_MANAGED_CHILD','POCKET_MANAGED_RUN_ID','POCKET_MANAGED_SLOT_ID','POCKET_MANAGED_VERSION'])delete environment[name];
  const temporary=workspace.resolve('temp'),profile=workspace.resolve('runtime/profile'),cache=workspace.resolve('cache/chromium');
  environment.POCKET_WORKSPACE=workspace.root;
  for(const name of ['TEMP','TMP','TMPDIR'])environment[name]=temporary;
  for(const name of ['XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME'])environment[name]=profile;
  environment.XDG_CACHE_HOME=cache;environment.CUDA_CACHE_PATH=cache;
  return environment;
}
