import {
  createClickableLink,
  createCollapsibleSection,
  createPageHeader,
  createSpacer,
  createTopLeftLogo,
} from '@/shared/dom.ts';
import { callCore } from '@/shared/rpc.ts';
import { initTheme } from '@/shared/theme.ts';
import { extractHost, normalizeUrl, sanitizeTitle } from '@/shared/url.ts';

initTheme();

async function initImportExport(): Promise<void> {
  const contentArea = document.getElementById('contentAreaDiv');
  if (!contentArea) return;

  const state = await callCore('getState');

  contentArea.style.paddingTop = '0px';
  contentArea.style.paddingLeft = '0px';
  contentArea.style.paddingBottom = '30px';

  const body = document.createElement('div');
  body.style.paddingTop = '14px';
  body.style.paddingLeft = '36px';

  // Import panel
  const importPanel = document.createElement('div');
  const importInfo = document.createElement('div');
  importInfo.style.paddingBottom = '10px';
  importInfo.textContent = 'Paste in a list of URLs and then click Import below';

  const importTextarea = document.createElement('textarea');
  importTextarea.style.width = '800px';
  importTextarea.style.height = '200px';

  const importBtn = createClickableLink('Import', 16, () => {
    void (async () => {
      await callCore('importUrls', importTextarea.value);
      await callCore('openIntabox', false);
      setTimeout(() => window.close(), 100);
    })();
  });

  importPanel.append(importInfo, importTextarea, importBtn);

  // Export panel
  const exportPanel = document.createElement('div');
  exportPanel.style.paddingBottom = '30px';

  const exportNote = document.createElement('div');
  exportNote.style.paddingBottom = '10px';
  exportNote.textContent =
    'The following list of URLs can also be imported back into Intabox on this or a different computer';

  const exportTextarea = document.createElement('textarea');
  exportTextarea.style.width = '800px';
  exportTextarea.style.height = '500px';
  exportTextarea.value = state.tabGroups
    .map(group => {
      const header = group.label?.trim() ? `# ${sanitizeTitle(group.label.trim())}\n` : '';
      const lines = group.tabsMeta
        .map(tab => {
          const base = tab.url;
          const host = extractHost(normalizeUrl(tab.url));
          return host !== tab.title ? `${base} | ${sanitizeTitle(tab.title)}\n` : `${base}\n`;
        })
        .join('');
      return `${header}${lines}`;
    })
    .join('\n');

  exportPanel.append(exportNote, exportTextarea);

  body.append(
    createCollapsibleSection(false, 'Import URLs', importPanel),
    createSpacer(16),
    createCollapsibleSection(true, 'Export URLs', exportPanel),
  );

  contentArea.append(createTopLeftLogo(), createPageHeader('Import / Export'), body);
}

void initImportExport();
