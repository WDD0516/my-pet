/**
 * 原生「聊天窗」与「设置窗」共用的 Preload 桥（window.appBridge）。
 * @module my-pet/preload/app-preload
 */
import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../main/ipc/channels.ts';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('appBridge', {
  // 窗口控制
  openChat: (petId?: string) => ipcRenderer.invoke(IPC.APP_OPEN_CHAT, petId),
  openSettings: (tab?: string) => ipcRenderer.invoke(IPC.APP_OPEN_SETTINGS, tab),
  setChatPinned: (pinned: boolean) => ipcRenderer.invoke(IPC.APP_SET_CHAT_PINNED, pinned),
  captureScreen: () => ipcRenderer.invoke(IPC.APP_CAPTURE_SCREEN),

  // 聊天
  sendChat: (petId: string, text: string, attachment?: { mediaType: string; data: string }) =>
    ipcRenderer.invoke(IPC.CHAT_SEND, { petId, text, attachment }),
  getHistory: (petId: string) => ipcRenderer.invoke(IPC.CHAT_HISTORY, petId),
  deleteTurns: (petId: string, timestamps: number[]) =>
    ipcRenderer.invoke(IPC.CHAT_DELETE_TURNS, { petId, timestamps }),
  clearHistory: (petId?: string) => ipcRenderer.invoke(IPC.CHAT_CLEAR, petId),
  getActivePet: () => ipcRenderer.invoke(IPC.CHAT_GET_ACTIVE_PET),
  setActivePet: (petId: string) => ipcRenderer.invoke(IPC.CHAT_SET_ACTIVE_PET, petId),

  // 语音
  speak: (text: string, voice?: string, rate?: string) =>
    ipcRenderer.invoke(IPC.VOICE_SPEAK, { text, voice, rate }),
  hear: (audioBytes: Uint8Array, provider?: string) =>
    ipcRenderer.invoke(IPC.VOICE_HEAR, { audioBytes, provider }),

  // 设置与宠物包
  getSettingsBundle: () => ipcRenderer.invoke(IPC.SETTINGS_GET_ALL),
  saveConfig: (patch: unknown) => ipcRenderer.invoke(IPC.SETTINGS_SAVE_CONFIG, patch),
  listPacks: () => ipcRenderer.invoke(IPC.SETTINGS_LIST_PACKS),
  pickPackPreview: () => ipcRenderer.invoke(IPC.SETTINGS_PICK_PACK_PREVIEW),
  importPack: (payload: unknown) => ipcRenderer.invoke(IPC.SETTINGS_IMPORT_PACK, payload),
  removePack: (packId: string) => ipcRenderer.invoke(IPC.SETTINGS_REMOVE_PACK, packId),
  createPetForPack: (packId: string, name?: string) =>
    ipcRenderer.invoke(IPC.SETTINGS_CREATE_PET, { packId, name }),
  uploadAvatar: (petId: string, dataUrl: string) =>
    ipcRenderer.invoke(IPC.SETTINGS_UPLOAD_AVATAR, { petId, dataUrl }),
  openDataDir: () => ipcRenderer.invoke(IPC.SETTINGS_OPEN_DATA_DIR),
  openPackDir: (packId: string) => ipcRenderer.invoke(IPC.SETTINGS_OPEN_PACK_DIR, packId),
  setAutostart: (enabled: boolean) => ipcRenderer.invoke(IPC.SETTINGS_SET_AUTOSTART, enabled),
  setPortableMode: (enabled: boolean) => ipcRenderer.invoke(IPC.SETTINGS_SET_PORTABLE, enabled),

  // AI 配置
  getAiSettings: () => ipcRenderer.invoke(IPC.SETTINGS_GET_AI),
  saveAiSettings: (input: unknown) => ipcRenderer.invoke(IPC.SETTINGS_SAVE_AI, input),
  testAiConnection: (draft?: unknown) => ipcRenderer.invoke(IPC.SETTINGS_TEST_AI, draft),
  listAiModels: (draft?: unknown) => ipcRenderer.invoke(IPC.SETTINGS_LIST_MODELS, draft),

  // 事件订阅
  onConfigChanged: (cb: () => void) => subscribe(IPC.EVENT_CONFIG_CHANGED, () => cb()),
  onChatUpdated: (cb: (event: { petId: string; history: unknown[] }) => void) =>
    subscribe(IPC.EVENT_CHAT_UPDATED, cb),
  onChatSelectPet: (cb: (petId: string) => void) => subscribe(IPC.EVENT_CHAT_SELECT_PET, cb),
});
