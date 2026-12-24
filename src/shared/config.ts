/**
 * 共享配置默认值与辅助函数。
 * @module my-pet/shared/config
 */
import { CORNERS, DEFAULT_PET_SIZE, MAX_PET_SIZE, MIN_PET_SIZE, type Corner } from './constants.ts';
import { DEFAULT_PHYSICS } from './physics.ts';
import { DEFAULT_FONT } from './fonts.ts';
import type { AppConfig, PetInstanceConfig } from './types.ts';

export const DEFAULT_SLEEP_REFUSE_TEXTS = [
  '我在睡觉，别烦我……',
  '唔……让我再睡一会儿。',
  '呼……呼……（装作没听见）',
];

export const DEFAULT_SLEEP_START_TEXTS = ['好困……我先睡一会儿。', '那我去睡啦，晚安。'];
export const DEFAULT_SLEEP_END_TEXTS = ['唔……我醒了。', '睡饱啦！'];

export const DEFAULT_WHISPER_PROMPT =
  '你是主人桌面上的小伙伴，会时不时碎碎念一句。说话自然随意、简短亲切（20字以内），说人话不啰嗦，不要解释自己，不要提你是AI。';

export function createDefaultAppConfig(): AppConfig {
  return {
    whisperPrompt: DEFAULT_WHISPER_PROMPT,
    sleepRefuseTexts: [...DEFAULT_SLEEP_REFUSE_TEXTS],
    sleepStartTexts: [...DEFAULT_SLEEP_START_TEXTS],
    sleepEndTexts: [...DEFAULT_SLEEP_END_TEXTS],
    chatMemoryRounds: 10,
    whisperModel: { provider: '', model: '' },
    chatModel: { provider: '', model: '' },
    whisperImageEnabled: true,
    chatImageEnabled: true,
    chatAnimationEnabled: true,
    chatImageLimit: 20,
    voiceEnabled: false,
    voiceName: 'edge/zh-CN-XiaoyiNeural',
    speechProvider: 'deepseek',
    voiceVolume: 1,
    voiceWhisperEnabled: false,
    voiceTodoEnabled: false,
    trayEnabled: true,
    clickSoundEnabled: false,
    nameTooltipEnabled: true,
    confineToScreen: false,
    environmentCity: '',
    notePanelScale: 'standard',
    eventsRefreshSec: {
      whisper: 300,
      sleepTalk: 600,
    },
    font: { ...DEFAULT_FONT },
    physics: { ...DEFAULT_PHYSICS },
    pets: [],
  };
}

/** 解析宠物可见状态。 */
export function resolvePetVisible(raw: Record<string, unknown>): boolean {
  if (typeof raw.visible === 'boolean') return raw.visible;
  if (typeof raw.display === 'string') {
    return raw.display === 'desktop' || raw.display === 'both';
  }
  return true;
}

export function clampPetSize(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_PET_SIZE;
  return Math.max(MIN_PET_SIZE, Math.min(MAX_PET_SIZE, Math.round(num)));
}

export function normalizeCorner(value: unknown): Corner {
  if (typeof value === 'string' && (CORNERS as readonly string[]).includes(value)) {
    return value as Corner;
  }
  return 'bottom-right';
}

export function normalizePetInstance(raw: unknown, fallbackIndex = 0): PetInstanceConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `pet-${fallbackIndex + 1}`;
  const packId = typeof obj.packId === 'string' && obj.packId.trim() ? obj.packId.trim() : '';
  if (!packId) return null;
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : id;
  return {
    id,
    name,
    packId,
    visible: resolvePetVisible(obj),
    size: clampPetSize(obj.size),
    corner: normalizeCorner(obj.corner),
    fixedEnabled: obj.fixedEnabled === true,
    whisperEnabled: obj.whisperEnabled !== false,
    ...(typeof obj.whisperPrompt === 'string' && obj.whisperPrompt.trim()
      ? { whisperPrompt: obj.whisperPrompt.trim() }
      : {}),
    ...(typeof obj.avatar === 'string' && obj.avatar.trim() ? { avatar: obj.avatar.trim() } : {}),
  };
}
