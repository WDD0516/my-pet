/**
 * 宠物包（Pet Pack）标准校验、探测预览、导入与管理。
 *
 * 唯一标准目录结构：
 *   <pack>/
 *   ├── pack.json        # 必填：标准清单
 *   ├── avatar.<ext>     # 可选：头像（png / webp / jpg / jpeg）
 *   ├── webm/            # 必填：透明通道 .webm 动画文件
 *   └── memes/           # 可选：表情包图片（png / webp / jpg / jpeg / gif）
 * @module my-pet/main/packs
 */
import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, extname, join } from 'node:path';

import { clampPetSize } from '../../shared/config.ts';
import { CORNERS, packAssetUrl, type Corner } from '../../shared/constants.ts';
import type {
  AnimationCategory,
  AnimationItem,
  AnimationsConfig,
  MoveActionItem,
  PetPackManifest,
  SleepPose,
} from '../../shared/types.ts';

const VIDEO_EXT = '.webm';
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const AVATAR_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const DEFAULT_AVATARS = ['avatar.png', 'avatar.webp', 'avatar.jpg', 'avatar.jpeg'];
const MAX_AVATAR_PREVIEW_BYTES = 2 * 1024 * 1024;
const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

export interface PackImportPreview {
  sourceDir: string;
  suggestedId: string;
  name: string;
  exists: boolean;
  avatarDataUrl?: string;
  defaultSize?: number;
  defaultCorner?: Corner;
  hasWhisperPrompt: boolean;
  animationCount: number;
  memeCount: number;
  idleCount: number;
  moveCount: number;
  sleepCount: number;
  categoryCount: number;
}

interface ParsedPackSource {
  id: string;
  name: string;
  avatarFile?: string;
  defaultSize?: number;
  defaultCorner?: Corner;
  whisperPrompt?: string;
  sleepRefuseTexts?: string[];
  sleepStartTexts?: string[];
  sleepEndTexts?: string[];
  animations: AnimationsConfig;
  memes: Record<string, string>;
  memeFiles: Record<string, string>;
  videoFiles: Map<string, string>;
}

/** 把标识转成安全的 packId（保留字母/数字/短横线/下划线/中文，屏蔽路径穿越）。 */
export function sanitizePackId(rawName: string): string {
  const cleaned = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'pet-pack';
}

function isSafeFileName(name: string): boolean {
  return name.length > 0 && !name.includes('/') && !name.includes('\\') && name !== '.' && name !== '..';
}

function listWebmFiles(webmDir: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of readdirSync(webmDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (extname(entry.name).toLowerCase() !== VIDEO_EXT) continue;
    const base = basename(entry.name, extname(entry.name));
    if (base) map.set(base, entry.name);
  }
  return map;
}

function listMemeFiles(memesDir: string): Record<string, string> {
  const files: Record<string, string> = {};
  if (!existsSync(memesDir) || !statSync(memesDir).isDirectory()) return files;
  for (const entry of readdirSync(memesDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const ext = extname(entry.name).toLowerCase();
    if (!IMAGE_EXTS.has(ext)) continue;
    const key = basename(entry.name, ext);
    if (key) files[key] = entry.name;
  }
  return files;
}

function readOptionalStrings(value: unknown, field: string, errors: string[]): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    errors.push(`字段 ${field} 必须是字符串数组`);
    return undefined;
  }
  const out = value
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim());
  return out.length > 0 ? out : undefined;
}

function positiveNum(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function nonNegativeNum(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** 严格按唯一标准校验并解析宠物包目录。 */
function parseStandardPackDir(rootDir: string, fallbackId?: string): ParsedPackSource {
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    throw new Error('选择的路径不是有效目录');
  }

  const manifestPath = join(rootDir, 'pack.json');
  if (!existsSync(manifestPath) || !statSync(manifestPath).isFile()) {
    throw new Error('缺少必填清单文件 pack.json');
  }

  let raw: Record<string, unknown>;
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('根节点不是对象');
    }
    raw = parsed as Record<string, unknown>;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(`pack.json 解析失败：${msg}`);
  }

  const webmDir = join(rootDir, 'webm');
  if (!existsSync(webmDir) || !statSync(webmDir).isDirectory()) {
    throw new Error('缺少必填动画目录 webm/');
  }

  const videoFiles = listWebmFiles(webmDir);
  if (videoFiles.size === 0) {
    throw new Error('webm/ 目录内未找到任何 .webm 动画文件');
  }

  const errors: string[] = [];
  const missingVideos = new Set<string>();
  const checkVideo = (rawName: unknown, field: string): string | null => {
    if (typeof rawName !== 'string' || !rawName.trim()) {
      errors.push(`${field} 中存在无效动画名称`);
      return null;
    }
    const name = rawName.trim().replace(/\.webm$/i, '');
    if (!videoFiles.has(name)) {
      missingVideos.add(name);
      return null;
    }
    return name;
  };
  const parseVideoArray = (value: unknown, field: string): string[] => {
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
      errors.push(`字段 ${field} 必须是字符串数组`);
      return [];
    }
    const out: string[] = [];
    for (const item of value) {
      const n = checkVideo(item, field);
      if (n) out.push(n);
    }
    return out;
  };

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) errors.push('缺少必填字段 name');

  const idSource =
    typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : (fallbackId ?? basename(rootDir));
  const id = sanitizePackId(idSource);

  // 头像
  let avatarFile: string | undefined;
  if (raw.avatar !== undefined && raw.avatar !== '') {
    if (typeof raw.avatar !== 'string' || !isSafeFileName(raw.avatar.trim())) {
      errors.push('字段 avatar 必须是根目录下的有效图片文件名');
    } else {
      const candidate = raw.avatar.trim();
      const ext = extname(candidate).toLowerCase();
      if (!AVATAR_EXTS.has(ext)) {
        errors.push(`头像仅支持 png/webp/jpg 格式：${candidate}`);
      } else if (!existsSync(join(rootDir, candidate)) || !statSync(join(rootDir, candidate)).isFile()) {
        errors.push(`pack.json 指定的头像文件不存在：${candidate}`);
      } else {
        avatarFile = candidate;
      }
    }
  } else {
    avatarFile = DEFAULT_AVATARS.find(
      (f) => existsSync(join(rootDir, f)) && statSync(join(rootDir, f)).isFile(),
    );
  }

  // 默认尺寸与停靠角落
  let defaultSize: number | undefined;
  if (raw.defaultSize !== undefined) {
    const n = Number(raw.defaultSize);
    if (!Number.isFinite(n) || n <= 0) {
      errors.push('字段 defaultSize 必须是正数');
    } else {
      defaultSize = clampPetSize(n);
    }
  }

  let defaultCorner: Corner | undefined;
  if (raw.defaultCorner !== undefined) {
    if (typeof raw.defaultCorner !== 'string' || !(CORNERS as readonly string[]).includes(raw.defaultCorner)) {
      errors.push(`字段 defaultCorner 必须是 ${CORNERS.join(' / ')} 之一`);
    } else {
      defaultCorner = raw.defaultCorner as Corner;
    }
  }

  // animations
  if (!raw.animations || typeof raw.animations !== 'object' || Array.isArray(raw.animations)) {
    errors.push('缺少必填字段 animations');
  }
  const animRaw =
    raw.animations && typeof raw.animations === 'object' && !Array.isArray(raw.animations)
      ? (raw.animations as Record<string, unknown>)
      : {};

  const idle = parseVideoArray(animRaw.idle, 'animations.idle');
  if (idle.length === 0) {
    errors.push('animations.idle 至少需要 1 个存在于 webm/ 的动画');
  }

  const drag = parseVideoArray(animRaw.drag, 'animations.drag');
  const click = parseVideoArray(animRaw.click, 'animations.click');
  const collide = parseVideoArray(animRaw.collide, 'animations.collide');
  const say = parseVideoArray(animRaw.say, 'animations.say');

  // moves
  const moveActions: MoveActionItem[] = [];
  let moveSpeed: number | undefined;
  let moveMinDist: number | undefined;
  let moveMaxDist: number | undefined;
  let moveMargin: number | undefined;
  let moveStartHoldSec: number | undefined;
  let moveEndHoldSec: number | undefined;
  if (animRaw.moves !== undefined) {
    if (!animRaw.moves || typeof animRaw.moves !== 'object' || Array.isArray(animRaw.moves)) {
      errors.push('字段 animations.moves 必须是对象');
    } else {
      const m = animRaw.moves as Record<string, unknown>;
      moveSpeed = positiveNum(m.speed);
      moveMinDist = positiveNum(m.minDist);
      moveMaxDist = positiveNum(m.maxDist);
      moveMargin = nonNegativeNum(m.margin);
      moveStartHoldSec = nonNegativeNum(m.startHoldSec);
      moveEndHoldSec = nonNegativeNum(m.endHoldSec);
      if (m.actions !== undefined) {
        if (!Array.isArray(m.actions)) {
          errors.push('字段 animations.moves.actions 必须是数组');
        } else {
          for (const item of m.actions) {
            if (typeof item === 'string') {
              const n = checkVideo(item, 'animations.moves.actions');
              if (n) moveActions.push({ name: n, weight: 1 });
            } else if (item && typeof item === 'object' && !Array.isArray(item)) {
              const rec = item as Record<string, unknown>;
              const n = checkVideo(rec.name, 'animations.moves.actions');
              const w = positiveNum(rec.weight) ?? 1;
              const startHoldSec = nonNegativeNum(rec.startHoldSec);
              const endHoldSec = nonNegativeNum(rec.endHoldSec);
              if (n) {
                moveActions.push({
                  name: n,
                  weight: w,
                  ...(startHoldSec !== undefined ? { startHoldSec } : {}),
                  ...(endHoldSec !== undefined ? { endHoldSec } : {}),
                });
              }
            } else {
              errors.push('animations.moves.actions 中存在无效项');
            }
          }
        }
      }
    }
  }

  // sleep
  const sleep: SleepPose[] = [];
  if (animRaw.sleep !== undefined) {
    if (!Array.isArray(animRaw.sleep)) {
      errors.push('字段 animations.sleep 必须是数组');
    } else {
      animRaw.sleep.forEach((pose, idx) => {
        if (!pose || typeof pose !== 'object' || Array.isArray(pose)) {
          errors.push(`animations.sleep[${idx}] 必须是对象`);
          return;
        }
        const p = pose as Record<string, unknown>;
        const start = parseVideoArray(p.start, `animations.sleep[${idx}].start`);
        const loop = parseVideoArray(p.loop, `animations.sleep[${idx}].loop`);
        const end = parseVideoArray(p.end, `animations.sleep[${idx}].end`);
        if (loop.length === 0) {
          errors.push(`animations.sleep[${idx}].loop 至少需要 1 个动画`);
        } else {
          sleep.push({
            start: start.length > 0 ? start : loop,
            loop,
            end: end.length > 0 ? end : loop,
          });
        }
      });
    }
  }

  // categories
  const categories: AnimationCategory[] = [];
  if (animRaw.categories !== undefined) {
    if (!Array.isArray(animRaw.categories)) {
      errors.push('字段 animations.categories 必须是数组');
    } else {
      animRaw.categories.forEach((cat, idx) => {
        if (!cat || typeof cat !== 'object' || Array.isArray(cat)) {
          errors.push(`animations.categories[${idx}] 必须是对象`);
          return;
        }
        const c = cat as Record<string, unknown>;
        const catName = typeof c.name === 'string' ? c.name.trim() : '';
        if (!catName) {
          errors.push(`animations.categories[${idx}] 缺少 name`);
          return;
        }
        if (!Array.isArray(c.actions)) {
          errors.push(`animations.categories[${idx}].actions 必须是数组`);
          return;
        }
        const actions: AnimationItem[] = [];
        for (const entry of c.actions) {
          if (typeof entry === 'string') {
            const n = checkVideo(entry, `animations.categories[${idx}].actions`);
            if (n) actions.push({ name: n, weight: 1 });
          } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            const rec = entry as Record<string, unknown>;
            const n = checkVideo(rec.name, `animations.categories[${idx}].actions`);
            if (n) {
              actions.push({
                name: n,
                weight: positiveNum(rec.weight) ?? 1,
                ...(rec.noMirror === true ? { noMirror: true } : {}),
              });
            }
          } else {
            errors.push(`animations.categories[${idx}].actions 中存在无效项`);
          }
        }
        if (actions.length > 0) {
          categories.push({
            name: catName,
            weight: nonNegativeNum(c.weight) ?? 15,
            actions,
          });
        }
      });
    }
  }

  // weights
  let idleWeight = 70;
  let moveWeight = 15;
  if (animRaw.weights !== undefined) {
    if (!animRaw.weights || typeof animRaw.weights !== 'object' || Array.isArray(animRaw.weights)) {
      errors.push('字段 animations.weights 必须是对象');
    } else {
      const w = animRaw.weights as Record<string, unknown>;
      idleWeight = nonNegativeNum(w.idle) ?? idleWeight;
      moveWeight = nonNegativeNum(w.move) ?? moveWeight;
    }
  }

  // memes
  const memeFiles = listMemeFiles(join(rootDir, 'memes'));
  const memes: Record<string, string> = {};
  for (const key of Object.keys(memeFiles)) {
    memes[key] = key;
  }
  const missingMemes: string[] = [];
  if (raw.memes !== undefined) {
    if (!raw.memes || typeof raw.memes !== 'object' || Array.isArray(raw.memes)) {
      errors.push('字段 memes 必须是键值对象');
    } else {
      for (const [k, v] of Object.entries(raw.memes as Record<string, unknown>)) {
        if (!memeFiles[k]) {
          missingMemes.push(k);
        } else if (typeof v === 'string' && v.trim()) {
          memes[k] = v.trim();
        }
      }
    }
  }

  const sleepRefuseTexts = readOptionalStrings(raw.sleepRefuseTexts, 'sleepRefuseTexts', errors);
  const sleepStartTexts = readOptionalStrings(raw.sleepStartTexts, 'sleepStartTexts', errors);
  const sleepEndTexts = readOptionalStrings(raw.sleepEndTexts, 'sleepEndTexts', errors);

  if (missingVideos.size > 0) {
    errors.push(`以下动画在 webm/ 中不存在：${[...missingVideos].join('、')}`);
  }
  if (missingMemes.length > 0) {
    errors.push(`以下表情包在 memes/ 中不存在：${missingMemes.join('、')}`);
  }
  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }

  const animations: AnimationsConfig = {
    idle,
    moves: {
      ...(moveSpeed !== undefined ? { speed: moveSpeed } : {}),
      ...(moveMinDist !== undefined ? { minDist: moveMinDist } : {}),
      ...(moveMaxDist !== undefined ? { maxDist: moveMaxDist } : {}),
      ...(moveMargin !== undefined ? { margin: moveMargin } : {}),
      ...(moveStartHoldSec !== undefined ? { startHoldSec: moveStartHoldSec } : {}),
      ...(moveEndHoldSec !== undefined ? { endHoldSec: moveEndHoldSec } : {}),
      actions: moveActions,
    },
    drag,
    click,
    collide,
    say,
    sleep,
    categories,
    weights: { idle: idleWeight, move: moveWeight },
  };

  return {
    id,
    name,
    ...(avatarFile ? { avatarFile } : {}),
    ...(defaultSize !== undefined ? { defaultSize } : {}),
    ...(defaultCorner !== undefined ? { defaultCorner } : {}),
    ...(typeof raw.whisperPrompt === 'string' && raw.whisperPrompt.trim()
      ? { whisperPrompt: raw.whisperPrompt.trim() }
      : {}),
    ...(sleepRefuseTexts ? { sleepRefuseTexts } : {}),
    ...(sleepStartTexts ? { sleepStartTexts } : {}),
    ...(sleepEndTexts ? { sleepEndTexts } : {}),
    animations,
    memes,
    memeFiles,
    videoFiles,
  };
}

function toManifest(parsed: ParsedPackSource, packId: string, rootDir: string, source: 'user' | 'builtin'): PetPackManifest {
  return {
    id: packId,
    name: parsed.name,
    source,
    rootDir,
    ...(parsed.avatarFile ? { avatarUrl: packAssetUrl(packId, parsed.avatarFile) } : {}),
    ...(parsed.defaultSize !== undefined ? { defaultSize: parsed.defaultSize } : {}),
    ...(parsed.defaultCorner !== undefined ? { defaultCorner: parsed.defaultCorner } : {}),
    ...(parsed.whisperPrompt ? { whisperPrompt: parsed.whisperPrompt } : {}),
    ...(parsed.sleepRefuseTexts ? { sleepRefuseTexts: parsed.sleepRefuseTexts } : {}),
    ...(parsed.sleepStartTexts ? { sleepStartTexts: parsed.sleepStartTexts } : {}),
    ...(parsed.sleepEndTexts ? { sleepEndTexts: parsed.sleepEndTexts } : {}),
    memes: parsed.memes,
    memeFiles: parsed.memeFiles,
    animations: parsed.animations,
    animationCount: parsed.videoFiles.size,
    memeCount: Object.keys(parsed.memeFiles).length,
  };
}

function buildCanonicalPackJson(parsed: ParsedPackSource, packId: string, displayName: string): Record<string, unknown> {
  return {
    id: packId,
    name: displayName,
    ...(parsed.avatarFile ? { avatar: parsed.avatarFile } : {}),
    ...(parsed.defaultSize !== undefined ? { defaultSize: parsed.defaultSize } : {}),
    ...(parsed.defaultCorner !== undefined ? { defaultCorner: parsed.defaultCorner } : {}),
    ...(parsed.whisperPrompt ? { whisperPrompt: parsed.whisperPrompt } : {}),
    ...(parsed.sleepStartTexts ? { sleepStartTexts: parsed.sleepStartTexts } : {}),
    ...(parsed.sleepEndTexts ? { sleepEndTexts: parsed.sleepEndTexts } : {}),
    ...(parsed.sleepRefuseTexts ? { sleepRefuseTexts: parsed.sleepRefuseTexts } : {}),
    animations: {
      idle: parsed.animations.idle,
      drag: parsed.animations.drag,
      click: parsed.animations.click,
      collide: parsed.animations.collide,
      say: parsed.animations.say,
      moves: parsed.animations.moves,
      sleep: parsed.animations.sleep,
      categories: parsed.animations.categories.map((cat) => ({
        name: cat.name,
        weight: cat.weight,
        actions: cat.actions.map((a) =>
          a.weight === 1 && !a.noMirror
            ? a.name
            : { name: a.name, weight: a.weight, ...(a.noMirror ? { noMirror: true } : {}) },
        ),
      })),
      weights: parsed.animations.weights,
    },
    ...(Object.keys(parsed.memes).length > 0 ? { memes: parsed.memes } : {}),
  };
}

function readAvatarDataUrl(rootDir: string, avatarFile?: string): string | undefined {
  if (!avatarFile) return undefined;
  try {
    const abs = join(rootDir, avatarFile);
    const stat = statSync(abs);
    if (stat.size <= 0 || stat.size > MAX_AVATAR_PREVIEW_BYTES) return undefined;
    const mime = MIME_BY_EXT[extname(avatarFile).toLowerCase()];
    if (!mime) return undefined;
    return `data:${mime};base64,${readFileSync(abs).toString('base64')}`;
  } catch {
    return undefined;
  }
}

/** 仅校验与读取预览信息，不写入磁盘。 */
export function previewPackFromDirectory(opts: {
  sourceDir: string;
  userPacksDir: string;
}): PackImportPreview {
  const parsed = parseStandardPackDir(opts.sourceDir);
  const exists = existsSync(join(opts.userPacksDir, parsed.id));
  return {
    sourceDir: opts.sourceDir,
    suggestedId: parsed.id,
    name: parsed.name,
    exists,
    avatarDataUrl: readAvatarDataUrl(opts.sourceDir, parsed.avatarFile),
    defaultSize: parsed.defaultSize,
    defaultCorner: parsed.defaultCorner,
    hasWhisperPrompt: Boolean(parsed.whisperPrompt),
    animationCount: parsed.videoFiles.size,
    memeCount: Object.keys(parsed.memeFiles).length,
    idleCount: parsed.animations.idle.length,
    moveCount: parsed.animations.moves.actions.length,
    sleepCount: parsed.animations.sleep.length,
    categoryCount: parsed.animations.categories.length,
  };
}

/** 读取单个已安装的宠物包目录；不符合标准时返回 null。 */
export function loadPackFromDir(packId: string, rootDir: string, source: 'user' | 'builtin'): PetPackManifest | null {
  try {
    const parsed = parseStandardPackDir(rootDir, packId);
    return toManifest(parsed, packId, rootDir, source);
  } catch {
    return null;
  }
}

/** 列出全部可用宠物包（用户导入目录优先于内置目录）。 */
export function listInstalledPacks(opts: { userPacksDir: string; builtinPacksDir: string }): PetPackManifest[] {
  const map = new Map<string, PetPackManifest>();
  const scanRoot = (dir: string, source: 'user' | 'builtin') => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const pack = loadPackFromDir(entry.name, join(dir, entry.name), source);
      if (pack) map.set(pack.id, pack);
    }
  };
  scanRoot(opts.builtinPacksDir, 'builtin');
  scanRoot(opts.userPacksDir, 'user');
  return [...map.values()];
}

/**
 * 将标准宠物包目录拷贝导入到 `<userPacksDir>/<packId>/`。
 * 支持覆盖更新（overwrite: true）或自动编号另存为新包（overwrite: false）。
 */
export function importPackFromDirectory(opts: {
  sourceDir: string;
  userPacksDir: string;
  packId?: string;
  name?: string;
  overwrite?: boolean;
}): PetPackManifest {
  const parsed = parseStandardPackDir(opts.sourceDir);
  const displayName = opts.name?.trim() || parsed.name;
  const baseId = sanitizePackId(opts.packId?.trim() || parsed.id);

  mkdirSync(opts.userPacksDir, { recursive: true });
  let packId = baseId;
  if (!opts.overwrite) {
    let seq = 2;
    while (existsSync(join(opts.userPacksDir, packId))) {
      packId = `${baseId}-${seq++}`;
    }
  }

  const targetDir = join(opts.userPacksDir, packId);
  const stagingDir = join(opts.userPacksDir, `.import-${randomUUID()}`);
  try {
    const stagingWebmDir = join(stagingDir, 'webm');
    mkdirSync(stagingWebmDir, { recursive: true });

    for (const fileName of parsed.videoFiles.values()) {
      copyFileSync(join(opts.sourceDir, 'webm', fileName), join(stagingWebmDir, fileName));
    }

    const memeFileNames = Object.values(parsed.memeFiles);
    if (memeFileNames.length > 0) {
      const stagingMemesDir = join(stagingDir, 'memes');
      mkdirSync(stagingMemesDir, { recursive: true });
      for (const fileName of memeFileNames) {
        copyFileSync(join(opts.sourceDir, 'memes', fileName), join(stagingMemesDir, fileName));
      }
    }

    if (parsed.avatarFile) {
      copyFileSync(join(opts.sourceDir, parsed.avatarFile), join(stagingDir, parsed.avatarFile));
    }

    const canonical = buildCanonicalPackJson(parsed, packId, displayName);
    writeFileSync(join(stagingDir, 'pack.json'), JSON.stringify(canonical, null, 2) + '\n', 'utf8');

    if (existsSync(targetDir)) {
      rmSync(targetDir, { recursive: true, force: true });
    }
    renameSync(stagingDir, targetDir);
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }

  const loaded = loadPackFromDir(packId, targetDir, 'user');
  if (!loaded) throw new Error('宠物包导入后校验失败');
  return loaded;
}

/** 删除一个用户导入的宠物包。 */
export function removeUserPack(userPacksDir: string, packId: string): boolean {
  const safeId = sanitizePackId(packId);
  if (safeId !== packId) return false;
  const target = join(userPacksDir, packId);
  if (!existsSync(target)) return false;
  rmSync(target, { recursive: true, force: true });
  return true;
}
