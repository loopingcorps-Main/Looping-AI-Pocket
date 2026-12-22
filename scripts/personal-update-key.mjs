import fs from 'node:fs';
import path from 'node:path';
import {createPrivateKey,createPublicKey,generateKeyPairSync,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const keyDirectory=path.resolve('release-prep/personal-update-key');
const protectedFile=path.join(keyDirectory,'owner-private.dpapi');
const publicFile=path.join(keyDirectory,'owner-public.pem');
const contract=path.resolve('packages/contracts/personal-update-trust.ts');

function dpapi(input,operation){
  if(process.platform!=='win32'||!process.env.SystemRoot)throw new Error('Personal update key requires its enrolled Windows account');
  const executable=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const method=operation==='protect'?'Protect':'Unprotect';
  const command=`Add-Type -AssemblyName System.Security; $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $result=[Security.Cryptography.ProtectedData]::${method}($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($result))`;
  const output=execFileSync(executable,['-NoProfile','-NonInteractive','-Command',command],{input:Buffer.from(input).toString('base64'),encoding:'utf8',windowsHide:true,stdio:['pipe','pipe','pipe']});
  return Buffer.from(output.trim(),'base64');
}
export function loadPersonalUpdateKey(){
  const decrypted=dpapi(fs.readFileSync(protectedFile),'unprotect');
  try{
    const key=createPrivateKey({key:decrypted,format:'der',type:'pkcs8'});
    const publicKey=createPublicKey(key).export({format:'pem',type:'spki'});
    if(publicKey!==fs.readFileSync(publicFile,'utf8')||key.asymmetricKeyType!=='ed25519')throw new Error('Personal update key does not match its enrolled public key');
    return key;
  }finally{decrypted.fill(0);}
}
export function enrollPersonalUpdateKey(){
  if(fs.existsSync(protectedFile)||fs.existsSync(publicFile))throw new Error('A Personal update identity already exists; refusing to replace it');
  fs.mkdirSync(keyDirectory,{recursive:true});
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const privateBytes=privateKey.export({format:'der',type:'pkcs8'});
  let encrypted;
  try{encrypted=dpapi(privateBytes,'protect');}finally{privateBytes.fill(0);}
  const publicPem=publicKey.export({format:'pem',type:'spki'});
  fs.writeFileSync(protectedFile,encrypted,{flag:'wx',mode:0o600});
  fs.writeFileSync(publicFile,publicPem,{flag:'wx',mode:0o600});
  loadPersonalUpdateKey();
  fs.writeFileSync(contract,'// Owner-approved Personal package trust. Only public material is embedded.\nexport const PERSONAL_UPDATE_PUBLIC_KEY:string|null='+JSON.stringify(publicPem)+';\n');
  console.log('Personal public key fingerprint SHA-256:',createHash('sha256').update(publicKey.export({format:'der',type:'spki'})).digest('hex'));
}
if(process.argv.includes('--owner-approved-enrollment'))enrollPersonalUpdateKey();
