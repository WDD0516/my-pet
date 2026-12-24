/**
 * 全应用共享的核心数据结构：配置、宠物包、动画、聊天、环境、语音。
 * @module my-pet/shared/types
 */
import type { Corner, NotePanelScale } from './constants.ts';
export type { Corner, NotePanelScale };

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 拖拽、抛掷与碰撞物理参数（与 shared/physics 同源）。 */
export interface PhysicsParams {
  gravity: number;
  restitution: number;
  groundFriction: number;
  ceilingBounce: boolean;
  throwPower: number;
  petCollision: boolean;
  hapticEnabled: boolean;
  tiltGravity: boolean;
  shakeThrow: boolean;
  dragSpring: boolean;
  flightTilt: boolean;
}
export type PhysicsConfig = PhysicsParams;

/** 单个动作项。 */
export interface AnimationItem {
  name: string;
  weight: number;
  noMirror?: boolean;
}

/** 一个动作分类组（含自主触发权重）。 */
export interface AnimationCategory {
  name: string;
  weight: number;
  actions: AnimationItem[];
}

/** 一套三段式睡觉姿势。 */
export interface SleepPose {
  start: string[];
  loop: string[];
  end: string[];
}

/** 单个移动动作项。 */
export interface MoveActionItem {
  name: string;
  weight: number;
  /** 视频开头保持原地的秒数（优先于 moves.startHoldSec）。 */
  startHoldSec?: number;
  /** 视频结尾保持原地的秒数（优先于 moves.endHoldSec）。 */
  endHoldSec?: number;
}

/** 移动动作与漫游步距配置。 */
export interface MovesConfig {
  speed?: number;
  minDist?: number;
  maxDist?: number;
  margin?: number;
  /** 移动动画开头保持原地的默认秒数。 */
  startHoldSec?: number;
  /** 移动动画结尾保持原地的默认秒数。 */
  endHoldSec?: number;
  actions: MoveActionItem[];
}

/** 自主决策权重（待机 / 漫游，与各分类 weight 同维度加权）。 */
export interface AnimationWeights {
  idle: number;
  move: number;
}

/** 一个宠物包的完整动画配置。 */
export interface AnimationsConfig {
  idle: string[];
  moves: MovesConfig;
  drag: string[];
  click: string[];
  collide: string[];
  say: string[];
  sleep: SleepPose[];
  categories: AnimationCategory[];
  weights: AnimationWeights;
}

/** 已安装的宠物包摘要与清单。 */
export interface PetPackManifest {
  id: string;
  name: string;
  source: 'user' | 'builtin';
  /** 宠物包目录绝对路径（仅供主进程或设置页展示）。 */
  rootDir: string;
  /** 头像文件自定义协议 URL。 */
  avatarUrl?: string;
  /** 新建宠物实例时的默认尺寸（px）。 */
  defaultSize?: number;
  /** 新建宠物实例时的默认停靠角落。 */
  defaultCorner?: Corner;
  whisperPrompt?: string;
  sleepRefuseTexts?: string[];
  sleepStartTexts?: string[];
  sleepEndTexts?: string[];
  /** 表情包名称（不含扩展名） → 说明文本。 */
  memes: Record<string, string>;
  /** 表情包实际文件名映射（键名 → 文件名）。 */
  memeFiles: Record<string, string>;
  animations: AnimationsConfig;
  animationCount: number;
  memeCount: number;
}

/** 单只宠物实例配置。 */
export interface PetInstanceConfig {
  id: string;
  name: string;
  packId: string;
  visible: boolean;
  size: number;
  corner: Corner;
  fixedEnabled: boolean;
  whisperEnabled: boolean;
  whisperPrompt?: string;
  /** 用户自定义头像（user 目录下文件名）或留空使用包默认头像。 */
  avatar?: string;
}

/** 模型选择对。 */
export interface ModelRef {
  provider: string;
  model: string;
}

/** 全局字体配置。 */
export interface FontConfig {
  family: string;
  size: number;
}

/** 周期刷新秒数。 */
export interface RefreshIntervals {
  whisper: number;
  sleepTalk: number;
}

/** 应用主配置（存储在 <dataRoot>/config.jsonc）。 */
export interface AppConfig {
  whisperPrompt: string;
  sleepRefuseTexts: string[];
  sleepStartTexts: string[];
  sleepEndTexts: string[];
  chatMemoryRounds: number;
  whisperModel: ModelRef;
  chatModel: ModelRef;
  whisperImageEnabled: boolean;
  chatImageEnabled: boolean;
  chatAnimationEnabled: boolean;
  chatImageLimit: number;
  voiceEnabled: boolean;
  voiceName: string;
  speechProvider: string;
  voiceVolume: number;
  voiceWhisperEnabled: boolean;
  voiceTodoEnabled: boolean;
  trayEnabled: boolean;
  clickSoundEnabled: boolean;
  nameTooltipEnabled: boolean;
  confineToScreen: boolean;
  environmentCity: string;
  notePanelScale: NotePanelScale;
  eventsRefreshSec: RefreshIntervals;
  font: FontConfig;
  physics: PhysicsConfig;
  pets: PetInstanceConfig[];
}

/** 合并了宠物包与全局设置后的运行时单宠视图（供桌宠渲染窗直接使用）。 */
export interface ResolvedPet {
  id: string;
  name: string;
  packId: string;
  visible: boolean;
  size: number;
  corner: Corner;
  fixedEnabled: boolean;
  whisperEnabled: boolean;
  whisperPrompt: string;
  avatarUrl: string;
  sleepRefuseTexts: string[];
  sleepStartTexts: string[];
  sleepEndTexts: string[];
  memes: Record<string, string>;
  memeFiles: Record<string, string>;
  chatImageEnabled: boolean;
  chatImageLimit: number;
  notePanelScale: NotePanelScale;
  animations: AnimationsConfig;
}

/** 聊天图片附件（用于 IPC 传输）。 */
export interface ChatImagePayload {
  mediaType: string;
  data: string;
}

/** 单条持久化的对话轮次。 */
export interface ChatTurn {
  ts: number;
  user: string;
  reply: string;
  /** 用户发图附件（pet-asset://user/attachments/...）。 */
  userImage?: string;
  /** 宠物回复配图（pet-asset://pack/.../memes/... 或 user/memes/...）。 */
  replyImage?: string;
  /** 宠物回复触发的动作名。 */
  action?: string;
  /** 区分主动对话与手动/自动碎碎念。 */
  kind?: 'chat' | 'whisper';
}

/** 主进程向渲染端推送的「说话」事件载荷。 */
export interface PetSayEvent {
  petId: string;
  text: string;
  imageUrl?: string;
  action?: string;
  durationMs?: number;
  speak?: boolean;
  kind: 'chat' | 'whisper' | 'todo' | 'sleep' | 'info';
  ts: number;
}

/** 主进程向渲染端推送的「睡眠状态」事件载荷。 */
export interface PetSleepEvent {
  petId: string;
  sleeping: boolean;
  text?: string;
  ts: number;
}

/** 天气与城市环境快照。 */
export interface EnvironmentSnapshot {
  city: string;
  cityEstimated: boolean;
  weatherText: string;
  temperatureC?: number;
  feelsLikeC?: number;
  humidity?: number;
  windSpeedKmh?: number;
  weatherCode?: number;
  updatedAt: number;
  error?: string;
}

/** 语音合成音色项。 */
export interface VoiceOption {
  id: string;
  name: string;
  tag?: string;
  provider: string;
}

/** 语音合成目录。 */
export interface VoiceCatalogView {
  readonly providers: readonly {
    readonly id: string;
    readonly name: string;
    readonly voices: readonly { readonly id: string; readonly name: string; readonly tag?: string }[];
  }[];
}

/** 语音识别服务商目录。 */
export interface HearProviderView {
  readonly providers: readonly { readonly id: string; readonly name: string }[];
}

/** AI 公共配置（脱敏，供设置窗展示）。 */
export interface AiPublicSettings {
  service: string;
  protocol: 'openai-compatible' | 'anthropic';
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyHint: string;
  hasDeepseekVoiceKey: boolean;
  deepseekVoiceKeyHint: string;
  services: Array<{
    id: string;
    label: string;
    protocol: 'openai-compatible' | 'anthropic';
    baseUrl?: string;
    defaultModel?: string;
  }>;
}
