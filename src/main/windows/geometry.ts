/**
 * Windows + macOS 桌面几何、DPI 线性化与点击穿透纯判定。
 * @module my-pet/main/windows/geometry
 */

export const HIT_BOX = { x0: 200, y0: 50, x1: 440, y1: 335 } as const;
export const CANVAS_H = 360;
export const STAGE_W = 640;
export const FEET_Y = 330;
export const POINTER_POLL_MS = 60;
export const OFF_BODY_RELEASE_MS = 400;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface DisplayLike {
  id: number;
  bounds: Rect;
  workArea: Rect;
  scaleFactor?: number;
}

export interface DeskGeometry {
  hull: Rect;
  areas: Rect[];
  workAreas: Rect[];
  panels: Rect[];
  primaryIndex: number;
  topInsetRatio: number;
  scaleSeams: number[];
}

export interface WindowMargins {
  l: number;
  t: number;
  r: number;
}

export interface InputRegions {
  dragging: boolean;
  rects: Rect[];
}

export type PointerZone = 'outside' | 'body' | 'margin';

export function scaleSeamsOf(displays: DisplayLike[]): number[] {
  const seams = new Set<number>();
  for (let i = 0; i < displays.length; i++) {
    for (let j = 0; j < displays.length; j++) {
      if (i === j) continue;
      const a = displays[i];
      const b = displays[j];
      if (!a?.bounds || !b?.bounds) continue;
      const sa = Number(a.scaleFactor) || 1;
      const sb = Number(b.scaleFactor) || 1;
      if (sa === sb) continue;
      const abuts = Math.abs(a.bounds.x + a.bounds.width - b.bounds.x) <= 1;
      const vOverlap = a.bounds.y < b.bounds.y + b.bounds.height && b.bounds.y < a.bounds.y + a.bounds.height;
      if (abuts && vOverlap) seams.add(b.bounds.x);
    }
  }
  return [...seams].sort((p, q) => p - q);
}

export function buildDeskGeometry(
  displays: DisplayLike[],
  primaryId: number,
  platform: NodeJS.Platform,
): DeskGeometry {
  const workAreas = displays.map((d) => ({ ...d.workArea }));
  const panels = displays.map((d) => ({ ...d.bounds }));
  const areas = panels.map((p) => ({ ...p }));
  const x = Math.min(...areas.map((a) => a.x));
  const y = Math.min(...areas.map((a) => a.y));
  return {
    hull: {
      x,
      y,
      width: Math.max(...areas.map((a) => a.x + a.width)) - x,
      height: Math.max(...areas.map((a) => a.y + a.height)) - y,
    },
    areas,
    workAreas,
    panels,
    primaryIndex: Math.max(
      0,
      displays.findIndex((d) => d.id === primaryId),
    ),
    topInsetRatio: platform === 'darwin' ? (HIT_BOX.y0 + CANVAS_H - FEET_Y) / STAGE_W : 0,
    scaleSeams: platform === 'darwin' ? [] : scaleSeamsOf(displays),
  };
}

export function spriteHitRect(bounds: Rect, margins?: WindowMargins) {
  const legacy = Math.round(bounds.width / 4);
  const ml = margins && Number.isFinite(margins.l) ? margins.l : legacy;
  const mt = margins && Number.isFinite(margins.t) ? margins.t : legacy;
  const mr = margins && Number.isFinite(margins.r) ? margins.r : ml;
  const stageW = Math.max(0, bounds.width - ml - mr);
  const stageH = (stageW * CANVAS_H) / STAGE_W;
  const bottomPad = (stageH * (CANVAS_H - FEET_Y)) / CANVAS_H;
  return {
    left: bounds.x + ml + (HIT_BOX.x0 / STAGE_W) * stageW,
    top: bounds.y + mt + bottomPad + (HIT_BOX.y0 / CANVAS_H) * stageH,
    right: bounds.x + ml + (HIT_BOX.x1 / STAGE_W) * stageW,
    bottom: bounds.y + mt + bottomPad + (HIT_BOX.y1 / CANVAS_H) * stageH,
  };
}

export function pointerZone(bounds: Rect, point: Point, margins?: WindowMargins): PointerZone {
  const inWindow =
    point.x >= bounds.x &&
    point.x < bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y < bounds.y + bounds.height;
  if (!inWindow) return 'outside';
  const r = spriteHitRect(bounds, margins);
  const inSprite = point.x >= r.left && point.x <= r.right && point.y >= r.top && point.y <= r.bottom;
  return inSprite ? 'body' : 'margin';
}

export function decideWindowIgnore(
  bounds: Rect,
  point: Point,
  ignoring: boolean,
  busy: boolean,
  offBodyMs = 0,
  input?: InputRegions,
  margins?: WindowMargins,
): boolean {
  if (busy) {
    if (!input || input.dragging) return false;
    const inControl = input.rects.some(
      (r) =>
        point.x >= bounds.x + r.x &&
        point.x < bounds.x + r.x + r.width &&
        point.y >= bounds.y + r.y &&
        point.y < bounds.y + r.y + r.height,
    );
    return !inControl && pointerZone(bounds, point, margins) !== 'body';
  }
  const zone = pointerZone(bounds, point, margins);
  if (zone === 'outside') return true;
  if (zone === 'body') return false;
  if (offBodyMs >= OFF_BODY_RELEASE_MS) return true;
  return ignoring;
}

export function leavesBody(prevZone: PointerZone | undefined, zone: PointerZone): boolean {
  return prevZone === 'body' && zone !== 'body';
}

export function shouldLinearize(opts: { platform: NodeJS.Platform; dpiProbe?: boolean; forceDsf?: string }): boolean {
  if (opts.dpiProbe) return false;
  if (opts.platform === 'darwin') return false;
  const override = Number(opts.forceDsf);
  return Number.isFinite(override) && override > 0;
}

export function resolveForcedScale(opts: { forceDsf?: string; primaryScale: number }): number {
  const override = Number(opts.forceDsf);
  if (Number.isFinite(override) && override > 0) return override;
  return opts.primaryScale > 0 ? 1 : 0;
}

export function resolvePetScale(opts: { baseScale?: number; forcedScale: number; primaryScale: number }): number {
  const base = opts.baseScale && Number.isFinite(opts.baseScale) ? opts.baseScale : 1;
  return opts.forcedScale > 0 && opts.primaryScale > 0 ? base * (opts.primaryScale / opts.forcedScale) : base;
}

export function topmostLevel(platform: NodeJS.Platform): 'floating' | 'screen-saver' {
  return platform === 'darwin' ? 'floating' : 'screen-saver';
}
