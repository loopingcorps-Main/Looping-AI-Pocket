import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {Workspace,PERSONAL_PROFILES_RECORD,PERSONAL_PROFILES_RECOVERY} from './workspace.ts';
import {ProfileReset} from './profile-reset.ts';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPES=['projects','workspace','backups/deleted-projects'] as const;
interface NamedProfile {id:string;name:string;legacy:boolean}
interface Registry {version:1;profiles:NamedProfile[];migration:string|null;deleting:{id:string;archive:string}|null;lastSelected?:string|null}
function profileName(value:unknown):string{
  if(typeof value!=='string'||value.trim()!==value||value.length<1||value.length>60||/[\x00-\x1f]/.test(value))throw new Error('Enter a profile name of 1–60 characters');
  return value;
}
export class PersonalProfiles {
  private readonly workspace:Workspace;
  constructor(workspace:Workspace){this.workspace=workspace;}
  private allowed(){if(!this.workspace.isProtectedStorageUnlocked()||this.workspace.activePersonalProfile())throw new Error('Unlock and close the active profile before managing profiles');}
  private readAt(relative:string):Registry{
    this.allowed();const record=JSON.parse(this.workspace.readProtectedFile(relative,65536).toString('utf8')) as Registry;
    if(record.version!==1||!Array.isArray(record.profiles)||record.profiles.length<1||record.profiles.length>30||new Set(record.profiles.map(p=>p.id)).size!==record.profiles.length||record.profiles.some(p=>!UUID.test(p.id)||typeof p.legacy!=='boolean'||profileName(p.name)!==p.name)||record.profiles.filter(p=>p.legacy).length>1||record.migration!==null&&!record.profiles.some(p=>p.id===record.migration&&p.legacy)||record.deleting!==null&&(!record.deleting||!record.profiles.some(p=>p.id===record.deleting!.id)||!UUID.test(record.deleting.archive)))throw new Error('Invalid encrypted profile registry');
    return record;
  }
  private read():Registry{try{return this.readAt(PERSONAL_PROFILES_RECORD);}catch{return this.readAt(PERSONAL_PROFILES_RECOVERY);}}
  private save(record:Registry){const bytes=Buffer.from(JSON.stringify(record));this.workspace.writeProtectedFile(PERSONAL_PROFILES_RECOVERY,bytes);this.workspace.writeProtectedFile(PERSONAL_PROFILES_RECORD,bytes);if(JSON.stringify(this.readAt(PERSONAL_PROFILES_RECORD))!==bytes.toString('utf8')||JSON.stringify(this.readAt(PERSONAL_PROFILES_RECOVERY))!==bytes.toString('utf8'))throw new Error('Profile registry verification failed');}
  private createProfileFolders(id:string){for(const scope of SCOPES)this.workspace.createDirectory('profiles/'+id+'/'+scope);}
  prepare():void{
    this.allowed();let record:Registry;
    if(!this.workspace.hasPersonalProfiles()){
      const root=this.workspace.resolve('profiles',true);
      if(fs.existsSync(root)&&fs.readdirSync(root).length)throw new Error('Profile folders exist without their encrypted registry; recovery is required');
      const initial={id:randomUUID(),name:'Personal',legacy:true};record={version:1,profiles:[initial],migration:initial.id,deleting:null};this.save(record);
    }else record=this.read();
    if(record.migration){
      const id=record.migration;this.createProfileFolders(id);
      // Move complete top-level entries atomically; the original workspace root remains valid.
      // The default profile retains legacy associated-data identity for existing ciphertext.
      for(const scope of SCOPES){
        const root=this.workspace.resolve(scope,true);if(!fs.existsSync(root))continue;
        for(const name of fs.readdirSync(root)){
          const source=this.workspace.resolve(scope+'/'+name),destination=this.workspace.resolve('profiles/'+id+'/'+scope+'/'+name,true);
          if(fs.existsSync(destination))throw new Error('Profile migration conflict; original data has been preserved');
          fs.renameSync(source,destination);
        }
      }
      record.migration=null;this.save(record);
    }
    if(record.deleting)this.completeDeletion(record);else this.save(record);
    new ProfileReset(this.workspace).recover(this.read().profiles.map(profile=>profile.id));
  }
  private stable():Registry{const record=this.read();if(record.migration||record.deleting)throw new Error('Reopen Pocket to finish profile recovery');return record;}
  list():{id:string;name:string}[]{return this.stable().profiles.map(({id,name})=>({id,name}));}
  preferredProfile():string|null{
    const record=this.stable();
    return record.profiles.find(profile=>profile.id===record.lastSelected)?.id??(record.profiles.length===1?record.profiles[0].id:null);
  }
  create(input:unknown):{id:string;name:string}[]{
    const record=this.stable(),name=profileName(input);if(record.profiles.length>=30||record.profiles.some(p=>p.name.toLocaleLowerCase()===name.toLocaleLowerCase()))throw new Error('Choose a unique profile name');
    const profile={id:randomUUID(),name,legacy:false};this.createProfileFolders(profile.id);record.profiles.push(profile);this.save(record);return this.list();
  }
  rename(id:unknown,input:unknown):{id:string;name:string}[]{
    const record=this.read(),name=profileName(input),profile=record.profiles.find(item=>item.id===id);if(!profile)throw new Error('Unknown profile');
    if(record.profiles.some(p=>p.id!==id&&p.name.toLocaleLowerCase()===name.toLocaleLowerCase()))throw new Error('Choose a unique profile name');
    profile.name=name;this.save(record);return this.list();
  }
  private completeDeletion(record:Registry){
    const operation=record.deleting;if(!operation)throw new Error('No profile deletion pending');
    this.workspace.createDirectory('backups/deleted-profiles');
    const source=this.workspace.resolve('profiles/'+operation.id,true),target=this.workspace.resolve('backups/deleted-profiles/'+operation.archive,true);
    const sourceExists=fs.existsSync(source),targetExists=fs.existsSync(target);
    if(sourceExists===targetExists)throw new Error('Profile recovery folder conflict; data was preserved');
    if(sourceExists)fs.renameSync(source,target);
    record.profiles=record.profiles.filter(p=>p.id!==operation.id);if(record.lastSelected===operation.id)record.lastSelected=null;record.deleting=null;this.save(record);
  }
  delete(id:unknown,approved:unknown):{profiles:{id:string;name:string}[];archive:string}{
    if(approved!==true)throw new Error('Explicit approval required to delete a profile');
    const record=this.stable(),profile=record.profiles.find(item=>item.id===id);if(!profile)throw new Error('Unknown profile');if(record.profiles.length===1)throw new Error('Create another profile before deleting the last profile');
    const archive=randomUUID();
    // Preserve recovery identity and name inside the encrypted profile folder.
    const recoveryInfo='profiles/'+profile.id+'/recovery-profile.enc';
    this.workspace.writeProtectedFile(recoveryInfo,Buffer.from(JSON.stringify(profile)));
    record.deleting={id:profile.id,archive};this.save(record);this.completeDeletion(record);
    return {profiles:this.list(),archive:'backups/deleted-profiles/'+archive};
  }
  select(id:unknown):{id:string;name:string}{
    const record=this.stable();
    const profile=record.profiles.find(item=>item.id===id);if(!profile)throw new Error('Unknown profile');
    if(record.lastSelected!==profile.id){record.lastSelected=profile.id;this.save(record);}
    this.workspace.selectPersonalProfile(profile);return {id:profile.id,name:profile.name};
  }
}
