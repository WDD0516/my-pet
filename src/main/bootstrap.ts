/**
 * my-pet Electron 主进程入口：
 * - 处理 Windows 主屏缩放探测子进程（避免与单实例锁冲突）
 * - 单实例锁
 * - Windows DWM 透明窗硬件加速/沙箱规避与 DPI 线性化
 * - macOS Dock 隐藏与跨屏布局参数
 * - 自定义协议 `pet-asset` 特权注册
 * @module my-pet/main/bootstrap
 */
import { app, protocol, screen, systemPreferences } from 'electron';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { APP_NAME } from '../shared/constants.ts';
import { registerAssetScheme } from './protocol.ts';
import { resolveForcedScale, resolvePetScale, shouldLinearize } from './windows/geometry.ts';
import { startMainApp } from './index.ts';

const DPI_PROBE_ENV = 'MY_PET_DPI_PROBE';
const DPI_MARK = 'my-pet-primary-scale:';
const IS_DPI_PROBE = process.env[DPI_PROBE_ENV] === '1';

// 必须在 whenReady 前注册自定义协议
registerAssetScheme(protocol);

process.title = APP_NAME;
app.setName(APP_NAME);
if (process.platform === 'win32') {
  app.setAppUserModelId('com.mypet.app');
}
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (process.platform === 'darwin') {
  systemPreferences.registerDefaults({ NSScreenLayoutAdjustOnWindowMove: false });
}

if (process.platform === 'win32') {
  app.disableHardwareAcceleration();
  if (process.env.MY_PET_GPU_SANDBOX !== '1') {
    app.commandLine.appendSwitch('disable-gpu-sandbox');
  }
}

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '..', '..');

/** 启动一次性短命探测子进程读取 Windows 主屏真实 scaleFactor。 */
function probeWindowsPrimaryScale(): number {
  try {
    const args = app.isPackaged ? [] : [appRoot];
    const out = execFileSync(process.execPath, args, {
      env: { ...process.env, [DPI_PROBE_ENV]: '1' },
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
    });
    const line = out.split(/\r?\n/).find((l) => l.startsWith(DPI_MARK));
    const parsed = line ? Number(line.slice(DPI_MARK.length).trim()) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

let petScale = 1;
if (!IS_DPI_PROBE && shouldLinearize({ platform: process.platform, forceDsf: process.env.MY_PET_FORCE_DSF })) {
  const primaryScale = probeWindowsPrimaryScale();
  const forcedScale = resolveForcedScale({ forceDsf: process.env.MY_PET_FORCE_DSF, primaryScale });
  if (forcedScale > 0) {
    app.commandLine.appendSwitch('force-device-scale-factor', String(forcedScale));
    petScale = resolvePetScale({ baseScale: 1, forcedScale, primaryScale });
  }
}

if (IS_DPI_PROBE) {
  void app.whenReady().then(() => {
    process.stdout.write(`${DPI_MARK}${screen.getPrimaryDisplay().scaleFactor}\n`);
    setTimeout(() => app.exit(0), 0);
  });
} else {
  const locked = app.requestSingleInstanceLock();
  if (!locked) {
    app.exit(0);
  } else {
    void startMainApp({ appRoot, petScale }).catch((error) => {
      console.error('[my-pet] 启动失败:', error);
      app.exit(1);
    });
  }
}
