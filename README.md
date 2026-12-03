# intabox

A minimal tab inbox for Chrome. Because you are definitely going to read those 147 open tabs later.

![Intabox UI](docs/preview.jpg)

## What it does

- **Collapse tabs into a list** — Press `Alt+A` (or click the icon) to sweep your open tabs into Intabox and pretend your RAM is now free forever. `Alt+Shift+A` opens the inbox directly.
- **Organize without thinking** — Drag links or whole groups to reorder, merge into another group, or drop at the top to create a new group.
- **Select things fast** — Checkboxes, `Shift+Click` ranges, or drag a box across the background to bulk-restore, group, copy, or delete.
- **Light & dark themes** — Follows your system theme. No settings to argue about.
- **Local-only** — Everything stays in `chrome.storage.local`. Zero tracking, zero accounts, zero cloud sync to lose your tabs on.

## Setup

```bash
pnpm install
pnpm run build
```

1. Open `chrome://extensions/`
2. Turn on **Developer mode**
3. Click **Load unpacked** and select `build/`

## Dev

```bash
pnpm test -- --run
pnpm run lint
pnpm run pack
```

`pnpm run pack` builds and packages `dist/intabox-<version>.zip` ready for the Chrome Web Store.


```markdown
## Todos:
- add option to collap the long tabs group add option in option pages and turn on by default
```
