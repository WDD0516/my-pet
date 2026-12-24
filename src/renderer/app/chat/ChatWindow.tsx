/**
 * 独立原生聊天窗（#/chat）：
 * - 宠物切换、窗口置顶、快捷跳设置
 * - 完整聊天记录、记忆上下文分割线、多选删除、清空
 * - 拖图/选图/粘贴图/一键截屏、按住语音输入、单条 TTS 朗读、图片灯箱预览
 * @module my-pet/renderer/app/chat/ChatWindow
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canRecord, hearAudio, MIN_RECORD_MS, SILENCE_PEAK, startRecording, type HearRecorder } from '../../../shared/hear.ts';
import type { ChatImagePayload, ChatTurn } from '../../../shared/types.ts';
import { setVoiceConfig, speakText } from '../../../shared/voice.ts';
import type { SettingsBundle } from '../../../main/ipc/channels.ts';
import { getAppBridge } from '../bridge.ts';

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

async function fileToPayload(file: File): Promise<{ payload: ChatImagePayload; previewUrl: string }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
  const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) throw new Error('不支持的图片格式');
  return {
    payload: { mediaType: m[1], data: m[2] },
    previewUrl: dataUrl,
  };
}

export function ChatWindow(): React.ReactElement {
  const bridge = useMemo(() => getAppBridge(), []);
  const [bundle, setBundle] = useState<SettingsBundle | null>(null);
  const [petId, setPetId] = useState('');
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pinned, setPinned] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedTs, setSelectedTs] = useState<Set<number>>(new Set());
  const [attachment, setAttachment] = useState<{ payload: ChatImagePayload; previewUrl: string } | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingHint, setRecordingHint] = useState('');

  const listRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<HearRecorder | null>(null);

  const loadBundle = useCallback(async () => {
    const data = await bridge.getSettingsBundle();
    setBundle(data);
    setVoiceConfig(data.config.voiceName, data.config.voiceVolume);
    const active = await bridge.getActivePet();
    setPetId((prev) => {
      if (prev && data.resolvedPets.some((p) => p.id === prev)) return prev;
      if (active.petId && data.resolvedPets.some((p) => p.id === active.petId)) return active.petId;
      return data.resolvedPets[0]?.id ?? '';
    });
  }, [bridge]);

  useEffect(() => {
    void loadBundle();
    const unsubCfg = bridge.onConfigChanged(() => void loadBundle());
    const unsubSel = bridge.onChatSelectPet((nextId) => {
      if (nextId) setPetId(nextId);
    });
    return () => {
      unsubCfg();
      unsubSel();
    };
  }, [bridge, loadBundle]);

  useEffect(() => {
    if (!petId) {
      setHistory([]);
      return;
    }
    void bridge.setActivePet(petId);
    void bridge.getHistory(petId).then((res) => setHistory(res.history));
    const unsub = bridge.onChatUpdated((ev) => {
      if (ev.petId === petId) setHistory(ev.history);
    });
    return () => unsub();
  }, [bridge, petId]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [history.length]);

  const currentPet = bundle?.resolvedPets.find((p) => p.id === petId) ?? null;
  const memoryRounds = bundle?.config.chatMemoryRounds ?? 10;
  const dividerIndex = memoryRounds > 0 && history.length > memoryRounds ? history.length - memoryRounds : -1;

  const handleSend = async () => {
    if (!petId || sending) return;
    const text = input.trim();
    if (!text && !attachment) return;
    setSending(true);
    setErrorMsg('');
    try {
      const res = await bridge.sendChat(petId, text, attachment?.payload);
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setInput('');
      setAttachment(null);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const handleTogglePin = async () => {
    const res = await bridge.setChatPinned(!pinned);
    setPinned(res.pinned);
  };

  const handleCapture = async () => {
    try {
      const shot = await bridge.captureScreen();
      if (!shot) {
        setErrorMsg('未能获取屏幕截图');
        return;
      }
      setAttachment({
        payload: { mediaType: shot.mediaType, data: shot.data },
        previewUrl: `data:${shot.mediaType};base64,${shot.data}`,
      });
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handlePickFile = async (file?: File) => {
    if (!file || !file.type.startsWith('image/')) return;
    try {
      const encoded = await fileToPayload(file);
      setAttachment(encoded);
      setErrorMsg('');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleToggleRecord = async () => {
    if (!recording) {
      if (!canRecord()) {
        setRecordingHint('当前环境不支持麦克风录音');
        return;
      }
      try {
        setRecordingHint('正在聆听，再次点击结束…');
        const rec = await startRecording();
        recorderRef.current = rec;
        setRecording(true);
      } catch (e) {
        setRecordingHint(e instanceof Error ? e.message : '无法打开麦克风');
      }
      return;
    }

    const rec = recorderRef.current;
    recorderRef.current = null;
    setRecording(false);
    if (!rec) return;
    const elapsed = rec.elapsedMs();
    const clip = await rec.stop();
    if (!clip || elapsed < MIN_RECORD_MS) {
      setRecordingHint('录音太短，已忽略');
      return;
    }
    if (clip.peak < SILENCE_PEAK) {
      setRecordingHint('没有听到声音');
      return;
    }
    setRecordingHint('正在识别语音…');
    const out = await hearAudio('ipc://voice/hear', clip.wave);
    if (out.ok) {
      setInput((prev) => (prev ? `${prev} ${out.text}` : out.text));
      setRecordingHint('');
    } else {
      setRecordingHint(out.message || '语音识别失败（请确认已配置 DeepSeek 语音 Key）');
    }
  };

  const handleDeleteSelected = async () => {
    if (!petId || selectedTs.size === 0) return;
    await bridge.deleteTurns(petId, [...selectedTs]);
    setSelectedTs(new Set());
    setSelectMode(false);
  };

  const handleClear = async () => {
    if (!petId) return;
    if (!window.confirm(`确定清空「${currentPet?.name || petId}」的全部聊天记录？`)) return;
    await bridge.clearHistory(petId);
  };

  return (
    <div
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files?.[0];
        if (f) void handlePickFile(f);
      }}
    >
      {/* 顶栏 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '10px 14px',
          background: '#fff',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <div className="row" style={{ flex: 1, minWidth: 0 }}>
          {currentPet && (
            <img
              src={currentPet.avatarUrl}
              alt=""
              style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--border)' }}
            />
          )}
          <select
            value={petId}
            onChange={(e) => setPetId(e.target.value)}
            style={{ maxWidth: 160, padding: '4px 8px' }}
            disabled={!bundle || bundle.resolvedPets.length === 0}
          >
            {bundle?.resolvedPets.length ? (
              bundle.resolvedPets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))
            ) : (
              <option value="">暂无宠物</option>
            )}
          </select>
          <span className="badge" title="每次对话携带的最近记忆轮数">
            记忆 {memoryRounds} 轮
          </span>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button
            type="button"
            className={pinned ? 'active-pill' : ''}
            onClick={() => void handleTogglePin()}
            title="窗口置顶"
            style={{ padding: '4px 8px', fontSize: 12 }}
          >
            {pinned ? '已置顶' : '置顶'}
          </button>
          <button
            type="button"
            className={selectMode ? 'active-pill' : ''}
            onClick={() => {
              setSelectMode((v) => !v);
              setSelectedTs(new Set());
            }}
            style={{ padding: '4px 8px', fontSize: 12 }}
            disabled={history.length === 0}
          >
            管理
          </button>
          <button
            type="button"
            onClick={() => void bridge.openSettings()}
            style={{ padding: '4px 8px', fontSize: 12 }}
            title="打开设置"
          >
            设置
          </button>
        </div>
      </div>

      {/* 管理栏 */}
      {selectMode && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '6px 14px',
            background: '#fffbeb',
            borderBottom: '1px solid #fde68a',
            fontSize: 12,
          }}
        >
          <span>已选 {selectedTs.size} 轮</span>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="danger"
              disabled={selectedTs.size === 0}
              onClick={() => void handleDeleteSelected()}
              style={{ padding: '3px 8px', fontSize: 12 }}
            >
              删除所选
            </button>
            <button type="button" className="danger" onClick={() => void handleClear()} style={{ padding: '3px 8px', fontSize: 12 }}>
              清空全部
            </button>
          </div>
        </div>
      )}

      {/* 消息区 */}
      <div ref={listRef} style={{ flex: 1, overflowY: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {!currentPet ? (
          <div className="card" style={{ textAlign: 'center', marginTop: 40 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>还没有宠物可以聊天</div>
            <div className="muted" style={{ marginBottom: 14 }}>
              先在设置窗导入一个本地宠物包（如 xiaodi-assets），即可创建宠物并开始聊天。
            </div>
            <button type="button" className="primary" onClick={() => void bridge.openSettings('pets')}>
              前往导入宠物包
            </button>
          </div>
        ) : history.length === 0 ? (
          <div style={{ textAlign: 'center', marginTop: 60 }} className="muted">
            和「{currentPet.name}」打个招呼吧！支持直接粘贴或拖入图片、截图提问。
          </div>
        ) : (
          history.map((turn, idx) => (
            <React.Fragment key={turn.ts}>
              {idx === dividerIndex && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0' }}>
                  <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
                  <span className="muted">以下 {memoryRounds} 轮会作为上下文发给模型</span>
                  <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'flex-start', gap: 6 }}>
                  {selectMode && (
                    <input
                      type="checkbox"
                      checked={selectedTs.has(turn.ts)}
                      onChange={(e) => {
                        setSelectedTs((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(turn.ts);
                          else next.delete(turn.ts);
                          return next;
                        });
                      }}
                    />
                  )}
                  <div
                    style={{
                      maxWidth: '82%',
                      background: 'var(--primary)',
                      color: '#fff',
                      padding: '8px 12px',
                      borderRadius: '14px 14px 4px 14px',
                      wordBreak: 'break-word',
                    }}
                  >
                    {turn.user && <div>{turn.user}</div>}
                    {turn.userImage && (
                      <img
                        src={turn.userImage}
                        alt=""
                        onClick={() => setLightboxUrl(turn.userImage!)}
                        style={{
                          display: 'block',
                          maxWidth: 180,
                          maxHeight: 160,
                          borderRadius: 8,
                          marginTop: turn.user ? 6 : 0,
                          cursor: 'zoom-in',
                        }}
                      />
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-start', alignItems: 'flex-start', gap: 8 }}>
                  <img
                    src={currentPet.avatarUrl}
                    alt=""
                    style={{ width: 26, height: 26, borderRadius: '50%', objectFit: 'cover', flexShrink: 0, marginTop: 2 }}
                  />
                  <div style={{ maxWidth: '82%', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div
                      style={{
                        background: '#fff',
                        border: '1px solid var(--border)',
                        padding: '8px 12px',
                        borderRadius: '14px 14px 14px 4px',
                        wordBreak: 'break-word',
                      }}
                    >
                      <div>{turn.reply}</div>
                      {turn.replyImage && (
                        <img
                          src={turn.replyImage}
                          alt=""
                          onClick={() => setLightboxUrl(turn.replyImage!)}
                          style={{
                            display: 'block',
                            maxWidth: 160,
                            maxHeight: 140,
                            borderRadius: 8,
                            marginTop: 6,
                            cursor: 'zoom-in',
                          }}
                        />
                      )}
                    </div>
                    <div className="row" style={{ gap: 8, paddingLeft: 4 }}>
                      <span className="muted" style={{ fontSize: 11 }}>
                        {formatTime(turn.ts)}
                      </span>
                      {turn.action && <span className="badge">动作：{turn.action}</span>}
                      <button
                        type="button"
                        onClick={() => void speakText(turn.reply)}
                        style={{ padding: '1px 6px', fontSize: 11, border: 'none', background: 'transparent', color: '#475569' }}
                        title="朗读这一句"
                      >
                        🔊 朗读
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </React.Fragment>
          ))
        )}
      </div>

      {/* 底部输入区 */}
      <div style={{ background: '#fff', borderTop: '1px solid var(--border)', padding: '10px 12px' }}>
        {errorMsg && (
          <div style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 6, wordBreak: 'break-word' }}>{errorMsg}</div>
        )}
        {recordingHint && <div style={{ color: 'var(--primary)', fontSize: 12, marginBottom: 6 }}>{recordingHint}</div>}
        {attachment && (
          <div className="row" style={{ marginBottom: 8 }}>
            <img
              src={attachment.previewUrl}
              alt=""
              style={{ width: 52, height: 52, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)' }}
            />
            <button type="button" onClick={() => setAttachment(null)} style={{ padding: '3px 8px', fontSize: 12 }}>
              移除图片
            </button>
          </div>
        )}
        <div className="row" style={{ marginBottom: 6, gap: 6 }}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handlePickFile(f);
              e.target.value = '';
            }}
          />
          <button type="button" onClick={() => fileInputRef.current?.click()} style={{ padding: '4px 8px', fontSize: 12 }}>
            🖼 图片
          </button>
          <button type="button" onClick={() => void handleCapture()} style={{ padding: '4px 8px', fontSize: 12 }}>
            📷 截屏
          </button>
          <button
            type="button"
            className={recording ? 'danger' : ''}
            onClick={() => void handleToggleRecord()}
            style={{ padding: '4px 8px', fontSize: 12 }}
          >
            {recording ? '⏹ 停止录音' : '🎤 说话'}
          </button>
        </div>
        <div className="row" style={{ alignItems: 'flex-end', gap: 8 }}>
          <textarea
            rows={2}
            value={input}
            disabled={!currentPet || sending}
            placeholder={currentPet ? `跟 ${currentPet.name} 聊点什么…（Enter 发送，Shift+Enter 换行）` : '请先导入宠物包'}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => {
              const item = [...e.clipboardData.items].find((it) => it.type.startsWith('image/'));
              const f = item?.getAsFile();
              if (f) {
                e.preventDefault();
                void handlePickFile(f);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSend();
              }
            }}
            style={{ resize: 'none', flex: 1 }}
          />
          <button
            type="button"
            className="primary"
            disabled={!currentPet || sending || (!input.trim() && !attachment)}
            onClick={() => void handleSend()}
            style={{ height: 38, padding: '0 16px' }}
          >
            {sending ? '发送中…' : '发送'}
          </button>
        </div>
      </div>

      {/* 图片灯箱 */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            cursor: 'zoom-out',
            padding: 20,
          }}
        >
          <img src={lightboxUrl} alt="" style={{ maxWidth: '95%', maxHeight: '95%', borderRadius: 10 }} />
        </div>
      )}
    </div>
  );
}
