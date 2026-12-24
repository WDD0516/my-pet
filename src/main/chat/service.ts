/**
 * 对话、碎碎念、梦话与本地记忆服务。
 * @module my-pet/main/chat/service
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { packAssetUrl, userAssetUrl } from '../../shared/constants.ts';
import type { ChatImagePayload, ChatTurn, ResolvedPet } from '../../shared/types.ts';
import type { AiService, LlmMessage } from '../ai/service.ts';
import type { ConfigService } from '../config/service.ts';
import type { EnvironmentService } from '../environment/service.ts';
import type { AppPaths } from '../paths.ts';
import { timeContextOf } from './time-context/context.ts';

interface MemoryFileData {
  version: 1;
  activePetId: string;
  pets: Record<string, ChatTurn[]>;
}

const MAX_INPUT_CHARS = 2000;
const MAX_STORED_TURNS_PER_PET = 500;

export interface ChatSendResult {
  ok: true;
  turn: ChatTurn;
}
export interface ChatFailResult {
  ok: false;
  reason: 'provider-missing' | 'generate-error' | 'bad-request' | 'pet-missing';
  message: string;
}

export interface ChatService {
  getActivePetId(): string;
  setActivePetId(petId: string): void;
  getHistory(petId: string): ChatTurn[];
  deleteTurns(petId: string, timestamps: number[]): ChatTurn[];
  clearHistory(petId?: string): void;
  sendChat(opts: {
    petId: string;
    text: string;
    attachment?: ChatImagePayload;
  }): Promise<ChatSendResult | ChatFailResult>;
  generateWhisper(opts: {
    petId: string;
    forcedMemeKey?: string;
    isSleepTalk?: boolean;
  }): Promise<
    | { ok: true; text: string; imageUrl?: string; action?: string }
    | { ok: false; reason: string; message: string }
  >;
}

function readMemoryFile(filePath: string): MemoryFileData {
  if (!existsSync(filePath)) {
    return { version: 1, activePetId: '', pets: {} };
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<MemoryFileData>;
    const pets: Record<string, ChatTurn[]> = {};
    if (raw.pets && typeof raw.pets === 'object') {
      for (const [id, list] of Object.entries(raw.pets)) {
        if (Array.isArray(list)) {
          pets[id] = list.filter(
            (t): t is ChatTurn =>
              Boolean(t) &&
              typeof t.ts === 'number' &&
              typeof t.user === 'string' &&
              typeof t.reply === 'string',
          );
        }
      }
    }
    return {
      version: 1,
      activePetId: typeof raw.activePetId === 'string' ? raw.activePetId : '',
      pets,
    };
  } catch {
    return { version: 1, activePetId: '', pets: {} };
  }
}

function writeMemoryAtomic(filePath: string, data: MemoryFileData): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  renameSync(tmp, filePath);
}

function collectActionNames(pet: ResolvedPet): string[] {
  const names = new Set<string>();
  for (const cat of pet.animations.categories) {
    for (const item of cat.actions) {
      if (item.name) names.add(item.name);
    }
  }
  return [...names];
}

function parseReplyDirectives(
  raw: string,
  allowedMemes: Set<string>,
  allowedActions: Set<string>,
): { text: string; memeKey?: string; action?: string } {
  let text = raw.trim();
  let memeKey: string | undefined;
  let action: string | undefined;

  text = text.replace(/\[(?:配图|表情|image|meme)\s*[:：]\s*([^\]\r\n]+)\]/gi, (_m, k: string) => {
    const trimmed = k.trim();
    if (!memeKey && allowedMemes.has(trimmed)) memeKey = trimmed;
    return '';
  });

  text = text.replace(/\[(?:动作|action)\s*[:：]\s*([^\]\r\n]+)\]/gi, (_m, a: string) => {
    const trimmed = a.trim();
    if (!action && allowedActions.has(trimmed)) action = trimmed;
    return '';
  });

  return { text: text.trim(), memeKey, action };
}

export function createChatService(deps: {
  paths: AppPaths;
  configService: ConfigService;
  aiService: AiService;
  envService: EnvironmentService;
}): ChatService {
  const { paths, configService, aiService, envService } = deps;
  const memory = readMemoryFile(paths.memoryFile);

  function persist(): void {
    writeMemoryAtomic(paths.memoryFile, memory);
  }

  function saveAttachment(attachment: ChatImagePayload): string {
    const extMap: Record<string, string> = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/webp': 'webp',
      'image/gif': 'gif',
    };
    const ext = extMap[attachment.mediaType.toLowerCase()] ?? 'png';
    const buf = Buffer.from(attachment.data, 'base64');
    mkdirSync(paths.attachmentsDir, { recursive: true });
    const fileName = `${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`;
    writeFileSync(join(paths.attachmentsDir, fileName), buf);
    return userAssetUrl(`attachments/${fileName}`);
  }

  function getActivePetId(): string {
    const pets = configService.getResolvedPets();
    if (memory.activePetId && pets.some((p) => p.id === memory.activePetId)) {
      return memory.activePetId;
    }
    return pets[0]?.id ?? '';
  }

  function setActivePetId(petId: string): void {
    memory.activePetId = petId;
    persist();
  }

  function getHistory(petId: string): ChatTurn[] {
    return [...(memory.pets[petId] ?? [])];
  }

  function deleteTurns(petId: string, timestamps: number[]): ChatTurn[] {
    const drop = new Set(timestamps);
    const list = memory.pets[petId] ?? [];
    const next = list.filter((t) => !drop.has(t.ts));
    memory.pets[petId] = next;
    persist();
    return [...next];
  }

  function clearHistory(petId?: string): void {
    if (petId) {
      delete memory.pets[petId];
    } else {
      memory.pets = {};
    }
    persist();
  }

  async function buildSystemPrompt(
    pet: ResolvedPet,
    opts: {
      includeMemes: boolean;
      includeActions: boolean;
      extraInstruction?: string;
    },
  ): Promise<{ system: string; memeKeys: Set<string>; actionNames: Set<string> }> {
    const cfg = configService.getConfig();
    const parts: string[] = [
      pet.whisperPrompt,
      `你的名字是“${pet.name}”。`,
      timeContextOf(new Date()),
      await envService.formatForPrompt(),
    ];

    const memeKeys = new Set<string>();
    if (opts.includeMemes && cfg.chatImageEnabled) {
      const entries = Object.entries(pet.memes);
      const limited = cfg.chatImageLimit > 0 ? entries.slice(0, cfg.chatImageLimit) : entries;
      if (limited.length > 0) {
        const listText = limited.map(([k, desc]) => `${k}${desc && desc !== k ? `（${desc}）` : ''}`).join('、');
        for (const [k] of limited) memeKeys.add(k);
        parts.push(
          `你可以按语境选择性配一张表情包（不必每句都配）：在回复末尾加上 [配图:名称]，仅限从以下列表中选：${listText}。`,
        );
      }
    }

    const actionNames = new Set<string>();
    if (opts.includeActions && cfg.chatAnimationEnabled) {
      const actions = collectActionNames(pet).slice(0, 60);
      if (actions.length > 0) {
        for (const a of actions) actionNames.add(a);
        parts.push(
          `如果回复明显适合表演某个动作，可在末尾附加一个 [动作:动作名]，仅限从以下列表中选：${actions.join('、')}。`,
        );
      }
    }

    if (opts.extraInstruction) parts.push(opts.extraInstruction);
    return { system: parts.join('\n'), memeKeys, actionNames };
  }

  async function sendChat(opts: {
    petId: string;
    text: string;
    attachment?: ChatImagePayload;
  }): Promise<ChatSendResult | ChatFailResult> {
    if (!aiService.isReady()) {
      return { ok: false, reason: 'provider-missing', message: '请先在「设置 → AI 与模型」配置接口地址、API Key 和模型' };
    }
    const pet = configService.findPet(opts.petId);
    if (!pet) {
      return { ok: false, reason: 'pet-missing', message: '找不到对应宠物实例' };
    }
    const text = opts.text.trim();
    if (!text && !opts.attachment) {
      return { ok: false, reason: 'bad-request', message: '请输入消息或附带一张图片' };
    }
    if (text.length > MAX_INPUT_CHARS) {
      return { ok: false, reason: 'bad-request', message: `消息不能超过 ${MAX_INPUT_CHARS} 字` };
    }

    const cfg = configService.getConfig();
    const { system, memeKeys, actionNames } = await buildSystemPrompt(pet, {
      includeMemes: true,
      includeActions: true,
    });

    const history = memory.pets[pet.id] ?? [];
    const recent = cfg.chatMemoryRounds > 0 ? history.slice(-cfg.chatMemoryRounds) : [];
    const messages: LlmMessage[] = [];
    for (const turn of recent) {
      if (turn.user) messages.push({ role: 'user', text: turn.user });
      if (turn.reply) messages.push({ role: 'assistant', text: turn.reply });
    }
    messages.push({
      role: 'user',
      text: text || '请看看我发给你的这张图片',
      ...(opts.attachment ? { image: opts.attachment } : {}),
    });

    try {
      const rawReply = await aiService.complete({
        system,
        messages,
        modelOverride: cfg.chatModel.model || undefined,
      });
      const parsed = parseReplyDirectives(rawReply, memeKeys, actionNames);
      const replyText = parsed.text || rawReply.trim() || '嗯嗯！';
      const userImage = opts.attachment ? saveAttachment(opts.attachment) : undefined;
      const replyImage =
        parsed.memeKey && pet.memeFiles[parsed.memeKey]
          ? packAssetUrl(pet.packId, `memes/${pet.memeFiles[parsed.memeKey]}`)
          : undefined;

      const turn: ChatTurn = {
        ts: Date.now(),
        user: text,
        reply: replyText,
        ...(userImage ? { userImage } : {}),
        ...(replyImage ? { replyImage } : {}),
        ...(parsed.action ? { action: parsed.action } : {}),
        kind: 'chat',
      };
      const list = memory.pets[pet.id] ?? [];
      list.push(turn);
      if (list.length > MAX_STORED_TURNS_PER_PET) {
        list.splice(0, list.length - MAX_STORED_TURNS_PER_PET);
      }
      memory.pets[pet.id] = list;
      memory.activePetId = pet.id;
      persist();
      return { ok: true, turn };
    } catch (error) {
      return {
        ok: false,
        reason: 'generate-error',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async function generateWhisper(opts: {
    petId: string;
    forcedMemeKey?: string;
    isSleepTalk?: boolean;
  }): Promise<
    | { ok: true; text: string; imageUrl?: string; action?: string }
    | { ok: false; reason: string; message: string }
  > {
    if (!aiService.isReady()) {
      return { ok: false, reason: 'provider-missing', message: '请先在设置页配置 AI 模型与 API Key' };
    }
    const pet = configService.findPet(opts.petId);
    if (!pet) {
      return { ok: false, reason: 'pet-missing', message: '找不到对应宠物实例' };
    }
    const cfg = configService.getConfig();

    let pickedMemeKey = opts.forcedMemeKey;
    if (!pickedMemeKey && !opts.isSleepTalk && cfg.whisperImageEnabled) {
      const keys = Object.keys(pet.memeFiles);
      if (keys.length > 0 && Math.random() < 0.35) {
        pickedMemeKey = keys[Math.floor(Math.random() * keys.length)];
      }
    }
    const memeDesc = pickedMemeKey ? pet.memes[pickedMemeKey] || pickedMemeKey : undefined;

    const extraInstruction = opts.isSleepTalk
      ? '你现在正蜷在桌面上睡熟了，请含糊地说一句简短的梦话（15字以内），不要解释。'
      : memeDesc
        ? `请顺着「${memeDesc}」这个表情包的氛围，自然地自言自语一句（20字以内）。`
        : '请结合当前时间或天气，自然地自言自语一句简短的碎碎念（20字以内）。';

    const { system, actionNames } = await buildSystemPrompt(pet, {
      includeMemes: false,
      includeActions: !opts.isSleepTalk,
      extraInstruction,
    });

    try {
      const rawReply = await aiService.complete({
        system,
        messages: [{ role: 'user', text: opts.isSleepTalk ? '说一句梦话' : '随口说一句碎碎念' }],
        modelOverride: cfg.whisperModel.model || undefined,
        maxTokens: 120,
      });
      const parsed = parseReplyDirectives(rawReply, new Set(), actionNames);
      const text = parsed.text || rawReply.trim();
      if (!text) return { ok: false, reason: 'generate-error', message: '模型返回空内容' };

      const imageUrl =
        pickedMemeKey && pet.memeFiles[pickedMemeKey]
          ? packAssetUrl(pet.packId, `memes/${pet.memeFiles[pickedMemeKey]}`)
          : undefined;
      return {
        ok: true,
        text,
        ...(imageUrl ? { imageUrl } : {}),
        ...(parsed.action ? { action: parsed.action } : {}),
      };
    } catch (error) {
      return {
        ok: false,
        reason: 'generate-error',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  return {
    getActivePetId,
    setActivePetId,
    getHistory,
    deleteTurns,
    clearHistory,
    sendChat,
    generateWhisper,
  };
}
