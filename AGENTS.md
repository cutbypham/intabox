# AGENTS.md

Guidance for coding agents working in the **intabox** repository.

## Overview

**intabox** is a Manifest V3 Chrome extension ("a minimal tab inbox for Chrome") built with TypeScript, Vite, and Vitest, with zero runtime dependencies.

- **Package manager:** `pnpm` (Node `>=20.0.0`; CI uses Node 24)
- **Unpacked extension output:** `build/` (load this directory in `chrome://extensions`)
- **Packaged zip output:** `dist/intabox-<version>.zip`

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm test --run` | Run Vitest unit tests once (`jsdom` + mocked `chrome` APIs) |
| `pnpm build` | Typecheck (`tsc --noEmit`) and build extension into `build/` |
| `pnpm build:watch` | Watch-mode Vite build (`--mode development`) |
| `pnpm lint` | Run ESLint on `src` and `vite.config.ts` |
| `pnpm lint:fix` | Auto-fix ESLint issues |
| `pnpm prettier` | Format files with Prettier |
| `pnpm run pack` | Build and zip the extension into `dist/` (`scripts/pack.mjs`) for Chrome Web Store upload |

Always run `pnpm test --run` and `pnpm build` after making code changes. After bumping `version` in `package.json`, run `pnpm run pack` to generate `dist/intabox-<version>.zip` for uploading to the Chrome Web Store, and delete any older `.zip` files in `dist/`.

## Project Structure

- `src/background/` — MV3 service worker and state management:
  - `index.ts` — Extension entry point, listeners, and action/command handlers
  - `core.ts` — Core RPC handlers (`coreApi`), tab archiving, and tab restoration
  - `storage.ts` — Chrome storage persistence, caching, and mutex-guarded state updates
  - `tabs.ts`, `contextMenus.ts`, `mutex.ts` — Tab helpers, context menu setup, and async locking
- `src/pages/` — Extension UI pages and scripts (`intabox.ts`, `intabox-collapse.ts`, `options.ts`, `import-export.ts`, `placeholder.ts`)
- `src/contentscript/index.ts` — Content script entry point
- `src/shared/` — Shared types (`types.ts`), RPC bridge (`rpc.ts`), URL/group helpers (`url.ts`), fuzzy search (`search.ts`), DOM utilities (`dom.ts`), constants (`constants.ts`)
- `src/__tests__/intabox.test.ts` — Unit tests for core background logic, search, and drag-and-drop
- `test-utils/vitest.setup.ts` — Global `chrome.*` API mocks for Vitest
- `public/images/` — Extension icons and static assets
- `scripts/` — `pack.mjs` (release zip) and `generate-icons.mjs`

## Conventions & Architecture

- **Background owns state:** All persistent state (`ExtensionState` and `Settings`) is managed in `src/background/`. Extension pages communicate with the background worker via `src/shared/rpc.ts` and listen for broadcast mutations rather than mutating storage directly.
- **Path alias:** `@/*` maps to `./src/*` (configured in `tsconfig.json`).
- **TypeScript & linting:** `strict: true` in `tsconfig.json`; `noEmit: true` (Vite handles bundling, `tsc --noEmit` handles typechecking).
- **Chrome `tabGroups` behavior:** When restoring labeled groups in `src/background/core.ts`, check `chrome.tabGroups.query` in the target window first and reuse an existing open group ID when present to avoid creating duplicate groups.
- **Releases:** Pushing to `main` with a bumped `version` in `package.json` triggers `.github/workflows/release.yml`, which runs tests, packs `dist/intabox-<version>.zip`, and creates a GitHub Release tagged `v<version>` if that tag does not already exist.
