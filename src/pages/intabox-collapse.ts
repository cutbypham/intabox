import { callCore } from '@/shared/rpc.ts';

const COLLAPSE_THRESHOLD = 10;

async function initLongGroupCollapse(): Promise<void> {
  const collapseLongGroups = (await callCore('getSetting', 'collapseLongGroups')) !== 'false';
  if (!collapseLongGroups) return;

  const setupGroup = (group: Element): void => {
    if (group.querySelector('.collapse-group-toggle')) return;

    const header = group.querySelector<HTMLElement>('.tabGroupHeader');
    const tabList = group.querySelector<HTMLElement>('.tabList');
    const trailingDropZone = tabList?.nextElementSibling as HTMLElement | null;
    if (!header || !tabList || !trailingDropZone) return;

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'collapse-group-toggle';
    toggle.style.marginLeft = '12px';
    toggle.style.padding = '2px 6px';
    toggle.style.border = '1px solid var(--border-color)';
    toggle.style.borderRadius = '4px';
    toggle.style.background = 'transparent';
    toggle.style.color = 'var(--text-color-weak)';
    toggle.style.font = 'inherit';
    toggle.style.fontSize = '12px';

    const setCollapsed = (collapsed: boolean): void => {
      tabList.style.display = collapsed ? 'none' : '';
      trailingDropZone.style.display = collapsed ? 'none' : '';
      toggle.textContent = collapsed ? 'Show tabs' : 'Hide tabs';
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.setAttribute('aria-label', collapsed ? 'Show tabs in this group' : 'Hide tabs in this group');
      group.setAttribute('data-collapse-processed', 'true');
    };

    toggle.addEventListener('click', event => {
      event.stopPropagation();
      setCollapsed(toggle.getAttribute('aria-expanded') === 'true');
    });
    header.appendChild(toggle);

    const tabCount = tabList.querySelectorAll('.tab').length;
    if (tabCount > COLLAPSE_THRESHOLD && group.getAttribute('data-collapse-processed') !== 'true') {
      setCollapsed(true);
    } else {
      setCollapsed(false);
      if (tabCount <= COLLAPSE_THRESHOLD) {
        group.removeAttribute('data-collapse-processed');
      }
    }
  };

  const scanGroups = (): void => {
    document.querySelectorAll('.tabGroup').forEach(setupGroup);
  };

  const observer = new MutationObserver(scanGroups);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scanGroups();
}

void initLongGroupCollapse().catch(error => {
  console.error('Failed to initialize long tab group collapsing:', error);
});
