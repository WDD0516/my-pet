/**
 * 笔记接口的渲染端 IPC 封装（通过 window.petBridge.note 调用主进程）。
 * @module my-pet/shared/note/api
 */
import { parseNoteItem, parseNoteList, type NoteItem } from './types.ts';

export const NOTES_PATH = 'ipc://notes';

export type NoteResult<T> = { ok: true; value: T } | { ok: false; message: string };

export interface NoteDraft {
  title?: string;
  body?: string;
  category?: string | null;
  todoId?: string | null;
  isPinned?: boolean;
}

export interface NotePatchInput {
  title?: string;
  body?: string;
  category?: string | null;
  isPinned?: boolean;
  isArchived?: boolean;
  todoId?: string | null;
}

interface PetNoteBridge {
  list(): Promise<Record<string, unknown>>;
  add(draft?: NoteDraft): Promise<Record<string, unknown>>;
  patch(id: string, patch: NotePatchInput): Promise<Record<string, unknown>>;
  remove(id: string): Promise<Record<string, unknown>>;
}

function getBridge(): PetNoteBridge | null {
  const b = (globalThis as Record<string, unknown>).petBridge as { note?: PetNoteBridge } | undefined;
  return b?.note ?? null;
}

function readNote(body: Record<string, unknown>): NoteResult<NoteItem> {
  const note = parseNoteItem(body.note);
  return note === null ? { ok: false, message: '响应里没有有效的笔记' } : { ok: true, value: note };
}

export async function loadNotes(_baseUrl?: string): Promise<NoteResult<NoteItem[]>> {
  const bridge = getBridge();
  if (!bridge) return { ok: false, message: '未连接到主进程笔记服务' };
  try {
    const res = await bridge.list();
    if (res?.ok !== true) return { ok: false, message: String(res?.message || '读取笔记失败') };
    return { ok: true, value: parseNoteList(res.notes) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export async function addNote(draft: NoteDraft = {}, _baseUrl?: string): Promise<NoteResult<NoteItem>> {
  const bridge = getBridge();
  if (!bridge) return { ok: false, message: '未连接到主进程笔记服务' };
  try {
    const res = await bridge.add(draft);
    if (res?.ok !== true) return { ok: false, message: String(res?.message || '新建笔记失败') };
    return readNote(res);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export async function patchNote(
  id: string,
  patch: NotePatchInput,
  _baseUrl?: string,
): Promise<NoteResult<NoteItem>> {
  const bridge = getBridge();
  if (!bridge) return { ok: false, message: '未连接到主进程笔记服务' };
  try {
    const res = await bridge.patch(id, patch);
    if (res?.ok !== true) return { ok: false, message: String(res?.message || '保存笔记失败') };
    return readNote(res);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export async function removeNote(id: string, _baseUrl?: string): Promise<NoteResult<number>> {
  const bridge = getBridge();
  if (!bridge) return { ok: false, message: '未连接到主进程笔记服务' };
  try {
    const res = await bridge.remove(id);
    if (res?.ok !== true) return { ok: false, message: String(res?.message || '删除笔记失败') };
    return { ok: true, value: typeof res.removed === 'number' ? res.removed : 0 };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
