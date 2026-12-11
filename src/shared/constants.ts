import type { RequiredSettingMap, Settings } from './types.ts';

declare const __INTABOX_BUILD_ID__: string | undefined;

export const EXTENSION_VERSION = '1.0.0';
export const BUILD_ID = typeof __INTABOX_BUILD_ID__ !== 'undefined' ? __INTABOX_BUILD_ID__ : EXTENSION_VERSION;
export const APP_NAME = 'Intabox';
export const INTABOX_REPO_URL = 'https://github.com/cutbypham/intabox';
export const CHROME_NEW_TAB = 'chrome://newtab/';

export const LONG_GROUP_COLLAPSE_THRESHOLD = 8;
export const COLLAPSED_PREVIEW_COUNT = 5;

export const DEFAULT_SETTINGS: RequiredSettingMap = {
  restoreWindow: 'newWindow',
  pinnedTabs: 'ignore',
  startupLaunch: 'displayIntabox',
  restoreRemoval: 'default',
  duplicates: 'allow',
  collapseLongGroups: 'collapse',
  theme: 'system',
  pinned: 'true',
};

export function getSettingOrDefault<K extends keyof RequiredSettingMap>(
  settings: Settings,
  key: K,
): RequiredSettingMap[K] {
  return (settings[key] ?? DEFAULT_SETTINGS[key]) as RequiredSettingMap[K];
}

export const NEW_TAB_URL_PREFIXES = [
  'about:newtab',
  'about:home',
  'about:welcome',
  'about:welcomeback',
  'about:blank',
  'chrome://newtab/',
  'chrome://new-tab-page/',
  'edge://newtab/',
  'edge://new-tab-page/',
] as const;

const RESTRICTED_BROWSER_SUBPAGES = [
  'newtab', 'new-tab-page', 'print', 'network-error', 'badcastcrash',
  'inducebrowsercrashforrealz', 'crash', 'crashdump', 'kill', 'hang',
  'shorthang', 'gpuclean', 'gpucrash', 'gpuhang', 'memory-exhaust',
  'memory-pressure-critical', 'memory-pressure-moderate', 'ppapiflashcrash',
  'ppapiflashhang', 'quit', 'restart',
] as const;

export const RESTRICTED_URL_PREFIXES = [
  'javascript:',
  'about:',
  ...['chrome://', 'edge://'].flatMap(scheme => RESTRICTED_BROWSER_SUBPAGES.map(page => `${scheme}${page}/`)),
] as const;
