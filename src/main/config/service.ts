/**
 * 应用配置服务：读取默认配置 + 用户配置，结合已安装宠物包生成运行时宠物列表，支持原子落盘与头像上传。
 * @module my-pet/main/config/service
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

import {
  createDefaultAppConfig,
  normalizeCorner,
  normalizePetInstance,
  clampPetSize,
} from '../../shared/config.ts';
import {
  builtinAssetUrl,
  NOTE_PANEL_SCALES,
  userAssetUrl,
  type NotePanelScale,
} from '../../shared/constants.ts';
import { DEFAULT_FONT } from '../../shared/fonts.ts';
import { DEFAULT_PHYSICS } from '../../shared/physics.ts';
import type {
  AppConfig,
  PetInstanceConfig,
  PetPackManifest,
  PhysicsConfig,
  ResolvedPet,
} from '../../shared/types.ts';
import type { AppPaths } from '../paths.ts';
import { listInstalledPacks } from '../packs/index.ts';
import { stripJsonComments } from './jsonc-strip.ts';

function readJsoncFile(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    const raw = readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(stripJsonComments(raw)) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* 损坏文件交由默认值兜底 */
  }
  return null;
}

function mergePhysics(base: PhysicsConfig, raw: unknown): PhysicsConfig {
  if (!raw || typeof raw !== 'object') return { ...base };
  const obj = raw as Record<string, unknown>;
  const num = (key: 'gravity' | 'restitution' | 'groundFriction' | 'throwPower'): number => {
    const v = Number(obj[key]);
    return Number.isFinite(v) ? v : base[key];
  };
  const bool = (
    key: 'ceilingBounce' | 'petCollision' | 'hapticEnabled' | 'tiltGravity' | 'shakeThrow' | 'dragSpring' | 'flightTilt',
  ): boolean => (typeof obj[key] === 'boolean' ? (obj[key] as boolean) : base[key]);
  return {
    gravity: num('gravity'),
    restitution: num('restitution'),
    groundFriction: num('groundFriction'),
    ceilingBounce: bool('ceilingBounce'),
    throwPower: num('throwPower'),
    petCollision: bool('petCollision'),
    hapticEnabled: bool('hapticEnabled'),
    tiltGravity: bool('tiltGravity'),
    shakeThrow: bool('shakeThrow'),
    dragSpring: bool('dragSpring'),
    flightTilt: bool('flightTilt'),
  };
}

function mergeAppConfig(defaults: AppConfig, raw: Record<string, unknown> | null): AppConfig {
  if (!raw) return defaults;
  const str = (key: string, fb: string): string => (typeof raw[key] === 'string' ? (raw[key] as string) : fb);
  const bool = (key: string, fb: boolean): boolean => (typeof raw[key] === 'boolean' ? (raw[key] as boolean) : fb);
  const num = (key: string, fb: number, min: number, max: number): number => {
    const v = Number(raw[key]);
    return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fb;
  };
  const strArr = (key: string, fb: string[]): string[] => {
    const v = raw[key];
    if (!Array.isArray(v)) return [...fb];
    const filtered = v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
    return filtered.length > 0 ? filtered : [...fb];
  };
  const modelRef = (key: string, fb: { provider: string; model: string }) => {
    const v = raw[key];
    if (!v || typeof v !== 'object') return { ...fb };
    const r = v as Record<string, unknown>;
    return {
      provider: typeof r.provider === 'string' ? r.provider : fb.provider,
      model: typeof r.model === 'string' ? r.model : fb.model,
    };
  };

  const fontRaw = raw.font && typeof raw.font === 'object' ? (raw.font as Record<string, unknown>) : {};
  const font = {
    family: typeof fontRaw.family === 'string' && fontRaw.family.trim() ? fontRaw.family.trim() : defaults.font.family,
    size: Number.isFinite(Number(fontRaw.size))
      ? Math.max(10, Math.min(28, Math.round(Number(fontRaw.size))))
      : defaults.font.size,
  };

  const refreshRaw =
    raw.eventsRefreshSec && typeof raw.eventsRefreshSec === 'object'
      ? (raw.eventsRefreshSec as Record<string, unknown>)
      : {};
  const eventsRefreshSec = {
    whisper: Number.isFinite(Number(refreshRaw.whisper))
      ? Math.max(15, Math.min(86400, Math.round(Number(refreshRaw.whisper))))
      : defaults.eventsRefreshSec.whisper,
    sleepTalk: Number.isFinite(Number(refreshRaw.sleepTalk))
      ? Math.max(30, Math.min(86400, Math.round(Number(refreshRaw.sleepTalk))))
      : defaults.eventsRefreshSec.sleepTalk,
  };

  const noteScaleRaw = raw.notePanelScale;
  const notePanelScale: NotePanelScale =
    typeof noteScaleRaw === 'string' && (NOTE_PANEL_SCALES as readonly string[]).includes(noteScaleRaw)
      ? (noteScaleRaw as NotePanelScale)
      : defaults.notePanelScale;

  const pets: PetInstanceConfig[] = Array.isArray(raw.pets)
    ? raw.pets
        .map((item, idx) => normalizePetInstance(item, idx))
        .filter((item): item is PetInstanceConfig => item !== null)
    : defaults.pets.map((pet) => ({ ...pet }));

  return {
    whisperPrompt: str('whisperPrompt', defaults.whisperPrompt),
    sleepRefuseTexts: strArr('sleepRefuseTexts', defaults.sleepRefuseTexts),
    sleepStartTexts: strArr('sleepStartTexts', defaults.sleepStartTexts),
    sleepEndTexts: strArr('sleepEndTexts', defaults.sleepEndTexts),
    chatMemoryRounds: Math.round(num('chatMemoryRounds', defaults.chatMemoryRounds, 0, 100)),
    whisperModel: modelRef('whisperModel', defaults.whisperModel),
    chatModel: modelRef('chatModel', defaults.chatModel),
    whisperImageEnabled: bool('whisperImageEnabled', defaults.whisperImageEnabled),
    chatImageEnabled: bool('chatImageEnabled', defaults.chatImageEnabled),
    chatAnimationEnabled: bool('chatAnimationEnabled', defaults.chatAnimationEnabled),
    chatImageLimit: Math.round(num('chatImageLimit', defaults.chatImageLimit, 0, 200)),
    voiceEnabled: bool('voiceEnabled', defaults.voiceEnabled),
    voiceName: str('voiceName', defaults.voiceName),
    speechProvider: str('speechProvider', defaults.speechProvider),
    voiceVolume: num('voiceVolume', defaults.voiceVolume, 0, 1),
    voiceWhisperEnabled: bool('voiceWhisperEnabled', defaults.voiceWhisperEnabled),
    voiceTodoEnabled: bool('voiceTodoEnabled', defaults.voiceTodoEnabled),
    trayEnabled: bool('trayEnabled', defaults.trayEnabled),
    clickSoundEnabled: bool('clickSoundEnabled', defaults.clickSoundEnabled),
    nameTooltipEnabled: bool('nameTooltipEnabled', defaults.nameTooltipEnabled),
    confineToScreen: bool('confineToScreen', defaults.confineToScreen),
    environmentCity: str('environmentCity', defaults.environmentCity).trim(),
    notePanelScale,
    eventsRefreshSec,
    font,
    physics: mergePhysics(defaults.physics, raw.physics),
    pets,
  };
}

export interface ConfigService {
  getConfig(): AppConfig;
  getPacks(): PetPackManifest[];
  getResolvedPets(): ResolvedPet[];
  getVisiblePets(): ResolvedPet[];
  findPet(petId: string): ResolvedPet | undefined;
  saveConfig(patch: Partial<AppConfig>): AppConfig;
  setPetVisible(petId: string, visible: boolean): AppConfig;
  createPetForPack(pack: PetPackManifest, name?: string): { config: AppConfig; pet: PetInstanceConfig };
  removePetsByPack(packId: string): AppConfig;
  saveAvatar(petId: string, dataUrlOrBase64: string): string;
}

export function createConfigService(paths: AppPaths): ConfigService {
  const defaultConfigFile = join(paths.builtinAssetsDir, 'config.jsonc');

  function readBaseConfig(): AppConfig {
    const codeDefaults = createDefaultAppConfig();
    const builtinRaw = readJsoncFile(defaultConfigFile);
    return mergeAppConfig(codeDefaults, builtinRaw);
  }

  function getConfig(): AppConfig {
    const base = readBaseConfig();
    const userRaw = readJsoncFile(paths.configFile);
    return mergeAppConfig(base, userRaw);
  }

  function getPacks(): PetPackManifest[] {
    return listInstalledPacks({
      userPacksDir: paths.packsDir,
      builtinPacksDir: paths.builtinPacksDir,
    });
  }

  function writeConfigAtomic(config: AppConfig): void {
    mkdirSync(dirname(paths.configFile), { recursive: true });
    const tmp = `${paths.configFile}.${randomUUID()}.tmp`;
    writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n', 'utf8');
    renameSync(tmp, paths.configFile);
  }

  function getResolvedPets(): ResolvedPet[] {
    const config = getConfig();
    const packs = new Map(getPacks().map((p) => [p.id, p]));
    const resolved: ResolvedPet[] = [];
    for (const pet of config.pets) {
      const pack = packs.get(pet.packId);
      if (!pack) continue;
      const avatarUrl = pet.avatar
        ? userAssetUrl(`avatars/${pet.avatar}`)
        : (pack.avatarUrl ?? builtinAssetUrl('logo.png'));
      resolved.push({
        id: pet.id,
        name: pet.name,
        packId: pet.packId,
        visible: pet.visible,
        size: clampPetSize(pet.size),
        corner: normalizeCorner(pet.corner),
        fixedEnabled: pet.fixedEnabled,
        whisperEnabled: pet.whisperEnabled,
        whisperPrompt: pet.whisperPrompt?.trim() || pack.whisperPrompt?.trim() || config.whisperPrompt,
        avatarUrl,
        sleepRefuseTexts: pack.sleepRefuseTexts?.length ? pack.sleepRefuseTexts : config.sleepRefuseTexts,
        sleepStartTexts: pack.sleepStartTexts?.length ? pack.sleepStartTexts : config.sleepStartTexts,
        sleepEndTexts: pack.sleepEndTexts?.length ? pack.sleepEndTexts : config.sleepEndTexts,
        memes: pack.memes,
        memeFiles: pack.memeFiles,
        chatImageEnabled: config.chatImageEnabled,
        chatImageLimit: config.chatImageLimit,
        notePanelScale: config.notePanelScale,
        animations: pack.animations,
      });
    }
    return resolved;
  }

  function saveConfig(patch: Partial<AppConfig>): AppConfig {
    const current = getConfig();
    const merged = mergeAppConfig(current, patch as Record<string, unknown>);
    writeConfigAtomic(merged);
    return merged;
  }

  function setPetVisible(petId: string, visible: boolean): AppConfig {
    const current = getConfig();
    const pets = current.pets.map((p) => (p.id === petId ? { ...p, visible } : p));
    return saveConfig({ pets });
  }

  function createPetForPack(pack: PetPackManifest, name?: string): { config: AppConfig; pet: PetInstanceConfig } {
    const current = getConfig();
    const existingIds = new Set(current.pets.map((p) => p.id));
    let id = pack.id;
    let seq = 2;
    while (existingIds.has(id)) {
      id = `${pack.id}-${seq++}`;
    }
    const pet: PetInstanceConfig = {
      id,
      name: name?.trim() || pack.name,
      packId: pack.id,
      visible: true,
      size: clampPetSize(pack.defaultSize ?? 320),
      corner: normalizeCorner(pack.defaultCorner ?? 'bottom-right'),
      fixedEnabled: false,
      whisperEnabled: true,
    };
    const next = saveConfig({ pets: [...current.pets, pet] });
    return { config: next, pet };
  }

  function removePetsByPack(packId: string): AppConfig {
    const current = getConfig();
    const pets = current.pets.filter((p) => p.packId !== packId);
    return saveConfig({ pets });
  }

  function saveAvatar(petId: string, dataUrlOrBase64: string): string {
    const match = dataUrlOrBase64.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
    const ext = match ? (match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase()) : 'png';
    const b64 = match ? match[2] : dataUrlOrBase64;
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 0 || buf.length > 4 * 1024 * 1024) {
      throw new Error('头像图片无效或超过 4MB 上限');
    }
    mkdirSync(paths.avatarsDir, { recursive: true });
    const safeId = petId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'pet';
    const fileName = `${safeId}-${Date.now()}.${ext}`;
    writeFileSync(join(paths.avatarsDir, fileName), buf);
    const current = getConfig();
    const pets = current.pets.map((p) => (p.id === petId ? { ...p, avatar: fileName } : p));
    saveConfig({ pets });
    return userAssetUrl(`avatars/${fileName}`);
  }

  return {
    getConfig,
    getPacks,
    getResolvedPets,
    getVisiblePets: () => getResolvedPets().filter((p) => p.visible),
    findPet: (petId) => getResolvedPets().find((p) => p.id === petId),
    saveConfig,
    setPetVisible,
    createPetForPack,
    removePetsByPack,
    saveAvatar,
  };
}

export { DEFAULT_FONT, DEFAULT_PHYSICS };
