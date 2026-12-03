import { compareTabGroups, normalizeUrl } from '@/shared/url.ts';
import type { ExtensionState, Settings, TabGroup } from '@/shared/types.ts';
import { AsyncMutex } from './mutex.ts';

function parseStoredJson<T>(raw: unknown, fallback: T): T {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  if (typeof raw === 'object') {
    return raw as T;
  }
  return fallback;
}

function sanitizeStateInPlace(state: ExtensionState): boolean {
  let changed = false;
  if (!Array.isArray(state.tabGroups)) {
    state.tabGroups = [];
    return true;
  }

  for (const group of state.tabGroups) {
    if (Array.isArray(group.tabsMeta) && group.tabsMeta.some(t => !t)) {
      group.tabsMeta = group.tabsMeta.filter(Boolean);
      changed = true;
    }
  }

  const beforeCount = state.tabGroups.length;
  state.tabGroups = state.tabGroups.filter(g => Array.isArray(g.tabsMeta) && g.tabsMeta.length > 0);
  if (state.tabGroups.length !== beforeCount) {
    changed = true;
  }

  const sorted = [...state.tabGroups].sort(compareTabGroups);
  if (!sorted.every((group, idx) => group === state.tabGroups[idx])) {
    state.tabGroups = sorted;
    changed = true;
  }

  return changed;
}

export class StorageEngine {
  readonly stateMutex = new AsyncMutex();
  readonly settingsMutex = new AsyncMutex();

  private cachedState: ExtensionState | null = null;
  private cachedSettings: Settings | null = null;
  private urlIndex = new Set<string>();
  private hydrationPromise: Promise<void> | null = null;

  resetCache(): void {
    this.cachedState = null;
    this.cachedSettings = null;
    this.urlIndex.clear();
    this.hydrationPromise = null;
  }

  async ensureHydrated(): Promise<void> {
    if (this.cachedState !== null && this.cachedSettings !== null) return;
    if (!this.hydrationPromise) {
      this.hydrationPromise = this.hydrateFromStorage().finally(() => {
        this.hydrationPromise = null;
      });
    }
    await this.hydrationPromise;
  }

  private async hydrateFromStorage(): Promise<void> {
    const raw = await chrome.storage.local.get(['state', 'settings', 'installDate']);
    const state = parseStoredJson<ExtensionState>(raw.state, { tabGroups: [] });
    const settings = parseStoredJson<Settings>(raw.settings, {});
    const stateDirty = sanitizeStateInPlace(state);

    this.cachedState = state;
    this.cachedSettings = settings;
    this.rebuildUrlIndex();

    const pendingWrites: Record<string, unknown> = {};
    if (stateDirty) {
      pendingWrites.state = JSON.stringify(state);
    }
    if (!raw.installDate) {
      pendingWrites.installDate = Date.now();
    }
    if (Object.keys(pendingWrites).length > 0) {
      await chrome.storage.local.set(pendingWrites);
    }
  }

  private rebuildUrlIndex(): void {
    this.urlIndex.clear();
    if (!this.cachedState) return;
    for (const group of this.cachedState.tabGroups) {
      for (const tab of group.tabsMeta) {
        this.urlIndex.add(normalizeUrl(tab.url));
      }
    }
  }

  async getState(): Promise<ExtensionState> {
    await this.ensureHydrated();
    return this.cachedState!;
  }

  async saveState(nextState: ExtensionState): Promise<void> {
    sanitizeStateInPlace(nextState);
    this.cachedState = nextState;
    this.rebuildUrlIndex();
    await chrome.storage.local.set({ state: JSON.stringify(nextState) });
  }

  hasSavedUrl(normalizedUrl: string): boolean {
    return this.urlIndex.has(normalizedUrl);
  }

  addUrlsToIndex(urls: string[]): void {
    for (const url of urls) {
      this.urlIndex.add(url);
    }
  }

  async getSettings(): Promise<Settings> {
    await this.ensureHydrated();
    return this.cachedSettings!;
  }

  async saveSettings(nextSettings: Settings): Promise<void> {
    this.cachedSettings = nextSettings;
    await chrome.storage.local.set({ settings: JSON.stringify(nextSettings) });
  }

  async getLastSeenVersion(): Promise<string | undefined> {
    const res = await chrome.storage.local.get(['lastSeenVersion']);
    return typeof res.lastSeenVersion === 'string' ? res.lastSeenVersion : undefined;
  }

  async setLastSeenVersion(version: string): Promise<void> {
    await chrome.storage.local.set({ lastSeenVersion: version });
  }
}

export const storage = new StorageEngine();

export async function getSessionValue<T>(key: string): Promise<T | undefined> {
  if (chrome.storage?.session) {
    const res = await chrome.storage.session.get([key]);
    return res[key] as T | undefined;
  }
  const res = await chrome.storage.local.get(['sessionStore']);
  const store = (res.sessionStore as Record<string, unknown> | undefined) ?? {};
  return store[key] as T | undefined;
}

export async function setSessionValue(key: string, value: unknown): Promise<void> {
  if (chrome.storage?.session) {
    await chrome.storage.session.set({ [key]: value });
    return;
  }
  const res = await chrome.storage.local.get(['sessionStore']);
  const store = (res.sessionStore as Record<string, unknown> | undefined) ?? {};
  store[key] = value;
  await chrome.storage.local.set({ sessionStore: store });
}

export async function removeSessionValue(key: string): Promise<void> {
  if (chrome.storage?.session) {
    await chrome.storage.session.remove([key]);
    return;
  }
  const res = await chrome.storage.local.get(['sessionStore']);
  const store = (res.sessionStore as Record<string, unknown> | undefined) ?? {};
  delete store[key];
  await chrome.storage.local.set({ sessionStore: store });
}

export async function clearSessionStore(): Promise<void> {
  if (chrome.storage?.session) {
    await chrome.storage.session.clear();
    return;
  }
  await chrome.storage.local.remove(['sessionStore']);
}

export function getUnstarredInsertIndex(tabGroups: TabGroup[]): number {
  const firstUnstarred = tabGroups.findIndex(group => !group.starred);
  return firstUnstarred === -1 ? tabGroups.length : firstUnstarred;
}
