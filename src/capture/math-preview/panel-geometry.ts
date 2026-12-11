import {
  clampPreviewBottomHeight,
  clampPreviewSideWidth,
  MATH_PREVIEW_BOTTOM_MIN,
  MATH_PREVIEW_FLOAT_HEIGHT_MAX,
  MATH_PREVIEW_FLOAT_WIDTH_MAX,
  MATH_PREVIEW_SIDE_MAX,
  MATH_PREVIEW_SIDE_MIN,
} from '../../domain/types.ts';

/** Pointer must be this close to a region edge before a drop zone appears. */
export const DOCK_ZONE_PX = 48;
/** A docked header drag longer than this undocks the panel. */
export const UNDOCK_DRAG_PX = 24;
export const DOCK_RAIL_PX = 32;
export const DOCK_STRIP_PX = 36;
export const FLOAT_MIN_WIDTH_PX = 240;
export const FLOAT_MIN_HEIGHT_PX = 120;

export interface PanelRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export type DockEdge = 'left' | 'right' | 'bottom';
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface DockSqueeze {
  edge: DockEdge;
  sizePx: number;
}

const EDGE_RANK: Record<DockEdge, number> = { left: 0, right: 1, bottom: 2 };

function clampRange(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function positive(value: number): number {
  return Math.max(0, value);
}

/**
 * Display width for a side dock. A region narrower than 480px yields a panel
 * narrower than the stored minimum, so the clamp stays possible.
 */
export function runtimeSideWidth(storedPx: number, regionWidthPx: number): number {
  const span = positive(regionWidthPx) * 0.5;
  return clampRange(
    storedPx,
    Math.min(MATH_PREVIEW_SIDE_MIN, span),
    Math.min(MATH_PREVIEW_SIDE_MAX, span),
  );
}

/** Display height for a bottom dock. The upper bound is 60% of the region. */
export function runtimeBottomHeight(storedPx: number, regionHeightPx: number): number {
  const span = positive(regionHeightPx) * 0.6;
  return clampRange(storedPx, Math.min(MATH_PREVIEW_BOTTOM_MIN, span), span);
}

export function placeDockedPanel(input: {
  dock: DockEdge;
  minimized: boolean;
  region: PanelRect | null;
  viewport: ViewportSize;
  sideWidthPx: number;
  bottomHeightPx: number;
}): { rect: PanelRect; squeeze: DockSqueeze | null } {
  const bounds = input.region ?? {
    left: 0,
    top: 0,
    width: input.viewport.width,
    height: input.viewport.height,
  };
  const widthLimit = positive(bounds.width);
  const heightLimit = positive(bounds.height);
  const width =
    input.dock === 'bottom'
      ? widthLimit
      : input.minimized
        ? Math.min(DOCK_RAIL_PX, widthLimit)
        : runtimeSideWidth(input.sideWidthPx, widthLimit);
  const height =
    input.dock === 'bottom'
      ? input.minimized
        ? Math.min(DOCK_STRIP_PX, heightLimit)
        : runtimeBottomHeight(input.bottomHeightPx, heightLimit)
      : heightLimit;
  const rect = {
    left: input.dock === 'right' ? bounds.left + widthLimit - width : bounds.left,
    top: input.dock === 'bottom' ? bounds.top + heightLimit - height : bounds.top,
    width,
    height,
  };
  return {
    rect,
    squeeze:
      input.region === null
        ? null
        : { edge: input.dock, sizePx: input.dock === 'bottom' ? height : width },
  };
}

export interface DropTargetOptions {
  viewport?: ViewportSize;
  sideWidthPx?: number;
  bottomHeightPx?: number;
  minimized?: boolean;
}

/**
 * The dock a floating drag would land on. The pointer is compared with the
 * region, or the viewport when the region is missing. Near a corner the
 * nearer edge wins; an equal distance prefers left, then right, then bottom.
 */
export function dropTarget(
  pointer: { x: number; y: number },
  bounds: PanelRect | null,
  options?: DropTargetOptions,
): { edge: DockEdge; rect: PanelRect } | null {
  const viewport = options?.viewport;
  if (bounds === null && viewport === undefined) return null;
  const box = bounds ?? {
    left: 0,
    top: 0,
    width: viewport?.width ?? 0,
    height: viewport?.height ?? 0,
  };
  if (box.width <= 0 || box.height <= 0) return null;
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  if (pointer.x < box.left || pointer.x > right || pointer.y < box.top || pointer.y > bottom) {
    return null;
  }
  const distances: { edge: DockEdge; distance: number }[] = [];
  const distLeft = pointer.x - box.left;
  const distRight = right - pointer.x;
  const distBottom = bottom - pointer.y;
  if (distLeft <= DOCK_ZONE_PX) distances.push({ edge: 'left', distance: distLeft });
  if (distRight <= DOCK_ZONE_PX) distances.push({ edge: 'right', distance: distRight });
  if (distBottom <= DOCK_ZONE_PX) distances.push({ edge: 'bottom', distance: distBottom });
  if (distances.length === 0) return null;
  distances.sort(
    (left, rightEdge) =>
      left.distance - rightEdge.distance || EDGE_RANK[left.edge] - EDGE_RANK[rightEdge.edge],
  );
  const edge = distances[0]?.edge;
  if (edge === undefined) return null;
  const placed = placeDockedPanel({
    dock: edge,
    minimized: options?.minimized === true,
    region: bounds,
    viewport: viewport ?? { width: box.width, height: box.height },
    sideWidthPx: options?.sideWidthPx ?? 360,
    bottomHeightPx: options?.bottomHeightPx ?? 240,
  });
  return { edge, rect: placed.rect };
}

export function exceedsUndockDistance(deltaX: number, deltaY: number): boolean {
  return Math.hypot(deltaX, deltaY) > UNDOCK_DRAG_PX;
}

/** Places the floating panel so the pointer stays at the same header fraction. */
export function floatPositionKeepingPointer(input: {
  pointerX: number;
  pointerY: number;
  fraction: number;
  offsetY: number;
  width: number;
  height: number;
  viewport: ViewportSize;
}): { left: number; top: number } {
  const fraction = Math.min(1, Math.max(0, input.fraction));
  const placed = clampPanelToViewport(
    {
      left: input.pointerX - fraction * input.width,
      top: input.pointerY - input.offsetY,
      width: input.width,
      height: input.height,
    },
    input.viewport,
  );
  return { left: placed.left, top: placed.top };
}

export function placeFloatingPanel(input: {
  viewport: ViewportSize;
  composer: { left: number; top: number; width: number } | null;
  floatWidthPx: number | null;
  floatHeightPx: number | null;
  dragged: { left: number; top: number } | null;
  contentHeightPx: number;
  /** A minimized pill keeps the expanded anchor and clamps with its own height. */
  minimized?: boolean;
}): PanelRect {
  const storedWidth = input.floatWidthPx;
  const storedHeight = input.floatHeightPx;
  const sized = storedWidth !== null && storedHeight !== null;
  const width = sized ? storedWidth : (input.composer?.width ?? input.viewport.width);
  const layoutHeight = sized ? storedHeight : input.contentHeightPx;
  const height = input.minimized === true ? input.contentHeightPx : layoutHeight;
  const rawLeft = input.dragged?.left ?? input.composer?.left ?? 0;
  const anchorHeight = input.minimized === true ? layoutHeight : height;
  const rawTop =
    input.dragged?.top ??
    (input.composer === null ? 0 : input.composer.top - positive(anchorHeight));
  return clampPanelToViewport(
    { left: rawLeft, top: rawTop, width: positive(width), height: positive(height) },
    input.viewport,
  );
}

export function resizeFloatingPanel(
  start: PanelRect,
  edge: ResizeEdge,
  deltaX: number,
  deltaY: number,
  viewport: ViewportSize,
): PanelRect {
  const minWidth = Math.min(FLOAT_MIN_WIDTH_PX, positive(viewport.width));
  const minHeight = Math.min(FLOAT_MIN_HEIGHT_PX, positive(viewport.height));
  const maxWidth = Math.min(MATH_PREVIEW_FLOAT_WIDTH_MAX, positive(viewport.width));
  const maxHeight = Math.min(MATH_PREVIEW_FLOAT_HEIGHT_MAX, positive(viewport.height));
  const movesLeft = edge === 'w' || edge === 'nw' || edge === 'sw';
  const movesRight = edge === 'e' || edge === 'ne' || edge === 'se';
  const movesTop = edge === 'n' || edge === 'ne' || edge === 'nw';
  const movesBottom = edge === 's' || edge === 'se' || edge === 'sw';

  let left = start.left;
  let top = start.top;
  let right = start.left + start.width;
  let bottom = start.top + start.height;
  if (movesLeft) left += deltaX;
  if (movesRight) right += deltaX;
  if (movesTop) top += deltaY;
  if (movesBottom) bottom += deltaY;
  left = Math.max(0, left);
  top = Math.max(0, top);
  right = Math.min(viewport.width, right);
  bottom = Math.min(viewport.height, bottom);

  if (right - left < minWidth) {
    if (movesLeft && !movesRight) left = right - minWidth;
    else right = left + minWidth;
  }
  if (bottom - top < minHeight) {
    if (movesTop && !movesBottom) top = bottom - minHeight;
    else bottom = top + minHeight;
  }
  if (right - left > maxWidth) {
    if (movesLeft && !movesRight) left = right - maxWidth;
    else right = left + maxWidth;
  }
  if (bottom - top > maxHeight) {
    if (movesTop && !movesBottom) top = bottom - maxHeight;
    else bottom = top + maxHeight;
  }
  left = Math.max(0, left);
  top = Math.max(0, top);
  right = Math.min(viewport.width, right);
  bottom = Math.min(viewport.height, bottom);
  if (right - left < minWidth) {
    left = Math.max(0, Math.min(left, viewport.width - minWidth));
    right = Math.min(viewport.width, left + minWidth);
  }
  if (bottom - top < minHeight) {
    top = Math.max(0, Math.min(top, viewport.height - minHeight));
    bottom = Math.min(viewport.height, top + minHeight);
  }
  return { left, top, width: positive(right - left), height: positive(bottom - top) };
}

/** Next stored dock size after a splitter drag. Positive delta moves right or down. */
export function storedSizeAfterSplitter(
  dock: DockEdge,
  startPx: number,
  pointerDeltaPx: number,
): number {
  const next = dock === 'left' ? startPx + pointerDeltaPx : startPx - pointerDeltaPx;
  return dock === 'bottom' ? clampPreviewBottomHeight(next) : clampPreviewSideWidth(next);
}

function clampPanelToViewport(rect: PanelRect, viewport: ViewportSize): PanelRect {
  const width = Math.min(positive(rect.width), positive(viewport.width));
  const height = Math.min(positive(rect.height), positive(viewport.height));
  return {
    left: clampRange(rect.left, 0, Math.max(0, viewport.width - width)),
    top: clampRange(rect.top, 0, Math.max(0, viewport.height - height)),
    width,
    height,
  };
}
