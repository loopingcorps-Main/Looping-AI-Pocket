import React,{useEffect,useState} from 'react';
import type {Language} from '../../../packages/contracts/deployment';
import type {UpdateStatus} from '../../../packages/contracts/updates';
import {confirmOnline,consentDialog} from './online-consent';
import {translate} from '../../../packages/contracts/localization';

export function SoftwareUpdates({language,institutional}:{language:Language;institutional:boolean}){
  const t=(label:string)=>translate(language,label);
  const [status,setStatus]=useState<UpdateStatus|null>(null);
  const [error,setError]=useState('');
  const [requestPending,setRequestPending]=useState(false);
  const api=window.pocket.updates;
  useEffect(()=>{
    let live=true;
    const refresh=()=>api.status().then(next=>{if(live)setStatus(next);}).catch(cause=>{if(live)setError(String(cause));});
    void refresh();const timer=setInterval(refresh,350);
    return()=>{live=false;clearInterval(timer);};
  },[]);
  async function action(operation:()=>Promise<UpdateStatus>){
    setRequestPending(true);setError('');
    try{setStatus(await operation());}catch(cause){setError(String(cause));}finally{setRequestPending(false);}
  }
  const fr=language==='fr';
  async function online(kind:'enable'|'check'|'download'){
    if(!status)return;
    const version=status.latestCompatibleVersion??'';
    const detail=kind==='enable'?(fr?'Autoriser uniquement les mises à jour GitHub pour cette session ? Chaque connexion demandera une confirmation.':'Allow GitHub updates only for this session? Every connection requires confirmation.'):
      kind==='check'?(fr?'Consulter uniquement les publications de loopingcorps-Main/Looping-AI-Pocket sur GitHub ? Aucun téléchargement ni installation.':'Contact GitHub only to check releases of loopingcorps-Main/Looping-AI-Pocket? Nothing will be downloaded or installed.'):
      (fr?'Télécharger la version '+version+' sur USB ? Taille : ':'Download version '+version+' to USB? Size: ')+bytes(status.candidateBytes??null)+(fr?'\nLe paquet doit réussir les contrôles SHA-256 et de signature avant installation.':'\nThe package must pass SHA-256 and signature verification before installation.');
    const approval=await confirmOnline(language,'updates',kind==='enable'?'updates-enable':kind==='check'?'updates-check':'updates-download:'+status.approvalIdentity,detail,kind==='enable');
    if(approval)void action(()=>kind==='enable'?api.authorizeOnline(approval):kind==='check'?api.check(approval):api.download(approval));
  }
  async function install(){
    if(await consentDialog(t('Install verified update'),fr?'Installer la version vérifiée '+status?.stagedVersion+' sur USB et redémarrer Pocket ?':'Install verified version '+status?.stagedVersion+' on the USB and restart Pocket?',language))void action(()=>api.install({action:'updates-install:'+status?.approvalIdentity,confirmed:true}));
  }
  const busy=status?.phase==='checking'||status?.phase==='downloading'||status?.phase==='installing'||status?.phase==='restoring';
  const bytes=(value:number|null)=>value===null?t('Unavailable'):new Intl.NumberFormat(language,{maximumFractionDigits:2}).format(value/1024**2)+' MiB';
  return <section className="pane software-updates">
    <div className="update-heading"><div><h2>{t('Software Updates')}</h2><p>{institutional?t('Offline updates only'):fr?'Autorisation GitHub facultative ; aucune vérification automatique.':'Optional GitHub access; no automatic update checks.'}</p></div><span className="badge">{t('Development validation')}</span></div>
    <div className="update-versions"><div><small>{t('Installed version')}</small><strong>{status?.currentVersion??t('Unavailable')}</strong></div><div><small>{t('Latest compatible release candidate')}</small><strong>{status?.latestCompatibleVersion??t('Unavailable')}</strong></div><div><small>{t('Previous managed version')}</small><strong>{status?.previousVersion??t('Unavailable')}</strong></div></div>
    {status?.lastResult&&<p role="status">{t('Last managed update result')} · {status.lastResult}</p>}
    {institutional?<div className="update-policy"><strong>{t('Offline updates only')}</strong><p>{t('Institutional update import requires an authenticated, approved administrator and a verified offline package.')}</p></div>:null}
    {!institutional&&<div className="update-policy">
      <strong>{status?.onlineAuthorized?(fr?'GitHub autorisé pour cette session':'GitHub authorised for this session'):(fr?'GitHub hors ligne':'GitHub offline')}</strong>
      <p>{fr?'Seul le dépôt officiel est accessible. Vous pouvez retirer cette autorisation à tout moment.':'Only the official release repository is accessible. Revoke permission at any time.'}</p>
      <div className="update-actions">
        {status?.onlineAuthorized?<button className="secondary" onClick={()=>void action(()=>api.revokeOnline())}>{fr?'Couper GitHub':'Disable GitHub access'}</button>:<button className="secondary" disabled={!status||busy||requestPending} onClick={()=>void online('enable')}>{fr?'Autoriser GitHub':'Enable GitHub updates'}</button>}
        <button className="secondary" disabled={requestPending||!status?.canCheck} onClick={()=>void online('check')}>{fr?'Vérifier les mises à jour':'Check for updates'}</button>
        <button className="primary" disabled={requestPending||!status?.canDownload} onClick={()=>void online('download')}>{fr?'Télécharger la mise à jour':'Download update'}</button>
      </div>
    </div>}
    <div className="update-actions">
      {institutional&&<button className="primary" disabled={requestPending||!status?.canImportOffline} onClick={()=>void action(()=>api.importOffline())}>{t('Import approved offline package')}</button>}
      {!institutional&&<button className="secondary" disabled={requestPending||busy||!status?.canImportLocal} onClick={()=>void action(()=>api.importLocal())}>{t('Import verified local update package')}</button>}
      <button className="secondary" disabled={requestPending||!status?.canInstall} onClick={()=>void install()}>{t('Install verified update')}{status?.stagedVersion?' · '+status.stagedVersion:''}</button>
      <button className="secondary" disabled={requestPending||!status?.canRestore} onClick={()=>void action(()=>api.restore({action:'updates-restore:'+status?.approvalIdentity,confirmed:true}))}>{t('Restore previous version')}</button>
      {(status?.phase==='checking'||status?.phase==='downloading')&&<button className="secondary" onClick={()=>void action(()=>api.cancel())}>{t('Cancel')}</button>}
    </div>
    {status?.phase==='checking'&&<p role="status">{t('Checking GitHub release metadata…')}</p>}
    {status?.phase==='no-update'&&<p role="status">{t('No newer compatible release candidate found.')}</p>}
    {status&&status.totalBytes!==null&&<div className="update-progress"><label htmlFor="update-download-progress">{t('Download progress')} · {bytes(status.downloadedBytes)} / {bytes(status.totalBytes)}</label><progress id="update-download-progress" value={status.downloadedBytes} max={status.totalBytes}/></div>}
    {status?.phase==='available'&&<p className="update-note">{t('Release metadata detected. Package authenticity remains unverified.')}</p>}
    {(status?.phase==='installing'||status?.phase==='restoring')&&<p role="status">{t('Validating application version…')}</p>}
    {status?.phase==='verified'&&<p role="status">{t('Package verified and staged.')}</p>}
    {(error||status?.message)&&<div className="chat-alert" role="status">{error||t(status!.message!)}</div>}
    {status?.releaseNotes!==null&&status?.releaseNotes!==undefined&&<div className="update-notes"><h3>{t('Release notes')}</h3><pre>{status.releaseNotes||t('No release notes provided.')}</pre></div>}
    <p className="capability-note">{t(status?.managedRestart?'Managed restart is enabled for this verified installation. Your projects and data are preserved.':status?.trustConfigured?'The Personal update verification key is configured. Installation and rollback require the managed portable launcher.':'The release verification key is not configured. Installation and rollback remain unavailable.')}</p>
  </section>;
}
