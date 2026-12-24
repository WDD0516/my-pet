/**
 * 语音主服务：装配内置 Edge TTS 与 DeepSeek TTS/ASR，返回自定义协议 `pet-asset://tts/...` 音频地址。
 * @module my-pet/main/voice/service
 */
import { basename } from 'node:path';

import { ttsAssetUrl } from '../../shared/constants.ts';
import type { HearProviderView, VoiceCatalogView } from '../../shared/types.ts';
import type { AiService } from '../ai/service.ts';
import type { ConfigService } from '../config/service.ts';
import type { LoggerLike } from '../logger.ts';
import type { AppPaths } from '../paths.ts';
import { ensureEdgeProvider } from './builtin-edge.ts';
import { ensureDeepseekTtsProvider } from './builtin-deepseek-tts.ts';
import { ensureDeepseekAsrProvider } from './builtin-deepseek-asr.ts';
import { createVoiceService } from './speak.ts';
import { createHearService } from './hear.ts';

export interface AppVoiceService {
  speak(input: { text: string; voice?: string; rate?: string }): Promise<
    | { ok: true; url: string; contentType: string }
    | { ok: false; reason: string; message: string }
  >;
  hear(audioWav: Uint8Array, provider?: string): Promise<
    | { ok: true; text: string }
    | { ok: false; reason: string; message: string }
  >;
  listVoices(): VoiceCatalogView;
  listHearProviders(): HearProviderView;
}

export function createAppVoiceService(deps: {
  paths: AppPaths;
  configService: ConfigService;
  aiService: AiService;
  log: LoggerLike;
}): AppVoiceService {
  const { paths, configService, aiService, log } = deps;

  ensureEdgeProvider();
  const resolveKey = async () => aiService.getDeepseekVoiceKey();
  ensureDeepseekTtsProvider({ resolveKey });
  ensureDeepseekAsrProvider({ resolveKey });

  const voice = createVoiceService({
    userRoot: paths.dataRoot,
    configuredVoice: () => configService.getConfig().voiceName || 'edge/zh-CN-XiaoyiNeural',
    log,
  });

  const hear = createHearService({
    configuredProvider: () => configService.getConfig().speechProvider || 'deepseek',
  });

  return {
    async speak(input) {
      const res = await voice.speak(input);
      if (!res.ok) return res;
      return {
        ok: true,
        url: ttsAssetUrl(basename(res.file)),
        contentType: res.contentType,
      };
    },
    async hear(audioWav) {
      return hear.hear(audioWav);
    },
    listVoices: () => voice.list(),
    listHearProviders: () => hear.list(),
  };
}
