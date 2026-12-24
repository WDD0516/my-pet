/**
 * 原生应用双窗管理：独立「聊天窗」+ 独立「设置窗」。
 *
 * 两个窗口共用同一份 React SPA 构建产物（dist/renderer/app/index.html），通过 Hash 路由区分：
 *   - `#/chat`：紧凑型聊天窗（默认 440×660，支持窗口置顶、关闭即隐藏以毫秒级复现）
 *   - `#/settings`：完整设置窗（默认 900×660，管理宠物包导入、多宠、AI、语音与物理外观）
 * @module my-pet/main/windows/app-windows
 */
import { BrowserWindow, nativeImage } from 'electron';
import { join } from 'node:path';
import { IPC } from '../ipc/channels.ts';

export interface AppWindowManager {
  openChat(petId?: string): void;
  openSettings(tab?: string): void;
  setChatPinned(pinned: boolean): boolean;
  getChatWindow(): BrowserWindow | null;
  getSettingsWindow(): BrowserWindow | null;
  dispose(): void;
}

export function createAppWindowManager(deps: { appRoot: string }): AppWindowManager {
  const { appRoot } = deps;
  const appHtmlPath = join(appRoot, 'dist', 'renderer', 'app', 'index.html');
  const appPreloadPath = join(appRoot, 'dist', 'preload', 'app-preload.cjs');
  const iconPath = join(appRoot, 'assets', 'logo.png');
  const appIcon = nativeImage.createFromPath(iconPath);
  const iconOption = appIcon.isEmpty() ? {} : { icon: appIcon };

  let chatWin: BrowserWindow | null = null;
  let settingsWin: BrowserWindow | null = null;
  let quitting = false;
  let chatPinned = false;

  function ensureChatWindow(): BrowserWindow {
    if (chatWin && !chatWin.isDestroyed()) return chatWin;
    chatWin = new BrowserWindow({
      width: 440,
      height: 660,
      minWidth: 360,
      minHeight: 480,
      title: 'my-pet 聊天',
      ...iconOption,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#f8fafc',
      webPreferences: {
        preload: appPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    chatWin.on('close', (e) => {
      if (!quitting) {
        e.preventDefault();
        chatWin?.hide();
      }
    });
    chatWin.on('closed', () => {
      chatWin = null;
    });
    void chatWin.loadFile(appHtmlPath, { hash: '/chat' });
    return chatWin;
  }

  function ensureSettingsWindow(tab?: string): BrowserWindow {
    if (settingsWin && !settingsWin.isDestroyed()) return settingsWin;
    settingsWin = new BrowserWindow({
      width: 920,
      height: 660,
      minWidth: 740,
      minHeight: 520,
      title: 'my-pet 设置',
      ...iconOption,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#f8fafc',
      webPreferences: {
        preload: appPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    settingsWin.on('close', (e) => {
      if (!quitting) {
        e.preventDefault();
        settingsWin?.hide();
      }
    });
    settingsWin.on('closed', () => {
      settingsWin = null;
    });
    const hash = tab ? `/settings?tab=${encodeURIComponent(tab)}` : '/settings';
    void settingsWin.loadFile(appHtmlPath, { hash });
    return settingsWin;
  }

  function reveal(win: BrowserWindow): void {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  return {
    openChat(petId?: string) {
      const win = ensureChatWindow();
      const showAndSelect = () => {
        reveal(win);
        if (petId) win.webContents.send(IPC.EVENT_CHAT_SELECT_PET, petId);
      };
      if (win.webContents.isLoading()) {
        win.webContents.once('did-finish-load', showAndSelect);
      } else {
        showAndSelect();
      }
    },
    openSettings(tab?: string) {
      const win = ensureSettingsWindow(tab);
      const showNow = () => {
        if (tab) {
          void win.webContents.executeJavaScript(
            `window.location.hash = ${JSON.stringify(`/settings?tab=${encodeURIComponent(tab)}`)};`,
          );
        }
        reveal(win);
      };
      if (win.webContents.isLoading()) {
        win.webContents.once('did-finish-load', showNow);
      } else {
        showNow();
      }
    },
    setChatPinned(pinned: boolean) {
      chatPinned = Boolean(pinned);
      if (chatWin && !chatWin.isDestroyed()) {
        chatWin.setAlwaysOnTop(chatPinned, process.platform === 'darwin' ? 'floating' : 'normal');
      }
      return chatPinned;
    },
    getChatWindow: () => (chatWin && !chatWin.isDestroyed() ? chatWin : null),
    getSettingsWindow: () => (settingsWin && !settingsWin.isDestroyed() ? settingsWin : null),
    dispose() {
      quitting = true;
      if (chatWin && !chatWin.isDestroyed()) chatWin.destroy();
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.destroy();
      chatWin = null;
      settingsWin = null;
    },
  };
}
