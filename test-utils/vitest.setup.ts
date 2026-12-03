import { beforeEach, vi } from 'vitest';

export const mockLocalStorage: Record<string, unknown> = {};
export const mockSessionStorage: Record<string, unknown> = {};

const chromeMock = {
  runtime: {
    id: 'test-extension-id',
    getURL: vi.fn((path: string) => `chrome-extension://test-extension-id/${path.replace(/^\//, '')}`),
    sendMessage: vi.fn(async () => ({})),
    reload: vi.fn(),
    lastError: undefined,
    onInstalled: { addListener: vi.fn() },
    onStartup: { addListener: vi.fn() },
    onUpdateAvailable: { addListener: vi.fn() },
    onMessage: { addListener: vi.fn() },
  },
  extension: {
    isAllowedFileSchemeAccess: vi.fn(async () => false),
  },
  storage: {
    local: {
      get: vi.fn(async (keys?: string | string[] | null) => {
        if (!keys) return { ...mockLocalStorage };
        const keyList = Array.isArray(keys) ? keys : [keys];
        const out: Record<string, unknown> = {};
        for (const k of keyList) {
          if (k in mockLocalStorage) out[k] = mockLocalStorage[k];
        }
        return out;
      }),
      set: vi.fn(async (items: Record<string, unknown>) => {
        Object.assign(mockLocalStorage, items);
      }),
      remove: vi.fn(async (keys: string | string[]) => {
        const keyList = Array.isArray(keys) ? keys : [keys];
        for (const k of keyList) delete mockLocalStorage[k];
      }),
    },
    session: {
      get: vi.fn(async (keys?: string | string[] | null) => {
        if (!keys) return { ...mockSessionStorage };
        const keyList = Array.isArray(keys) ? keys : [keys];
        const out: Record<string, unknown> = {};
        for (const k of keyList) {
          if (k in mockSessionStorage) out[k] = mockSessionStorage[k];
        }
        return out;
      }),
      set: vi.fn(async (items: Record<string, unknown>) => {
        Object.assign(mockSessionStorage, items);
      }),
      remove: vi.fn(async (keys: string | string[]) => {
        const keyList = Array.isArray(keys) ? keys : [keys];
        for (const k of keyList) delete mockSessionStorage[k];
      }),
      clear: vi.fn(async () => {
        for (const k of Object.keys(mockSessionStorage)) delete mockSessionStorage[k];
      }),
    },
  },
  tabs: {
    query: vi.fn(async () => []),
    create: vi.fn(async (props: chrome.tabs.CreateProperties) => ({ id: 900, windowId: 1, index: 0, ...props })),
    update: vi.fn(async (tabId: number, props: chrome.tabs.UpdateProperties) => ({ id: tabId, ...props })),
    remove: vi.fn(async () => undefined),
    group: vi.fn(async () => 42),
    sendMessage: vi.fn(async () => undefined),
    getCurrent: vi.fn(async () => ({ id: 1, windowId: 1 })),
    onRemoved: { addListener: vi.fn() },
    onUpdated: { addListener: vi.fn() },
    onActivated: { addListener: vi.fn() },
    onMoved: { addListener: vi.fn() },
    onAttached: { addListener: vi.fn() },
    onDetached: { addListener: vi.fn() },
  },
  windows: {
    getLastFocused: vi.fn(async () => ({ id: 1, incognito: false })),
    getAll: vi.fn(async () => [{ id: 1, incognito: false, tabs: [] }]),
    get: vi.fn(async (id: number) => ({ id, incognito: false })),
    create: vi.fn(async () => ({ id: 2, incognito: false })),
    update: vi.fn(async () => ({ id: 1 })),
    remove: vi.fn(async () => undefined),
    onCreated: { addListener: vi.fn(), removeListener: vi.fn() },
    onFocusChanged: { addListener: vi.fn() },
  },
  tabGroups: {
    TAB_GROUP_ID_NONE: -1,
    query: vi.fn(async () => []),
    update: vi.fn(async () => ({ id: 42 })),
  },
  contextMenus: {
    create: vi.fn((_props: chrome.contextMenus.CreateProperties, cb?: () => void) => cb?.()),
    update: vi.fn((_id: string, _props: Parameters<typeof chrome.contextMenus.update>[1], cb?: () => void) => cb?.()),
    removeAll: vi.fn((cb?: () => void) => cb?.()),
    onClicked: { addListener: vi.fn() },
  },
  action: {
    onClicked: { addListener: vi.fn() },
  },
  commands: {
    onCommand: { addListener: vi.fn() },
  },
};

Object.defineProperty(globalThis, 'chrome', {
  value: chromeMock,
  writable: true,
});

beforeEach(() => {
  for (const key of Object.keys(mockLocalStorage)) delete mockLocalStorage[key];
  for (const key of Object.keys(mockSessionStorage)) delete mockSessionStorage[key];
  vi.clearAllMocks();
});
