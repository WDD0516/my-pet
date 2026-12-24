/**
 * 待办接口的渲染端 IPC 封装（通过 window.petBridge.todo 调用主进程）。
 * @module my-pet/shared/todo/api
 */
import { parseTodoItem, parseTodoList, type TodoItem } from './types.ts';

export const TODOS_PATH = 'ipc://todos';

export type TodoResult<T> = { ok: true; value: T } | { ok: false; message: string };

interface PetTodoBridge {
  list(): Promise<Record<string, unknown>>;
  add(text: string, dueAt: number | null): Promise<Record<string, unknown>>;
  patch(id: string, patch: { text?: string; dueAt?: number | null; done?: boolean }): Promise<Record<string, unknown>>;
  remove(id: string): Promise<Record<string, unknown>>;
}

function getBridge(): PetTodoBridge | null {
  const b = (globalThis as Record<string, unknown>).petBridge as { todo?: PetTodoBridge } | undefined;
  return b?.todo ?? null;
}

function readTodo(body: Record<string, unknown>): TodoResult<TodoItem> {
  const todo = parseTodoItem(body.todo);
  return todo === null ? { ok: false, message: '响应里没有有效的待办' } : { ok: true, value: todo };
}

export async function loadTodos(_baseUrl?: string): Promise<TodoResult<TodoItem[]>> {
  const bridge = getBridge();
  if (!bridge) return { ok: false, message: '未连接到主进程待办服务' };
  try {
    const res = await bridge.list();
    if (res?.ok !== true) return { ok: false, message: String(res?.message || '读取待办失败') };
    return { ok: true, value: parseTodoList(res.todos) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export async function addTodo(text: string, dueAt: number | null, _baseUrl?: string): Promise<TodoResult<TodoItem>> {
  const bridge = getBridge();
  if (!bridge) return { ok: false, message: '未连接到主进程待办服务' };
  try {
    const res = await bridge.add(text, dueAt);
    if (res?.ok !== true) return { ok: false, message: String(res?.message || '新增待办失败') };
    return readTodo(res);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export async function patchTodo(
  id: string,
  patch: { text?: string; dueAt?: number | null; done?: boolean },
  _baseUrl?: string,
): Promise<TodoResult<TodoItem>> {
  const bridge = getBridge();
  if (!bridge) return { ok: false, message: '未连接到主进程待办服务' };
  try {
    const res = await bridge.patch(id, patch);
    if (res?.ok !== true) return { ok: false, message: String(res?.message || '修改待办失败') };
    return readTodo(res);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export async function removeTodo(id: string, _baseUrl?: string): Promise<TodoResult<number>> {
  const bridge = getBridge();
  if (!bridge) return { ok: false, message: '未连接到主进程待办服务' };
  try {
    const res = await bridge.remove(id);
    if (res?.ok !== true) return { ok: false, message: String(res?.message || '删除待办失败') };
    return { ok: true, value: typeof res.removed === 'number' ? res.removed : 0 };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
