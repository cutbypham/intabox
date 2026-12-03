import { getIntaboxPageUrl, isIntaboxPageUrl } from '@/shared/url.ts';
import { getSessionValue, removeSessionValue, setSessionValue } from './storage.ts';

let cachedIntaboxTabId: { value: number | undefined } | null = null;

export async function getTrackedIntaboxTabId(): Promise<number | undefined> {
  if (cachedIntaboxTabId) return cachedIntaboxTabId.value;
  const stored = await getSessionValue<number>('intaboxTabId');
  cachedIntaboxTabId = { value: stored };
  return stored;
}

export async function setTrackedIntaboxTabId(tabId: number | undefined): Promise<void> {
  cachedIntaboxTabId = { value: tabId };
  if (tabId === undefined) {
    await removeSessionValue('intaboxTabId');
  } else {
    await setSessionValue('intaboxTabId', tabId);
  }
}

export async function getAllTabs(): Promise<chrome.tabs.Tab[]> {
  return chrome.tabs.query({});
}

export async function getTabsInWindow(windowId?: number): Promise<{
  tabs: chrome.tabs.Tab[];
  activeTab: chrome.tabs.Tab | undefined;
}> {
  let targetWindowId = windowId;
  if (targetWindowId === undefined && chrome.windows) {
    try {
      const lastFocused = await chrome.windows.getLastFocused({ populate: false });
      targetWindowId = lastFocused?.id;
    } catch {
      return { tabs: [], activeTab: undefined };
    }
  }

  const tabs = await chrome.tabs.query(targetWindowId !== undefined ? { windowId: targetWindowId } : {});
  const activeTab = tabs.find(t => t.active);
  return { tabs, activeTab };
}

export async function getActiveTabInCurrentWindow(): Promise<chrome.tabs.Tab | undefined> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
}

export async function getTabsGroupedByWindow(excludeFocusedWindow: boolean): Promise<chrome.tabs.Tab[][]> {
  let focusedWindowId: number | undefined;
  if (excludeFocusedWindow && chrome.windows) {
    try {
      const focused = await chrome.windows.getLastFocused({ populate: false });
      focusedWindowId = focused?.id;
    } catch {
      focusedWindowId = undefined;
    }
  }

  const allTabs = await getAllTabs();
  const byWindow = new Map<number, chrome.tabs.Tab[]>();
  for (const tab of allTabs) {
    if (excludeFocusedWindow && focusedWindowId !== undefined && tab.windowId === focusedWindowId) {
      continue;
    }
    let list = byWindow.get(tab.windowId);
    if (!list) {
      list = [];
      byWindow.set(tab.windowId, list);
    }
    list.push(tab);
  }
  return Array.from(byWindow.values());
}

export async function focusTabAndWindow(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id !== undefined) {
    await chrome.tabs.update(tab.id, { active: true });
  }
  if (chrome.windows && tab.windowId !== undefined) {
    await chrome.windows.update(tab.windowId, { focused: true });
  }
}

export async function closeTabsBatch(tabIds: number[]): Promise<void> {
  if (tabIds.length === 0) return;
  try {
    await chrome.tabs.remove(tabIds);
  } catch {
    await Promise.allSettled(tabIds.map(id => chrome.tabs.remove(id)));
  }
}

export async function closeWindowSafe(windowId: number): Promise<void> {
  try {
    await chrome.windows.remove(windowId);
  } catch {
    // Window may already be closed
  }
}

export async function findOpenIntaboxTabs(): Promise<chrome.tabs.Tab[]> {
  const prefix = getIntaboxPageUrl();
  const tabs = await getAllTabs();
  return tabs.filter(tab => [tab.url, tab.pendingUrl].some(url => isIntaboxPageUrl(url) || url?.startsWith(prefix)));
}

export async function isFileSchemeAllowed(): Promise<boolean> {
  try {
    return await chrome.extension.isAllowedFileSchemeAccess();
  } catch {
    return false;
  }
}
