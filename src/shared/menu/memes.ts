/**
 * 右键菜单「配图」分支：把宠物包表情包按对话上限分为「纳入对话的配图」与「其他」。
 * @module my-pet/shared/menu/memes
 */
import { packAssetUrl } from '../constants.ts';
import { MENU_LABELS } from './catalog.ts';
import type { MenuBranch, MenuLeaf, MenuNode } from './types.ts';

export interface MemeGroupSource {
  readonly packId?: string;
  readonly memes?: Record<string, string>;
  readonly memeFiles?: Record<string, string>;
  readonly chatImageEnabled?: boolean;
  readonly chatImageLimit?: number;
}

export interface MemeGroups {
  readonly chat: readonly string[];
  readonly other: readonly string[];
}

function usableNames(memes: MemeGroupSource['memes']): string[] {
  if (!memes || typeof memes !== 'object' || Array.isArray(memes)) return [];
  const out: string[] = [];
  for (const [name, desc] of Object.entries(memes)) {
    if (!name.trim()) continue;
    if (typeof desc !== 'string' || desc.trim() === '') continue;
    out.push(name);
  }
  return out;
}

export function groupMemes(source: MemeGroupSource): MemeGroups {
  const names = usableNames(source.memes);
  const limit = Math.floor(Number(source.chatImageLimit));
  const unlimited = !Number.isFinite(limit) || limit <= 0;
  const take = source.chatImageEnabled !== true ? 0 : unlimited ? names.length : Math.min(limit, names.length);
  return { chat: names.slice(0, take), other: names.slice(take) };
}

export function memeThumbUrl(packId: string, fileName: string): string {
  return packAssetUrl(packId, `memes/${fileName}`);
}

export function buildMemeBranch(source: MemeGroupSource): MenuBranch | null {
  const { chat, other } = groupMemes(source);
  const toLeaf = (name: string): MenuLeaf => {
    const fileName = source.memeFiles?.[name];
    const thumb = source.packId && fileName ? memeThumbUrl(source.packId, fileName) : undefined;
    return { label: name, action: 'whisper', image: name, ...(thumb ? { thumb } : {}) };
  };
  const groups: MenuNode[] = [];
  if (chat.length > 0) groups.push({ label: '纳入对话的配图', children: chat.map(toLeaf) });
  if (other.length > 0) groups.push({ label: '其他', children: other.map(toLeaf) });
  if (groups.length === 0) return null;
  return { id: 'meme', label: MENU_LABELS.meme, children: groups };
}
