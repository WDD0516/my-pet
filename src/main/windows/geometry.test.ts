import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDeskGeometry,
  decideWindowIgnore,
  pointerZone,
  scaleSeamsOf,
  shouldLinearize,
  topmostLevel,
} from './geometry.ts';

describe('windows/geometry: Windows & macOS geometry and hit-test rules', () => {
  it('computes heterogeneous scale seams on Windows and skips them on macOS', () => {
    const displays = [
      { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1.5 },
      { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 },
    ];
    assert.deepEqual(scaleSeamsOf(displays), [1920]);
    const winGeo = buildDeskGeometry(displays, 1, 'win32');
    assert.deepEqual(winGeo.scaleSeams, [1920]);
    assert.equal(winGeo.areas[0]?.height, 1080);
    assert.equal(winGeo.workAreas[0]?.height, 1040);
    assert.deepEqual(buildDeskGeometry(displays, 1, 'darwin').scaleSeams, []);
  });

  it('evaluates pointer zones and click-through decisions accurately', () => {
    const bounds = { x: 100, y: 100, width: 640, height: 480 };
    const margins = { l: 160, t: 160, r: 160 };
    assert.equal(pointerZone(bounds, { x: 10, y: 10 }, margins), 'outside');
    assert.equal(pointerZone(bounds, { x: 100 + 320, y: 100 + 260 }, margins), 'body');
    assert.equal(decideWindowIgnore(bounds, { x: 100 + 320, y: 100 + 260 }, true, false, 0, undefined, margins), false);
    assert.equal(decideWindowIgnore(bounds, { x: 10, y: 10 }, false, false, 0, undefined, margins), true);
  });

  it('keeps native DPI by default and allows opt-in forceDsf on Windows', () => {
    assert.equal(shouldLinearize({ platform: 'win32' }), false);
    assert.equal(shouldLinearize({ platform: 'win32', forceDsf: '1' }), true);
    assert.equal(shouldLinearize({ platform: 'darwin', forceDsf: '1' }), false);
    assert.equal(shouldLinearize({ platform: 'win32', forceDsf: '0' }), false);
    assert.equal(topmostLevel('darwin'), 'floating');
    assert.equal(topmostLevel('win32'), 'screen-saver');
  });
});
