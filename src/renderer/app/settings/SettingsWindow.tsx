/**
 * 独立原生设置窗（#/settings）：
 * 左侧 4 个分区（宠物与宠物包 / AI 与模型 / 语音设置 / 外观、物理与数据），
 * 所有修改经 IPC 即时落盘并热生效到桌面宠物窗口与托盘。
 * @module my-pet/renderer/app/settings/SettingsWindow
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CORNERS, NOTE_PANEL_SCALES } from '../../../shared/constants.ts';
import { FONT_PRESETS } from '../../../shared/fonts.ts';
import { DEFAULT_PHYSICS } from '../../../shared/physics.ts';
import type { AppConfig, PetInstanceConfig } from '../../../shared/types.ts';
import { setVoiceConfig, speakText } from '../../../shared/voice.ts';
import type { PackImportPreview, SettingsBundle } from '../../../main/ipc/channels.ts';
import { getAppBridge } from '../bridge.ts';

type TabId = 'pets' | 'ai' | 'voice' | 'appearance';

const CORNER_LABELS: Record<string, string> = {
  'top-left': '左上角',
  'top-right': '右上角',
  'bottom-left': '左下角',
  'bottom-right': '右下角',
};

const NOTE_SCALE_LABELS: Record<string, string> = {
  compact: '紧凑',
  standard: '标准',
  spacious: '宽松',
};

function readInitialTab(): TabId {
  const hash = window.location.hash || '';
  const q = hash.includes('?') ? new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get('tab') : null;
  if (q === 'pets' || q === 'ai' || q === 'voice' || q === 'appearance') return q;
  return 'pets';
}

export function SettingsWindow(): React.ReactElement {
  const bridge = useMemo(() => getAppBridge(), []);
  const [tab, setTab] = useState<TabId>(readInitialTab);
  const [bundle, setBundle] = useState<SettingsBundle | null>(null);
  const [toast, setToast] = useState('');

  // 导入预览状态
  const [importPreview, setImportPreview] = useState<PackImportPreview | null>(null);
  const [importName, setImportName] = useState('');
  const [importPackId, setImportPackId] = useState('');
  const [importOverwrite, setImportOverwrite] = useState(false);
  const [importAddPet, setImportAddPet] = useState(true);
  const [importError, setImportError] = useState('');
  const [importBusy, setImportBusy] = useState(false);

  // AI 草稿状态
  const [aiService, setAiService] = useState('deepseek');
  const [aiProtocol, setAiProtocol] = useState<'openai-compatible' | 'anthropic'>('openai-compatible');
  const [aiBaseUrl, setAiBaseUrl] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [aiApiKey, setAiApiKey] = useState('');
  const [dsVoiceKey, setDsVoiceKey] = useState('');
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [aiProbeMsg, setAiProbeMsg] = useState('');
  const [aiBusy, setAiBusy] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2400);
  }, []);

  const syncAiDraft = useCallback((ai: SettingsBundle['ai']) => {
    setAiService(ai.service);
    setAiProtocol(ai.protocol);
    setAiBaseUrl(ai.baseUrl);
    setAiModel(ai.model);
  }, []);

  const reload = useCallback(async () => {
    const next = await bridge.getSettingsBundle();
    setBundle(next);
    syncAiDraft(next.ai);
    setVoiceConfig(next.config.voiceName, next.config.voiceVolume);
  }, [bridge, syncAiDraft]);

  useEffect(() => {
    void reload();
    const unsub = bridge.onConfigChanged(() => void reload());
    const onHash = () => setTab(readInitialTab());
    window.addEventListener('hashchange', onHash);
    return () => {
      unsub();
      window.removeEventListener('hashchange', onHash);
    };
  }, [bridge, reload]);

  const saveConfigPatch = async (patch: Partial<AppConfig>, message = '已保存并即时生效') => {
    const res = await bridge.saveConfig(patch);
    setBundle(res.bundle);
    setVoiceConfig(res.bundle.config.voiceName, res.bundle.config.voiceVolume);
    showToast(message);
  };

  const updatePetField = async (petId: string, patch: Partial<PetInstanceConfig>) => {
    if (!bundle) return;
    const pets = bundle.config.pets.map((p) => (p.id === petId ? { ...p, ...patch } : p));
    await saveConfigPatch({ pets });
  };

  const removePetInstance = async (petId: string) => {
    if (!bundle) return;
    const pets = bundle.config.pets.filter((p) => p.id !== petId);
    await saveConfigPatch({ pets }, '已移除宠物实例');
  };

  const handlePickPack = async () => {
    setImportError('');
    const res = await bridge.pickPackPreview();
    if (res.ok) {
      setImportPreview(res.preview);
      setImportName(res.preview.name);
      setImportPackId(res.preview.suggestedId);
      setImportOverwrite(res.preview.exists);
      setImportAddPet(!res.preview.exists);
    } else if (!res.canceled) {
      setImportPreview(null);
      setImportError(res.message || '所选目录不符合标准宠物包规范');
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview || !bundle) return;
    setImportBusy(true);
    setImportError('');
    const normalizedId = importPackId.trim().toLowerCase();
    const conflict = bundle.packs.some((p) => p.id === normalizedId);
    try {
      const res = await bridge.importPack({
        sourceDir: importPreview.sourceDir,
        packId: importPackId.trim() || importPreview.suggestedId,
        name: importName.trim() || importPreview.name,
        overwrite: conflict && importOverwrite,
        addPet: importAddPet,
      });
      if (res.ok) {
        setBundle(res.bundle);
        setImportPreview(null);
        showToast(
          conflict && importOverwrite
            ? `已更新宠物包「${res.pack.name}」（共 ${res.pack.animationCount} 段动画）`
            : `已导入宠物包「${res.pack.name}」（共 ${res.pack.animationCount} 段动画）`,
        );
      } else {
        setImportError(res.message || '导入失败');
      }
    } finally {
      setImportBusy(false);
    }
  };

  const handleRemovePack = async (packId: string, name: string) => {
    if (!window.confirm(`确定删除宠物包「${name}」及其关联的宠物实例？`)) return;
    const res = await bridge.removePack(packId);
    setBundle(res.bundle);
    showToast(res.ok ? `已删除宠物包「${name}」` : '无法删除内置宠物包');
  };

  const handleUploadAvatar = (petId: string, file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      const res = await bridge.uploadAvatar(petId, dataUrl);
      if (res.ok) {
        setBundle(res.bundle);
        showToast('头像已更新');
      } else {
        showToast(`上传失败：${res.message}`);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveAi = async () => {
    setAiBusy(true);
    try {
      const res = await bridge.saveAiSettings({
        service: aiService,
        protocol: aiProtocol,
        baseUrl: aiBaseUrl,
        model: aiModel,
        ...(aiApiKey.trim() ? { apiKey: aiApiKey.trim() } : {}),
        ...(dsVoiceKey.trim() ? { deepseekVoiceKey: dsVoiceKey.trim() } : {}),
      });
      setAiApiKey('');
      setDsVoiceKey('');
      setBundle((prev) => (prev ? { ...prev, ai: res.ai } : prev));
      showToast('AI 配置已保存');
    } finally {
      setAiBusy(false);
    }
  };

  const handleTestAi = async () => {
    setAiBusy(true);
    setAiProbeMsg('正在测试连接…');
    try {
      const res = await bridge.testAiConnection({
        service: aiService,
        protocol: aiProtocol,
        baseUrl: aiBaseUrl,
        model: aiModel,
        ...(aiApiKey.trim() ? { apiKey: aiApiKey.trim() } : {}),
      });
      setAiProbeMsg(res.ok ? `✓ ${res.message}（${res.latencyMs}ms）` : `✕ ${res.message}`);
    } finally {
      setAiBusy(false);
    }
  };

  const handleFetchModels = async () => {
    setAiBusy(true);
    setAiProbeMsg('正在拉取模型列表…');
    try {
      const res = await bridge.listAiModels({
        service: aiService,
        protocol: aiProtocol,
        baseUrl: aiBaseUrl,
        ...(aiApiKey.trim() ? { apiKey: aiApiKey.trim() } : {}),
      });
      if (res.ok) {
        setModelOptions(res.models);
        setAiProbeMsg(`已获取 ${res.models.length} 个模型`);
      } else {
        setAiProbeMsg(`✕ ${res.message || '拉取失败'}`);
      }
    } finally {
      setAiBusy(false);
    }
  };

  if (!bundle) {
    return <div style={{ padding: 24 }} className="muted">正在加载配置…</div>;
  }

  const { config, packs, resolvedPets, ai, voices } = bundle;
  const resolvedMap = new Map(resolvedPets.map((p) => [p.id, p]));

  const navItems: Array<{ id: TabId; label: string; icon: string }> = [
    { id: 'pets', label: '宠物与宠物包', icon: '🐾' },
    { id: 'ai', label: 'AI 与模型', icon: '✨' },
    { id: 'voice', label: '语音设置', icon: '🔊' },
    { id: 'appearance', label: '外观、物理与数据', icon: '⚙️' },
  ];

  return (
    <div style={{ display: 'flex', height: '100%' }}>
      {/* 左侧导航 */}
      <aside
        style={{
          width: 210,
          background: '#fff',
          borderRight: '1px solid var(--border)',
          padding: '16px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
      >
        <div style={{ padding: '4px 10px 14px' }}>
          <div style={{ fontSize: 16, fontWeight: 700 }}>my-pet</div>
          <div className="muted">纯桌面端 AI 桌宠设置</div>
        </div>
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            style={{
              textAlign: 'left',
              padding: '9px 12px',
              border: 'none',
              background: tab === item.id ? 'var(--primary-soft)' : 'transparent',
              color: tab === item.id ? 'var(--primary)' : 'var(--text)',
              fontWeight: tab === item.id ? 600 : 400,
              borderRadius: 10,
            }}
          >
            {item.icon} {item.label}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        <button type="button" onClick={() => void bridge.openChat()} style={{ width: '100%' }}>
          💬 打开聊天窗
        </button>
      </aside>

      {/* 右侧内容 */}
      <main style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>
        {tab === 'pets' && (
          <>
            <div className="card">
              <div className="card-title">
                <span>宠物素材包（Pet Packs）</span>
                <button type="button" className="primary" onClick={() => void handlePickPack()}>
                  + 导入本地宠物包
                </button>
              </div>
              {importError && (
                <div
                  style={{
                    marginBottom: 12,
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#991b1b',
                    fontSize: 13,
                    whiteSpace: 'pre-line',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>宠物包校验未通过</div>
                    <div>{importError}</div>
                  </div>
                  <button type="button" onClick={() => setImportError('')} style={{ alignSelf: 'flex-start' }}>
                    关闭
                  </button>
                </div>
              )}
              {importPreview && (() => {
                const normalizedId = importPackId.trim().toLowerCase();
                const idConflict = packs.some((p) => p.id === normalizedId);
                return (
                  <div
                    style={{
                      marginBottom: 14,
                      padding: 14,
                      borderRadius: 10,
                      background: 'var(--primary-soft)',
                      border: '1px solid #93c5fd',
                    }}
                  >
                    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
                      <div className="row">
                        {importPreview.avatarDataUrl && (
                          <img
                            src={importPreview.avatarDataUrl}
                            alt=""
                            style={{ width: 42, height: 42, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--border)' }}
                          />
                        )}
                        <div>
                          <div style={{ fontWeight: 600 }}>导入预览 · 校验通过</div>
                          <div className="muted" style={{ wordBreak: 'break-all' }}>{importPreview.sourceDir}</div>
                        </div>
                      </div>
                      <span className="badge">
                        {importPreview.animationCount} 段动画 · {importPreview.memeCount} 张表情 · {importPreview.sleepCount} 套睡姿
                      </span>
                    </div>

                    <div className="muted" style={{ marginBottom: 10 }}>
                      待机 {importPreview.idleCount} · 移动 {importPreview.moveCount} · 动作分类 {importPreview.categoryCount}
                      {importPreview.defaultSize ? ` · 默认尺寸 ${importPreview.defaultSize}px` : ''}
                      {importPreview.defaultCorner ? ` · 默认${CORNER_LABELS[importPreview.defaultCorner]}` : ''}
                      {importPreview.hasWhisperPrompt ? ' · 含专属人设' : ''}
                    </div>

                    <div className="grid-2">
                      <div className="field">
                        <label>宠物包名称</label>
                        <input
                          type="text"
                          value={importName}
                          onChange={(e) => setImportName(e.target.value)}
                          placeholder={importPreview.name}
                        />
                      </div>
                      <div className="field">
                        <label>宠物包 ID</label>
                        <input
                          type="text"
                          value={importPackId}
                          onChange={(e) => setImportPackId(e.target.value)}
                          placeholder={importPreview.suggestedId}
                        />
                      </div>
                    </div>

                    {idConflict && (
                      <div
                        style={{
                          padding: '8px 10px',
                          marginBottom: 10,
                          borderRadius: 8,
                          background: '#fffbeb',
                          border: '1px solid #fde68a',
                          fontSize: 13,
                        }}
                      >
                        <div style={{ fontWeight: 600, marginBottom: 6, color: '#92400e' }}>
                          已存在同 ID 宠物包「{normalizedId}」，请选择处理方式：
                        </div>
                        <div className="row" style={{ gap: 16 }}>
                          <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                            <input
                              type="radio"
                              name="import-conflict"
                              checked={importOverwrite}
                              onChange={() => {
                                setImportOverwrite(true);
                                setImportAddPet(false);
                              }}
                            />
                            <span>覆盖更新现有包（保留已有宠物并刷新素材）</span>
                          </label>
                          <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                            <input
                              type="radio"
                              name="import-conflict"
                              checked={!importOverwrite}
                              onChange={() => {
                                setImportOverwrite(false);
                                setImportAddPet(true);
                              }}
                            />
                            <span>另存为新包（自动编号）</span>
                          </label>
                        </div>
                      </div>
                    )}

                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={importAddPet}
                          onChange={(e) => setImportAddPet(e.target.checked)}
                        />
                        <span>导入后立即在桌面添加一只</span>
                      </label>
                      <div className="row" style={{ gap: 8 }}>
                        <button type="button" disabled={importBusy} onClick={() => setImportPreview(null)}>
                          取消
                        </button>
                        <button type="button" className="primary" disabled={importBusy} onClick={() => void handleConfirmImport()}>
                          {importBusy ? '正在导入…' : '确认导入'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}
              {packs.length === 0 ? (
                <div
                  style={{
                    padding: '22px 16px',
                    borderRadius: 10,
                    background: 'var(--primary-soft)',
                    border: '1px dashed #93c5fd',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontWeight: 600, marginBottom: 6, color: '#1e3a8a' }}>尚未导入任何宠物素材包</div>
                  <div className="muted" style={{ marginBottom: 14 }}>
                    点击上方按钮选择一个标准宠物包目录（需包含 <code>pack.json</code> 清单与 <code>webm/</code> 透明动画目录，可选 <code>avatar.png</code> 与 <code>memes/</code> 表情包目录）。
                  </div>
                  <button type="button" className="primary" onClick={() => void handlePickPack()}>
                    选择目录并导入宠物包
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {packs.map((pack) => (
                    <div
                      key={pack.id}
                      className="row"
                      style={{
                        justifyContent: 'space-between',
                        padding: '10px 12px',
                        borderRadius: 10,
                        border: '1px solid var(--border)',
                        background: 'var(--bg)',
                      }}
                    >
                      <div className="row">
                        {pack.avatarUrl && (
                          <img
                            src={pack.avatarUrl}
                            alt=""
                            style={{ width: 38, height: 38, borderRadius: '50%', objectFit: 'cover' }}
                          />
                        )}
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {pack.name} <span className="badge">{pack.id}</span>
                          </div>
                          <div className="muted">
                            {pack.animationCount} 段动画 · {pack.memeCount} 张表情包 ·{' '}
                            {pack.source === 'builtin' ? '内置' : '本地导入'}
                          </div>
                        </div>
                      </div>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await bridge.createPetForPack(pack.id);
                            if (res.bundle) setBundle(res.bundle);
                            showToast(res.ok ? `已添加「${pack.name}」到桌面` : res.message || '添加失败');
                          }}
                        >
                          + 养一只
                        </button>
                        <button type="button" onClick={() => void bridge.openPackDir(pack.id)}>
                          打开目录
                        </button>
                        {pack.source === 'user' && (
                          <button type="button" className="danger" onClick={() => void handleRemovePack(pack.id, pack.name)}>
                            删除
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card">
              <div className="card-title">
                <span>桌面宠物实例（{config.pets.length}）</span>
              </div>
              {config.pets.length === 0 ? (
                <div className="muted">导入宠物包后会自动生成一只桌面宠物，你也可以随时点「+ 养一只」多开同屏。</div>
              ) : (
                config.pets.map((pet) => {
                  const resolved = resolvedMap.get(pet.id);
                  return (
                    <div
                      key={pet.id}
                      style={{
                        padding: 14,
                        border: '1px solid var(--border)',
                        borderRadius: 10,
                        marginBottom: 12,
                        background: '#fcfdff',
                      }}
                    >
                      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
                        <div className="row">
                          <label style={{ cursor: 'pointer' }} title="点击更换自定义头像">
                            <img
                              src={resolved?.avatarUrl}
                              alt=""
                              style={{
                                width: 42,
                                height: 42,
                                borderRadius: '50%',
                                objectFit: 'cover',
                                border: '1px solid var(--border)',
                              }}
                            />
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              style={{ display: 'none' }}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) handleUploadAvatar(pet.id, f);
                                e.target.value = '';
                              }}
                            />
                          </label>
                          <div>
                            <div style={{ fontWeight: 600 }}>{pet.name}</div>
                            <div className="muted">ID: {pet.id} · 宠物包: {pet.packId}</div>
                          </div>
                        </div>
                        <div className="row">
                          <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={pet.visible}
                              onChange={(e) => void updatePetField(pet.id, { visible: e.target.checked })}
                            />
                            <span>桌面显示</span>
                          </label>
                          <button type="button" className="danger" onClick={() => void removePetInstance(pet.id)}>
                            移除
                          </button>
                        </div>
                      </div>

                      <div className="grid-2">
                        <div className="field">
                          <label>宠物名称</label>
                          <input
                            key={`name-${pet.id}-${pet.name}`}
                            type="text"
                            defaultValue={pet.name}
                            onBlur={(e) => {
                              const v = e.target.value.trim();
                              if (v && v !== pet.name) void updatePetField(pet.id, { name: v });
                            }}
                          />
                        </div>
                        <div className="field">
                          <label>默认停靠角落</label>
                          <select
                            value={pet.corner}
                            onChange={(e) => void updatePetField(pet.id, { corner: e.target.value as PetInstanceConfig['corner'] })}
                          >
                            {CORNERS.map((c) => (
                              <option key={c} value={c}>
                                {CORNER_LABELS[c]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="field">
                          <label>尺寸（{pet.size} px）</label>
                          <input
                            type="range"
                            min={120}
                            max={640}
                            step={10}
                            value={pet.size}
                            onChange={(e) => void updatePetField(pet.id, { size: Number(e.target.value) })}
                          />
                        </div>
                        <div className="field" style={{ justifyContent: 'center' }}>
                          <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={pet.fixedEnabled}
                              onChange={(e) => void updatePetField(pet.id, { fixedEnabled: e.target.checked })}
                            />
                            <span>固定原地（不自动漫游）</span>
                          </label>
                          <label className="row" style={{ gap: 8, cursor: 'pointer', marginTop: 6 }}>
                            <input
                              type="checkbox"
                              checked={pet.whisperEnabled}
                              onChange={(e) => void updatePetField(pet.id, { whisperEnabled: e.target.checked })}
                            />
                            <span>开启定时碎碎念 / 说梦话</span>
                          </label>
                        </div>
                      </div>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label>专属人设 Prompt（留空则使用全局或宠物包默认人设）</label>
                        <textarea
                          key={`prompt-${pet.id}-${pet.whisperPrompt ?? ''}`}
                          rows={2}
                          defaultValue={pet.whisperPrompt ?? ''}
                          placeholder={config.whisperPrompt}
                          onBlur={(e) => void updatePetField(pet.id, { whisperPrompt: e.target.value })}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}

        {tab === 'ai' && (
          <>
            <div className="card">
              <div className="card-title">
                <span>AI 服务商与密钥</span>
                <span className="badge">{ai.hasApiKey ? `已配置 Key (${ai.apiKeyHint})` : '未配置 Key'}</span>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>服务商预设</label>
                  <select
                    value={aiService}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setAiService(nextId);
                      const preset = ai.services.find((s) => s.id === nextId);
                      if (preset) {
                        setAiProtocol(preset.protocol);
                        if (preset.baseUrl) setAiBaseUrl(preset.baseUrl);
                        if (preset.defaultModel) setAiModel(preset.defaultModel);
                      }
                    }}
                  >
                    {ai.services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>接口协议</label>
                  <select
                    value={aiProtocol}
                    onChange={(e) => setAiProtocol(e.target.value as 'openai-compatible' | 'anthropic')}
                  >
                    <option value="openai-compatible">OpenAI 兼容</option>
                    <option value="anthropic">Anthropic Messages</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label>API Base URL</label>
                <input type="text" value={aiBaseUrl} onChange={(e) => setAiBaseUrl(e.target.value)} placeholder="https://api.deepseek.com/v1" />
              </div>
              <div className="field">
                <label>API Key（留空保存将保留现有密钥）</label>
                <div className="row">
                  <input
                    type="password"
                    value={aiApiKey}
                    onChange={(e) => setAiApiKey(e.target.value)}
                    placeholder={ai.hasApiKey ? `已保存：${ai.apiKeyHint}（输入新值覆盖）` : '请输入 API Key'}
                  />
                  {ai.hasApiKey && (
                    <button
                      type="button"
                      className="danger"
                      onClick={async () => {
                        const res = await bridge.saveAiSettings({ clearApiKey: true });
                        setBundle((prev) => (prev ? { ...prev, ai: res.ai } : prev));
                        showToast('已清空 API Key');
                      }}
                    >
                      清空
                    </button>
                  )}
                </div>
              </div>
              <div className="field">
                <label>默认模型名称</label>
                <div className="row">
                  <input
                    type="text"
                    list="my-pet-model-list"
                    value={aiModel}
                    onChange={(e) => setAiModel(e.target.value)}
                    placeholder="deepseek-chat / gpt-4o-mini"
                  />
                  <datalist id="my-pet-model-list">
                    {modelOptions.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                  <button type="button" disabled={aiBusy} onClick={() => void handleFetchModels()} style={{ whiteSpace: 'nowrap' }}>
                    拉取模型
                  </button>
                </div>
              </div>
              <div className="row" style={{ marginTop: 12 }}>
                <button type="button" className="primary" disabled={aiBusy} onClick={() => void handleSaveAi()}>
                  保存 AI 配置
                </button>
                <button type="button" disabled={aiBusy} onClick={() => void handleTestAi()}>
                  测试连接
                </button>
                {aiProbeMsg && <span className="muted">{aiProbeMsg}</span>}
              </div>
            </div>

            <div className="card">
              <div className="card-title">对话与碎碎念行为</div>
              <div className="grid-2">
                <div className="field">
                  <label>携带最近对话轮数（0 = 不带历史）</label>
                  <input
                    key={`rounds-${config.chatMemoryRounds}`}
                    type="number"
                    min={0}
                    max={100}
                    defaultValue={config.chatMemoryRounds}
                    onBlur={(e) => void saveConfigPatch({ chatMemoryRounds: Number(e.target.value) })}
                  />
                </div>
                <div className="field">
                  <label>定时碎碎念周期（秒）</label>
                  <input
                    key={`whisper-sec-${config.eventsRefreshSec.whisper}`}
                    type="number"
                    min={15}
                    max={86400}
                    defaultValue={config.eventsRefreshSec.whisper}
                    onBlur={(e) =>
                      void saveConfigPatch({
                        eventsRefreshSec: { ...config.eventsRefreshSec, whisper: Number(e.target.value) },
                      })
                    }
                  />
                </div>
                <div className="field">
                  <label>对话独立模型覆盖（留空跟随默认）</label>
                  <input
                    key={`chat-model-${config.chatModel.model}`}
                    type="text"
                    defaultValue={config.chatModel.model}
                    onBlur={(e) => void saveConfigPatch({ chatModel: { provider: '', model: e.target.value.trim() } })}
                  />
                </div>
                <div className="field">
                  <label>碎碎念独立模型覆盖（留空跟随默认）</label>
                  <input
                    key={`whisper-model-${config.whisperModel.model}`}
                    type="text"
                    defaultValue={config.whisperModel.model}
                    onBlur={(e) => void saveConfigPatch({ whisperModel: { provider: '', model: e.target.value.trim() } })}
                  />
                </div>
              </div>
              <div className="switch-row">
                <div>
                  <div>对话配图</div>
                  <div className="muted">允许模型根据语境从宠物包表情包中配图</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.chatImageEnabled}
                  onChange={(e) => void saveConfigPatch({ chatImageEnabled: e.target.checked })}
                />
              </div>
              <div className="switch-row">
                <div>
                  <div>对话动作联动</div>
                  <div className="muted">模型回复时自动触发对应的宠物动画</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.chatAnimationEnabled}
                  onChange={(e) => void saveConfigPatch({ chatAnimationEnabled: e.target.checked })}
                />
              </div>
              <div className="switch-row">
                <div>
                  <div>碎碎念随机配图</div>
                  <div className="muted">自动或手动碎碎念时概率附带宠物表情包</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.whisperImageEnabled}
                  onChange={(e) => void saveConfigPatch({ whisperImageEnabled: e.target.checked })}
                />
              </div>
            </div>
          </>
        )}

        {tab === 'voice' && (
          <>
            <div className="card">
              <div className="card-title">语音朗读（TTS）</div>
              <div className="switch-row">
                <div>
                  <div>启用自动语音朗读</div>
                  <div className="muted">对话回复与手动碎碎念自动念出来（关闭后仍可点聊天窗喇叭单句试听）</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.voiceEnabled}
                  onChange={(e) => void saveConfigPatch({ voiceEnabled: e.target.checked })}
                />
              </div>
              <div className="switch-row">
                <div>
                  <div>定时碎碎念也念出来</div>
                  <div className="muted">默认关闭，避免后台突然出声打扰</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.voiceWhisperEnabled}
                  onChange={(e) => void saveConfigPatch({ voiceWhisperEnabled: e.target.checked })}
                />
              </div>
              <div className="switch-row">
                <div>
                  <div>待办到期提醒念出来</div>
                  <div className="muted">待办提醒弹气泡时一并语音播报</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.voiceTodoEnabled}
                  onChange={(e) => void saveConfigPatch({ voiceTodoEnabled: e.target.checked })}
                />
              </div>
              <div className="field" style={{ marginTop: 12 }}>
                <label>音色选择（内置 Edge 免费可用，DeepSeek 需下方语音 Key）</label>
                <div className="row">
                  <select
                    value={config.voiceName}
                    onChange={(e) => void saveConfigPatch({ voiceName: e.target.value })}
                  >
                    {voices.providers.map((group) => (
                      <optgroup key={group.id} label={group.name}>
                        {group.voices.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                            {v.tag ? `（${v.tag}）` : ''}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void speakText('你好呀，今天也要元气满满哦！', config.voiceName)}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    🔊 试听
                  </button>
                </div>
              </div>
              <div className="field">
                <label>朗读音量（{Math.round(config.voiceVolume * 100)}%）</label>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={config.voiceVolume}
                  onChange={(e) => void saveConfigPatch({ voiceVolume: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="card">
              <div className="card-title">
                <span>语音识别（ASR）与 DeepSeek 语音 Key</span>
                <span className="badge">
                  {ai.hasDeepseekVoiceKey ? `独立 Key (${ai.deepseekVoiceKeyHint})` : '未单设（DeepSeek 服务商时自动复用）'}
                </span>
              </div>
              <div className="muted" style={{ marginBottom: 10 }}>
                使用聊天窗「🎤 说话」或按住 <code>M</code> 语音输入、以及 DeepSeek 音色时，需要可用的 DeepSeek API Key。如果主 AI 选的是其他服务商，可在此单独填写 DeepSeek Key。
              </div>
              <div className="row">
                <input
                  type="password"
                  value={dsVoiceKey}
                  onChange={(e) => setDsVoiceKey(e.target.value)}
                  placeholder="sk-...（仅用于 DeepSeek 语音合成与识别）"
                />
                <button type="button" className="primary" onClick={() => void handleSaveAi()} style={{ whiteSpace: 'nowrap' }}>
                  保存 Key
                </button>
                {ai.hasDeepseekVoiceKey && (
                  <button
                    type="button"
                    className="danger"
                    onClick={async () => {
                      const res = await bridge.saveAiSettings({ clearDeepseekVoiceKey: true });
                      setBundle((prev) => (prev ? { ...prev, ai: res.ai } : prev));
                      showToast('已清空 DeepSeek 语音 Key');
                    }}
                  >
                    清空
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        {tab === 'appearance' && (
          <>
            <div className="card">
              <div className="card-title">外观、气泡与天气</div>
              <div className="grid-2">
                <div className="field">
                  <label>气泡字体</label>
                  <select
                    value={config.font.family}
                    onChange={(e) => void saveConfigPatch({ font: { ...config.font, family: e.target.value } })}
                  >
                    {FONT_PRESETS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>气泡字号（{config.font.size}px）</label>
                  <input
                    type="range"
                    min={11}
                    max={22}
                    value={config.font.size}
                    onChange={(e) => void saveConfigPatch({ font: { ...config.font, size: Number(e.target.value) } })}
                  />
                </div>
                <div className="field">
                  <label>笔记气泡面板大小</label>
                  <select
                    value={config.notePanelScale}
                    onChange={(e) => void saveConfigPatch({ notePanelScale: e.target.value as AppConfig['notePanelScale'] })}
                  >
                    {NOTE_PANEL_SCALES.map((s) => (
                      <option key={s} value={s}>
                        {NOTE_SCALE_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>天气城市手动覆盖（留空则自动定位）</label>
                  <input
                    key={`env-city-${config.environmentCity}`}
                    type="text"
                    defaultValue={config.environmentCity}
                    placeholder="例如：上海 / 北京"
                    onBlur={(e) => void saveConfigPatch({ environmentCity: e.target.value.trim() })}
                  />
                </div>
              </div>
              <div className="switch-row">
                <span>点击宠物播放音效</span>
                <input
                  type="checkbox"
                  checked={config.clickSoundEnabled}
                  onChange={(e) => void saveConfigPatch({ clickSoundEnabled: e.target.checked })}
                />
              </div>
              <div className="switch-row">
                <span>鼠标悬停显示宠物名牌</span>
                <input
                  type="checkbox"
                  checked={config.nameTooltipEnabled}
                  onChange={(e) => void saveConfigPatch({ nameTooltipEnabled: e.target.checked })}
                />
              </div>
              <div className="switch-row">
                <span>锁定在当前屏幕内（禁止跨屏漫游与甩抛）</span>
                <input
                  type="checkbox"
                  checked={config.confineToScreen}
                  onChange={(e) => void saveConfigPatch({ confineToScreen: e.target.checked })}
                />
              </div>
            </div>

            <div className="card">
              <div className="card-title">
                <span>拖拽与抛掷物理手感</span>
                <button
                  type="button"
                  onClick={() => void saveConfigPatch({ physics: { ...DEFAULT_PHYSICS } }, '已恢复默认物理参数')}
                >
                  恢复默认
                </button>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>重力加速度（{config.physics.gravity}）</label>
                  <input
                    type="range"
                    min={400}
                    max={4000}
                    step={100}
                    value={config.physics.gravity}
                    onChange={(e) =>
                      void saveConfigPatch({ physics: { ...config.physics, gravity: Number(e.target.value) } })
                    }
                  />
                </div>
                <div className="field">
                  <label>碰撞反弹系数（{config.physics.restitution}）</label>
                  <input
                    type="range"
                    min={0.1}
                    max={0.95}
                    step={0.05}
                    value={config.physics.restitution}
                    onChange={(e) =>
                      void saveConfigPatch({ physics: { ...config.physics, restitution: Number(e.target.value) } })
                    }
                  />
                </div>
                <div className="field">
                  <label>甩抛力度倍率（{config.physics.throwPower}）</label>
                  <input
                    type="range"
                    min={0.4}
                    max={2.0}
                    step={0.1}
                    value={config.physics.throwPower}
                    onChange={(e) =>
                      void saveConfigPatch({ physics: { ...config.physics, throwPower: Number(e.target.value) } })
                    }
                  />
                </div>
                <div className="field">
                  <label>接触面摩擦系数（{config.physics.groundFriction}）</label>
                  <input
                    type="range"
                    min={0}
                    max={6}
                    step={0.25}
                    value={config.physics.groundFriction}
                    onChange={(e) =>
                      void saveConfigPatch({ physics: { ...config.physics, groundFriction: Number(e.target.value) } })
                    }
                  />
                </div>
              </div>
              <div className="switch-row">
                <span>顶部反弹</span>
                <input
                  type="checkbox"
                  checked={config.physics.ceilingBounce}
                  onChange={(e) =>
                    void saveConfigPatch({ physics: { ...config.physics, ceilingBounce: e.target.checked } })
                  }
                />
              </div>
              <div className="switch-row">
                <span>多宠物互相碰撞</span>
                <input
                  type="checkbox"
                  checked={config.physics.petCollision}
                  onChange={(e) =>
                    void saveConfigPatch({ physics: { ...config.physics, petCollision: e.target.checked } })
                  }
                />
              </div>
            </div>

            <div className="card">
              <div className="card-title">
                <span>启动、数据与便携模式</span>
                <span className="badge">{bundle.isPortable ? '便携模式（程序目录）' : '系统标准目录'}</span>
              </div>
              <div className="switch-row">
                <div>
                  <div>开机自启</div>
                  <div className="muted">登录系统时自动在后台启动 my-pet</div>
                </div>
                <input
                  type="checkbox"
                  checked={bundle.autostart}
                  onChange={async (e) => {
                    const next = e.target.checked;
                    const res = await bridge.setAutostart(next);
                    if (res.ok) {
                      setBundle(res.bundle);
                      showToast(next ? '已开启开机自启' : '已关闭开机自启');
                    } else {
                      showToast(`设置失败：${res.message}`);
                    }
                  }}
                />
              </div>
              <div className="switch-row">
                <div>
                  <div>便携模式（配置存程序目录）</div>
                  <div className="muted">开启后数据保存到程序同级 data 目录，切换后自动重启生效</div>
                </div>
                <input
                  type="checkbox"
                  checked={bundle.isPortable}
                  onChange={(e) => {
                    const next = e.target.checked;
                    if (!window.confirm(`确定${next ? '开启' : '关闭'}便携模式并重启 my-pet？`)) return;
                    void bridge.setPortableMode(next);
                  }}
                />
              </div>
              <div className="muted" style={{ margin: '12px 0 10px', wordBreak: 'break-all' }}>
                当前数据根：<code>{bundle.dataRoot}</code>（包含配置、宠物包、聊天记录、待办、笔记与日志）
              </div>
              <button type="button" onClick={() => void bridge.openDataDir()}>
                📂 在文件夹中打开数据目录
              </button>
            </div>
          </>
        )}
      </main>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
