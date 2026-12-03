import { INTABOX_REPO_URL, getSettingOrDefault } from '@/shared/constants.ts';
import type { Settings } from '@/shared/types.ts';
import {
  createId,
  extractHost,
  isExtensionOwnUrl,
  isIntaboxPageUrl,
  isRestrictedUrl,
  normalizeUrl,
} from '@/shared/url.ts';
import { coreApi } from './core.ts';
import { storage } from './storage.ts';
import { getTabsGroupedByWindow, getTabsInWindow } from './tabs.ts';

interface CachedMenuState {
  enabled?: boolean;
  checked?: boolean;
  title?: string;
}

const menuCache = new Map<string, CachedMenuState>();
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let refreshInFlight = false;
let refreshQueued = false;

function shouldIgnoreForMenu(tab: chrome.tabs.Tab, normalizedUrl: string, settings: Settings): boolean {
  if (tab.pinned && getSettingOrDefault(settings, 'pinnedTabs') === 'ignore') return true;
  if (isIntaboxPageUrl(normalizedUrl)) return true;
  if (normalizedUrl.startsWith('chrome-devtools://')) return true;
  return isExtensionOwnUrl(normalizedUrl) || isRestrictedUrl(normalizedUrl);
}

function createMenu(props: chrome.contextMenus.CreateProperties): Promise<void> {
  return new Promise(resolve => {
    const cleanProps = {
      ...props,
      ...(props.title !== undefined ? { title: String(props.title).replaceAll('&', '&&') } : {}),
    };
    chrome.contextMenus.create(cleanProps, () => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

function updateMenuIfChanged(
  id: string,
  next: CachedMenuState,
): Promise<void> | undefined {
  const prev = menuCache.get(id);
  const patch: Parameters<typeof chrome.contextMenus.update>[1] = {};
  let changed = false;

  if (next.enabled !== undefined && prev?.enabled !== next.enabled) {
    patch.enabled = next.enabled;
    changed = true;
  }
  if (next.checked !== undefined && prev?.checked !== next.checked) {
    patch.type = 'checkbox';
    patch.checked = next.checked;
    changed = true;
  }
  if (next.title !== undefined && prev?.title !== next.title) {
    patch.title = next.title.replaceAll('&', '&&');
    changed = true;
  }

  if (!changed) return undefined;

  menuCache.set(id, { ...prev, ...next });
  return new Promise(resolve => {
    chrome.contextMenus.update(id, patch, () => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

export async function rebuildContextMenus(): Promise<void> {
  if (!chrome.contextMenus) return;

  menuCache.clear();
  await new Promise<void>(resolve => {
    chrome.contextMenus.removeAll(() => resolve());
  });

  await createMenu({ id: 'rootContextMenu', title: 'Intabox', type: 'normal', contexts: ['all'] });
  await createMenu({
    id: 'displayIntaboxMenu',
    title: 'Display Intabox',
    parentId: 'rootContextMenu',
    type: 'normal',
    contexts: ['all'],
  });
  await createMenu({
    id: 'sendAllTabsInCurrentWindowMenu',
    title: 'Send all tabs to Intabox',
    parentId: 'rootContextMenu',
    type: 'normal',
    contexts: ['all'],
  });
  await createMenu({
    id: 'sendThisWebLinkMenu',
    title: 'Send this web link to Intabox',
    parentId: 'rootContextMenu',
    type: 'normal',
    contexts: ['link'],
  });
  await createMenu({
    id: `sep-${createId(8)}`,
    type: 'separator',
    parentId: 'rootContextMenu',
    contexts: ['all'],
  });
  await createMenu({
    id: 'sendCurrentTabMenu',
    title: 'Send only this tab to Intabox',
    parentId: 'rootContextMenu',
    type: 'normal',
    contexts: ['all'],
  });
  await createMenu({
    id: 'sendTabsExceptThisMenu',
    title: 'Send all tabs except this tab to Intabox',
    parentId: 'rootContextMenu',
    type: 'normal',
    contexts: ['all'],
  });
  await createMenu({
    id: 'sendTabsToTheLeftMenu',
    title: 'Send tabs on the left to Intabox',
    parentId: 'rootContextMenu',
    type: 'normal',
    contexts: ['all'],
  });
  await createMenu({
    id: 'sendTabsToTheRightMenu',
    title: 'Send tabs on the right to Intabox',
    parentId: 'rootContextMenu',
    type: 'normal',
    contexts: ['all'],
  });
  await createMenu({
    id: 'sendAllTabsInAllWindowsMenu',
    title: 'Send all tabs from all windows to Intabox',
    parentId: 'rootContextMenu',
    type: 'normal',
    contexts: ['all'],
  });
  await createMenu({
    id: `sep-${createId(8)}`,
    type: 'separator',
    parentId: 'rootContextMenu',
    contexts: ['all'],
  });
  await createMenu({
    id: 'excludeWebSiteContextMenu',
    title: 'Exclude this web site from Intabox',
    parentId: 'rootContextMenu',
    type: 'checkbox',
    checked: false,
    contexts: ['all'],
  });

  const state = await storage.getState();
  const namedGroups = state.tabGroups.slice(0, 500).filter(g => Boolean(g.label));
  if (namedGroups.length > 0) {
    await createMenu({
      id: `sep-${createId(8)}`,
      type: 'separator',
      parentId: 'rootContextMenu',
      contexts: ['all'],
    });
    await createMenu({
      id: 'namedTabGroups',
      title: 'Named tab groups',
      parentId: 'rootContextMenu',
      type: 'normal',
      contexts: ['all'],
    });

    for (const group of namedGroups) {
      const parentMenuId = `namedTabGroups-${group.id}`;
      const label = group.label!;
      await createMenu({
        id: parentMenuId,
        title: label,
        parentId: 'namedTabGroups',
        type: 'normal',
        contexts: ['all'],
      });

      const subItems: Array<{
        action: string;
        title: string;
        contexts: NonNullable<chrome.contextMenus.CreateProperties['contexts']>;
      }> = [
        {
          action: 'sendAllTabsInCurrentWindowMenu',
          title: `Send all tabs to ${label}`,
          contexts: ['all'],
        },
        {
          action: 'sendThisWebLinkMenu',
          title: `Send this web link to ${label}`,
          contexts: ['link'],
        },
        {
          action: 'sendCurrentTabMenu',
          title: `Send only this tab to ${label}`,
          contexts: ['all'],
        },
        {
          action: 'sendTabsExceptThisMenu',
          title: `Send all tabs except this tab to ${label}`,
          contexts: ['all'],
        },
        {
          action: 'sendTabsToTheLeftMenu',
          title: `Send tabs on the left to ${label}`,
          contexts: ['all'],
        },
        {
          action: 'sendTabsToTheRightMenu',
          title: `Send tabs on the right to ${label}`,
          contexts: ['all'],
        },
      ];

      for (const item of subItems) {
        await createMenu({
          id: `${item.action}:${group.id}`,
          title: item.title,
          parentId: parentMenuId,
          type: 'normal',
          contexts: item.contexts,
        });
      }
    }
  }

  await createMenu({
    id: `sep-${createId(8)}`,
    type: 'separator',
    parentId: 'rootContextMenu',
    contexts: ['all'],
  });
  await createMenu({
    id: 'helpMenu',
    title: 'Help',
    parentId: 'rootContextMenu',
    type: 'normal',
    contexts: ['all'],
  });

  await refreshContextMenuStates();
}

export async function refreshContextMenuStates(): Promise<void> {
  if (!chrome.contextMenus) return;
  if (refreshInFlight) {
    refreshQueued = true;
    return;
  }

  refreshInFlight = true;
  try {
    const [{ tabs, activeTab }, otherWindowsTabs, settings] = await Promise.all([
      getTabsInWindow(),
      getTabsGroupedByWindow(true),
      storage.getSettings(),
    ]);

    if (!activeTab) return;

    const isIntaboxActive = isIntaboxPageUrl(activeTab.url);
    const activeUrl = normalizeUrl(activeTab.url);
    const activeHost = extractHost(activeUrl);
    const excludeLabel = activeUrl.toLowerCase().startsWith('http')
      ? `Exclude ${activeHost} from Intabox`
      : 'Exclude this web site from Intabox';
    const isExcluded = Boolean(settings.excludedDomains?.includes(activeHost));

    const hasLeft = tabs.some(
      t => t.index < activeTab.index && t.url && !shouldIgnoreForMenu(t, normalizeUrl(t.url), settings),
    );
    const hasRight = tabs.some(
      t => t.index > activeTab.index && t.url && !shouldIgnoreForMenu(t, normalizeUrl(t.url), settings),
    );
    const hasAnyInCurrentWindow = tabs.some(t => t.url && !shouldIgnoreForMenu(t, normalizeUrl(t.url), settings));
    const hasExceptThis = tabs.some(
      t => t.id !== activeTab.id && t.url && !shouldIgnoreForMenu(t, normalizeUrl(t.url), settings),
    );
    const hasAnyInAllWindows =
      hasAnyInCurrentWindow ||
      otherWindowsTabs.some(win => win.some(t => t.url && !shouldIgnoreForMenu(t, normalizeUrl(t.url), settings)));

    const updates: Array<Promise<void> | undefined> = [
      updateMenuIfChanged('displayIntaboxMenu', { enabled: !isIntaboxActive }),
      updateMenuIfChanged('excludeWebSiteContextMenu', {
        enabled: !isIntaboxActive,
        checked: isExcluded,
        title: excludeLabel,
      }),
      updateMenuIfChanged('sendAllTabsInCurrentWindowMenu', { enabled: hasAnyInCurrentWindow }),
      updateMenuIfChanged('sendCurrentTabMenu', { enabled: !isIntaboxActive && hasAnyInCurrentWindow }),
      updateMenuIfChanged('sendTabsToTheLeftMenu', { enabled: hasLeft }),
      updateMenuIfChanged('sendTabsToTheRightMenu', { enabled: hasRight }),
      updateMenuIfChanged('sendTabsExceptThisMenu', { enabled: hasExceptThis }),
      updateMenuIfChanged('sendAllTabsInAllWindowsMenu', { enabled: hasAnyInAllWindows }),
    ];

    const pending = updates.filter((p): p is Promise<void> => p !== undefined);
    if (pending.length > 0) {
      await Promise.all(pending);
    }
  } finally {
    refreshInFlight = false;
    if (refreshQueued) {
      refreshQueued = false;
      await refreshContextMenuStates();
    }
  }
}

export function scheduleContextMenuRefresh(delayMs = 80): void {
  if (refreshTimer !== null) {
    clearTimeout(refreshTimer);
  }
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void refreshContextMenuStates();
  }, delayMs);
}

export async function handleContextMenuClick(
  info: chrome.contextMenus.OnClickData,
  tab?: chrome.tabs.Tab,
): Promise<void> {
  const menuItemId = String(info.menuItemId);
  const sepIndex = menuItemId.indexOf(':');
  const action = sepIndex === -1 ? menuItemId : menuItemId.slice(0, sepIndex);
  const targetGroupId = sepIndex === -1 ? undefined : menuItemId.slice(sepIndex + 1);

  switch (action) {
    case 'displayIntaboxMenu':
      await coreApi.openIntabox(false, tab?.windowId);
      break;
    case 'sendAllTabsInCurrentWindowMenu':
      await coreApi.sendAllTabsInCurrentWindow(targetGroupId, tab?.windowId);
      break;
    case 'sendAllTabsInAllWindowsMenu':
      await coreApi.sendAllTabsInAllWindows(targetGroupId);
      break;
    case 'sendCurrentTabMenu':
      await coreApi.sendCurrentTab(targetGroupId, tab?.windowId);
      break;
    case 'sendTabsExceptThisMenu':
      await coreApi.sendTabsExceptThis(targetGroupId, tab?.windowId);
      break;
    case 'sendTabsToTheLeftMenu':
      await coreApi.sendTabsToTheLeft(targetGroupId, tab?.windowId);
      break;
    case 'sendTabsToTheRightMenu':
      await coreApi.sendTabsToTheRight(targetGroupId, tab?.windowId);
      break;
    case 'sendThisWebLinkMenu': {
      const linkUrl = info.linkUrl;
      if (!linkUrl) break;
      let linkTitle = (info as chrome.contextMenus.OnClickData & { linkText?: string }).linkText;
      if (!linkTitle && tab?.id !== undefined) {
        try {
          const frameIds = info.frameId !== undefined ? [info.frameId] : undefined;
          await chrome.scripting.executeScript({
            target: { tabId: tab.id, ...(frameIds ? { frameIds } : {}) },
            files: ['contentscript.js'],
          });
          const res = (await chrome.tabs.sendMessage(
            tab.id,
            { type: 'getLinkTitle', url: linkUrl },
            info.frameId !== undefined ? { frameId: info.frameId } : {},
          )) as { title?: string } | undefined;
          linkTitle = res?.title ?? linkUrl;
        } catch {
          linkTitle = linkUrl;
        }
      }
      await coreApi.sendWebLink(linkUrl, linkTitle || linkUrl, targetGroupId);
      break;
    }
    case 'excludeWebSiteContextMenu': {
      const { activeTab } = await getTabsInWindow(tab?.windowId);
      if (!activeTab?.url) break;
      const host = extractHost(normalizeUrl(activeTab.url));
      const settings = await storage.getSettings();
      if (settings.excludedDomains?.includes(host)) {
        await coreApi.unexcludeDomain(host);
      } else {
        await coreApi.excludeDomain(host);
      }
      break;
    }
    case 'helpMenu':
      await coreApi.openTab(INTABOX_REPO_URL, false, true);
      break;
  }
}
