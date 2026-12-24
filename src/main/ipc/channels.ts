/**
 * 全应用 IPC 频道常量与强类型负载定义。
 * @module my-pet/main/ipc/channels
 */
import type {
  AiPublicSettings,
  AppConfig,
  ChatImagePayload,
  ChatTurn,
  EnvironmentSnapshot,
  HearProviderView,
  PetPackManifest,
  PetSayEvent,
  PetSleepEvent,
  ResolvedPet,
  VoiceCatalogView,
} from '../../shared/types.ts';
import type { TodoItem } from '../../shared/todo/types.ts';
import type { NoteItem } from '../../shared/note/types.ts';
import type { SaveAiSettingsInput } from '../ai/service.ts';
import type { PackImportPreview } from '../packs/index.ts';

export const IPC = {
  // Pet window geometry & physics (one-way send)
  PET_SET_BOUNDS: 'pet:set-bounds',
  PET_SET_INTERACTIVE: 'pet:set-interactive',
  PET_INPUT_BUSY: 'pet:input-busy',
  PET_INPUT_REGIONS: 'pet:input-regions',
  PET_REQUEST_KEYBOARD_FOCUS: 'pet:request-keyboard-focus',
  PET_COLLIDE_RESULT: 'pet:collide-result',

  // Pet window pushes (main -> pet window)
  PET_FLIGHT_STATES: 'pet:flight-states',
  PET_HIT: 'pet:hit',
  PET_DISPLAYS: 'pet:displays',
  PET_POINTER_LEFT: 'pet:pointer-left',

  // Real-time event bus (main -> renderers)
  EVENT_PET_SAY: 'event:pet-say',
  EVENT_PET_SLEEP: 'event:pet-sleep',
  EVENT_PET_ENV: 'event:pet-env',
  EVENT_CONFIG_CHANGED: 'event:config-changed',
  EVENT_CHAT_UPDATED: 'event:chat-updated',
  EVENT_CHAT_SELECT_PET: 'event:chat-select-pet',

  // App window controls
  APP_OPEN_CHAT: 'app:open-chat',
  APP_OPEN_SETTINGS: 'app:open-settings',
  APP_SET_CHAT_PINNED: 'app:set-chat-pinned',
  APP_CAPTURE_SCREEN: 'app:capture-screen',

  // Pet interactions
  PET_GET_BOOT_DATA: 'pet:get-boot-data',
  PET_TRIGGER_WHISPER: 'pet:trigger-whisper',
  PET_QUERY_ENVIRONMENT: 'pet:query-environment',
  PET_SET_SLEEP: 'pet:set-sleep',
  PET_SET_VISIBLE: 'pet:set-visible',

  // Chat & Memory
  CHAT_SEND: 'chat:send',
  CHAT_HISTORY: 'chat:history',
  CHAT_DELETE_TURNS: 'chat:delete-turns',
  CHAT_CLEAR: 'chat:clear',
  CHAT_GET_ACTIVE_PET: 'chat:get-active-pet',
  CHAT_SET_ACTIVE_PET: 'chat:set-active-pet',

  // Todo & Note
  TODO_LIST: 'todo:list',
  TODO_ADD: 'todo:add',
  TODO_PATCH: 'todo:patch',
  TODO_REMOVE: 'todo:remove',
  NOTE_LIST: 'note:list',
  NOTE_ADD: 'note:add',
  NOTE_PATCH: 'note:patch',
  NOTE_REMOVE: 'note:remove',

  // Voice
  VOICE_SPEAK: 'voice:speak',
  VOICE_HEAR: 'voice:hear',
  VOICE_LIST_VOICES: 'voice:list-voices',
  VOICE_LIST_HEAR_PROVIDERS: 'voice:list-hear-providers',

  // Settings, Packs & AI
  SETTINGS_GET_ALL: 'settings:get-all',
  SETTINGS_SAVE_CONFIG: 'settings:save-config',
  SETTINGS_LIST_PACKS: 'settings:list-packs',
  SETTINGS_PICK_PACK_PREVIEW: 'settings:pick-pack-preview',
  SETTINGS_IMPORT_PACK: 'settings:import-pack',
  SETTINGS_REMOVE_PACK: 'settings:remove-pack',
  SETTINGS_CREATE_PET: 'settings:create-pet',
  SETTINGS_UPLOAD_AVATAR: 'settings:upload-avatar',
  SETTINGS_OPEN_DATA_DIR: 'settings:open-data-dir',
  SETTINGS_OPEN_PACK_DIR: 'settings:open-pack-dir',
  SETTINGS_SET_AUTOSTART: 'settings:set-autostart',
  SETTINGS_SET_PORTABLE: 'settings:set-portable',
  SETTINGS_GET_AI: 'settings:get-ai',
  SETTINGS_SAVE_AI: 'settings:save-ai',
  SETTINGS_TEST_AI: 'settings:test-ai',
  SETTINGS_LIST_MODELS: 'settings:list-models',
} as const;

export interface PetBootData {
  config: AppConfig;
  pet: ResolvedPet | null;
  sleeping: boolean;
}

export interface SettingsBundle {
  config: AppConfig;
  packs: PetPackManifest[];
  resolvedPets: ResolvedPet[];
  ai: AiPublicSettings;
  voices: VoiceCatalogView;
  hearProviders: HearProviderView;
  dataRoot: string;
  isPortable: boolean;
  autostart: boolean;
}

export interface ScreenCaptureResult {
  mediaType: string;
  data: string;
  width: number;
  height: number;
  bytes: number;
}

export interface TodoApiBridge {
  list(): Promise<{ ok: true; todos: TodoItem[] } | { ok: false; message: string }>;
  add(text: string, dueAt: number | null): Promise<{ ok: true; todo: TodoItem } | { ok: false; message: string }>;
  patch(
    id: string,
    patch: { text?: string; dueAt?: number | null; done?: boolean },
  ): Promise<{ ok: true; todo: TodoItem } | { ok: false; message: string }>;
  remove(id: string): Promise<{ ok: true; removed: number } | { ok: false; message: string }>;
}

export interface NoteApiBridge {
  list(): Promise<{ ok: true; notes: NoteItem[] } | { ok: false; message: string }>;
  add(draft?: {
    title?: string;
    body?: string;
    category?: string | null;
    todoId?: string | null;
    isPinned?: boolean;
  }): Promise<{ ok: true; note: NoteItem } | { ok: false; message: string }>;
  patch(
    id: string,
    patch: {
      title?: string;
      body?: string;
      category?: string | null;
      isPinned?: boolean;
      isArchived?: boolean;
      todoId?: string | null;
    },
  ): Promise<{ ok: true; note: NoteItem } | { ok: false; message: string }>;
  remove(id: string): Promise<{ ok: true; removed: number } | { ok: false; message: string }>;
}

export type ChatUpdatedEvent = { petId: string; history: ChatTurn[] };
export type EnvEvent = { petId: string; env: EnvironmentSnapshot };
export type SaveAiInput = SaveAiSettingsInput;
export type ChatSendPayload = { petId: string; text: string; attachment?: ChatImagePayload };
export interface PackImportPayload {
  sourceDir: string;
  packId?: string;
  name?: string;
  overwrite?: boolean;
  addPet?: boolean;
}
export type { PackImportPreview, PetSayEvent, PetSleepEvent };
