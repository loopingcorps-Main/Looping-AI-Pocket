import type {Language} from '../../../packages/contracts/deployment.ts';
import type {HubModel,ModelHubAPI,ModelHubStatus} from '../../../packages/contracts/model-hub.ts';
import {confirmOnline} from './online-consent.ts';

// The publisher's official small GGUF; metadata, license, pinned revision, exact
// byte count and publisher digest must still be returned by the approved hub.
export const EMBEDDING_SETUP_REPOSITORY='nomic-ai/nomic-embed-text-v1.5-GGUF';
export const EMBEDDING_SETUP_FILE='nomic-embed-text-v1.5.Q4_K_M.gguf';
export type EmbeddingSetupResult={state:'installed'|'started'|'cancelled'|'already-running';status:ModelHubStatus};
export function isSetupCandidate(model:HubModel):boolean{
  return model.repository===EMBEDDING_SETUP_REPOSITORY&&model.architecture==='nomic-bert'&&model.blocked===null&&model.license==='apache-2.0'&&/^[a-f0-9]{40}$/i.test(model.revision)&&model.files.length===1&&model.files[0].path===EMBEDDING_SETUP_FILE&&Number.isSafeInteger(model.bytes)&&model.bytes>0&&model.bytes<=128*1024**2&&model.files[0].bytes===model.bytes&&/^[a-f0-9]{64}$/i.test(model.files[0].sha256??'');
}
export const hasEmbeddingCandidate=(status:ModelHubStatus)=>status.installed.some(item=>!!item.model?.embeddingOnly&&!item.blocked&&item.files.length===1&&/^[a-f0-9]{32}$/.test(item.id));

/** A single entry point to the existing four confirmation stages. It never
 * makes a network call itself or bypasses the hub's operation-specific grants. */
export async function runEmbeddingSetup(api:ModelHubAPI,language:Language,onStatus:(status:ModelHubStatus)=>void,confirm=confirmOnline):Promise<EmbeddingSetupResult>{
  const fr=language==='fr';let status=await api.status();onStatus(status);
  if(status.institutional)throw new Error(fr?'Installation en ligne interdite.':'Online installation is locked.');
  if(hasEmbeddingCandidate(status))return {state:'installed',status};
  if(status.jobs.some(job=>['downloading','verifying'].includes(job.state)))return {state:'already-running',status};
  if(!status.online){
    const approval=await confirm(language,'models','models-enable',fr?'Autoriser uniquement les métadonnées et les téléchargements GGUF publics sur Hugging Face pour cette session ? Chaque opération demande une confirmation.':'Allow only public GGUF metadata and downloads on Hugging Face for this session? Each operation requires confirmation.',true);
    if(!approval)return {state:'cancelled',status};
    status=await api.authorizeOnline(approval);onStatus(status);
  }
  const existing=status.jobs.find(job=>isSetupCandidate(job.model)&&['paused','error'].includes(job.state));
  let candidate=existing?.model;
  if(!candidate){
    const approval=await confirm(language,'models','models-inspect:'+EMBEDDING_SETUP_REPOSITORY,(fr?'Consulter les métadonnées publiques de ce modèle d’embeddings uniquement ?':'Inspect the public metadata for this embedding model only?')+'\n'+EMBEDDING_SETUP_REPOSITORY);
    if(!approval)return {state:'cancelled',status};
    const matches=(await api.inspect(EMBEDDING_SETUP_REPOSITORY,approval)).filter(isSetupCandidate);
    if(matches.length!==1)throw new Error(fr?'Le fichier GGUF officiel, sa licence ou son empreinte publiée n’a pas pu être vérifié. Aucun téléchargement.':'The official GGUF file, license or published digest could not be verified. No download started.');
    candidate=matches[0];
  }
  const detail=[fr?'Télécharger uniquement ce fichier vérifié dans la bibliothèque de modèles USB ?':'Download only this verified file into the USB model library?',candidate.repository,candidate.files[0].path,`${(candidate.bytes/1024**2).toFixed(1)} MiB`,candidate.license!,`SHA-256: ${candidate.files[0].sha256}`,fr?'La compatibilité sera vérifiée avant la recherche sémantique locale.':'Local embedding compatibility will be checked before semantic search.'].join('\n');
  const approval=await confirm(language,'models',(existing?'models-resume:':'models-download:')+candidate.id,detail);
  if(!approval)return {state:'cancelled',status};
  status=await (existing?api.resume(candidate.id,approval):api.download(candidate.id,approval));onStatus(status);
  return {state:'started',status};
}
