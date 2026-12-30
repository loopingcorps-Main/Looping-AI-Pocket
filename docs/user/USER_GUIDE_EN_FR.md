# Looping AI Pocket Personal — User Guide / Guide utilisateur (0.5.5 source)

## EN | 1. Start and unlock
- Connect the USB drive. Open Looping AI Pocket Personal and double-click the Looping AI Pocket icon. Keep the launcher window open. Microsoft Edge must be installed on Windows.
- At first launch, choose a password of at least 12 characters and confirm it. Later, enter the same password. Pocket automatically opens the last used profile. Check Choose or manage profiles to switch profiles.
- The password unlocks encrypted managed conversations, documents and reports. Keep it safe: there is no password reset.
- Wait for Assistant ready. If necessary choose Load selected model. The Qwen model and Ollama runtime are already on the USB.
- Practice: ask "What is 2 + 2? Answer concisely." A working model should respond with 4; a loading or memory error means inference is unavailable.

## EN | 2. Chats and profiles
- Select New conversation. Enter a question in English or French; send it using the arrow. Use Stop to interrupt generation, and retry or regenerate when appropriate.
- Copy useful responses. Review facts and calculations yourself. Delete unwanted conversations using the conversation controls.
- Check Choose or manage profiles before unlocking to add, rename, open or delete a named profile. All profiles use the same USB password and share installed models. Chats and projects are separated.
- Keep at least one profile. Deleted profiles are moved to encrypted recovery folders. Close Pocket normally and restart to switch profiles.
- Practice: ask "Réponds en français : combien font 7 + 5 ?" Verify 12. Do not enter sensitive data in the tutorial itself.

## EN | 3. Projects and documents
- Project memory: in Project settings, explicitly save facts or notes for ordinary chats in the same project. Remember in project opens an editable note for review before saving. Document evidence remains separate.
- Compare versions: in Project files > Documents select Compare document versions, choose two readable files of the same format family, and compare. Originals are preserved. This compares extracted text or cell values, not layout or unreadable areas.
- Select New project folder, name it and open its Project files. Import a PDF, DOCX, XLSX or supported text file. Open a project conversation and attach the required files.
- In Project settings, personalize the local assistant's language, style and instructions, or choose an installed model. Project chats are shown within that project.
- Ask a precise question naming the file, page, sheet or cell. Example: "In Budget.xlsx, what is the value in sheet Budget, cell B2? Cite the source."
- Review the source cards and quoted excerpts. A source label is a reference to evidence, and the AI can misinterpret it. Scanned/image-only PDFs may need OCR elsewhere; unsupported or omitted content cannot be verified.
- Delete project moves the project to the encrypted recovery area after confirmation. Preserve important originals separately.

## EN | 4. Form Checker and reports
- Open AI Form Checker and select the completed form, reference form, checklist and relevant supporting documents as applicable. Use a fictional practice form first.
- Review missing fields and evidence against the actual form. A report is decision support; verify each item manually.
- In a project, use PDF / Excel report on an AI answer or Create project report in Project files. Ask for a year-specific investment table, source amounts, totals and assumptions.
- Use the spreadsheet's actual headers and year column when selecting data. Verify line items, formulas and totals against the original before using the output. Do not assume a calculation is correct just because it looks polished.
- Generated reports are encrypted in the project's Generated folder. Export copy creates an approved plaintext file under the USB exports folder. Delete or protect these copies when finished.

## EN | 5. Models, offline and updates
- Settings > AI Models shows installed models, available storage, recommendations and advanced settings. The bundled lightweight Qwen model is suitable for limited memory.
- A model must pass integrity and compatibility checks before loading. Verified file integrity cannot guarantee a successful inference on every computer.
- Close unnecessary programs if RAM is low. Select the lightweight model and let Pocket choose conservative settings. Wait for verified readiness before chatting.
- Chat, document analysis and report generation use local inference. Only model downloads and software update checks require explicit online approval. A downloaded model can be imported from a local GGUF.
- In Settings > Software Updates, check compatible versions, inspect release notes and approve a verified package. Use the restore option if an approved update fails. Keep a separate backup before major changes.

## EN | 6. Privacy and safe removal
- Managed content is encrypted after password enrollment. Folder names, intentional plaintext exports, external backups and OS-generated artifacts can remain visible.
- Keep the entire workspace on the USB. Use the launcher supplied with Pocket and the separate portable browser profile. Never enter the password in the tutorial.
- To close, select Close and prepare to eject. Wait for Pocket is closed, close its browser window, wait for the console to finish, then use Windows Safely Remove Hardware.
- If a session lock is reported, return to the existing Pocket window. A dead session can be recovered at next launch. Never unplug while the app is writing.
- With Pocket closed, copy the entire encrypted workspace to a secure backup drive. Preserve both credential records and profile records. Windows can generate launch, device, paging or security traces. Edge may open background connections. Disconnect Wi-Fi/Ethernet and open Start Pocket Offline.cmd. It checks for non-loopback interfaces at launch. Stay disconnected until the browser closes.

## EN | 7. Troubleshooting and Mac
- If the assistant is unavailable, inspect Settings > AI Models and available RAM; close unrelated heavy programs if you choose. Use a small model. If loading remains blocked, record the error.
- If closing reports a connection error, wait for the shutdown message or check the launcher. If the USB remains busy, keep it connected and close Pocket normally.
- On a Mac with Edge or Chrome installed, open Start Pocket Personal Mac.command. If Finder cannot execute it on exFAT, open Terminal, type /bin/bash followed by a space, drag in the launcher and press Return.
- The Mac launcher selects Intel or Apple Silicon, verifies pinned archives, and prepares a runtime image on USB. Actual native Mac execution, performance and isolation require testing on a real Mac. Stop if macOS security blocks execution.
- For personal Windows use, validate your own documents and outputs. Public distribution and institutional security acceptance remain separate.

## FR | 1. Démarrer et déverrouiller
- Branchez la clé USB. Ouvrez Looping AI Pocket Personal puis double-cliquez sur l'icône Looping AI Pocket. Laissez la fenêtre du lanceur ouverte. Microsoft Edge doit être installé sur Windows.
- Au premier démarrage, choisissez et confirmez un mot de passe d'au moins 12 caractères. Ensuite, saisissez le même mot de passe. Pocket ouvre le dernier profil utilisé. Cochez Choisir ou gérer les profils pour changer de profil.
- Le mot de passe déverrouille les conversations, documents et rapports gérés et chiffrés. Conservez-le en lieu sûr : aucune réinitialisation n'est prévue.
- Attendez que l'assistant soit prêt (Assistant ready). Si nécessaire, choisissez Load selected model. Le modèle Qwen et le moteur Ollama sont déjà sur la clé.
- Exercice : demandez « Combien font 2 + 2 ? Réponds brièvement. » Un modèle opérationnel doit répondre 4 ; une erreur de chargement ou de mémoire indique que l'inférence est indisponible.

## FR | 2. Conversations et profils
- Choisissez Nouvelle conversation (New conversation). Posez une question en français ou en anglais et envoyez-la avec la flèche. Interrompez, réessayez ou régénérez si nécessaire.
- Copiez les réponses utiles. Vérifiez les faits et calculs. Supprimez les conversations inutiles avec leurs commandes.
- Cochez Choisir ou gérer les profils avant le déverrouillage pour ajouter, renommer, ouvrir ou supprimer un profil. Tous partagent le même mot de passe et les modèles installés. Les projets et discussions sont séparés.
- Conservez au moins un profil. Les profils supprimés sont déplacés dans des dossiers de récupération chiffrés. Fermez et relancez Pocket pour changer de profil, puis cochez Choisir ou gérer les profils avant le déverrouillage.
- Exercice : demandez « Answer in English: what is seven plus five? » Vérifiez 12. Ne saisissez aucune donnée sensible dans le tutoriel.

## FR | 3. Projets et documents
- Mémoire du projet : enregistrez explicitement des notes dans Project settings > Project memory. Elles restent chiffrées et limitées au projet.
- Comparez deux fichiers de même famille avec Compare document versions dans Project files ; les originaux sont préservés. Les limites d’extraction sont signalées.
- Choisissez Nouveau dossier de projet (New project folder), nommez-le puis ouvrez ses fichiers. Importez un PDF, DOCX, XLSX ou texte compatible. Dans une discussion de projet, joignez les fichiers nécessaires.
- Dans les paramètres du projet (Project settings), personnalisez la langue, le style et les instructions de l'assistant local, ou choisissez un modèle installé.
- Posez une question précise en indiquant le fichier, la page, la feuille ou la cellule. Exemple : « Dans Budget.xlsx, quelle est la valeur de la cellule B2 de la feuille Budget ? Cite la source. »
- Consultez les cartes et extraits des sources. Une référence renvoie à un élément de preuve que l'IA peut mal interpréter. Un PDF numérisé sans texte peut nécessiter une OCR externe ; le contenu omis ou incompatible reste non vérifié.
- Supprimer le projet le déplace, après confirmation, dans la zone de récupération chiffrée. Conservez séparément les originaux importants.

## FR | 4. Vérification de formulaire et rapports
- Ouvrez AI Form Checker et sélectionnez le formulaire rempli, le formulaire de référence, la liste de contrôle et les justificatifs pertinents. Commencez par un formulaire fictif.
- Comparez les champs manquants et justificatifs au formulaire réel. Le résultat aide à la décision ; vérifiez chaque élément manuellement.
- Dans un projet, utilisez PDF / Excel report sur une réponse ou Create project report dans les fichiers du projet. Demandez un tableau d'investissement pour l'année voulue, les montants, les totaux et les hypothèses.
- Sélectionnez les en-têtes et la colonne d'année réels du classeur. Vérifiez les lignes, formules et totaux avec l'original avant d'utiliser le rapport.
- Les rapports générés sont chiffrés dans le dossier Generated du projet. Export copy produit, après accord, une copie en clair dans exports sur la clé. Supprimez ou protégez ces copies après utilisation.

## FR | 5. Modèles, hors ligne et mises à jour
- Paramètres > Modèles IA (AI Models) affiche les modèles installés, l'espace libre, les recommandations et les paramètres avancés. Le modèle Qwen léger fourni convient aux mémoires limitées.
- Le modèle doit passer les contrôles d'intégrité et de compatibilité avant chargement. L'intégrité d'un fichier ne garantit pas son exécution sur chaque ordinateur.
- Si la RAM est insuffisante, fermez les programmes inutiles. Sélectionnez le modèle léger et laissez Pocket choisir des réglages prudents. Attendez la disponibilité réelle avant de discuter.
- Les conversations, l'analyse et les rapports utilisent l'inférence locale. Seuls les téléchargements de modèles et les mises à jour nécessitent votre autorisation explicite de connexion. Un GGUF local peut être importé.
- Dans Paramètres > Mises à jour (Software Updates), vérifiez les versions compatibles, lisez les notes et autorisez un paquet vérifié. Utilisez la restauration si une mise à jour approuvée échoue. Sauvegardez avant un changement majeur.

## FR | 6. Confidentialité et retrait sécurisé
- Les contenus gérés sont chiffrés après création du mot de passe. Les noms de dossiers, exports en clair, sauvegardes externes et traces du système peuvent rester visibles.
- Gardez l'espace de travail entier sur la clé. Utilisez le lanceur Pocket et le profil de navigateur portable séparé. Ne saisissez jamais votre mot de passe dans le tutoriel.
- Pour fermer, choisissez Fermer et préparer l'éjection (Close and prepare to eject). Attendez Pocket is closed, fermez la fenêtre du navigateur, attendez la fin du lanceur puis retirez la clé en toute sécurité via Windows.
- Si un verrou de session est signalé, revenez à la fenêtre Pocket existante. Une session abandonnée peut être récupérée au démarrage suivant. Ne débranchez jamais pendant une écriture.
- Pocket fermé, copiez tout l'espace de travail chiffré sur un support de sauvegarde sécurisé. Conservez les deux enregistrements d'accès et ceux des profils. Windows peut créer des traces de lancement, de périphérique ou de sécurité. Edge peut ouvrir des connexions en arrière-plan. Déconnectez Wi-Fi/Ethernet puis ouvrez Start Pocket Offline.cmd. Il vérifie les interfaces réseau externes au démarrage. Restez déconnecté jusqu'à la fermeture du navigateur.

## FR | 7. Dépannage et Mac
- Si l'assistant est indisponible, consultez Paramètres > Modèles IA et la RAM libre ; fermez les programmes gourmands si vous le souhaitez. Utilisez un modèle léger. Si le chargement reste bloqué, notez l'erreur.
- Si une erreur de connexion survient à la fermeture, attendez le message de fermeture ou consultez le lanceur. Si la clé est occupée, laissez-la branchée et fermez Pocket normalement.
- Sur un Mac doté d'Edge ou Chrome, ouvrez Start Pocket Personal Mac.command. Si Finder ne peut pas l'exécuter sur exFAT, ouvrez Terminal, tapez /bin/bash suivi d'un espace, glissez le lanceur dans Terminal puis validez.
- Le lanceur Mac sélectionne Intel ou Apple Silicon, contrôle les archives épinglées et prépare une image d'exécution sur la clé. L'exécution native, les performances et l'isolation nécessitent un essai réel sur Mac. Arrêtez si la sécurité macOS bloque l'exécution.
- Pour l'usage Windows personnel, vérifiez vos propres documents et résultats. La distribution publique et l'acceptation de sécurité institutionnelle relèvent de validations distinctes.

