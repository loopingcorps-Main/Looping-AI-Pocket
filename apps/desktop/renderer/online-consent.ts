import type {Language} from '../../../packages/contracts/deployment';
import type {OnlineApproval} from '../../../packages/contracts/online-consent';

export function consentDialog(title:string,message:string,language:Language):Promise<boolean>{
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog');dialog.className='browser-file-dialog online-consent-dialog';
    const heading=document.createElement('h3');heading.textContent=title;
    const detail=document.createElement('p');detail.textContent=message;detail.style.whiteSpace='pre-line';
    const controls=document.createElement('div');controls.className='update-actions';
    const cancel=document.createElement('button');cancel.className='secondary';cancel.textContent=language==='fr'?'Annuler':'Cancel';
    const approve=document.createElement('button');approve.className='primary';approve.textContent=language==='fr'?'Confirmer':'Confirm';
    let finished=false;
    const finish=(accepted:boolean)=>{if(finished)return;finished=true;dialog.close();dialog.remove();resolve(accepted);};
    cancel.onclick=()=>finish(false);approve.onclick=()=>finish(true);
    dialog.addEventListener('cancel',event=>{event.preventDefault();finish(false);});
    dialog.addEventListener('close',()=>finish(false),{once:true});
    controls.append(cancel,approve);dialog.append(heading,detail,controls);document.body.append(dialog);dialog.showModal();cancel.focus();
  });
}
export async function confirmOnline(language:Language,scope:'models'|'updates',action:string,detail:string,enable=false,ask=consentDialog):Promise<OnlineApproval|null>{
  const fr=language==='fr';
  const title=scope==='updates'?'GitHub — '+(fr?'Mises à jour':'Software updates'):'Hugging Face — GGUF';
  if(enable&&!await ask(title,fr
    ?'Pocket est hors ligne par défaut. La connexion Internet révélera votre adresse IP au service distant. Aucun chat, projet ou document ne sera transmis. Les autres fonctions restent hors ligne.'
    :'Pocket is offline by default. Connecting reveals your IP address to the remote service. No chats, projects or documents will be sent. All other application features remain offline.',language))return null;
  if(!await ask(title,detail,language))return null;
  return {action,confirmed:true};
}
