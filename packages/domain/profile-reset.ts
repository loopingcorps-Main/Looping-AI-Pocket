import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import type {Workspace} from './workspace.ts';

const JOURNAL='config/personal-profile-reset.enc';
const ARCHIVES='backups/reset-profiles';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPES=['projects','workspace','backups/deleted-projects'];
interface ResetJournal {version:1;profileId:string;archiveId:string;keepBackup:boolean;stage:'prepared'|'moved'|'empty'}

export class ProfileReset {
  private readonly workspace:Workspace;
  constructor(workspace:Workspace){this.workspace=workspace;}
  pending():boolean{return fs.existsSync(this.workspace.resolve(JOURNAL,true));}
  private read():ResetJournal{
    const raw=this.workspace.readProtectedFile(JOURNAL,4096);
    try{
      const j=JSON.parse(raw.toString('utf8')) as ResetJournal;
      if(j.version!==1||typeof j.profileId!=='string'||!UUID.test(j.profileId)||typeof j.archiveId!=='string'||!UUID.test(j.archiveId)||typeof j.keepBackup!=='boolean'||!['prepared','moved','empty'].includes(j.stage))throw new Error('Invalid profile reset recovery record');
      return j;
    }finally{raw.fill(0);}
  }
  private save(j:ResetJournal){this.workspace.writeProtectedFile(JOURNAL,Buffer.from(JSON.stringify(j)));}
  // Validate every entry before moving or deleting it. Never traverse links,
  // mounted volumes or multiply-linked files, including those in Trash.
  private tree(root:string):string[]{
    const base=this.workspace.resolve(root),entries:string[]=[],pending=[root];
    while(pending.length){
      const relative=pending.pop()!,target=this.workspace.resolve(relative);
      const difference=path.relative(base,target);
      if(relative!==root&&(!difference||difference==='..'||difference.startsWith('..'+path.sep)||path.isAbsolute(difference)))throw new Error('Reset path escaped its profile');
      const stat=fs.lstatSync(target);if(stat.isSymbolicLink()||!stat.isDirectory()&&!stat.isFile())throw new Error('Unsupported entry in profile reset');
      if(relative===root&&!stat.isDirectory())throw new Error('Invalid profile reset directory');
      entries.push(relative);
      if(stat.isDirectory())for(const name of fs.readdirSync(target))pending.push(relative+'/'+name);
    }
    return entries;
  }
  private purgeArchive(root:string){
    for(const relative of this.tree(root).reverse()){
      const target=this.workspace.resolve(relative),stat=fs.lstatSync(target);
      if(stat.isDirectory())fs.rmdirSync(target);
      else if(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1)fs.unlinkSync(target);
      else throw new Error('Unsupported entry in profile reset');
    }
  }
  private complete(j:ResetJournal):string|null{
    const source='profiles/'+j.profileId,archive=ARCHIVES+'/'+j.profileId+'-'+j.archiveId;
    this.workspace.createDirectory(ARCHIVES);
    if(j.stage==='prepared'){
      const from=this.workspace.resolve(source,true),to=this.workspace.resolve(archive,true);
      const fromExists=fs.existsSync(from),toExists=fs.existsSync(to);
      if(fromExists===toExists)throw new Error('Profile reset recovery conflict; data preserved');
      if(fromExists){this.tree(source);fs.renameSync(from,to);this.workspace.flushDirectory('profiles');this.workspace.flushDirectory(ARCHIVES);}
      j.stage='moved';this.save(j);
    }
    if(j.stage==='moved'){
      this.tree(archive);
      for(const scope of SCOPES)this.workspace.createDirectory(source+'/'+scope);
      j.stage='empty';this.save(j);
    }
    for(const scope of SCOPES)if(!fs.lstatSync(this.workspace.resolve(source+'/'+scope)).isDirectory())throw new Error('Reset profile storage is unavailable; recovery archive preserved');
    // An interrupted permanent deletion resumes only within this exact archive.
    if(!j.keepBackup&&fs.existsSync(this.workspace.resolve(archive,true))){this.purgeArchive(archive);this.workspace.flushDirectory(ARCHIVES);}
    else if(j.keepBackup)this.tree(archive);
    fs.unlinkSync(this.workspace.resolve(JOURNAL));this.workspace.flushDirectory('config');
    return j.keepBackup?archive:null;
  }
  reset(profileId:unknown,confirmation:unknown,keepBackup:unknown):string|null{
    const active=this.workspace.activePersonalProfile();
    if(this.workspace.deploymentProfile!=='personal'||!this.workspace.isProtectedStorageUnlocked()||!active||profileId!==active.id)throw new Error('Reset requires the unlocked active Personal profile');
    if(confirmation!=='RESET'||typeof keepBackup!=='boolean')throw new Error('Explicit RESET confirmation and backup choice required');
    if(this.pending())throw new Error('Reopen Pocket to finish profile reset recovery');
    this.tree('profiles/'+active.id);
    const j:ResetJournal={version:1,profileId:active.id,archiveId:randomUUID(),keepBackup,stage:'prepared'};
    this.save(j);return this.complete(j);
  }
  recover(profileIds:readonly string[]):void{
    if(!this.pending())return;
    if(this.workspace.deploymentProfile!=='personal'||!this.workspace.isProtectedStorageUnlocked()||this.workspace.activePersonalProfile())throw new Error('Profile reset recovery requires unlocked profile selection');
    const j=this.read();if(!profileIds.includes(j.profileId))throw new Error('Unknown profile reset recovery identity');
    this.complete(j);
  }
}
