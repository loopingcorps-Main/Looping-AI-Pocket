import React,{useState} from 'react';
import type {Language} from '../../../packages/contracts/deployment';

interface Props {profile:{id:string;name:string};language:Language;busy:boolean;onReset:(profileId:string,confirmation:string,keepBackup:boolean)=>Promise<{archive:string|null}|undefined>}

export function ProfileResetPanel({profile,language,busy,onReset}:Props){
  const t=(en:string,fr:string)=>language==='fr'?fr:en;
  const [open,setOpen]=useState(false),[confirmation,setConfirmation]=useState(''),[keepBackup,setKeepBackup]=useState(true),[running,setRunning]=useState(false),[result,setResult]=useState<{archive:string|null}|null>(null);
  const blocked=busy||running;
  function cancel(){setOpen(false);setConfirmation('');setKeepBackup(true);}
  async function reset(){
    if(blocked||confirmation!=='RESET')return;
    setRunning(true);setResult(null);
    try{const next=await onReset(profile.id,confirmation,keepBackup);if(next){setResult(next);cancel();}}
    finally{setRunning(false);}
  }
  return <section className="pane profile-reset-panel" aria-label={t('Reset profile data','Réinitialiser les données du profil')}>
    <div className="profile-reset-heading"><div><h2>{t('Reset profile data','Réinitialiser les données du profil')}</h2><p className="muted">{t('Start fresh in','Repartir de zéro dans')} <strong>{profile.name}</strong>. {t('Installed AI and embedding models, the USB password and other profiles stay unchanged.','Les modèles IA et d’intégration installés, le mot de passe USB et les autres profils restent inchangés.')}</p></div>{!open&&<button className="secondary storage-danger" disabled={blocked} onClick={()=>{setResult(null);setOpen(true);}}>{t('Reset profile…','Réinitialiser le profil…')}</button>}</div>
    {open&&<div className="storage-confirm" role="group" aria-label={t('Confirm profile reset','Confirmer la réinitialisation')}>
      <strong>{t('Clear all managed data in this profile?','Effacer toutes les données gérées de ce profil ?')}</strong>
      <p>{t('Projects, imported files and images, conversations, project memory, generated reports, workflow records, embedding indexes and project Trash will be removed from this profile. Shared exported copies and earlier recovery archives are not included.','Les projets, fichiers et images importés, discussions, mémoires, rapports, historiques de workflow, index et corbeilles seront retirés de ce profil. Les copies exportées et anciennes archives de récupération ne sont pas incluses.')}</p>
      <label className="profile-reset-checkbox"><input type="checkbox" checked={keepBackup} disabled={blocked} onChange={e=>setKeepBackup(e.target.checked)}/><span>{t('Keep an encrypted recovery archive on this USB','Conserver une archive de récupération chiffrée sur cette clé USB')}</span></label>
      <p className={keepBackup?'muted':'storage-danger'}>{keepBackup?t('A recovery archive keeps the former files on the USB; it does not reclaim their storage space.','L’archive conserve les anciens fichiers sur la clé USB et ne libère pas leur espace.'):t('Permanent deletion cannot be undone. This is not a secure physical-media erase.','La suppression définitive est irréversible. Il ne s’agit pas d’un effacement physique sécurisé du support.')}</p>
      <label htmlFor="profile-reset-confirmation">{t('Type RESET to confirm','Saisissez RESET pour confirmer')}</label>
      <input id="profile-reset-confirmation" value={confirmation} maxLength={5} disabled={blocked} autoComplete="off" spellCheck={false} onChange={e=>setConfirmation(e.target.value)} placeholder="RESET"/>
      <div className="storage-actions"><button className="secondary" disabled={blocked} onClick={cancel}>{t('Cancel','Annuler')}</button><button className="secondary storage-danger" disabled={blocked||confirmation!=='RESET'} onClick={()=>void reset()}>{running?t('Resetting…','Réinitialisation…'):keepBackup?t('Reset and keep archive','Réinitialiser et conserver l’archive'):t('Permanently reset profile','Réinitialiser définitivement')}</button></div>
    </div>}
    {result&&<p className="storage-notice" role="status">{t('Profile reset complete. Installed models are unchanged.','Profil réinitialisé. Les modèles installés sont inchangés.')}{result.archive&&<><br/>{t('Encrypted recovery archive:','Archive de récupération chiffrée :')} <code>{result.archive}</code></>}</p>}
  </section>;
}
