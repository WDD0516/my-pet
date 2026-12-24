/**
 * 菜单树构建：从宠物包 AnimationsConfig 拼出右键「动作」子菜单与睡觉放行判定。
 * @module my-pet/shared/menu/tree
 */
import type { AnimationsConfig } from '../types.ts';
import { MENU_LABELS } from './catalog.ts';
import type { MenuLeaf, MenuNode } from './types.ts';

const SLEEP_ALLOWED_ACTIONS: readonly string[] = ['open-chat', 'open-settings', 'sleep', 'wake', 'hide', 'home'];

export const isSleepAllowedAction = (action: string | undefined): boolean =>
  action !== undefined && SLEEP_ALLOWED_ACTIONS.includes(action);

export const leaf = (anim: string): MenuLeaf => ({ label: anim, anim });

export function buildMenuTree(animations: AnimationsConfig): MenuNode[] {
  const groups: MenuNode[] = [];
  const pools: Array<[string, string[]]> = [
    ['待机', animations.idle],
    ['拖拽', animations.drag],
    ['点击回应', animations.click],
    ['移动', animations.moves.actions.map((m) => m.name)],
    ['说话', animations.say],
  ];
  for (const [label, pool] of pools) {
    if (pool.length > 0) groups.push({ label, children: pool.map(leaf) });
  }
  for (const cat of animations.categories) {
    const names = cat.actions.map((a) => a.name).filter(Boolean);
    if (names.length > 0) groups.push({ label: cat.name, children: names.map(leaf) });
  }
  if (groups.length === 0) return [];
  return [{ id: 'anim', label: MENU_LABELS.anim, children: groups }];
}

export function isNoMirrorAnimation(categories: AnimationsConfig['categories'], anim: string): boolean {
  for (const cat of categories) {
    if (cat.actions.some((item) => item.name === anim && item.noMirror === true)) return true;
  }
  return false;
}
