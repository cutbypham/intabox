import { callCore } from './rpc.ts';
import type { Settings, ThemeSetting } from './types.ts';

const THEME_STORAGE_KEY = 'intabox_theme';

export function isValidThemeSetting(value: unknown): value is ThemeSetting {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function applyTheme(theme: ThemeSetting): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') {
    root.dataset.theme = theme;
  } else {
    delete root.dataset.theme;
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

export function initTheme(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      const cached = localStorage.getItem(THEME_STORAGE_KEY);
      if (isValidThemeSetting(cached)) {
        applyTheme(cached);
      }
    }
  } catch {
    // Ignore storage access errors
  }

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged?.addListener) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes.settings?.newValue) return;
      const nextSettings = changes.settings.newValue as Settings;
      applyTheme(isValidThemeSetting(nextSettings.theme) ? nextSettings.theme : 'system');
    });
  }

  void callCore('getSetting', 'theme')
    .then(theme => {
      applyTheme(isValidThemeSetting(theme) ? theme : 'system');
    })
    .catch(() => {
      // Ignore transient RPC startup errors
    });
}
