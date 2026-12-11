import { initTheme } from '@/shared/theme.ts';

initTheme();

function initPlaceholder(): void {

  const url = new URLSearchParams(window.location.search).get('url') ?? '';
  const urlInput = document.getElementById('urlInput') as HTMLInputElement | null;
  const filenameEl = document.getElementById('filename');
  const copyBtn = document.getElementById('copyButton');

  if (urlInput) {
    urlInput.value = url;
  }

  let filename = decodeURIComponent(url);
  for (const sep of ['/', '\\']) {
    if (filename.includes(sep)) {
      filename = filename.slice(filename.lastIndexOf(sep) + 1);
    }
  }

  document.title = filename || 'Placeholder';
  if (filenameEl) {
    filenameEl.textContent = filename;
  }

  if (copyBtn && urlInput) {
    copyBtn.onclick = () => {
      urlInput.select();
      void navigator.clipboard.writeText(urlInput.value);
    };
  }
}

initPlaceholder();
