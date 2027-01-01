# Personal profile reset — 0.5.16 development candidate

Owner request (2027-01-01): add the ability to reset all profile files without deleting models.

## Behaviour

- Settings > Storage shows Reset profile data for the authenticated, named Personal profile, even when no projects remain.
- Confirmation opens an explicit scope description and requires typing `RESET`. Keep an encrypted recovery archive is selected by default; deselecting it requests irreversible removal of the current managed data, not a physical-media secure erase. The archive remains on the USB and does not reclaim its storage; there is no in-app archive restore workflow in this candidate.
- Reset replaces the profile's `projects`, `workspace` and `backups/deleted-projects` storage with empty directories. This includes imported documents/images, generated files, all chats, project memory, workflow records, document indexes, and deleted project/file records. The profile name/ID and password remain valid. Shared models (including embedding weights), engines, model configuration, application preferences, other profiles, separately exported copies and older recovery archives remain untouched.
- An encrypted write-ahead reset journal records the immutable profile identity, unique archive ID, explicit backup choice and stage. Move the profile tree to the unique scoped archive, recreate the empty directories, then either preserve the archive or remove its validated entries. Interrupted operations resume before profile selection on the next unlock. A pending journal blocks new browser service operations. Paths are validated using the workspace containment, link, volume and hard-link checks; permanent removal uses explicitly checked leaf unlink and empty-directory removal, not a broad recursive delete.
- Reset is local-only and rejects non-active profile IDs, missing confirmation, active tasks, institutional use, and the desktop runtime without an authenticated named profile. No physical USB or actual profile has been reset during implementation.

## Evidence ledger

| Command/check | Platform/device | Expected/actual | Status |
|---|---|---|---|
| `node node_modules/typescript/bin/tsc --noEmit` | Windows development workspace | No type errors | PASS |
| `POCKET_BUILD_VERSION=0.5.16; node scripts/build.mjs; node scripts/build-browser.mjs` | Windows development workspace | Both builds emitted; app package version 0.5.16 | PASS |
| `node --experimental-strip-types --test tests/*.test.mjs` | Windows controlled disposable fixtures | 250 tests: 242 passed, four existing host EPERM hard-link/symlink fixture failures, four skipped (three existing, one new link fixture denied) | PARTIAL |
| `tests/profile-reset.test.mjs` / `tests/profile-reset-render.test.mjs` | Controlled encrypted profiles and fixture model files | Six passed, one skipped: actual scoped reset, archive authentication, last-profile reset, preserved other profile/model/config/export/password, refusal of incorrect identity/confirmation/busy state, recovery after simulated interruption during move and purge, real browser service/client method, bilingual render and visibility gating | PASS for runnable tests; link fixture NOT RUN |
| Live USB reset, interactive browser click-flow, native macOS operation | Real portable devices | Not performed | NOT RUN |

Full regression evidence: `test-output/personal-profile-reset-0.5.16-regression.log`. Candidate remains local; source push, signed update packaging and publication are not performed. Production and institutional release gates remain unchanged.
