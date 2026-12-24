/**
 * 原生聊天窗与设置窗共用的 IPC Bridge 强类型定义。
 * @module my-pet/renderer/app/bridge
 */
import type {
  AiPublicSettings,
  AppConfig,
  ChatImagePayload,
  ChatTurn,
  PetPackManifest,
} from '../../shared/types.ts';
import type {
  PackImportPayload,
  PackImportPreview,
  SaveAiInput,
  ScreenCaptureResult,
  SettingsBundle,
} from '../../main/ipc/channels.ts';

export interface AppBridgeApi {
  openChat(petId?: string): Promise<unknown>;
  openSettings(tab?: string): Promise<unknown>;
  setChatPinned(pinned: boolean): Promise<{ ok: boolean; pinned: boolean }>;
  captureScreen(): Promise<ScreenCaptureResult | null>;

  sendChat(
    petId: string,
    text: string,
    attachment?: ChatImagePayload,
  ): Promise<{ ok: true; turn: ChatTurn } | { ok: false; reason: string; message: string }>;
  getHistory(petId: string): Promise<{ ok: true; history: ChatTurn[] }>;
  deleteTurns(petId: string, timestamps: number[]): Promise<{ ok: true; history: ChatTurn[] }>;
  clearHistory(petId?: string): Promise<{ ok: true }>;
  getActivePet(): Promise<{ ok: true; petId: string }>;
  setActivePet(petId: string): Promise<{ ok: true }>;

  speak(
    text: string,
    voice?: string,
    rate?: string,
  ): Promise<{ ok: true; url: string; contentType: string } | { ok: false; reason: string; message: string }>;
  hear(audioBytes: Uint8Array, provider?: string): Promise<{ ok: true; text: string } | { ok: false; reason: string; message: string }>;

  getSettingsBundle(): Promise<SettingsBundle>;
  saveConfig(patch: Partial<AppConfig>): Promise<{ ok: true; bundle: SettingsBundle }>;
  listPacks(): Promise<{ ok: true; packs: PetPackManifest[] }>;
  pickPackPreview(): Promise<
    | { ok: true; preview: PackImportPreview }
    | { ok: false; canceled?: boolean; message?: string }
  >;
  importPack(
    payload: PackImportPayload,
  ): Promise<
    | { ok: true; pack: PetPackManifest; bundle: SettingsBundle }
    | { ok: false; message?: string }
  >;
  removePack(packId: string): Promise<{ ok: boolean; bundle: SettingsBundle }>;
  createPetForPack(packId: string, name?: string): Promise<{ ok: boolean; message?: string; bundle?: SettingsBundle }>;
  uploadAvatar(
    petId: string,
    dataUrl: string,
  ): Promise<{ ok: true; avatarUrl: string; bundle: SettingsBundle } | { ok: false; message: string }>;
  openDataDir(): Promise<{ ok: true }>;
  openPackDir(packId: string): Promise<{ ok: boolean; message?: string }>;
  setAutostart(
    enabled: boolean,
  ): Promise<{ ok: true; bundle: SettingsBundle } | { ok: false; message: string }>;
  setPortableMode(enabled: boolean): Promise<{ ok: true }>;

  getAiSettings(): Promise<AiPublicSettings>;
  saveAiSettings(input: SaveAiInput): Promise<{ ok: true; ai: AiPublicSettings }>;
  testAiConnection(draft?: Partial<SaveAiInput>): Promise<{ ok: boolean; latencyMs: number; message: string }>;
  listAiModels(draft?: Partial<SaveAiInput>): Promise<{ ok: boolean; models: string[]; message?: string }>;

  onConfigChanged(cb: () => void): () => void;
  onChatUpdated(cb: (event: { petId: string; history: ChatTurn[] }) => void): () => void;
  onChatSelectPet(cb: (petId: string) => void): () => void;
}

export function getAppBridge(): AppBridgeApi {
  return (window as unknown as { appBridge: AppBridgeApi }).appBridge;
}
