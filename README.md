# intabox

A minimal tab inbox for Chrome. Because you are definitely going to read those 147 open tabs later.

[![Add to Chrome](https://img.shields.io/badge/Chrome_Web_Store-Add_to_Chrome-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/intabox/mmccinodlnelafdfbnmmcldgaehmogab)

![Intabox UI](docs/preview.png)

## What it does

- **Collapse tabs into a list** — Press `Alt+A` (or click the icon) to sweep all open ungrouped tabs and tab groups in the current window into Intabox and pretend your RAM is now free forever (`Alt+Shift+A` opens the inbox directly).
- **Remember tab group names & colors** — Renamed groups keep their names across restore and re-archive, and Chrome tab groups keep their matching color on the group title.
- **Fuzzy search** — Click **Search** next to the `intabox` logo to fuzzy-search across group names, tab titles, and URLs with matched-character highlighting and best-match ranking.
- **Organize without thinking** — Drag links or whole groups (including named group titles) to reorder, merge into another group, or drop at the top to create a new group. Double-click any group name or unnamed group count to rename it.
- **Select things fast** — Checkboxes, `Shift+Click` ranges, or drag a box across the background to bulk-restore, group, copy, or delete.
- **Undo accidental deletes** — Press `Ctrl+Z` (`Cmd+Z` on Mac) or click **Undo** in the top toast notification to restore deleted tabs or groups (kept for the browser session, up to 20 actions).
- **Light & dark themes** — Follows your system theme. No settings to argue about.
- **Local-only** — Everything stays in `chrome.storage.local`. Zero tracking, zero accounts, zero cloud sync to lose your tabs on.

## Setup

### Chrome Web Store (recommended)

Install directly from the [Chrome Web Store](https://chromewebstore.google.com/detail/intabox/mmccinodlnelafdfbnmmcldgaehmogab).

### From GitHub Releases

1. Download the latest `intabox-<version>.zip` from [Releases](https://github.com/cutbypham/intabox/releases/latest) and unzip it.
2. Open `chrome://extensions/`
3. Turn on **Developer mode**
4. Click **Load unpacked** and select the unzipped folder

### Build from source

**Chrome:**

```bash
pnpm install
pnpm run build
```

1. Open `chrome://extensions/`
2. Turn on **Developer mode**
3. Click **Load unpacked** and select `build/`

**Firefox:**

```bash
pnpm install
pnpm run build:firefox
```

1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on…**
3. Select `build-firefox/manifest.json`

## Dev

```bash
pnpm test -- --run
pnpm run lint
pnpm run pack
pnpm run pack:firefox
```

`pnpm run pack` builds and packages `dist/intabox-<version>.zip` for the Chrome Web Store, and `pnpm run pack:firefox` packages `dist/intabox-<version>-firefox.zip` for Firefox Add-ons (AMO).


```markdown
## Todos:
- able to sync using browser's native sync storage like ublock do for the user custom block rule -> sync tabs between device
```
