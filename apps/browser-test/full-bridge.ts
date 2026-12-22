import {createPocketAPI} from '../../packages/contracts/pocket-client';
import type {PocketAPI} from '../../packages/contracts/pocket';

const grant=location.hash.slice(1);history.replaceState(null,'',location.pathname);
const language=()=>document.documentElement.lang==='fr';
const tr=(en:string,fr:string)=>language()?fr:en;
async function request(route:string,input:unknown,credential:string){
  const response=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential},body:JSON.stringify(input)});
  const data=await response.json();if(!response.ok)throw new Error(data.error??'Local request failed');return data;
}
const session=grant?request('session',{},grant).then(value=>String(value.token)):Promise.reject(new Error('Open this browser test through the local Personal launcher'));
async function invoke(channel:string,...args:unknown[]){return (await request('invoke',{channel,args},await session)).result;}
function chooseFiles(accept:string,multiple:boolean):Promise<File[]>{
  return new Promise(resolve=>{const input=document.createElement('input');input.type='file';input.accept=accept;input.multiple=multiple;input.hidden=true;document.body.append(input);const finish=()=>{const files=Array.from(input.files??[]);input.remove();resolve(files);};input.addEventListener('change',finish,{once:true});input.addEventListener('cancel',finish,{once:true});input.click();});
}
function confirmFiles(files:File[]):boolean{return files.length>0&&window.confirm(tr('Copy these selected files into your portable USB workspace?','Copier ces fichiers sélectionnés dans votre espace USB portable ?')+'\n\n'+files.map(file=>file.name).join('\n'));}
function selectProject(items:{id:string;name:string}[]):Promise<string|null>{
  if(!items.length)return Promise.resolve(null);
  return new Promise(resolve=>{const dialog=document.createElement('dialog');dialog.className='browser-file-dialog';const title=document.createElement('h3');title.textContent=tr('Open a managed project','Ouvrir un projet géré');const select=document.createElement('select');select.setAttribute('aria-label',tr('Project','Projet'));for(const item of items){const option=document.createElement('option');option.value=item.id;option.textContent=item.name;select.append(option);}const close=document.createElement('button');close.className='secondary';close.textContent=tr('Cancel','Annuler');const open=document.createElement('button');open.className='primary';open.textContent=tr('Open','Ouvrir');const finish=(id:string|null)=>{dialog.close();dialog.remove();resolve(id);};close.onclick=()=>finish(null);open.onclick=()=>finish(select.value);dialog.addEventListener('cancel',event=>{event.preventDefault();finish(null);},{once:true});dialog.append(title,select,close,open);document.body.append(dialog);dialog.showModal();});
}
type Kind='documents'|'models'|'update';
async function upload(kind:Kind,files:File[],project?:string,chat?:string):Promise<any>{
  const token=await session;const response=await request('upload/start',{kind,project,chat,files:files.map(file=>({name:file.name,size:file.size}))},token);const id=String(response.id);
  const dialog=document.createElement('dialog');dialog.className='browser-file-dialog';const title=document.createElement('h3');title.textContent=tr('Copying files to USB','Copie des fichiers sur la clé USB');const detail=document.createElement('p');const progress=document.createElement('progress');progress.max=files.reduce((sum,file)=>sum+file.size,0);progress.value=0;const cancel=document.createElement('button');cancel.className='secondary';cancel.textContent=tr('Cancel','Annuler');let active:XMLHttpRequest|null=null,cancelled=false;cancel.onclick=()=>{cancelled=true;active?.abort();};dialog.addEventListener('cancel',event=>{event.preventDefault();cancel.click();});dialog.append(title,detail,progress,cancel);document.body.append(dialog);dialog.showModal();let finished=0;
  try{
    for(const [index,file] of files.entries()){
      if(cancelled)throw new Error(tr('Import cancelled','Importation annulée'));detail.textContent=file.name;
      await new Promise<void>((resolve,reject)=>{const xhr=new XMLHttpRequest();active=xhr;xhr.open('PUT','/api/upload/'+id+'/'+index);xhr.setRequestHeader('Authorization','Bearer '+token);xhr.setRequestHeader('Content-Type','application/octet-stream');xhr.upload.onprogress=event=>{if(event.lengthComputable)progress.value=finished+Math.min(file.size,event.loaded);};xhr.onload=()=>{active=null;if(xhr.status!==200)reject(new Error(tr('USB transfer failed','Échec de la copie USB')));else resolve();};xhr.onerror=xhr.onabort=()=>{active=null;reject(new Error(tr('USB transfer interrupted','Copie USB interrompue')));};xhr.send(file);});
      finished+=file.size;progress.value=finished;
    }
    if(cancelled)throw new Error(tr('Import cancelled','Importation annulée'));cancel.disabled=true;detail.textContent=tr('Validating and registering the copied files…','Validation et enregistrement des fichiers copiés…');return (await request('upload/'+id+'/commit',{},token)).result;
  }catch(error){await request('upload/'+id+'/cancel',{},token).catch(()=>{});throw error;}finally{dialog.close();dialog.remove();}
}
const api:PocketAPI=createPocketAPI(invoke,()=>{throw new Error('Browser uses explicit file selection');});
const documents='.pdf,.docx,.xlsx,.pptx,.csv,.txt,.md,.markdown,.jpg,.jpeg,.png,.webp,.gif,.bmp';
api.projects.importFiles=async(project,chat)=>{const files=await chooseFiles(documents,true);return confirmFiles(files)?upload('documents',files,project,chat):api.projects.list();};
api.projects.dropFiles=async(project,chat,files)=>confirmFiles(files)?upload('documents',files,project,chat):api.projects.list();
api.projects.openFolder=async()=>{const items=(await api.projects.list()).projects;const selected=await selectProject(items);return selected?invoke('pocket:projects-open',selected):null;};
api.modelHub.importLocal=async()=>{const files=await chooseFiles('.gguf',true);return confirmFiles(files)?upload('models',files):api.modelHub.status();};
api.updates.importLocal=async()=>{const files=await chooseFiles('.pocket-update',false);return confirmFiles(files)?upload('update',files):api.updates.status();};
api.modelHub.authorizeOnline=async()=>window.confirm(tr('Allow public Hugging Face model searches and downloads for this session?','Autoriser la recherche et le téléchargement de modèles publics sur Hugging Face pour cette session ?'))?invoke('pocket:models-authorize'):api.modelHub.status();
api.updates.authorizeOnline=async()=>window.confirm(tr('Allow GitHub update access for this session?','Autoriser la recherche de mises à jour GitHub pour cette session ?'))?invoke('pocket:updates-authorize'):api.updates.status();
api.updates.download=async()=>{const status=await api.updates.status();return window.confirm(tr('Download the selected verified update package?','Télécharger le paquet de mise à jour sélectionné ?')+' '+(status.latestCompatibleVersion??''))?invoke('pocket:updates-download'):status;};
api.updates.install=async()=>{const status=await api.updates.status();return window.confirm(tr('Install the verified browser update and restart Pocket? Your USB data is preserved.','Installer la mise à jour navigateur vérifiée et redémarrer Pocket ? Les données USB sont conservées.')+' '+(status.stagedVersion??''))?invoke('pocket:updates-install'):status;};
api.updates.restore=async()=>{const status=await api.updates.status();return window.confirm(tr('Restore the verified previous browser version and restart Pocket?','Restaurer la version navigateur précédente vérifiée et redémarrer Pocket ?')+' '+(status.previousVersion??''))?invoke('pocket:updates-restore'):status;};
api.modelHub.remove=async id=>{const model=(await api.modelHub.status()).installed.find(item=>item.id===id);return model&&window.confirm(tr('Permanently remove this model from the USB?','Supprimer définitivement ce modèle de la clé USB ?')+'\n'+model.name)?invoke('pocket:models-remove',id):api.modelHub.status();};
api.privacyCleanup.execute=async id=>window.confirm(tr('Permanently remove the selected disposable data? Personal records and models remain protected.','Supprimer définitivement les données temporaires sélectionnées ? Les données personnelles et modèles restent protégés.'))?invoke('pocket:privacy-execute',id):api.privacyCleanup.status();
Object.defineProperty(window,'pocket',{value:api,writable:false,configurable:false});
