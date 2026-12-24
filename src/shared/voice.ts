/**
 * 端侧语音播报（纯 IPC + pet-asset://tts/ 音频播放）。
 * 同时支持桌宠窗口（window.petBridge）与原生聊天/设置窗口（window.appBridge）。
 * @module my-pet/shared/voice
 */

export type VoiceState = 'idle' | 'loading' | 'ready' | 'failed';

export type VoiceUtteranceEvent =
  | { readonly kind: 'start'; readonly seq: number; readonly text: string }
  | { readonly kind: 'end'; readonly seq: number; readonly text: string };

export const PLAYBACK_WAIT_MAX_MS = 60_000;

let voiceName = '';
let voiceVolume = 1;
let voiceState: VoiceState = 'idle';
let utteranceSeq = 0;
let currentAudio: HTMLAudioElement | null = null;

const stateListeners = new Set<(state: VoiceState) => void>();
const utteranceListeners = new Set<(event: VoiceUtteranceEvent) => void>();

function setVoiceState(next: VoiceState): void {
  if (voiceState === next) return;
  voiceState = next;
  for (const l of stateListeners) l(next);
}

function emitUtterance(event: VoiceUtteranceEvent): void {
  for (const l of utteranceListeners) l(event);
}

export function getVoiceState(): VoiceState {
  return voiceState;
}

export function subscribeVoiceState(listener: (state: VoiceState) => void): () => void {
  stateListeners.add(listener);
  listener(voiceState);
  return () => stateListeners.delete(listener);
}

export function subscribeVoiceUtterance(listener: (event: VoiceUtteranceEvent) => void): () => void {
  utteranceListeners.add(listener);
  return () => utteranceListeners.delete(listener);
}

export function setVoiceConfig(name: unknown, volume: unknown): void {
  if (typeof name === 'string') voiceName = name;
  const vol = Number(volume);
  if (Number.isFinite(vol)) voiceVolume = Math.max(0, Math.min(1, vol));
}

export function stopSpeaking(): void {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = '';
    } catch {
      /* ignore */
    }
    currentAudio = null;
  }
  setVoiceState('idle');
}

interface SpeakBridgeFn {
  (text: string, voice?: string, rate?: string): Promise<
    { ok: true; url: string; contentType: string } | { ok: false; reason?: string; message?: string }
  >;
}

function resolveSpeakBridge(): SpeakBridgeFn | null {
  const g = globalThis as Record<string, unknown>;
  const petBridge = g.petBridge as { voice?: { speak?: SpeakBridgeFn } } | undefined;
  if (typeof petBridge?.voice?.speak === 'function') return petBridge.voice.speak;
  const appBridge = g.appBridge as { speak?: SpeakBridgeFn } | undefined;
  if (typeof appBridge?.speak === 'function') return appBridge.speak;
  return null;
}

/** 合成并播放一句语音；自动通知气泡挂起与收尾。 */
export async function speakText(text: string, voiceOverride?: string): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const speakFn = resolveSpeakBridge();
  if (!speakFn) return false;

  stopSpeaking();
  const seq = ++utteranceSeq;
  setVoiceState('loading');
  emitUtterance({ kind: 'start', seq, text: trimmed });

  try {
    const res = await speakFn(trimmed, voiceOverride || voiceName || undefined);
    if (seq !== utteranceSeq) return false;
    if (!res || res.ok !== true || !res.url) {
      setVoiceState('failed');
      emitUtterance({ kind: 'end', seq, text: trimmed });
      return false;
    }

    const audio = new Audio(res.url);
    audio.volume = voiceVolume;
    currentAudio = audio;
    setVoiceState('ready');

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(guard);
        if (currentAudio === audio) currentAudio = null;
        if (seq === utteranceSeq) setVoiceState('idle');
        emitUtterance({ kind: 'end', seq, text: trimmed });
        resolve();
      };
      const guard = setTimeout(done, PLAYBACK_WAIT_MAX_MS);
      audio.addEventListener('ended', done, { once: true });
      audio.addEventListener('error', done, { once: true });
      audio.play().catch(done);
    });
    return true;
  } catch {
    if (seq === utteranceSeq) setVoiceState('failed');
    emitUtterance({ kind: 'end', seq, text: trimmed });
    return false;
  }
}
