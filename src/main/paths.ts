/**
 * 应用路径与数据根目录解析。
 *
 * 默认落在系统标准 userData 目录（%APPDATA%/my-pet 或 ~/Library/Application Support/my-pet）；
 * 当程序同级 `data/.portable` 标记文件存在时，切换为便携模式，全部读写落在 `<programRoot>/data/`。
 * @module my-pet/main/paths
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface AppPaths {
  /** 包/asar 根目录（包含 dist/ 与 assets/）。 */
  readonly appRoot: string;
  /** 程序所在目录（打包后为 exe 所在目录，开发态为仓库根）。 */
  readonly programRoot: string;
  /** 应用内置通用 UI 资源目录（assets/）。 */
  readonly builtinAssetsDir: string;
  /** 应用内置可选宠物包目录（assets/packs/，默认空且被 .gitignore 忽略）。 */
  readonly builtinPacksDir: string;
  /** 便携模式数据目录（<programRoot>/data）。 */
  readonly portableDir: string;
  /** 便携模式标记文件（<programRoot>/data/.portable）。 */
  readonly portableMarker: string;
  /** 当前是否启用便携模式。 */
  readonly isPortable: boolean;
  /** 当前生效的数据根目录。 */
  readonly dataRoot: string;
  /** 用户配置文件（JSONC）。 */
  readonly configFile: string;
  /** AI 服务与密钥配置文件。 */
  readonly aiConfigFile: string;
  /** 对话历史持久化文件。 */
  readonly memoryFile: string;
  /** 待办清单持久化文件。 */
  readonly todosFile: string;
  /** Markdown 笔记持久化文件。 */
  readonly notesFile: string;
  /** 用户导入的宠物包目录。 */
  readonly packsDir: string;
  /** 自定义头像目录。 */
  readonly avatarsDir: string;
  /** 对话上传的图片附件目录。 */
  readonly attachmentsDir: string;
  /** 全局自定义表情包目录。 */
  readonly memesDir: string;
  /** 语音合成音频缓存目录。 */
  readonly ttsCacheDir: string;
  /** 应用日志文件。 */
  readonly logFile: string;
}

export function createAppPaths(opts: { appRoot: string; programRoot: string; userDataDir: string }): AppPaths {
  const portableDir = join(opts.programRoot, 'data');
  const portableMarker = join(portableDir, '.portable');
  const isPortable = existsSync(portableMarker);
  const dataRoot = isPortable ? portableDir : opts.userDataDir;
  const rawBuiltinPacksDir = join(opts.appRoot, 'assets', 'packs');
  const unpackedBuiltinPacksDir = rawBuiltinPacksDir.replace(
    /(^|[\\/])app\.asar([\\/]|$)/,
    '$1app.asar.unpacked$2',
  );
  const builtinPacksDir =
    unpackedBuiltinPacksDir !== rawBuiltinPacksDir && existsSync(unpackedBuiltinPacksDir)
      ? unpackedBuiltinPacksDir
      : rawBuiltinPacksDir;

  return {
    appRoot: opts.appRoot,
    programRoot: opts.programRoot,
    builtinAssetsDir: join(opts.appRoot, 'assets'),
    builtinPacksDir,
    portableDir,
    portableMarker,
    isPortable,
    dataRoot,
    configFile: join(dataRoot, 'config.jsonc'),
    aiConfigFile: join(dataRoot, 'ai-settings.json'),
    memoryFile: join(dataRoot, 'memory.json'),
    todosFile: join(dataRoot, 'todos.json'),
    notesFile: join(dataRoot, 'notes.json'),
    packsDir: join(dataRoot, 'packs'),
    avatarsDir: join(dataRoot, 'avatars'),
    attachmentsDir: join(dataRoot, 'attachments'),
    memesDir: join(dataRoot, 'memes'),
    ttsCacheDir: join(dataRoot, 'voice-cache'),
    logFile: join(dataRoot, 'logs.txt'),
  };
}

/** 确保基础数据目录已存在。 */
export function ensureDataDirs(paths: AppPaths): void {
  for (const dir of [
    paths.dataRoot,
    paths.packsDir,
    paths.avatarsDir,
    paths.attachmentsDir,
    paths.memesDir,
    paths.ttsCacheDir,
  ]) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  }
}

/** 切换便携模式标记（只增删 `.portable`，不动现有数据）。 */
export function setPortableMode(paths: AppPaths, enabled: boolean): boolean {
  if (enabled) {
    mkdirSync(paths.portableDir, { recursive: true });
    writeFileSync(paths.portableMarker, '', 'utf8');
    return true;
  }
  rmSync(paths.portableMarker, { force: true });
  return false;
}
