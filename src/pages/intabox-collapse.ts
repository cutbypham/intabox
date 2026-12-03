import { callCore } from '@/shared/rpc.ts';

const COLLAPSE_THRESHOLD = 10;
const COLLAPSED_VISIBLE_TABS = 5;

async function initLongGroupCollapse(): Promise<void> {
  const collapseLongGroups = (await callCore('getSetting', 'collapseLongGroups')) !== 'false';
  if (!collapseLongGroups) return;

  const setupGroup = (group: Element): void => {
    const header = group.querySelector<HTMLElement>('.tabGroupHeader');
    const tabList = group.querySelector<HTMLElement>('.tabList');
    const trailingDropZone = tabList?.nextElementSibling as HTMLElement | null;
    if (!header || !tabList || !trailingDropZone) return;

    let toggle = group.querySelector<HTMLButtonElement>('.collapse-group-toggle');
    if (!toggle) {
      toggle = document.createElement('button');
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
      header.appendChild(toggle);

      toggle.addEventListener('click', event => {
        event.stopPropagation();
        const nextCollapsed = toggle!.getAttribute('aria-expanded') === 'true';
        group.setAttribute('data-collapse-manual', nextCollapsed ? 'collapsed' : 'expanded');
        setupGroup(group);
      });
    }

    const rows = Array.from(tabList.querySelectorAll<HTMLElement>(':scope > .tab'));
    const manuallySetState = group.getAttribute('data-collapse-manual');
    const collapsed = manuallySetState
      ? manuallySetState === 'collapsed'
      : rows.length > COLLAPSE_THRESHOLD;

    rows.forEach((row, index) => {
      row.style.display = collapsed && index >= COLLAPSED_VISIBLE_TABS ? 'none' : 'table-row';
    });
    trailingDropZone.style.display = collapsed ? 'none' : '';

    const hiddenCount = Math.max(0, rows.length - COLLAPSED_VISIBLE_TABS);
    toggle.style.display = rows.length > COLLAPSED_VISIBLE_TABS ? '' : 'none';
    toggle.textContent = collapsed ? `Show all (${hiddenCount} more)` : 'Show less';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', collapsed ? `Show all ${rows.length} tabs in this group` : 'Show fewer tabs in this group');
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
