# Looping AI Pocket

A portable, local-first desktop workspace foundation designed for users who want to keep their files and application data on their own device.

**Version 0.1.0 — unsigned developer preview.** The current release implements workspace setup, configuration, English/French interface, navigation, and a policy foundation. Model inference, document intelligence, encrypted data storage and multi-agent execution are development goals and remain inactive.

## Supported build targets

- Personal edition: Windows x64 as the initial test target; macOS Apple Silicon and Intel packaging recipes are provided for future native validation.
- Institutional mode: configuration and policy contracts only. Operational deployment requires authentication, protected storage, native security verification and appropriate authorization.

Windows development validation has exercised the actual UI, setup, preferences, single-instance behavior, local relocation and controlled shutdown. The unsigned production launcher remains blocked on a Windows 11 Smart App Control test host. A signing candidate exists, but no trusted publisher signature is supplied. Full USB portability, Mac execution, isolated filesystem and network behavior remain pending. Keep system security protections enabled.

## Build from source

Developer tools: Node.js 24.24.0 or compatible supported Node 22.12+, pnpm 11.25.0, native build environment. Users of a future packaged release will not need these development tools.

```sh
pnpm install --frozen-lockfile --ignore-scripts --store-dir .pnpm-store
node node_modules/electron/install.js
node node_modules/typescript/bin/tsc --noEmit
node --experimental-strip-types --test tests/workspace.test.mjs tests/phase01a.test.mjs tests/institutional.test.mjs tests/signing-candidate.test.mjs
node scripts/build.mjs
```

Windows x64 (with the Windows .NET Framework compiler available):

```powershell
node scripts/package.mjs win32 x64
node scripts/prepare-signing.mjs
```

The second command produces a fresh local integrity-hardened signing candidate. The commands do not sign or submit binaries. Read [build and test instructions](docs/BUILD.md) and [unsigned test-package checklist](docs/OWNER_ACCEPTANCE_CHECKLIST.md).

## Privacy and security

The application is designed to default to offline operation, with no remote AI or telemetry. The preview stores nonsecret setup preferences and optional technical diagnostics within the selected workspace. Device and OS artifacts and full native filesystem/network isolation remain under validation. [Privacy policy](PRIVACY.md) · [Security reporting](SECURITY.md)

## Code signing policy

The project is preparing an application for free open-source signing. It is not enrolled with a signing provider. The planned build uses a pinned hosted workflow, explicitly scoped signing artifacts, independent review and manual release approval. Upstream binaries must have the required authorization and trust. Read [Code signing policy](CODE_SIGNING_POLICY.md) for scope and status.

## Licence

Source and project-authored documentation are offered under [Apache License 2.0](LICENSE). Open-source contributors may use and distribute the code under its terms, including for commercial use. Third-party components retain their respective licences. See [NOTICE](NOTICE) and [Third-party notices](THIRD_PARTY_NOTICES.md).

This source-only preview contains no user documents, real operational records, models, secret credentials or signing keys.

