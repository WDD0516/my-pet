/**
 * 全应用共享的基础常量。
 * @module my-pet/shared/constants
 */

/** 应用标识与协议名。 */
export const APP_NAME = 'my-pet';
export const ASSET_SCHEME = 'pet-asset';

/** 宠物身体命中区与画布基准尺寸（与主进程 geometry.ts 同源）。 */
export const HIT_BOX = { x0: 200, y0: 50, x1: 440, y1: 335 } as const;
export const CANVAS_H = 360;
export const STAGE_W = 640;
export const FEET_Y = 330;
export const PET_REF_WIDTH = 462;

/** 1/255 alpha 修正滤镜总开关：抵消 VP9-alpha 边缘极低透明度的黑框残影。 */
export const PET_ALPHA_FIX_ENABLED = true;

/** 默认宠物尺寸（像素宽）。 */
export const DEFAULT_PET_SIZE = 320;
export const MIN_PET_SIZE = 120;
export const MAX_PET_SIZE = 800;

/** 宠物初始停靠角落枚举。 */
export const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type Corner = (typeof CORNERS)[number];

/** 笔记面板尺寸档位。 */
export const NOTE_PANEL_SCALES = ['compact', 'standard', 'spacious'] as const;
export type NotePanelScale = (typeof NOTE_PANEL_SCALES)[number];

/** 气泡与弹窗使用的 CSS 字体变量名。 */
export const FONT_FAMILY_CSS_VAR = '--my-pet-font-family';

/** 内置资源基础 URL。 */
export const BUILTIN_ASSET_BASE = `${ASSET_SCHEME}://builtin`;
export const USER_ASSET_BASE = `${ASSET_SCHEME}://user`;
export const TTS_ASSET_BASE = `${ASSET_SCHEME}://tts`;

/** 构造宠物包内资源的自定义协议 URL。 */
export function packAssetUrl(packId: string, relPath: string): string {
  const encodedPath = relPath
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${ASSET_SCHEME}://pack/${encodeURIComponent(packId)}/${encodedPath}`;
}

/** 构造内置资源的自定义协议 URL。 */
export function builtinAssetUrl(relPath: string): string {
  const encodedPath = relPath
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${BUILTIN_ASSET_BASE}/${encodedPath}`;
}

/** 构造用户数据目录下资源的自定义协议 URL。 */
export function userAssetUrl(relPath: string): string {
  const encodedPath = relPath
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${USER_ASSET_BASE}/${encodedPath}`;
}

/** 构造 TTS 缓存音频 URL。 */
export function ttsAssetUrl(fileName: string): string {
  return `${TTS_ASSET_BASE}/${encodeURIComponent(fileName)}`;
}
