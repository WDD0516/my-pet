/**
 * 桌宠透明窗口 Preload 桥：向宠物渲染端暴露窗口物理原语与全部业务 IPC 方法。
 * @module my-pet/preload/pet-preload
 */
import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../main/ipc/channels.ts';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('petBridge', {
  // --- 窗口与物理 ---
  setBounds(
    x: number,
    y: number,
    width: number,
    height: number,
    boxX: number,
    boxY: number,
    size: number,
    bottomPad: number,
    vx: number,
    vy: number,
    marginL: number,
    marginT: number,
  ) {
    ipcRenderer.send(IPC.PET_SET_BOUNDS, {
      x,
      y,
      width,
      height,
      boxX,
      boxY,
      size,
      bottomPad,
      vx,
      vy,
      marginL,
      marginT,
    });
  },
  setInteractive(interactive: boolean) {
    ipcRenderer.send(IPC.PET_SET_INTERACTIVE, Boolean(interactive));
  },
  setInputBusy(busy: boolean) {
    ipcRenderer.send(IPC.PET_INPUT_BUSY, Boolean(busy));
  },
  setInputRegions(input: unknown) {
    ipcRenderer.send(IPC.PET_INPUT_REGIONS, input);
  },
  requestKeyboardFocus() {
    ipcRenderer.send(IPC.PET_REQUEST_KEYBOARD_FOCUS);
  },
  reportCollide(targetId: string, vx: number, vy: number, impact: boolean) {
    ipcRenderer.send(IPC.PET_COLLIDE_RESULT, { targetId, vx, vy, impact: impact === true });
  },
  onFlightStates(cb: (states: unknown) => void) {
    return subscribe(IPC.PET_FLIGHT_STATES, cb);
  },
  onPetHit(cb: (payload: { vx: number; vy: number; impact: boolean }) => void) {
    return subscribe(IPC.PET_HIT, cb);
  },
  onDisplays(cb: (geo: unknown) => void) {
    return subscribe(IPC.PET_DISPLAYS, cb);
  },
  onPointerLeft(cb: () => void) {
    return subscribe(IPC.PET_POINTER_LEFT, () => cb());
  },

  // --- 应用原生窗口唤起与截屏 ---
  openChat(petId?: string) {
    return ipcRenderer.invoke(IPC.APP_OPEN_CHAT, petId);
  },
  openSettings(tab?: string) {
    return ipcRenderer.invoke(IPC.APP_OPEN_SETTINGS, tab);
  },
  captureScreen() {
    return ipcRenderer.invoke(IPC.APP_CAPTURE_SCREEN);
  },

  // --- 业务交互 ---
  getBootData(petId: string) {
    return ipcRenderer.invoke(IPC.PET_GET_BOOT_DATA, petId);
  },
  triggerWhisper(petId: string, memeKey?: string) {
    return ipcRenderer.invoke(IPC.PET_TRIGGER_WHISPER, { petId, memeKey });
  },
  queryEnvironment(petId: string, fresh = true) {
    return ipcRenderer.invoke(IPC.PET_QUERY_ENVIRONMENT, { petId, fresh });
  },
  setSleep(petId: string, sleeping: boolean) {
    return ipcRenderer.invoke(IPC.PET_SET_SLEEP, { petId, sleeping });
  },
  setVisible(petId: string, visible: boolean) {
    return ipcRenderer.invoke(IPC.PET_SET_VISIBLE, { petId, visible });
  },

  // --- 聊天、待办、笔记、语音 ---
  sendChat(petId: string, text: string, attachment?: { mediaType: string; data: string }) {
    return ipcRenderer.invoke(IPC.CHAT_SEND, { petId, text, attachment });
  },
  todo: {
    list: () => ipcRenderer.invoke(IPC.TODO_LIST),
    add: (text: string, dueAt: number | null) => ipcRenderer.invoke(IPC.TODO_ADD, { text, dueAt }),
    patch: (id: string, patch: unknown) => ipcRenderer.invoke(IPC.TODO_PATCH, { id, patch }),
    remove: (id: string) => ipcRenderer.invoke(IPC.TODO_REMOVE, { id }),
  },
  note: {
    list: () => ipcRenderer.invoke(IPC.NOTE_LIST),
    add: (draft?: unknown) => ipcRenderer.invoke(IPC.NOTE_ADD, draft ?? {}),
    patch: (id: string, patch: unknown) => ipcRenderer.invoke(IPC.NOTE_PATCH, { id, patch }),
    remove: (id: string) => ipcRenderer.invoke(IPC.NOTE_REMOVE, { id }),
  },
  voice: {
    speak: (text: string, voice?: string, rate?: string) =>
      ipcRenderer.invoke(IPC.VOICE_SPEAK, { text, voice, rate }),
    hear: (audioBytes: Uint8Array, provider?: string) =>
      ipcRenderer.invoke(IPC.VOICE_HEAR, { audioBytes, provider }),
  },

  // --- 实时事件订阅 ---
  onSay(cb: (event: unknown) => void) {
    return subscribe(IPC.EVENT_PET_SAY, cb);
  },
  onSleep(cb: (event: unknown) => void) {
    return subscribe(IPC.EVENT_PET_SLEEP, cb);
  },
  onEnv(cb: (event: unknown) => void) {
    return subscribe(IPC.EVENT_PET_ENV, cb);
  },
  onConfigChanged(cb: () => void) {
    return subscribe(IPC.EVENT_CONFIG_CHANGED, () => cb());
  },
});
