# Personal 0.5.12 project storage manager

Personal application-only development update. Settings > Storage offers project-level file inventory, search, an icon view, local previews, direct imports, versioned text editing and recoverable Trash. Permanent deletion is a separate confirmed action and is not secure physical-media erasure. Historical messages and explicitly exported copies remain. Approved template and form-check inputs are protected. The source file remains encrypted; a text edit saves a new version instead of overwriting it. Binary content editing requires explicit USB export and reimport.

Preview limits: UTF-8 Markdown, TXT and CSV up to 128 KiB; raster PNG, JPEG, BMP, GIF and WebP up to 4 MiB / 20 megapixels / 8192 pixels per axis, with signature and canvas checks. PDF, DOCX and XLSX text previews use the isolated parser. Unsupported previews are labelled. Files are imported only through explicit selection and do not automatically attach to a chat. Files in Trash do not count as active files; they stay encrypted and use storage until permanently deleted.

Development validation: 12 focused tests passed; TypeScript and the desktop/browser builds passed. The wider regression had 223 passes, four established Windows link/symlink fixture permission failures, three skips (230 tests). No production or institutional acceptance. The latest candidate still requires live USB and native Mac acceptance; dedicated embedding inference remains pending.

The update remains offline by default, with separate session and action-specific consent for the approved software-update and public model operations. No model weights, private workspace content, keys, host installers, dictation or microphone access included.

