# Looping AI Pocket — Personal Edition 0.5.5

A portable, privacy-focused local AI workspace for personal use. The Windows Personal browser runtime is the validated development baseline. This repository contains Apache-2.0 source code; portable runtimes, model weights and private workspaces are obtained or provisioned separately.

## English

**0.5.5 source update:** normal chat window only, encrypted owner-approved project memory, and deterministic version comparison of extracted text and spreadsheet values. Offline dictation is pending a verified portable speech engine and is not included.

- Single local assistant using compatible GGUF models and a portable Ollama engine, with llama.cpp integration retained.
- Password-protected, encrypted conversations, projects, documents and reports. Named profiles retain separate libraries; the last profile opens after password verification.
- PDF, Word and Excel analysis, source citations, form review and report generation.
- Hardware-aware settings, local model management, controlled Hugging Face downloads, authenticated local update packages and rollback.
- Offline chat and document processing. Internet access through Pocket is explicitly authorised for model and software update operations.

**Validated Windows personal-use scope:** the physical USB browser mode has demonstrated genuine English and French inference, restored encrypted conversations, automatic profile selection and safe shutdown. This source-only update is not a public binary release. The installed Edge browser may make its own background connections on a connected host. Use the offline launcher with networking disconnected for strict network isolation. Complete host tracing, physical disconnected-network inference and native macOS execution remain pending.

Read the [bilingual quick start](docs/user/QUICK_START_EN_FR.md), [full English/French guide](docs/user/USER_GUIDE_EN_FR.md) and [Mac testing instructions](docs/START_HERE_MAC.md). The guide describes a prepared Personal USB workspace; cloning the source alone does not create that workspace.

## Français

**Mise à jour source 0.5.5 :** fenêtre de conversation classique, mémoire de projet chiffrée et approuvée par l’utilisateur, et comparaison déterministe des versions du texte extrait et des valeurs de tableurs. La dictée hors ligne reste à valider et n’est pas incluse.

Looping AI Pocket est un espace de travail IA local et portable destiné à un usage personnel.

- Assistant unique et modèles GGUF compatibles, avec Ollama portable et intégration llama.cpp.
- Conversations, projets, documents et rapports chiffrés et protégés par mot de passe. Chaque profil possède sa propre bibliothèque ; le dernier profil s'ouvre après authentification.
- Analyse PDF, Word et Excel, citations, vérification de formulaires et génération de rapports.
- Réglages adaptés au matériel, gestion locale des modèles, téléchargements Hugging Face autorisés et mises à jour authentifiées avec restauration.
- Conversations et analyse hors ligne. Les connexions de Pocket sont réservées aux opérations de modèles et mises à jour explicitement autorisées.

**Périmètre personnel Windows validé :** le mode navigateur sur clé USB physique a démontré l'inférence réelle en français et en anglais, la restauration des conversations chiffrées, l'ouverture automatique du profil et la fermeture sécurisée. Cette mise à jour publie uniquement le code source. Edge peut établir ses propres connexions en arrière-plan lorsque le PC est connecté. Pour une isolation réseau stricte, déconnectez le réseau et utilisez le lanceur hors ligne. Le traçage intégral du PC, l'inférence réseau physiquement déconnecté et l'exécution native macOS restent à valider.

Consultez le [démarrage rapide bilingue](docs/user/QUICK_START_EN_FR.md), le [guide utilisateur complet](docs/user/USER_GUIDE_EN_FR.md) et les [instructions de test Mac](docs/START_HERE_MAC.md).

## 0.5.5 validation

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
