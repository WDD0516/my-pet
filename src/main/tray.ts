/**
 * Windows + macOS 系统托盘：
 * - 打开聊天 / 打开设置
 * - 宠物显隐切换
 * - 退出
 * @module my-pet/main/tray
 */
import { Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron';
import { join } from 'node:path';

import type { ConfigService } from './config/service.ts';
import type { AppPaths } from './paths.ts';

export interface TrayManager {
  start(): void;
  refresh(): void;
  destroy(): void;
}

export function createTrayManager(deps: {
  paths: AppPaths;
  configService: ConfigService;
  onOpenChat: () => void;
  onOpenSettings: () => void;
  onTogglePetVisible: (petId: string, visible: boolean) => void;
  onQuit: () => void;
}): TrayManager {
  const { paths, configService, onOpenChat, onOpenSettings, onTogglePetVisible, onQuit } = deps;
  let tray: Tray | null = null;

  function loadIcon() {
    const file = join(paths.builtinAssetsDir, 'logo.png');
    let img = nativeImage.createFromPath(file);
    if (!img.isEmpty()) {
      img = img.resize({ width: 16, height: 16 });
      if (process.platform === 'darwin') img.setTemplateImage(true);
    }
    return img;
  }

  function buildMenu(): Menu {
    const pets = configService.getResolvedPets();
    const items: MenuItemConstructorOptions[] = [
      { label: '打开聊天', click: () => onOpenChat() },
      { label: '打开设置', click: () => onOpenSettings() },
    ];

    if (pets.length > 0) {
      items.push({ type: 'separator' });
      for (const pet of pets) {
        const name = pet.name || pet.id;
        items.push({
          label: pet.visible ? `隐藏 ${name}` : `显示 ${name}`,
          click: () => onTogglePetVisible(pet.id, !pet.visible),
        });
      }
    }

    items.push({ type: 'separator' }, { label: '退出 my-pet', click: () => onQuit() });

    return Menu.buildFromTemplate(items);
  }

  function start(): void {
    if (tray) return;
    const cfg = configService.getConfig();
    if (cfg.trayEnabled === false) return;
    tray = new Tray(loadIcon());
    tray.setToolTip('my-pet 桌面宠物');
    tray.setContextMenu(buildMenu());
    if (process.platform === 'win32') {
      tray.on('click', () => tray?.popUpContextMenu());
    }
  }

  function refresh(): void {
    if (!tray) return;
    tray.setContextMenu(buildMenu());
  }

  function destroy(): void {
    if (!tray) return;
    try {
      tray.destroy();
    } catch {
      /* ignore */
    }
    tray = null;
  }

  return { start, refresh, destroy };
}
