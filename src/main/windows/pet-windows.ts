/**
 * 桌宠透明置顶小窗管理（Windows + macOS）：
 * - 每只可见宠物一个透明置顶小窗
 * - 点击穿透与光标兜底泵
 * - 跨窗碰撞站场广播
 * - 多屏热更新与配置热同步（syncPets，无需重启进程）
 * @module my-pet/main/windows/pet-windows
 */
import { BrowserWindow, nativeImage, screen, powerMonitor } from 'electron';
import { join } from 'node:path';

import type { ResolvedPet } from '../../shared/types.ts';
import { IPC } from '../ipc/channels.ts';
import {
  buildDeskGeometry,
  decideWindowIgnore,
  leavesBody,
  POINTER_POLL_MS,
  pointerZone,
  topmostLevel,
  type DeskGeometry,
  type InputRegions,
  type PointerZone,
  type WindowMargins,
} from './geometry.ts';

export interface PetFlightState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  bottomPad: number;
}

export interface PetWindowManager {
  readonly windows: Map<string, BrowserWindow>;
  readonly lastRequestedBounds: Map<number, string>;
  readonly winMargins: Map<number, WindowMargins>;
  readonly windowIgnore: Map<number, boolean>;
  readonly inputBusy: Map<number, boolean>;
  readonly inputRegions: Map<number, InputRegions>;
  readonly petStates: Map<string, PetFlightState>;
  syncPets(visiblePets: ResolvedPet[]): void;
  closeAll(): void;
  getWindow(petId: string): BrowserWindow | undefined;
  setWindowIgnore(win: BrowserWindow, ignore: boolean): void;
  updatePetState(petId: string, partial: Partial<PetFlightState>): void;
  broadcastPetStates(): void;
  geometry(): DeskGeometry;
  dispose(): void;
}

export function createPetWindowManager(deps: {
  appRoot: string;
  petScale: number;
  onLog: (msg: string) => void;
}): PetWindowManager {
  const { appRoot, petScale, onLog } = deps;
  const petHtmlPath = join(appRoot, 'dist', 'renderer', 'pet', 'index.html');
  const petPreloadPath = join(appRoot, 'dist', 'preload', 'pet-preload.cjs');
  const iconPath = join(appRoot, 'assets', 'logo.png');
  const appIcon = nativeImage.createFromPath(iconPath);
  const iconOption = appIcon.isEmpty() ? {} : { icon: appIcon };

  const windows = new Map<string, BrowserWindow>();
  const lastRequestedBounds = new Map<number, string>();
  const winMargins = new Map<number, WindowMargins>();
  const windowIgnore = new Map<number, boolean>();
  const inputBusy = new Map<number, boolean>();
  const inputRegions = new Map<number, InputRegions>();
  const offBodyMs = new Map<number, number>();
  const lastPointerZone = new Map<number, PointerZone>();
  const petStates = new Map<string, PetFlightState>();

  let petStateTimer: NodeJS.Timeout | null = null;
  let taskbarTimer: NodeJS.Timeout | null = null;
  let topmostTimer: NodeJS.Timeout | null = null;

  function deskGeometry(): DeskGeometry {
    return buildDeskGeometry(screen.getAllDisplays(), screen.getPrimaryDisplay().id, process.platform);
  }

  function reassertTopmost(win: BrowserWindow): void {
    if (process.platform !== 'win32' || win.isDestroyed() || !win.isVisible()) return;
    win.setAlwaysOnTop(false);
    win.setAlwaysOnTop(true, topmostLevel(process.platform), 1);
  }

  function reassertTopmostAll(): void {
    if (process.platform !== 'win32') return;
    const ordered = [...windows.values()].sort(
      (a, b) => Number(inputBusy.get(a.id) === true) - Number(inputBusy.get(b.id) === true),
    );
    for (const win of ordered) {
      if (!win.isDestroyed() && !win.isFocused()) reassertTopmost(win);
    }
  }

  function setWindowIgnore(win: BrowserWindow, ignore: boolean): void {
    if (win.isDestroyed()) return;
    windowIgnore.set(win.id, ignore);
    win.setIgnoreMouseEvents(ignore, { forward: true });
    if (!ignore) reassertTopmost(win);
  }

  function keepOffTaskbar(win: BrowserWindow): void {
    if (win.isDestroyed()) return;
    win.setSkipTaskbar(true);
    setTimeout(() => {
      if (!win.isDestroyed()) win.setSkipTaskbar(true);
    }, 0);
  }

  function broadcastPetStates(): void {
    if (petStateTimer !== null) {
      clearTimeout(petStateTimer);
      petStateTimer = null;
    }
    const states: Record<string, PetFlightState> = {};
    for (const [pid, s] of petStates) {
      states[pid] = { ...s };
    }
    for (const win of windows.values()) {
      if (!win.isDestroyed()) win.webContents.send(IPC.PET_FLIGHT_STATES, states);
    }
  }

  function updatePetState(petId: string, partial: Partial<PetFlightState>): void {
    const prev = petStates.get(petId) ?? { x: 0, y: 0, vx: 0, vy: 0, size: 0, bottomPad: 0 };
    const next: PetFlightState = { ...prev, ...partial };
    if (
      petStates.has(petId) &&
      next.x === prev.x &&
      next.y === prev.y &&
      next.vx === prev.vx &&
      next.vy === prev.vy &&
      next.size === prev.size &&
      next.bottomPad === prev.bottomPad
    ) {
      return;
    }
    petStates.set(petId, next);
    if (windows.size < 2 || petStateTimer !== null) return;
    petStateTimer = setTimeout(broadcastPetStates, 16);
    petStateTimer.unref?.();
  }

  function startPointerFallback(win: BrowserWindow): () => void {
    const timer = setInterval(() => {
      if (win.isDestroyed()) return;
      const bounds = win.getBounds();
      if (bounds.width < 8 || bounds.height < 8) return;
      const ignoring = windowIgnore.get(win.id) !== false;
      const busy = inputBusy.get(win.id) === true;
      const point = screen.getCursorScreenPoint();
      const margin = winMargins.get(win.id);
      const zone = pointerZone(bounds, point, margin);
      const prevZone = lastPointerZone.get(win.id);
      lastPointerZone.set(win.id, zone);
      if (!busy && leavesBody(prevZone, zone)) {
        win.webContents.send(IPC.PET_POINTER_LEFT);
      }
      const nextMs = !busy && zone === 'margin' ? (offBodyMs.get(win.id) ?? 0) + POINTER_POLL_MS : 0;
      offBodyMs.set(win.id, nextMs);
      const next = decideWindowIgnore(bounds, point, ignoring, busy, nextMs, inputRegions.get(win.id), margin);
      if (next !== ignoring) setWindowIgnore(win, next);
    }, POINTER_POLL_MS);
    return () => clearInterval(timer);
  }

  function petWindowSize(size: number): { width: number; height: number } {
    const height = (size * 9) / 16;
    const bottomPad = (size * (9 / 16) * (360 - 330)) / 360;
    const m = Math.round(size * 0.5);
    return { width: Math.round(size) + m * 2, height: Math.round(height + bottomPad) + m * 2 };
  }

  function createPetWindow(pet: ResolvedPet, geo: DeskGeometry): BrowserWindow {
    const initSize = petWindowSize(pet.size * petScale);
    const win = new BrowserWindow({
      ...initSize,
      x: geo.hull.x,
      y: geo.hull.y,
      show: false,
      useContentSize: true,
      enableLargerThanScreen: true,
      transparent: true,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      ...iconOption,
      resizable: false,
      hasShadow: false,
      focusable: true,
      paintWhenInitiallyHidden: false,
      webPreferences: {
        preload: petPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        spellcheck: false,
      },
    });

    win.setAlwaysOnTop(true, topmostLevel(process.platform), process.platform === 'win32' ? 1 : 0);
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.webContents.setBackgroundThrottling(false);
    win.webContents.on('context-menu', (e) => e.preventDefault());
    win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(petScale));
    setWindowIgnore(win, true);

    win.on('show', () => {
      keepOffTaskbar(win);
      reassertTopmost(win);
    });
    win.on('blur', () => reassertTopmost(win));
    win.once('ready-to-show', () => {
      keepOffTaskbar(win);
      win.showInactive();
    });
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (!win.isDestroyed() && !win.isVisible()) win.showInactive();
      }, 400);
    });

    const stopFallback = startPointerFallback(win);
    win.on('closed', () => {
      stopFallback();
      windows.delete(pet.id);
      petStates.delete(pet.id);
      broadcastPetStates();
      lastRequestedBounds.delete(win.id);
      winMargins.delete(win.id);
      windowIgnore.delete(win.id);
      inputBusy.delete(win.id);
      inputRegions.delete(win.id);
      offBodyMs.delete(win.id);
      lastPointerZone.delete(win.id);
    });

    const query: Record<string, string> = {
      petId: pet.id,
      scale: String(petScale),
      workAreaW: String(geo.hull.width),
      workAreaH: String(geo.hull.height),
      workAreaX: String(geo.hull.x),
      workAreaY: String(geo.hull.y),
      areas: JSON.stringify(geo.areas),
      workAreas: JSON.stringify(geo.workAreas),
      topInsetRatio: String(geo.topInsetRatio),
      panels: JSON.stringify(geo.panels),
      primaryIndex: String(geo.primaryIndex),
      scaleSeams: JSON.stringify(geo.scaleSeams),
    };

    void win.loadFile(petHtmlPath, { query }).catch((err) => {
      onLog(`桌宠窗口加载失败 (${pet.id}): ${err instanceof Error ? err.message : String(err)}`);
      if (!win.isDestroyed()) win.destroy();
    });

    return win;
  }

  function syncPets(visiblePets: ResolvedPet[]): void {
    const desiredIds = new Set(visiblePets.map((p) => p.id));
    for (const [id, win] of [...windows.entries()]) {
      if (!desiredIds.has(id)) {
        windows.delete(id);
        if (!win.isDestroyed()) win.destroy();
      }
    }
    const geo = deskGeometry();
    for (const pet of visiblePets) {
      const existing = windows.get(pet.id);
      if (!existing || existing.isDestroyed()) {
        windows.set(pet.id, createPetWindow(pet, geo));
      }
    }
    if (process.platform === 'win32' && !taskbarTimer && windows.size > 0) {
      taskbarTimer = setInterval(() => {
        for (const win of windows.values()) {
          if (!win.isDestroyed()) win.setSkipTaskbar(true);
        }
      }, 30_000);
      taskbarTimer.unref?.();
    }
    if (process.platform === 'win32' && !topmostTimer && windows.size > 0) {
      topmostTimer = setInterval(reassertTopmostAll, 1_000);
      topmostTimer.unref?.();
    }
  }

  // 多屏热插拔/分辨率变化推送
  let displayDebounce: NodeJS.Timeout | null = null;
  const pushDisplays = () => {
    if (displayDebounce) clearTimeout(displayDebounce);
    displayDebounce = setTimeout(() => {
      displayDebounce = null;
      const geo = deskGeometry();
      for (const win of windows.values()) {
        if (!win.isDestroyed()) win.webContents.send(IPC.PET_DISPLAYS, geo);
      }
    }, 150);
  };
  screen.on('display-added', pushDisplays);
  screen.on('display-removed', pushDisplays);
  screen.on('display-metrics-changed', pushDisplays);

  const reassertTaskbarAll = () => {
    for (const win of windows.values()) keepOffTaskbar(win);
    reassertTopmostAll();
  };
  powerMonitor.on('resume', reassertTaskbarAll);
  powerMonitor.on('unlock-screen', reassertTaskbarAll);

  function closeAll(): void {
    for (const win of windows.values()) {
      if (!win.isDestroyed()) win.destroy();
    }
    windows.clear();
    petStates.clear();
  }

  function dispose(): void {
    if (taskbarTimer) {
      clearInterval(taskbarTimer);
      taskbarTimer = null;
    }
    if (topmostTimer) {
      clearInterval(topmostTimer);
      topmostTimer = null;
    }
    if (displayDebounce) {
      clearTimeout(displayDebounce);
      displayDebounce = null;
    }
    if (petStateTimer) {
      clearTimeout(petStateTimer);
      petStateTimer = null;
    }
    screen.removeListener('display-added', pushDisplays);
    screen.removeListener('display-removed', pushDisplays);
    screen.removeListener('display-metrics-changed', pushDisplays);
    powerMonitor.removeListener('resume', reassertTaskbarAll);
    powerMonitor.removeListener('unlock-screen', reassertTaskbarAll);
    closeAll();
  }

  return {
    windows,
    lastRequestedBounds,
    winMargins,
    windowIgnore,
    inputBusy,
    inputRegions,
    petStates,
    syncPets,
    closeAll,
    getWindow: (petId) => windows.get(petId),
    setWindowIgnore,
    updatePetState,
    broadcastPetStates,
    geometry: deskGeometry,
    dispose,
  };
}
