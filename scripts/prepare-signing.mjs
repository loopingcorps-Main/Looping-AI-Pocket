import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { prepareCandidate } from './signing-candidate.mjs';

if (process.platform !== 'win32') throw new Error('Prepare the Windows candidate on the Windows build host.');
const source = path.resolve('release/win32-x64');
const target = path.resolve('release/win32-x64-signing-candidate-' + randomUUID().slice(0,8));
const plan = await prepareCandidate(source,target);
console.log('Local signing candidate: '+target);
console.log('Unsigned files requiring trusted publisher: '+plan.files.filter(file=>file.action==='sign').length);
console.log('ASAR integrity header SHA-256: '+plan.archiveHeaderSha256);
console.log('No files have been signed or uploaded.');
