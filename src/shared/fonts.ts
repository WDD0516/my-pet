/**
 * 气泡与面板字体预设。
 * @module my-pet/shared/fonts
 */
export interface FontPreset {
  readonly id: string;
  readonly label: string;
  readonly stack: string;
}

export const FONT_PRESETS: readonly FontPreset[] = [
  {
    id: 'candy',
    label: '站酷快乐体（可爱）',
    stack: '"ZCOOL KuaiLe", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  },
  {
    id: 'system',
    label: '系统默认',
    stack: '"Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif',
  },
  {
    id: 'serif',
    label: '宋体 / 衬线',
    stack: '"Songti SC", "SimSun", Georgia, serif',
  },
  {
    id: 'mono',
    label: '等宽字体',
    stack: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
  },
];

export const DEFAULT_FONT = { family: 'candy', size: 14 };

/** 气泡与宠物头顶的重叠比例（供气泡定位与待办/笔记面板计算上边距）。 */
export const BUBBLE_OVERLAP_RATIO = 0.108;

/** 按宠物宽度折算当前气泡根字号（px）。 */
export function resolveFontPx(font: { size?: number } | undefined, petSize: number): { bubble: number } {
  const base = typeof font?.size === 'number' && Number.isFinite(font.size) ? font.size : DEFAULT_FONT.size;
  const scale = petSize > 0 ? Math.max(0.75, Math.min(1.4, petSize / 320)) : 1;
  return { bubble: Math.max(10, Math.round(base * scale * 10) / 10) };
}

/** 常规气泡所需的顶部余量（px）。 */
export function bubbleTopMarginPx(petSize: number): number {
  return Math.max(120, Math.round(petSize * 0.5));
}

export function fontStackOf(familyId: string): string {
  return FONT_PRESETS.find((p) => p.id === familyId)?.stack ?? FONT_PRESETS[0].stack;
}
