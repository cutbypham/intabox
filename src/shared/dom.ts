import { APP_NAME } from './constants.ts';
import type { TabSelectionGroup } from './types.ts';

export type SvgIconName = 'inbox' | 'star' | 'lock' | 'tabGroup' | 'close' | 'chevronRight' | 'chevronDown' | 'search';

const SVG_NS = 'http://www.w3.org/2000/svg';
const svgIconCache = new Map<string, SVGSVGElement>();

export function createSvgIcon(name: SvgIconName, sizePx = 16): SVGSVGElement {
  const cacheKey = `${name}:${sizePx}`;
  const cached = svgIconCache.get(cacheKey);
  if (cached) {
    return cached.cloneNode(true) as SVGSVGElement;
  }

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(sizePx));
  svg.setAttribute('height', String(sizePx));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.style.display = 'inline-block';
  svg.style.verticalAlign = 'middle';

  const addPath = (d: string, fill = 'none') => {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    if (fill !== 'none') p.setAttribute('fill', fill);
    svg.appendChild(p);
  };

  switch (name) {
    case 'inbox':
      addPath('M22 12h-6l-2 3h-4l-2-3H2');
      addPath(
        'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
      );
      break;
    case 'star':
      addPath(
        'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z',
        'currentColor',
      );
      break;
    case 'lock': {
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('x', '3');
      rect.setAttribute('y', '11');
      rect.setAttribute('width', '18');
      rect.setAttribute('height', '11');
      rect.setAttribute('rx', '2');
      rect.setAttribute('ry', '2');
      svg.appendChild(rect);
      addPath('M7 11V7a5 5 0 0 1 10 0v4');
      break;
    }
    case 'tabGroup': {
      const r1 = document.createElementNS(SVG_NS, 'rect');
      r1.setAttribute('x', '3');
      r1.setAttribute('y', '5');
      r1.setAttribute('width', '14');
      r1.setAttribute('height', '14');
      r1.setAttribute('rx', '2');
      svg.appendChild(r1);
      addPath('M7 5V3a1 1 0 0 1 1-1h11a2 2 0 0 1 2 2v11a1 1 0 0 1-1 1h-2');
      break;
    }
    case 'close':
      addPath('M18 6 6 18');
      addPath('m6 6 12 12');
      break;
    case 'chevronRight':
      addPath('m9 18 6-6-6-6');
      break;
    case 'chevronDown':
      addPath('m6 9 6 6 6-6');
      break;
    case 'search': {
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', '11');
      circle.setAttribute('cy', '11');
      circle.setAttribute('r', '8');
      svg.appendChild(circle);
      addPath('m21 21-4.3-4.3');
      break;
    }
  }

  svgIconCache.set(cacheKey, svg);
  return svg.cloneNode(true) as SVGSVGElement;
}

export function clearChildren(target: string | HTMLElement | null): void {
  const element = typeof target === 'string' ? document.getElementById(target) : target;
  if (!element) return;
  element.replaceChildren();
}

export function createSpacer(heightPx: number): HTMLDivElement {
  const div = document.createElement('div');
  div.style.fontSize = '1px';
  div.style.height = `${heightPx}px`;
  div.style.width = '1px';
  return div;
}

export function insertAtIndex(child: HTMLElement, parent: HTMLElement, index?: number): void {
  if (child.parentNode) {
    child.remove();
  }
  const referenceNode =
    index === undefined || index >= parent.children.length || parent.children.length === 0
      ? null
      : parent.children[Math.max(0, index)];
  parent.insertBefore(child, referenceNode);
}

/**
 * Minimalist monochrome Inbox icon + Intabox wordmark.
 */
export function createTopLeftLogo(): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.style.position = 'absolute';
  wrap.style.top = '24px';
  wrap.style.left = '28px';
  wrap.style.display = 'inline-flex';
  wrap.style.alignItems = 'center';
  wrap.style.gap = '10px';
  wrap.style.color = 'var(--text-color-em)';
  wrap.style.userSelect = 'none';

  const badge = document.createElement('div');
  badge.style.width = '30px';
  badge.style.height = '30px';
  badge.style.borderRadius = '7px';
  badge.style.backgroundColor = 'var(--accent-bg)';
  badge.style.color = 'var(--accent-fg)';
  badge.style.display = 'inline-flex';
  badge.style.alignItems = 'center';
  badge.style.justifyContent = 'center';
  badge.appendChild(createSvgIcon('inbox', 18));

  const wordmark = document.createElement('span');
  wordmark.textContent = APP_NAME.toLowerCase();
  wordmark.style.fontSize = '21px';
  wordmark.style.fontWeight = '600';
  wordmark.style.letterSpacing = '-0.03em';
  wordmark.style.lineHeight = '1';

  wrap.append(badge, wordmark);
  return wrap;
}

export function createPageHeader(text: string): HTMLDivElement {
  const div = document.createElement('div');
  div.id = 'headerText';
  div.style.paddingTop = '40px';
  div.style.paddingBottom = '20px';
  div.style.paddingLeft = '240px';
  div.style.fontSize = '16px';
  div.style.color = 'var(--text-color-weak)';
  div.style.fontWeight = '300';
  div.style.borderBottom = '1px dashed var(--dash-color)';
  div.style.marginBottom = '10px';
  div.textContent = text;
  return div;
}

export function createClickableLink(
  content: string | HTMLElement,
  fontSizePx: number,
  onClick: (labelEl: HTMLSpanElement) => void,
): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.style.fontSize = `${fontSizePx}px`;
  wrapper.className = 'clickable';

  const span = document.createElement('span');
  if (typeof content === 'string') {
    span.textContent = content;
  } else {
    span.appendChild(content);
  }
  span.style.verticalAlign = 'middle';
  span.onclick = () => onClick(span);
  wrapper.appendChild(span);
  return wrapper;
}

export function createBrandText(fullText: string): HTMLSpanElement {
  const container = document.createElement('span');
  const idx = fullText.indexOf(APP_NAME);
  if (idx === -1) {
    container.textContent = fullText;
    return container;
  }

  const brand = document.createElement('span');
  brand.style.fontWeight = '600';
  brand.textContent = APP_NAME;

  if (idx > 0) {
    container.appendChild(document.createTextNode(fullText.slice(0, idx)));
  }
  container.appendChild(brand);
  const tail = fullText.slice(idx + APP_NAME.length);
  if (tail) {
    container.appendChild(document.createTextNode(tail));
  }
  return container;
}

export function createCollapsibleSection(initiallyOpen: boolean, title: string, contentEl: HTMLElement): HTMLDivElement {
  let open = initiallyOpen;
  const wrapper = document.createElement('div');

  const header = document.createElement('div');
  header.style.paddingLeft = '26px';
  header.style.position = 'relative';
  header.textContent = title;
  header.style.fontSize = '16px';
  header.style.cursor = 'pointer';

  const iconSlot = document.createElement('span');
  iconSlot.style.position = 'absolute';
  iconSlot.style.left = '0px';
  iconSlot.style.top = '2px';
  iconSlot.style.color = 'var(--text-color)';

  const renderIcon = (isOpen: boolean) => {
    iconSlot.replaceChildren(createSvgIcon(isOpen ? 'chevronDown' : 'chevronRight', 18));
  };
  renderIcon(open);
  header.appendChild(iconSlot);

  const body = document.createElement('div');
  body.style.paddingLeft = '26px';
  body.style.paddingTop = '10px';
  body.appendChild(contentEl);
  body.style.display = open ? 'block' : 'none';

  header.onclick = () => {
    open = !open;
    renderIcon(open);
    body.style.display = open ? 'block' : 'none';
  };

  wrapper.append(header, body);
  return wrapper;
}

let measureCanvasCtx: CanvasRenderingContext2D | null | undefined;

/**
 * Measures text width off-DOM via Canvas 2D so inline editable labels never cause layout thrashing.
 */
export function measureTextWidth(text: string, fontSizePx: number, fontWeight = '300'): number {
  if (!text) return 20;
  if (measureCanvasCtx === undefined) {
    try {
      const canvas = document.createElement('canvas');
      measureCanvasCtx = canvas.getContext('2d');
    } catch {
      measureCanvasCtx = null;
    }
  }
  if (measureCanvasCtx) {
    measureCanvasCtx.font = `${fontWeight} ${fontSizePx}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    return Math.ceil(measureCanvasCtx.measureText(text).width);
  }
  return Math.max(20, text.length * fontSizePx * 0.55);
}

export function isPrimaryMouseButton(event: MouseEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  if ('buttons' in event) return event.buttons === 1;
  return (event as MouseEvent).button === 0;
}

export interface DragPayload {
  selection: TabSelectionGroup[];
  totalCount: number;
  sourceGroupIds: Set<string>;
  draggedTabIds: Set<string>;
  singleTab?: { groupId: string; tabId: string };
  draggedGroupId?: string;
}

interface PageRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface DropZone {
  element: HTMLElement;
  indicatorEl?: HTMLElement;
  highlightEl?: HTMLElement;
  fixed?: boolean;
  canAccept?: (payload: DragPayload) => boolean;
  onDrop: (payload: DragPayload) => Promise<void>;
  pageRect?: PageRect;
  viewportRect?: PageRect;
}

export type TabBarDropEdge = 'top' | 'left' | 'right';

export interface TopDropHandler {
  onTopStateChange?: (active: boolean, payload: DragPayload | null, edge?: TabBarDropEdge | null) => void;
  onTopDrop: (payload: DragPayload, event: PointerEvent | MouseEvent) => Promise<void> | void;
}

export function createDragBadgeGhost(
  label: string,
  clientX: number,
  clientY: number,
): {
  element: HTMLElement;
  left: number;
  top: number;
  indicatorWidth: number;
  indicatorHeight: number;
} {
  const pill = document.createElement('div');
  pill.className = 'drag-badge-ghost';
  pill.textContent = label;
  return {
    element: pill,
    left: clientX + 12,
    top: clientY + 12,
    indicatorWidth: 240,
    indicatorHeight: 24,
  };
}

/**
 * GPU-composited drag-and-drop controller for tab reordering and group merging.
 */
export class DragController {
  isDragging = false;
  private payload: DragPayload | null = null;
  private ghostContainer: HTMLDivElement | null = null;
  private activeDropZone: DropZone | null = null;
  private dropZones: DropZone[] = [];
  private activeDropZones: DropZone[] = [];
  private topDropHandler: TopDropHandler | null = null;
  private activeTabBarEdge: TabBarDropEdge | null = null;
  private dragWidth = 0;
  private dragHeight = 0;
  private rafId: number | null = null;
  private autoScrollRafId: number | null = null;
  private pendingDx = 0;
  private pendingDy = 0;
  private pendingClientX = 0;
  private pendingClientY = 0;

  registerDropZone(options: {
    element: HTMLElement;
    indicatorEl?: HTMLElement;
    highlightEl?: HTMLElement;
    fixed?: boolean;
    canAccept?: (payload: DragPayload) => boolean;
    onDrop: (payload: DragPayload) => Promise<void>;
  }): void {
    this.dropZones.push({
      element: options.element,
      indicatorEl: options.indicatorEl,
      highlightEl: options.highlightEl,
      fixed: options.fixed,
      canAccept: options.canAccept,
      onDrop: options.onDrop,
    });
  }

  unregisterDropZonesFor(predicate: (element: HTMLElement) => boolean): void {
    this.dropZones = this.dropZones.filter(z => !predicate(z.element));
  }

  setTopDropHandler(handler: TopDropHandler | null): void {
    this.topDropHandler = handler;
  }

  createDropIndicator(): HTMLDivElement {
    const div = document.createElement('div');
    div.style.background = 'var(--drop-area-gradient)';
    div.style.display = 'none';
    return div;
  }

  attachDraggable(options: {
    handle: HTMLElement;
    canStartDrag?: (downEvent: MouseEvent) => boolean;
    getPayload: () => DragPayload | null;
    createGhost: (
      payload: DragPayload,
      startClientX: number,
      startClientY: number,
    ) => {
      element: HTMLElement;
      left: number;
      top: number;
      indicatorWidth: number;
      indicatorHeight: number;
    };
    isLocked: () => boolean;
    onDragStart?: (payload: DragPayload) => void;
    onDragEnd?: () => void;
  }): void {
    const { handle, canStartDrag, getPayload, createGhost, isLocked, onDragStart, onDragEnd } = options;

    handle.addEventListener('dragstart', (dragEvent: DragEvent) => {
      if (!isLocked()) {
        dragEvent.preventDefault();
      }
    });

    handle.addEventListener('pointerdown', (downEvent: PointerEvent) => {
      if (!isPrimaryMouseButton(downEvent) || isLocked()) return;
      if (canStartDrag && !canStartDrag(downEvent)) return;

      const pointerId = downEvent.pointerId;
      const startClientX = downEvent.clientX;
      const startClientY = downEvent.clientY;
      let started = false;
      let aborted = false;

      const beginDrag = (clientX: number, clientY: number): boolean => {
        const nextPayload = getPayload();
        if (!nextPayload || nextPayload.totalCount === 0) {
          aborted = true;
          return false;
        }

        started = true;
        this.isDragging = true;
        this.payload = nextPayload;
        this.pendingClientX = clientX;
        this.pendingClientY = clientY;
        this.pendingDx = clientX - startClientX;
        this.pendingDy = clientY - startClientY;
        document.body.classList.add('is-dragging-tabs');
        if (nextPayload.draggedGroupId) {
          document.body.classList.add('is-dragging-group');
        }

        try {
          handle.setPointerCapture?.(pointerId);
        } catch {
          // Ignore if pointer capture is unavailable (e.g. synthetic test events)
        }

        const activeZones: DropZone[] = [];
        const scrollX = window.scrollX;
        const scrollY = window.scrollY;
        for (const zone of this.dropZones) {
          if (zone.element.isConnected && (!zone.canAccept || zone.canAccept(nextPayload))) {
            const rect = zone.element.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) {
              zone.pageRect = undefined;
              zone.viewportRect = undefined;
              continue;
            }
            if (zone.fixed) {
              zone.viewportRect = {
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
              };
              zone.pageRect = undefined;
            } else {
              zone.pageRect = {
                left: rect.left + scrollX,
                top: rect.top + scrollY,
                right: rect.right + scrollX,
                bottom: rect.bottom + scrollY,
              };
              zone.viewportRect = undefined;
            }
            activeZones.push(zone);
          } else {
            zone.pageRect = undefined;
            zone.viewportRect = undefined;
          }
        }
        this.activeDropZones = activeZones;

        const ghostSpec = createGhost(nextPayload, startClientX, startClientY);
        this.dragWidth = ghostSpec.indicatorWidth;
        this.dragHeight = ghostSpec.indicatorHeight;

        const ghost = document.createElement('div');
        ghost.style.pointerEvents = 'none';
        ghost.style.zIndex = '100000';
        ghost.style.position = 'fixed';
        ghost.style.left = `${ghostSpec.left}px`;
        ghost.style.top = `${ghostSpec.top}px`;
        ghost.style.willChange = 'transform';
        ghost.appendChild(ghostSpec.element);
        document.body.appendChild(ghost);
        this.ghostContainer = ghost;

        onDragStart?.(nextPayload);
        this.startAutoScroll();
        return true;
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (aborted || moveEvent.pointerId !== pointerId) return;
        const dx = moveEvent.clientX - startClientX;
        const dy = moveEvent.clientY - startClientY;

        if (!started && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
          if (!beginDrag(moveEvent.clientX, moveEvent.clientY)) return;
        }

        if (!started) return;
        moveEvent.preventDefault();
        this.pendingDx = dx;
        this.pendingDy = dy;
        this.pendingClientX = moveEvent.clientX;
        this.pendingClientY = moveEvent.clientY;

        if (this.rafId === null) {
          this.rafId = requestAnimationFrame(() => {
            this.rafId = null;
            this.flushFrame();
          });
        }
      };

      const onDocumentLeave = (leaveEvent: PointerEvent) => {
        if (aborted || started || leaveEvent.pointerId !== pointerId) return;
        if ((leaveEvent.buttons & 1) === 0 || !this.getTabBarDropEdge(leaveEvent.clientX, leaveEvent.clientY)) return;
        if (!beginDrag(leaveEvent.clientX, leaveEvent.clientY)) return;
        this.flushFrame();
      };

      const finishDrag = async (endEvent: PointerEvent, cancelled: boolean) => {
        if (endEvent.pointerId !== pointerId) return;
        document.removeEventListener('pointermove', onPointerMove);
        document.removeEventListener('pointerup', onPointerUp);
        document.removeEventListener('pointercancel', onPointerCancel);
        document.documentElement.removeEventListener('pointerleave', onDocumentLeave);

        if (this.rafId !== null) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        if (this.autoScrollRafId !== null) {
          cancelAnimationFrame(this.autoScrollRafId);
          this.autoScrollRafId = null;
        }

        if (!started) return;
        try {
          if (handle.hasPointerCapture?.(pointerId)) {
            handle.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore if pointer capture is unavailable
        }

        this.isDragging = false;
        const wasOutsideTabBar = this.activeTabBarEdge !== null;
        this.activeTabBarEdge = null;
        document.body.classList.remove(
          'is-dragging-tabs',
          'is-dragging-group',
          'is-dragging-to-tab-bar',
          'is-dragging-to-tab-bar--top',
          'is-dragging-to-tab-bar--left',
          'is-dragging-to-tab-bar--right',
        );
        this.topDropHandler?.onTopStateChange?.(false, null, null);

        const swallowClick = (clickEvent: MouseEvent) => {
          clickEvent.preventDefault();
          clickEvent.stopPropagation();
        };
        window.addEventListener('click', swallowClick, true);
        setTimeout(() => {
          window.removeEventListener('click', swallowClick, true);
        }, 0);

        const droppedZone = this.activeDropZone;
        const currentPayload = this.payload;
        this.activeDropZone = null;

        for (const zone of this.activeDropZones) {
          if (zone.indicatorEl) {
            zone.indicatorEl.style.display = 'none';
          }
          zone.highlightEl?.classList.remove('is-drop-target');
          zone.pageRect = undefined;
          zone.viewportRect = undefined;
        }
        this.activeDropZones = [];

        if (this.ghostContainer) {
          this.ghostContainer.remove();
          this.ghostContainer = null;
        }

        try {
          if (!cancelled && currentPayload) {
            const dropEdge = this.getTabBarDropEdge(endEvent.clientX, endEvent.clientY);
            if ((wasOutsideTabBar || dropEdge !== null) && this.topDropHandler) {
              await this.topDropHandler.onTopDrop(currentPayload, endEvent);
            } else if (droppedZone) {
              await droppedZone.onDrop(currentPayload);
            }
          }
        } catch (err) {
          console.error('Failed to complete drop action:', err);
        } finally {
          this.payload = null;
          onDragEnd?.();
        }
      };

      const onPointerUp = (upEvent: PointerEvent) => {
        void finishDrag(upEvent, false);
      };

      const onPointerCancel = (cancelEvent: PointerEvent) => {
        void finishDrag(cancelEvent, true);
      };

      downEvent.preventDefault();
      downEvent.stopPropagation();
      document.addEventListener('pointermove', onPointerMove);
      document.addEventListener('pointerup', onPointerUp);
      document.addEventListener('pointercancel', onPointerCancel);
      document.documentElement.addEventListener('pointerleave', onDocumentLeave);
    });
  }

  private getTabBarDropEdge(clientX: number, clientY: number): TabBarDropEdge | null {
    if (clientY <= 0) return 'top';
    if (clientX <= 0) return 'left';
    if (clientX >= window.innerWidth) return 'right';
    return null;
  }

  private startAutoScroll(): void {
    const step = () => {
      if (!this.isDragging) return;
      const edgeThreshold = 36;
      const maxSpeed = 14;
      let deltaY = 0;

      if (!this.activeDropZone?.fixed && this.activeTabBarEdge === null) {
        if (this.pendingClientY < edgeThreshold) {
          deltaY = -Math.ceil(((edgeThreshold - this.pendingClientY) / edgeThreshold) * maxSpeed);
        } else if (this.pendingClientY > window.innerHeight - edgeThreshold) {
          deltaY = Math.ceil(((this.pendingClientY - (window.innerHeight - edgeThreshold)) / edgeThreshold) * maxSpeed);
        }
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
    if (this.ghostContainer) {
      this.ghostContainer.style.transform = `translate3d(${this.pendingDx}px, ${this.pendingDy}px, 0)`;
    }

    const clientX = this.pendingClientX;
    const clientY = this.pendingClientY;
    const edge = this.topDropHandler ? this.getTabBarDropEdge(clientX, clientY) : null;

    if (edge !== null && this.topDropHandler) {
      if (this.activeDropZone) {
        if (this.activeDropZone.indicatorEl) {
          this.activeDropZone.indicatorEl.style.display = 'none';
        }
        this.activeDropZone.highlightEl?.classList.remove('is-drop-target');
        this.activeDropZone = null;
      }
      if (this.activeTabBarEdge !== edge) {
        this.activeTabBarEdge = edge;
        document.body.classList.remove(
          'is-dragging-to-tab-bar--top',
          'is-dragging-to-tab-bar--left',
          'is-dragging-to-tab-bar--right',
        );
        document.body.classList.add('is-dragging-to-tab-bar', `is-dragging-to-tab-bar--${edge}`);
        this.topDropHandler.onTopStateChange?.(true, this.payload, edge);
      }
      return;
    }

    if (this.activeTabBarEdge !== null) {
      this.activeTabBarEdge = null;
      document.body.classList.remove(
        'is-dragging-to-tab-bar',
        'is-dragging-to-tab-bar--top',
        'is-dragging-to-tab-bar--left',
        'is-dragging-to-tab-bar--right',
      );
      this.topDropHandler?.onTopStateChange?.(false, this.payload, null);
    }

    const pageX = clientX + window.scrollX;
    const pageY = clientY + window.scrollY;
    let matched: DropZone | null = null;

    for (const zone of this.activeDropZones) {
      if (zone.fixed) {
        const vRect = zone.viewportRect;
        if (vRect && clientX >= vRect.left && clientX <= vRect.right && clientY >= vRect.top && clientY <= vRect.bottom) {
          matched = zone;
          break;
        }
      } else {
        const rect = zone.pageRect;
        if (rect && pageX >= rect.left && pageX <= rect.right && pageY >= rect.top && pageY <= rect.bottom) {
          matched = zone;
          break;
        }
      }
    }

    if (matched === this.activeDropZone) {
      return;
    }

    if (this.activeDropZone) {
      if (this.activeDropZone.indicatorEl) {
        this.activeDropZone.indicatorEl.style.display = 'none';
      }
      this.activeDropZone.highlightEl?.classList.remove('is-drop-target');
    }

    if (matched) {
      if (matched.indicatorEl) {
        matched.indicatorEl.style.display = 'block';
        matched.indicatorEl.style.width = `${this.dragWidth}px`;
        matched.indicatorEl.style.height = `${this.dragHeight}px`;
        matched.indicatorEl.style.border = 'var(--drop-area-border)';
      }
      matched.highlightEl?.classList.add('is-drop-target');
    }

    this.activeDropZone = matched;
  }
}
