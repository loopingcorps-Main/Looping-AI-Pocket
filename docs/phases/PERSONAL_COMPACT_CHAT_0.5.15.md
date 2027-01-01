# Personal 0.5.15 — compact project chat (development candidate)

Date: 2027-01-01. Owner requested removal of the long source excerpt section and repeated project-file attachment chips, with a filename selector and slash completion.

## Implementation and decisions

- Single compact file-context selector in ordinary project chats. By default, the current project's managed supported text files are eligible. Chat only explicitly disables new file reading so the existing project-memory and ordinary conversation paths remain available.
- `/` opens a bounded, keyboard-accessible filename picker, and selection inserts `/"filename.ext"` into the message. The file list and map inspector offer Use in message. Quoted references can contain spaces; multiple exact names are allowed. Resolved IDs are saved per message; retries/regeneration use that same project-local ID scope. Unknown/ambiguous references fail before a user message is written. Existing attachment operations are retained for workflows, form checks, inspection and reports. No arbitrary path resolution or cross-project scope.
- Source excerpts and analysis notes are closed by default; evidence, citations, hashes and exported reports are unchanged. Compact citation warning and actual document-read/embedding metrics remain visible. Text-only extraction and contextual budgets still apply: at most 16 files per ordinary extraction operation, and only selected passages reach the chat model. TXT and CSV use bounded plain-text extraction in project-scoped chats.

## Windows development evidence

| Check | Result |
|---|---|
| `node node_modules/typescript/bin/tsc --noEmit` | PASS |
| `POCKET_BUILD_VERSION=0.5.15; node scripts/build.mjs; node scripts/build-browser.mjs` | PASS — both local development builds |
| `node --experimental-strip-types --test tests/*.test.mjs` | PARTIAL — 241 total, 234 passed, four pre-existing Windows EPERM fixture hard-link/symlink creation failures, three skipped |
| New controlled state, exact reference and SSR tests | PASS — existing files in a new chat, project isolation, per-message targeting and regeneration, opt-out, picker completion logic, compact rendered source control and preserved evidence |
| Physical USB 0.5.15, genuine embedding/inference, live interactive keyboard/pointer UI and native Mac | NOT RUN |

Regression log: `test-output/personal-chat-file-scope-0.5.15-regression.log`. No release publication, signing, physical USB modification or production approval for 0.5.15. The previously published 0.5.14 remains unchanged.

## Feature Updates tab (owner request, 2027-01-01)

Settings > Feature Updates is a read-only bilingual catalogue of the seven owner-selected future capabilities. The reviewed source of truth is `packages/contracts/feature-roadmap.ts`: persistent project knowledge index, document intelligence modes and project dashboard are partial; offline OCR, AI model benchmark, conversation search and encrypted project backup are planned. The goal counter is 0/7 complete (3 partial, 4 planned). Recently implemented 0.5.15 chat improvements and the previous document-progress diagnostics appear separately; development completion is not genuine USB or native macOS acceptance.

For subsequent releases, update each status and its exact limitation only once implementation evidence supports it, and revise `tests/feature-updates.test.mjs` and the changelog with the same review. A partial implementation must never increment the completed count. The catalogue is bundled offline and cannot change itself or download features. The Open Software Updates button only navigates to the existing Settings tab; its explicit consent and signed update controls remain unchanged. Institutional operational access remains gated.

Validation: TypeScript and both 0.5.15 local builds passed. Both new roadmap/count and English/French React-render tests passed, including the institutional limitation and Settings integration. Full regression: 243 total, 236 passed, the same four existing Windows link-creation permission failures and three skipped. Evidence: `test-output/personal-feature-updates-0.5.15-regression.log`. Live UI, physical USB and native Mac validation were not run. No push, signing or new release performed.

Owner authorised publication of the 0.5.15 Personal application-only development update. The clean reviewed public-source snapshot passed TypeScript, both builds and 25 focused tests. All three platform packages were signed using the existing owner-approved Personal key and staged from verified 0.5.14 baselines. No private keys, project content, model weights or runtime installers are included. Physical USB and native macOS acceptance remain pending.

