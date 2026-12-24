/**
 * 主进程全部 IPC 处理器注册（几何/碰撞/截屏/聊天/待办/笔记/语音/设置/宠物包导入）。
 * @module my-pet/main/ipc/register
 */
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, screen, shell } from 'electron';

import type { AppConfig } from '../../shared/types.ts';
import type { AiService, SaveAiSettingsInput } from '../ai/service.ts';
import type { ChatService } from '../chat/service.ts';
import type { ConfigService } from '../config/service.ts';
import type { EnvironmentService } from '../environment/service.ts';
import type { NoteStore } from '../note/store.ts';
import { importPackFromDirectory, previewPackFromDirectory, removeUserPack } from '../packs/index.ts';
import type { AppPaths } from '../paths.ts';
import { setPortableMode } from '../paths.ts';
import type { SleepService } from '../sleep/service.ts';
import type { TodoStore } from '../todo/store.ts';
import type { TrayManager } from '../tray.ts';
import type { AppVoiceService } from '../voice/service.ts';
import type { AppWindowManager } from '../windows/app-windows.ts';
import { decideWindowIgnore } from '../windows/geometry.ts';
import type { PetWindowManager } from '../windows/pet-windows.ts';
import type { EventBus } from './bus.ts';
import { IPC, type PackImportPayload, type PetBootData, type SettingsBundle } from './channels.ts';

export interface IpcDeps {
  paths: AppPaths;
  configService: ConfigService;
  aiService: AiService;
  chatService: ChatService;
  voiceService: AppVoiceService;
  envService: EnvironmentService;
  sleepService: SleepService;
  todoStore: TodoStore;
  noteStore: NoteStore;
  petWindows: PetWindowManager;
  appWindows: AppWindowManager;
  tray: TrayManager;
  eventBus: EventBus;
}

export function registerAllIpc(deps: IpcDeps): void {
  const {
    paths,
    configService,
    aiService,
    chatService,
    voiceService,
    envService,
    sleepService,
    todoStore,
    noteStore,
    petWindows,
    appWindows,
    tray,
    eventBus,
  } = deps;

  function applyConfigHotUpdate(): void {
    petWindows.syncPets(configService.getVisiblePets());
    tray.refresh();
    eventBus.broadcastConfigChanged();
  }

  function isAutostartOn(): boolean {
    try {
      return app.getLoginItemSettings().openAtLogin === true;
    } catch {
      return false;
    }
  }

  function buildSettingsBundle(): SettingsBundle {
    return {
      config: configService.getConfig(),
      packs: configService.getPacks(),
      resolvedPets: configService.getResolvedPets(),
      ai: aiService.getPublicSettings(),
      voices: voiceService.listVoices(),
      hearProviders: voiceService.listHearProviders(),
      dataRoot: paths.dataRoot,
      isPortable: paths.isPortable,
      autostart: isAutostartOn(),
    };
  }

  // ==================== 桌宠窗口物理与碰撞 ====================

  ipcMain.on(IPC.PET_SET_BOUNDS, (event, bounds) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    const x = Number(bounds?.x);
    const y = Number(bounds?.y);
    const width = Number(bounds?.width);
    const height = Number(bounds?.height);
    if (![x, y, width, height].every(Number.isFinite)) return;
    const rect = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
    const key = `${rect.x},${rect.y},${rect.width},${rect.height}`;
    if (petWindows.lastRequestedBounds.get(win.id) !== key) {
      petWindows.lastRequestedBounds.set(win.id, key);
      win.setContentBounds(rect, false);
    }
    const ml = Number(bounds?.marginL);
    const mt = Number(bounds?.marginT);
    const bodyWidth = Number(bounds?.size);
    if (Number.isFinite(ml) && Number.isFinite(mt) && Number.isFinite(bodyWidth)) {
      petWindows.winMargins.set(win.id, { l: ml, t: mt, r: rect.width - ml - bodyWidth });
    }
    const petId = [...petWindows.windows.entries()].find(([, w]) => w === win)?.[0];
    if (petId) {
      const bx = Number(bounds?.boxX);
      const by = Number(bounds?.boxY);
      const size = Number(bounds?.size);
      const bottomPad = Number(bounds?.bottomPad);
      const vx = Number(bounds?.vx);
      const vy = Number(bounds?.vy);
      petWindows.updatePetState(petId, {
        x: Number.isFinite(bx) ? bx : x,
        y: Number.isFinite(by) ? by : y,
        size: Number.isFinite(size) && size > 0 ? size : petWindows.petStates.get(petId)?.size || 0,
        bottomPad:
          Number.isFinite(bottomPad) && bottomPad > 0
            ? bottomPad
            : petWindows.petStates.get(petId)?.bottomPad || 0,
        vx: Number.isFinite(vx) ? vx : 0,
        vy: Number.isFinite(vy) ? vy : 0,
      });
    }
  });

  ipcMain.on(IPC.PET_COLLIDE_RESULT, (_event, payload) => {
    const targetId = typeof payload?.targetId === 'string' ? payload.targetId : '';
    const vx = Number(payload?.vx);
    const vy = Number(payload?.vy);
    if (!targetId || !Number.isFinite(vx) || !Number.isFinite(vy)) return;
    const targetWin = petWindows.getWindow(targetId);
    if (targetWin && !targetWin.isDestroyed()) {
      targetWin.webContents.send(IPC.PET_HIT, { vx, vy, impact: payload?.impact === true });
    }
  });

  ipcMain.on(IPC.PET_SET_INTERACTIVE, (event, interactive) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    const input = petWindows.inputRegions.get(win.id);
    const ignoring =
      interactive && input && petWindows.inputBusy.get(win.id)
        ? decideWindowIgnore(
            win.getContentBounds(),
            screen.getCursorScreenPoint(),
            false,
            true,
            0,
            input,
            petWindows.winMargins.get(win.id),
          )
        : !interactive;
    petWindows.setWindowIgnore(win, ignoring);
  });

  ipcMain.on(IPC.PET_INPUT_BUSY, (event, busy) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    petWindows.inputBusy.set(win.id, Boolean(busy));
  });

  ipcMain.on(IPC.PET_INPUT_REGIONS, (event, input) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || !input || !Array.isArray(input.rects)) return;
    const rects = input.rects.filter(
      (r: Record<string, unknown>) =>
        r &&
        [r.x, r.y, r.width, r.height].every((v) => typeof v === 'number' && Number.isFinite(v)) &&
        Number(r.width) > 0 &&
        Number(r.height) > 0,
    );
    petWindows.inputRegions.set(win.id, { dragging: input.dragging === true, rects });
  });

  ipcMain.on(IPC.PET_REQUEST_KEYBOARD_FOCUS, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || win.isFocused()) return;
    win.focus();
    win.webContents.focus();
  });

  // ==================== 窗口唤起与截屏 ====================

  ipcMain.handle(IPC.APP_OPEN_CHAT, (_event, petId?: string) => {
    if (typeof petId === 'string' && petId) chatService.setActivePetId(petId);
    appWindows.openChat(typeof petId === 'string' ? petId : undefined);
    return { ok: true };
  });

  ipcMain.handle(IPC.APP_OPEN_SETTINGS, (_event, tab?: string) => {
    appWindows.openSettings(typeof tab === 'string' ? tab : undefined);
    return { ok: true };
  });

  ipcMain.handle(IPC.APP_SET_CHAT_PINNED, (_event, pinned: boolean) => {
    return { ok: true, pinned: appWindows.setChatPinned(Boolean(pinned)) };
  });

  ipcMain.handle(IPC.APP_CAPTURE_SCREEN, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const display = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
    const scale = display.scaleFactor || 1;
    const size = {
      width: Math.max(1, Math.min(4096, Math.round(display.size.width * scale))),
      height: Math.max(1, Math.min(4096, Math.round(display.size.height * scale))),
    };
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    const source = sources.find((item) => String(item.display_id) === String(display.id)) ?? sources[0];
    if (!source || source.thumbnail.isEmpty()) return null;
    const thumbnail = source.thumbnail;
    const { width, height } = thumbnail.getSize();
    const data = thumbnail.toJPEG(85).toString('base64');
    return { mediaType: 'image/jpeg', data, width, height, bytes: Math.floor((data.length * 3) / 4) };
  });

  // ==================== 宠物交互 ====================

  ipcMain.handle(IPC.PET_GET_BOOT_DATA, (_event, petId: string): PetBootData => {
    const config = configService.getConfig();
    const pet = configService.findPet(petId) ?? null;
    return {
      config,
      pet,
      sleeping: pet ? sleepService.isSleeping(pet.id) : false,
    };
  });

  ipcMain.handle(IPC.PET_TRIGGER_WHISPER, async (_event, payload: { petId: string; memeKey?: string }) => {
    const petId = String(payload?.petId || '');
    const res = await chatService.generateWhisper({ petId, forcedMemeKey: payload?.memeKey });
    if (!res.ok) {
      eventBus.broadcastSay({
        petId,
        text: res.message,
        kind: 'info',
        durationMs: 7000,
        speak: false,
        ts: Date.now(),
      });
      return res;
    }
    const cfg = configService.getConfig();
    eventBus.broadcastSay({
      petId,
      text: res.text,
      imageUrl: res.imageUrl,
      action: res.action,
      speak: cfg.voiceEnabled,
      kind: 'whisper',
      ts: Date.now(),
    });
    return res;
  });

  ipcMain.handle(IPC.PET_QUERY_ENVIRONMENT, async (_event, payload: { petId: string; fresh?: boolean }) => {
    const petId = String(payload?.petId || '');
    const env = await envService.get({ fresh: payload?.fresh !== false });
    if (petId) eventBus.broadcastEnv(petId, env);
    return { ok: !env.error, env };
  });

  ipcMain.handle(IPC.PET_SET_SLEEP, (_event, payload: { petId: string; sleeping: boolean }) => {
    const pet = configService.findPet(String(payload?.petId || ''));
    if (!pet) return { ok: false, message: '找不到宠物' };
    const result = sleepService.setSleep(pet, Boolean(payload?.sleeping));
    eventBus.broadcastSleep({
      petId: pet.id,
      sleeping: result.sleeping,
      text: result.text,
      ts: Date.now(),
    });
    return { ok: true, ...result };
  });

  ipcMain.handle(IPC.PET_SET_VISIBLE, (_event, payload: { petId: string; visible: boolean }) => {
    configService.setPetVisible(String(payload?.petId || ''), Boolean(payload?.visible));
    applyConfigHotUpdate();
    return { ok: true };
  });

  // ==================== 聊天与历史 ====================

  ipcMain.handle(IPC.CHAT_SEND, async (_event, payload: { petId: string; text: string; attachment?: { mediaType: string; data: string } }) => {
    const petId = String(payload?.petId || '');
    const res = await chatService.sendChat({
      petId,
      text: String(payload?.text || ''),
      attachment: payload?.attachment,
    });
    if (!res.ok) return res;
    const cfg = configService.getConfig();
    eventBus.broadcastChatUpdated(petId, chatService.getHistory(petId));
    eventBus.broadcastSay({
      petId,
      text: res.turn.reply,
      imageUrl: res.turn.replyImage,
      action: res.turn.action,
      speak: cfg.voiceEnabled,
      kind: 'chat',
      ts: res.turn.ts,
    });
    return res;
  });

  ipcMain.handle(IPC.CHAT_HISTORY, (_event, petId: string) => ({
    ok: true,
    history: chatService.getHistory(String(petId || '')),
  }));

  ipcMain.handle(IPC.CHAT_DELETE_TURNS, (_event, payload: { petId: string; timestamps: number[] }) => {
    const petId = String(payload?.petId || '');
    const history = chatService.deleteTurns(petId, Array.isArray(payload?.timestamps) ? payload.timestamps : []);
    eventBus.broadcastChatUpdated(petId, history);
    return { ok: true, history };
  });

  ipcMain.handle(IPC.CHAT_CLEAR, (_event, petId?: string) => {
    const id = typeof petId === 'string' && petId ? petId : undefined;
    chatService.clearHistory(id);
    if (id) eventBus.broadcastChatUpdated(id, []);
    return { ok: true };
  });

  ipcMain.handle(IPC.CHAT_GET_ACTIVE_PET, () => ({ ok: true, petId: chatService.getActivePetId() }));
  ipcMain.handle(IPC.CHAT_SET_ACTIVE_PET, (_event, petId: string) => {
    chatService.setActivePetId(String(petId || ''));
    return { ok: true };
  });

  // ==================== 待办与笔记 ====================

  ipcMain.handle(IPC.TODO_LIST, async () => {
    try {
      const [todos, counts] = await Promise.all([todoStore.list(), noteStore.countsByTodo()]);
      return {
        ok: true,
        todos: todos.map((t) => ({ ...t, noteCount: counts[t.id] ?? 0 })),
      };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle(IPC.TODO_ADD, async (_event, payload: { text: string; dueAt: number | null }) => {
    try {
      const todo = await todoStore.create({ text: String(payload?.text || ''), dueAt: payload?.dueAt ?? null });
      return { ok: true, todo };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle(IPC.TODO_PATCH, async (_event, payload: { id: string; patch: { text?: string; dueAt?: number | null; done?: boolean } }) => {
    try {
      const todo = await todoStore.update(String(payload?.id || ''), payload?.patch ?? {});
      if (!todo) return { ok: false, message: '待办不存在' };
      return { ok: true, todo };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle(IPC.TODO_REMOVE, async (_event, payload: { id: string }) => {
    try {
      const id = String(payload?.id || '');
      const removed = await todoStore.remove(id);
      if (removed > 0) await noteStore.detachTodo(id);
      return { ok: true, removed: removed ? 1 : 0 };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle(IPC.NOTE_LIST, async () => {
    try {
      return { ok: true, notes: await noteStore.list() };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle(IPC.NOTE_ADD, async (_event, draft: Record<string, unknown> | undefined) => {
    try {
      const title = typeof draft?.title === 'string' && draft.title.trim() ? draft.title.trim() : '未命名笔记';
      const note = await noteStore.create({
        title,
        body: typeof draft?.body === 'string' ? draft.body : '',
        category: typeof draft?.category === 'string' && draft.category.trim() ? draft.category.trim() : null,
        todoId: typeof draft?.todoId === 'string' && draft.todoId.trim() ? draft.todoId.trim() : null,
        isPinned: draft?.isPinned === true,
      });
      return { ok: true, note };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle(IPC.NOTE_PATCH, async (_event, payload: { id: string; patch: Record<string, unknown> }) => {
    try {
      const note = await noteStore.update(String(payload?.id || ''), payload?.patch ?? {});
      if (!note) return { ok: false, message: '笔记不存在' };
      return { ok: true, note };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle(IPC.NOTE_REMOVE, async (_event, payload: { id: string }) => {
    try {
      const removed = await noteStore.remove(String(payload?.id || ''));
      return { ok: true, removed: removed ? 1 : 0 };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  // ==================== 语音 ====================

  ipcMain.handle(IPC.VOICE_SPEAK, (_event, payload: { text: string; voice?: string; rate?: string }) =>
    voiceService.speak({
      text: String(payload?.text || ''),
      voice: payload?.voice,
      rate: payload?.rate,
    }),
  );

  ipcMain.handle(IPC.VOICE_HEAR, (_event, payload: { audioBytes: Uint8Array; provider?: string }) => {
    const bytes = payload?.audioBytes instanceof Uint8Array ? payload.audioBytes : new Uint8Array(payload?.audioBytes || []);
    return voiceService.hear(bytes, payload?.provider);
  });

  ipcMain.handle(IPC.VOICE_LIST_VOICES, () => voiceService.listVoices());
  ipcMain.handle(IPC.VOICE_LIST_HEAR_PROVIDERS, () => voiceService.listHearProviders());

  // ==================== 设置、宠物包导入与 AI ====================

  ipcMain.handle(IPC.SETTINGS_GET_ALL, () => buildSettingsBundle());

  ipcMain.handle(IPC.SETTINGS_SAVE_CONFIG, (_event, patch: Partial<AppConfig>) => {
    configService.saveConfig(patch ?? {});
    applyConfigHotUpdate();
    return { ok: true, bundle: buildSettingsBundle() };
  });

  ipcMain.handle(IPC.SETTINGS_LIST_PACKS, () => ({ ok: true, packs: configService.getPacks() }));

  ipcMain.handle(IPC.SETTINGS_PICK_PACK_PREVIEW, async (event) => {
    const parentWin = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const picked = await dialog.showOpenDialog(parentWin as BrowserWindow, {
      title: '选择标准宠物包目录（包含 pack.json 与 webm/）',
      properties: ['openDirectory'],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }
    try {
      const preview = previewPackFromDirectory({
        sourceDir: picked.filePaths[0],
        userPacksDir: paths.packsDir,
      });
      return { ok: true, preview };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle(IPC.SETTINGS_IMPORT_PACK, (_event, payload: PackImportPayload) => {
    try {
      const pack = importPackFromDirectory({
        sourceDir: String(payload?.sourceDir || ''),
        userPacksDir: paths.packsDir,
        packId: payload?.packId,
        name: payload?.name,
        overwrite: payload?.overwrite === true,
      });
      const pet = payload?.addPet === true ? configService.createPetForPack(pack).pet : undefined;
      applyConfigHotUpdate();
      return { ok: true, pack, pet, bundle: buildSettingsBundle() };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle(IPC.SETTINGS_REMOVE_PACK, (_event, packId: string) => {
    const id = String(packId || '');
    const removed = removeUserPack(paths.packsDir, id);
    if (removed) {
      configService.removePetsByPack(id);
      applyConfigHotUpdate();
    }
    return { ok: removed, bundle: buildSettingsBundle() };
  });

  ipcMain.handle(IPC.SETTINGS_CREATE_PET, (_event, payload: { packId: string; name?: string }) => {
    const pack = configService.getPacks().find((p) => p.id === payload?.packId);
    if (!pack) return { ok: false, message: '找不到对应宠物包' };
    const { pet } = configService.createPetForPack(pack, payload?.name);
    applyConfigHotUpdate();
    return { ok: true, pet, bundle: buildSettingsBundle() };
  });

  ipcMain.handle(IPC.SETTINGS_UPLOAD_AVATAR, (_event, payload: { petId: string; dataUrl: string }) => {
    try {
      const avatarUrl = configService.saveAvatar(String(payload?.petId || ''), String(payload?.dataUrl || ''));
      applyConfigHotUpdate();
      return { ok: true, avatarUrl, bundle: buildSettingsBundle() };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle(IPC.SETTINGS_OPEN_DATA_DIR, async () => {
    await shell.openPath(paths.dataRoot);
    return { ok: true };
  });

  ipcMain.handle(IPC.SETTINGS_OPEN_PACK_DIR, async (_event, packId: string) => {
    const pack = configService.getPacks().find((p) => p.id === packId);
    if (!pack) return { ok: false, message: '找不到宠物包' };
    const err = await shell.openPath(pack.rootDir);
    return err ? { ok: false, message: err } : { ok: true };
  });

  ipcMain.handle(IPC.SETTINGS_SET_AUTOSTART, (_event, enabled: boolean) => {
    try {
      app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
      return { ok: true, bundle: buildSettingsBundle() };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle(IPC.SETTINGS_SET_PORTABLE, (_event, enabled: boolean) => {
    setPortableMode(paths, Boolean(enabled));
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 80);
    return { ok: true };
  });

  ipcMain.handle(IPC.SETTINGS_GET_AI, () => aiService.getPublicSettings());
  ipcMain.handle(IPC.SETTINGS_SAVE_AI, (_event, input: SaveAiSettingsInput) => {
    const ai = aiService.saveSettings(input ?? {});
    eventBus.broadcastConfigChanged();
    return { ok: true, ai };
  });
  ipcMain.handle(IPC.SETTINGS_TEST_AI, (_event, draft?: Partial<SaveAiSettingsInput>) =>
    aiService.testConnection(draft),
  );
  ipcMain.handle(IPC.SETTINGS_LIST_MODELS, (_event, draft?: Partial<SaveAiSettingsInput>) =>
    aiService.listModels(draft),
  );
}
