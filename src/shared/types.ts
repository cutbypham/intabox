export type TabGroupType = 'tabGroup' | 'window';

export interface TabMeta {
  id: string;
  url: string;
  title: string;
  pinned?: boolean;
  incognito?: boolean;
}

export interface TabGroup {
  id: string;
  tabsMeta: TabMeta[];
  createDate: number;
  starred?: boolean;
  starredDate?: number;
  locked?: boolean;
  label?: string;
  groupType?: TabGroupType;
  color?: `${chrome.tabGroups.Color}`;
}

export interface ExtensionState {
  tabGroups: TabGroup[];
}

export type RestoreWindowSetting = 'newWindow' | 'newWindowAlways' | 'currentWindow';
export type PinnedTabsSetting = 'ignore' | 'allow';
export type StartupLaunchSetting = 'displayIntabox' | 'none';
export type RestoreRemovalSetting = 'default' | 'keep';
export type DuplicatesSetting = 'allow' | 'reject';
export type CollapseLongGroupsSetting = 'true' | 'false';

export interface Settings {
  restoreWindow?: RestoreWindowSetting;
  pinnedTabs?: PinnedTabsSetting;
  startupLaunch?: StartupLaunchSetting;
  restoreRemoval?: RestoreRemovalSetting;
  duplicates?: DuplicatesSetting;
  collapseLongGroups?: CollapseLongGroupsSetting;
  pinned?: 'true' | 'false';
  excludedDomains?: string[];
  intaboxTabState?: {
    windowId?: number;
    index?: number;
    pinned?: boolean;
    active?: boolean;
    updateDate?: number;
    updateEvent?: string;
  };
}

export type RequiredSettingMap = {
  restoreWindow: RestoreWindowSetting;
  pinnedTabs: PinnedTabsSetting;
  startupLaunch: StartupLaunchSetting;
  restoreRemoval: RestoreRemovalSetting;
  duplicates: DuplicatesSetting;
  collapseLongGroups: CollapseLongGroupsSetting;
  pinned: 'true' | 'false';
};

export type StateMutation =
  | {
      type: 'createTabGroups';
      tabGroups: TabGroup[];
      startIndex: number;
    }
  | {
      type: 'createTabs';
      tabGroupId: string;
      newTabsMeta: TabMeta[];
    }
  | {
      type: 'deleteTabs';
      tabGroupId: string;
      tabMetaIds: string[];
    }
  | {
      type: 'deleteTabGroup';
      tabGroupId: string;
    }
  | {
      type: 'updateTabGroup';
      tabGroupId: string;
      label?: string;
      hasLabel?: boolean;
      starred?: boolean;
      starredDate?: number;
      locked?: boolean;
      groupType?: TabGroupType;
      newIndex?: number;
    }
  | {
      type: 'reorderTabGroup';
      tabGroupId: string;
      newIndex: number;
    }
  | {
      type: 'reorderTab';
      tabGroupId: string;
      tabMetaId: string;
      newIndex: number;
    }
  | {
      type: 'moveTabBetweenTabGroups';
      tabMetaId: string;
      sourceTabGroupId: string;
      targetTabGroupId: string;
      targetTabGroupTabIndex: number;
      deletedSourceTabGroupId?: string;
    }
  | {
      type: 'syncState';
      tabGroups: TabGroup[];
    };

export interface TabSelectionGroup {
  tabGroupId: string;
  tabIds: string[];
}

export interface RestoreSelectedOptions {
  removeFromGroups: boolean;
  windowMode?: 'newWindow' | 'currentWindow';
}

export interface RestoreTabOptions {
  url: string;
  pinned?: boolean;
  removeFromGroup: boolean;
  newWindow: boolean;
}

export interface RestoreGroupOptions {
  deleteAfterRestore: boolean;
  windowMode?: 'newWindow' | 'currentWindow';
}

export interface TabGroupUpdatePatch {
  label?: string;
  starred?: boolean;
  starredDate?: number;
  locked?: boolean;
  groupType?: TabGroupType;
}

export interface CoreApi {
  corePing(): Promise<{ pong: string; buildId?: string }>;
  getState(): Promise<ExtensionState>;
  getSettings(): Promise<Settings>;
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>;
  setSettings(settings: Settings): Promise<void>;
  getSetting<K extends keyof RequiredSettingMap>(key: K): Promise<RequiredSettingMap[K]>;
  openIntabox(background?: boolean, windowId?: number): Promise<void>;
  sendAllTabsInCurrentWindow(targetGroupId?: string, windowId?: number): Promise<void>;
  sendAllTabsInAllWindows(targetGroupId?: string): Promise<void>;
  sendCurrentTab(targetGroupId?: string, windowId?: number): Promise<void>;
  sendTabsExceptThis(targetGroupId?: string, windowId?: number): Promise<void>;
  sendTabsToTheLeft(targetGroupId?: string, windowId?: number): Promise<void>;
  sendTabsToTheRight(targetGroupId?: string, windowId?: number): Promise<void>;
  sendWebLink(url: string, title: string, targetGroupId?: string): Promise<void>;
  restoreTab(tabGroupId: string, tabId: string, options: RestoreTabOptions): Promise<void>;
  deleteTab(tabGroupId: string, tabId: string): Promise<void>;
  restoreTabGroup(tabGroupId: string, options: RestoreGroupOptions): Promise<void>;
  deleteTabGroup(tabGroupId: string): Promise<void>;
  deleteSelectedTabs(selection: TabSelectionGroup[]): Promise<{ deletedCount: number; skippedLockedCount: number }>;
  restoreSelectedTabs(selection: TabSelectionGroup[], options: RestoreSelectedOptions): Promise<void>;
  groupSelectedTabs(selection: TabSelectionGroup[]): Promise<string | null>;
  mergeTabsIntoGroup(
    selection: TabSelectionGroup[],
    targetGroupId: string,
    targetTabId?: string,
  ): Promise<{ movedCount: number; skippedLockedCount: number }>;
  updateTabGroup(tabGroupId: string, patch: TabGroupUpdatePatch): Promise<void>;
  reorderTabGroup(tabGroupId: string, targetGroupId: string, position: 'before' | 'after'): Promise<void>;
  reorderTab(tabGroupId: string, tabId: string, targetTabId?: string): Promise<void>;
  moveTabBetweenGroups(
    sourceGroupId: string,
    targetGroupId: string,
    tabId: string,
    targetTabId?: string,
  ): Promise<void>;
  importUrls(rawText: string): Promise<void>;
  openTab(url: string, pinned?: boolean, active?: boolean): Promise<void>;
  openExtensionPage(page: string): Promise<void>;
  deduplicateIntaboxTab(currentTabId: number): Promise<boolean>;
  excludeDomain(domain: string): Promise<void>;
  unexcludeDomain(domain: string): Promise<void>;
}

export type CoreMethodName = keyof CoreApi;

export interface RpcRequest<K extends CoreMethodName = CoreMethodName> {
  type: K;
  args: Parameters<CoreApi[K]>;
  isCoreCall: true;
}

export interface RpcResponse<R = unknown> {
  result?: R;
  error?: string;
}

export interface StateChangeMessage {
  type: 'stateChange';
  mutation: StateMutation;
}
