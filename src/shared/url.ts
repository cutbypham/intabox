import { NEW_TAB_URL_PREFIXES, RESTRICTED_URL_PREFIXES } from './constants.ts';
import type { TabGroup } from './types.ts';

const ID_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';

const TWO_PART_TLDS = ['.com', '.co.uk', '.org.uk', '.net', '.org', '.de', '.ru', '.info', '.xyz', '.nl'];

export function createId(length = 22): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ID_ALPHABET[bytes[i] & 63];
  }
  return out;
}

export function createUuid(): string {
  return crypto.randomUUID();
}

export function trimWhitespace(value: string | null | undefined): string {
  return value ? value.trim() : '';
}

export function sanitizeTitle(title: string | null | undefined): string {
  if (!title) return '';
  // eslint-disable-next-line no-control-regex
  return title.replace(/[\x00-\x1F\x7F-\x9F]/g, '');
}

export function getExtensionBaseUrl(): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    const intaboxUrl = chrome.runtime.getURL('intabox.html');
    return intaboxUrl.slice(0, intaboxUrl.length - 'intabox.html'.length);
  }
  return 'chrome-extension://intabox/';
}

export function getIntaboxPageUrl(): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    return chrome.runtime.getURL('intabox.html');
  }
  return `${getExtensionBaseUrl()}intabox.html`;
}

export function isIntaboxPageUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.startsWith(getIntaboxPageUrl());
}

export function isExtensionOwnUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.startsWith(getExtensionBaseUrl());
}

export function isFirefoxExtension(): boolean {
  return getExtensionBaseUrl().startsWith('moz-extension:');
}

export function isNewTabUrl(url: string | undefined): boolean {
  if (!url) return true;
  return NEW_TAB_URL_PREFIXES.some(prefix => url.startsWith(prefix));
}

export function isRestrictedUrl(url: string | undefined): boolean {
  if (!url) return true;
  if (url.startsWith('chrome-devtools:')) return true;
  return RESTRICTED_URL_PREFIXES.some(prefix => url.startsWith(prefix));
}

export function normalizeUrl(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('about:reader?url=')) {
    return decodeURIComponent(rawUrl.slice('about:reader?url='.length));
  }
  const placeholderPrefix = `${getExtensionBaseUrl()}placeholder.html?`;
  if (rawUrl.startsWith(placeholderPrefix)) {
    return new URLSearchParams(rawUrl.slice(rawUrl.indexOf('?'))).get('url') ?? '';
  }
  if (!rawUrl.includes(':')) {
    return `https://${rawUrl}`;
  }
  return rawUrl;
}

export function toRestorableUrl(url: string, usePlaceholderForRestricted: boolean): string {
  if (usePlaceholderForRestricted && (url.toLowerCase().startsWith('file:') || isRestrictedUrl(url))) {
    return `${getExtensionBaseUrl()}placeholder.html?url=${encodeURI(url)}`;
  }
  return url;
}

export function extractHost(rawUrl: string | undefined): string {
  if (!rawUrl) return 'undefined';
  let value = rawUrl;
  if (value.startsWith('//')) value = `http:${value}`;
  if (!value.includes('://')) value = `http://${value}`;
  value = value.slice(value.indexOf('://') + 3);
  const slashIdx = value.indexOf('/');
  if (slashIdx !== -1) value = value.slice(0, slashIdx);
  const colonIdx = value.indexOf(':');
  if (colonIdx !== -1) value = value.slice(0, colonIdx);
  const queryIdx = value.indexOf('?');
  if (queryIdx !== -1) value = value.slice(0, queryIdx);
  const hashIdx = value.indexOf('#');
  if (hashIdx !== -1) value = value.slice(0, hashIdx);
  return value.toLowerCase();
}

export function extractDomain(rawUrl: string | undefined): string {
  const host = extractHost(rawUrl);
  return host.startsWith('www.') ? host.slice(4) : host;
}

export function extractRootDomain(rawUrl: string | undefined): string {
  let host = extractHost(rawUrl);
  for (const tld of TWO_PART_TLDS) {
    if (host.endsWith(tld)) {
      let prefix = host.slice(0, host.length - tld.length);
      const lastDot = prefix.lastIndexOf('.');
      if (lastDot !== -1) {
        prefix = prefix.slice(lastDot + 1);
      }
      host = prefix + tld;
      break;
    }
  }
  return host.startsWith('www.') ? host.slice(4) : host;
}

export function sanitizeFaviconUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  if (trimmed.toLowerCase().startsWith('data:image/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function getFaviconUrl(pageUrl: string, size = 32, favIconUrl?: string): string {
  if (!pageUrl) return 'images/globe.png';
  try {
    const parsed = new URL(pageUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'images/globe.png';
    }
    if (
      typeof chrome !== 'undefined' &&
      chrome.runtime?.getURL &&
      getExtensionBaseUrl().startsWith('chrome-extension:')
    ) {
      const url = new URL(chrome.runtime.getURL('/_favicon/'));
      url.searchParams.set('pageUrl', pageUrl);
      url.searchParams.set('size', String(size));
      return url.toString();
    }
    const safeFavicon = sanitizeFaviconUrl(favIconUrl);
    if (safeFavicon) {
      return safeFavicon;
    }
  } catch {
    return 'images/globe.png';
  }
  return 'images/globe.png';
}

export const compareTabGroups = (a: TabGroup, b: TabGroup): number =>
  Number(Boolean(b.starred)) - Number(Boolean(a.starred)) ||
  (a.starred && b.starred ? (b.starredDate ?? 0) - (a.starredDate ?? 0) : 0) ||
  b.createDate - a.createDate;
