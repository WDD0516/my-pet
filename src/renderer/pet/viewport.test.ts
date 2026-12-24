import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { resolveMotionBounds, visibleWindowClamp } from './viewport.ts';

describe('renderer/pet/viewport: multi-screen motion bounds', () => {
  it('expands horizontal bounds across abutting side-by-side monitors when unconfined', () => {
    const areas = [
      { x: 0, y: 0, width: 1920, height: 1080 },
      { x: 1920, y: 0, width: 1920, height: 1080 },
    ];
    const bounds = resolveMotionBounds(areas, 1800, 800, 300, 150);
    assert.equal(bounds.minX, 0);
    assert.equal(bounds.maxX, 3840 - 300);
    assert.equal(bounds.minY, 0);
    assert.equal(bounds.maxY, 1080 - 150);
  });

  it('blocks dead-space edges on staggered monitors of different heights', () => {
    const areas = [
      { x: 0, y: 0, width: 1920, height: 1080 },
      { x: 1920, y: 0, width: 2560, height: 1440 },
    ];
    // 在重叠高度段内可自由跨越两屏
    const shared = resolveMotionBounds(areas, 1800, 500, 300, 150);
    assert.equal(shared.minX, 0);
    assert.equal(shared.maxX, 4480 - 300);

    // 在右屏底部（超出左屏 1080 高度）往左飞应在 x = 1920 外墙反弹
    const lowerRight = resolveMotionBounds(areas, 2000, 1200, 300, 150);
    assert.equal(lowerRight.minX, 1920);
    assert.equal(lowerRight.maxX, 4480 - 300);
  });

  it('expands vertical bounds across stacked monitors when unconfined', () => {
    const areas = [
      { x: 0, y: -1080, width: 1920, height: 1080 },
      { x: 0, y: 0, width: 1920, height: 1080 },
    ];
    const bounds = resolveMotionBounds(areas, 500, 100, 300, 150);
    assert.equal(bounds.minY, -1080);
    assert.equal(bounds.maxY, 1080 - 150);
  });

  it('strictly confines to the single screen when confineArea is set', () => {
    const areas = [
      { x: 0, y: 0, width: 1920, height: 1080 },
      { x: 1920, y: 0, width: 1920, height: 1080 },
    ];
    const bounds = resolveMotionBounds(areas, 1800, 800, 300, 150, areas[0]);
    assert.equal(bounds.minX, 0);
    assert.equal(bounds.maxX, 1920 - 300);
    assert.equal(bounds.minY, 0);
    assert.equal(bounds.maxY, 1080 - 150);
  });

  it('intersects pet window with visible screen edges for edge context menu clamping', () => {
    const areas = [{ x: 0, y: 0, width: 1920, height: 1080 }];
    // 右下角贴边：窗口右侧和底部伸出屏幕外
    const br = visibleWindowClamp(areas, { x: 1440, y: 525, width: 660, height: 674 }, 1620, 925, 300, 155);
    assert.equal(br.x, 4);
    assert.equal(br.y, 4);
    assert.equal(br.w, 1920 - 1440 - 8);
    assert.equal(br.h, 1080 - 525 - 8);

    // 左上角贴边：窗口左侧和顶部伸出屏幕外
    const tl = visibleWindowClamp(areas, { x: -180, y: -400, width: 660, height: 749 }, 0, 0, 300, 155);
    assert.equal(tl.x, 184);
    assert.equal(tl.y, 404);
    assert.equal(tl.w, 480 - 8);
    assert.equal(tl.h, 349 - 8);
  });

  it('applies transparent canvas insets so pet body reaches left, right, top, and bottom edges', () => {
    const areas = [{ x: 0, y: 0, width: 1920, height: 1080 }];
    const insets = { left: 94, right: 94, top: 23, bottom: 14 };
    const bounds = resolveMotionBounds(areas, 500, 500, 300, 169, undefined, insets);
    // 左极限时本体左缘 = minX + 94 = 0；右极限时本体右缘 = maxX + 300 - 94 = 1920
    assert.equal(bounds.minX, -94);
    assert.equal(bounds.maxX, 1920 - 300 + 94);
    assert.equal(bounds.minY, -23);
    assert.equal(bounds.maxY, 1080 - 169 + 14);
  });
});
