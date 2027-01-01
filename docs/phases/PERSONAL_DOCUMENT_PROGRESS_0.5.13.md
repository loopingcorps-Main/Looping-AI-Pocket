# Personal 0.5.13 development — document reading progress

Date: 2027-01-01. Owner request: show progress in chat during document analysis, indicate whether the embedding model is working, and improve summaries. The supplied 0.5.12 screenshot showed six Markdown attachments, three excerpts from AGENTS.md, and an explicit keyword fallback warning despite the sidebar indicating an installed embedding model.

## Changes

- Conversation-scoped transient progress through the existing inference status IPC/local browser bridge. File checks, extracted passages, current filename, query vector validation, completed new vectors, cached vectors, ranking and chat generation. Determinate progress uses measured file or vector counts; unknown-duration stages are indeterminate. Protected storage must be unlocked for the progress snapshot to be exposed.
- Encrypted response metadata records how many files were checked, yielded extracted text and contributed excerpts, and how many excerpts reached the chat model. Semantic success requires the existing verified embedding session to finish; keyword fallback reports bounded failure categories (adapter, RAM, timeout, runtime unavailable, invalid vectors, model verification/registration, portable space, HTTP status or generic failure). Model installation alone is not proof of execution.
- Broad summary queries (including the reported spelling "summerise") prioritise first excerpts across files, shorten those excerpts when necessary to share the budget, and request synthesis rather than copying commands. Missing files and truncated evidence remain visible. Ordinary exact spreadsheet queries, form workflows and direct lookups retain existing behaviour.
- Document answers can request up to 512 output tokens at context >=2048. Existing lower context/output bounds remain. No new downloads, connections, runtime installs or host security changes. No change to the physical USB or GitHub release.

## Validation ledger

Platform: Windows development workspace, fictional protected local fixtures. Device: execution-host filesystem. Build version: 0.5.13 development override.

| Command or check | Expected / actual | Result |
|---|---|---|
| node node_modules/typescript/bin/tsc --noEmit | No diagnostics, exit 0 | PASS |
| node --experimental-strip-types --test tests/project-markdown.test.mjs tests/semantic-retrieval.test.mjs tests/document-progress-render.test.mjs | Six fictional Markdown files represented at 2048 tokens; actual measured fixture query and batch counts; cache reuse; RAM fallback; static English/French React progress rendering; 12/12 pass | PASS |
| POCKET_BUILD_VERSION=0.5.13; node scripts/build.mjs; node scripts/build-browser.mjs | Both builds exit 0 | PASS |
| node --experimental-strip-types --test tests/*.test.mjs | 233 total; 226 passed, 4 failed at existing hard-link/symlink fixture creation (Windows EPERM), 3 skipped. Evidence: test-output/personal-document-progress-0.5.13-regression.log | PARTIAL |
| Actual dedicated embedding GGUF / genuine local runtime with owner documents | Not executed; deterministic controlled vectors are not real inference | NOT RUN |
| Live USB chat interaction / native macOS runtime | Not executed | NOT RUN |

The progress card describes extraction and excerpt selection, not exhaustive model comprehension. Existing bounds remain: up to 16 supported attachments processed, Markdown extraction size and line limits, at most 64 new document vectors per retrieval, 24 selected passages, and further reductions imposed by the chat context. TXT/CSV structured context may be supplied separately from cited excerpt counts. A multi-pass full-document synthesis pipeline is not implemented. A successful semantic retrieval result may still be partial, and the actual chat model can misinterpret evidence. Test on the physical USB before operational acceptance. Publication and installation require explicit owner approval.
