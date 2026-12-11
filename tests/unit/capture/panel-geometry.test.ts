import { describe, expect, it } from 'vitest';
import {
  DOCK_ZONE_PX,
  UNDOCK_DRAG_PX,
  dropTarget,
  exceedsUndockDistance,
  floatPositionKeepingPointer,
  placeDockedPanel,
  placeFloatingPanel,
  resizeFloatingPanel,
  runtimeBottomHeight,
  runtimeSideWidth,
  storedSizeAfterSplitter,
} from '../../../src/capture/math-preview/panel-geometry.ts';

const viewport = { width: 1200, height: 800 };
const region = { left: 300, top: 40, width: 800, height: 700 };

describe('runtime clamps', () => {
  it('keeps a stored side width inside half the region and the absolute limits', () => {
    expect(runtimeSideWidth(360, 1000)).toBe(360);
    expect(runtimeSideWidth(100, 1000)).toBe(240);
    expect(runtimeSideWidth(800, 1000)).toBe(500);
    expect(runtimeSideWidth(800, 2000)).toBe(720);
  });

  it('narrows the side panel when the region is narrower than 480px', () => {
    expect(runtimeSideWidth(360, 400)).toBe(200);
    expect(runtimeSideWidth(100, 400)).toBe(200);
  });

  it('clamps bottom height to 60 percent of the region, with a 120px floor when it fits', () => {
    expect(runtimeBottomHeight(240, 1000)).toBe(240);
    expect(runtimeBottomHeight(100, 1000)).toBe(120);
    expect(runtimeBottomHeight(700, 1000)).toBe(600);
    expect(runtimeBottomHeight(720, 2000)).toBe(720);
    expect(runtimeBottomHeight(240, 100)).toBe(60);
  });
});

describe('placeDockedPanel', () => {
  it('places an expanded left, right, and bottom dock on the region and squeezes by that size', () => {
    expect(
      placeDockedPanel({
        dock: 'left',
        minimized: false,
        region,
        viewport,
        sideWidthPx: 360,
        bottomHeightPx: 240,
      }),
    ).toEqual({
      rect: { left: 300, top: 40, width: 360, height: 700 },
      squeeze: { edge: 'left', sizePx: 360 },
    });
    expect(
      placeDockedPanel({
        dock: 'right',
        minimized: false,
        region,
        viewport,
        sideWidthPx: 360,
        bottomHeightPx: 240,
      }),
    ).toEqual({
      rect: { left: 740, top: 40, width: 360, height: 700 },
      squeeze: { edge: 'right', sizePx: 360 },
    });
    expect(
      placeDockedPanel({
        dock: 'bottom',
        minimized: false,
        region,
        viewport,
        sideWidthPx: 360,
        bottomHeightPx: 240,
      }),
    ).toEqual({
      rect: { left: 300, top: 500, width: 800, height: 240 },
      squeeze: { edge: 'bottom', sizePx: 240 },
    });
  });

  it('collapses a side dock to a rail and a bottom dock to a strip', () => {
    const left = placeDockedPanel({
      dock: 'left',
      minimized: true,
      region,
      viewport,
      sideWidthPx: 360,
      bottomHeightPx: 240,
    });
    expect(left).toEqual({
      rect: { left: 300, top: 40, width: 32, height: 700 },
      squeeze: { edge: 'left', sizePx: 32 },
    });
    const right = placeDockedPanel({
      dock: 'right',
      minimized: true,
      region,
      viewport,
      sideWidthPx: 360,
      bottomHeightPx: 240,
    });
    expect(right.rect.left).toBe(300 + 800 - 32);
    expect(right.rect.width).toBe(32);
    expect(right.squeeze).toEqual({ edge: 'right', sizePx: 32 });
    const bottom = placeDockedPanel({
      dock: 'bottom',
      minimized: true,
      region,
      viewport,
      sideWidthPx: 360,
      bottomHeightPx: 240,
    });
    expect(bottom.rect).toEqual({
      left: 300,
      top: 40 + 700 - 36,
      width: 800,
      height: 36,
    });
    expect(bottom.squeeze).toEqual({ edge: 'bottom', sizePx: 36 });
  });

  it('narrows an expanded side dock when the region is narrower than 480px', () => {
    const placed = placeDockedPanel({
      dock: 'left',
      minimized: false,
      region: { left: 0, top: 0, width: 400, height: 500 },
      viewport,
      sideWidthPx: 360,
      bottomHeightPx: 240,
    });
    expect(placed).toEqual({
      rect: { left: 0, top: 0, width: 200, height: 500 },
      squeeze: { edge: 'left', sizePx: 200 },
    });
  });

  it('overlays a viewport edge without squeezing when the region is missing', () => {
    const placed = placeDockedPanel({
      dock: 'right',
      minimized: false,
      region: null,
      viewport: { width: 900, height: 600 },
      sideWidthPx: 360,
      bottomHeightPx: 240,
    });
    expect(placed.squeeze).toBeNull();
    expect(placed.rect).toEqual({ left: 540, top: 0, width: 360, height: 600 });
  });

  it('uses a narrower overlay on a narrow viewport', () => {
    const placed = placeDockedPanel({
      dock: 'left',
      minimized: false,
      region: null,
      viewport: { width: 300, height: 200 },
      sideWidthPx: 360,
      bottomHeightPx: 240,
    });
    expect(placed.squeeze).toBeNull();
    expect(placed.rect).toEqual({ left: 0, top: 0, width: 150, height: 200 });
  });
});

describe('dropTarget', () => {
  it('picks the nearest region edge within the drop zone and ignores the top and the outside', () => {
    const bounds = { left: 0, top: 0, width: 400, height: 400 };
    expect(dropTarget({ x: 10, y: 200 }, bounds)?.edge).toBe('left');
    expect(dropTarget({ x: 370, y: 200 }, bounds)?.edge).toBe('right');
    expect(dropTarget({ x: 200, y: 370 }, bounds)?.edge).toBe('bottom');
    expect(dropTarget({ x: 200, y: 20 }, bounds)).toBeNull();
    expect(dropTarget({ x: 200, y: 200 }, bounds)).toBeNull();
    expect(dropTarget({ x: -1, y: 200 }, bounds)).toBeNull();
    expect(dropTarget({ x: 12, y: 360 }, bounds)?.edge).toBe('left');
    expect(dropTarget({ x: 360, y: 388 }, bounds)?.edge).toBe('bottom');
    expect(dropTarget({ x: 20, y: 380 }, bounds)?.edge).toBe('left');
    expect(dropTarget({ x: 48, y: 200 }, bounds)?.edge).toBe('left');
    expect(dropTarget({ x: 49, y: 200 }, bounds)).toBeNull();
    expect(dropTarget({ x: 360, y: 360 }, bounds)?.edge).toBe('right');
  });

  it('returns the docked rect for that edge', () => {
    const bounds = { left: 100, top: 0, width: 500, height: 400 };
    const target = dropTarget({ x: 110, y: 40 }, bounds, {
      sideWidthPx: 360,
      bottomHeightPx: 240,
    });
    expect(target).toEqual({
      edge: 'left',
      rect: { left: 100, top: 0, width: 250, height: 400 },
    });
    expect(
      dropTarget({ x: 110, y: 40 }, bounds, {
        sideWidthPx: 360,
        bottomHeightPx: 240,
        minimized: true,
      })?.rect.width,
    ).toBe(32);
    expect(DOCK_ZONE_PX).toBe(48);
  });

  it('uses the viewport and the stored size when the region is missing', () => {
    expect(
      dropTarget({ x: 10, y: 100 }, null, { viewport: { width: 300, height: 200 } })?.edge,
    ).toBe('left');
    expect(
      dropTarget({ x: 150, y: 190 }, null, { viewport: { width: 300, height: 200 } })?.edge,
    ).toBe('bottom');
    expect(
      dropTarget({ x: 10, y: 100 }, null, {
        viewport: { width: 1200, height: 600 },
        sideWidthPx: 520,
        bottomHeightPx: 180,
      })?.rect.width,
    ).toBe(520);
    expect(dropTarget({ x: 0, y: 0 }, null, { viewport: { width: 0, height: 0 } })).toBeNull();
    expect(dropTarget({ x: 0, y: 0 }, { left: 0, top: 0, width: 0, height: 0 })).toBeNull();
  });
});

describe('undock', () => {
  it('undocks only after the pointer moves more than 24px', () => {
    expect(UNDOCK_DRAG_PX).toBe(24);
    expect(exceedsUndockDistance(0, 24)).toBe(false);
    expect(exceedsUndockDistance(0, 25)).toBe(true);
    expect(exceedsUndockDistance(20, 20)).toBe(true);
    expect(exceedsUndockDistance(0, 0)).toBe(false);
  });

  it('keeps the pointer at the same header fraction and clamps to the viewport', () => {
    expect(
      floatPositionKeepingPointer({
        pointerX: 90,
        pointerY: 100,
        fraction: 0.25,
        offsetY: 8,
        width: 400,
        height: 200,
        viewport: { width: 1200, height: 800 },
      }),
    ).toEqual({ left: 0, top: 92 });
    expect(
      floatPositionKeepingPointer({
        pointerX: 1100,
        pointerY: 780,
        fraction: 0.5,
        offsetY: 10,
        width: 400,
        height: 200,
        viewport: { width: 1200, height: 800 },
      }),
    ).toEqual({ left: 800, top: 600 });
  });
});

describe('placeFloatingPanel', () => {
  it('uses a stored size and clamps a dragged position to the viewport', () => {
    expect(
      placeFloatingPanel({
        viewport,
        composer: { left: 40, top: 500, width: 640 },
        floatWidthPx: 400,
        floatHeightPx: 300,
        dragged: { left: 10, top: 20 },
        contentHeightPx: 180,
      }),
    ).toEqual({ left: 10, top: 20, width: 400, height: 300 });
    expect(
      placeFloatingPanel({
        viewport: { width: 1200, height: 800 },
        composer: null,
        floatWidthPx: 400,
        floatHeightPx: 200,
        dragged: { left: 1100, top: -30 },
        contentHeightPx: 180,
      }),
    ).toEqual({ left: 800, top: 0, width: 400, height: 200 });
  });

  it('follows the composer width and sits above it until the user stores a size', () => {
    expect(
      placeFloatingPanel({
        viewport,
        composer: { left: 40, top: 500, width: 640 },
        floatWidthPx: null,
        floatHeightPx: null,
        dragged: null,
        contentHeightPx: 180,
      }),
    ).toEqual({ left: 40, top: 320, width: 640, height: 180 });
    expect(
      placeFloatingPanel({
        viewport,
        composer: { left: 40, top: 50, width: 640 },
        floatWidthPx: null,
        floatHeightPx: null,
        dragged: null,
        contentHeightPx: 180,
      }).top,
    ).toBe(0);
  });

  it('keeps a minimized pill at the expanded anchor and clamps it by the pill height', () => {
    expect(
      placeFloatingPanel({
        viewport: { width: 1200, height: 800 },
        composer: { left: 40, top: 500, width: 640 },
        floatWidthPx: 400,
        floatHeightPx: 300,
        dragged: null,
        contentHeightPx: 36,
        minimized: true,
      }),
    ).toEqual({ left: 40, top: 200, width: 400, height: 36 });
    expect(
      placeFloatingPanel({
        viewport: { width: 1200, height: 800 },
        composer: { left: 40, top: 500, width: 640 },
        floatWidthPx: 400,
        floatHeightPx: 300,
        dragged: { left: 100, top: 790 },
        contentHeightPx: 36,
        minimized: true,
      }),
    ).toEqual({ left: 100, top: 764, width: 400, height: 36 });
  });

  it('shrinks a stored floating panel to a narrow viewport', () => {
    expect(
      placeFloatingPanel({
        viewport: { width: 200, height: 100 },
        composer: null,
        floatWidthPx: 400,
        floatHeightPx: 300,
        dragged: { left: 0, top: 0 },
        contentHeightPx: 180,
      }),
    ).toEqual({ left: 0, top: 0, width: 200, height: 100 });
  });
});

describe('resizeFloatingPanel', () => {
  const start = { left: 100, top: 100, width: 300, height: 200 };

  it('grows from the right and moves when the left or top edge is dragged', () => {
    expect(resizeFloatingPanel(start, 'e', 50, 0, viewport)).toEqual({
      left: 100,
      top: 100,
      width: 350,
      height: 200,
    });
    expect(resizeFloatingPanel(start, 'w', -80, 0, viewport)).toEqual({
      left: 20,
      top: 100,
      width: 380,
      height: 200,
    });
    expect(resizeFloatingPanel(start, 'n', 0, -30, viewport)).toEqual({
      left: 100,
      top: 70,
      width: 300,
      height: 230,
    });
  });

  it('stops at the minimum size, the stored maximum, and the viewport', () => {
    expect(resizeFloatingPanel(start, 'w', 100, 0, viewport)).toEqual({
      left: 160,
      top: 100,
      width: 240,
      height: 200,
    });
    expect(resizeFloatingPanel(start, 'w', -200, 0, viewport)).toEqual({
      left: 0,
      top: 100,
      width: 400,
      height: 200,
    });
    expect(resizeFloatingPanel(start, 's', 0, 800, viewport)).toEqual({
      left: 100,
      top: 100,
      width: 300,
      height: 700,
    });
    expect(resizeFloatingPanel(start, 'e', 50, 0, { width: 200, height: 100 })).toEqual({
      left: 0,
      top: 0,
      width: 200,
      height: 100,
    });
    expect(resizeFloatingPanel(start, 'n', 0, 150, viewport)).toEqual({
      left: 100,
      top: 180,
      width: 300,
      height: 120,
    });
    expect(resizeFloatingPanel(start, 'se', 40, 30, viewport)).toEqual({
      left: 100,
      top: 100,
      width: 340,
      height: 230,
    });
    expect(
      resizeFloatingPanel({ left: 200, top: 100, width: 1500, height: 200 }, 'w', -200, 0, {
        width: 2000,
        height: 1400,
      }),
    ).toEqual({ left: 100, top: 100, width: 1600, height: 200 });
    expect(
      resizeFloatingPanel({ left: 100, top: 200, width: 300, height: 1100 }, 'n', 0, -200, {
        width: 2000,
        height: 2000,
      }),
    ).toEqual({ left: 100, top: 100, width: 300, height: 1200 });
  });
});

describe('storedSizeAfterSplitter', () => {
  it('grows a left dock to the right and shrinks a right or bottom dock when the pointer moves down or right', () => {
    expect(storedSizeAfterSplitter('left', 360, 50)).toBe(410);
    expect(storedSizeAfterSplitter('left', 360, 500)).toBe(720);
    expect(storedSizeAfterSplitter('left', 360, -200)).toBe(240);
    expect(storedSizeAfterSplitter('right', 360, 40)).toBe(320);
    expect(storedSizeAfterSplitter('bottom', 240, 30)).toBe(210);
    expect(storedSizeAfterSplitter('bottom', 240, -100)).toBe(340);
    expect(storedSizeAfterSplitter('bottom', 240, -800)).toBe(720);
  });
});
