# Project document map and embedding setup / Carte documentaire et configuration des embeddings

## English — 0.5.11 development preview

1. Open or create a project. Add supported files. The project panel shows an icon network by default; choose **List view** for file metadata and direct attach/export controls.
2. Select **Find document connections** to perform a local bounded scan. Cyan connections indicate a literal filename mention; dashed violet connections indicate a shared structured reference code. Select a file for exact excerpts and page, line, paragraph or cell locations and SHA-256 evidence. These are possible connections, not verified semantic or business relationships. Unsupported files remain visible; scan limits and unreadable excerpts are reported. No scan data is sent online.
3. In **Settings > AI Models**, select **Download and set up embedding model**. This selects the official Nomic Embed Text v1.5 Q4_K_M GGUF (approximately 81 MiB, Apache-2.0), subject to compatible metadata and published SHA-256 verification. Confirm online access and each operation independently. Your documents are not transferred. The model is not a chat model.
4. Local keyword retrieval remains available when no compatible embedding model is installed or the runtime cannot generate vectors. Dedicated-model inference and semantic quality have not yet been validated in a real deployment.

The graphical map is a bounded, local, session-only result and does not change conversation attachments. Install no host software and do not weaken OS security. This source candidate is not a signed USB update or a production release.

## Français — aperçu de développement 0.5.11

1. Ouvrez ou créez un projet et ajoutez des fichiers. La vue graphique affiche les icônes par défaut. La **Liste** conserve les détails et les actions de pièce jointe/exportation.
2. Sélectionnez **Rechercher les liens documentaires** pour une analyse locale limitée. Les lignes cyan indiquent une mention littérale d'un nom de fichier ; les pointillés violets indiquent un code de référence commun. Sélectionnez un document pour consulter les extraits, emplacements et empreintes SHA-256. Il s'agit de liens possibles et non de relations vérifiées. Les formats non pris en charge et les limites sont signalés.
3. Dans **Paramètres > Modèles IA**, sélectionnez **Télécharger et configurer le modèle**. Le fichier GGUF officiel Nomic Embed Text v1.5 Q4_K_M (environ 81 Mio, Apache-2.0) est sélectionné sous réserve de vérification des métadonnées et de l’empreinte publiée. Autorisez séparément l’accès et chaque opération. Aucun document ne sera envoyé. Ce modèle n'est pas un modèle de conversation.
4. La recherche par mots-clés reste disponible en l’absence de modèle compatible ou de moteur d'embeddings opérationnel. L'inférence réelle et la qualité sémantique du modèle dédié restent à valider.

La carte est calculée localement pour la session, sans modifier les pièces jointes de conversation. Ne modifiez pas la sécurité du système. Cette publication de code source n'est ni une mise à jour USB signée ni une version de production.
