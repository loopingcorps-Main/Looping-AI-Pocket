import fs from 'node:fs';
import {createHmac,randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {Workspace,PERSONAL_ACCESS_RECORD,PERSONAL_ACCESS_RECOVERY,PERSONAL_PROFILES_RECORD,PERSONAL_PROFILES_RECOVERY,resolveRelative} from './workspace.ts';

const MIGRATION_LIMIT=64*1024**2;
const KDF={N:32768,r:8,p:3,maxmem:64*1024**2};
interface AccessRecord {version:1;salt:string;verifier:string;state:'migrating'|'ready';archives:Record<string,string>}
function derive(password:string,salt:Buffer):Promise<Buffer>{return new Promise((resolve,reject)=>scrypt(password,salt,32,KDF,(error,key)=>error?reject(error):resolve(key)));}
function validPassword(value:unknown):value is string{return typeof value==='string'&&value.length>=12&&Buffer.byteLength(value,'utf8')<=512;}
export class PersonalVault {
  private busy=false;
  private failures=0;
  private nextAttempt=0;
  private readonly workspace:Workspace;
  constructor(workspace:Workspace){this.workspace=workspace;}
  setupRequired():boolean{return !this.workspace.isProtectionEnabled();}
  isBusy():boolean{return this.busy;}
  private readRecordAt(relative:string):AccessRecord{
    const target=this.workspace.resolve(relative),stat=fs.lstatSync(target);
    if(!stat.isFile()||stat.nlink>1||stat.size>128*1024)throw new Error('Invalid Personal access record');
    const record=JSON.parse(fs.readFileSync(target,'utf8')) as AccessRecord;
    if(record.version!==1||!['migrating','ready'].includes(record.state)||!/^([a-f0-9]{32})$/.test(record.salt)||!/^([a-f0-9]{64})$/.test(record.verifier)||!record.archives||typeof record.archives!=='object'||Array.isArray(record.archives))throw new Error('Invalid Personal access record');
    for(const [id,folder] of Object.entries(record.archives)){if(!/^[a-f0-9-]{36}$/.test(id)||typeof folder!=='string'||!/^projects\/[^/]+$/.test(folder))throw new Error('Invalid archived project record');resolveRelative(this.workspace.root,folder);}
    return record;
  }
  private readRecord():AccessRecord{
    try{return this.readRecordAt(PERSONAL_ACCESS_RECORD);}catch{return this.readRecordAt(PERSONAL_ACCESS_RECOVERY);}
  }
  private saveRecord(record:AccessRecord):void{
    const data=JSON.stringify(record);
    // Preserve a second credential envelope before changing any protected data.
    this.workspace.atomicWrite(PERSONAL_ACCESS_RECOVERY,data);
    this.workspace.atomicWrite(PERSONAL_ACCESS_RECORD,data);
    if(JSON.stringify(this.readRecordAt(PERSONAL_ACCESS_RECOVERY))!==data||JSON.stringify(this.readRecordAt(PERSONAL_ACCESS_RECORD))!==data)throw new Error('Personal access record verification failed');
  }
  private files():string[]{
    const result:string[]=[];
    const walk=(relative:string)=>{
      const target=this.workspace.resolve(relative,true);if(!fs.existsSync(target))return;
      const stat=fs.lstatSync(this.workspace.resolve(relative));
      if(stat.isDirectory()){for(const entry of fs.readdirSync(target))walk(relative+'/'+entry);return;}
      if(!stat.isFile()||stat.nlink>1||stat.size>MIGRATION_LIMIT+36)throw new Error('A managed file is too large or unsupported for encrypted migration');
      result.push(relative);
    };
    for(const root of ['projects','workspace','backups/deleted-projects','vault','profiles','backups/deleted-profiles','backups/reset-profiles','config/personal-profile-reset.enc',PERSONAL_PROFILES_RECORD,PERSONAL_PROFILES_RECOVERY])walk(root);
    return result;
  }
  private archiveMap(files:string[]):Record<string,string>{
    const archives:Record<string,string>={};
    for(const file of files.filter(item=>/^backups\/deleted-projects\/[a-f0-9-]{36}\/Conversations\/project.json$/.test(item))){
      const target=this.workspace.resolve(file);if(fs.lstatSync(target).size>8*1024**2)throw new Error('Invalid archived project record');
      const metadata=JSON.parse(fs.readFileSync(target,'utf8'));
      if(typeof metadata.folder!=='string'||!/^projects\/[^/]+$/.test(metadata.folder))throw new Error('Invalid archived project folder');resolveRelative(this.workspace.root,metadata.folder);
      archives[file.split('/')[2]]=metadata.folder;
    }
    return archives;
  }
  private logicalPath(relative:string,record:AccessRecord):string{
    const parts=relative.split('/');const original=parts[0]==='backups'&&parts[1]==='deleted-projects'?record.archives[parts[2]]:null;
    return original?original+'/'+parts.slice(3).join('/'):relative;
  }
  async unlock(password:unknown,confirmation?:unknown):Promise<void>{
    if(this.busy)throw new Error('Password operation already in progress');
    if(Date.now()<this.nextAttempt)throw new Error('Wait before trying the password again');
    if(!validPassword(password))throw new Error('Use a password of at least 12 characters (maximum 512 UTF-8 bytes)');
    this.busy=true;let rootKey:Buffer|undefined,storageKey:Buffer|undefined;
    try{
      const setup=this.setupRequired();let record:AccessRecord;
      if(setup){
        if(password!==confirmation)throw new Error('Passwords do not match');
        const files=this.files();if(files.some(file=>this.workspace.isEncryptedFile(file)))throw new Error('Encrypted data already exists; recover the original access record');
        if(this.workspace.availableBytes()<MIGRATION_LIMIT+128*1024**2)throw new Error('Not enough USB space to safely migrate data');
        record={version:1,salt:randomBytes(16).toString('hex'),verifier:'',state:'migrating',archives:this.archiveMap(files)};
      }else record=this.readRecord();
      rootKey=await derive(password,Buffer.from(record.salt,'hex'));
      const verifier=createHmac('sha256',rootKey).update('Pocket access v1\0'+this.workspace.id).digest();
      if(setup){record.verifier=verifier.toString('hex');this.saveRecord(record);}
      else if(!timingSafeEqual(verifier,Buffer.from(record.verifier,'hex'))){this.failures++;this.nextAttempt=Date.now()+Math.min(30000,1000*2**Math.min(this.failures-1,5));throw new Error('Incorrect password');}
      this.failures=0;this.nextAttempt=0;
      storageKey=createHmac('sha256',rootKey).update('Pocket storage v1\0'+this.workspace.id).digest();
      this.workspace.unlockProtectedStorage(storageKey);
      if(record.state==='migrating'){
        for(const relative of this.files())this.workspace.migrateProtectedFile(relative,MIGRATION_LIMIT,this.logicalPath(relative,record));
        record.state='ready';this.saveRecord(record);
      }else if(!fs.existsSync(this.workspace.resolve(PERSONAL_ACCESS_RECORD,true)))this.saveRecord(record);
    }catch(error){this.workspace.lockProtectedStorage();throw error;}
    finally{rootKey?.fill(0);storageKey?.fill(0);this.busy=false;}
  }
  lock():void{this.workspace.lockProtectedStorage();}
}
