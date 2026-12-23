import {
  APP_NAME,
  COLLAPSED_PREVIEW_COUNT,
  INTABOX_REPO_URL,
  LONG_GROUP_COLLAPSE_THRESHOLD,
} from '@/shared/constants.ts';
import {
  DragController,
  type DragPayload,
  clearChildren,
  createBrandText,
  createClickableLink,
  createDragBadgeGhost,
  createPageHeader,
  createSvgIcon,
  createTopLeftLogo,
  insertAtIndex,
  isPrimaryMouseButton,
  measureTextWidth,
} from '@/shared/dom.ts';
import { callCore, onStateChange } from '@/shared/rpc.ts';
import { initTheme } from '@/shared/theme.ts';
import {
  type PreparedSearchQuery,
  getPreparedFuzzyMatchIndices,
  prepareSearchQuery,
  scorePreparedBestFuzzy,
  scorePreparedFuzzy,
} from '@/shared/search.ts';
import type {
  CollapseLongGroupsSetting,
  StateMutation,
  TabGroup,
  TabGroupType,
  TabMeta,
  TabSelectionGroup,
} from '@/shared/types.ts';
import {
  getFaviconUrl,
  isFirefoxExtension,
  normalizeUrl,
  sanitizeTitle,
  toRestorableUrl,
  trimWhitespace,
} from '@/shared/url.ts';

const dragController = new DragController();
let cachedUsePlaceholder = false;
let cachedRestoreRemoval: 'default' | 'keep' = 'default';
let cachedCollapseLongGroups: CollapseLongGroupsSetting = 'collapse';

function formatGroupTabCount(count: number): string {
  return count === 1 ? '1 tab' : `${count} tabs`;
}

function applyDomOrder(parent: HTMLElement, orderedElements: HTMLElement[]): void {
  const currentChildren = parent.children;
  for (let i = 0; i < orderedElements.length; i++) {
    const expected = orderedElements[i];
    if (currentChildren[i] !== expected) {
      parent.insertBefore(expected, currentChildren[i] ?? null);
    }
  }
}

function renderHighlightedText(
  el: HTMLElement,
  text: string,
  lowerText: string,
  prepared: PreparedSearchQuery | null,
): boolean {
  const indices = getPreparedFuzzyMatchIndices(prepared, lowerText);
  if (indices.length === 0) {
    el.textContent = text;
    return false;
  }

  const fragment = document.createDocumentFragment();
  let cursor = 0;
  let i = 0;

  while (i < indices.length) {
    const start = indices[i];
    if (start > cursor) {
      fragment.appendChild(document.createTextNode(text.slice(cursor, start)));
    }
    let end = start + 1;
    while (i + 1 < indices.length && indices[i + 1] === end) {
      i++;
      end++;
    }
    const mark = document.createElement('mark');
    mark.className = 'search-highlight';
    mark.textContent = text.slice(start, end);
    fragment.appendChild(mark);
    cursor = end;
    i++;
  }

  if (cursor < text.length) {
    fragment.appendChild(document.createTextNode(text.slice(cursor)));
  }

  el.replaceChildren(fragment);
  return true;
}

function hasWindowModifier(event: MouseEvent | KeyboardEvent): boolean {
  return event.ctrlKey || event.shiftKey || event.metaKey;
}

class InlineEditableTitle {
  readonly div: HTMLDivElement;
  private readonly textEl: HTMLDivElement;
  private value: string;
  private valueLower = '';
  private hasHighlight = false;
  private editing = false;
  private backupValue = '';

  constructor(options: {
    parent: HTMLElement;
    initialValue: string | undefined;
    fontSizePx: number;
    fontWeight: string;
    className: string;
    isLocked: () => boolean;
    onSave: (nextValue: string) => Promise<void> | void;
  }) {
    this.value = trimWhitespace(options.initialValue);

    const wrapper = document.createElement('div');
    wrapper.style.display = 'inline-block';
    wrapper.style.position = 'relative';
    wrapper.style.overflow = 'hidden';

    const textEl = document.createElement('div');
    textEl.className = options.className;
    textEl.style.textDecoration = 'none';
    textEl.style.display = 'block';
    textEl.style.whiteSpace = 'nowrap';
    textEl.style.fontSize = `${options.fontSizePx}px`;
    textEl.style.fontWeight = options.fontWeight;
    textEl.style.overflow = 'hidden';

    wrapper.appendChild(textEl);
    options.parent.appendChild(wrapper);

    this.div = wrapper;
    this.textEl = textEl;

    this.setValue(this.value, false, true, options.onSave);

    textEl.ondblclick = () => {
      if (this.editing || options.isLocked()) return false;
      this.startEditing(options.fontSizePx, options.fontWeight, options.className, options.onSave);
      return false;
    };
  }

  startEditing(
    fontSizePx = 24,
    fontWeight = '300',
    className = 'tabGroupTitleText',
    onSave?: (nextValue: string) => Promise<void> | void,
  ): void {
    if (this.editing) return;
    this.editing = true;

    const input = document.createElement('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = 'Group name';
    input.className = className;
    input.style.left = '0px';
    input.style.position = 'absolute';
    input.style.top = '0px';
    input.style.width = `${Math.max(this.textEl.offsetWidth, 20)}px`;
    input.style.height = `${Math.max(this.textEl.offsetHeight, 24)}px`;
    input.style.overflow = 'hidden';
    input.style.border = 'none';
    input.style.borderBottom = '1px solid var(--border-strong)';
    input.style.borderRadius = '0';
    input.style.padding = '0';
    input.style.margin = '0';
    input.style.background = 'transparent';
    input.style.fontSize = `${fontSizePx}px`;
    input.style.fontWeight = fontWeight;
    input.value = this.value;
    this.backupValue = this.value;

    clearChildren(this.textEl);
    this.textEl.innerHTML = '&nbsp;';
    this.textEl.style.width = '1px';
    this.div.appendChild(input);

    const resize = (val: string) => {
      const width = Math.max(measureTextWidth(val || input.placeholder, fontSizePx, fontWeight) + 20, 80);
      input.style.width = `${width}px`;
      this.div.style.width = `${width}px`;
    };

    resize(this.value);

    input.oninput = () => {
      this.value = input.value;
      resize(this.value);
    };

    input.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Escape' || event.key === 'Esc') {
        input.value = this.backupValue;
        this.value = this.backupValue;
        input.blur();
      } else if (event.key === 'Enter') {
        input.blur();
      }
    };

    input.onblur = () => {
      if (input.parentNode === this.div) {
        this.div.removeChild(input);
      }
      this.setValue(this.value, false, false, onSave);
      setTimeout(() => {
        this.editing = false;
      }, 200);
    };

    setTimeout(() => {
      input.focus();
      input.select();
    }, 50);
  }

  setValue(
    rawValue: string | undefined,
    fixedWidth: boolean,
    skipSave: boolean,
    onSave?: (nextValue: string) => Promise<void> | void,
  ): void {
    this.value = trimWhitespace(rawValue);
    this.valueLower = this.value.toLowerCase();
    this.hasHighlight = false;
    if (this.value === '') {
      this.textEl.innerHTML = '&nbsp;';
    } else {
      this.textEl.textContent = this.value;
    }

    if (fixedWidth && this.value === '') {
      const width = Math.max(measureTextWidth(this.value, 24, '300'), 20);
      this.textEl.style.width = `${width}px`;
      this.div.style.width = `${width}px`;
    } else {
      this.textEl.style.width = 'auto';
      this.div.style.width = 'auto';
    }

    if (!skipSave && onSave) {
      void onSave(this.value);
    }
  }

  setSearchHighlight(prepared: PreparedSearchQuery | null): void {
    if (this.editing || this.value === '') return;
    if (!prepared) {
      if (!this.hasHighlight) return;
      this.textEl.textContent = this.value;
      this.hasHighlight = false;
      return;
    }
    this.hasHighlight = renderHighlightedText(this.textEl, this.value, this.valueLower, prepared);
  }
}

class SelectionManager {
  private readonly selectedIds = new Set<string>();
  private lastClickedTabId: string | null = null;
  private onChangeCallback: (() => void) | null = null;

  onChange(cb: () => void): void {
    this.onChangeCallback = cb;
  }

  has(tabId: string): boolean {
    return this.selectedIds.has(tabId);
  }

  size(): number {
    return this.selectedIds.size;
  }

  getSelectedSet(): Set<string> {
    return new Set(this.selectedIds);
  }

  setSelected(tabId: string, selected: boolean, silent = false): void {
    if (selected) {
      this.selectedIds.add(tabId);
    } else {
      this.selectedIds.delete(tabId);
    }
    if (!silent) {
      this.onChangeCallback?.();
    }
  }

  replaceAll(nextIds: Iterable<string>): void {
    const nextSet = nextIds instanceof Set ? nextIds : new Set(nextIds);
    if (nextSet.size === this.selectedIds.size) {
      let identical = true;
      for (const id of nextSet) {
        if (!this.selectedIds.has(id)) {
          identical = false;
          break;
        }
      }
      if (identical) return;
    }
    this.selectedIds.clear();
    for (const id of nextSet) {
      this.selectedIds.add(id);
    }
    this.onChangeCallback?.();
  }

  toggleWithShift(tabId: string, checked: boolean, shiftKey: boolean, orderedVisibleIds: string[]): void {
    if (shiftKey && this.lastClickedTabId && orderedVisibleIds.includes(this.lastClickedTabId)) {
      const fromIdx = orderedVisibleIds.indexOf(this.lastClickedTabId);
      const toIdx = orderedVisibleIds.indexOf(tabId);
      if (fromIdx !== -1 && toIdx !== -1) {
        const start = Math.min(fromIdx, toIdx);
        const end = Math.max(fromIdx, toIdx);
        for (let i = start; i <= end; i++) {
          if (checked) {
            this.selectedIds.add(orderedVisibleIds[i]);
          } else {
            this.selectedIds.delete(orderedVisibleIds[i]);
          }
        }
        this.lastClickedTabId = tabId;
        this.onChangeCallback?.();
        return;
      }
    }

    this.setSelected(tabId, checked, true);
    this.lastClickedTabId = tabId;
    this.onChangeCallback?.();
  }

  pruneTo(validTabIds: Set<string>): void {
    if (this.selectedIds.size === 0 && this.lastClickedTabId === null) return;
    let changed = false;
    for (const id of this.selectedIds) {
      if (!validTabIds.has(id)) {
        this.selectedIds.delete(id);
        changed = true;
      }
    }
    if (this.lastClickedTabId && !validTabIds.has(this.lastClickedTabId)) {
      this.lastClickedTabId = null;
    }
    if (changed) {
      this.onChangeCallback?.();
    }
  }

  clear(): void {
    if (this.selectedIds.size === 0) return;
    this.selectedIds.clear();
    this.lastClickedTabId = null;
    this.onChangeCallback?.();
  }
}

class MarqueeSelector {
  private readonly boxEl: HTMLDivElement;
  private active = false;
  private startPageX = 0;
  private startPageY = 0;
  private lastClientX = 0;
  private lastClientY = 0;
  private baseSelected = new Set<string>();
  private rowSnapshots: Array<{ tabId: string; left: number; top: number; right: number; bottom: number }> = [];
  private rafId: number | null = null;
  private autoScrollRafId: number | null = null;

  constructor(
    private readonly selection: SelectionManager,
    private readonly getTabRows: () => Array<{ tabId: string; rowEl: HTMLElement }>,
  ) {
    this.boxEl = document.createElement('div');
    this.boxEl.className = 'marquee-selection-box';
    this.boxEl.style.display = 'none';
    document.body.appendChild(this.boxEl);
    this.attach();
  }

  private shouldIgnoreTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return Boolean(
      target.closest(
        'input, textarea, button, select, a, img, .clickable, .tab.is-selected, .tabGroup.is-group-selected, .tabGroup:not(.group-locked) .tabGroupHeader, .tabGroupTitleText, .selection-bar, #settingsDiv, .top-search-wrap, .shortcuts-modal-backdrop',
      ),
    );
  }

  private captureSnapshots(): void {
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    this.rowSnapshots = this.getTabRows().map(({ tabId, rowEl }) => {
      const rect = rowEl.getBoundingClientRect();
      return {
        tabId,
        left: rect.left + scrollX,
        top: rect.top + scrollY,
        right: rect.right + scrollX,
        bottom: rect.bottom + scrollY,
      };
    });
  }

  private attach(): void {
    document.addEventListener('mousedown', event => {
      if (!isPrimaryMouseButton(event) || dragController.isDragging) return;
      if (this.shouldIgnoreTarget(event.target)) return;

      const startClientX = event.clientX;
      const startClientY = event.clientY;
      this.lastClientX = startClientX;
      this.lastClientY = startClientY;
      this.startPageX = startClientX + window.scrollX;
      this.startPageY = startClientY + window.scrollY;
      const additive = event.shiftKey || event.ctrlKey || event.metaKey;

      const onMouseMove = (moveEvent: MouseEvent) => {
        this.lastClientX = moveEvent.clientX;
        this.lastClientY = moveEvent.clientY;
        const dx = moveEvent.clientX - startClientX;
        const dy = moveEvent.clientY - startClientY;

        if (!this.active && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
          this.active = true;
          document.body.classList.add('is-marquee-selecting');
          this.baseSelected = additive ? this.selection.getSelectedSet() : new Set<string>();
          this.captureSnapshots();
          this.boxEl.style.display = 'block';
          this.startAutoScroll();
        }

        if (!this.active) return;
        moveEvent.preventDefault();
        this.scheduleFrame();
      };

      const onMouseUp = () => {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);

        if (this.rafId !== null) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        if (this.autoScrollRafId !== null) {
          cancelAnimationFrame(this.autoScrollRafId);
          this.autoScrollRafId = null;
        }

        if (this.active) {
          this.flushFrame();
          this.active = false;
          this.boxEl.style.display = 'none';
          document.body.classList.remove('is-marquee-selecting');
          this.rowSnapshots = [];

          // Swallow stray post-marquee click so links/checkboxes aren't toggled on release
          window.addEventListener(
            'click',
            clickEvent => {
              clickEvent.preventDefault();
              clickEvent.stopPropagation();
            },
            { capture: true, once: true },
          );
        } else if (!additive && this.selection.size() > 0) {
          this.selection.clear();
        }
      };

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  }

  private scheduleFrame(): void {
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.flushFrame();
    });
  }

  private startAutoScroll(): void {
    const step = () => {
      if (!this.active) return;
      const edgeThreshold = 36;
      const maxSpeed = 14;
      let deltaY = 0;

      if (this.lastClientY < edgeThreshold) {
        deltaY = -Math.ceil(((edgeThreshold - this.lastClientY) / edgeThreshold) * maxSpeed);
      } else if (this.lastClientY > window.innerHeight - edgeThreshold) {
        deltaY = Math.ceil(((this.lastClientY - (window.innerHeight - edgeThreshold)) / edgeThreshold) * maxSpeed);
      }

      if (deltaY !== 0) {
        window.scrollBy(0, deltaY);
        this.flushFrame();
      }

      this.autoScrollRafId = requestAnimationFrame(step);
    };

    this.autoScrollRafId = requestAnimationFrame(step);
  }

  private flushFrame(): void {
    const curPageX = this.lastClientX + window.scrollX;
    const curPageY = this.lastClientY + window.scrollY;

    const minPageX = Math.min(this.startPageX, curPageX);
    const maxPageX = Math.max(this.startPageX, curPageX);
    const minPageY = Math.min(this.startPageY, curPageY);
    const maxPageY = Math.max(this.startPageY, curPageY);

    const viewLeft = minPageX - window.scrollX;
    const viewTop = minPageY - window.scrollY;
    const viewWidth = Math.max(1, maxPageX - minPageX);
    const viewHeight = Math.max(1, maxPageY - minPageY);

    this.boxEl.style.left = `${viewLeft}px`;
    this.boxEl.style.top = `${viewTop}px`;
    this.boxEl.style.width = `${viewWidth}px`;
    this.boxEl.style.height = `${viewHeight}px`;

    const nextSelected = new Set(this.baseSelected);
    for (const row of this.rowSnapshots) {
      const intersects =
        row.right >= minPageX && row.left <= maxPageX && row.bottom >= minPageY && row.top <= maxPageY;
      if (intersects) {
        nextSelected.add(row.tabId);
      }
    }

    this.selection.replaceAll(nextSelected);
  }
}

interface GroupViewCallbacks {
  onGroupCheckboxToggle: (groupId: string, selectAll: boolean) => void;
  onTabCheckboxToggle: (tabId: string, checked: boolean, shift: boolean) => void;
  getTabDragPayload: (groupId: string, tabId: string) => DragPayload | null;
  getGroupDragPayload: (groupId: string) => DragPayload | null;
  onDragStart: (payload: DragPayload) => void;
  onDragEnd: () => void;
  onMergeDrop: (
    targetGroupId: string,
    targetTabId: string | undefined,
    payload: DragPayload,
    headerOnly: boolean,
  ) => Promise<void>;
  onMergeSelectionHere: (targetGroupId: string) => Promise<void>;
  canReorderGroup: (draggedGroupId: string, targetGroupId: string, position: 'before' | 'after') => boolean;
  onReorderGroup: (draggedGroupId: string, targetGroupId: string, position: 'before' | 'after') => Promise<void>;
  onDeleted: (message: string) => void;
  onRestored: () => void;
}

class TabItemView {
  readonly rowEl: HTMLDivElement;
  readonly tabId: string;
  readonly checkboxEl: HTMLInputElement;
  readonly linkEl: HTMLAnchorElement;
  readonly title: string;
  readonly titleLower: string;
  readonly url: string;
  readonly urlLower: string;
  readonly pinned: boolean;
  private selected = false;
  private hasHighlight = false;

  constructor(tabMeta: TabMeta, groupView: TabGroupView, callbacks: GroupViewCallbacks) {
    this.tabId = tabMeta.id;
    this.pinned = Boolean(tabMeta.pinned);

    const cleanTitle = trimWhitespace(sanitizeTitle(tabMeta.title)) || 'Untitled';
    const normalized = normalizeUrl(tabMeta.url);
    this.title = cleanTitle;
    this.titleLower = cleanTitle.toLowerCase();
    this.url = normalized;
    this.urlLower = normalized.toLowerCase();
    const href = toRestorableUrl(normalized, cachedUsePlaceholder);

    const row = document.createElement('div');
    row.className = groupView.locked ? 'tab row-locked' : 'tab';
    row.style.display = 'table-row';

    const dropIndicator = dragController.createDropIndicator();
    row.appendChild(dropIndicator);

    const content = document.createElement('div');
    content.className = groupView.locked ? 'tab-locked' : '';
    content.style.display = 'inline-flex';
    content.style.alignItems = 'center';
    content.style.gap = '8px';
    content.style.paddingLeft = '16px';
    content.style.paddingRight = '14px';
    content.style.paddingTop = '4px';
    content.style.paddingBottom = '4px';
    content.style.position = 'relative';
    content.style.fontSize = '13px';
    content.style.wordBreak = 'break-all';

    // Delete hover button
    const deleteBtn = document.createElement('span');
    deleteBtn.className = 'tab-delete-btn';
    deleteBtn.style.cursor = 'pointer';
    deleteBtn.style.display = 'inline-flex';
    deleteBtn.style.alignItems = 'center';
    deleteBtn.style.justifyContent = 'center';
    deleteBtn.style.width = '14px';
    deleteBtn.style.height = '14px';
    deleteBtn.title = 'Remove tab';
    deleteBtn.appendChild(createSvgIcon('close', 13));
    deleteBtn.onmousedown = event => {
      event.stopPropagation();
      row.remove();
      void callCore('deleteTab', groupView.groupId, this.tabId).then(() => {
        callbacks.onDeleted('Tab deleted');
      });
    };

    // Selection checkbox
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'intabox-checkbox tab-checkbox';
    checkbox.setAttribute('aria-label', `Select ${cleanTitle}`);
    checkbox.onclick = event => {
      event.stopPropagation();
      callbacks.onTabCheckboxToggle(this.tabId, checkbox.checked, event.shiftKey);
    };
    this.checkboxEl = checkbox;

    // Favicon
    const img = document.createElement('img');
    img.width = 16;
    img.height = 16;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.style.borderStyle = 'none';
    img.style.width = '16px';
    img.style.height = '16px';
    img.alt = '';
    const faviconSrc = getFaviconUrl(normalized, 32, tabMeta.favIconUrl);
    img.src = faviconSrc;
    if (faviconSrc !== 'images/globe.png') {
      img.onerror = () => {
        img.onerror = null;
        img.src = 'images/globe.png';
      };
    }

    // Link
    const link = document.createElement('a');
    link.className = 'clickable tabLink';
    link.style.textDecoration = 'none';
    link.textContent = cleanTitle;
    link.href = href;
    this.linkEl = link;
    link.onclick = event => {
      event.preventDefault();
      const modifierHeld = hasWindowModifier(event);
      const newWindow = event.shiftKey;
      const removeFromGroup = !modifierHeld && !groupView.locked && cachedRestoreRemoval !== 'keep';
      void callCore('restoreTab', groupView.groupId, this.tabId, {
        url: href,
        pinned: Boolean(tabMeta.pinned),
        removeFromGroup,
        newWindow,
      });
      return false;
    };

    content.append(deleteBtn, checkbox, img, link);
    row.appendChild(content);

    this.rowEl = row;

    dragController.attachDraggable({
      handle: row,
      canStartDrag: downEvent => {
        const target = downEvent.target;
        if (!(target instanceof Element)) return false;
        if (target.closest('.tab-delete-btn, input')) return false;
        return Boolean(target.closest('a.tabLink, img')) || this.rowEl.classList.contains('is-selected');
      },
      getPayload: () => callbacks.getTabDragPayload(groupView.groupId, this.tabId),
      createGhost: (payload, startClientX, startClientY) => {
        if (payload.singleTab && !this.rowEl.classList.contains('is-selected')) {
          const clone = content.cloneNode(true) as HTMLDivElement;
          clone.style.boxShadow = 'var(--dragged-element-box-shadow)';
          clone.style.backgroundColor = 'var(--dragged-element-bg)';
          clone.style.borderRadius = '4px';
          const rect = content.getBoundingClientRect();
          return {
            element: clone,
            left: rect.left,
            top: rect.top,
            indicatorWidth: content.offsetWidth,
            indicatorHeight: content.offsetHeight,
          };
        }
        return createDragBadgeGhost(
          payload.totalCount === 1 ? 'Move 1 tab' : `Move ${payload.totalCount} tabs`,
          startClientX,
          startClientY,
        );
      },
      isLocked: () => groupView.locked,
      onDragStart: payload => callbacks.onDragStart(payload),
      onDragEnd: () => callbacks.onDragEnd(),
    });

    dragController.registerDropZone({
      element: row,
      indicatorEl: dropIndicator,
      canAccept: payload => !groupView.locked && !payload.draggedTabIds.has(this.tabId),
      onDrop: async payload => {
        await callbacks.onMergeDrop(groupView.groupId, this.tabId, payload, false);
      },
    });
  }

  setSelected(selected: boolean): void {
    if (this.selected === selected) return;
    this.selected = selected;
    this.checkboxEl.checked = selected;
    this.rowEl.classList.toggle('is-selected', selected);
  }

  setLocked(locked: boolean): void {
    this.rowEl.classList.toggle('row-locked', locked);
    const contentEl = this.rowEl.lastElementChild;
    if (contentEl) {
      contentEl.classList.toggle('tab-locked', locked);
    }
  }

  setSearchHighlight(prepared: PreparedSearchQuery | null): void {
    if (!prepared) {
      if (!this.hasHighlight) return;
      this.linkEl.textContent = this.title;
      this.hasHighlight = false;
      return;
    }
    this.hasHighlight = renderHighlightedText(this.linkEl, this.title, this.titleLower, prepared);
  }
}

class ActionTextButton {
  readonly el: HTMLDivElement;
  private enabled: boolean;

  constructor(options: {
    label: string;
    paddingEndPx: number;
    enabled: boolean;
    className: string;
    onClick: (event: MouseEvent, el: HTMLDivElement) => void;
    onDisabledClick?: (event: MouseEvent) => void;
  }) {
    this.enabled = options.enabled;
    const div = document.createElement('div');
    div.className = `clickable ${options.className}`;
    div.style.paddingRight = `${options.paddingEndPx}px`;
    div.style.display = 'inline-block';
    div.style.fontSize = '11px';
    div.textContent = options.label;
    div.onclick = event => {
      if (this.enabled) {
        options.onClick(event, div);
      } else {
        options.onDisabledClick?.(event);
      }
    };
    this.el = div;
    this.setEnabled(options.enabled);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.el.classList.toggle('is-disabled', !enabled);
  }

  setLabel(label: string): void {
    this.el.textContent = label;
  }
}

class TabGroupView {
  readonly div: HTMLDivElement;
  readonly groupId: string;
  readonly tabs = new Map<string, TabItemView>();
  private readonly tabsByEl = new WeakMap<Element, TabItemView>();
  readonly groupCheckbox: HTMLInputElement;
  locked: boolean;
  private label: string;
  private labelLower: string;
  private lastHasExternalSelection = false;
  private lastAllSelected = false;
  private lastIndeterminate = false;
  private lastShowMergeHere = false;
  private expanded = false;
  private wasCollapsed = false;

  private readonly starIcon: HTMLSpanElement;
  private readonly lockIcon: HTMLSpanElement;
  private readonly titleWrapper: HTMLDivElement;
  private readonly titleEditor: InlineEditableTitle;
  private readonly countEl: HTMLDivElement;
  private readonly tabListEl: HTMLDivElement;
  private readonly showAllRow: HTMLDivElement;
  private readonly showAllBtn: HTMLButtonElement;
  private readonly deleteAllBtn: ActionTextButton;
  private readonly renameBtn: ActionTextButton;
  private readonly lockBtn: ActionTextButton;
  private readonly mergeHereBtn: HTMLDivElement;
  private readonly callbacks: GroupViewCallbacks;

  constructor(group: TabGroup, callbacks: GroupViewCallbacks) {
    this.groupId = group.id;
    this.locked = Boolean(group.locked);
    this.label = group.label ?? '';
    this.labelLower = this.label.toLowerCase();
    this.callbacks = callbacks;

    const groupDiv = document.createElement('div');
    groupDiv.className = this.locked ? 'tabGroup group-locked' : 'tabGroup';
    if (group.color) groupDiv.dataset.groupColor = group.color;
    this.div = groupDiv;

    const header = document.createElement('div');
    header.className = 'tabGroupHeader';
    header.style.paddingLeft = '8px';
    header.style.display = 'flex';
    header.style.flexWrap = 'wrap';
    header.style.alignItems = 'center';

    const leftMeta = document.createElement('div');
    leftMeta.style.display = 'inline-flex';
    leftMeta.style.alignItems = 'center';
    leftMeta.style.gap = '10px';

    // Group Checkbox
    this.groupCheckbox = document.createElement('input');
    this.groupCheckbox.type = 'checkbox';
    this.groupCheckbox.className = 'intabox-checkbox group-checkbox';
    this.groupCheckbox.setAttribute('aria-label', `Select all tabs in group ${this.label || group.id}`);
    this.groupCheckbox.onclick = event => {
      event.stopPropagation();
      callbacks.onGroupCheckboxToggle(this.groupId, this.groupCheckbox.checked);
    };

    const wrapIcon = (iconName: 'star' | 'lock', visible: boolean, className: string) => {
      const span = document.createElement('span');
      span.className = className;
      span.style.display = visible ? 'inline-flex' : 'none';
      span.style.alignItems = 'center';
      span.style.color = 'var(--text-color-em)';
      span.appendChild(createSvgIcon(iconName, 16));
      return span;
    };

    this.starIcon = wrapIcon('star', Boolean(group.starred), 'starImg');
    this.lockIcon = wrapIcon('lock', this.locked, 'lockImg');

    const titleOuter = document.createElement('div');
    titleOuter.style.display = 'inline-block';
    titleOuter.style.fontSize = '0px';
    titleOuter.style.fontWeight = '300';
    titleOuter.style.verticalAlign = 'middle';

    this.titleWrapper = document.createElement('div');
    this.titleWrapper.style.fontSize = '0px';
    this.titleWrapper.style.display = this.label ? 'inline-block' : 'none';
    this.titleWrapper.style.paddingRight = '16px';
    titleOuter.appendChild(this.titleWrapper);

    const saveTitle = async (nextLabel: string) => {
      const cleaned = trimWhitespace(nextLabel);
      this.label = cleaned;
      this.labelLower = cleaned.toLowerCase();
      this.titleWrapper.style.display = cleaned ? 'inline-block' : 'none';
      this.countEl.style.display = cleaned ? 'none' : 'inline-block';
      await callCore('updateTabGroup', this.groupId, { label: cleaned || undefined });
    };

    this.titleEditor = new InlineEditableTitle({
      parent: this.titleWrapper,
      initialValue: this.label,
      fontSizePx: 24,
      fontWeight: '300',
      className: 'tabGroupTitleText',
      isLocked: () => this.locked,
      onSave: saveTitle,
    });

    this.countEl = document.createElement('div');
    this.countEl.className = 'tabCount';
    this.countEl.style.display = this.label ? 'none' : 'inline-block';
    this.countEl.style.fontSize = '24px';
    this.countEl.style.color = 'var(--text-color-weak)';
    this.countEl.style.fontWeight = '300';
    this.countEl.style.verticalAlign = 'middle';

    const beginRename = () => {
      if (this.locked) return;
      if (!this.label) {
        this.titleEditor.setValue('', false, true);
      }
      this.titleWrapper.style.display = 'inline-block';
      this.countEl.style.display = 'none';
      this.titleEditor.startEditing(24, '300', 'tabGroupTitleText', saveTitle);
    };

    this.countEl.ondblclick = () => {
      beginRename();
      return false;
    };

    leftMeta.append(
      this.groupCheckbox,
      this.starIcon,
      this.lockIcon,
      titleOuter,
      this.countEl,
    );

    const actionsContainer = document.createElement('div');
    actionsContainer.style.display = 'inline-block';
    actionsContainer.style.verticalAlign = 'middle';
    actionsContainer.style.fontSize = '0px';
    actionsContainer.style.paddingLeft = '28px';

    const createdEl = document.createElement('div');
    createdEl.style.fontSize = '11px';
    createdEl.style.fontWeight = '400';
    createdEl.style.color = 'var(--text-color-weak)';
    createdEl.style.paddingTop = '0px';
    createdEl.style.paddingBottom = '2px';
    createdEl.textContent = `Created ${new Date(group.createDate).toLocaleString()}`;

    const restoreAllBtn = new ActionTextButton({
      label: 'Restore',
      paddingEndPx: 20,
      enabled: true,
      className: 'restoreAllButton',
      onClick: event => {
        this.restore(event);
      },
    });

    this.deleteAllBtn = new ActionTextButton({
      label: 'Delete',
      paddingEndPx: 20,
      enabled: !this.locked,
      className: 'deleteAllButton',
      onClick: () => {
        const count = this.tabs.size;
        void callCore('deleteTabGroup', this.groupId).then(() => {
          callbacks.onDeleted(count === 1 ? 'Tab deleted' : `${count} tabs deleted`);
        });
      },
      onDisabledClick: () => {
        alert('To delete this tab group, you must unlock it first');
      },
    });

    this.renameBtn = new ActionTextButton({
      label: 'Rename',
      paddingEndPx: 20,
      enabled: !this.locked,
      className: 'renameTabGroupButton',
      onClick: beginRename,
      onDisabledClick: () => {
        alert('To rename this tab group, you must unlock it first');
      },
    });

    this.lockBtn = new ActionTextButton({
      label: this.locked ? 'Unlock' : 'Lock',
      paddingEndPx: 20,
      enabled: true,
      className: 'toggleLockTabGroupButton',
      onClick: () => {
        this.setLocked(!this.locked);
        void callCore('updateTabGroup', this.groupId, { locked: this.locked });
      },
    });

    const copyLinksBtn = new ActionTextButton({
      label: 'Copy',
      paddingEndPx: 0,
      enabled: true,
      className: 'copyLinksToClipboardButton',
      onClick: () => {
        void callCore('getState').then(state => {
          const target = state.tabGroups.find(g => g.id === this.groupId);
          if (!target) return;
          const text = target.tabsMeta.map(t => `${t.url} | ${t.title}`).join('\n');
          void navigator.clipboard.writeText(text);
        });
      },
    });

    this.mergeHereBtn = new ActionTextButton({
      label: 'Merge',
      paddingEndPx: 8,
      enabled: true,
      className: 'merge-here-btn',
      onClick: () => {
        void callbacks.onMergeSelectionHere(this.groupId);
      },
    }).el;
    this.mergeHereBtn.style.display = 'none';

    actionsContainer.append(
      createdEl,
      restoreAllBtn.el,
      this.deleteAllBtn.el,
      this.renameBtn.el,
      this.lockBtn.el,
      copyLinksBtn.el,
      this.mergeHereBtn,
    );
    header.append(leftMeta, actionsContainer);

    dragController.attachDraggable({
      handle: groupDiv,
      canStartDrag: downEvent => {
        const target = downEvent.target;
        if (!(target instanceof Element)) return false;
        if (target.closest('input, button, a, img, .clickable, .tab-delete-btn')) return false;
        return Boolean(target.closest('.tabGroupHeader')) || this.div.classList.contains('is-group-selected');
      },
      getPayload: () => callbacks.getGroupDragPayload(this.groupId),
      createGhost: (payload, startClientX, startClientY) =>
        createDragBadgeGhost(
          payload.totalCount === 1 ? 'Move 1 tab' : `Move ${payload.totalCount} tabs`,
          startClientX,
          startClientY,
        ),
      isLocked: () => this.locked,
      onDragStart: payload => callbacks.onDragStart(payload),
      onDragEnd: () => callbacks.onDragEnd(),
    });

    const beforeReorderZone = document.createElement('div');
    beforeReorderZone.className = 'group-reorder-drop-zone group-reorder-drop-zone--before';
    const afterReorderZone = document.createElement('div');
    afterReorderZone.className = 'group-reorder-drop-zone group-reorder-drop-zone--after';

    dragController.registerDropZone({
      element: beforeReorderZone,
      highlightEl: beforeReorderZone,
      canAccept: payload =>
        Boolean(payload.draggedGroupId && callbacks.canReorderGroup(payload.draggedGroupId, this.groupId, 'before')),
      onDrop: async payload => {
        if (payload.draggedGroupId) {
          await callbacks.onReorderGroup(payload.draggedGroupId, this.groupId, 'before');
        }
      },
    });

    dragController.registerDropZone({
      element: afterReorderZone,
      highlightEl: afterReorderZone,
      canAccept: payload =>
        Boolean(payload.draggedGroupId && callbacks.canReorderGroup(payload.draggedGroupId, this.groupId, 'after')),
      onDrop: async payload => {
        if (payload.draggedGroupId) {
          await callbacks.onReorderGroup(payload.draggedGroupId, this.groupId, 'after');
        }
      },
    });

    dragController.registerDropZone({
      element: header,
      highlightEl: groupDiv,
      canAccept: payload =>
        !this.locked && !(payload.sourceGroupIds.size === 1 && payload.sourceGroupIds.has(this.groupId)),
      onDrop: async payload => {
        await callbacks.onMergeDrop(this.groupId, undefined, payload, true);
      },
    });

    this.tabListEl = document.createElement('div');
    this.tabListEl.className = 'tabList';
    this.tabListEl.style.paddingLeft = '4px';
    this.tabListEl.style.paddingRight = '4px';
    this.tabListEl.style.paddingTop = '12px';

    this.showAllRow = document.createElement('div');
    this.showAllRow.className = 'group-show-all-row';
    this.showAllRow.style.display = 'none';

    this.showAllBtn = document.createElement('button');
    this.showAllBtn.type = 'button';
    this.showAllBtn.className = 'group-show-all-btn';
    this.showAllBtn.addEventListener('click', event => {
      event.stopPropagation();
      this.expanded = !this.expanded;
      this.updateCollapseState();
    });
    this.showAllRow.appendChild(this.showAllBtn);

    const trailingDropZone = document.createElement('div');
    trailingDropZone.style.height = '19px';
    trailingDropZone.style.paddingLeft = '4px';
    const trailingIndicator = dragController.createDropIndicator();
    trailingDropZone.appendChild(trailingIndicator);

    dragController.registerDropZone({
      element: trailingDropZone,
      indicatorEl: trailingIndicator,
      canAccept: payload => !this.locked && !payload.draggedGroupId,
      onDrop: async payload => {
        await callbacks.onMergeDrop(this.groupId, undefined, payload, false);
      },
    });

    groupDiv.append(beforeReorderZone, header, this.tabListEl, this.showAllRow, trailingDropZone, afterReorderZone);

    const fragment = document.createDocumentFragment();
    for (const tabMeta of group.tabsMeta) {
      const itemView = new TabItemView(tabMeta, this, this.callbacks);
      this.tabs.set(tabMeta.id, itemView);
      this.tabsByEl.set(itemView.rowEl, itemView);
      fragment.appendChild(itemView.rowEl);
    }
    this.tabListEl.appendChild(fragment);
    this.refreshCount();
  }

  getOrderedTabIds(): string[] {
    const children = this.tabListEl.children;
    const ids: string[] = [];
    for (let i = 0; i < children.length; i++) {
      const view = this.tabsByEl.get(children[i]);
      if (view) ids.push(view.tabId);
    }
    return ids;
  }

  syncSelection(selectedIds: Set<string>): void {
    let selectedInGroup = 0;
    for (const [tabId, itemView] of this.tabs.entries()) {
      const isSelected = selectedIds.has(tabId);
      itemView.setSelected(isSelected);
      if (isSelected) selectedInGroup++;
    }
    const total = this.tabs.size;
    const allSelected = total > 0 && selectedInGroup === total;
    const indeterminate = selectedInGroup > 0 && selectedInGroup < total;
    if (allSelected !== this.lastAllSelected) {
      this.lastAllSelected = allSelected;
      this.groupCheckbox.checked = allSelected;
      this.div.classList.toggle('is-group-selected', allSelected);
    }
    if (indeterminate !== this.lastIndeterminate) {
      this.lastIndeterminate = indeterminate;
      this.groupCheckbox.indeterminate = indeterminate;
    }
    this.lastHasExternalSelection = selectedIds.size - selectedInGroup > 0;
    const showMergeHere = !this.locked && this.lastHasExternalSelection;
    if (showMergeHere !== this.lastShowMergeHere) {
      this.lastShowMergeHere = showMergeHere;
      this.mergeHereBtn.style.display = showMergeHere ? 'inline-block' : 'none';
    }
  }

  prependTabs(newTabs: TabMeta[]): void {
    let idx = 0;
    for (const tabMeta of newTabs) {
      const view = new TabItemView(tabMeta, this, this.callbacks);
      this.tabs.set(tabMeta.id, view);
      this.tabsByEl.set(view.rowEl, view);
      insertAtIndex(view.rowEl, this.tabListEl, idx++);
    }
    this.refreshCount();
  }

  insertTabAt(tabMeta: TabMeta, index?: number): void {
    const view = new TabItemView(tabMeta, this, this.callbacks);
    this.tabs.set(tabMeta.id, view);
    this.tabsByEl.set(view.rowEl, view);
    insertAtIndex(view.rowEl, this.tabListEl, index);
    this.refreshCount();
  }

  removeTab(tabId: string): void {
    const view = this.tabs.get(tabId);
    if (view) {
      dragController.unregisterDropZonesFor(el => el === view.rowEl);
      view.rowEl.remove();
      this.tabs.delete(tabId);
    }
    this.refreshCount();
  }

  reorderTab(tabId: string, newIndex: number): void {
    const view = this.tabs.get(tabId);
    if (!view) return;
    insertAtIndex(view.rowEl, this.tabListEl, newIndex);
    this.updateCollapseState();
  }

  setLabel(nextLabel: string | undefined): void {
    this.label = trimWhitespace(nextLabel);
    this.labelLower = this.label.toLowerCase();
    this.titleWrapper.style.display = this.label ? 'inline-block' : 'none';
    this.countEl.style.display = this.label ? 'none' : 'inline-block';
    this.titleEditor.setValue(this.label, false, true);
  }

  setStarred(starred: boolean): void {
    this.starIcon.style.display = starred ? 'inline-flex' : 'none';
  }

  setLocked(locked: boolean): void {
    this.locked = locked;
    this.div.classList.toggle('group-locked', locked);
    this.lockIcon.style.display = locked ? 'inline-flex' : 'none';
    this.lockBtn.setLabel(locked ? 'Unlock' : 'Lock');
    this.deleteAllBtn.setEnabled(!locked);
    this.renameBtn.setEnabled(!locked);
    const showMergeHere = !locked && this.lastHasExternalSelection;
    if (showMergeHere !== this.lastShowMergeHere) {
      this.lastShowMergeHere = showMergeHere;
      this.mergeHereBtn.style.display = showMergeHere ? 'inline-block' : 'none';
    }
    for (const tabView of this.tabs.values()) {
      tabView.setLocked(locked);
    }
  }

  moveToIndex(newIndex: number): void {
    if (this.div.parentElement) {
      insertAtIndex(this.div, this.div.parentElement, newIndex);
    }
  }

  destroy(): void {
    dragController.unregisterDropZonesFor(el => this.div.contains(el));
    this.div.remove();
  }

  private isSearching = false;
  private wasFiltered = false;
  private preSearchTabOrder: string[] | null = null;

  restore(event?: MouseEvent | KeyboardEvent): void {
    const modifier = event ? hasWindowModifier(event) : false;
    const windowMode = modifier && event ? (event.shiftKey ? 'newWindow' : 'currentWindow') : undefined;
    const deleteAfterRestore = !modifier && !this.locked && cachedRestoreRemoval !== 'keep';
    void callCore('restoreTabGroup', this.groupId, { deleteAfterRestore, windowMode });
    this.callbacks.onRestored();
  }

  applySearchFilter(prepared: PreparedSearchQuery | null): number {
    this.isSearching = prepared !== null;

    if (!prepared) {
      if (!this.wasFiltered) {
        return 0;
      }
      this.wasFiltered = false;
      this.div.style.display = '';
      this.titleEditor.setSearchHighlight(null);
      if (this.preSearchTabOrder) {
        const orderIndex = new Map(this.preSearchTabOrder.map((id, idx) => [id, idx]));
        const restored = Array.from(this.tabs.values()).sort(
          (a, b) => (orderIndex.get(a.tabId) ?? Number.MAX_SAFE_INTEGER) - (orderIndex.get(b.tabId) ?? Number.MAX_SAFE_INTEGER),
        );
        applyDomOrder(
          this.tabListEl,
          restored.map(tabView => tabView.rowEl),
        );
        this.preSearchTabOrder = null;
      }
      for (const tabView of this.tabs.values()) {
        tabView.rowEl.classList.remove('is-search-hidden');
        tabView.setSearchHighlight(null);
      }
      this.updateCollapseState();
      return 0;
    }

    this.wasFiltered = true;
    if (this.preSearchTabOrder === null) {
      this.preSearchTabOrder = this.getOrderedTabIds();
    }

    const groupNameScore = this.labelLower ? scorePreparedFuzzy(prepared, this.labelLower) : -1;
    const groupNameMatches = groupNameScore >= 0;
    this.titleEditor.setSearchHighlight(groupNameMatches ? prepared : null);

    let bestTabScore = -1;
    const scoredTabs: Array<{ tabView: TabItemView; score: number; visible: boolean }> = [];

    for (const tabId of this.getOrderedTabIds()) {
      const tabView = this.tabs.get(tabId);
      if (!tabView) continue;

      const titleOrUrlScore = scorePreparedBestFuzzy(prepared, [tabView.titleLower, tabView.urlLower]);
      const combinedScore =
        titleOrUrlScore >= 0
          ? titleOrUrlScore + (groupNameMatches ? groupNameScore : 0)
          : groupNameMatches
            ? groupNameScore
            : scorePreparedBestFuzzy(prepared, [this.labelLower, tabView.titleLower, tabView.urlLower]);

      const visible = combinedScore >= 0;
      tabView.rowEl.classList.toggle('is-search-hidden', !visible);
      tabView.setSearchHighlight(visible ? prepared : null);
      if (visible && combinedScore > bestTabScore) {
        bestTabScore = combinedScore;
      }
      scoredTabs.push({ tabView, score: combinedScore, visible });
    }

    scoredTabs.sort((a, b) => {
      if (a.visible !== b.visible) return a.visible ? -1 : 1;
      return b.score - a.score;
    });
    applyDomOrder(
      this.tabListEl,
      scoredTabs.map(item => item.tabView.rowEl),
    );

    const groupScore = Math.max(groupNameScore, bestTabScore);
    const groupVisible = scoredTabs.some(item => item.visible);
    this.div.style.display = groupVisible ? '' : 'none';
    this.updateCollapseState();
    return groupVisible ? groupScore : -1;
  }

  refreshCount(): void {
    this.countEl.textContent = formatGroupTabCount(this.tabs.size);
    this.updateCollapseState();
  }

  private updateCollapseState(): void {
    if (this.tabs.size <= LONG_GROUP_COLLAPSE_THRESHOLD) {
      this.expanded = false;
    }
    const isCollapsible =
      !this.isSearching &&
      cachedCollapseLongGroups === 'collapse' &&
      this.tabs.size > LONG_GROUP_COLLAPSE_THRESHOLD;
    const isCollapsed = isCollapsible && !this.expanded;

    if (isCollapsed !== this.wasCollapsed) {
      this.div.classList.toggle('is-collapsed', isCollapsed);
    }

    if (isCollapsed || this.wasCollapsed) {
      const rows = this.tabListEl.children;
      for (let i = 0; i < rows.length; i++) {
        rows[i].classList.toggle('is-collapsed-hidden', isCollapsed && i >= COLLAPSED_PREVIEW_COUNT);
      }
    }
    this.wasCollapsed = isCollapsed;

    if (isCollapsible) {
      this.showAllRow.style.display = 'block';
      const hiddenCount = this.tabs.size - COLLAPSED_PREVIEW_COUNT;
      this.showAllBtn.textContent = isCollapsed ? `Show all (${hiddenCount} more)` : 'Show less';
    } else {
      this.showAllRow.style.display = 'none';
    }
  }
}

class IntaboxPageApp {
  private readonly groupViews = new Map<string, TabGroupView>();
  private readonly groupViewsByEl = new WeakMap<Element, TabGroupView>();
  private readonly pendingMutations: StateMutation[] = [];
  private readonly selection = new SelectionManager();
  private initialized = false;
  private tabGroupsContainer!: HTMLDivElement;
  private emptyMsgEl!: HTMLDivElement;
  private searchEmptyEl!: HTMLDivElement;
  private searchQuery = '';
  private searchDebounceTimer: number | null = null;
  private openSearchControl: ((initialChar?: string) => void) | null = null;
  private clearSearchControl: (() => void) | null = null;
  private shortcutsModalEl: HTMLDivElement | null = null;
  private preSearchGroupOrder: string[] | null = null;
  private selectionBarEl!: HTMLDivElement;
  private selectionCountEl!: HTMLSpanElement;
  private undoToastEl!: HTMLDivElement;
  private undoToastMessageEl!: HTMLSpanElement;
  private undoToastTimer: number | null = null;
  private undoInFlight = false;
  private draggingElements: HTMLElement[] = [];

  async start(): Promise<void> {
    void chrome.tabs
      .getCurrent()
      .then(tab => {
        if (tab?.id !== undefined) {
          if (!isFirefoxExtension()) {
            void chrome.tabs.update(tab.id, { autoDiscardable: false });
          }
          return callCore('deduplicateIntaboxTab', tab.id);
        }
        return false;
      })
      .catch(() => undefined);

    onStateChange(mutation => {
      if (!this.initialized) {
        this.pendingMutations.push(mutation);
      } else {
        this.applyMutation(mutation);
      }
    });

    try {
      const [state, restoreRemoval, collapseLongGroups, fileAllowed] = await Promise.all([
        callCore('getState'),
        callCore('getSetting', 'restoreRemoval'),
        callCore('getSetting', 'collapseLongGroups'),
        chrome.extension?.isAllowedFileSchemeAccess?.().catch(() => false) ?? Promise.resolve(false),
      ]);

      cachedRestoreRemoval = restoreRemoval === 'keep' ? 'keep' : 'default';
      cachedCollapseLongGroups = collapseLongGroups === 'expand' ? 'expand' : 'collapse';
      cachedUsePlaceholder = !fileAllowed;

      this.renderSidebar();
      this.renderGroups(state.tabGroups);
      this.renderSelectionBar();
      this.renderUndoToast();

      this.selection.onChange(() => this.syncAllSelections());

      new MarqueeSelector(this.selection, () => this.getVisibleTabRows());

      while (this.pendingMutations.length > 0) {
        this.applyMutation(this.pendingMutations.shift()!);
      }

      this.initialized = true;
      document.addEventListener('keydown', event => this.handleKeyDown(event));
    } catch (err) {
      console.error(`Failed to boot ${APP_NAME} page:`, err);
      this.renderRestartError();
    }
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.shortcutsModalEl?.classList.contains('is-open')) {
      event.preventDefault();
      this.closeShortcutsModal();
      return;
    }

    if (
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === 'f' &&
      this.openSearchControl
    ) {
      event.preventDefault();
      this.openSearchControl();
      return;
    }

    const activeEl = document.activeElement;
    const isTextEditable =
      activeEl instanceof HTMLElement &&
      ((activeEl.tagName === 'INPUT' &&
        !['checkbox', 'button', 'submit'].includes((activeEl as HTMLInputElement).type)) ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.tagName === 'SELECT' ||
        activeEl.isContentEditable);
    if (isTextEditable) {
      return;
    }

    if (
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === 'z'
    ) {
      event.preventDefault();
      void this.performUndo();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      this.selection.replaceAll(this.getOrderedVisibleTabIds());
    } else if (event.key === 'Escape' && this.selection.size() > 0) {
      this.selection.clear();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && this.selection.size() > 0) {
      event.preventDefault();
      void this.deleteSelected();
    } else if (
      !this.shortcutsModalEl?.classList.contains('is-open') &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.isComposing &&
      event.key.length === 1 &&
      event.key !== ' ' &&
      this.openSearchControl
    ) {
      event.preventDefault();
      this.openSearchControl(event.key);
    }
  }

  private getOrderedGroupViews(): TabGroupView[] {
    if (!this.tabGroupsContainer) return [];
    const children = this.tabGroupsContainer.children;
    const views: TabGroupView[] = [];
    for (let i = 0; i < children.length; i++) {
      const view = this.groupViewsByEl.get(children[i]);
      if (view) views.push(view);
    }
    return views;
  }

  private getOrderedVisibleTabIds(): string[] {
    return this.getVisibleTabRows().map(row => row.tabId);
  }

  private getVisibleTabRows(): Array<{ tabId: string; rowEl: HTMLElement }> {
    const rows: Array<{ tabId: string; rowEl: HTMLElement }> = [];
    for (const group of this.getOrderedGroupViews()) {
      if (group.div.style.display === 'none') continue;
      for (const tabId of group.getOrderedTabIds()) {
        const view = group.tabs.get(tabId);
        if (
          view &&
          !view.rowEl.classList.contains('is-collapsed-hidden') &&
          !view.rowEl.classList.contains('is-search-hidden')
        ) {
          rows.push({ tabId, rowEl: view.rowEl });
        }
      }
    }
    return rows;
  }

  private buildSelectionPayload(): TabSelectionGroup[] {
    const selectedSet = this.selection.getSelectedSet();
    const groups: TabSelectionGroup[] = [];
    for (const group of this.getOrderedGroupViews()) {
      const tabIds = group.getOrderedTabIds().filter(id => selectedSet.has(id));
      if (tabIds.length > 0) {
        groups.push({ tabGroupId: group.groupId, tabIds });
      }
    }
    return groups;
  }

  private syncAllSelections(): void {
    const selectedSet = this.selection.getSelectedSet();

    for (const group of this.groupViews.values()) {
      group.syncSelection(selectedSet);
    }

    const selectedCount = selectedSet.size;
    if (this.selectionBarEl && this.selectionCountEl) {
      this.selectionCountEl.textContent = `${selectedCount} selected`;
      this.selectionBarEl.classList.toggle('is-visible', selectedCount > 0);
    }
  }

  private renderSelectionBar(): void {
    const bar = document.createElement('div');
    bar.className = 'selection-bar';

    const countSpan = document.createElement('span');
    countSpan.className = 'selection-bar-count';
    countSpan.textContent = '0 selected';
    this.selectionCountEl = countSpan;

    const makeBtn = (label: string, primary: boolean, onClick: () => void) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `selection-bar-btn${primary ? ' is-primary' : ''}`;
      btn.textContent = label;
      btn.onclick = onClick;
      return btn;
    };

    const restoreBtn = makeBtn('Restore', true, () => {
      void this.restoreSelected('currentWindow');
    });
    const newWinBtn = makeBtn('New Window', false, () => {
      void this.restoreSelected('newWindow');
    });
    const groupBtn = makeBtn('Group', false, () => {
      void this.groupSelected();
    });
    const copyBtn = makeBtn('Copy URLs', false, () => {
      void this.copySelectedUrls();
    });
    const deleteBtn = makeBtn('Delete', false, () => {
      void this.deleteSelected();
    });
    const clearBtn = makeBtn('Clear', false, () => {
      this.selection.clear();
    });

    bar.append(countSpan, restoreBtn, newWinBtn, groupBtn, copyBtn, deleteBtn, clearBtn);
    document.body.appendChild(bar);
    this.selectionBarEl = bar;
  }

  private renderUndoToast(): void {
    const toast = document.createElement('div');
    toast.className = 'undo-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');

    const msg = document.createElement('span');
    msg.className = 'undo-toast-message';

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'undo-toast-btn';
    undoBtn.textContent = 'Undo';
    undoBtn.title = 'Undo (Ctrl+Z)';
    undoBtn.onclick = () => {
      void this.performUndo();
    };

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'undo-toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss');
    closeBtn.appendChild(createSvgIcon('close', 13));
    closeBtn.onclick = () => {
      this.hideUndoToast();
    };

    toast.append(msg, undoBtn, closeBtn);
    document.body.appendChild(toast);
    this.undoToastEl = toast;
    this.undoToastMessageEl = msg;
  }

  private showUndoToast(message: string): void {
    if (this.undoToastTimer !== null) {
      window.clearTimeout(this.undoToastTimer);
    }
    this.undoToastMessageEl.textContent = message;
    this.undoToastEl.classList.add('is-visible');
    this.undoToastTimer = window.setTimeout(() => {
      this.hideUndoToast();
    }, 6000);
  }

  private hideUndoToast(): void {
    if (this.undoToastTimer !== null) {
      window.clearTimeout(this.undoToastTimer);
      this.undoToastTimer = null;
    }
    this.undoToastEl?.classList.remove('is-visible');
  }

  private async performUndo(): Promise<void> {
    if (this.undoInFlight) return;
    this.undoInFlight = true;
    try {
      const result = await callCore('undo');
      if (result.undone) {
        this.hideUndoToast();
      }
    } finally {
      this.undoInFlight = false;
    }
  }

  private async restoreSelected(windowMode: 'currentWindow' | 'newWindow'): Promise<void> {
    const payload = this.buildSelectionPayload();
    if (payload.length === 0) return;
    const removeFromGroups = cachedRestoreRemoval !== 'keep';
    await callCore('restoreSelectedTabs', payload, { removeFromGroups, windowMode });
    this.selection.clear();
    this.clearSearchControl?.();
  }

  private async groupSelected(): Promise<void> {
    const payload = this.buildSelectionPayload();
    if (payload.length === 0) return;
    await callCore('groupSelectedTabs', payload);
    this.selection.clear();
  }

  private async copySelectedUrls(): Promise<void> {
    const selectedSet = this.selection.getSelectedSet();
    if (selectedSet.size === 0) return;
    const lines: string[] = [];
    for (const group of this.getOrderedGroupViews()) {
      for (const tabId of group.getOrderedTabIds()) {
        if (!selectedSet.has(tabId)) continue;
        const view = group.tabs.get(tabId);
        const link = view?.rowEl.querySelector<HTMLAnchorElement>('a.tabLink');
        if (link) {
          lines.push(`${link.href} | ${link.textContent ?? ''}`);
        }
      }
    }
    if (lines.length > 0) {
      await navigator.clipboard.writeText(lines.join('\n'));
    }
  }

  private async deleteSelected(): Promise<void> {
    const payload = this.buildSelectionPayload();
    const count = payload.reduce((sum, g) => sum + g.tabIds.length, 0);
    if (count === 0) return;
    const confirmText =
      count >= 2
        ? 'Are you sure you want to delete these tabs?'
        : 'Are you sure you want to delete this tab?';
    if (!confirm(confirmText)) return;

    const result = await callCore('deleteSelectedTabs', payload);
    if (result.skippedLockedCount > 0) {
      alert('To delete this tab group, you must unlock it first');
    }
    if (result.deletedCount > 0) {
      this.showUndoToast(
        result.deletedCount === 1 ? 'Tab deleted' : `${result.deletedCount} tabs deleted`,
      );
    }
    this.selection.clear();
  }

  private renderRestartError(): void {
    document.getElementById('loadingSpinner')?.remove();
    const contentArea = document.getElementById('contentAreaDiv');
    if (!contentArea) return;

    const wrap = document.createElement('div');
    wrap.style.padding = '40px';

    const row1 = document.createElement('div');
    const msgSpan = document.createElement('span');
    msgSpan.textContent = 'Intabox restart required. ';
    const link = document.createElement('a');
    link.style.cursor = 'pointer';
    link.style.textDecoration = 'underline';
    link.textContent = 'Click here to continue.';
    link.onclick = () => chrome.runtime.reload();
    row1.append(msgSpan, link);

    const row2 = document.createElement('div');
    row2.style.paddingTop = '20px';
    row2.textContent = 'You may also need to update and restart your browser.';

    wrap.append(row1, row2);
    contentArea.appendChild(wrap);
  }

  private renderSidebar(): void {
    const settingsDiv = document.getElementById('settingsDiv');
    if (!settingsDiv) return;

    settingsDiv.style.position = 'absolute';
    settingsDiv.style.top = '9px';
    settingsDiv.style.right = '0px';
    settingsDiv.style.paddingTop = '10px';
    settingsDiv.style.paddingBottom = '10px';
    settingsDiv.style.paddingLeft = '20px';
    settingsDiv.style.paddingRight = '20px';
    settingsDiv.style.backgroundColor = 'var(--bg-color)';

    const bringAll = createClickableLink(createBrandText('Bring all tabs into Intabox'), 14, () => {
      void callCore('sendAllTabsInAllWindows');
    });

    const importExport = createClickableLink('Export / Import', 12.25, () => {
      void callCore('openExtensionPage', 'import-export.html');
    });

    const optionsLink = createClickableLink('Options', 12.25, () => {
      void callCore('openExtensionPage', 'options.html');
    });

    const aboutLink = createClickableLink('About / Contribute', 12.25, () => {
      void callCore('openTab', INTABOX_REPO_URL, false, true);
    });

    const shortcutsLink = createClickableLink('Shortcuts', 12.25, () => {
      this.toggleShortcutsModal();
    });

    settingsDiv.append(bringAll, aboutLink, importExport, optionsLink, shortcutsLink);
  }

  private toggleShortcutsModal(): void {
    if (this.shortcutsModalEl?.classList.contains('is-open')) {
      this.closeShortcutsModal();
      return;
    }
    this.openShortcutsModal();
  }

  private closeShortcutsModal(): void {
    this.shortcutsModalEl?.classList.remove('is-open');
  }

  private openShortcutsModal(): void {
    if (!this.shortcutsModalEl) {
      const backdrop = document.createElement('div');
      backdrop.className = 'shortcuts-modal-backdrop';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.setAttribute('aria-label', 'Keyboard and mouse shortcuts');
      backdrop.addEventListener('click', event => {
        if (event.target === backdrop) {
          this.closeShortcutsModal();
        }
      });

      const modal = document.createElement('div');
      modal.className = 'shortcuts-modal';

      const header = document.createElement('div');
      header.className = 'shortcuts-modal-header';

      const title = document.createElement('div');
      title.className = 'shortcuts-modal-title';
      title.textContent = 'Shortcuts';

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'shortcuts-modal-close';
      closeBtn.title = 'Close (Esc)';
      closeBtn.setAttribute('aria-label', 'Close shortcuts');
      closeBtn.appendChild(createSvgIcon('close', 14));
      closeBtn.onclick = () => this.closeShortcutsModal();

      header.append(title, closeBtn);
      modal.appendChild(header);

      const sections: Array<{ heading: string; items: Array<{ keys: string[]; desc: string }> }> = [
        {
          heading: 'Keyboard',
          items: [
            { keys: ['Ctrl', 'F'], desc: 'Focus search bar (Cmd+F on Mac)' },
            { keys: ['Ctrl', 'Z'], desc: 'Undo last delete (Cmd+Z on Mac)' },
            { keys: ['Ctrl', 'A'], desc: 'Select all visible tabs (Cmd+A on Mac)' },
            { keys: ['Delete'], desc: 'Delete selected tabs (or Backspace)' },
            { keys: ['Esc'], desc: 'Clear selection / close search' },
          ],
        },
        {
          heading: 'Mouse & Drag',
          items: [
            { keys: ['Shift', 'Click'], desc: 'Range-select tabs, or open in new window' },
            { keys: ['Ctrl', 'Click'], desc: 'Open tab or group without removing (Cmd+Click on Mac)' },
            { keys: ['Double-click'], desc: 'Rename group title' },
            { keys: ['Drag', 'Tab bar'], desc: 'Open link, selection, or group in browser' },
            { keys: ['Drag', 'Background'], desc: 'Marquee-select tabs' },
          ],
        },
        {
          heading: 'Extension (Global)',
          items: [
            { keys: ['Alt', 'A'], desc: 'Send tabs to Intabox' },
            { keys: ['Alt', 'Shift', 'A'], desc: 'Display Intabox' },
          ],
        },
      ];

      for (const section of sections) {
        const sectionEl = document.createElement('div');
        sectionEl.className = 'shortcuts-section';

        const headingEl = document.createElement('div');
        headingEl.className = 'shortcuts-section-title';
        headingEl.textContent = section.heading;
        sectionEl.appendChild(headingEl);

        for (const item of section.items) {
          const row = document.createElement('div');
          row.className = 'shortcuts-row';

          const keysEl = document.createElement('div');
          keysEl.className = 'shortcuts-keys';
          item.keys.forEach((key, idx) => {
            if (idx > 0) {
              const sep = document.createElement('span');
              sep.className = 'shortcuts-sep';
              sep.textContent = '+';
              keysEl.appendChild(sep);
            }
            const kbd = document.createElement('kbd');
            kbd.className = 'shortcuts-kbd';
            kbd.textContent = key;
            keysEl.appendChild(kbd);
          });

          const descEl = document.createElement('div');
          descEl.className = 'shortcuts-desc';
          descEl.textContent = item.desc;

          row.append(keysEl, descEl);
          sectionEl.appendChild(row);
        }

        modal.appendChild(sectionEl);
      }

      backdrop.appendChild(modal);
      document.body.appendChild(backdrop);
      this.shortcutsModalEl = backdrop;
    }

    this.shortcutsModalEl.classList.add('is-open');
  }

  private createGroupView(group: TabGroup): TabGroupView {
    const view = new TabGroupView(group, {
      onGroupCheckboxToggle: (groupId, selectAll) => {
        const groupView = this.groupViews.get(groupId);
        if (!groupView) return;
        for (const tabId of groupView.tabs.keys()) {
          this.selection.setSelected(tabId, selectAll, true);
        }
        this.syncAllSelections();
      },
      onTabCheckboxToggle: (tabId, checked, shift) => {
        this.selection.toggleWithShift(tabId, checked, shift, this.getOrderedVisibleTabIds());
      },
      getTabDragPayload: (groupId, tabId) => this.getTabDragPayload(groupId, tabId),
      getGroupDragPayload: groupId => this.getGroupDragPayload(groupId),
      onDragStart: payload => this.handleDragStart(payload),
      onDragEnd: () => this.handleDragEnd(),
      onMergeDrop: (targetGroupId, targetTabId, payload, headerOnly) =>
        this.handleMergeDrop(targetGroupId, targetTabId, payload, headerOnly),
      onMergeSelectionHere: targetGroupId => this.handleMergeSelectionHere(targetGroupId),
      canReorderGroup: (draggedGroupId, targetGroupId, position) =>
        this.canReorderGroup(draggedGroupId, targetGroupId, position),
      onReorderGroup: (draggedGroupId, targetGroupId, position) =>
        this.handleReorderGroup(draggedGroupId, targetGroupId, position),
      onDeleted: message => this.showUndoToast(message),
      onRestored: () => this.clearSearchControl?.(),
    });
    this.groupViewsByEl.set(view.div, view);
    return view;
  }

  private buildUnlockedSelectionPayload(): {
    selection: TabSelectionGroup[];
    totalCount: number;
    sourceGroupIds: Set<string>;
    draggedTabIds: Set<string>;
  } {
    const selection: TabSelectionGroup[] = [];
    const sourceGroupIds = new Set<string>();
    const draggedTabIds = new Set<string>();
    let totalCount = 0;

    for (const item of this.buildSelectionPayload()) {
      const view = this.groupViews.get(item.tabGroupId);
      if (!view || view.locked) continue;
      selection.push(item);
      sourceGroupIds.add(item.tabGroupId);
      for (const tabId of item.tabIds) {
        draggedTabIds.add(tabId);
      }
      totalCount += item.tabIds.length;
    }

    return { selection, totalCount, sourceGroupIds, draggedTabIds };
  }

  private getTabDragPayload(groupId: string, tabId: string): DragPayload | null {
    const groupView = this.groupViews.get(groupId);
    if (!groupView || groupView.locked) return null;

    if (this.selection.has(tabId)) {
      const unlocked = this.buildUnlockedSelectionPayload();
      if (unlocked.totalCount > 1) {
        return {
          selection: unlocked.selection,
          totalCount: unlocked.totalCount,
          sourceGroupIds: unlocked.sourceGroupIds,
          draggedTabIds: unlocked.draggedTabIds,
        };
      }
    }

    return {
      selection: [{ tabGroupId: groupId, tabIds: [tabId] }],
      totalCount: 1,
      sourceGroupIds: new Set([groupId]),
      draggedTabIds: new Set([tabId]),
      singleTab: { groupId, tabId },
    };
  }

  private getGroupDragPayload(groupId: string): DragPayload | null {
    const groupView = this.groupViews.get(groupId);
    if (!groupView || groupView.locked) return null;

    const groupTabIds = groupView.getOrderedTabIds();
    const hasSelectedInGroup = groupTabIds.some(id => this.selection.has(id));
    if (hasSelectedInGroup) {
      const unlocked = this.buildUnlockedSelectionPayload();
      if (unlocked.totalCount > 0) {
        const isSingleWholeGroup =
          unlocked.sourceGroupIds.size === 1 &&
          unlocked.sourceGroupIds.has(groupId) &&
          unlocked.totalCount === groupTabIds.length;
        return {
          selection: unlocked.selection,
          totalCount: unlocked.totalCount,
          sourceGroupIds: unlocked.sourceGroupIds,
          draggedTabIds: unlocked.draggedTabIds,
          draggedGroupId: isSingleWholeGroup ? groupId : undefined,
        };
      }
    }

    if (groupTabIds.length === 0) return null;
    return {
      selection: [{ tabGroupId: groupId, tabIds: groupTabIds }],
      totalCount: groupTabIds.length,
      sourceGroupIds: new Set([groupId]),
      draggedTabIds: new Set(groupTabIds),
      draggedGroupId: groupId,
    };
  }

  private handleDragStart(payload: DragPayload): void {
    this.handleDragEnd();
    for (const { tabGroupId, tabIds } of payload.selection) {
      const groupView = this.groupViews.get(tabGroupId);
      if (!groupView) continue;
      if (tabIds.length === groupView.tabs.size) {
        groupView.div.classList.add('is-dragging-source');
        this.draggingElements.push(groupView.div);
      } else {
        for (const tabId of tabIds) {
          const tabView = groupView.tabs.get(tabId);
          if (tabView) {
            tabView.rowEl.classList.add('is-dragging-source');
            this.draggingElements.push(tabView.rowEl);
          }
        }
      }
    }
  }

  private handleDragEnd(): void {
    for (const el of this.draggingElements) {
      el.classList.remove('is-dragging-source');
    }
    this.draggingElements = [];
  }

  private canReorderGroup(draggedGroupId: string, targetGroupId: string, position: 'before' | 'after'): boolean {
    const views = this.getOrderedGroupViews();
    const fromIdx = views.findIndex(v => v.groupId === draggedGroupId);
    const targetIdx = views.findIndex(v => v.groupId === targetGroupId);
    if (fromIdx === -1 || targetIdx === -1 || fromIdx === targetIdx) return false;
    if (position === 'before' && fromIdx === targetIdx - 1) return false;
    if (position === 'after' && fromIdx === targetIdx + 1) return false;
    return true;
  }

  private async handleReorderGroup(
    draggedGroupId: string,
    targetGroupId: string,
    position: 'before' | 'after',
  ): Promise<void> {
    await callCore('reorderTabGroup', draggedGroupId, targetGroupId, position);
    this.selection.clear();
  }

  private async handleMergeDrop(
    targetGroupId: string,
    targetTabId: string | undefined,
    payload: DragPayload,
    headerOnly: boolean,
  ): Promise<void> {
    if (headerOnly) {
      const filtered = payload.selection.filter(s => s.tabGroupId !== targetGroupId);
      if (filtered.length === 0) return;
      const res = await callCore('mergeTabsIntoGroup', filtered, targetGroupId, undefined);
      if (res.skippedLockedCount > 0) {
        alert('Locked groups cannot be moved or merged until unlocked');
      }
      this.selection.clear();
      return;
    }

    if (payload.singleTab) {
      if (payload.singleTab.groupId === targetGroupId) {
        await callCore('reorderTab', targetGroupId, payload.singleTab.tabId, targetTabId);
      } else {
        await callCore('moveTabBetweenGroups', payload.singleTab.groupId, targetGroupId, payload.singleTab.tabId, targetTabId);
      }
      if (this.selection.has(payload.singleTab.tabId)) {
        this.selection.setSelected(payload.singleTab.tabId, false);
      }
      return;
    }

    const res = await callCore('mergeTabsIntoGroup', payload.selection, targetGroupId, targetTabId);
    if (res.skippedLockedCount > 0) {
      alert('Locked groups cannot be moved or merged until unlocked');
    }
    this.selection.clear();
  }

  private async handleMergeSelectionHere(targetGroupId: string): Promise<void> {
    const externalSelection = this.buildSelectionPayload().filter(s => s.tabGroupId !== targetGroupId);
    if (externalSelection.length === 0) return;
    try {
      const res = await callCore('mergeTabsIntoGroup', externalSelection, targetGroupId, undefined);
      if (res.skippedLockedCount > 0) {
        alert('Locked groups cannot be moved or merged until unlocked');
      }
      this.selection.clear();
    } catch (err) {
      console.error('Failed to merge selection:', err);
    }
  }

  private renderGroups(tabGroups: TabGroup[]): void {
    const contentArea = document.getElementById('contentAreaDiv');
    if (!contentArea) return;

    contentArea.style.paddingTop = '0px';
    contentArea.style.paddingBottom = '80px';
    contentArea.style.paddingLeft = '0px';

    const logo = createTopLeftLogo();
    const searchWrap = this.createTopSearchControl();
    const headerEl = createPageHeader('');
    headerEl.style.minHeight = '22px';

    const newGroupDropEl = document.createElement('div');
    newGroupDropEl.className = 'new-group-drop-zone';
    newGroupDropEl.textContent = '+ Create a new group';
    document.body.appendChild(newGroupDropEl);

    const tabBarDropEl = document.createElement('div');
    tabBarDropEl.className = 'tab-bar-drop-zone';
    document.body.appendChild(tabBarDropEl);

    dragController.setTopDropHandler({
      onTopStateChange: (active, payload) => {
        if (!active || !payload) {
          tabBarDropEl.textContent = '';
          return;
        }
        if (payload.singleTab) {
          tabBarDropEl.textContent = 'Drop on tab bar to open tab';
        } else if (payload.draggedGroupId) {
          tabBarDropEl.textContent = `Drop on tab bar to open group (${formatGroupTabCount(payload.totalCount)})`;
        } else {
          tabBarDropEl.textContent = `Drop on tab bar to open ${formatGroupTabCount(payload.totalCount)}`;
        }
      },
      onTopDrop: async (payload, event) => {
        const modifierHeld = hasWindowModifier(event);
        const newWindow = event.shiftKey;
        const windowMode = newWindow ? 'newWindow' : 'currentWindow';

        if (payload.singleTab) {
          const groupView = this.groupViews.get(payload.singleTab.groupId);
          const tabView = groupView?.tabs.get(payload.singleTab.tabId);
          if (!groupView || !tabView) return;
          const removeFromGroup = !modifierHeld && !groupView.locked && cachedRestoreRemoval !== 'keep';
          await callCore('restoreTab', groupView.groupId, tabView.tabId, {
            url: tabView.linkEl.href,
            pinned: tabView.pinned,
            removeFromGroup,
            newWindow,
          });
          this.selection.clear();
          return;
        }

        if (payload.draggedGroupId) {
          const groupView = this.groupViews.get(payload.draggedGroupId);
          if (!groupView) return;
          const deleteAfterRestore = !modifierHeld && !groupView.locked && cachedRestoreRemoval !== 'keep';
          await callCore('restoreTabGroup', groupView.groupId, { deleteAfterRestore, windowMode });
          this.selection.clear();
          return;
        }

        const removeFromGroups = !modifierHeld && cachedRestoreRemoval !== 'keep';
        await callCore('restoreSelectedTabs', payload.selection, { removeFromGroups, windowMode });
        this.selection.clear();
      },
    });

    dragController.registerDropZone({
      element: newGroupDropEl,
      highlightEl: newGroupDropEl,
      fixed: true,
      canAccept: payload => {
        if (payload.draggedGroupId) return false;
        const firstUnlocked = this.getOrderedGroupViews().find(v => !v.locked);
        if (
          payload.sourceGroupIds.size === 1 &&
          firstUnlocked &&
          payload.sourceGroupIds.has(firstUnlocked.groupId) &&
          payload.totalCount === firstUnlocked.tabs.size
        ) {
          return false;
        }
        return payload.totalCount > 0;
      },
      onDrop: async payload => {
        await callCore('groupSelectedTabs', payload.selection);
        this.selection.clear();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      },
    });

    this.tabGroupsContainer = document.createElement('div');
    this.tabGroupsContainer.id = 'tabGroupsDiv';

    const fragment = document.createDocumentFragment();
    for (const group of tabGroups) {
      const view = this.createGroupView(group);
      this.groupViews.set(group.id, view);
      fragment.appendChild(view.div);
    }
    this.tabGroupsContainer.appendChild(fragment);

    this.emptyMsgEl = document.createElement('div');
    this.emptyMsgEl.style.paddingTop = '30px';
    this.emptyMsgEl.style.paddingLeft = '30px';
    this.emptyMsgEl.style.width = '500px';
    this.emptyMsgEl.style.display = 'none';
    this.emptyMsgEl.textContent =
      'When you have multiple tabs open, click the Intabox icon on your browser toolbar and your open tabs will appear here. (Alt+A)';

    this.searchEmptyEl = document.createElement('div');
    this.searchEmptyEl.className = 'search-empty-msg';
    this.searchEmptyEl.textContent = 'No matching groups, tabs, or URLs found.';

    contentArea.append(logo, searchWrap, headerEl, this.emptyMsgEl, this.searchEmptyEl, this.tabGroupsContainer);
    document.getElementById('loadingSpinner')?.remove();
    this.updateTotals();
  }

  private createTopSearchControl(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'top-search-wrap';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'top-search-btn';
    openBtn.title = 'Fuzzy search groups, tabs, and URLs';
    openBtn.append(createSvgIcon('search', 14), document.createTextNode('Search'));

    const inputWrap = document.createElement('div');
    inputWrap.className = 'top-search-input-wrap';

    const searchIcon = createSvgIcon('search', 14);
    searchIcon.style.color = 'var(--text-color-weak)';
    searchIcon.style.flexShrink = '0';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'top-search-input';
    input.placeholder = 'Search groups, tabs, URLs...';
    input.autocomplete = 'off';
    input.spellcheck = false;

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'top-search-clear';
    clearBtn.title = 'Clear search';
    clearBtn.setAttribute('aria-label', 'Clear search');
    clearBtn.appendChild(createSvgIcon('close', 13));

    const openSearch = (initialChar?: string) => {
      this.hideUndoToast();
      wrap.classList.add('is-open');
      if (initialChar !== undefined) {
        if (this.searchDebounceTimer !== null) {
          window.clearTimeout(this.searchDebounceTimer);
          this.searchDebounceTimer = null;
        }
        const nextValue = input.value + initialChar;
        input.value = nextValue;
        this.searchQuery = nextValue;
        inputWrap.classList.toggle('has-value', nextValue.length > 0);
        input.focus();
        input.setSelectionRange(nextValue.length, nextValue.length);
        this.applySearchFilter();
        return;
      }
      input.focus();
      input.select();
    };
    this.openSearchControl = openSearch;

    const clearQuery = () => {
      if (this.searchDebounceTimer !== null) {
        window.clearTimeout(this.searchDebounceTimer);
        this.searchDebounceTimer = null;
      }
      input.value = '';
      this.searchQuery = '';
      inputWrap.classList.remove('has-value');
      this.applySearchFilter();
    };

    const closeAndClear = () => {
      if (!this.searchQuery && !input.value && !wrap.classList.contains('is-open')) {
        return;
      }
      wrap.classList.remove('is-open');
      clearQuery();
    };
    this.clearSearchControl = closeAndClear;

    openBtn.onclick = () => openSearch();

    clearBtn.onmousedown = event => {
      event.preventDefault();
    };

    clearBtn.onclick = () => {
      clearQuery();
      input.focus();
    };

    input.oninput = () => {
      this.searchQuery = input.value;
      inputWrap.classList.toggle('has-value', input.value.length > 0);
      if (this.searchDebounceTimer !== null) {
        window.clearTimeout(this.searchDebounceTimer);
      }
      this.searchDebounceTimer = window.setTimeout(() => {
        this.searchDebounceTimer = null;
        this.applySearchFilter();
      }, 60);
    };

    input.onkeydown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAndClear();
        input.blur();
      } else if (event.key === 'Enter') {
        if (event.isComposing) return;
        this.searchQuery = input.value;
        if (!prepareSearchQuery(this.searchQuery)) {
          return;
        }
        event.preventDefault();
        if (this.searchDebounceTimer !== null) {
          window.clearTimeout(this.searchDebounceTimer);
          this.searchDebounceTimer = null;
          this.applySearchFilter();
        }
        const firstMatch = this.getOrderedGroupViews().find(view => view.div.style.display !== 'none');
        if (firstMatch) {
          firstMatch.restore(event);
          input.blur();
        }
      }
    };

    input.onblur = () => {
      if (!input.value.trim()) {
        wrap.classList.remove('is-open');
      }
    };

    inputWrap.append(searchIcon, input, clearBtn);
    wrap.append(openBtn, inputWrap);
    return wrap;
  }

  private applySearchFilter(): void {
    const prepared = prepareSearchQuery(this.searchQuery);
    if (!prepared) {
      if (this.preSearchGroupOrder) {
        const orderIndex = new Map(this.preSearchGroupOrder.map((id, idx) => [id, idx]));
        const restored = Array.from(this.groupViews.values()).sort(
          (a, b) => (orderIndex.get(a.groupId) ?? Number.MAX_SAFE_INTEGER) - (orderIndex.get(b.groupId) ?? Number.MAX_SAFE_INTEGER),
        );
        applyDomOrder(
          this.tabGroupsContainer,
          restored.map(view => view.div),
        );
        this.preSearchGroupOrder = null;
      }
      for (const view of this.groupViews.values()) {
        view.applySearchFilter(null);
      }
      if (this.searchEmptyEl) {
        this.searchEmptyEl.style.display = 'none';
      }
      return;
    }

    if (this.preSearchGroupOrder === null) {
      this.preSearchGroupOrder = this.getOrderedGroupViews().map(v => v.groupId);
    }

    const scoredGroups: Array<{ view: TabGroupView; score: number }> = [];
    let visibleGroups = 0;
    for (const view of this.getOrderedGroupViews()) {
      const score = view.applySearchFilter(prepared);
      if (score >= 0) visibleGroups++;
      scoredGroups.push({ view, score });
    }

    scoredGroups.sort((a, b) => b.score - a.score);
    applyDomOrder(
      this.tabGroupsContainer,
      scoredGroups.map(item => item.view.div),
    );

    if (this.searchEmptyEl) {
      this.searchEmptyEl.style.display = visibleGroups === 0 && this.groupViews.size > 0 ? 'block' : 'none';
    }
  }

  private updateTotals(): void {
    let total = 0;
    const hasSelection = this.selection.size() > 0;
    const validIds = hasSelection ? new Set<string>() : null;
    for (const view of this.groupViews.values()) {
      total += view.tabs.size;
      if (validIds) {
        for (const tabId of view.tabs.keys()) {
          validIds.add(tabId);
        }
      }
    }
    this.emptyMsgEl.style.display = total === 0 ? 'block' : 'none';
    if (validIds) {
      this.selection.pruneTo(validIds);
    }
    if (this.searchQuery.trim().length > 0) {
      this.applySearchFilter();
    }
  }

  private applyMutation(mutation: StateMutation): void {
    switch (mutation.type) {
      case 'syncState': {
        for (const view of this.groupViews.values()) {
          view.destroy();
        }
        this.groupViews.clear();
        const fragment = document.createDocumentFragment();
        for (const group of mutation.tabGroups) {
          const view = this.createGroupView(group);
          this.groupViews.set(group.id, view);
          fragment.appendChild(view.div);
        }
        this.tabGroupsContainer.appendChild(fragment);
        this.updateTotals();
        break;
      }

      case 'createTabGroups': {
        let insertIdx = mutation.startIndex;
        let firstView: TabGroupView | undefined;
        for (const group of mutation.tabGroups) {
          const view = this.createGroupView(group);
          this.groupViews.set(group.id, view);
          insertAtIndex(view.div, this.tabGroupsContainer, insertIdx++);
          if (!firstView) firstView = view;
        }
        if (firstView) {
          requestAnimationFrame(() => firstView.div.scrollIntoView({ block: 'nearest' }));
        }
        this.updateTotals();
        break;
      }

      case 'createTabs': {
        const view = this.groupViews.get(mutation.tabGroupId);
        if (view) {
          view.prependTabs(mutation.newTabsMeta);
          requestAnimationFrame(() => view.div.scrollIntoView({ block: 'nearest' }));
        }
        this.updateTotals();
        break;
      }

      case 'deleteTabs': {
        const view = this.groupViews.get(mutation.tabGroupId);
        if (view) {
          for (const id of mutation.tabMetaIds) {
            view.removeTab(id);
          }
        }
        this.updateTotals();
        break;
      }

      case 'deleteTabGroup': {
        const view = this.groupViews.get(mutation.tabGroupId);
        if (view) {
          view.destroy();
          this.groupViews.delete(mutation.tabGroupId);
        }
        this.updateTotals();
        break;
      }

      case 'updateTabGroup': {
        const view = this.groupViews.get(mutation.tabGroupId);
        if (!view) break;
        if (mutation.hasLabel) view.setLabel(mutation.label);
        if (mutation.starred !== undefined) view.setStarred(mutation.starred);
        if (mutation.locked !== undefined) view.setLocked(mutation.locked);
        if (mutation.newIndex !== undefined) view.moveToIndex(mutation.newIndex);
        break;
      }

      case 'reorderTabGroup': {
        const view = this.groupViews.get(mutation.tabGroupId);
        view?.moveToIndex(mutation.newIndex);
        break;
      }

      case 'reorderTab': {
        const view = this.groupViews.get(mutation.tabGroupId);
        view?.reorderTab(mutation.tabMetaId, mutation.newIndex);
        break;
      }

      case 'moveTabBetweenTabGroups': {
        const sourceView = this.groupViews.get(mutation.sourceTabGroupId);
        const targetView = this.groupViews.get(mutation.targetTabGroupId);
        if (sourceView && targetView) {
          const movedEl = sourceView.tabs.get(mutation.tabMetaId);
          if (movedEl) {
            const link = movedEl.rowEl.querySelector<HTMLAnchorElement>('a.tabLink');
            const tabMeta: TabMeta = {
              id: mutation.tabMetaId,
              url: link?.href ?? '',
              title: link?.textContent ?? '',
            };
            sourceView.removeTab(mutation.tabMetaId);
            targetView.insertTabAt(tabMeta, mutation.targetTabGroupTabIndex);
          }
        }
        if (mutation.deletedSourceTabGroupId) {
          const deletedView = this.groupViews.get(mutation.deletedSourceTabGroupId);
          deletedView?.destroy();
          this.groupViews.delete(mutation.deletedSourceTabGroupId);
        }
        this.updateTotals();
        break;
      }
    }
  }
}

initTheme();
void new IntaboxPageApp().start();
