# Personal 0.5.14 development — adaptive embedding and document overview

Date: 2027-01-01. Owner 0.5.13 screenshot confirms the physical Personal browser application displays 0.5.13 and checks six Markdown files, extracts 1,423 passages, validates the query embedding and 16 of 60 planned document vectors, then receives HTTP 413 from the local runtime. Keyword fallback supplied six excerpts. This is genuine owner-observed execution evidence of a partial local embedding operation, not successful semantic retrieval or a comprehensive summary. The regular 0.5.13 GitHub release was independently confirmed with three matching verified package digests after owner publication.

## Corrective implementation

- Detect only explicit HTTP 413 rejections. Retry the affected batch in smaller batches, then split an individually rejected passage at Unicode character boundaries with bounded depth. Combine real validated vectors only when both halves succeed. Keep exact original passage text as evidence; never claim a vector for an irreducibly rejected passage. Retain other valid vectors and report partial semantic coverage, retries and skipped passages. Encrypted valid vectors generated before a later failure are saved when the workspace is present and unlocked.
- Extend the existing bounded local embedding operation timeout to 120 seconds to allow adaptive retries. No additional network permission, runtime installation, credential or OS-security change.
- Broad overview requests with more than 24 extracted passages can run up to two passes per readable file (one per file for more than eight files), with up to 16 passes. Each pass receives multiple original passages, prioritising introductory and retrieved evidence and sampling at distributed positions across the file. Final synthesis combines derived findings; the response also includes per-document findings and exact source excerpts. The answer and report explicitly state the measured number of analysed passages versus extracted passages. It is not exhaustive full-document synthesis; extraction, context and pass limits still apply. No model claims from simulated fixtures are treated as genuine.
- Preserve ordinary targeted retrieval, explicit spreadsheet-cell lookups, form checks, translation and workflow behavior. Keep live progress phase for summary passes distinct from final answer generation, support cancellation of current local operations and expose per-request diagnostics only while protected storage is unlocked.

## Validation ledger

Windows development workspace; fictional controlled document and runtime fixtures.

| Command/check | Actual | Status |
|---|---|---|
| node node_modules/typescript/bin/tsc --noEmit | No diagnostics | PASS |
| node --experimental-strip-types --test tests/project-markdown.test.mjs tests/semantic-retrieval.test.mjs tests/document-progress-render.test.mjs tests/document-summary.test.mjs | 16 focused tests: recovered batch and singleton 413, isolated irreducibly rejected input, cache reuse and partial failure preservation, six-document multi-pass sampling, progress rendering | PASS |
| POCKET_BUILD_VERSION=0.5.14; node scripts/build.mjs; node scripts/build-browser.mjs | Both versioned local builds | PASS |
| node --experimental-strip-types --test tests/*.test.mjs | 237 total, 230 pass, four existing EPERM hard-link/symlink fixture creation failures, three skipped; test-output/personal-document-summary-0.5.14-regression-final.log | PARTIAL |
| Physical 0.5.13 USB owner observation | 16 generated vectors, query vectorised, later HTTP 413, keyword fallback; six files checked, 1,423 passages extracted | OBSERVED FAILURE |
| Genuine 0.5.14 local dedicated embedding and chat inference, installed USB and macOS | Not run | NOT RUN |

0.5.14 is a local development candidate; no source push, published release, package-signing or physical USB change made for this version. Owner publication/activation approval remains required.
