# AGENTS.md

LWrite (`ldoc`) is a browser-only, local-first rich-text editor (React 19 + TypeScript 6 + TipTap 3 + Vite 8 + Tailwind 4, no backend). Runtime: **Node 24.21.0** (`.node-version`, engines `^22.22.2 || ^24.15.0 || >=26.0.0`), package manager: **npm 10.9.2** (`package-lock.json` — ignore `bun.lock`).

## Commands

```bash
npm ci --progress=false                        # clean install (CI also runs npm ls --all)
npm run dev                                    # Vite dev server (normally http://127.0.0.1:8080)
npm run lint                                   # eslint .
npm run typecheck                              # tsc -p tsconfig.app.json + tsconfig.node.json
npm run test -- --run                          # vitest single run
npx vitest run <path/to/file.test.ts>          # single test file
npm run build                                  # vite build && scripts/check-build.mjs
npm run validate                               # FULL GATE: lint + typecheck + test --run + build
npm run audit                                  # npm audit --audit-level=low (all deps)
npm run test:browser -- --project=chromium     # Playwright persistence/export tests (build first)
```

CI (`.github/workflows/validate.yml`) runs `npm ci`, `npm ls --all`, `npm run validate`, `npm run audit`, and Chromium `test:browser`.

## Architecture & Hard Invariants

- **Storage boundaries:** Documents, library, and history go through the async IndexedDB boundary in `src/lib/documentDatabase.ts` (await transaction completion before reporting save; keep current record + library updates atomic with baseline conflict checks; reads must still work when writes fail). All `localStorage` access goes through `src/lib/storage.ts` (returning `DocumentStorageResult<T>`) — never call `window.localStorage` directly except the anti-FOUC inline theme script in `index.html`.
- **Single HTML sanitizer:** Route every document HTML path (read, import, restore, persist, preview, export) through `sanitizeDocumentHtml` in `src/lib/sanitizeDocumentHtml.ts` — never add a second sanitizer.
- **Safety & retention caps:** Confirm unsaved changes before replacing the open document; save a safety version before open-over, import-over, version restore, or discard-for-new. Preserve 20-version cap/doc, 20 MB doc / 10 MB image limits, library backup shape `{ format: "lwrite-library", version: 1 }`, fresh IDs on single-doc import, and all legacy storage keys (`lwrite-current-doc`, `floatwrite-current-doc`, `lwrite-doc-library`, `lwrite-document-versions`, `lwrite-document-versions-migrated`, `lwrite-versions`, `floatwrite-versions`).
- **Unified export pipeline (`src/lib/export/documentExport.ts`):** Always call `exportDocument` from UI code (never build DOCX/ODT/PDF/RTF/HTML internals in components). Keep `typography.ts` (`DOCUMENT_STYLE`) synced with `src/index.css` `.prose` metrics; lazy-load JSZip.
- **Shell & locales:** Keep `RichTextEditor.tsx` and `FileMenu.tsx` thin shells. `src/lib/locales/en.ts` is complete in the entry chunk; other locales are lazy chunks with English fallback and `Intl.PluralRules` count keys (`<key>One/Few/Many/...`) — preserve `{placeholders}`.

## Gotchas

- **Don't use `--force` or `--legacy-peer-deps`** → Verify peer graph with `npm ls --all` → TypeScript stays on `~6.0.3` until `typescript-eslint` supports TS 7.
- **Don't reintroduce Tailwind 3 / PostCSS config** → Tailwind 4 runs via `@tailwindcss/vite` with tokens in `src/index.css`.
- **Cloudflare Pages PR preview builds may fail** → `SKIP_DEPENDENCY_INSTALL` applies to production builds, not PR previews; rely on `.github/workflows/validate.yml` as the source of truth.
- **Export tests stub font fetches via `src/test/exportAssets.ts`** → Use it when adding export unit tests.

## Boundaries & Ask First

- **Ask first:** Adding a backend, accounts, cloud sync, SSR, Wrangler, new routes, or dependencies; changing retention caps, size limits, storage keys, or `ExportFormat`; broad rewrites of `src/components/ui/*`.
- **Never:** Commit secrets or `dist/`, update `bun.lock`, or reintroduce the removed `/code` / `CodeStudio` route, storage key, or docs.

## References

- `README.md` — overview and usage.
- `docs/editable-docx-graphics.md`, `docs/dependency-upgrade.md`, `docs/quality-review.md` — architecture and maintenance notes.
