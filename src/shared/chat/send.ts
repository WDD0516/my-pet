/**
 * 对话发送（纯 IPC）：通过 window.petBridge.sendChat 调用主进程。
 * @module my-pet/shared/chat/send
 */

export interface ChatAttachment {
  readonly mediaType: string;
  readonly data: string;
}

export type ChatSendState =
  | { ok: true }
  | { ok: false; reason: 'provider-missing' | 'generate-error' | 'config-error' | 'bad-request'; message?: string };

interface PetChatBridge {
  sendChat(petId: string, text: string, attachment?: ChatAttachment): Promise<Record<string, unknown>>;
}

export async function sendChat(
  petId: string,
  text: string,
  attachment?: ChatAttachment,
): Promise<ChatSendState> {
  const bridge = (globalThis as Record<string, unknown>).petBridge as PetChatBridge | undefined;
  if (!bridge?.sendChat) {
    return { ok: false, reason: 'config-error', message: '未连接到主进程对话服务' };
  }
  const raw = await bridge.sendChat(petId, text, attachment);
  if (!raw || typeof raw !== 'object') {
    throw new Error('my-pet: 对话响应非法');
  }
  if (raw.ok !== true) {
    return {
      ok: false,
      reason:
        raw.reason === 'provider-missing' || raw.reason === 'generate-error' || raw.reason === 'config-error'
          ? raw.reason
          : 'bad-request',
      message: typeof raw.message === 'string' ? raw.message : undefined,
    };
  }
  return { ok: true };
}
