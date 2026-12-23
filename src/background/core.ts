import { BUILD_ID, EXTENSION_VERSION, getSettingOrDefault } from '@/shared/constants.ts';
import type {
  CoreApi,
  ExtensionState,
  RestoreGroupOptions,
  RestoreSelectedOptions,
  RestoreTabOptions,
  Settings,
  StateChangeMessage,
  StateMutation,
  TabGroup,
  TabGroupUpdatePatch,
  TabMeta,
  TabSelectionGroup,
  UndoResult,
} from '@/shared/types.ts';
import {
  compareTabGroups,
  createId,
  extractHost,
  isExtensionOwnUrl,
  isFirefoxExtension,
  isNewTabUrl,
  isIntaboxPageUrl,
  isRestrictedUrl,
  normalizeUrl,
  sanitizeFaviconUrl,
  sanitizeTitle,
  toRestorableUrl,
} from '@/shared/url.ts';
import { getUnstarredInsertIndex, getSessionValue, setSessionValue, storage } from './storage.ts';
import {
  closeTabsBatch,
  closeWindowSafe,
  findOpenIntaboxTabs,
  focusTabAndWindow,
  getAllTabs,
  getTabsGroupedByWindow,
  getTabsInWindow,
  isFileSchemeAllowed,
  setTrackedIntaboxTabId,
} from './tabs.ts';

const UNDO_STACK_SESSION_KEY = 'undoStack';
const MAX_UNDO_HISTORY = 20;

interface DeletedTabEntry {
  tabGroupId: string;
  groupSnapshot: TabGroup;
  groupIndex: number;
  removedTabs: Array<{ tabMeta: TabMeta; index: number }>;
}

interface UndoDeleteAction {
  kind: 'delete';
  description: string;
  entries: DeletedTabEntry[];
}

async function getUndoStack(): Promise<UndoDeleteAction[]> {
  const stored = await getSessionValue<UndoDeleteAction[]>(UNDO_STACK_SESSION_KEY);
  return Array.isArray(stored) ? [...stored] : [];
}

async function saveUndoStack(stack: UndoDeleteAction[]): Promise<void> {
  await setSessionValue(UNDO_STACK_SESSION_KEY, stack.slice(-MAX_UNDO_HISTORY));
}

async function pushUndoDeleteAction(action: UndoDeleteAction): Promise<void> {
  const stack = await getUndoStack();
  stack.push(action);
  await saveUndoStack(stack);
}

let onContextMenuNeededCallback: (() => void) | null = null;

export function setContextMenuRefreshHook(hook: () => void): void {
  onContextMenuNeededCallback = hook;
}

function notifyContextMenus(): void {
  onContextMenuNeededCallback?.();
}

async function broadcastMutation(mutation: StateMutation): Promise<void> {
  const message: StateChangeMessage = { type: 'stateChange', mutation };
  const intaboxTabs = await findOpenIntaboxTabs();
  await Promise.allSettled(
    intaboxTabs
      .filter(t => t.id !== undefined)
      .map(t => chrome.tabs.sendMessage(t.id!, message)),
  );
}

function isDomainExcluded(domain: string, settings: Settings): boolean {
  return Boolean(settings.excludedDomains?.includes(domain));
}

function shouldIgnoreBrowserTab(tab: chrome.tabs.Tab, normalizedUrl: string, settings: Settings): boolean {
  if (tab.pinned && getSettingOrDefault(settings, 'pinnedTabs') === 'ignore') return true;
  if (isIntaboxPageUrl(normalizedUrl)) return true;
  if (normalizedUrl.startsWith('chrome-devtools://')) return true;
  return false;
}

function shouldSkipSavingUrl(normalizedUrl: string, settings: Settings): boolean {
  if (isExtensionOwnUrl(normalizedUrl) && !isIntaboxPageUrl(normalizedUrl)) return true;
  if (isRestrictedUrl(normalizedUrl)) return true;
  if (getSettingOrDefault(settings, 'duplicates') === 'reject' && storage.hasSavedUrl(normalizedUrl)) {
    return true;
  }
  return false;
}

async function openIntaboxPage(background: boolean, windowId?: number): Promise<void> {
  const active = !background;
  const intaboxUrl = chrome.runtime.getURL('intabox.html');
  const existingTabs = await findOpenIntaboxTabs();

  let lastFocused: chrome.windows.Window | undefined;
  try {
    lastFocused = await chrome.windows.getLastFocused({ populate: false });
  } catch {
    lastFocused = undefined;
  }

  if (existingTabs.length > 0) {
    const preferred =
      existingTabs.find(t => windowId !== undefined && t.windowId === windowId) ??
      existingTabs.find(t => lastFocused?.id !== undefined && t.windowId === lastFocused.id) ??
      existingTabs.find(t => t.active) ??
      existingTabs[0];

    const duplicateIds = existingTabs
      .filter(t => t.id !== undefined && t.id !== preferred.id && !t.pinned)
      .map(t => t.id!);
    if (duplicateIds.length > 0) {
      await closeTabsBatch(duplicateIds);
    }
    if (active) {
      await focusTabAndWindow(preferred);
    }
    return;
  }

  const settings = await storage.getSettings();
  const pinned = getSettingOrDefault(settings, 'pinned') === 'true';
  const createProps: chrome.tabs.CreateProperties = {
    url: intaboxUrl,
    active,
    ...(pinned ? { pinned: true, index: 0 } : {}),
  };

  if (windowId !== undefined) {
    createProps.windowId = windowId;
    await chrome.tabs.create(createProps);
    return;
  }

  let targetWindow = lastFocused;
  if (targetWindow?.incognito) {
    const allWindows = await chrome.windows.getAll({ populate: false });
    targetWindow = allWindows.find(w => !w.incognito);
  }

  if (targetWindow?.id !== undefined) {
    createProps.windowId = targetWindow.id;
    await chrome.tabs.create(createProps);
    return;
  }

  const createdWin = await chrome.windows.create({ focused: active });
  if (createdWin?.id !== undefined) {
    const lastTrigger = await getSessionValue<number>('lastCreateNewWindowTrigger');
    const now = Date.now();
    if (!lastTrigger || now - lastTrigger >= 5000) {
      await setSessionValue('lastCreateNewWindowTrigger', now);
      await openIntaboxPage(background, createdWin.id);
    }
  }
}

async function closeSavedBrowserTabs(tabsToClose: chrome.tabs.Tab[], focusIntabox: boolean): Promise<void> {
  if (tabsToClose.length === 0) return;

  const primaryWindowId = (tabsToClose.find(t => !t.pinned) ?? tabsToClose[0]).windowId;
  const allWindows = await chrome.windows.getAll({ populate: true });
  const sourceWindow = allWindows.find(w => w.id === primaryWindowId);
  const isIncognito = Boolean(sourceWindow?.incognito);

  const closingIdSet = new Set(tabsToClose.map(t => t.id).filter((id): id is number => id !== undefined));
  const remainingInWindow = (sourceWindow?.tabs ?? []).filter(t => t.id !== undefined && !closingIdSet.has(t.id));
  const otherNormalWindows = allWindows.filter(w => !w.incognito && w.id !== primaryWindowId);

  if (otherNormalWindows.length > 0) {
    if (remainingInWindow.length === 0) {
      if (focusIntabox) {
        await openIntaboxPage(false, otherNormalWindows[0].id);
      } else if (otherNormalWindows[0].tabs?.[0]) {
        await focusTabAndWindow(otherNormalWindows[0].tabs[0]);
      }
      await closeWindowSafe(primaryWindowId);
      return;
    }

    if (focusIntabox) {
      const targetWinId = isIncognito ? otherNormalWindows[0].id : primaryWindowId;
      await openIntaboxPage(false, targetWinId);
    }
    await closeTabsBatch([...closingIdSet]);
    return;
  }

  if (focusIntabox) {
    await openIntaboxPage(false, isIncognito ? undefined : primaryWindowId);
  }
  await closeTabsBatch([...closingIdSet]);
}

async function buildTabGroupsFromBrowserTabs(
  browserTabs: chrome.tabs.Tab[],
  ignoreExcludedDomains: boolean,
  settings: Settings,
): Promise<{ createdGroups: TabGroup[]; tabsToClose: chrome.tabs.Tab[] }> {
  if (browserTabs.length === 0) return { createdGroups: [], tabsToClose: [] };

  const sortedTabs = [...browserTabs].sort((a, b) => a.index - b.index);
  const windowId = sortedTabs[0].windowId;

  let browserTabGroups: chrome.tabGroups.TabGroup[] = [];
  if (chrome.tabGroups) {
    try {
      browserTabGroups = await chrome.tabGroups.query({ windowId });
    } catch {
      browserTabGroups = [];
    }
  }

  const groupMap = new Map<number, TabGroup>();
  const createdGroups: TabGroup[] = [];
  const tabsToClose: chrome.tabs.Tab[] = [];
  const seenUrlsInBatch = new Set<string>();
  let timestamp = Date.now();

  for (const tab of sortedTabs) {
    const rawUrl = tab.url || tab.pendingUrl || '';
    const normalized = normalizeUrl(rawUrl);

    if (ignoreExcludedDomains && isDomainExcluded(extractHost(normalized), settings)) {
      continue;
    }
    if (shouldIgnoreBrowserTab(tab, normalized, settings)) {
      continue;
    }

    tabsToClose.push(tab);

    if (shouldSkipSavingUrl(normalized, settings) || seenUrlsInBatch.has(normalized)) {
      continue;
    }
    seenUrlsInBatch.add(normalized);

    const groupKey = tab.groupId ?? -1;
    let group = groupMap.get(groupKey);
    if (!group) {
      const matchedChromeGroup =
        chrome.tabGroups && groupKey !== chrome.tabGroups.TAB_GROUP_ID_NONE
          ? browserTabGroups.find(g => g.id === groupKey)
          : undefined;

      group = {
        id: createId(),
        tabsMeta: [],
        createDate: timestamp--,
        ...(matchedChromeGroup
          ? {
              groupType: 'tabGroup' as const,
              color: matchedChromeGroup.color,
              label: matchedChromeGroup.title,
            }
          : {}),
      };
      groupMap.set(groupKey, group);
      createdGroups.push(group);
    }

    const favIconUrl = isFirefoxExtension() ? sanitizeFaviconUrl(tab.favIconUrl) : undefined;
    group.tabsMeta.push({
      id: createId(),
      url: normalized,
      title: sanitizeTitle(tab.title),
      ...(favIconUrl ? { favIconUrl } : {}),
      ...(tab.pinned ? { pinned: true } : {}),
    });
  }

  return {
    createdGroups: createdGroups.filter(g => g.tabsMeta.length > 0),
    tabsToClose,
  };
}

async function commitCreatedGroups(groups: TabGroup[], targetGroupId?: string): Promise<void> {
  if (groups.length === 0) return;

  const mutation = await storage.stateMutex.run(async () => {
    const state = await storage.getState();

    if (targetGroupId !== undefined) {
      const target = state.tabGroups.find(g => g.id === targetGroupId);
      if (target) {
        const newTabs = groups.flatMap(g => g.tabsMeta);
        target.tabsMeta.unshift(...newTabs);
        await storage.saveState(state);
        return {
          type: 'createTabs',
          tabGroupId: targetGroupId,
          newTabsMeta: newTabs,
        } satisfies StateMutation;
      }
    }

    const startIndex = getUnstarredInsertIndex(state.tabGroups);
    state.tabGroups.splice(startIndex, 0, ...groups);
    await storage.saveState(state);
    return {
      type: 'createTabGroups',
      tabGroups: groups,
      startIndex,
    } satisfies StateMutation;
  });

  await broadcastMutation(mutation);
  if (groups.some(g => Boolean(g.label))) {
    notifyContextMenus();
  }
}

async function addSingleTabMeta(tabMeta: TabMeta, targetGroupId?: string): Promise<void> {
  const normalized = normalizeUrl(tabMeta.url);
  if (isRestrictedUrl(normalized)) return;

  const entry: TabMeta = { ...tabMeta, url: normalized };

  const mutation = await storage.stateMutex.run(async () => {
    const state = await storage.getState();

    if (targetGroupId !== undefined) {
      const target = state.tabGroups.find(g => g.id === targetGroupId);
      if (target) {
        target.tabsMeta.unshift(entry);
        await storage.saveState(state);
        return {
          type: 'createTabs',
          tabGroupId: targetGroupId,
          newTabsMeta: [entry],
        } satisfies StateMutation;
      }
    }

    const existing = state.tabGroups.find(g => !g.starred && !g.locked);
    if (existing) {
      existing.tabsMeta.unshift(entry);
      await storage.saveState(state);
      return {
        type: 'createTabs',
        tabGroupId: existing.id,
        newTabsMeta: [entry],
      } satisfies StateMutation;
    }

    const newGroup: TabGroup = {
      id: createId(),
      tabsMeta: [entry],
      createDate: Date.now(),
    };
    const startIndex = getUnstarredInsertIndex(state.tabGroups);
    state.tabGroups.splice(startIndex, 0, newGroup);
    await storage.saveState(state);
    return {
      type: 'createTabGroups',
      tabGroups: [newGroup],
      startIndex,
    } satisfies StateMutation;
  });

  await broadcastMutation(mutation);
}

async function closeIntaboxIfEmpty(): Promise<void> {
  const settings = await storage.getSettings();
  if (getSettingOrDefault(settings, 'pinned') === 'true') return;

  const state = await storage.getState();
  const totalTabs = state.tabGroups.reduce((sum, g) => sum + g.tabsMeta.length, 0);
  if (totalTabs > 0) return;

  const openIntaboxTabs = await findOpenIntaboxTabs();
  const ids = openIntaboxTabs.map(t => t.id).filter((id): id is number => id !== undefined);
  await closeTabsBatch(ids);
}

async function restoreGroupTabsToBrowser(group: TabGroup, windowMode?: 'newWindow' | 'currentWindow'): Promise<void> {
  const fileAccessAllowed = await isFileSchemeAllowed();
  const usePlaceholder = !fileAccessAllowed;
  const isBrowserTabGroup = Boolean(chrome.tabGroups) && group.groupType === 'tabGroup';
  const shouldGroupInBrowser = isBrowserTabGroup || (Boolean(chrome.tabGroups) && Boolean(group.label));
  const restorableTabs = group.tabsMeta.filter(t => !isRestrictedUrl(t.url));
  if (restorableTabs.length === 0) return;

  const settings = await storage.getSettings();
  const effectiveWindowSetting = windowMode ?? getSettingOrDefault(settings, 'restoreWindow');
  const { tabs: currentWindowTabs } = await getTabsInWindow();
  const nonEmptyTabCount = currentWindowTabs.filter(
    t => !(t.pinned || isIntaboxPageUrl(t.url) || isNewTabUrl(t.url)),
  ).length;

  const useCurrentWindow =
    effectiveWindowSetting === 'currentWindow' ||
    (effectiveWindowSetting === 'newWindow' && windowMode !== 'newWindow' && nonEmptyTabCount === 0);

  const createdTabs: chrome.tabs.Tab[] = [];
  let targetWindowId: number | undefined;

  if (useCurrentWindow) {
    let currentWindow: chrome.windows.Window | undefined;
    try {
      currentWindow = await chrome.windows.getLastFocused({ populate: false });
    } catch {
      currentWindow = undefined;
    }
    targetWindowId = currentWindow?.id;

    const results = await Promise.allSettled(
      restorableTabs.map((tab, index) =>
        chrome.tabs.create({
          active: index === 0,
          url: toRestorableUrl(tab.url, usePlaceholder),
          pinned: !isBrowserTabGroup && Boolean(tab.pinned),
          ...(targetWindowId !== undefined ? { windowId: targetWindowId } : {}),
        }),
      ),
    );
    for (const res of results) {
      if (res.status === 'fulfilled') createdTabs.push(res.value);
    }
  } else {
    const firstUrl = toRestorableUrl(restorableTabs[0].url, usePlaceholder);
    const createdWin = await chrome.windows.create({ url: firstUrl });
    if (createdWin?.id !== undefined) {
      targetWindowId = createdWin.id;
      const winTabs = await chrome.tabs.query({ windowId: createdWin.id });
      const firstTab = winTabs[winTabs.length - 1];
      if (firstTab) {
        if (!isBrowserTabGroup && restorableTabs[0].pinned && firstTab.id !== undefined) {
          await chrome.tabs.update(firstTab.id, { pinned: true });
        }
        createdTabs.push(firstTab);
      }

      const restResults = await Promise.allSettled(
        restorableTabs.slice(1).map(tab =>
          chrome.tabs.create({
            active: false,
            url: toRestorableUrl(tab.url, usePlaceholder),
            pinned: !isBrowserTabGroup && Boolean(tab.pinned),
            windowId: createdWin.id,
          }),
        ),
      );
      for (const res of restResults) {
        if (res.status === 'fulfilled') createdTabs.push(res.value);
      }
    }
  }

  if (shouldGroupInBrowser && createdTabs.length > 0) {
    const resolvedWindowId = targetWindowId ?? createdTabs[0]?.windowId;
    const tabIds = createdTabs
      .filter(t => !t.pinned)
      .map(t => t.id)
      .filter((id): id is number => id !== undefined);
    if (tabIds.length > 0 && resolvedWindowId !== undefined) {
      let existingGroup: chrome.tabGroups.TabGroup | undefined;
      if (group.label) {
        try {
          const matchingGroups = await chrome.tabGroups.query({
            windowId: resolvedWindowId,
            title: group.label,
          });
          if (Array.isArray(matchingGroups) && matchingGroups.length > 0) {
            existingGroup = group.color
              ? (matchingGroups.find(g => g.color === group.color) ?? matchingGroups[0])
              : matchingGroups[0];
          }
        } catch {
          existingGroup = undefined;
        }
      }

      if (existingGroup) {
        await chrome.tabs.group({
          groupId: existingGroup.id,
          tabIds: tabIds as [number, ...number[]],
        });
      } else {
        const chromeGroupId = await chrome.tabs.group({
          createProperties: { windowId: resolvedWindowId },
          tabIds: tabIds as [number, ...number[]],
        });
        const updateOpts: chrome.tabGroups.UpdateProperties = {};
        if (group.color) updateOpts.color = group.color;
        if (group.label) updateOpts.title = group.label;
        if (Object.keys(updateOpts).length > 0) {
          await chrome.tabGroups.update(chromeGroupId, updateOpts);
        }
      }
    }
  }

  await closeIntaboxIfEmpty();
}

export const coreApi: CoreApi = {
  async corePing() {
    return { pong: EXTENSION_VERSION, buildId: BUILD_ID };
  },

  async getState(): Promise<ExtensionState> {
    return storage.getState();
  },

  async getSettings(): Promise<Settings> {
    return storage.getSettings();
  },

  async setSetting(key, value) {
    await storage.settingsMutex.run(async () => {
      const settings = await storage.getSettings();
      settings[key] = value;
      await storage.saveSettings(settings);
    });
  },

  async setSettings(nextSettings) {
    await storage.settingsMutex.run(async () => {
      await storage.saveSettings(nextSettings);
    });
  },

  async getSetting(key) {
    const settings = await storage.getSettings();
    return getSettingOrDefault(settings, key);
  },

  async openIntabox(background = false, windowId) {
    if (windowId !== undefined) {
      try {
        const win = await chrome.windows.get(windowId);
        if (win.incognito) windowId = undefined;
      } catch {
        windowId = undefined;
      }
    }
    await openIntaboxPage(background, windowId);
  },

  async sendAllTabsInCurrentWindow(targetGroupId, windowId) {
    const { tabs } = await getTabsInWindow(windowId);
    if (tabs.length === 0) return;

    const settings = await storage.getSettings();
    const { createdGroups, tabsToClose } = await buildTabGroupsFromBrowserTabs(tabs, true, settings);
    await commitCreatedGroups(createdGroups, targetGroupId);
    if (tabsToClose.length === 0) {
      await openIntaboxPage(false);
    } else {
      await closeSavedBrowserTabs(tabsToClose, true);
    }
  },

  async sendAllTabsInAllWindows(targetGroupId) {
    const windowsTabs = await getTabsGroupedByWindow(false);
    const settings = await storage.getSettings();
    const allGroups: TabGroup[] = [];
    const allTabsToClose: chrome.tabs.Tab[] = [];

    for (const winTabs of windowsTabs) {
      const { createdGroups, tabsToClose } = await buildTabGroupsFromBrowserTabs(winTabs, true, settings);
      allGroups.push(...createdGroups);
      allTabsToClose.push(...tabsToClose);
    }

    await commitCreatedGroups(allGroups, targetGroupId);
    if (allTabsToClose.length === 0) {
      await openIntaboxPage(false);
      return;
    }

    // Group closures per window using the first window as the focus anchor
    const byWindow = new Map<number, chrome.tabs.Tab[]>();
    for (const tab of allTabsToClose) {
      let arr = byWindow.get(tab.windowId);
      if (!arr) {
        arr = [];
        byWindow.set(tab.windowId, arr);
      }
      arr.push(tab);
    }

    let isFirst = true;
    for (const winTabs of byWindow.values()) {
      await closeSavedBrowserTabs(winTabs, isFirst);
      isFirst = false;
    }
  },

  async sendCurrentTab(targetGroupId, windowId) {
    const { activeTab } = await getTabsInWindow(windowId);
    if (!activeTab || isIntaboxPageUrl(activeTab.url) || activeTab.id === undefined) return;

    const rawUrl = activeTab.url || activeTab.pendingUrl || '';
    const favIconUrl = isFirefoxExtension() ? sanitizeFaviconUrl(activeTab.favIconUrl) : undefined;
    const tabMeta: TabMeta = {
      id: createId(),
      url: normalizeUrl(rawUrl),
      title: sanitizeTitle(activeTab.title),
      ...(favIconUrl ? { favIconUrl } : {}),
      ...(activeTab.pinned ? { pinned: true } : {}),
      ...(activeTab.incognito ? { incognito: true } : {}),
    };

    await addSingleTabMeta(tabMeta, targetGroupId);
    await closeTabsBatch([activeTab.id]);
  },

  async sendTabsExceptThis(targetGroupId, windowId) {
    const { tabs, activeTab } = await getTabsInWindow(windowId);
    if (!activeTab) return;
    const filtered = tabs.filter(t => t.groupId === activeTab.groupId && t.index !== activeTab.index);
    if (filtered.length === 0) return;

    const settings = await storage.getSettings();
    const { createdGroups, tabsToClose } = await buildTabGroupsFromBrowserTabs(filtered, true, settings);
    await commitCreatedGroups(createdGroups, targetGroupId);
    await closeSavedBrowserTabs(tabsToClose, false);
  },

  async sendTabsToTheLeft(targetGroupId, windowId) {
    const { tabs, activeTab } = await getTabsInWindow(windowId);
    if (!activeTab) return;
    const filtered = tabs.filter(t => t.groupId === activeTab.groupId && t.index < activeTab.index);
    if (filtered.length === 0) return;

    const settings = await storage.getSettings();
    const { createdGroups, tabsToClose } = await buildTabGroupsFromBrowserTabs(filtered, true, settings);
    await commitCreatedGroups(createdGroups, targetGroupId);
    await closeSavedBrowserTabs(tabsToClose, false);
  },

  async sendTabsToTheRight(targetGroupId, windowId) {
    const { tabs, activeTab } = await getTabsInWindow(windowId);
    if (!activeTab) return;
    const filtered = tabs.filter(t => t.groupId === activeTab.groupId && t.index > activeTab.index);
    if (filtered.length === 0) return;

    const settings = await storage.getSettings();
    const { createdGroups, tabsToClose } = await buildTabGroupsFromBrowserTabs(filtered, true, settings);
    await commitCreatedGroups(createdGroups, targetGroupId);
    await closeSavedBrowserTabs(tabsToClose, false);
  },

  async sendWebLink(url, title, targetGroupId) {
    const tabMeta: TabMeta = {
      id: createId(),
      url: normalizeUrl(url),
      title: sanitizeTitle(title),
    };
    await addSingleTabMeta(tabMeta, targetGroupId);
  },

  async restoreTab(tabGroupId, tabId, options: RestoreTabOptions) {
    if (options.removeFromGroup) {
      await coreApi.deleteTab(tabGroupId, tabId);
    }

    if (options.newWindow) {
      await chrome.windows.create({ url: options.url });
    } else {
      await coreApi.openTab(options.url, Boolean(options.pinned), false);
    }

    if (options.removeFromGroup) {
      await closeIntaboxIfEmpty();
    }
  },

  async deleteTab(tabGroupId, tabId) {
    let hadLabel = false;
    const mutation = await storage.stateMutex.run(async () => {
      const state = await storage.getState();
      const groupIndex = state.tabGroups.findIndex(g => g.id === tabGroupId);
      if (groupIndex === -1) return null;

      const group = state.tabGroups[groupIndex];
      const tabIndex = group.tabsMeta.findIndex(t => t.id === tabId);
      if (tabIndex === -1) return null;

      hadLabel = Boolean(group.label);
      const removedTab = structuredClone(group.tabsMeta[tabIndex]);
      const groupSnapshot: TabGroup = { ...group, tabsMeta: [] };

      await pushUndoDeleteAction({
        kind: 'delete',
        description: 'Tab deleted',
        entries: [
          {
            tabGroupId,
            groupSnapshot,
            groupIndex,
            removedTabs: [{ tabMeta: removedTab, index: tabIndex }],
          },
        ],
      });

      if (group.tabsMeta.length === 1) {
        state.tabGroups.splice(groupIndex, 1);
        await storage.saveState(state);
        return {
          type: 'deleteTabGroup',
          tabGroupId,
        } satisfies StateMutation;
      }

      group.tabsMeta.splice(tabIndex, 1);
      await storage.saveState(state);
      return {
        type: 'deleteTabs',
        tabGroupId,
        tabMetaIds: [tabId],
      } satisfies StateMutation;
    });

    if (mutation) {
      await broadcastMutation(mutation);
      if (mutation.type === 'deleteTabGroup' && hadLabel) {
        notifyContextMenus();
      }
    }
  },

  async restoreTabGroup(tabGroupId, options: RestoreGroupOptions) {
    const state = await storage.getState();
    const group = state.tabGroups.find(g => g.id === tabGroupId);
    if (!group) return;

    const groupSnapshot: TabGroup = {
      ...group,
      tabsMeta: [...group.tabsMeta],
    };

    if (options.deleteAfterRestore) {
      await coreApi.deleteTabGroup(tabGroupId);
    }
    await restoreGroupTabsToBrowser(groupSnapshot, options.windowMode);
  },

  async deleteTabGroup(tabGroupId) {
    let hadLabel = false;
    const deleted = await storage.stateMutex.run(async () => {
      const state = await storage.getState();
      const idx = state.tabGroups.findIndex(g => g.id === tabGroupId);
      if (idx === -1) return false;
      const group = state.tabGroups[idx];
      hadLabel = Boolean(group.label);
      const count = group.tabsMeta.length;
      if (count > 0) {
        await pushUndoDeleteAction({
          kind: 'delete',
          description: count === 1 ? 'Tab deleted' : `${count} tabs deleted`,
          entries: [
            {
              tabGroupId,
              groupSnapshot: { ...group, tabsMeta: [] },
              groupIndex: idx,
              removedTabs: group.tabsMeta.map((tabMeta, index) => ({
                tabMeta: structuredClone(tabMeta),
                index,
              })),
            },
          ],
        });
      }
      state.tabGroups.splice(idx, 1);
      await storage.saveState(state);
      return true;
    });

    if (deleted) {
      await broadcastMutation({ type: 'deleteTabGroup', tabGroupId });
      if (hadLabel) {
        notifyContextMenus();
      }
    }
  },

  async deleteSelectedTabs(selection: TabSelectionGroup[]) {
    const selectionMap = new Map(selection.map(s => [s.tabGroupId, new Set(s.tabIds)]));
    let deletedCount = 0;
    let skippedLockedCount = 0;
    let removedNamedGroup = false;

    const syncedGroups = await storage.stateMutex.run(async () => {
      const state = await storage.getState();
      const undoEntries: DeletedTabEntry[] = [];

      for (let groupIndex = 0; groupIndex < state.tabGroups.length; groupIndex++) {
        const group = state.tabGroups[groupIndex];
        const selectedIds = selectionMap.get(group.id);
        if (!selectedIds || selectedIds.size === 0) continue;

        if (group.locked) {
          skippedLockedCount += group.tabsMeta.filter(t => selectedIds.has(t.id)).length;
          continue;
        }

        const removedTabs: Array<{ tabMeta: TabMeta; index: number }> = [];
        const remainingTabs: TabMeta[] = [];
        group.tabsMeta.forEach((tab, index) => {
          if (selectedIds.has(tab.id)) {
            removedTabs.push({ tabMeta: structuredClone(tab), index });
          } else {
            remainingTabs.push(tab);
          }
        });

        if (removedTabs.length === 0) continue;

        undoEntries.push({
          tabGroupId: group.id,
          groupSnapshot: { ...group, tabsMeta: [] },
          groupIndex,
          removedTabs,
        });

        group.tabsMeta = remainingTabs;
        deletedCount += removedTabs.length;

        if (group.tabsMeta.length === 0 && group.label) {
          removedNamedGroup = true;
        }
      }

      if (deletedCount === 0) return null;

      await pushUndoDeleteAction({
        kind: 'delete',
        description: deletedCount === 1 ? 'Tab deleted' : `${deletedCount} tabs deleted`,
        entries: undoEntries,
      });

      await storage.saveState(state);
      return state.tabGroups;
    });

    if (syncedGroups) {
      await broadcastMutation({ type: 'syncState', tabGroups: syncedGroups });
      if (removedNamedGroup) {
        notifyContextMenus();
      }
    }

    return { deletedCount, skippedLockedCount };
  },

  async undo(): Promise<UndoResult> {
    let restoredNamedGroup = false;
    const result = await storage.stateMutex.run(async () => {
      const stack = await getUndoStack();
      const action = stack.pop();
      if (!action) {
        return null;
      }

      const state = await storage.getState();
      for (const entry of action.entries) {
        const existingGroup = state.tabGroups.find(g => g.id === entry.tabGroupId);
        if (existingGroup) {
          const existingIds = new Set(existingGroup.tabsMeta.map(t => t.id));
          const sortedTabs = [...entry.removedTabs].sort((a, b) => a.index - b.index);
          for (const { tabMeta, index } of sortedTabs) {
            if (existingIds.has(tabMeta.id)) continue;
            const insertAt = Math.max(0, Math.min(index, existingGroup.tabsMeta.length));
            existingGroup.tabsMeta.splice(insertAt, 0, structuredClone(tabMeta));
            existingIds.add(tabMeta.id);
          }
        } else {
          const restoredGroup: TabGroup = {
            ...structuredClone(entry.groupSnapshot),
            tabsMeta: [...entry.removedTabs]
              .sort((a, b) => a.index - b.index)
              .map(r => structuredClone(r.tabMeta)),
          };
          const insertGroupAt = Math.max(0, Math.min(entry.groupIndex, state.tabGroups.length));
          state.tabGroups.splice(insertGroupAt, 0, restoredGroup);
          if (restoredGroup.label) {
            restoredNamedGroup = true;
          }
        }
      }

      await saveUndoStack(stack);
      await storage.saveState(state);
      return {
        description: action.description,
        tabGroups: state.tabGroups,
      };
    });

    if (!result) {
      return { undone: false };
    }

    await broadcastMutation({ type: 'syncState', tabGroups: result.tabGroups });
    if (restoredNamedGroup) {
      notifyContextMenus();
    }
    return { undone: true, description: result.description };
  },

  async restoreSelectedTabs(selection: TabSelectionGroup[], options: RestoreSelectedOptions) {
    const selectionMap = new Map(selection.map(s => [s.tabGroupId, new Set(s.tabIds)]));
    const tabsToRestore: TabMeta[] = [];
    const sourceGroups = new Set<TabGroup>();
    let removedNamedGroup = false;

    const syncedGroups = await storage.stateMutex.run(async () => {
      const state = await storage.getState();
      let modified = false;

      for (const group of state.tabGroups) {
        const selectedIds = selectionMap.get(group.id);
        if (!selectedIds || selectedIds.size === 0) continue;

        let matchedInGroup = false;
        for (const tab of group.tabsMeta) {
          if (selectedIds.has(tab.id)) {
            tabsToRestore.push(tab);
            matchedInGroup = true;
          }
        }
        if (matchedInGroup) {
          sourceGroups.add(group);
        }

        if (options.removeFromGroups && !group.locked) {
          const beforeLen = group.tabsMeta.length;
          group.tabsMeta = group.tabsMeta.filter(t => !selectedIds.has(t.id));
          if (group.tabsMeta.length !== beforeLen) {
            modified = true;
            if (group.tabsMeta.length === 0 && group.label) {
              removedNamedGroup = true;
            }
          }
        }
      }

      if (!modified) return null;

      await storage.saveState(state);
      return state.tabGroups;
    });

    if (syncedGroups) {
      await broadcastMutation({ type: 'syncState', tabGroups: syncedGroups });
      if (removedNamedGroup) {
        notifyContextMenus();
      }
    }

    if (tabsToRestore.length > 0) {
      const singleSourceGroup = sourceGroups.size === 1 ? Array.from(sourceGroups)[0] : undefined;
      const syntheticGroup: TabGroup = {
        id: createId(),
        tabsMeta: tabsToRestore,
        createDate: Date.now(),
        ...(singleSourceGroup?.label ? { label: singleSourceGroup.label } : {}),
        ...(singleSourceGroup?.groupType ? { groupType: singleSourceGroup.groupType } : {}),
        ...(singleSourceGroup?.color ? { color: singleSourceGroup.color } : {}),
      };
      await restoreGroupTabsToBrowser(syntheticGroup, options.windowMode);
    }
  },

  async groupSelectedTabs(selection: TabSelectionGroup[]) {
    const selectionMap = new Map(selection.map(s => [s.tabGroupId, new Set(s.tabIds)]));
    let createdGroupId: string | null = null;
    let removedNamedGroup = false;

    const syncedGroups = await storage.stateMutex.run(async () => {
      const state = await storage.getState();
      const extractedTabs: TabMeta[] = [];

      for (const group of state.tabGroups) {
        const selectedIds = selectionMap.get(group.id);
        if (!selectedIds || selectedIds.size === 0 || group.locked) continue;

        const kept: TabMeta[] = [];
        for (const tab of group.tabsMeta) {
          if (selectedIds.has(tab.id)) {
            extractedTabs.push(tab);
          } else {
            kept.push(tab);
          }
        }

        if (kept.length !== group.tabsMeta.length) {
          group.tabsMeta = kept;
          if (kept.length === 0 && group.label) {
            removedNamedGroup = true;
          }
        }
      }

      if (extractedTabs.length === 0) return null;

      const newGroup: TabGroup = {
        id: createId(),
        tabsMeta: extractedTabs,
        createDate: Date.now(),
      };
      createdGroupId = newGroup.id;

      // Remove emptied groups first, then insert new group at unstarred index
      state.tabGroups = state.tabGroups.filter(g => g.tabsMeta.length > 0);
      const startIndex = getUnstarredInsertIndex(state.tabGroups);
      state.tabGroups.splice(startIndex, 0, newGroup);

      await storage.saveState(state, { skipUrlIndexRebuild: true });
      return state.tabGroups;
    });

    if (syncedGroups) {
      await broadcastMutation({ type: 'syncState', tabGroups: syncedGroups });
      if (removedNamedGroup) {
        notifyContextMenus();
      }
    }

    return createdGroupId;
  },

  async mergeTabsIntoGroup(selection: TabSelectionGroup[], targetGroupId: string, targetTabId?: string) {
    const selectionMap = new Map(selection.map(s => [s.tabGroupId, new Set(s.tabIds)]));
    let movedCount = 0;
    let skippedLockedCount = 0;
    let removedNamedGroup = false;

    const syncedGroups = await storage.stateMutex.run(async () => {
      const state = await storage.getState();
      const targetGroup = state.tabGroups.find(g => g.id === targetGroupId);
      if (!targetGroup) return null;

      if (targetGroup.locked) {
        for (const group of state.tabGroups) {
          const selectedIds = selectionMap.get(group.id);
          if (!selectedIds || selectedIds.size === 0) continue;
          skippedLockedCount += group.tabsMeta.filter(t => selectedIds.has(t.id)).length;
        }
        return null;
      }

      let anchorTabId: string | undefined;
      if (targetTabId !== undefined) {
        const targetIdx = targetGroup.tabsMeta.findIndex(t => t.id === targetTabId);
        if (targetIdx !== -1) {
          const targetSelectedIds = selectionMap.get(targetGroupId);
          for (let i = targetIdx; i < targetGroup.tabsMeta.length; i++) {
            const candidateId = targetGroup.tabsMeta[i].id;
            if (!targetSelectedIds?.has(candidateId)) {
              anchorTabId = candidateId;
              break;
            }
          }
        }
      }

      const extractedTabs: TabMeta[] = [];
      for (const group of state.tabGroups) {
        const selectedIds = selectionMap.get(group.id);
        if (!selectedIds || selectedIds.size === 0) continue;

        if (group.locked) {
          skippedLockedCount += group.tabsMeta.filter(t => selectedIds.has(t.id)).length;
          continue;
        }

        const kept: TabMeta[] = [];
        for (const tab of group.tabsMeta) {
          if (selectedIds.has(tab.id)) {
            extractedTabs.push(tab);
            movedCount++;
          } else {
            kept.push(tab);
          }
        }

        if (kept.length !== group.tabsMeta.length) {
          group.tabsMeta = kept;
          if (group.id !== targetGroupId && kept.length === 0 && group.label) {
            removedNamedGroup = true;
          }
        }
      }

      if (extractedTabs.length === 0) return null;

      if (targetTabId !== undefined && anchorTabId !== undefined) {
        const insertIdx = targetGroup.tabsMeta.findIndex(t => t.id === anchorTabId);
        if (insertIdx !== -1) {
          targetGroup.tabsMeta.splice(insertIdx, 0, ...extractedTabs);
        } else {
          targetGroup.tabsMeta.push(...extractedTabs);
        }
      } else {
        targetGroup.tabsMeta.push(...extractedTabs);
      }

      state.tabGroups = state.tabGroups.filter(g => g.tabsMeta.length > 0);
      await storage.saveState(state, { skipUrlIndexRebuild: true });
      return state.tabGroups;
    });

    if (syncedGroups) {
      await broadcastMutation({ type: 'syncState', tabGroups: syncedGroups });
      if (removedNamedGroup) {
        notifyContextMenus();
      }
    }

    return { movedCount, skippedLockedCount };
  },

  async updateTabGroup(tabGroupId, patch: TabGroupUpdatePatch) {
    let labelChanged = false;
    const mutation = await storage.stateMutex.run(async () => {
      const state = await storage.getState();
      const group = state.tabGroups.find(g => g.id === tabGroupId);
      if (!group) return null;

      const mutationMsg: Extract<StateMutation, { type: 'updateTabGroup' }> = {
        type: 'updateTabGroup',
        tabGroupId,
      };

      if (Object.hasOwn(patch, 'label')) {
        group.label = patch.label;
        mutationMsg.hasLabel = true;
        mutationMsg.label = patch.label;
        labelChanged = true;
      }
      if (Object.hasOwn(patch, 'locked')) {
        group.locked = patch.locked;
        mutationMsg.locked = patch.locked;
      }
      if (Object.hasOwn(patch, 'groupType')) {
        group.groupType = patch.groupType;
        mutationMsg.groupType = patch.groupType;
      }
      if (Object.hasOwn(patch, 'starred')) {
        group.starred = patch.starred;
        group.starredDate = patch.starredDate;
        mutationMsg.starred = patch.starred;
        mutationMsg.starredDate = patch.starredDate;
        state.tabGroups.sort(compareTabGroups);
        mutationMsg.newIndex = state.tabGroups.findIndex(g => g.id === tabGroupId);
      }

      await storage.saveState(state, { skipUrlIndexRebuild: true });
      return mutationMsg;
    });

    if (mutation) {
      await broadcastMutation(mutation);
      if (labelChanged) {
        notifyContextMenus();
      }
    }
  },

  async reorderTabGroup(tabGroupId, targetGroupId, position) {
    if (tabGroupId === targetGroupId) return;
    let hasLabel = false;
    const mutation = await storage.stateMutex.run(async () => {
      const state = await storage.getState();
      const fromIdx = state.tabGroups.findIndex(g => g.id === tabGroupId);
      if (fromIdx === -1) return null;

      const movingGroup = state.tabGroups[fromIdx];
      if (movingGroup.locked) return null;

      if (!state.tabGroups.some(g => g.id === targetGroupId)) return null;

      const [moved] = state.tabGroups.splice(fromIdx, 1);
      const targetIdx = state.tabGroups.findIndex(g => g.id === targetGroupId);
      const newIndex = position === 'before' ? targetIdx : targetIdx + 1;

      if (newIndex === fromIdx) {
        state.tabGroups.splice(fromIdx, 0, moved);
        return null;
      }

      state.tabGroups.splice(newIndex, 0, moved);
      hasLabel = Boolean(moved.label);
      await storage.saveState(state, { skipUrlIndexRebuild: true });
      return {
        type: 'reorderTabGroup',
        tabGroupId,
        newIndex,
      } satisfies StateMutation;
    });

    if (mutation) {
      await broadcastMutation(mutation);
      if (hasLabel) {
        notifyContextMenus();
      }
    }
  },

  async reorderTab(tabGroupId, tabId, targetTabId) {
    const mutation = await storage.stateMutex.run(async () => {
      const state = await storage.getState();
      const group = state.tabGroups.find(g => g.id === tabGroupId);
      if (!group) return null;

      const fromIdx = group.tabsMeta.findIndex(t => t.id === tabId);
      if (fromIdx === -1) return null;

      const [moved] = group.tabsMeta.splice(fromIdx, 1);
      const newIndex =
        targetTabId !== undefined ? group.tabsMeta.findIndex(t => t.id === targetTabId) : group.tabsMeta.length;
      const clampedIndex = newIndex === -1 ? group.tabsMeta.length : Math.max(0, newIndex);
      group.tabsMeta.splice(clampedIndex, 0, moved);

      await storage.saveState(state, { skipUrlIndexRebuild: true });
      return {
        type: 'reorderTab',
        tabGroupId,
        tabMetaId: tabId,
        newIndex: clampedIndex,
      } satisfies StateMutation;
    });

    if (mutation) {
      await broadcastMutation(mutation);
    }
  },

  async moveTabBetweenGroups(sourceGroupId, targetGroupId, tabId, targetTabId) {
    let deletedSourceLabel = false;
    const mutation = await storage.stateMutex.run(async () => {
      const state = await storage.getState();
      const sourceGroupIdx = state.tabGroups.findIndex(g => g.id === sourceGroupId);
      const targetGroup = state.tabGroups.find(g => g.id === targetGroupId);
      if (sourceGroupIdx === -1 || !targetGroup) return null;

      const sourceGroup = state.tabGroups[sourceGroupIdx];
      const tabIdx = sourceGroup.tabsMeta.findIndex(t => t.id === tabId);
      if (tabIdx === -1) return null;

      const [movedTab] = sourceGroup.tabsMeta.splice(tabIdx, 1);
      const targetTabIdx =
        targetTabId !== undefined ? targetGroup.tabsMeta.findIndex(t => t.id === targetTabId) : targetGroup.tabsMeta.length;
      const clampedIdx = targetTabIdx === -1 ? targetGroup.tabsMeta.length : Math.max(0, targetTabIdx);
      targetGroup.tabsMeta.splice(clampedIdx, 0, movedTab);

      let deletedSourceTabGroupId: string | undefined;
      if (sourceGroup.tabsMeta.length === 0) {
        deletedSourceTabGroupId = sourceGroup.id;
        deletedSourceLabel = Boolean(sourceGroup.label);
        state.tabGroups.splice(sourceGroupIdx, 1);
      }

      await storage.saveState(state, { skipUrlIndexRebuild: true });
      return {
        type: 'moveTabBetweenTabGroups',
        tabMetaId: tabId,
        sourceTabGroupId: sourceGroupId,
        targetTabGroupId: targetGroupId,
        targetTabGroupTabIndex: clampedIdx,
        deletedSourceTabGroupId,
      } satisfies StateMutation;
    });

    if (mutation) {
      await broadcastMutation(mutation);
      if (deletedSourceLabel) {
        notifyContextMenus();
      }
    }
  },

  async importUrls(rawText: string) {
    const lines = rawText.split(/\r?\n/);
    let timestamp = Date.now();
    const makeGroup = (): TabGroup => ({
      id: createId(),
      tabsMeta: [],
      createDate: timestamp--,
    });

    let currentGroup = makeGroup();
    const parsedGroups: TabGroup[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        if (currentGroup.tabsMeta.length > 0) {
          parsedGroups.push(currentGroup);
          currentGroup = makeGroup();
        }
        continue;
      }

      const headerMatch = /^#\s+(.+)$/.exec(line);
      if (headerMatch) {
        if (currentGroup.tabsMeta.length > 0) {
          parsedGroups.push(currentGroup);
          currentGroup = makeGroup();
        }
        const label = sanitizeTitle(headerMatch[1].trim());
        if (label) {
          currentGroup.label = label;
        }
        continue;
      }

      const sepIdx = line.indexOf(' | ');
      const url = normalizeUrl(sepIdx !== -1 ? line.slice(0, sepIdx).trim() : line);
      const title = sepIdx !== -1 ? line.slice(sepIdx + 3) : extractHost(url);
      currentGroup.tabsMeta.push({
        id: createId(),
        url,
        title: sanitizeTitle(title),
      });
    }

    if (currentGroup.tabsMeta.length > 0) {
      parsedGroups.push(currentGroup);
    }

    await commitCreatedGroups(parsedGroups);
  },

  async openTab(url, pinned = false, active = true) {
    const createProps: chrome.tabs.CreateProperties = {
      url,
      pinned,
      active,
    };
    if (chrome.windows) {
      try {
        const lastFocused = await chrome.windows.getLastFocused({ populate: false });
        if (lastFocused?.id !== undefined) {
          createProps.windowId = lastFocused.id;
        }
      } catch {
        // Fallback without windowId
      }
    }
    await chrome.tabs.create(createProps);
  },

  async openExtensionPage(page) {
    const targetUrl = chrome.runtime.getURL(page);
    const allTabs = await getAllTabs();
    const matches = allTabs.filter(t => t.url === targetUrl || t.pendingUrl === targetUrl);

    if (matches.length > 0) {
      const primary = matches[0];
      const extraIds = matches
        .slice(1)
        .map(t => t.id)
        .filter((id): id is number => id !== undefined);
      if (extraIds.length > 0) {
        await closeTabsBatch(extraIds);
      }
      await focusTabAndWindow(primary);
      return;
    }

    await coreApi.openTab(targetUrl, false, true);
  },

  async deduplicateIntaboxTab(currentTabId) {
    const allIntaboxTabs = await findOpenIntaboxTabs();
    const others = allIntaboxTabs.filter(t => t.id !== undefined && t.id !== currentTabId);
    if (others.length === 0) {
      await setTrackedIntaboxTabId(currentTabId);
      return false;
    }

    const keeper = others[0];
    const extras = others.slice(1).map(t => t.id!);
    if (extras.length > 0) {
      await closeTabsBatch(extras);
    }

    await focusTabAndWindow(keeper);
    await setTrackedIntaboxTabId(keeper.id);
    await closeTabsBatch([currentTabId]);
    return true;
  },

  async excludeDomain(domain) {
    await storage.settingsMutex.run(async () => {
      const settings = await storage.getSettings();
      const list = settings.excludedDomains ?? [];
      if (!list.includes(domain)) {
        list.push(domain);
        settings.excludedDomains = list;
        await storage.saveSettings(settings);
      }
    });
    notifyContextMenus();
  },

  async unexcludeDomain(domain) {
    await storage.settingsMutex.run(async () => {
      const settings = await storage.getSettings();
      if (!settings.excludedDomains) return;
      settings.excludedDomains = settings.excludedDomains.filter(d => d !== domain);
      await storage.saveSettings(settings);
    });
    notifyContextMenus();
  },
};
