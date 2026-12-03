## Features & Upgrades

- **Intabox Branding & Monochrome Inbox UI**: Minimalist black-and-white theme (`prefers-color-scheme` light/dark) with a geometric inbox icon across all extension sizes (`16`–`128px`).
- **Default Activation Hotkey (`Alt+A`)**: Configured via MV3 `_execute_action` (`Alt+A`) to send tabs in the active window to Intabox (or focus Intabox), plus `Alt+Shift+A` to open/focus Intabox directly.
- **Group Checkboxes & Drag-Area Selection**:
  - Header master checkbox (`Select all`), per-group checkboxes (with checked/indeterminate states), and per-tab checkboxes with `Shift+Click` range selection.
  - Drag anywhere in the background area to draw a marquee selection box across one or multiple groups, with automatic viewport edge scrolling and a floating batch-action bar (*Restore*, *New Window*, *Group*, *Copy URLs*, *Delete*, *Clear*).
  - Dedicated tab drag handles for reordering tabs or moving them between groups.
- **Modern Chrome MV3 & Speed Optimizations**:
  - ES-module service worker (`minimum_chrome_version: "120"`), local `/_favicon/` resolution, zero external network trackers or Edge leftovers.
  - In-memory cached storage (`chrome.storage.local`), single-write batched imports & batch selection actions, $O(1)$ duplicate lookup, batch `chrome.tabs.remove`, debounced/diffed context menus, `font-display: swap`, and `content-visibility: auto`.

## Commands

```bash
pnpm install
pnpm run build
pnpm test -- --run
pnpm run lint
```

To regenerate the monochrome PNG icons:

```bash
node scripts/generate-icons.mjs
```

## Load Unpacked in Chrome

1. Open `chrome://extensions/`
2. Enable **Developer mode**
3. Click **Load unpacked** and select `build/`
