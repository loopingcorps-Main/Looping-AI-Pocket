import {createPocketAPI} from '../../packages/contracts/pocket-client';
import {LocalSessionUnavailableError,LocalSessionClosedError,isSessionUnavailable} from '../../packages/contracts/local-session';
import type {PocketAPI} from '../../packages/contracts/pocket';

const grant=location.hash.slice(1);history.replaceState(null,'',location.pathname);
const language=()=>document.documentElement.lang==='fr';
const tr=(en:string,fr:string)=>language()?fr:en;
async function fetchLocal(route:string,input:unknown,credential:string){
  try{return await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential},body:JSON.stringify(input)});}catch{throw new LocalSessionUnavailableError();}
}
async function readReply(response:Response){try{return await response.json();}catch{throw new LocalSessionUnavailableError();}}
async function request(route:string,input:unknown,credential:string){
  const response=await fetchLocal(route,input,credential),data=await readReply(response);
  if(route==='invoke'&&(response.status===401||response.status===503))throw new LocalSessionUnavailableError();
  if(!response.ok)throw new Error(data.error??'Local request failed');return data;
}
function localErrorText(error:unknown):string{return isSessionUnavailable(error)?tr('The local Pocket session stopped responding. Close this window and reopen Pocket from the USB.','La session locale de Pocket ne répond plus. Fermez cette fenêtre et relancez Pocket depuis la clé USB.'):String(error instanceof Error?error.message:error);}
interface LaunchChallenge {challenge:string;setupRequired:boolean}
interface ProfileChoice {id:string;name:string}
interface ProfileChallenge {profileToken:string;profiles:ProfileChoice[];preferredProfileId?:string|null;manageProfiles?:boolean}
function unlockScreen(launch:LaunchChallenge):Promise<ProfileChallenge>{
  return new Promise((resolve,reject)=>{
    let french=navigator.language.toLowerCase().startsWith('fr'),setup=launch.setupRequired,busy=false;
    const translate=(en:string,fr:string)=>french?fr:en;
    const dialog=document.createElement('dialog');dialog.className='pocket-unlock';dialog.setAttribute('aria-labelledby','pocket-unlock-title');
    const brand=document.createElement('div');brand.className='unlock-brand';const icon=document.createElement('div');icon.className='logo';const wordmark=document.createElement('strong');wordmark.textContent='Looping AI Pocket';brand.append(icon,wordmark);
    const language=document.createElement('select');language.setAttribute('aria-label','Language / Langue');for(const [value,label] of [['en','English'],['fr','Français']]){const option=document.createElement('option');option.value=value;option.textContent=label;language.append(option);}language.value=french?'fr':'en';
    const top=document.createElement('div');top.className='unlock-top';top.append(brand,language);
    const title=document.createElement('h1');title.id='pocket-unlock-title';const description=document.createElement('p');const form=document.createElement('form');form.autocomplete='off';
    const label=document.createElement('label');const labelText=document.createElement('span');const password=document.createElement('input');password.type='password';password.autocomplete='off';password.required=true;password.minLength=12;password.maxLength=256;label.append(labelText,password);
    const confirmLabel=document.createElement('label');const confirmText=document.createElement('span');const confirmation=document.createElement('input');confirmation.type='password';confirmation.autocomplete='off';confirmation.minLength=12;confirmation.maxLength=256;confirmLabel.append(confirmText,confirmation);
    const warning=document.createElement('p');warning.className='unlock-warning';const feedback=document.createElement('p');feedback.className='unlock-feedback';feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
    const manageLabel=document.createElement('label');manageLabel.className='unlock-manage-choice';const manageProfiles=document.createElement('input');manageProfiles.type='checkbox';const manageText=document.createElement('span');manageLabel.append(manageProfiles,manageText);
    const submit=document.createElement('button');submit.type='submit';submit.className='primary';const close=document.createElement('button');close.type='button';close.className='secondary';
    const actions=document.createElement('div');actions.className='unlock-actions';actions.append(close,submit);form.append(label,confirmLabel,manageLabel,warning,feedback,actions);dialog.append(top,title,description,form);
    const render=()=>{document.documentElement.lang=french?'fr':'en';title.textContent=setup?translate('Protect your USB workspace','Protégez votre espace USB'):translate('Unlock your workspace','Déverrouillez votre espace');description.textContent=setup?translate('Create a personal password to encrypt your conversations, project documents and reports.','Créez un mot de passe personnel pour chiffrer vos discussions, documents et rapports.'):translate('Enter the password you created on this USB. Your AI and files remain local.','Saisissez le mot de passe créé sur cette clé USB. Votre IA et vos fichiers restent locaux.');labelText.textContent=translate('Password','Mot de passe');confirmText.textContent=translate('Confirm password','Confirmer le mot de passe');confirmLabel.hidden=!setup;confirmation.required=setup;warning.textContent=setup?translate('Use at least 12 characters. Remember your password: encrypted files cannot be recovered if you forget it. Existing managed files will be encrypted during setup.','Utilisez au moins 12 caractères. Mémorisez votre mot de passe : les fichiers chiffrés sont irrécupérables si vous l’oubliez. Les fichiers gérés existants seront chiffrés à la configuration.'):translate('Do not save this password in the browser.','N’enregistrez pas ce mot de passe dans le navigateur.');submit.textContent=setup?translate('Set password and protect files','Définir et protéger les fichiers'):translate('Unlock','Déverrouiller');close.textContent=translate('Close Pocket','Fermer Pocket');};
    const renderChoice=()=>{manageText.textContent=translate('Choose or manage profiles','Choisir ou gérer les profils');manageLabel.hidden=setup;};
    language.onchange=()=>{french=language.value==='fr';render();renderChoice();};
    dialog.addEventListener('cancel',e=>e.preventDefault());
    close.onclick=async()=>{if(busy)return;close.disabled=true;submit.disabled=true;try{await request('locked-close',{},launch.challenge);password.value='';confirmation.value='';feedback.textContent=translate('Pocket is closed. Close this window before ejecting the USB.','Pocket est fermé. Fermez cette fenêtre avant d’éjecter la clé USB.');dialog.close();dialog.remove();reject(new LocalSessionClosedError());}catch(e){feedback.textContent=localErrorText(e);close.disabled=false;submit.disabled=false;}};
    form.onsubmit=async event=>{
      event.preventDefault();if(busy)return;
      if(setup&&password.value!==confirmation.value){feedback.textContent=translate('Passwords do not match.','Les mots de passe ne correspondent pas.');return;}
      busy=true;submit.disabled=close.disabled=language.disabled=true;password.disabled=confirmation.disabled=manageProfiles.disabled=true;
      feedback.textContent=setup?translate('Encrypting and verifying workspace files…','Chiffrement et vérification des fichiers…'):translate('Verifying password…','Vérification du mot de passe…');
      try{const response=await fetchLocal('unlock',{password:password.value,confirmation:setup?confirmation.value:undefined},launch.challenge);const data=await readReply(response);
        if(!response.ok){if(typeof data.setupRequired==='boolean'&&data.setupRequired!==setup){setup=data.setupRequired;render();}throw new Error(data.error??'Unlock failed');}
        password.value='';confirmation.value='';dialog.close();dialog.remove();resolve({profileToken:String(data.profileToken),profiles:data.profiles,preferredProfileId:data.preferredProfileId,manageProfiles:manageProfiles.checked});
      }catch(error){feedback.textContent=localErrorText(error);password.value='';confirmation.value='';}
      finally{busy=false;submit.disabled=close.disabled=language.disabled=false;password.disabled=confirmation.disabled=manageProfiles.disabled=false;password.focus();}
    };
    render();renderChoice();document.body.append(dialog);dialog.showModal();password.focus();
  });
}
function chooseProfile(launch:ProfileChallenge):Promise<string>{
  return new Promise((resolve,reject)=>{
    let items=launch.profiles,busy=false;
    const dialog=document.createElement('dialog');dialog.className='pocket-unlock';dialog.setAttribute('aria-labelledby','profile-picker-title');
    const brand=document.createElement('div');brand.className='unlock-brand';const logo=document.createElement('div');logo.className='logo';const word=document.createElement('strong');word.textContent='Looping AI Pocket';brand.append(logo,word);
    const title=document.createElement('h1');title.id='profile-picker-title';title.textContent=tr('Choose your profile','Choisissez votre profil');
    const note=document.createElement('p');note.textContent=tr('Each profile keeps its own chats, projects and files. The same USB password unlocks all profiles.','Chaque profil conserve ses discussions, projets et fichiers. Le même mot de passe USB déverrouille tous les profils.');
    const list=document.createElement('select');list.setAttribute('aria-label',tr('Profile','Profil'));list.className='profile-picker-list';
    const name=document.createElement('input');name.placeholder=tr('New profile name','Nom du nouveau profil');name.setAttribute('aria-label',tr('Profile name','Nom du profil'));name.maxLength=60;
    const actions=document.createElement('div');actions.className='unlock-actions';const manage=document.createElement('div');manage.className='profile-picker-actions';
    function button(en:string,fr:string,style='secondary'){const b=document.createElement('button');b.type='button';b.className=style;b.textContent=tr(en,fr);return b;}
    const create=button('Add profile','Ajouter un profil'),rename=button('Rename selected','Renommer'),remove=button('Delete selected','Supprimer'),open=button('Open profile','Ouvrir le profil','primary'),close=button('Close Pocket','Fermer Pocket');
    const feedback=document.createElement('p');feedback.className='unlock-feedback';feedback.setAttribute('role','status');
    const refresh=(selected?:string)=>{const old=selected??list.value;list.replaceChildren();for(const profile of items){const option=document.createElement('option');option.value=profile.id;option.textContent=profile.name;list.append(option);}if(items.some(p=>p.id===old))list.value=old;remove.disabled=busy||items.length<=1;open.disabled=busy||!items.length;};
    const setBusy=(value:boolean)=>{busy=value;for(const b of [create,rename,open,close,list,name])b.disabled=value;remove.disabled=value||items.length<=1;};
    async function call(action:string,parameters:Record<string,unknown>={}){
      if(busy)return;setBusy(true);feedback.textContent='';
      try{const data=await request('profiles',{action,...parameters},launch.profileToken);
        if(action==='select'){dialog.close();dialog.remove();resolve(String(data.token));return;}
        if(action==='close'){feedback.textContent=tr('Pocket is closed. Close the window before ejecting the USB.','Pocket est fermé. Fermez la fenêtre avant d’éjecter la clé USB.');dialog.close();dialog.remove();reject(new LocalSessionClosedError());return;}
        items=data.profiles;refresh(action==='create'?items.at(-1)?.id:undefined);name.value='';if(data.archive)feedback.textContent=tr('Profile archived on the USB.','Profil archivé sur la clé USB.')+' '+data.archive;
      }catch(error){feedback.textContent=localErrorText(error);}finally{setBusy(false);refresh();}
    }
    create.onclick=()=>{if(name.value.trim())void call('create',{name:name.value.trim()});else name.focus();};
    rename.onclick=()=>{if(name.value.trim())void call('rename',{id:list.value,name:name.value.trim()});else name.focus();};
    remove.onclick=()=>{const selected=items.find(p=>p.id===list.value);if(selected&&window.confirm(tr('Remove this profile from Pocket? Its encrypted chats and files will be archived on the USB.','Supprimer ce profil de Pocket ? Ses discussions et fichiers chiffrés seront archivés sur la clé USB.')+'\n'+selected.name))void call('delete',{id:selected.id,approved:true});};
    open.onclick=()=>void call('select',{id:list.value});close.onclick=()=>void call('close');dialog.addEventListener('cancel',e=>e.preventDefault());
    manage.append(create,rename,remove);actions.append(close,open);dialog.append(brand,title,note,list,name,manage,feedback,actions);document.body.append(dialog);refresh(launch.preferredProfileId??undefined);dialog.showModal();list.focus();
  });
}
async function openPreferredProfile(launch:ProfileChallenge):Promise<string>{
  if(!launch.manageProfiles&&launch.preferredProfileId&&launch.profiles.some(profile=>profile.id===launch.preferredProfileId)){
    try{const data=await request('profiles',{action:'select',id:launch.preferredProfileId},launch.profileToken);return String(data.token);}
    catch(error){if(isSessionUnavailable(error))throw error;}
  }
  return chooseProfile(launch);
}
const session=grant?request('session',{},grant).then(value=>unlockScreen(value as LaunchChallenge)).then(openPreferredProfile):Promise.reject(new Error('Open Pocket using the Personal USB launcher'));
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
