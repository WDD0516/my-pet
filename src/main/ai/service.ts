/**
 * 纯原生 AI 服务：直接调用 OpenAI 兼容或 Anthropic SDK，管理本机密钥存储、连接测试与模型列表拉取。
 * @module my-pet/main/ai/service
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';

import type { AiPublicSettings, ChatImagePayload } from '../../shared/types.ts';

export type AiProtocol = 'openai-compatible' | 'anthropic';

export interface AiServicePreset {
  id: string;
  label: string;
  protocol: AiProtocol;
  baseUrl?: string;
  defaultModel?: string;
}

export const AI_SERVICE_PRESETS: AiServicePreset[] = [
  { id: 'custom', label: '自定义 (OpenAI / Anthropic)', protocol: 'openai-compatible' },
  {
    id: 'deepseek',
    label: 'DeepSeek 官方',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-3-5-haiku-latest',
  },
  {
    id: 'siliconflow',
    label: '硅基流动 (SiliconFlow)',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
  },
];

export interface StoredAiSettings {
  service: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  apiKey: string;
  deepseekVoiceKey: string;
}

export interface SaveAiSettingsInput {
  service?: string;
  protocol?: AiProtocol;
  baseUrl?: string;
  model?: string;
  /** 传空字符串表示保持原值不变；传 clearApiKey=true 表示显式清空。 */
  apiKey?: string;
  clearApiKey?: boolean;
  deepseekVoiceKey?: string;
  clearDeepseekVoiceKey?: boolean;
}

export interface LlmMessage {
  role: 'user' | 'assistant';
  text: string;
  image?: ChatImagePayload;
}

export interface LlmCompleteRequest {
  system: string;
  messages: LlmMessage[];
  modelOverride?: string;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface AiService {
  isReady(): boolean;
  getPublicSettings(): AiPublicSettings;
  saveSettings(input: SaveAiSettingsInput): AiPublicSettings;
  getDeepseekVoiceKey(): string | undefined;
  complete(req: LlmCompleteRequest): Promise<string>;
  testConnection(draft?: Partial<SaveAiSettingsInput>): Promise<{ ok: boolean; latencyMs: number; message: string }>;
  listModels(draft?: Partial<SaveAiSettingsInput>): Promise<{ ok: boolean; models: string[]; message?: string }>;
}

const DEFAULT_AI_SETTINGS: StoredAiSettings = {
  service: 'deepseek',
  protocol: 'openai-compatible',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  apiKey: '',
  deepseekVoiceKey: '',
};

function maskKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function readStored(filePath: string): StoredAiSettings {
  if (!existsSync(filePath)) return { ...DEFAULT_AI_SETTINGS };
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
    return {
      service: typeof raw.service === 'string' && raw.service ? raw.service : DEFAULT_AI_SETTINGS.service,
      protocol: raw.protocol === 'anthropic' ? 'anthropic' : 'openai-compatible',
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : DEFAULT_AI_SETTINGS.baseUrl,
      model: typeof raw.model === 'string' ? raw.model.trim() : DEFAULT_AI_SETTINGS.model,
      apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
      deepseekVoiceKey: typeof raw.deepseekVoiceKey === 'string' ? raw.deepseekVoiceKey.trim() : '',
    };
  } catch {
    return { ...DEFAULT_AI_SETTINGS };
  }
}

function writeStoredAtomic(filePath: string, data: StoredAiSettings): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    try {
      chmodSync(tmp, 0o600);
    } catch {
      /* ignore */
    }
  }
  renameSync(tmp, filePath);
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function createAiService(aiConfigFile: string): AiService {
  let state = readStored(aiConfigFile);

  function getPublicSettings(): AiPublicSettings {
    return {
      service: state.service,
      protocol: state.protocol,
      baseUrl: state.baseUrl,
      model: state.model,
      hasApiKey: state.apiKey.length > 0,
      apiKeyHint: maskKey(state.apiKey),
      hasDeepseekVoiceKey: state.deepseekVoiceKey.length > 0,
      deepseekVoiceKeyHint: maskKey(state.deepseekVoiceKey),
      services: AI_SERVICE_PRESETS,
    };
  }

  function saveSettings(input: SaveAiSettingsInput): AiPublicSettings {
    const next: StoredAiSettings = {
      service: typeof input.service === 'string' && input.service.trim() ? input.service.trim() : state.service,
      protocol: input.protocol === 'anthropic' || input.protocol === 'openai-compatible' ? input.protocol : state.protocol,
      baseUrl: typeof input.baseUrl === 'string' ? normalizeBaseUrl(input.baseUrl) : state.baseUrl,
      model: typeof input.model === 'string' ? input.model.trim() : state.model,
      apiKey: input.clearApiKey
        ? ''
        : typeof input.apiKey === 'string' && input.apiKey.trim()
          ? input.apiKey.trim()
          : state.apiKey,
      deepseekVoiceKey: input.clearDeepseekVoiceKey
        ? ''
        : typeof input.deepseekVoiceKey === 'string' && input.deepseekVoiceKey.trim()
          ? input.deepseekVoiceKey.trim()
          : state.deepseekVoiceKey,
    };
    writeStoredAtomic(aiConfigFile, next);
    state = next;
    return getPublicSettings();
  }

  function resolveEffective(draft?: Partial<SaveAiSettingsInput>): StoredAiSettings {
    if (!draft) return state;
    return {
      service: draft.service?.trim() || state.service,
      protocol: draft.protocol ?? state.protocol,
      baseUrl: draft.baseUrl !== undefined ? normalizeBaseUrl(draft.baseUrl) : state.baseUrl,
      model: draft.model !== undefined ? draft.model.trim() : state.model,
      apiKey: draft.apiKey?.trim() || state.apiKey,
      deepseekVoiceKey: draft.deepseekVoiceKey?.trim() || state.deepseekVoiceKey,
    };
  }

  async function runCompletion(cfg: StoredAiSettings, req: LlmCompleteRequest): Promise<string> {
    const model = req.modelOverride?.trim() || cfg.model;
    if (!cfg.baseUrl || !cfg.apiKey || !model) {
      throw new Error('AI 服务尚未配置完整（请先在设置页填写接口地址、API Key 和模型）');
    }
    const maxTokens = req.maxTokens ?? 1024;

    if (cfg.protocol === 'anthropic') {
      const client = new Anthropic({
        apiKey: cfg.apiKey,
        baseURL: cfg.baseUrl,
        timeout: 45_000,
      });
      const messages: Anthropic.MessageParam[] = req.messages.map((m) => {
        if (m.role === 'user' && m.image) {
          const mediaType = (
            ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(m.image.mediaType)
              ? m.image.mediaType
              : 'image/png'
          ) as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
          return {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: mediaType, data: m.image.data } },
              { type: 'text', text: m.text || '请看看这张图' },
            ],
          };
        }
        return { role: m.role, content: m.text };
      });
      const resp = await client.messages.create(
        {
          model,
          max_tokens: maxTokens,
          system: req.system,
          messages,
        },
        { signal: req.signal },
      );
      const parts = resp.content
        .filter((block): block is Anthropic.TextBlock => block.type === 'text')
        .map((block) => block.text);
      return parts.join('').trim();
    }

    const client = new OpenAI({
      apiKey: cfg.apiKey,
      baseURL: cfg.baseUrl,
      timeout: 45_000,
    });
    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: 'system', content: req.system },
      ...req.messages.map((m): OpenAI.Chat.Completions.ChatCompletionMessageParam => {
        if (m.role === 'user' && m.image) {
          return {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: { url: `data:${m.image.mediaType};base64,${m.image.data}` },
              },
              { type: 'text', text: m.text || '请看看这张图' },
            ],
          };
        }
        return { role: m.role, content: m.text };
      }),
    ];
    const resp = await client.chat.completions.create(
      {
        model,
        max_tokens: maxTokens,
        messages,
      },
      { signal: req.signal },
    );
    return (resp.choices[0]?.message?.content ?? '').trim();
  }

  async function testConnection(
    draft?: Partial<SaveAiSettingsInput>,
  ): Promise<{ ok: boolean; latencyMs: number; message: string }> {
    const cfg = resolveEffective(draft);
    const start = Date.now();
    try {
      const reply = await runCompletion(cfg, {
        system: 'You are a connection probe. Reply with OK.',
        messages: [{ role: 'user', text: 'ping' }],
        maxTokens: 16,
      });
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: reply ? `连接成功（${reply.slice(0, 32)}）` : '连接成功',
      };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async function listModels(
    draft?: Partial<SaveAiSettingsInput>,
  ): Promise<{ ok: boolean; models: string[]; message?: string }> {
    const cfg = resolveEffective(draft);
    if (!cfg.baseUrl || !cfg.apiKey) {
      return { ok: false, models: [], message: '请先填写接口地址与 API Key' };
    }
    try {
      const url =
        cfg.protocol === 'anthropic'
          ? `${cfg.baseUrl.replace(/\/v1$/, '')}/v1/models`
          : `${cfg.baseUrl}/models`;
      const headers: Record<string, string> =
        cfg.protocol === 'anthropic'
          ? { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' }
          : { authorization: `Bearer ${cfg.apiKey}` };
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) {
        return { ok: false, models: [], message: `拉取失败（HTTP ${res.status}）` };
      }
      const json = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = (Array.isArray(json.data) ? json.data : [])
        .map((item) => (typeof item?.id === 'string' ? item.id.trim() : ''))
        .filter(Boolean)
        .sort();
      return { ok: true, models };
    } catch (error) {
      return {
        ok: false,
        models: [],
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  return {
    isReady: () => Boolean(state.baseUrl && state.apiKey && state.model),
    getPublicSettings,
    saveSettings,
    getDeepseekVoiceKey: () => {
      if (state.deepseekVoiceKey) return state.deepseekVoiceKey;
      if (state.service === 'deepseek' && state.apiKey) return state.apiKey;
      return undefined;
    },
    complete: (req) => runCompletion(state, req),
    testConnection,
    listModels,
  };
}
