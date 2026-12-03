import { EXTENSION_VERSION, getSettingOrDefault } from '@/shared/constants.ts';
import type { CoreMethodName, RpcRequest } from '@/shared/types.ts';
import { isIntaboxPageUrl } from '@/shared/url.ts';
import {
  handleContextMenuClick,
  rebuildContextMenus,
  scheduleContextMenuRefresh,
} from './contextMenus.ts';
import { coreApi, setContextMenuRefreshHook } from './core.ts';
import { clearSessionStore, getSessionValue, setSessionValue, storage } from './storage.ts';
import { closeTabsBatch, findOpenIntaboxTabs, getTrackedIntaboxTabId, setTrackedIntaboxTabId } from './tabs.ts';

setContextMenuRefreshHook(() => {
  void rebuildContextMenus();
});

let startupPromise: Promise<void> | null = null;

async function handleStartup(): Promise<void> {
  await storage.ensureHydrated();
  await clearSessionStore();

  const [lastSeenVersion, settings, state] = await Promise.all([
    storage.getLastSeenVersion(),
    storage.getSettings(),
    storage.getState(),
  ]);

  if (lastSeenVersion !== EXTENSION_VERSION) {
    await storage.setLastSeenVersion(EXTENSION_VERSION);
    const savedTabState = settings.intaboxTabState;
    const windows = await chrome.windows.getAll({ populate: false });
    if (
      windows.some(w => !w.incognito) &&
      savedTabState?.windowId !== undefined &&
      Date.now() - (savedTabState.updateDate ?? 0) < 60_000
    ) {
      const existing = await findOpenIntaboxTabs();
      const ids = existing.map(t => t.id).filter((id): id is number => id !== undefined);
      await closeTabsBatch(ids);

      if (windows.some(w => !w.incognito && w.id === savedTabState.windowId)) {
        await chrome.tabs.create({
          windowId: savedTabState.windowId,
          index: savedTabState.index,
          url: chrome.runtime.getURL('intabox.html'),
          active: Boolean(savedTabState.active),
          pinned: Boolean(savedTabState.pinned),
        });
      }
    }
    await coreApi.setSetting('intaboxTabState', {});
    return;
  }

  const totalSaved = state.tabGroups.reduce((sum, g) => sum + g.tabsMeta.length, 0);
  if (totalSaved > 0 && getSettingOrDefault(settings, 'startupLaunch') === 'displayIntabox') {
    const windows = await chrome.windows.getAll({ populate: false });
    if (windows.some(w => !w.incognito)) {
      await coreApi.openIntabox(true);
    } else {
      const onCreated = async () => {
        if (await getSessionValue<string>('openIntaboxOnStartTriggered')) return;
        const allWins = await chrome.windows.getAll({ populate: false });
        if (allWins.some(w => !w.incognito)) {
          await setSessionValue('openIntaboxOnStartTriggered', 'true');
          chrome.windows.onCreated.removeListener(onCreated);
          await coreApi.openIntabox(true);
        }
      };
      chrome.windows.onCreated.addListener(onCreated);
    }
  }
}

function runStartupOnce(): Promise<void> {
  if (!startupPromise) {
    startupPromise = handleStartup().catch(err => {
      console.error('Intabox startup error:', err);
    });
  }
  return startupPromise;
}

// Register all MV3 event listeners synchronously at top level
chrome.runtime.onInstalled.addListener(() => {
  void (async () => {
    await runStartupOnce();
    await rebuildContextMenus();
    const openTabs = await findOpenIntaboxTabs();
    await Promise.allSettled(
      openTabs.filter(t => t.id !== undefined).map(t => chrome.tabs.reload(t.id!)),
    );
  })();
});

chrome.runtime.onStartup.addListener(() => {
  void runStartupOnce();
});

chrome.runtime.onUpdateAvailable?.addListener(() => {
  void (async () => {
    try {
      const openTabs = await findOpenIntaboxTabs();
      const t = openTabs[0];
      await coreApi.setSetting(
        'intaboxTabState',
        t
          ? {
              index: t.index,
              windowId: t.windowId,
              pinned: t.pinned,
              active: t.active,
              updateDate: Date.now(),
              updateEvent: 'onUpdateAvailable',
            }
          : {},
      );
    } catch {
      // Ignore update snapshot failures
    }
    chrome.runtime.reload();
  })();
});

chrome.action.onClicked.addListener(tab => {
  void coreApi.sendAllTabsInCurrentWindow(undefined, tab?.windowId);
});

chrome.commands?.onCommand.addListener(command => {
  void (async () => {
    switch (command) {
      case 'display-intabox':
        await coreApi.openIntabox(false);
        break;
      case 'send-current-tab-to-intabox':
        await coreApi.sendCurrentTab();
        break;
      case 'send-all-tabs-in-current-window-to-intabox':
        await coreApi.sendAllTabsInCurrentWindow();
        break;
      case 'send-all-tabs-in-all-windows-to-intabox':
        await coreApi.sendAllTabsInAllWindows();
        break;
      case 'send-all-tabs-except-this-to-intabox':
        await coreApi.sendTabsExceptThis();
        break;
    }
  })();
});

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  void handleContextMenuClick(info, tab);
});

chrome.tabs.onRemoved.addListener(tabId => {
  void (async () => {
    if (tabId === (await getTrackedIntaboxTabId())) {
      await setTrackedIntaboxTabId(undefined);
    }
    scheduleContextMenuRefresh();
  })();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url === undefined && changeInfo.pinned === undefined) return;

  void (async () => {
    const isIntabox = [tab.url, tab.pendingUrl].some(u => isIntaboxPageUrl(u));
    if (tabId === (await getTrackedIntaboxTabId()) && !isIntabox && tab.pinned) {
      await setTrackedIntaboxTabId(undefined);
      try {
        await chrome.tabs.update(tabId, { pinned: false });
      } catch {
        // Tab may have closed
      }
    }
    if (isIntabox && changeInfo.pinned !== undefined) {
      await coreApi.setSetting('pinned', changeInfo.pinned ? 'true' : 'false');
    }
    scheduleContextMenuRefresh();
  })();
});

chrome.tabs.onActivated.addListener(() => scheduleContextMenuRefresh());
chrome.tabs.onMoved.addListener(() => scheduleContextMenuRefresh());
chrome.tabs.onAttached.addListener(() => scheduleContextMenuRefresh());
chrome.tabs.onDetached.addListener(() => scheduleContextMenuRefresh());
chrome.windows?.onFocusChanged.addListener(() => scheduleContextMenuRefresh());

chrome.runtime.onMessage.addListener((message: RpcRequest, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message?.isCoreCall) {
    return false;
  }

  const method = coreApi[message.type as CoreMethodName] as ((...args: unknown[]) => Promise<unknown>) | undefined;
  if (!method) {
    sendResponse({ error: `Unknown core method: ${String(message.type)}` });
    return false;
  }

  method(...(message.args ?? []))
    .then(result => sendResponse({ result }))
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      sendResponse({ error: msg });
    });

  return true;
});
