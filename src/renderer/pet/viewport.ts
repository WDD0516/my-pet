/**
 * 桌宠窗口多显示器几何与视口坐标解析。
 * @module my-pet/renderer/pet/viewport
 */
import type { Corner } from '../../shared/constants.ts';
import type { DeskGeometry, Rect } from '../../main/windows/geometry.ts';

export interface ViewportState {
  scale: number;
  geo: DeskGeometry;
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function parseInitialViewport(): { petId: string; viewport: ViewportState } {
  const qs = new URLSearchParams(window.location.search);
  const petId = qs.get('petId') || '';
  const scale = Number(qs.get('scale')) || 1;
  const hull: Rect = {
    x: Number(qs.get('workAreaX')) || 0,
    y: Number(qs.get('workAreaY')) || 0,
    width: Number(qs.get('workAreaW')) || 1920,
    height: Number(qs.get('workAreaH')) || 1080,
  };
  const areas = parseJson<Rect[]>(qs.get('areas'), [hull]);
  const workAreas = parseJson<Rect[]>(qs.get('workAreas'), areas);
  const panels = parseJson<Rect[]>(qs.get('panels'), areas);
  const primaryIndex = Math.max(0, Math.min(areas.length - 1, Number(qs.get('primaryIndex')) || 0));
  const topInsetRatio = Number(qs.get('topInsetRatio')) || 0;
  const scaleSeams = parseJson<number[]>(qs.get('scaleSeams'), []);
  return {
    petId,
    viewport: {
      scale,
      geo: { hull, areas, workAreas, panels, primaryIndex, topInsetRatio, scaleSeams },
    },
  };
}

/** 找到包含点 `(cx, cy)` 或距离最近的工作区矩形。 */
export function pickAreaForPoint(areas: Rect[], cx: number, cy: number): Rect {
  for (const a of areas) {
    if (cx >= a.x && cx <= a.x + a.width && cy >= a.y && cy <= a.y + a.height) return a;
  }
  let best = areas[0] ?? { x: 0, y: 0, width: 1920, height: 1080 };
  let bestDist = Infinity;
  for (const a of areas) {
    const dx = Math.max(a.x - cx, 0, cx - (a.x + a.width));
    const dy = Math.max(a.y - cy, 0, cy - (a.y + a.height));
    const d = dx * dx + dy * dy;
    if (d < bestDist) {
      bestDist = d;
      best = a;
    }
  }
  return best;
}

/** 视频画布四边透明留白内缩（px），用于让宠物本体而非透明边贴齐屏幕边缘。 */
export interface BoxInsets {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

/** 计算宠物默认停靠角落的屏幕坐标（画布左上角）。 */
export function cornerPosition(
  geo: DeskGeometry,
  corner: Corner,
  boxW: number,
  boxH: number,
  insets?: BoxInsets,
): { x: number; y: number } {
  const area = geo.areas[geo.primaryIndex] ?? geo.hull;
  const padX = 24;
  const padY = 16;
  const inL = insets?.left ?? 0;
  const inR = insets?.right ?? 0;
  const inT = insets?.top ?? 0;
  const inB = insets?.bottom ?? 0;
  const x = corner.endsWith('left') ? area.x + padX - inL : area.x + area.width - boxW + inR - padX;
  const y = corner.startsWith('top') ? area.y + padY - inT : area.y + area.height - boxH + inB - padY;
  return { x: Math.round(x), y: Math.round(y) };
}

export interface MotionBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  area: Rect;
  span: Rect;
}

/**
 * 计算宠物在当前位置允许移动/碰撞的连续边界：
 * - 指定 confineArea 时严格锁在单块屏幕内；
 * - 否则沿横纵方向向接壤屏幕扩展连通跨度，仅在无相邻屏幕的真实外边缘阻挡；
 * - 指定 insets 时扣除视频画布四周透明留白，按宠物本体贴齐边缘。
 */
export function resolveMotionBounds(
  areas: Rect[],
  x: number,
  y: number,
  boxW: number,
  boxH: number,
  confineArea?: Rect,
  insets?: BoxInsets,
): MotionBounds {
  const inL = insets?.left ?? 0;
  const inR = insets?.right ?? 0;
  const inT = insets?.top ?? 0;
  const inB = insets?.bottom ?? 0;

  if (confineArea) {
    const minX = confineArea.x - inL;
    const minY = confineArea.y - inT;
    return {
      minX,
      maxX: Math.max(minX, confineArea.x + confineArea.width - boxW + inR),
      minY,
      maxY: Math.max(minY, confineArea.y + confineArea.height - boxH + inB),
      area: confineArea,
      span: { ...confineArea },
    };
  }

  const bodyCx = x + inL + (boxW - inL - inR) / 2;
  const bodyCy = y + inT + (boxH - inT - inB) / 2;
  const area = pickAreaForPoint(areas, bodyCx, bodyCy);
  const probeX = Math.max(area.x, Math.min(area.x + area.width, bodyCx));
  const probeY = Math.max(area.y, Math.min(area.y + area.height, bodyCy));

  let spanMinX = area.x;
  let spanMaxX = area.x + area.width;
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const b of areas) {
      if (probeY < b.y || probeY > b.y + b.height) continue;
      if (b.x < spanMinX && b.x + b.width >= spanMinX - 2) {
        spanMinX = b.x;
        expanded = true;
      }
      if (b.x + b.width > spanMaxX && b.x <= spanMaxX + 2) {
        spanMaxX = b.x + b.width;
        expanded = true;
      }
    }
  }

  let spanMinY = area.y;
  let spanMaxY = area.y + area.height;
  expanded = true;
  while (expanded) {
    expanded = false;
    for (const b of areas) {
      if (probeX < b.x || probeX > b.x + b.width) continue;
      if (b.y < spanMinY && b.y + b.height >= spanMinY - 2) {
        spanMinY = b.y;
        expanded = true;
      }
      if (b.y + b.height > spanMaxY && b.y <= spanMaxY + 2) {
        spanMaxY = b.y + b.height;
        expanded = true;
      }
    }
  }

  const minX = spanMinX - inL;
  const minY = spanMinY - inT;
  return {
    minX,
    maxX: Math.max(minX, spanMaxX - boxW + inR),
    minY,
    maxY: Math.max(minY, spanMaxY - boxH + inB),
    area,
    span: {
      x: spanMinX,
      y: spanMinY,
      width: Math.max(0, spanMaxX - spanMinX),
      height: Math.max(0, spanMaxY - spanMinY),
    },
  };
}

/**
 * 计算「桌宠窗口 ∩ 屏幕可视区」的窗口局部坐标矩形，供右键菜单和快捷弹窗避开屏幕边缘裁切。
 */
export function visibleWindowClamp(
  areas: Rect[],
  winRect: Rect,
  petX: number,
  petY: number,
  boxW: number,
  boxH: number,
  confineArea?: Rect,
  insets?: BoxInsets,
): { x: number; y: number; w: number; h: number } {
  const { span } = resolveMotionBounds(areas, petX, petY, boxW, boxH, confineArea, insets);
  const visLeft = Math.max(winRect.x, span.x);
  const visRight = Math.min(winRect.x + winRect.width, span.x + span.width);
  const visTop = Math.max(winRect.y, span.y);
  const visBottom = Math.min(winRect.y + winRect.height, span.y + span.height);
  const pad = 4;
  return {
    x: Math.max(0, Math.round(visLeft - winRect.x) + pad),
    y: Math.max(0, Math.round(visTop - winRect.y) + pad),
    w: Math.max(120, Math.round(visRight - visLeft) - pad * 2),
    h: Math.max(120, Math.round(visBottom - visTop) - pad * 2),
  };
}

/** 将宠物包围盒坐标限制在允许的工作区范围内。 */
export function clampBoxToAreas(
  geo: DeskGeometry,
  x: number,
  y: number,
  boxW: number,
  boxH: number,
  confineArea?: Rect,
  insets?: BoxInsets,
): { x: number; y: number; area: Rect } {
  const b = resolveMotionBounds(geo.areas, x, y, boxW, boxH, confineArea, insets);
  return {
    x: Math.max(b.minX, Math.min(b.maxX, x)),
    y: Math.max(b.minY, Math.min(b.maxY, y)),
    area: b.area,
  };
}
