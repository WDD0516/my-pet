/**
 * my-pet 主进程装配根：初始化数据目录、日志、自定义协议、所有核心服务、窗口、托盘与周期循环。
 * @module my-pet/main/index
 */
import { app, nativeImage, Notification, protocol } from 'electron';
import { dirname, join } from 'node:path';

import { createAiService } from './ai/service.ts';
import { createChatService } from './chat/service.ts';
import { createConfigService } from './config/service.ts';
import { createEnvironmentService } from './environment/service.ts';
import { createEventBus } from './ipc/bus.ts';
import { registerAllIpc } from './ipc/register.ts';
import { createFileLogger, setDefaultLogger } from './logger.ts';
import { NoteStore } from './note/store.ts';
import { createAppPaths, ensureDataDirs } from './paths.ts';
import { installAssetProtocol } from './protocol.ts';
import { createSleepService } from './sleep/service.ts';
import { startTodoReminderLoop } from './todo/reminders.ts';
import { TodoStore } from './todo/store.ts';
import { createTrayManager } from './tray.ts';
import { createAppVoiceService } from './voice/service.ts';
import { createAppWindowManager } from './windows/app-windows.ts';
import { createPetWindowManager } from './windows/pet-windows.ts';

export async function startMainApp(opts: { appRoot: string; petScale: number }): Promise<void> {
  const { appRoot, petScale } = opts;
  const programRoot = app.isPackaged ? dirname(app.getPath('exe')) : appRoot;
  const paths = createAppPaths({
    appRoot,
    programRoot,
    userDataDir: app.getPath('userData'),
  });
  ensureDataDirs(paths);

  const rawConsole = {
    log: console.log.bind(console),
    info: console.info.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
    debug: console.debug.bind(console),
  };
  const logger = createFileLogger({
    file: paths.logFile,
    base: rawConsole,
    debugEnabled: process.env.MY_PET_LOG_DEBUG === '1',
  });
  setDefaultLogger(logger);

  const configService = createConfigService(paths);
  const aiService = createAiService(paths.aiConfigFile);
  const envService = createEnvironmentService(() => configService.getConfig().environmentCity);
  const chatService = createChatService({ paths, configService, aiService, envService });
  const voiceService = createAppVoiceService({ paths, configService, aiService, log: logger });
  const sleepService = createSleepService();
  const todoStore = new TodoStore({ file: paths.todosFile, log: logger });
  const noteStore = new NoteStore({ file: paths.notesFile, log: logger });

  await app.whenReady();

  installAssetProtocol(protocol, paths, configService);
  if (process.platform === 'darwin' && app.dock) {
    app.dock.hide();
  }

  const petWindows = createPetWindowManager({
    appRoot,
    petScale,
    onLog: (msg) => logger.warn(msg),
  });
  const appWindows = createAppWindowManager({ appRoot });

  const eventBus = createEventBus({
    getPetWindow: (id) => petWindows.getWindow(id),
    getAllPetWindows: () => petWindows.windows.values(),
    getChatWindow: () => appWindows.getChatWindow(),
    getSettingsWindow: () => appWindows.getSettingsWindow(),
  });

  let stopWhisperLoop: (() => void) | null = null;
  let stopTodoReminders: (() => void) | null = null;

  const tray = createTrayManager({
    paths,
    configService,
    onOpenChat: () => appWindows.openChat(chatService.getActivePetId() || undefined),
    onOpenSettings: () => appWindows.openSettings(),
    onTogglePetVisible: (petId, visible) => {
      configService.setPetVisible(petId, visible);
      petWindows.syncPets(configService.getVisiblePets());
      tray.refresh();
      eventBus.broadcastConfigChanged();
    },
    onQuit: () => app.quit(),
  });

  registerAllIpc({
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
  });

  tray.start();

  const visiblePets = configService.getVisiblePets();
  petWindows.syncPets(visiblePets);

  // 首次空启动（未导入宠物包或没有可见宠物）：优雅弹出设置窗引导导入本地宠物包
  if (visiblePets.length === 0) {
    logger.info('当前无可见宠物，自动打开设置窗引导导入宠物包');
    appWindows.openSettings('pets');
  }

  // 周期碎碎念与梦话循环（每 30 秒检查一次是否到达单宠周期）
  const lastWhisperAt = new Map<string, number>();
  const lastSleepTalkAt = new Map<string, number>();
  const whisperTimer = setInterval(() => {
    if (!aiService.isReady()) return;
    const cfg = configService.getConfig();
    const now = Date.now();
    const whisperIntervalMs = Math.max(15, cfg.eventsRefreshSec.whisper) * 1000;
    const sleepTalkIntervalMs = Math.max(30, cfg.eventsRefreshSec.sleepTalk) * 1000;

    for (const pet of configService.getVisiblePets()) {
      if (!pet.whisperEnabled) continue;
      if (sleepService.isSleeping(pet.id)) {
        const last = lastSleepTalkAt.get(pet.id) ?? now;
        if (!lastSleepTalkAt.has(pet.id)) {
          lastSleepTalkAt.set(pet.id, now);
          continue;
        }
        if (now - last >= sleepTalkIntervalMs) {
          lastSleepTalkAt.set(pet.id, now);
          void chatService.generateWhisper({ petId: pet.id, isSleepTalk: true }).then((res) => {
            if (res.ok) {
              eventBus.broadcastSay({
                petId: pet.id,
                text: res.text,
                speak: false,
                kind: 'sleep',
                durationMs: 8000,
                ts: Date.now(),
              });
            }
          });
        }
      } else {
        const last = lastWhisperAt.get(pet.id) ?? now;
        if (!lastWhisperAt.has(pet.id)) {
          lastWhisperAt.set(pet.id, now);
          continue;
        }
        if (now - last >= whisperIntervalMs) {
          lastWhisperAt.set(pet.id, now);
          void chatService.generateWhisper({ petId: pet.id }).then((res) => {
            if (res.ok) {
              eventBus.broadcastSay({
                petId: pet.id,
                text: res.text,
                imageUrl: res.imageUrl,
                action: res.action,
                speak: cfg.voiceEnabled && cfg.voiceWhisperEnabled,
                kind: 'whisper',
                ts: Date.now(),
              });
            }
          });
        }
      }
    }
  }, 30_000);
  whisperTimer.unref?.();
  stopWhisperLoop = () => clearInterval(whisperTimer);

  const appIcon = nativeImage.createFromPath(join(paths.builtinAssetsDir, 'logo.png'));
  const notifyIconOption = appIcon.isEmpty() ? {} : { icon: appIcon };

  // 待办到期提醒循环 + 系统通知
  stopTodoReminders = startTodoReminderLoop({
    todoStore,
    configService,
    sleepService,
    onRemind: ({ petId, text, speak }) => {
      eventBus.broadcastSay({
        petId,
        text,
        speak,
        kind: 'todo',
        durationMs: 15_000,
        ts: Date.now(),
      });
    },
    onSystemNotify: (title, body) => {
      if (Notification.isSupported()) {
        new Notification({ title, body, ...notifyIconOption }).show();
      }
    },
    log: logger,
  });

  app.on('second-instance', () => {
    appWindows.openSettings();
  });

  app.on('before-quit', () => {
    stopWhisperLoop?.();
    stopTodoReminders?.();
    tray.destroy();
    petWindows.dispose();
    appWindows.dispose();
    void logger.flush();
    logger.dispose();
  });

  app.on('window-all-closed', () => {
    // 托盘常驻：关掉聊天/设置窗或隐藏全部宠物时不退出应用
  });
}
