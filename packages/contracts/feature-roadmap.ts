import type {Language} from './deployment.ts';

export type FeatureStatus='done'|'partial'|'planned';
type LocalText=Record<Language,string>;
export interface RoadmapFeature {
  id:string;
  title:LocalText;
  benefit:LocalText;
  status:FeatureStatus;
  priority:'high'|'medium';
  detail:LocalText;
}

// Shipped with the application, not fetched. Update only with implementation
// evidence in a reviewed build; partial work never counts as completed.
export const FEATURE_ROADMAP:readonly RoadmapFeature[]=[
  {
    id:'project-knowledge-index',
    title:{en:'Persistent project knowledge index',fr:'Index de connaissances du projet'},
    benefit:{en:'Index documents once and update only modified files.',fr:'Indexer les documents une fois et ne réindexer que les fichiers modifiés.'},
    priority:'high',status:'partial',
    detail:{en:'A bounded encrypted embedding cache exists. A complete reusable project index and its own progress view are not yet available.',fr:'Un cache chiffré de vecteurs limité existe. L’index complet réutilisable du projet et son suivi dédié restent à réaliser.'},
  },
  {
    id:'document-intelligence-modes',
    title:{en:'Document intelligence modes',fr:'Modes d’analyse documentaire'},
    benefit:{en:'Choose a quick answer or a deeper multi-document analysis.',fr:'Choisir une réponse rapide ou une analyse approfondie de plusieurs documents.'},
    priority:'high',status:'partial',
    detail:{en:'Automatic bounded multi-pass summaries exist. Explicit Quick and Deep mode controls are not yet available.',fr:'Des synthèses automatiques en plusieurs passes existent. Les sélecteurs Rapide et Approfondi restent à ajouter.'},
  },
  {
    id:'offline-ocr',
    title:{en:'Offline OCR',fr:'Reconnaissance de texte hors ligne (OCR)'},
    benefit:{en:'Read scanned PDFs, photographs, receipts and screenshots.',fr:'Lire les PDF numérisés, photos, reçus et captures d’écran.'},
    priority:'high',status:'planned',
    detail:{en:'Text-bearing documents are supported; image and scanned-page text recognition is not implemented.',fr:'Les documents contenant du texte sont pris en charge ; la reconnaissance de texte des images et pages numérisées reste à réaliser.'},
  },
  {
    id:'project-dashboard',
    title:{en:'Project dashboard',fr:'Tableau de bord du projet'},
    benefit:{en:'See files, summaries, important information and connections together.',fr:'Consulter ensemble les fichiers, synthèses, informations importantes et liens.'},
    priority:'high',status:'partial',
    detail:{en:'Project file icons, document connections and reports exist. The unified project dashboard is not yet available.',fr:'Les icônes, liens entre documents et rapports existent. Le tableau de bord unifié reste à réaliser.'},
  },
  {
    id:'model-benchmark',
    title:{en:'AI model benchmark',fr:'Test comparatif des modèles IA'},
    benefit:{en:'Test installed models and recommend the best fit for this computer.',fr:'Tester les modèles installés et recommander le plus adapté à cet ordinateur.'},
    priority:'medium',status:'planned',
    detail:{en:'Hardware recommendations exist; a measured comparative benchmark is not implemented.',fr:'Des recommandations matérielles existent ; le test comparatif mesuré reste à réaliser.'},
  },
  {
    id:'conversation-search',
    title:{en:'Conversation search',fr:'Recherche dans les conversations'},
    benefit:{en:'Find information in previous conversations.',fr:'Retrouver les informations des conversations précédentes.'},
    priority:'medium',status:'planned',
    detail:{en:'Conversation history exists; cross-conversation search is not implemented.',fr:'L’historique des conversations existe ; la recherche entre conversations reste à réaliser.'},
  },
  {
    id:'encrypted-project-backup',
    title:{en:'Encrypted project backup',fr:'Sauvegarde chiffrée du projet'},
    benefit:{en:'Export and restore a complete encrypted project.',fr:'Exporter et restaurer un projet complet et chiffré.'},
    priority:'medium',status:'planned',
    detail:{en:'Protected project storage exists. A complete encrypted project export and restore workflow is not implemented.',fr:'Le stockage protégé des projets existe. Le parcours complet d’exportation et de restauration chiffrés reste à réaliser.'},
  },
];

export function roadmapCounts(features:readonly RoadmapFeature[]=FEATURE_ROADMAP){
  return {total:features.length,done:features.filter(feature=>feature.status==='done').length,partial:features.filter(feature=>feature.status==='partial').length,planned:features.filter(feature=>feature.status==='planned').length};
}

// Completed development improvements, separate from the seven future goals.
export const RECENT_FEATURE_UPDATES:readonly LocalText[]=[
  {en:'NEURO Alive: interactive gestures, personality and optional offline sound effects',fr:'NEURO Alive : gestes interactifs, personnalité et effets sonores hors ligne facultatifs'},
  {en:'Reset the active profile without removing AI or embedding models',fr:'Réinitialisation du profil actif sans supprimer les modèles IA ou d’intégration'},
  {en:'Compact project chat and /filename autocomplete',fr:'Discussion de projet compacte et saisie automatique /nom de fichier'},
  {en:'Project file selection without repeated attachment chips',fr:'Sélection des fichiers du projet sans pièces jointes répétées'},
  {en:'Collapsible source evidence and analysis notes',fr:'Sources et notes d’analyse repliables'},
  {en:'Document-reading progress and embedding diagnostics',fr:'Progression de lecture et diagnostic des vecteurs'},
];
