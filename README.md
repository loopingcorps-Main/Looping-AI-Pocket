# Pocket NEURO — Personal Edition 0.5.18 development source

A portable, privacy-focused local AI workspace for personal use. The Windows Personal browser runtime is the validated development baseline. This repository contains Apache-2.0 source code; portable runtimes, model weights and private workspaces are obtained or provisioned separately.

## English

**0.5.18 — NEURO Alive:** Local companion gestures, Quiet/Friendly/Playful personalities, opt-in robotic sound cues, volume and processing mute. Offline by default. The 0.5.17 rebrand and red refusal animation are included. Use the three signed application-only browser update packages with existing compatible Personal USB workspaces (Windows x64, macOS Intel and Apple Silicon). Native macOS, real speaker output and physical USB activation have not been verified. The rendered NEURO artwork is included under the owner's scoped authorisation; editable 3D source and raw provider assets remain private.

**0.5.16 development source update:** Settings > Storage can reset the authenticated active profile while retaining installed chat and embedding models, password, preferences and other profiles. Choose an encrypted recovery archive or permanent deletion of current managed data; type RESET to confirm. Shared exports and prior archives are untouched. Physical USB reset and native macOS validation remain pending.

**0.5.15 development source update:** Compact project chat with file scope selection, /filename autocomplete, per-request project file targeting, collapsed sources and analysis notes, plus a bilingual offline Feature Updates roadmap in Settings. The seven future capabilities remain partial or planned. Genuine USB embedding and native macOS acceptance are pending.

**0.5.14 development source update:** Adaptive HTTP 413 recovery, encrypted partial-vector cache preservation, bounded multi-pass document summaries and measured pass/excerpt coverage. The summary remains subject to extraction and local context limits.

**0.5.13 development source update:** In-chat document reading and embedding progress, saved per-response coverage, actual semantic ranking versus keyword fallback with diagnostic reasons, and improved multi-document summary selection. Full document synthesis remains bounded by extraction and context limits.

**0.5.12 development source update:** Settings > Storage adds project-file browsing, local image and document previews, encrypted text version editing, imports, recoverable Trash and explicitly confirmed permanent deletion. Previous 0.5.11 features include UTF-8 Markdown reading in project chat, optional local embedding retrieval, a consent-gated embedding model setup, and a graphical file network inside project folders. The normal chat window, encrypted project memory and deterministic version comparison remain. Offline dictation was cancelled and is not included.

- Single local assistant using compatible GGUF models and a portable Ollama engine, with llama.cpp integration retained.
- Password-protected, encrypted conversations, projects, documents and reports. Named profiles retain separate libraries; the last profile opens after password verification.
- PDF, Word, Excel and Markdown text analysis, source citations, form review and report generation.
- Two-column document-icon view and full document map, with connections based on explicit filename mentions or shared structured reference codes. Review excerpts and source locations; connections are not verified business facts.
- Optional dedicated embedding model setup (Nomic Embed Text v1.5 Q4_K_M, approximately 81 MiB) using approved public Hugging Face transfers. Genuine dedicated-model inference is not yet validated.
- Hardware-aware settings, local model management, controlled Hugging Face downloads, authenticated local update packages and rollback.
- Offline chat and document processing. Internet access through Pocket is explicitly authorised for model and software update operations.

**Validated Windows personal-use scope:** the physical USB browser mode has demonstrated genuine English and French inference, restored encrypted conversations, automatic profile selection and safe shutdown. The separately published signed Personal application-only updates are development packages, not production installers. The installed Edge browser may make its own background connections on a connected host. Use the offline launcher with networking disconnected for strict network isolation. Complete host tracing, physical disconnected-network inference and native macOS execution remain pending.

Read the [bilingual quick start](docs/user/QUICK_START_EN_FR.md), [full English/French guide](docs/user/USER_GUIDE_EN_FR.md) and [Mac testing instructions](docs/START_HERE_MAC.md). The guide describes a prepared Personal USB workspace; cloning the source alone does not create that workspace.

## Français

**0.5.18 — NEURO Alive :** gestes interactifs, personnalité, sons locaux facultatifs et volume. Mise à jour de développement pour les clés USB Personal compatibles. La validation macOS native, audio réel et activation USB physique reste à effectuer.

**Mise à jour 0.5.16 :** Paramètres > Stockage permet de réinitialiser le profil actif sans supprimer les modèles IA et d'embeddings, le mot de passe, les préférences ni les autres profils. Choisir une archive chiffrée ou une suppression définitive des données gérées du profil, puis saisir RESET. Les exports et anciennes archives restent inchangés.

**Mise à jour source de développement 0.5.12 :** Paramètres > Stockage permet de gérer les fichiers des projets, de visualiser les images et les documents, d'importer, de modifier le texte par nouvelle version et de supprimer/restaurer dans une corbeille chiffrée. Fonctions précédentes : lecture des documents Markdown UTF-8, recherche locale par embeddings facultative, configuration du modèle avec consentement et carte graphique des fichiers du projet. La conversation classique, la mémoire chiffrée et la comparaison déterministe des versions sont conservées. La dictée hors ligne a été annulée.

Looping AI Pocket est un espace de travail IA local et portable destiné à un usage personnel.

- Assistant unique et modèles GGUF compatibles, avec Ollama portable et intégration llama.cpp.
- Conversations, projets, documents et rapports chiffrés et protégés par mot de passe. Chaque profil possède sa propre bibliothèque ; le dernier profil s'ouvre après authentification.
- Analyse textuelle PDF, Word, Excel et Markdown, citations, vérification de formulaires et génération de rapports.
- Vue graphique des documents et carte des connexions fondées sur les mentions explicites de noms de fichiers et les codes de référence communs. Les extraits et emplacements restent vérifiables.
- Configuration facultative du modèle d'embeddings Nomic Embed Text v1.5 Q4_K_M (environ 81 Mio), avec consentement explicite. L'inférence réelle du modèle dédié reste à valider.
- Réglages adaptés au matériel, gestion locale des modèles, téléchargements Hugging Face autorisés et mises à jour authentifiées avec restauration.
- Conversations et analyse hors ligne. Les connexions de Pocket sont réservées aux opérations de modèles et mises à jour explicitement autorisées.

**Périmètre personnel Windows validé :** le mode navigateur sur clé USB physique a démontré l'inférence réelle en français et en anglais, la restauration des conversations chiffrées, l'ouverture automatique du profil et la fermeture sécurisée. Les mises à jour personnelles signées, publiées séparément, sont des paquets de développement et non des installateurs de production. Edge peut établir ses propres connexions en arrière-plan lorsque le PC est connecté. Pour une isolation réseau stricte, déconnectez le réseau et utilisez le lanceur hors ligne. Le traçage intégral du PC, l'inférence réseau physiquement déconnecté et l'exécution native macOS restent à valider.

Consultez le [démarrage rapide bilingue](docs/user/QUICK_START_EN_FR.md), le [guide utilisateur complet](docs/user/USER_GUIDE_EN_FR.md) et les [instructions de test Mac](docs/START_HERE_MAC.md).

Read the [document map and embedding setup guide / guide de la carte documentaire et des embeddings](docs/user/DOCUMENT_MAP_EN_FR.md).

## 0.5.14 development validation

16 focused tests, TypeScript and both builds passed. Full regression: 230 passed, four known Windows link-creation permission failures and three skips. Actual 0.5.14 embedding/chat inference on the physical USB and native macOS acceptance remain pending.

## 0.5.13 development validation

The controlled document coverage, progress and embedding fixtures (12 tests), TypeScript and both builds passed. Full regression: 226 passed, four existing Windows link-creation permission failures and three skips. Dedicated embedding GGUF inference on the owner device, live USB activation and native Mac acceptance are unverified.

## 0.5.12 development validation

TypeScript, desktop and browser builds passed. Nine focused tests passed. The full controlled regression run reported 219 passed, four pre-existing Windows permission-related hard-link/symlink fixture failures and three skips (226 tests total). Live browser interactions were checked with fictional documents and a mocked model hub; screenshot-level layout validation, genuine dedicated embedding inference, physical 0.5.12 USB activation and native macOS acceptance remain pending. No authenticated release package or model weights are included.

## Historical 0.5.5 validation

The application-only Personal packages for Windows x64, macOS Apple Silicon and macOS Intel were authenticated locally. TypeScript and builds passed; 194 automated tests passed, four pre-existing hard-link/symlink fixture failures were blocked by the test environment and three tests were skipped. Physical 0.5.5 USB launch, actual inference with project memory, macOS execution and full host-write isolation remain unverified. This is a source publication, not a binary release.

## Development / Développement

With Node 24.24.0 and pnpm installed on the developer's computer, restore the pinned dependencies with `pnpm install --frozen-lockfile`. Build and run the checks:

```sh
pnpm build
node scripts/build-browser.mjs
pnpm test
node scripts/build-user-guide.mjs
```

The last command generates the bilingual PDF and interactive tutorial under output/pdf. Normal use of a prepared portable workspace uses its bundled verified runtime and an existing compatible browser. Native desktop packaging and institutional operation remain gated. Keep operating-system security controls enabled.

## Licence

Apache-2.0. See [LICENSE](LICENSE), [NOTICE](NOTICE) and [third-party notices](THIRD_PARTY_NOTICES.md).


