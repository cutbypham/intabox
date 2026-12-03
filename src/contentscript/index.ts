function isNonEmptyText(value: string | null | undefined): value is string {
  return Boolean(value && value.trim().length > 0);
}

function findAnchorText(targetUrl: string, node: Node | null, direction: 'up' | 'down' | 'both'): string | null {
  if (!node) return null;
  try {
    if (node instanceof HTMLAnchorElement) {
      if (node.href === targetUrl && isNonEmptyText(node.textContent)) {
        return node.textContent;
      }
      return null;
    }

    if (direction === 'down' || direction === 'both') {
      for (const child of Array.from(node.childNodes)) {
        const found = findAnchorText(targetUrl, child, 'down');
        if (isNonEmptyText(found)) return found;
      }
    }

    if ((direction === 'up' || direction === 'both') && node.parentElement) {
      return findAnchorText(targetUrl, node.parentElement, 'up');
    }
  } catch {
    return null;
  }
  return null;
}

function cleanText(text: string | null | undefined): string | null {
  if (!text) return null;
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized || null;
}

function resolveLinkTitle(targetUrl: string): string {
  try {
    const selectionNode = window.getSelection()?.focusNode ?? null;
    const nearSelection = cleanText(findAnchorText(targetUrl, selectionNode, 'both'));
    if (nearSelection) return nearSelection;

    for (const link of Array.from(document.links)) {
      if (new URL(link.href, document.baseURI).href === targetUrl) {
        const text = cleanText(link.textContent);
        if (text) return text;
      }
    }
  } catch {
    // Fallback to raw URL
  }
  return targetUrl;
}

const win = window as Window & { __intaboxContentScriptLoaded?: boolean };
if (!win.__intaboxContentScriptLoaded) {
  win.__intaboxContentScriptLoaded = true;
  chrome.runtime.onMessage.addListener((message: { type?: string; url?: string }, _sender, sendResponse) => {
    if (message?.type === 'getLinkTitle' && message.url) {
      sendResponse({ url: message.url, title: resolveLinkTitle(message.url) });
    }
    return false;
  });
}
