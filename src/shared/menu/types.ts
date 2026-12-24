/**
 * 右键菜单节点类型。
 * @module my-pet/shared/menu/types
 */

export interface MenuLeaf {
  label: string;
  anim?: string;
  action?:
    | 'open-chat'
    | 'open-settings'
    | 'show-environment'
    | 'whisper'
    | 'chat'
    | 'todo'
    | 'note'
    | 'sleep'
    | 'wake'
    | 'hide'
    | 'home';
  hint?: string;
  image?: string;
  thumb?: string;
}

export type MenuBranchId = 'anim' | 'meme';

export interface MenuBranch {
  label: string;
  id?: MenuBranchId;
  children: MenuNode[];
}

export type MenuNode = MenuLeaf | MenuBranch;

export interface ContextMenuMount {
  el: HTMLElement;
  close: () => void;
}
