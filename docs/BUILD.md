# Developer build and validation

Build tool versions: Node 24.24.0 and pnpm 11.25.0. The lockfile pins runtime and development dependencies; use the official registry and Electron distribution with its checksum validation.

Run the commands in README.md. On Windows, the package script requires the native .NET Framework C# compiler. On macOS, build on native Apple Silicon or Intel with Swift and the appropriate developer code-signing and notarization tools; do not assert Mac compatibility until tested. Institutional Mac packaging is a locked preview and does not provide operational authentication or encrypted data handling.

For a local unsigned Windows signing candidate run:

```powershell
node scripts/package.mjs win32 x64
node scripts/prepare-signing.mjs
```

The candidate is created in a fresh release subdirectory from checksum-verified development output. It packages application code into ASAR and sets Electron embedded integrity and restrictive fuses. SIGNING_PLAN.json identifies seven unsigned PEs and one upstream signed DLL. The native launcher's product and version metadata are generated from package.json. Do not sign any upstream binary with limited signing-provider credentials without permission.

The build-only hosted workflow is manual and produces unsigned artifacts. It has read-only repository permissions and no signing or release-publish step. Never publish CI outputs that contain workspace data. After provider enrollment, verify all PEs, timestamps, preserved files and ASAR with scripts/verify-windows-signing.ps1. Do not mark any package as publicly trusted before approved signatures and native tests.

Native Windows tests: follow OWNER_ACCEPTANCE_CHECKLIST.md on a disposable USB fixture and the native smoke script. The development launch script serves only controlled developer verification; no operating-system security exception is requested. Outside Windows the native smoke script does not apply.

