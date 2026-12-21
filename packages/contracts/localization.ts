import type { DeploymentProfile, Language } from './deployment';
import { NAVIGATION } from './pocket.ts';
import type { Section } from './pocket';

const INSTITUTIONAL: readonly Section[] = ['Home','AI Chat','Assistants','Library','Procedures','Conciliation','Drafts','Journal','Administration','Privacy Centre','Maintenance','Settings'];
const labels: Record<Section, string> = {
  Home:'Accueil', 'AI Chat':'Conversation IA', Assistants:'Assistants', 'Agent Studio':'Studio d’agents',
  Documents:'Documents', 'Model Hub':'Catalogue des modèles', Knowledge:'Connaissances',
  'Privacy Centre':'Confidentialité', Settings:'Paramètres', Library:'Bibliothèque', Procedures:'Procédures',
  Conciliation:'Conciliation', Drafts:'Brouillons', Journal:'Journal', Administration:'Administration', Maintenance:'Maintenance'
};
export function navigation(profile: DeploymentProfile, language: Language): { id: Section; label: string }[] {
  const items = profile === 'institutional' ? INSTITUTIONAL : NAVIGATION;
  return items.map(id => {
    const institutionalLabel = profile === 'institutional' ?
      (id === 'Home' ? (language === 'fr' ? 'Tableau de bord' : 'Dashboard') :
       id === 'AI Chat' ? (language === 'fr' ? 'Assistant IA' : 'AI Assistant') :
       id === 'Privacy Centre' ? (language === 'fr' ? 'Sécurité' : 'Security') : null) : null;
    return { id, label: institutionalLabel ?? (language === 'fr' ? labels[id] : id) };
  });
}
const fr = {
  'WORKSPACE':'ESPACE DE TRAVAIL','Workspace navigation':'Navigation de l’espace','Offline mode':'Mode hors ligne',
  'Close and prepare to eject':'Fermer et préparer l’éjection','Close application':'Fermer l’application','Version':'Version',
  'Setup':'Configuration','Workspace detected':'Espace détecté','Workspace problem':'Problème d’espace',
  'Closing application. Wait until all Pocket processes exit before using the OS eject control.':'Fermeture de l’application. Attendez la fin de tous les processus Pocket avant toute éjection.',
  'GET STARTED':'PREMIERS PAS','Welcome':'Bienvenue','Locate workspace':'Localiser l’espace','Validate storage':'Vérifier le stockage',
  'Privacy preferences':'Préférences de confidentialité','Initialise workspace':'Initialiser l’espace','Open dashboard':'Ouvrir le tableau de bord',
  'Your intelligence. Your workspace.':'Votre intelligence. Votre espace.',
  'Set up a portable, private desktop environment. This foundation runs locally and requires no account.':'Configurez un environnement portable et privé. Cette base fonctionne localement et ne nécessite aucun compte.',
  'Institutional configuration preview. Individual authentication and approved deployment are required before operational use.':'Aperçu de la configuration institutionnelle. L’authentification individuelle et la validation du déploiement sont requises avant toute utilisation opérationnelle.',
  'Workspace located':'Espace localisé','Manifest ID':'Identifiant du manifeste','Storage inspection':'Contrôle du stockage',
  'Available storage':'Stockage disponible','Workspace validation':'Validation de l’espace','Manifest and volume accessible':'Manifeste et volume accessibles',
  'Validation failed':'Échec de la validation','Initialisation repeats write and free-space checks.':'L’initialisation vérifie à nouveau l’écriture et l’espace disponible.',
  'Initialise your directories':'Initialiser vos dossiers','Create the remaining workspace folders and save your preferences.':'Créer les dossiers restants et enregistrer vos préférences.',
  'Your workspace is ready':'Votre espace est prêt','Directory integrity':'Intégrité des dossiers','Verified':'Vérifiée','Incomplete':'Incomplète',
  'AI engine integration is planned for a later phase.':'L’intégration des moteurs IA est prévue pour une phase ultérieure.',
  Back:'Retour',Continue:'Continuer','Initialising…':'Initialisation…','YOUR PRIVATE WORKSPACE':'VOTRE ESPACE PRIVÉ',
  'INSTITUTIONAL WORKSPACE':'ESPACE INSTITUTIONNEL','AI that travels with you.':'L’IA qui voyage avec vous.',
  'Controlled local workspace':'Espace local contrôlé','The portable foundation is ready for your next session.':'Votre base portable est prête pour la prochaine session.',
  'Foundation preview · authentication pending.':'Aperçu de la base · authentification à venir.',
  'AVAILABLE STORAGE':'STOCKAGE DISPONIBLE','Current workspace volume':'Volume de travail actuel','WORKSPACE INTEGRITY':'INTÉGRITÉ DE L’ESPACE',
  'Check required':'Vérification requise','Manifest and required directories':'Manifeste et dossiers requis','NETWORK MODE':'MODE RÉSEAU',
  Offline:'Hors ligne','Application external requests blocked':'Requêtes externes bloquées par l’application','Portable environment':'Environnement portable',
  'Application version':'Version de l’application','Operating system':'Système d’exploitation','CPU architecture':'Architecture du processeur',
  'Workspace location':'Emplacement de l’espace','Runtime availability':'Disponibilité des moteurs','Adapter planned · no inference runtime integrated':'Adaptateur prévu · aucun moteur d’inférence intégré',
  'Application processes':'Processus de l’application','observed':'observés','Save preferences':'Enregistrer les préférences',
  'Appearance':'Apparence','Choose the workspace theme.':'Choisissez le thème de l’espace.','Theme':'Thème',Midnight:'Nuit',Daylight:'Jour',
  'Local diagnostics':'Diagnostics locaux','Write structured application events to your workspace.':'Écrire les événements techniques dans votre espace.',
  'Enable local diagnostics':'Activer les diagnostics locaux','Network policy':'Politique réseau',
  'External requests are blocked by the application.':'Les requêtes externes sont bloquées par l’application.',
  Language:'Langue','Choose the interface language.':'Choisissez la langue de l’interface.','English':'Anglais','French':'Français',
  'Network':'Réseau','Cloud inference, analytics and background updates are unavailable.':'L’inférence distante, les statistiques et les mises à jour en arrière-plan sont désactivées.',
  'Profile location':'Emplacement du profil','Temporary files':'Fichiers temporaires','Renderer session':'Session de rendu','Diagnostics':'Diagnostics',
  'Enabled on workspace':'Activés dans l’espace','Disabled':'Désactivés','memory-only':'En mémoire uniquement',
  'Operating system paging, quarantine, security logs and native caches may leave host artefacts. Encrypted storage is scheduled for Phase 02. Native filesystem monitoring is still required.':'La pagination, la quarantaine, les journaux système et les caches natifs peuvent laisser des traces. Le chiffrement est prévu en phase 02. Les contrôles natifs restent nécessaires.',
  'PLANNED FEATURE':'FONCTION PRÉVUE','This section is reserved for a later development phase. No AI or document processing is active.':'Cette section est prévue pour une phase ultérieure. Aucun traitement IA ou documentaire n’est actif.',
  'Authentication, approved permissions and the protected journal are pending. Operational access is locked.':'L’authentification, les autorisations approuvées et le journal protégé sont à venir. L’accès opérationnel est verrouillé.',
  'Return home':'Retour à l’accueil','Local workspace':'Espace local',Connected:'Connecté',Unavailable:'Indisponible',
  'Checking portable workspace…':'Vérification de l’espace portable…','Unable to prepare workspace':'Impossible de préparer l’espace',
  'Personal Edition':'Édition personnelle','Institutional Edition':'Édition institutionnelle','Operational access locked':'Accès opérationnel verrouillé',
  'Recovered preferences from backup':'Préférences récupérées depuis la sauvegarde','Invalid configuration; safe defaults restored':'Configuration invalide ; valeurs par défaut restaurées'
} as const;
export function translate(language: Language, text: string): string {
  return language === 'fr' ? (fr as Record<string,string>)[text] ?? text : text;
}

