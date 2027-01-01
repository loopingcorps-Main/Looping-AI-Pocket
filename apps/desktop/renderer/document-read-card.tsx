import React from 'react';
import type {DocumentReadProgress,DocumentReadReport} from '../../../packages/contracts/document-progress';
import type {Language} from '../../../packages/contracts/deployment';

function embeddingText(report:DocumentReadReport,fr:boolean){
  const reason=report.embeddingReason;
  const explanation=reason==='adapter'?(fr?'Le moteur actuel ne prend pas en charge ce modèle.':'The active engine does not support embedding retrieval.'):
    reason==='memory'?(fr?'Mémoire RAM disponible insuffisante.':'Insufficient available system RAM.'):
    reason==='timeout'?(fr?'Délai du moteur dépassé.':'The local embedding runtime timed out.'):
    reason==='invalid'?(fr?'Vecteurs incompatibles ou invalides.':'Invalid or incompatible embedding vectors.'):
    reason==='space'?(fr?'Espace disponible insuffisant sur le support portable.':'Insufficient free space on the portable drive.'):
    reason==='model'?(fr?'Échec de la vérification ou de l’enregistrement du modèle.':'Embedding model verification or registration failed.'):
    reason==='runtime-api'?(fr?'Le moteur local a refusé la requête':'The local runtime rejected the request')+(report.embeddingHttpStatus?' (HTTP '+report.embeddingHttpStatus+').':'.'):
    reason==='unavailable'?(fr?'Moteur local indisponible.':'Local embedding runtime unavailable.'):
    (fr?'Le moteur local a échoué. Vérifiez le modèle dans les paramètres.':'Local embedding operation failed. Check the model and engine in Settings.');
  switch(report.embedding){
    case 'semantic':return fr?'Recherche sémantique utilisée (vecteurs réels validés).':'Semantic retrieval used (validated vectors).';
    case 'fallback':return (fr?'Recherche par mots-clés : ':'Keyword fallback: ')+explanation;
    case 'not-available':return fr?'Aucun modèle d’embedding compatible et vérifié sélectionné. Recherche par mots-clés.':'No verified compatible embedding model available. Keyword search used.';
    case 'not-needed':return fr?'Embedding non requis pour cette analyse.':'Embedding not required for this analysis.';
    case 'running':return fr?'Modèle d’embedding local en cours d’utilisation.':'Local embedding operation in progress.';
    default:return fr?'Embedding en attente.':'Embedding pending.';
  }
}
export function DocumentReadCard({report,language,live=false}:{report:DocumentReadReport|DocumentReadProgress;language:Language;live?:boolean}){
  const fr=language==='fr',phase='phase' in report?report.phase:undefined;
  const stage=phase==='reading'?(fr?'Lecture des documents':'Reading documents'):phase==='embedding'?(fr?'Recherche sémantique locale':'Local semantic retrieval'):phase==='summarising'?(fr?'Synthèse par document':'Summarising documents'):phase==='ranking'?(fr?'Sélection des extraits':'Selecting excerpts'):phase==='generating'?(fr?'Génération de la réponse':'Generating the answer'):(fr?'Analyse des documents':'Document analysis');
  const determinate=phase==='summarising'&&!!report.summaryPassesPlanned||phase==='reading'&&report.totalFiles>0||phase==='embedding'&&report.vectorsPlanned>0&&report.vectorsCreated<report.vectorsPlanned;
  const count=phase==='summarising'?(report.summaryPassesCompleted??0):phase==='reading'?report.checkedFiles:report.vectorsCreated,total=phase==='summarising'?(report.summaryPassesPlanned??0):phase==='reading'?report.totalFiles:report.vectorsPlanned;
  const pending=phase==='embedding'&&report.queryEmbedded&&report.vectorsCreated===report.vectorsPlanned;
  return <section className={'document-read-card'+(live?' live':'')} aria-live={live?'polite':undefined} aria-label={stage}>
    <header><strong>{stage}</strong><span>{fr?'Local • Hors ligne':'Local • Offline'}</span></header>
    {live&&<progress aria-label={stage} max={determinate?total:undefined} value={determinate?count:undefined}/>}
    {live&&(phase==='reading'||phase==='summarising')&&'currentFile' in report&&report.currentFile&&<p className="read-current">{report.currentFile}</p>}
    {live&&phase==='embedding'&&!report.queryEmbedded&&<p>{fr?'Chargement du modèle et vectorisation de la question…':'Loading embedding model and encoding the question…'}</p>}
    {live&&pending&&<p>{fr?'Classement des résultats et restauration du modèle de conversation…':'Ranking results and restoring the chat model…'}</p>}
    <div className="document-read-metrics">
      <div><b>{report.checkedFiles}/{report.totalFiles}</b><small>{fr?'Fichiers examinés':'Files checked'}</small></div>
      <div><b>{report.readableFiles}</b><small>{fr?'Texte extrait':'Text extracted'}</small></div>
      <div><b>{report.chunks}</b><small>{fr?'Passages extraits':'Extracted passages'}</small></div>
      {(!live||phase==='generating')&&<div><b>{report.filesUsed}/{report.totalFiles}</b><small>{fr?'Fichiers fournis en extraits':'Files represented by excerpts'}</small></div>}
    </div>
    <p className={'embedding-outcome '+report.embedding}>{embeddingText(report,fr)}</p>
    {(report.queryEmbedded||report.vectorsCreated>0||report.vectorsCached>0)&&<p>{fr?'Question vectorisée : ':'Query vectorised: '}{report.queryEmbedded?(fr?'oui':'yes'):(fr?'non':'no')} · {fr?'Nouveaux vecteurs':'New vectors'}: {report.vectorsCreated}/{report.vectorsPlanned} · {fr?'Cache réutilisé':'Cache reused'}: {report.vectorsCached}</p>}
    {(report.embeddingRetries??0)>0&&<p>{fr?'Requêtes réduites après HTTP 413':'Smaller-request retries after HTTP 413'}: {report.embeddingRetries} · {fr?'Passages non vectorisés':'Rejected passages'}: {report.vectorsSkipped??0}</p>}
    {!!report.summaryPassesPlanned&&<p>{fr?'Synthèses terminées':'Document summary passes completed'}: {report.summaryPassesCompleted??0}/{report.summaryPassesPlanned} · {report.excerptsUsed} {fr?'passages transmis':'passages analysed by chat model'}</p>}
    {(!live||phase==='generating')&&<p>{report.excerptsUsed} {fr?'extraits transmis au modèle. La réponse repose sur ces extraits, pas nécessairement sur le contenu intégral.':'excerpts sent to the chat model. The answer uses these excerpts, not necessarily the full contents.'}</p>}
  </section>;
}
