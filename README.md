# Looping AI Pocket

**Version 0.1.5 — Personal Edition development source.** A local-first portable AI workspace with one conversational assistant, projects, local GGUF model management, PDF text extraction, Word and Excel analysis, source citations, document generation and approved local workflows.

## Status

- Windows x64 browser mode has run genuine local inference from physical exFAT USB storage with the official pinned portable Ollama runtime. The low-memory CPU profile automatically loads the selected model and checks integrity before inference.
- Source citations are reviewed against current retrieved excerpts. Verify consequential answers against their original documents.
- Mac browser launch preparation includes Apple Silicon and Intel candidates. Native Mac execution and Metal acceleration remain unverified. See [Mac testing](docs/START_HERE_MAC.md).
- Native Windows Electron execution remains blocked on the test host. Production distribution is deferred. Keep operating-system security enabled.
- Online model and update features require explicit approval. The encrypted vault and institutional security acceptance remain outstanding. Use public or fictional data for testing.

## Build from source

Developer tools: compatible Node.js 24 and pnpm. This source snapshot contains no runtime archives, user data, model weights or private keys.

```sh
pnpm install --frozen-lockfile --ignore-scripts --store-dir .pnpm-store
node node_modules/electron/install.js
pnpm exec tsc --noEmit
pnpm test
pnpm run build
```

The browser mode is in `apps/browser-test`, shared business logic in `packages/domain`, and launchers in `scripts`. It requires an initialized Personal workspace, verified portable runtimes, a compatible model, authenticated application slots and an existing Edge or Chrome browser. See the Mac guide for an already prepared USB. Source builds are distinct from native package acceptance.

For the browser application bundles, after `pnpm run build`:

```sh
pnpm exec esbuild apps/browser-test/full-server.ts --bundle --platform=node --format=cjs --outfile=dist/browser-full/server.cjs
pnpm exec esbuild apps/browser-test/full-bridge.ts --bundle --platform=browser --format=iife --outfile=dist/browser-full/bridge.js
pnpm exec esbuild apps/browser-test/bootstrap.ts --bundle --platform=node --format=cjs --outfile=dist/browser-full/bootstrap.cjs
```

Copy `apps/browser-test/full.html` as `dist/browser-full/index.html`, and the generated `dist/app/renderer.js`, `document-worker.cjs` and `pdf-assets.zip` into the same browser directory. Copy `apps/desktop/renderer/style.css` as `renderer.css`. Local authenticated packages require the owner-enrolled update trust key. The repository does not contain the owner's private key or distributions.

## Licence

Project-authored source is under [Apache License 2.0](LICENSE). Dependency licences remain independent. See [NOTICE](NOTICE), [third-party notices](THIRD_PARTY_NOTICES.md), [privacy policy](PRIVACY.md) and [security policy](SECURITY.md).
