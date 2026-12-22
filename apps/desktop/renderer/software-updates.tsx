import React,{useEffect,useState} from 'react';
import type {Language} from '../../../packages/contracts/deployment';
import {UPDATE_REPOSITORY} from '../../../packages/contracts/updates';
import type {UpdateStatus} from '../../../packages/contracts/updates';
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
  const busy=status?.phase==='checking'||status?.phase==='downloading'||status?.phase==='installing'||status?.phase==='restoring';
  const bytes=(value:number|null)=>value===null?t('Unavailable'):new Intl.NumberFormat(language,{maximumFractionDigits:2}).format(value/1024**2)+' MiB';
  return <section className="pane software-updates">
    <div className="update-heading"><div><h2>{t('Software Updates')}</h2><p>{t('Manual update checks for your portable application.')}</p></div><span className="badge">{t('Development validation')}</span></div>
    <div className="update-versions"><div><small>{t('Installed version')}</small><strong>{status?.currentVersion??t('Unavailable')}</strong></div><div><small>{t('Latest compatible release candidate')}</small><strong>{status?.latestCompatibleVersion??t('Unavailable')}</strong></div><div><small>{t('Previous managed version')}</small><strong>{status?.previousVersion??t('Unavailable')}</strong></div></div>
    {status?.lastResult&&<p role="status">{t('Last managed update result')} · {status.lastResult}</p>}
    {institutional?<div className="update-policy"><strong>{t('Offline updates only')}</strong><p>{t('Institutional update import requires an authenticated, approved administrator and a verified offline package.')}</p></div>:<div className="update-policy"><strong>{t('Approved GitHub repository')}</strong><p>{UPDATE_REPOSITORY}</p><p>{t(status?.onlineAuthorized?'Online update access authorized for this session.':'Online checks require your explicit approval.')}</p></div>}
    <div className="update-actions">
      {!institutional&&<><button className="secondary" disabled={requestPending||busy||status?.onlineAuthorized!==false} onClick={()=>void action(()=>api.authorizeOnline())}>{t('Allow online access')}</button>{status?.onlineAuthorized&&<button className="secondary" onClick={()=>void action(()=>api.revokeOnline())}>{t('Turn off online access')}</button>}<button className="primary" disabled={requestPending||!status?.canCheck} onClick={()=>void action(()=>api.check())}>{t('Check for updates')}</button></>}
      {institutional&&<button className="primary" disabled={requestPending||!status?.canImportOffline} onClick={()=>void action(()=>api.importOffline())}>{t('Import approved offline package')}</button>}
      {!institutional&&<button className="secondary" disabled={requestPending||busy||!status?.canImportLocal} onClick={()=>void action(()=>api.importLocal())}>{t('Import verified local update package')}</button>}
      {!institutional&&<button className="secondary" disabled={requestPending||!status?.canDownload} onClick={()=>void action(()=>api.download())}>{t('Download update')}</button>}
      <button className="secondary" disabled={requestPending||!status?.canInstall} onClick={()=>void action(()=>api.install())}>{t('Install verified update')}{status?.stagedVersion?' · '+status.stagedVersion:''}</button>
      <button className="secondary" disabled={requestPending||!status?.canRestore} onClick={()=>void action(()=>api.restore())}>{t('Restore previous version')}</button>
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
