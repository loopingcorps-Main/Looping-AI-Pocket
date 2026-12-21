import fs from 'node:fs';
import path from 'node:path';
import { verifyArchive } from './signing-candidate.mjs';

if (!process.argv[2]) throw new Error('Pass the signing-candidate directory.');
const candidate = path.resolve(process.argv[2]);
const plan = JSON.parse(fs.readFileSync(path.join(candidate,'SIGNING_PLAN.json'),'utf8'));
if (plan.schemaVersion !== 1 || plan.profile !== 'personal') throw new Error('Invalid signing plan');
const header = await verifyArchive(path.join(candidate,'package'),plan.appFiles);
if (header!==plan.archiveHeaderSha256) throw new Error('ASAR header differs from original signing plan');
console.log('PASS: archive bytes, Electron integrity resource and required fuse states.');
