import type { MathPreviewDock } from '../../domain/types.ts';
import {
  dropTarget,
  exceedsUndockDistance,
  floatPositionKeepingPointer,
  resizeFloatingPanel,
  storedSizeAfterSplitter,
  UNDOCK_DRAG_PX,
  type DockEdge,
  type PanelRect,
  type ResizeEdge,
} from './panel-geometry.ts';

export const RESIZE_EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

export interface DropZone {
  edge: DockEdge;
  rect: PanelRect;
}

export interface PanelPointer {
  /** Ends the active gesture and drops its move listeners. */
  cancel(): void;
  /** Ends the gesture and removes every listener this attachment added. */
  stop(): void;
}

interface PointerLayout {
  dock: MathPreviewDock;
  minimized: boolean;
  sideWidthPx: number;
  bottomHeightPx: number;
  floatWidthPx: number | null;
  floatHeightPx: number | null;
}

interface HeaderGesture {
  kind: 'header';
  pointerId: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  originDock: MathPreviewDock;
  originMinimized: boolean;
  undocked: boolean;
  point: { left: number; top: number };
}

interface ResizeGesture {
  kind: 'resize';
  pointerId: number;
  edge: ResizeEdge;
  startX: number;
  startY: number;
  start: PanelRect;
  rect: PanelRect;
}

interface SplitterGesture {
  kind: 'splitter';
  pointerId: number;
  startX: number;
  startY: number;
  startSize: number;
  dock: DockEdge;
  size: number;
}

type Gesture = HeaderGesture | ResizeGesture | SplitterGesture;

function isResizeEdge(value: string | null): value is ResizeEdge {
  return RESIZE_EDGES.some((edge) => edge === value);
}

function sameRect(left: PanelRect, right: PanelRect): boolean {
  return (
    left.left === right.left &&
    left.top === right.top &&
    left.width === right.width &&
    left.height === right.height
  );
}

function viewportOf(view: Window | null): { width: number; height: number } {
  if (view === null) return { width: 0, height: 0 };
  return { width: view.innerWidth, height: view.innerHeight };
}

function clampPoint(
  left: number,
  top: number,
  width: number,
  height: number,
  view: Window | null,
): { left: number; top: number } {
  const viewport = viewportOf(view);
  if (viewport.width <= 0 || viewport.height <= 0) return { left, top };
  return {
    left: Math.min(Math.max(0, viewport.width - width), Math.max(0, left)),
    top: Math.min(Math.max(0, viewport.height - height), Math.max(0, top)),
  };
}

function release(element: HTMLElement, pointerId: number): void {
  try {
    if (typeof element.hasPointerCapture !== 'function' || element.hasPointerCapture(pointerId)) {
      element.releasePointerCapture(pointerId);
    }
  } catch {
    // The pointer is already gone.
  }
}

/**
 * Header drag, drag-to-dock, undock, splitter, and floating resize.
 * `stop` releases every capture and listener this call added.
 */
export function attachPanelPointer(input: {
  header: HTMLElement;
  host: HTMLElement;
  splitter: HTMLElement;
  handles: readonly HTMLElement[];
  view: Window | null;
  getLayout: () => PointerLayout;
  getRegion: () => PanelRect | null;
  onFloatMove: (point: { left: number; top: number }, drop: DropZone | null) => void;
  onCommitDock: (dock: MathPreviewDock, point: { left: number; top: number } | null) => void;
  onResize: (rect: PanelRect, phase: 'move' | 'up' | 'revert') => void;
  onSplitter: (sizePx: number, phase: 'move' | 'up') => void;
  onTapMinimized: () => void;
  onGestureStart: () => void;
  onGestureEnd: () => void;
}): PanelPointer {
  let gesture: Gesture | undefined;
  let captureEl: HTMLElement | undefined;

  function endCapture(): void {
    const hadGesture = gesture !== undefined;
    if (captureEl !== undefined && gesture !== undefined) {
      release(captureEl, gesture.pointerId);
      captureEl.removeEventListener('pointermove', onPointerMove);
      captureEl.removeEventListener('pointerup', onPointerUp);
      captureEl.removeEventListener('pointercancel', onPointerUp);
    }
    gesture = undefined;
    captureEl = undefined;
    if (hadGesture) input.onGestureEnd();
  }

  function begin(element: HTMLElement, next: Gesture, event: PointerEvent): void {
    endCapture();
    gesture = next;
    captureEl = element;
    input.onGestureStart();
    element.addEventListener('pointermove', onPointerMove);
    element.addEventListener('pointerup', onPointerUp);
    element.addEventListener('pointercancel', onPointerUp);
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic or already-ended pointers cannot be captured.
    }
  }

  function currentDrop(clientX: number, clientY: number): DropZone | null {
    const layout = input.getLayout();
    const region = input.getRegion();
    return dropTarget({ x: clientX, y: clientY }, region, {
      viewport: viewportOf(input.view),
      sideWidthPx: layout.sideWidthPx,
      bottomHeightPx: layout.bottomHeightPx,
      minimized: layout.minimized,
    });
  }

  function onHeaderDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const target = event.target;
    if (target instanceof Element && target.closest('button')) return;
    const layout = input.getLayout();
    const rect = input.host.getBoundingClientRect();
    begin(
      input.header,
      {
        kind: 'header',
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        originDock: layout.dock,
        originMinimized: layout.minimized,
        undocked: false,
        point: { left: rect.left, top: rect.top },
      },
      event,
    );
  }

  function onHandleDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const layout = input.getLayout();
    if (layout.dock !== 'float' || layout.minimized) return;
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement)) return;
    if (!isResizeEdge(target.getAttribute('data-resize'))) return;
    const edge = target.getAttribute('data-resize');
    if (!isResizeEdge(edge)) return;
    const rect = input.host.getBoundingClientRect();
    begin(
      target,
      {
        kind: 'resize',
        pointerId: event.pointerId,
        edge,
        startX: event.clientX,
        startY: event.clientY,
        start: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      },
      event,
    );
  }

  function onSplitterDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const layout = input.getLayout();
    if (layout.dock === 'float' || layout.minimized) return;
    const size = layout.dock === 'bottom' ? layout.bottomHeightPx : layout.sideWidthPx;
    begin(
      input.splitter,
      {
        kind: 'splitter',
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startSize: size,
        dock: layout.dock,
        size,
      },
      event,
    );
  }

  function moveHeader(event: PointerEvent, header: HeaderGesture): void {
    if (header.originDock !== 'float' && !header.undocked) {
      if (!exceedsUndockDistance(event.clientX - header.startX, event.clientY - header.startY)) {
        return;
      }
      const docked = input.host.getBoundingClientRect();
      const fraction = docked.width <= 0 ? 0 : header.offsetX / docked.width;
      const offsetY = header.offsetY;
      header.undocked = true;
      // Size the host as floating before measuring, so the pointer stays on the
      // same header fraction of the floating box rather than the docked one.
      input.onFloatMove({ left: docked.left, top: docked.top }, null);
      const floated = input.host.getBoundingClientRect();
      const parked = floatPositionKeepingPointer({
        pointerX: event.clientX,
        pointerY: event.clientY,
        fraction,
        offsetY,
        width: floated.width,
        height: floated.height,
        viewport: viewportOf(input.view),
      });
      input.onFloatMove(parked, currentDrop(event.clientX, event.clientY));
      const placed = input.host.getBoundingClientRect();
      header.offsetX = event.clientX - placed.left;
      header.offsetY = event.clientY - placed.top;
      header.point = { left: placed.left, top: placed.top };
      return;
    }
    const bounds = input.host.getBoundingClientRect();
    header.point = clampPoint(
      event.clientX - header.offsetX,
      event.clientY - header.offsetY,
      bounds.width,
      bounds.height,
      input.view,
    );
    input.onFloatMove(header.point, currentDrop(event.clientX, event.clientY));
  }

  function onPointerMove(event: PointerEvent): void {
    const active = gesture;
    if (active === undefined || event.pointerId !== active.pointerId) return;
    if (active.kind === 'header') {
      moveHeader(event, active);
      return;
    }
    if (active.kind === 'resize') {
      const rect = resizeFloatingPanel(
        active.start,
        active.edge,
        event.clientX - active.startX,
        event.clientY - active.startY,
        viewportOf(input.view),
      );
      active.rect = rect;
      input.onResize(rect, 'move');
      return;
    }
    const delta =
      active.dock === 'bottom' ? event.clientY - active.startY : event.clientX - active.startX;
    active.size = storedSizeAfterSplitter(active.dock, active.startSize, delta);
    input.onSplitter(active.size, 'move');
  }

  function onPointerUp(event: PointerEvent): void {
    const active = gesture;
    if (active === undefined || event.pointerId !== active.pointerId) return;
    if (active.kind === 'resize') {
      input.onResize(active.rect, sameRect(active.start, active.rect) ? 'revert' : 'up');
      endCapture();
      return;
    }
    if (active.kind === 'splitter') {
      if (active.size !== active.startSize) input.onSplitter(active.size, 'up');
      endCapture();
      return;
    }
    const drop = currentDrop(event.clientX, event.clientY);
    const distance = Math.hypot(event.clientX - active.startX, event.clientY - active.startY);
    const dragged = exceedsUndockDistance(
      event.clientX - active.startX,
      event.clientY - active.startY,
    );
    if (drop !== null && (active.undocked || (active.originDock === 'float' && dragged))) {
      input.onCommitDock(drop.edge, active.point);
    } else if (active.undocked) {
      input.onCommitDock('float', active.point);
    } else if (active.originMinimized && distance <= UNDOCK_DRAG_PX) {
      input.onTapMinimized();
    }
    endCapture();
  }

  input.header.addEventListener('pointerdown', onHeaderDown);
  input.splitter.addEventListener('pointerdown', onSplitterDown);
  for (const handle of input.handles) handle.addEventListener('pointerdown', onHandleDown);

  return {
    cancel: endCapture,
    stop() {
      endCapture();
      input.header.removeEventListener('pointerdown', onHeaderDown);
      input.splitter.removeEventListener('pointerdown', onSplitterDown);
      for (const handle of input.handles) handle.removeEventListener('pointerdown', onHandleDown);
    },
  };
}
