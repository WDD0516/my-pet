/**
 * 桌宠右键菜单项目录与文案。
 * @module my-pet/shared/menu/catalog
 */

export const MENU_ORDER = [
  'open-chat',
  'open-settings',
  'show-environment',
  'todo',
  'note',
  'whisper',
  'chat',
  'meme',
  'sleep',
  'anim',
  'hide',
  'home',
] as const;

export type MenuItemId = (typeof MENU_ORDER)[number];

export const MENU_LABELS: Readonly<Record<MenuItemId, string>> = {
  'open-chat': '打开聊天',
  'open-settings': '打开设置',
  'show-environment': '查询天气',
  todo: '待办事项',
  note: '笔记',
  whisper: '碎碎念',
  chat: '快捷对话',
  meme: '配图',
  sleep: '睡觉 / 起来',
  anim: '动作',
  hide: '隐藏宠物',
  home: '回到初始位置',
};
