/**
 * 主进程实时事件广播总线：把宠物说话、睡眠、天气、配置热更新、聊天变更直接推给对应窗口。
 * @module my-pet/main/ipc/bus
 */
import type { BrowserWindow } from 'electron';

import type { ChatTurn, EnvironmentSnapshot, PetSayEvent, PetSleepEvent } from '../../shared/types.ts';
import { IPC } from './channels.ts';

export interface EventBus {
  broadcastSay(event: PetSayEvent): void;
  broadcastSleep(event: PetSleepEvent): void;
  broadcastEnv(petId: string, env: EnvironmentSnapshot): void;
  broadcastConfigChanged(): void;
  broadcastChatUpdated(petId: string, history: ChatTurn[]): void;
}

export function createEventBus(deps: {
  getPetWindow: (petId: string) => BrowserWindow | undefined;
  getAllPetWindows: () => Iterable<BrowserWindow>;
  getChatWindow: () => BrowserWindow | null;
  getSettingsWindow: () => BrowserWindow | null;
}): EventBus {
  function safeSend(win: BrowserWindow | null | undefined, channel: string, payload?: unknown): void {
    if (!win || win.isDestroyed()) return;
    win.webContents.send(channel, payload);
  }

  return {
    broadcastSay(event) {
      safeSend(deps.getPetWindow(event.petId), IPC.EVENT_PET_SAY, event);
    },
    broadcastSleep(event) {
      safeSend(deps.getPetWindow(event.petId), IPC.EVENT_PET_SLEEP, event);
    },
    broadcastEnv(petId, env) {
      safeSend(deps.getPetWindow(petId), IPC.EVENT_PET_ENV, { petId, env });
    },
    broadcastConfigChanged() {
      for (const win of deps.getAllPetWindows()) {
        safeSend(win, IPC.EVENT_CONFIG_CHANGED);
      }
      safeSend(deps.getChatWindow(), IPC.EVENT_CONFIG_CHANGED);
      safeSend(deps.getSettingsWindow(), IPC.EVENT_CONFIG_CHANGED);
    },
    broadcastChatUpdated(petId, history) {
      safeSend(deps.getChatWindow(), IPC.EVENT_CHAT_UPDATED, { petId, history });
    },
  };
}
