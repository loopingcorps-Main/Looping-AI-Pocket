import fs from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {Workspace} from '../../packages/domain/workspace.ts';

export const disposableFiles={
  'cache/llama/cuda/compiled.bin':'fictional llama cache',
  'cache/ollama/generated.cache':'fictional Ollama cache',
  'temp/llama/work.tmp':'temporary llama data',
  'temp/ollama/work.tmp':'temporary Ollama data',
  'logs/diagnostics.jsonl':'{"event":"fictional-test"}\n',
  'logs/ollama/server.log':'fictional local engine log',
  'runtime/crash/completed/fixture.dmp':'fictional crash dump'
};
export const protectedFiles={
  'projects/Fictional/Documents/record.txt':'fictional original document',
  'projects/Fictional/Generated/draft.docx':'fictional generated draft',
  'workspace/conversations.json':'[]',
  'workspace/workflows/test.json':'fictional workflow event history',
  'models/hub-fixture/model.gguf':'fictional model sentinel',
  'models/.model-hub/test/model.partial':'fictional resumable download',
  'models/ollama-store/blobs/sha256-fixture':'fictional Ollama blob',
  'updates/downloads/fixture.partial':'fictional update partial',
  'updates/installation.json':'fictional recovery state',
  'config/preferences.json':'fictional settings',
  'backups/preferences.json':'fictional recovery settings',
  'vault/record.dat':'fictional vault data',
  'logs/protected-audit.jsonl':'fictional protected journal sentinel',
  'logs/phase07-native.json':'fictional retained test evidence',
  'runtime/profile/Preferences':'fictional browser profile',
  'runtime/ollama/profile/.ollama/id_ed25519':'fictional private-key sentinel',
  'runtime/crash/pending/active.dmp':'fictional active crash data',
  'runtime/crash/completed/metadata':'fictional crash database metadata',
  'temp/chromium-active.tmp':'fictional active renderer temp',
  'cache/chromium/Cache/index':'fictional active renderer cache'
};
export function makeCleanupFixture(root,profile='personal'){
  fs.mkdirSync(root);fs.writeFileSync(root+'/pocket.manifest.json',JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:profile}));
  const ws=new Workspace(root);ws.initialize();
  for(const [relative,content] of Object.entries({...protectedFiles,...disposableFiles})){
    ws.createDirectory(relative.split('/').slice(0,-1).join('/'));fs.writeFileSync(ws.resolve(relative,true),content);
  }
  return ws;
}
export function protectedHashes(workspace){
  return Object.fromEntries(Object.keys(protectedFiles).map(relative=>[relative,createHash('sha256').update(fs.readFileSync(workspace.resolve(relative))).digest('hex')]));
}
