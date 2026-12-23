import { beforeEach, describe, expect, test, vi } from 'vitest';
import { coreApi } from '@/background/core.ts';
import { fuzzyMatch, fuzzyMatchAny, getFuzzyMatchIndices, getFuzzyMatchScore } from '@/shared/search.ts';
import {
  rebuildContextMenus,
  refreshContextMenuStates,
  scheduleContextMenuRefresh,
} from '@/background/contextMenus.ts';
import { storage } from '@/background/storage.ts';
import {
  COLLAPSED_PREVIEW_COUNT,
  DEFAULT_SETTINGS,
  LONG_GROUP_COLLAPSE_THRESHOLD,
} from '@/shared/constants.ts';
import { DragController, type DragPayload } from '@/shared/dom.ts';
import { applyTheme, isValidThemeSetting } from '@/shared/theme.ts';
import {
  getFaviconUrl,
  isFirefoxExtension,
  isNewTabUrl,
  isRestrictedUrl,
  normalizeUrl,
  sanitizeFaviconUrl,
} from '@/shared/url.ts';
import { mockLocalStorage } from '../../test-utils/vitest.setup.ts';

describe('Intabox MV3 Speed-Optimized Core', () => {
  beforeEach(() => {
    storage.resetCache();
  });

  test('loads stored JSON state & settings strings cleanly and caches in memory', async () => {
    mockLocalStorage.state = JSON.stringify({
      tabGroups: [
        {
          id: 'grp-1',
          createDate: 1700000000000,
          tabsMeta: [{ id: 'tab-1', url: 'https://example.com', title: 'Example' }],
        },
      ],
    });
    mockLocalStorage.settings = JSON.stringify({ duplicates: 'reject', pinned: 'false' });

    const state1 = await coreApi.getState();
    const state2 = await coreApi.getState();
    const settings = await coreApi.getSettings();

    expect(state1.tabGroups).toHaveLength(1);
    expect(state1.tabGroups[0].tabsMeta[0].url).toBe('https://example.com');
    expect(state2.tabGroups).toBe(state1.tabGroups);
    expect(settings.duplicates).toBe('reject');
    // Hydrated once in a single batched chrome.storage.local.get call
    expect(chrome.storage.local.get).toHaveBeenCalledTimes(1);
  });

  test('batch import of 50 groups (1,000 URLs) performs exactly one storage write', async () => {
    await storage.ensureHydrated();
    vi.mocked(chrome.storage.local.set).mockClear();

    const blocks: string[] = [];
    for (let g = 0; g < 50; g++) {
      const lines: string[] = [];
      for (let t = 0; t < 20; t++) {
        lines.push(`https://example.com/group/${g}/tab/${t} | Tab ${g}-${t}`);
      }
      blocks.push(lines.join('\n'));
    }

    await coreApi.importUrls(blocks.join('\n\n'));

    const state = await coreApi.getState();
    expect(state.tabGroups).toHaveLength(50);
    expect(state.tabGroups[0].tabsMeta).toHaveLength(20);
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
  });

  test('rejects duplicate URLs in O(1), honors excludedDomains, and closes tabs in batch', async () => {
    await coreApi.setSetting('duplicates', 'reject');
    await coreApi.setSetting('excludedDomains', ['excluded.local']);
    await coreApi.importUrls('https://already-saved.com/ | Saved');

    const tabsQueryMock = chrome.tabs.query as unknown as ReturnType<typeof vi.fn>;
    tabsQueryMock.mockResolvedValue([
      { id: 10, windowId: 1, index: 0, url: 'https://already-saved.com/', title: 'Dup', active: true, groupId: -1 },
      { id: 11, windowId: 1, index: 1, url: 'https://excluded.local/page', title: 'Excluded', active: false, groupId: -1 },
      { id: 12, windowId: 1, index: 2, url: 'https://fresh-one.dev/', title: 'Fresh 1', active: false, groupId: -1 },
      { id: 13, windowId: 1, index: 3, url: 'https://fresh-two.dev/', title: 'Fresh 2', active: false, groupId: -1 },
    ]);

    await coreApi.sendAllTabsInCurrentWindow(undefined, 1);

    const state = await coreApi.getState();
    const savedUrls = state.tabGroups.flatMap(g => g.tabsMeta.map(t => t.url));
    expect(savedUrls).toEqual(['https://fresh-one.dev/', 'https://fresh-two.dev/', 'https://already-saved.com/']);

    // Closed in a single batch remove call (excluded tab 11 stays open, 10/12/13 closed)
    expect(chrome.tabs.remove).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.remove).toHaveBeenCalledWith([10, 12, 13]);
  });

  test('supports starring/sorting, reordering tabs, and moving tabs across groups', async () => {
    await coreApi.importUrls('https://a.com | A\nhttps://b.com | B\n\nhttps://c.com | C');
    let state = await coreApi.getState();
    const firstGroupId = state.tabGroups[0].id;
    const secondGroupId = state.tabGroups[1].id;

    // Star second group -> moves to top
    await coreApi.updateTabGroup(secondGroupId, { starred: true, starredDate: Date.now() });
    state = await coreApi.getState();
    expect(state.tabGroups[0].id).toBe(secondGroupId);

    // Reorder A after B inside firstGroupId
    const groupA = state.tabGroups.find(g => g.id === firstGroupId)!;
    const tabAId = groupA.tabsMeta[0].id;
    await coreApi.reorderTab(firstGroupId, tabAId, undefined);
    state = await coreApi.getState();
    expect(state.tabGroups.find(g => g.id === firstGroupId)!.tabsMeta.map(t => t.url)).toEqual([
      'https://b.com',
      'https://a.com',
    ]);

    // Move B from firstGroupId into secondGroupId
    const tabBId = state.tabGroups.find(g => g.id === firstGroupId)!.tabsMeta[0].id;
    await coreApi.moveTabBetweenGroups(firstGroupId, secondGroupId, tabBId, undefined);
    state = await coreApi.getState();
    expect(state.tabGroups.find(g => g.id === secondGroupId)!.tabsMeta.map(t => t.url)).toEqual([
      'https://c.com',
      'https://b.com',
    ]);
  });

  test('recognizes modern Chrome URLs, favicons, and restricted URLs', () => {
    expect(isNewTabUrl('chrome://newtab/')).toBe(true);
    expect(isNewTabUrl('chrome://new-tab-page/')).toBe(true);
    expect(isNewTabUrl('https://example.com')).toBe(false);

    expect(isRestrictedUrl('chrome://crash/')).toBe(true);
    expect(isRestrictedUrl('javascript:alert(1)')).toBe(true);
    expect(isRestrictedUrl('https://example.com')).toBe(false);

    expect(normalizeUrl('example.com')).toBe('https://example.com');
    expect(getFaviconUrl('https://example.com/a')).toBe(
      'chrome-extension://test-extension-id/_favicon/?pageUrl=https%3A%2F%2Fexample.com%2Fa&size=32',
    );
    expect(getFaviconUrl('chrome://settings')).toBe('images/globe.png');
  });

  test('debounces context menu refreshes and skips unchanged menu updates', async () => {
    const tabsQueryMock = chrome.tabs.query as unknown as ReturnType<typeof vi.fn>;
    tabsQueryMock.mockResolvedValue([
      { id: 1, windowId: 1, index: 0, url: 'https://example.com', title: 'Example', active: true, pinned: false },
    ]);

    await rebuildContextMenus();
    const initialUpdates = vi.mocked(chrome.contextMenus.update).mock.calls.length;
    expect(initialUpdates).toBeGreaterThan(0);

    vi.mocked(chrome.contextMenus.update).mockClear();
    // Same active tabs -> diffing should trigger 0 IPC updates
    await refreshContextMenuStates();
    expect(chrome.contextMenus.update).toHaveBeenCalledTimes(0);

    // Rapid scheduleContextMenuRefresh calls coalesce into a single debounced run
    vi.useFakeTimers();
    tabsQueryMock.mockResolvedValue([
      { id: 1, windowId: 1, index: 0, url: 'https://example.com', title: 'Example', active: false, pinned: false },
      { id: 2, windowId: 1, index: 1, url: 'https://news.ycombinator.com', title: 'HN', active: true, pinned: false },
    ]);
    scheduleContextMenuRefresh(80);
    scheduleContextMenuRefresh(80);
    scheduleContextMenuRefresh(80);
    await vi.advanceTimersByTimeAsync(100);
    vi.useRealTimers();

    // Only changed menu items (sendTabsToTheLeftMenu, sendTabsExceptThisMenu, excludeWebSiteContextMenu) updated
    expect(vi.mocked(chrome.contextMenus.update).mock.calls.length).toBeLessThan(8);
    expect(vi.mocked(chrome.contextMenus.update).mock.calls.length).toBeGreaterThan(0);
  });

  test('batch selection: deletes unlocked selections in one storage write while protecting locked groups', async () => {
    await coreApi.importUrls('https://a.com | A\nhttps://b.com | B\n\nhttps://c.com | C\nhttps://d.com | D');
    let state = await coreApi.getState();
    const lockedGroup = state.tabGroups[0];
    const openGroup = state.tabGroups[1];

    await coreApi.updateTabGroup(lockedGroup.id, { locked: true });
    vi.mocked(chrome.storage.local.set).mockClear();

    const result = await coreApi.deleteSelectedTabs([
      { tabGroupId: lockedGroup.id, tabIds: [lockedGroup.tabsMeta[0].id] },
      { tabGroupId: openGroup.id, tabIds: [openGroup.tabsMeta[0].id] },
    ]);

    expect(result).toEqual({ deletedCount: 1, skippedLockedCount: 1 });
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);

    state = await coreApi.getState();
    expect(state.tabGroups.find(g => g.id === lockedGroup.id)!.tabsMeta).toHaveLength(2);
    expect(state.tabGroups.find(g => g.id === openGroup.id)!.tabsMeta.map(t => t.url)).toEqual(['https://d.com']);
  });

  test('batch selection: groups and restores selected tabs across multiple groups in one storage write', async () => {
    await coreApi.importUrls('https://one.com | One\nhttps://two.com | Two\n\nhttps://three.com | Three');
    let state = await coreApi.getState();
    const g1 = state.tabGroups[0];
    const g2 = state.tabGroups[1];

    vi.mocked(chrome.storage.local.set).mockClear();
    const newGroupId = await coreApi.groupSelectedTabs([
      { tabGroupId: g1.id, tabIds: [g1.tabsMeta[0].id] },
      { tabGroupId: g2.id, tabIds: [g2.tabsMeta[0].id] },
    ]);

    expect(newGroupId).toBeTruthy();
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);

    state = await coreApi.getState();
    expect(state.tabGroups).toHaveLength(2);
    const createdGroup = state.tabGroups.find(g => g.id === newGroupId)!;
    expect(createdGroup.tabsMeta.map(t => t.url)).toEqual(['https://one.com', 'https://three.com']);

    vi.mocked(chrome.storage.local.set).mockClear();
    await coreApi.restoreSelectedTabs(
      [{ tabGroupId: createdGroup.id, tabIds: createdGroup.tabsMeta.map(t => t.id) }],
      { removeFromGroups: true, windowMode: 'currentWindow' },
    );

    expect(chrome.tabs.create).toHaveBeenCalledTimes(2);
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
    state = await coreApi.getState();
    expect(state.tabGroups.map(g => g.tabsMeta.map(t => t.url))).toEqual([['https://two.com']]);
  });

  test('mergeTabsIntoGroup: merges selected tabs or entire groups into target group in one write and honors locks', async () => {
    await coreApi.importUrls(
      'https://a1.com | A1\nhttps://a2.com | A2\n\nhttps://b1.com | B1\n\nhttps://c1.com | C1\nhttps://c2.com | C2\n\nhttps://d1.com | D1',
    );
    let state = await coreApi.getState();
    const gA = state.tabGroups[0];
    const gB = state.tabGroups[1];
    const gC = state.tabGroups[2];
    const gD = state.tabGroups[3];

    // Lock gD so its tabs are skipped during merge
    await coreApi.updateTabGroup(gD.id, { locked: true });

    // Merge gA[0], all of gB, and locked gD[0] before gC[1]
    vi.mocked(chrome.storage.local.set).mockClear();
    const res1 = await coreApi.mergeTabsIntoGroup(
      [
        { tabGroupId: gA.id, tabIds: [gA.tabsMeta[0].id] },
        { tabGroupId: gB.id, tabIds: gB.tabsMeta.map(t => t.id) },
        { tabGroupId: gD.id, tabIds: [gD.tabsMeta[0].id] },
      ],
      gC.id,
      gC.tabsMeta[1].id,
    );

    expect(res1).toEqual({ movedCount: 2, skippedLockedCount: 1 });
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);

    state = await coreApi.getState();
    // gB was emptied and removed; gA, gC, gD remain
    expect(state.tabGroups.map(g => g.id)).toEqual([gA.id, gC.id, gD.id]);
    expect(state.tabGroups.find(g => g.id === gA.id)!.tabsMeta.map(t => t.url)).toEqual(['https://a2.com']);
    expect(state.tabGroups.find(g => g.id === gC.id)!.tabsMeta.map(t => t.url)).toEqual([
      'https://c1.com',
      'https://a1.com',
      'https://b1.com',
      'https://c2.com',
    ]);

    // Append remaining gA[0] to end of gC (undefined targetTabId)
    vi.mocked(chrome.storage.local.set).mockClear();
    const res2 = await coreApi.mergeTabsIntoGroup(
      [{ tabGroupId: gA.id, tabIds: [state.tabGroups[0].tabsMeta[0].id] }],
      gC.id,
    );
    expect(res2).toEqual({ movedCount: 1, skippedLockedCount: 0 });
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);

    state = await coreApi.getState();
    expect(state.tabGroups.map(g => g.id)).toEqual([gC.id, gD.id]);
    expect(state.tabGroups.find(g => g.id === gC.id)!.tabsMeta.map(t => t.url)).toEqual([
      'https://c1.com',
      'https://a1.com',
      'https://b1.com',
      'https://c2.com',
      'https://a2.com',
    ]);

    // Reject merging into a locked target group (gD)
    vi.mocked(chrome.storage.local.set).mockClear();
    const res3 = await coreApi.mergeTabsIntoGroup(
      [{ tabGroupId: gC.id, tabIds: [state.tabGroups[0].tabsMeta[0].id] }],
      gD.id,
    );
    expect(res3).toEqual({ movedCount: 0, skippedLockedCount: 1 });
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  test('reorderTabGroup: moves groups to top, middle, or bottom and persists order across reload', async () => {
    await coreApi.importUrls('https://g1.com | G1\n\nhttps://g2.com | G2\n\nhttps://g3.com | G3');
    let state = await coreApi.getState();
    const [g1, g2, g3] = state.tabGroups;

    // Move bottom group (g3) to top (before g1)
    vi.mocked(chrome.storage.local.set).mockClear();
    await coreApi.reorderTabGroup(g3.id, g1.id, 'before');
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
    state = await coreApi.getState();
    expect(state.tabGroups.map(g => g.id)).toEqual([g3.id, g1.id, g2.id]);

    // Move top group (g3) after g1 (to middle)
    await coreApi.reorderTabGroup(g3.id, g1.id, 'after');
    state = await coreApi.getState();
    expect(state.tabGroups.map(g => g.id)).toEqual([g1.id, g3.id, g2.id]);

    // No-op move (g3 already after g1) does not write storage
    vi.mocked(chrome.storage.local.set).mockClear();
    await coreApi.reorderTabGroup(g3.id, g1.id, 'after');
    expect(chrome.storage.local.set).not.toHaveBeenCalled();

    // Order persists across storage rehydration
    storage.resetCache();
    state = await coreApi.getState();
    expect(state.tabGroups.map(g => g.id)).toEqual([g1.id, g3.id, g2.id]);

    // Locked group cannot be reordered
    await coreApi.updateTabGroup(g2.id, { locked: true });
    vi.mocked(chrome.storage.local.set).mockClear();
    await coreApi.reorderTabGroup(g2.id, g1.id, 'before');
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    state = await coreApi.getState();
    expect(state.tabGroups.map(g => g.id)).toEqual([g1.id, g3.id, g2.id]);
  });

  test('collapseLongGroups setting defaults to collapse (>8 tabs, 5 preview) and can be toggled', async () => {
    expect(LONG_GROUP_COLLAPSE_THRESHOLD).toBe(8);
    expect(COLLAPSED_PREVIEW_COUNT).toBe(5);
    expect(DEFAULT_SETTINGS.collapseLongGroups).toBe('collapse');

    expect(await coreApi.getSetting('collapseLongGroups')).toBe('collapse');

    await coreApi.setSetting('collapseLongGroups', 'expand');
    expect(await coreApi.getSetting('collapseLongGroups')).toBe('expand');

    storage.resetCache();
    expect(await coreApi.getSetting('collapseLongGroups')).toBe('expand');
  });

  test('theme setting defaults to system, persists light/dark, and updates document dataset', async () => {
    expect(DEFAULT_SETTINGS.theme).toBe('system');
    expect(await coreApi.getSetting('theme')).toBe('system');

    await coreApi.setSetting('theme', 'light');
    expect(await coreApi.getSetting('theme')).toBe('light');

    storage.resetCache();
    expect(await coreApi.getSetting('theme')).toBe('light');

    applyTheme('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('intabox_theme')).toBe('light');

    applyTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    applyTheme('system');
    expect(document.documentElement.dataset.theme).toBeUndefined();

    expect(isValidThemeSetting('light')).toBe(true);
    expect(isValidThemeSetting('dark')).toBe(true);
    expect(isValidThemeSetting('system')).toBe(true);
    expect(isValidThemeSetting('sepia')).toBe(false);
  });

  test('undo restores deleted single tab, deleted last-tab group, and deleted selected tabs in LIFO order', async () => {
    await coreApi.importUrls('https://a.com | A\nhttps://b.com | B\nhttps://c.com | C\n\nhttps://d.com | D');
    let state = await coreApi.getState();
    const g1 = state.tabGroups[0];
    const g2 = state.tabGroups[1];
    await coreApi.updateTabGroup(g2.id, { label: 'Second Group' });

    // 1. Delete middle tab (B) from g1
    const tabBId = g1.tabsMeta[1].id;
    await coreApi.deleteTab(g1.id, tabBId);
    state = await coreApi.getState();
    expect(state.tabGroups[0].tabsMeta.map(t => t.url)).toEqual(['https://a.com', 'https://c.com']);

    // 2. Delete the only tab (D) in g2 -> removes g2
    await coreApi.deleteTab(g2.id, g2.tabsMeta[0].id);
    state = await coreApi.getState();
    expect(state.tabGroups).toHaveLength(1);

    // 3. Batch delete A and C from g1
    await coreApi.deleteSelectedTabs([
      { tabGroupId: g1.id, tabIds: state.tabGroups[0].tabsMeta.map(t => t.id) },
    ]);
    state = await coreApi.getState();
    expect(state.tabGroups).toHaveLength(0);

    // Undo #3 -> restores A and C
    const undo3 = await coreApi.undo();
    expect(undo3).toEqual({ undone: true, description: '2 tabs deleted' });
    state = await coreApi.getState();
    expect(state.tabGroups[0].tabsMeta.map(t => t.url)).toEqual(['https://a.com', 'https://c.com']);

    // Undo #2 -> restores g2 with its label and tab D
    const undo2 = await coreApi.undo();
    expect(undo2).toEqual({ undone: true, description: 'Tab deleted' });
    state = await coreApi.getState();
    expect(state.tabGroups).toHaveLength(2);
    expect(state.tabGroups[1].label).toBe('Second Group');
    expect(state.tabGroups[1].tabsMeta.map(t => t.url)).toEqual(['https://d.com']);

    // Undo #1 -> restores B at its original middle index
    const undo1 = await coreApi.undo();
    expect(undo1).toEqual({ undone: true, description: 'Tab deleted' });
    state = await coreApi.getState();
    expect(state.tabGroups[0].tabsMeta.map(t => t.url)).toEqual([
      'https://a.com',
      'https://b.com',
      'https://c.com',
    ]);

    // Nothing left to undo
    const undoEmpty = await coreApi.undo();
    expect(undoEmpty).toEqual({ undone: false });
  });

  test('renamed tab group keeps its name across restore and re-archive', async () => {
    await coreApi.importUrls('https://one.com\nhttps://two.com');
    let state = await coreApi.getState();
    const groupId = state.tabGroups[0].id;

    await coreApi.updateTabGroup(groupId, { label: 'Research' });

    const tabsCreateMock = chrome.tabs.create as unknown as ReturnType<typeof vi.fn>;
    const tabsQueryMock = chrome.tabs.query as unknown as ReturnType<typeof vi.fn>;
    const tabsGroupMock = chrome.tabs.group as unknown as ReturnType<typeof vi.fn>;
    const tabGroupsUpdateMock = chrome.tabGroups.update as unknown as ReturnType<typeof vi.fn>;
    const tabGroupsQueryMock = chrome.tabGroups.query as unknown as ReturnType<typeof vi.fn>;

    let nextTabId = 100;
    tabsCreateMock.mockImplementation(async (props: chrome.tabs.CreateProperties) => ({
      id: nextTabId++,
      windowId: props.windowId ?? 1,
      index: 0,
      pinned: Boolean(props.pinned),
      url: props.url,
    }));

    // Restore into current window -> should create a Chrome tab group titled "Research"
    await coreApi.restoreTabGroup(groupId, { deleteAfterRestore: true, windowMode: 'currentWindow' });

    expect(tabsCreateMock).toHaveBeenNthCalledWith(1, expect.objectContaining({ url: 'https://one.com', active: true }));
    expect(tabsCreateMock).toHaveBeenNthCalledWith(2, expect.objectContaining({ url: 'https://two.com', active: false }));
    expect(tabsGroupMock).toHaveBeenCalledTimes(1);
    expect(tabGroupsUpdateMock).toHaveBeenCalledWith(42, { title: 'Research' });

    // Re-archive tabs from Chrome where they belong to Chrome tab group 42 ("Research")
    tabsQueryMock.mockResolvedValueOnce([
      { id: 100, windowId: 1, index: 0, url: 'https://one.com', title: 'One', groupId: 42 },
      { id: 101, windowId: 1, index: 1, url: 'https://two.com', title: 'Two', groupId: 42 },
    ]);
    tabGroupsQueryMock.mockResolvedValueOnce([
      { id: 42, title: 'Research', color: 'blue', collapsed: false, windowId: 1 },
    ]);

    await coreApi.sendAllTabsInCurrentWindow(undefined, 1);

    state = await coreApi.getState();
    expect(state.tabGroups).toHaveLength(1);
    expect(state.tabGroups[0].label).toBe('Research');
    expect(state.tabGroups[0].tabsMeta.map(t => t.url)).toEqual(['https://one.com', 'https://two.com']);
  });

  test('restoreSelectedTabs from a single named group preserves its label in browser tab group', async () => {
    await coreApi.importUrls('https://alpha.com\nhttps://beta.com');
    const state = await coreApi.getState();
    const group = state.tabGroups[0];
    await coreApi.updateTabGroup(group.id, { label: 'Reading List' });

    const tabsCreateMock = chrome.tabs.create as unknown as ReturnType<typeof vi.fn>;
    const tabsGroupMock = chrome.tabs.group as unknown as ReturnType<typeof vi.fn>;
    const tabGroupsUpdateMock = chrome.tabGroups.update as unknown as ReturnType<typeof vi.fn>;

    let nextTabId = 200;
    tabsCreateMock.mockImplementation(async (props: chrome.tabs.CreateProperties) => ({
      id: nextTabId++,
      windowId: props.windowId ?? 1,
      index: 0,
      pinned: Boolean(props.pinned),
      url: props.url,
    }));

    await coreApi.restoreSelectedTabs(
      [{ tabGroupId: group.id, tabIds: [group.tabsMeta[0].id] }],
      { removeFromGroups: true, windowMode: 'currentWindow' },
    );

    expect(tabsGroupMock).toHaveBeenCalledTimes(1);
    expect(tabGroupsUpdateMock).toHaveBeenCalledWith(42, { title: 'Reading List' });
  });

  test('restoreTabGroup reuses an existing open Chrome tab group with matching label', async () => {
    await coreApi.importUrls('https://one.com\nhttps://two.com');
    const state = await coreApi.getState();
    const groupId = state.tabGroups[0].id;
    await coreApi.updateTabGroup(groupId, { label: 'intabox dev' });

    const tabsCreateMock = chrome.tabs.create as unknown as ReturnType<typeof vi.fn>;
    const tabsGroupMock = chrome.tabs.group as unknown as ReturnType<typeof vi.fn>;
    const tabGroupsQueryMock = chrome.tabGroups.query as unknown as ReturnType<typeof vi.fn>;
    const tabGroupsUpdateMock = chrome.tabGroups.update as unknown as ReturnType<typeof vi.fn>;

    let nextTabId = 300;
    tabsCreateMock.mockImplementation(async (props: chrome.tabs.CreateProperties) => ({
      id: nextTabId++,
      windowId: props.windowId ?? 1,
      index: 0,
      pinned: Boolean(props.pinned),
      url: props.url,
    }));

    tabGroupsQueryMock.mockResolvedValueOnce([
      { id: 99, title: 'intabox dev', color: 'blue', collapsed: false, windowId: 1 },
    ]);

    await coreApi.restoreTabGroup(groupId, { deleteAfterRestore: false, windowMode: 'currentWindow' });

    expect(tabGroupsQueryMock).toHaveBeenCalledWith({ windowId: 1, title: 'intabox dev' });
    expect(tabsGroupMock).toHaveBeenCalledWith({ groupId: 99, tabIds: [300, 301] });
    expect(tabGroupsUpdateMock).not.toHaveBeenCalled();
  });

  test('sendAllTabsInCurrentWindow archives both ungrouped tabs and tab groups when active tab is not in a tab group', async () => {
    const tabsQueryMock = chrome.tabs.query as unknown as ReturnType<typeof vi.fn>;
    const tabGroupsQueryMock = chrome.tabGroups.query as unknown as ReturnType<typeof vi.fn>;

    tabsQueryMock.mockResolvedValueOnce([
      { id: 1, windowId: 1, index: 0, url: 'https://ungrouped.com', title: 'Ungrouped', active: true, groupId: -1 },
      { id: 2, windowId: 1, index: 1, url: 'https://grouped-a.com', title: 'Grouped A', active: false, groupId: 77 },
      { id: 3, windowId: 1, index: 2, url: 'https://grouped-b.com', title: 'Grouped B', active: false, groupId: 77 },
    ]);
    tabGroupsQueryMock.mockResolvedValueOnce([
      { id: 77, title: 'Work', color: 'green', collapsed: false, windowId: 1 },
    ]);

    await coreApi.sendAllTabsInCurrentWindow(undefined, 1);

    const state = await coreApi.getState();
    expect(state.tabGroups).toHaveLength(2);
    expect(state.tabGroups[0].tabsMeta.map(t => t.url)).toEqual(['https://ungrouped.com']);
    expect(state.tabGroups[0].label).toBeUndefined();
    expect(state.tabGroups[1].label).toBe('Work');
    expect(state.tabGroups[1].groupType).toBe('tabGroup');
    expect(state.tabGroups[1].tabsMeta.map(t => t.url)).toEqual(['https://grouped-a.com', 'https://grouped-b.com']);
    expect(chrome.tabs.remove).toHaveBeenCalledWith([1, 2, 3]);
  });

  test('sendAllTabsInCurrentWindow archives all ungrouped tabs and tab groups even when active tab is in a tab group', async () => {
    const tabsQueryMock = chrome.tabs.query as unknown as ReturnType<typeof vi.fn>;
    const tabGroupsQueryMock = chrome.tabGroups.query as unknown as ReturnType<typeof vi.fn>;

    tabsQueryMock.mockResolvedValueOnce([
      { id: 1, windowId: 1, index: 0, url: 'https://ungrouped.com', title: 'Ungrouped', active: false, groupId: -1 },
      { id: 2, windowId: 1, index: 1, url: 'https://grouped-a.com', title: 'Grouped A', active: true, groupId: 77 },
      { id: 3, windowId: 1, index: 2, url: 'https://grouped-b.com', title: 'Grouped B', active: false, groupId: 88 },
    ]);
    tabGroupsQueryMock.mockResolvedValueOnce([
      { id: 77, title: 'Work', color: 'green', collapsed: false, windowId: 1 },
      { id: 88, title: 'Personal', color: 'blue', collapsed: false, windowId: 1 },
    ]);

    await coreApi.sendAllTabsInCurrentWindow(undefined, 1);

    const state = await coreApi.getState();
    expect(state.tabGroups).toHaveLength(3);
    expect(state.tabGroups[0].tabsMeta.map(t => t.url)).toEqual(['https://ungrouped.com']);
    expect(state.tabGroups[0].label).toBeUndefined();
    expect(state.tabGroups[1].label).toBe('Work');
    expect(state.tabGroups[1].groupType).toBe('tabGroup');
    expect(state.tabGroups[1].tabsMeta.map(t => t.url)).toEqual(['https://grouped-a.com']);
    expect(state.tabGroups[2].label).toBe('Personal');
    expect(state.tabGroups[2].groupType).toBe('tabGroup');
    expect(state.tabGroups[2].tabsMeta.map(t => t.url)).toEqual(['https://grouped-b.com']);
    expect(chrome.tabs.remove).toHaveBeenCalledWith([1, 2, 3]);
  });

  test('fuzzyMatch and fuzzyMatchAny match group names, tab titles, and URLs', () => {
    expect(fuzzyMatch('cgta', 'cinema guys travel asia')).toBe(true);
    expect(fuzzyMatch('ytb', 'YouTube')).toBe(true);
    expect(fuzzyMatch('xyz', 'cinema guys travel asia')).toBe(false);

    expect(fuzzyMatchAny('asia bangkok', ['cinema guys travel asia', '24 hours in bangkok', 'https://youtube.com'])).toBe(true);
    expect(fuzzyMatchAny('ytb ep2', ['cinema guys travel asia', 'EP. 2 - YouTube', 'https://youtube.com/watch?v=123'])).toBe(true);
    expect(fuzzyMatchAny('vimeo', ['cinema guys travel asia', 'EP. 2 - YouTube', 'https://youtube.com/watch?v=123'])).toBe(false);

    expect(getFuzzyMatchIndices('asia', 'cinema guys travel asia')).toEqual([19, 20, 21, 22]);
    expect(getFuzzyMatchIndices('cgta', 'cinema guys travel asia')).toEqual([0, 7, 12, 14]);

    // Exact / contiguous / word-start matches rank higher than sparse subsequence matches
    expect(getFuzzyMatchScore('asia', 'asia')).toBeGreaterThan(getFuzzyMatchScore('asia', 'travel asia'));
    expect(getFuzzyMatchScore('asia', 'travel asia')).toBeGreaterThan(getFuzzyMatchScore('asia', 'a s i a'));
  });

  test('DragController triggers topDropHandler when a tab link or group is dropped above the viewport', async () => {
    const controller = new DragController();
    const handle = document.createElement('div');
    document.body.appendChild(handle);

    const onTopStateChange = vi.fn();
    const onTopDrop = vi.fn(async (_payload: DragPayload) => {});
    const onInPageDrop = vi.fn(async () => {});

    const dropEl = document.createElement('div');
    dropEl.getBoundingClientRect = () => ({ left: 0, top: 20, right: 300, bottom: 80, width: 300, height: 60, x: 0, y: 20, toJSON: () => ({}) });
    document.body.appendChild(dropEl);
    controller.registerDropZone({ element: dropEl, fixed: true, onDrop: onInPageDrop });
    controller.setTopDropHandler({ onTopStateChange, onTopDrop });

    let activePayload: DragPayload = {
      selection: [{ tabGroupId: 'grp-1', tabIds: ['tab-1'] }],
      totalCount: 1,
      sourceGroupIds: new Set(['grp-1']),
      draggedTabIds: new Set(['tab-1']),
      singleTab: { groupId: 'grp-1', tabId: 'tab-1' },
    };

    controller.attachDraggable({
      handle,
      getPayload: () => activePayload,
      createGhost: () => ({
        element: document.createElement('div'),
        left: 0,
        top: 0,
        indicatorWidth: 100,
        indicatorHeight: 24,
      }),
      isLocked: () => false,
    });

    const createPointerEvent = (type: string, clientX: number, clientY: number) => {
      const ev = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX,
        clientY,
      }) as unknown as PointerEvent;
      Object.defineProperty(ev, 'pointerId', { value: 1 });
      return ev;
    };

    // 1. Drag single tab above viewport (clientY <= 0) -> triggers onTopDrop
    handle.dispatchEvent(createPointerEvent('pointerdown', 50, 100));
    document.dispatchEvent(createPointerEvent('pointermove', 50, 50));
    document.dispatchEvent(createPointerEvent('pointermove', 50, -10));
    await new Promise(resolve => requestAnimationFrame(resolve));
    expect(onTopStateChange).toHaveBeenCalledWith(true, activePayload, 'top');
    expect(document.body.classList.contains('is-dragging-to-tab-bar')).toBe(true);

    document.dispatchEvent(createPointerEvent('pointerup', 50, -10));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(onTopDrop).toHaveBeenCalledTimes(1);
    expect(onTopDrop.mock.calls[0][0]).toEqual(activePayload);
    expect(onInPageDrop).not.toHaveBeenCalled();
    expect(document.body.classList.contains('is-dragging-to-tab-bar')).toBe(false);

    // 2. Drag group above viewport -> also triggers onTopDrop
    onTopDrop.mockClear();
    onTopStateChange.mockClear();
    activePayload = {
      selection: [{ tabGroupId: 'grp-1', tabIds: ['tab-1', 'tab-2'] }],
      totalCount: 2,
      sourceGroupIds: new Set(['grp-1']),
      draggedTabIds: new Set(['tab-1', 'tab-2']),
      draggedGroupId: 'grp-1',
    };

    handle.dispatchEvent(createPointerEvent('pointerdown', 50, 100));
    document.dispatchEvent(createPointerEvent('pointermove', 50, 40));
    document.dispatchEvent(createPointerEvent('pointerup', 50, -5));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(onTopDrop).toHaveBeenCalledTimes(1);
    expect(onTopDrop.mock.calls[0][0].draggedGroupId).toBe('grp-1');
    expect(onInPageDrop).not.toHaveBeenCalled();

    // 3. Drag to left edge (clientX <= 0) for Chrome vertical tabs -> triggers onTopDrop
    onTopDrop.mockClear();
    onTopStateChange.mockClear();
    handle.dispatchEvent(createPointerEvent('pointerdown', 50, 100));
    document.dispatchEvent(createPointerEvent('pointermove', 20, 100));
    document.dispatchEvent(createPointerEvent('pointermove', -12, 100));
    await new Promise(resolve => requestAnimationFrame(resolve));
    expect(onTopStateChange).toHaveBeenCalledWith(true, activePayload, 'left');
    expect(document.body.classList.contains('is-dragging-to-tab-bar--left')).toBe(true);

    document.dispatchEvent(createPointerEvent('pointerup', -12, 100));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(onTopDrop).toHaveBeenCalledTimes(1);
    expect(onTopDrop.mock.calls[0][0].draggedGroupId).toBe('grp-1');
    expect(document.body.classList.contains('is-dragging-to-tab-bar--left')).toBe(false);

    handle.remove();
    dropEl.remove();
  });

  test('detects Firefox extension URLs and uses stored favIconUrl instead of Chrome _favicon', async () => {
    const getURLMock = chrome.runtime.getURL as unknown as ReturnType<typeof vi.fn>;
    const originalImpl = getURLMock.getMockImplementation();

    try {
      expect(sanitizeFaviconUrl('https://example.com/icon.png')).toBe('https://example.com/icon.png');
      expect(sanitizeFaviconUrl('data:image/png;base64,abc')).toBe('data:image/png;base64,abc');
      expect(sanitizeFaviconUrl('javascript:alert(1)')).toBeUndefined();
      expect(sanitizeFaviconUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();

      getURLMock.mockImplementation((path: string) => `chrome-extension://test-extension-id/${path.replace(/^\//, '')}`);
      expect(isFirefoxExtension()).toBe(false);
      expect(getFaviconUrl('https://example.com', 32, 'https://example.com/icon.png')).toContain('/_favicon/');

      getURLMock.mockImplementation((path: string) => `moz-extension://test-extension-id/${path.replace(/^\//, '')}`);
      expect(isFirefoxExtension()).toBe(true);
      expect(getFaviconUrl('https://example.com')).toBe('images/globe.png');
      expect(getFaviconUrl('https://example.com', 32, 'data:image/png;base64,abc')).toBe('data:image/png;base64,abc');
      expect(getFaviconUrl('https://example.com', 32, 'https://example.com/icon.png')).toBe(
        'https://example.com/icon.png',
      );
      expect(getFaviconUrl('https://example.com', 32, 'javascript:alert(1)')).toBe('images/globe.png');

      const tabsQueryMock = chrome.tabs.query as unknown as ReturnType<typeof vi.fn>;
      tabsQueryMock.mockResolvedValue([
        {
          id: 901,
          windowId: 1,
          index: 0,
          active: true,
          url: 'https://firefox.example.com',
          title: 'Firefox Tab',
          favIconUrl: 'data:image/png;base64,ff-icon',
          pinned: false,
          highlighted: true,
          incognito: false,
          selected: true,
          discarded: false,
          autoDiscardable: true,
          groupId: -1,
        },
      ]);

      await coreApi.sendCurrentTab(undefined, 1);
      const state = await coreApi.getState();
      expect(state.tabGroups[0].tabsMeta[0].favIconUrl).toBe('data:image/png;base64,ff-icon');
    } finally {
      if (originalImpl) {
        getURLMock.mockImplementation(originalImpl);
      } else {
        getURLMock.mockImplementation((path: string) => `chrome-extension://test-extension-id/${path.replace(/^\//, '')}`);
      }
    }
  });

  test('importUrls preserves group names from # headers', async () => {
    await coreApi.importUrls(
      [
        '# Work',
        'https://one.com | One',
        'https://two.com',
        '',
        'https://ungrouped.com | Ungrouped',
        '# Reading List',
        '',
        'https://three.com | Three',
      ].join('\n'),
    );

    const state = await coreApi.getState();
    expect(state.tabGroups).toHaveLength(3);
    expect(state.tabGroups[0].label).toBe('Work');
    expect(state.tabGroups[0].tabsMeta.map(t => t.url)).toEqual(['https://one.com', 'https://two.com']);
    expect(state.tabGroups[1].label).toBeUndefined();
    expect(state.tabGroups[1].tabsMeta.map(t => t.url)).toEqual(['https://ungrouped.com']);
    expect(state.tabGroups[2].label).toBe('Reading List');
    expect(state.tabGroups[2].tabsMeta.map(t => t.url)).toEqual(['https://three.com']);
  });
});
