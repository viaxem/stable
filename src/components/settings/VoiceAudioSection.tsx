import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  List,
  Play,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type { TtsEngineId, UserSettings } from '../../types/sable';
import {
  KOKORO_VOICES,
  PIPER_VOICES,
  TTS_ENGINE_META,
  clearNeuralVoiceCache,
  detectWebGpuCapability,
  getKokoroCacheStatus,
  getNeuralVoiceCacheSummary,
  isPiperVoiceCached,
  listCachedNeuralVoiceItems,
  removeCachedNeuralVoice,
  type NeuralCacheSummary,
} from '../../core/voicePipeline';
import {
  downloadKokoroPack,
  downloadPiperPack,
  speakWithSmartPipeline,
  stopAllSpeech,
} from '../../services/audioService';
import { getAccessToken, resolveSecretKey, type SableStoreState } from '../../services/storage';
import { BetaLabel } from '../BetaLabel';
import { SegmentedToggle } from '../SegmentedToggle';
import { ThemedSelect } from '../ui/ThemedSelect';

interface VoiceAudioSectionProps {
  store: SableStoreState;
  settings: UserSettings;
  isOutrider?: boolean;
  onPatchSettings: (patch: Partial<UserSettings>) => void;
  onNotify: (msg: string) => void;
}

const ENGINE_GROUPS: Array<{ title: string; ids: TtsEngineId[] }> = [
  { title: 'Local Browser Neural (Opt-in)', ids: ['kokoro', 'piper'] },
  { title: 'Remote & Cloud Audio', ids: ['chatterbox', 'openai'] },
  { title: 'Built-in OS', ids: ['browser'] },
];

const TEXT_DEBOUNCE_MS = 400;

export const VoiceAudioSection: React.FC<VoiceAudioSectionProps> = ({
  store,
  settings,
  isOutrider = false,
  onPatchSettings,
  onNotify,
}) => {
  const [engineModalOpen, setEngineModalOpen] = useState(false);
  const [showVoicesList, setShowVoicesList] = useState(false);
  const [voiceCache, setVoiceCache] = useState<NeuralCacheSummary | null>(null);
  const [webGpuInfo, setWebGpuInfo] = useState<{
    checked: boolean;
    supported: boolean;
    adapterLabel?: string;
  }>({ checked: false, supported: false });
  const [voiceDlLabel, setVoiceDlLabel] = useState<string | null>(null);
  const [voiceDlPct, setVoiceDlPct] = useState(0);
  const [isTestingVoice, setIsTestingVoice] = useState(false);

  // Local state + debounced commits for free-text inputs so edits save smoothly without lag
  const [chatterboxUrlText, setChatterboxUrlText] = useState(settings.chatterboxUrl ?? '');
  const [ttsModelText, setTtsModelText] = useState(settings.ttsModel ?? 'tts-1');
  const [ttsVoiceText, setTtsVoiceText] = useState(settings.ttsVoice ?? 'alloy');
  const [sttModelText, setSttModelText] = useState(settings.sttModel ?? 'whisper-1');
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPatchRef = useRef<Partial<UserSettings> | null>(null);
  const onPatchRef = useRef(onPatchSettings);
  onPatchRef.current = onPatchSettings;

  useEffect(() => {
    setChatterboxUrlText(settings.chatterboxUrl ?? '');
  }, [settings.chatterboxUrl]);
  useEffect(() => {
    setTtsModelText(settings.ttsModel ?? 'tts-1');
  }, [settings.ttsModel]);
  useEffect(() => {
    setTtsVoiceText(settings.ttsVoice ?? 'alloy');
  }, [settings.ttsVoice]);
  useEffect(() => {
    setSttModelText(settings.sttModel ?? 'whisper-1');
  }, [settings.sttModel]);

  const flushPendingTextPatch = () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (pendingPatchRef.current) {
      const patch = pendingPatchRef.current;
      pendingPatchRef.current = null;
      onPatchRef.current(patch);
    }
  };

  const queueTextPatch = (patch: Partial<UserSettings>) => {
    pendingPatchRef.current = { ...(pendingPatchRef.current ?? {}), ...patch };
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      flushPendingTextPatch();
    }, TEXT_DEBOUNCE_MS);
  };

  useEffect(() => {
    return () => {
      flushPendingTextPatch();
      stopAllSpeech();
    };
  }, []);

  useEffect(() => {
    if (!settings.enableVoiceAndAudio) return;
    let cancelled = false;
    void getNeuralVoiceCacheSummary().then((summary) => {
      if (!cancelled) setVoiceCache(summary);
    });
    void detectWebGpuCapability().then((info) => {
      if (!cancelled) {
        setWebGpuInfo({
          checked: true,
          supported: info.supported,
          adapterLabel: info.adapterLabel,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [settings.enableVoiceAndAudio]);

  const activeEngine: TtsEngineId = settings.ttsProvider ?? 'browser';
  const activeEngineMeta = TTS_ENGINE_META[activeEngine] ?? TTS_ENGINE_META.browser;
  const activeKokoroVoice = settings.kokoroVoice ?? 'af_heart';
  const activePiperVoice = settings.piperVoice ?? 'en_US-lessac-medium';

  const kokoroStatus = useMemo(
    () =>
      getKokoroCacheStatus(
        voiceCache,
        activeKokoroVoice,
        settings.ttsComputeBackend,
        webGpuInfo.supported
      ),
    [voiceCache, activeKokoroVoice, settings.ttsComputeBackend, webGpuInfo.supported]
  );

  const piperCached = useMemo(
    () => isPiperVoiceCached(voiceCache, activePiperVoice),
    [voiceCache, activePiperVoice]
  );

  const cachedItems = useMemo(() => listCachedNeuralVoiceItems(voiceCache), [voiceCache]);

  const kokoroOptions = useMemo(
    () =>
      KOKORO_VOICES.map((v) => ({
        value: v.id,
        label: v.label,
        hint: v.lang,
        badge: voiceCache?.cachedVoices.includes(`kokoro:${v.id}`) ? 'Cached' : undefined,
      })),
    [voiceCache]
  );

  const piperOptions = useMemo(
    () =>
      PIPER_VOICES.map((v) => ({
        value: v.id,
        label: v.label,
        hint: `${v.lang} · ~${v.approxMb} MB`,
        badge: voiceCache?.cachedVoices.includes(`piper:${v.id}`) ? 'Cached' : undefined,
      })),
    [voiceCache]
  );

  const refreshCache = async () => {
    setVoiceCache(await getNeuralVoiceCacheSummary());
  };

  const handleTestVoice = () => {
    if (isTestingVoice) {
      stopAllSpeech();
      setIsTestingVoice(false);
      return;
    }
    flushPendingTextPatch();
    setIsTestingVoice(true);
    const mergedSettings: UserSettings = {
      ...settings,
      chatterboxUrl: chatterboxUrlText,
      ttsModel: ttsModelText,
      ttsVoice: ttsVoiceText,
      sttModel: sttModelText,
    };
    const openAiBaseUrl = store.backendConfig.openaiCompat.baseUrl.trim();
    const openAiApiKey = resolveSecretKey(
      store.secrets,
      store.backendConfig.openaiCompat.secretId,
      store.backendConfig.openaiCompat.apiKey
    );
    void speakWithSmartPipeline({
      text: 'Hello! This is how your selected voice sounds in Stable.',
      settings: mergedSettings,
      openAiBaseUrl,
      openAiApiKey,
      accessToken: getAccessToken(),
      onEngineUsed: (engine, note) => {
        if (note && engine === 'browser' && activeEngine !== 'browser') {
          onNotify(`Using Browser Speech fallback: ${note}`);
        }
        if (engine === 'kokoro' || engine === 'piper') {
          void refreshCache();
        }
      },
      onEnd: () => setIsTestingVoice(false),
      onError: (msg) => {
        setIsTestingVoice(false);
        onNotify(msg);
      },
    }).catch((err) => {
      setIsTestingVoice(false);
      onNotify(err instanceof Error ? err.message : 'Voice test failed.');
    });
  };

  const handleDownloadKokoro = async () => {
    if (voiceDlLabel || kokoroStatus.fullyCached) return;
    try {
      setVoiceDlLabel('Kokoro');
      setVoiceDlPct(0);
      const res = await downloadKokoroPack(
        activeKokoroVoice,
        (pct) => setVoiceDlPct(pct),
        settings.ttsComputeBackend ?? 'auto'
      ).promise;
      await refreshCache();
      onNotify(
        `Kokoro ready (${res.device === 'webgpu' ? 'WebGPU' : 'WASM'}) — press Test Voice or Read Aloud to play locally.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setVoiceDlLabel(null);
      setVoiceDlPct(0);
    }
  };

  const handleDownloadPiper = async () => {
    if (voiceDlLabel || piperCached) return;
    try {
      setVoiceDlLabel('Piper');
      setVoiceDlPct(0);
      await downloadPiperPack(activePiperVoice, (pct) => setVoiceDlPct(pct)).promise;
      await refreshCache();
      onNotify('Piper voice ready — press Test Voice or Read Aloud to play locally.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setVoiceDlLabel(null);
      setVoiceDlPct(0);
    }
  };

  const kokoroButtonLabel =
    voiceDlLabel === 'Kokoro'
      ? `Kokoro ${voiceDlPct}%`
      : kokoroStatus.fullyCached
        ? 'Downloaded'
        : kokoroStatus.baseCached
          ? 'Download Voice (~1 MB)'
          : kokoroStatus.plan.device === 'webgpu'
            ? 'Download Kokoro (WebGPU)'
            : 'Download Kokoro (WASM)';

  const renderCachedInventory = () => (
    <div className="space-y-2 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          data-testid="toggle-show-voices-btn"
          aria-expanded={showVoicesList}
          onClick={() => setShowVoicesList((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
        >
          <List className="w-3 h-3 text-[var(--accent)]" />
          <span>Show voices ({cachedItems.length})</span>
          {showVoicesList ? (
            <ChevronDown className="w-3 h-3" />
          ) : (
            <ChevronRight className="w-3 h-3" />
          )}
        </button>

        {voiceCache && voiceCache.cachedUrls.length > 0 && (
          <button
            type="button"
            onClick={async () => {
              await clearNeuralVoiceCache();
              await refreshCache();
              onNotify('Cleared cached neural TTS voices.');
            }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-red-400 hover:bg-red-500/10 transition-colors"
          >
            <Trash2 className="w-3 h-3" />
            Clear cache
          </button>
        )}
      </div>

      {showVoicesList && (
        <div
          data-testid="downloaded-voices-list"
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)] overflow-hidden"
        >
          {cachedItems.length === 0 ? (
            <div className="px-3 py-2.5 text-[11px] text-[var(--text-muted)]">
              No local neural voices or model packs downloaded yet.
            </div>
          ) : (
            cachedItems.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 px-3 py-2 text-[11px]"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-[var(--text-primary)] truncate">
                    {item.label}
                  </div>
                  <div className="font-mono text-[10px] text-[var(--text-muted)]">
                    {item.engine === 'kokoro' ? 'Kokoro' : 'Piper'} · {item.kind === 'model' ? 'Model Pack' : 'Voice'} · {item.approxLabel}
                  </div>
                </div>
                {item.removable && (
                  <button
                    type="button"
                    aria-label={`Remove cached voice ${item.label}`}
                    onClick={async () => {
                      await removeCachedNeuralVoice(item.key);
                      await refreshCache();
                      onNotify(`Removed ${item.label} from cache`);
                    }}
                    className="inline-flex items-center justify-center rounded-md p-1.5 text-[var(--text-muted)] hover:text-red-400 hover:bg-red-500/10 transition-colors shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );

  return (
    <section
      aria-label="Voice and audio"
      className={isOutrider ? 'pt-1' : 'border-t border-[var(--border-subtle)] pt-5'}
    >
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5 text-[var(--accent)]" />
              Voice &amp; Audio
              <BetaLabel title="Experimental in-house TTS and STT voice integration." />
            </h2>
            <SegmentedToggle
              checked={Boolean(settings.enableVoiceAndAudio)}
              onChange={(checked) =>
                onPatchSettings({
                  enableVoiceAndAudio: checked,
                  ...(checked ? {} : { enableTts: false }),
                })
              }
              ariaLabel="Voice & Audio"
            />
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            {!settings.enableVoiceAndAudio
              ? 'Disabled — microphone and Read-Aloud (TTS) controls are hidden in chat.'
              : 'Enabled — microphone and Read-Aloud (TTS) controls appear in chat.'}
          </p>
        </div>

        {Boolean(settings.enableVoiceAndAudio) && (
          <>
            {/* Compact Provider-style TTS Engine Picker Trigger */}
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                  TTS Engine
                </div>
                <div className="text-[10px] text-[var(--text-muted)] truncate">
                  {activeEngineMeta.shortDesc}
                </div>
              </div>
              <button
                type="button"
                data-testid="open-tts-engine-modal-btn"
                onClick={() => setEngineModalOpen(true)}
                className="inline-flex min-h-[34px] max-w-[60%] items-center justify-between gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-hover)] transition-colors shrink-0"
              >
                <span className="truncate">{activeEngineMeta.label}</span>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              </button>
            </div>

            {/* Engine-scoped Controls */}
            {activeEngine === 'kokoro' && (
              <div
                data-testid="tts-panel-kokoro"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--text-primary)]">
                    Kokoro Local Neural Voice
                  </span>
                  <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                    {voiceCache
                      ? `${voiceCache.hasKokoroFp32Model ? 'GPU pack · ' : voiceCache.hasKokoroQ8Model ? 'WASM pack · ' : ''}${(voiceCache.totalBytes / (1024 * 1024)).toFixed(1)} MB cached`
                      : 'Checking cache...'}
                  </span>
                </div>

                {/* Hardware Accelerator Selector — WebGPU remains clickable when unavailable to inform user */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                    {webGpuInfo.checked
                      ? webGpuInfo.supported
                        ? `Accelerator (WebGPU ready${webGpuInfo.adapterLabel ? `: ${webGpuInfo.adapterLabel}` : ''})`
                        : 'Accelerator (WebGPU unavailable)'
                      : 'Accelerator'}
                  </span>
                  <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 gap-0.5">
                    {(
                      [
                        { id: 'auto', label: 'Auto' },
                        { id: 'webgpu', label: 'WebGPU' },
                        { id: 'wasm', label: 'WASM' },
                      ] as const
                    ).map((opt) => {
                      const isWebGpuOpt = opt.id === 'webgpu';
                      const webGpuUnavailable = isWebGpuOpt && webGpuInfo.checked && !webGpuInfo.supported;
                      const active = (settings.ttsComputeBackend ?? 'auto') === opt.id && !webGpuUnavailable;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`tts-backend-${opt.id}`}
                          aria-disabled={webGpuUnavailable ? 'true' : undefined}
                          onClick={() => {
                            if (webGpuUnavailable) {
                              onNotify(
                                'WebGPU is not detected on this browser or device. Use Auto or WASM (CPU) instead.'
                              );
                              return;
                            }
                            onPatchSettings({ ttsComputeBackend: opt.id });
                          }}
                          className={`rounded-md px-2 py-1 text-[10px] font-medium transition-colors ${
                            webGpuUnavailable
                              ? 'text-[var(--text-muted)] opacity-45 cursor-not-allowed line-through decoration-[var(--text-muted)]/60 hover:opacity-65'
                              : active
                                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-medium text-[var(--text-secondary)] mb-1">
                    Kokoro Voice
                  </label>
                  <ThemedSelect
                    value={activeKokoroVoice}
                    options={kokoroOptions}
                    ariaLabel="Kokoro voice"
                    testId="kokoro-voice-select"
                    onChange={(val) => onPatchSettings({ kokoroVoice: val })}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    data-testid="download-kokoro-btn"
                    disabled={Boolean(voiceDlLabel) || kokoroStatus.fullyCached}
                    onClick={() => void handleDownloadKokoro()}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-mono-tabular transition-colors ${
                      kokoroStatus.fullyCached
                        ? 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 text-[var(--text-muted)] opacity-60 cursor-not-allowed'
                        : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50'
                    }`}
                  >
                    {kokoroStatus.fullyCached ? (
                      <Check className="w-3 h-3 text-[var(--accent)]" />
                    ) : (
                      <Download className="w-3 h-3 text-[var(--accent)]" />
                    )}
                    {kokoroButtonLabel}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(voiceDlLabel)}
                    onClick={handleTestVoice}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
                  >
                    {isTestingVoice ? (
                      <>
                        <Square className="w-3 h-3 text-[var(--accent)] fill-current" />
                        Stop
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3 text-[var(--accent)]" />
                        Test Voice
                      </>
                    )}
                  </button>
                </div>

                {renderCachedInventory()}
              </div>
            )}

            {activeEngine === 'piper' && (
              <div
                data-testid="tts-panel-piper"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--text-primary)]">
                    Piper Lightweight Neural Voice
                  </span>
                  <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                    {voiceCache
                      ? `${(voiceCache.totalBytes / (1024 * 1024)).toFixed(1)} MB cached`
                      : 'Checking cache...'}
                  </span>
                </div>

                <div>
                  <label className="block text-[10px] font-medium text-[var(--text-secondary)] mb-1">
                    Piper Voice
                  </label>
                  <ThemedSelect
                    value={activePiperVoice}
                    options={piperOptions}
                    ariaLabel="Piper voice"
                    testId="piper-voice-select"
                    onChange={(val) => onPatchSettings({ piperVoice: val })}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    data-testid="download-piper-btn"
                    disabled={Boolean(voiceDlLabel) || piperCached}
                    onClick={() => void handleDownloadPiper()}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-mono-tabular transition-colors ${
                      piperCached
                        ? 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 text-[var(--text-muted)] opacity-60 cursor-not-allowed'
                        : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50'
                    }`}
                  >
                    {piperCached ? (
                      <Check className="w-3 h-3 text-[var(--accent)]" />
                    ) : (
                      <Download className="w-3 h-3 text-[var(--accent)]" />
                    )}
                    {voiceDlLabel === 'Piper'
                      ? `Piper ${voiceDlPct}%`
                      : piperCached
                        ? 'Downloaded'
                        : 'Download Piper Voice'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(voiceDlLabel)}
                    onClick={handleTestVoice}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
                  >
                    {isTestingVoice ? (
                      <>
                        <Square className="w-3 h-3 text-[var(--accent)] fill-current" />
                        Stop
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3 text-[var(--accent)]" />
                        Test Voice
                      </>
                    )}
                  </button>
                </div>

                {renderCachedInventory()}
              </div>
            )}

            {activeEngine === 'chatterbox' && (
              <div
                data-testid="tts-panel-chatterbox"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                      Chatterbox Remote URL (via proxy)
                    </label>
                    <input
                      type="url"
                      value={chatterboxUrlText}
                      onChange={(e) => {
                        setChatterboxUrlText(e.target.value);
                        queueTextPatch({ chatterboxUrl: e.target.value });
                      }}
                      onBlur={flushPendingTextPatch}
                      placeholder="https://your-chatterbox-server/v1"
                      className="w-full min-h-[34px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <label className="font-medium text-[var(--text-secondary)]">Exaggeration</label>
                      <span className="font-mono-tabular text-[var(--text-muted)]">
                        {(settings.chatterboxExaggeration ?? 0.5).toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={2}
                      step={0.05}
                      value={settings.chatterboxExaggeration ?? 0.5}
                      onChange={(e) =>
                        onPatchSettings({ chatterboxExaggeration: Number(e.target.value) })
                      }
                      className="w-full accent-[var(--accent)] mt-1.5"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleTestVoice}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)]"
                >
                  {isTestingVoice ? (
                    <>
                      <Square className="w-3 h-3 text-[var(--accent)] fill-current" />
                      Stop
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 text-[var(--accent)]" />
                      Test Voice
                    </>
                  )}
                </button>
              </div>
            )}

            {activeEngine === 'openai' && (
              <div
                data-testid="tts-panel-openai"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                      OpenAI TTS Model
                    </label>
                    <input
                      type="text"
                      value={ttsModelText}
                      onChange={(e) => {
                        setTtsModelText(e.target.value);
                        queueTextPatch({ ttsModel: e.target.value });
                      }}
                      onBlur={flushPendingTextPatch}
                      placeholder="tts-1 or gpt-4o-mini-tts"
                      className="w-full min-h-[34px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                      Default Voice
                    </label>
                    <input
                      type="text"
                      value={ttsVoiceText}
                      onChange={(e) => {
                        setTtsVoiceText(e.target.value);
                        queueTextPatch({ ttsVoice: e.target.value });
                      }}
                      onBlur={flushPendingTextPatch}
                      placeholder="alloy, nova, shimmer..."
                      className="w-full min-h-[34px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleTestVoice}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)]"
                >
                  {isTestingVoice ? (
                    <>
                      <Square className="w-3 h-3 text-[var(--accent)] fill-current" />
                      Stop
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 text-[var(--accent)]" />
                      Test Voice
                    </>
                  )}
                </button>
              </div>
            )}

            {activeEngine === 'browser' && (
              <div
                data-testid="tts-panel-browser"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 flex flex-wrap items-center justify-between gap-2.5"
              >
                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed flex-1 min-w-[180px]">
                  Uses your device&apos;s built-in speech voices instantly with zero downloads or API keys.
                </p>
                <button
                  type="button"
                  onClick={handleTestVoice}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)] shrink-0"
                >
                  {isTestingVoice ? (
                    <>
                      <Square className="w-3 h-3 text-[var(--accent)] fill-current" />
                      Stop
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 text-[var(--accent)]" />
                      Test Voice
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Shared Playback & Dictation Controls */}
            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--text-secondary)]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.ttsSentenceChunking !== false}
                      onChange={(e) => onPatchSettings({ ttsSentenceChunking: e.target.checked })}
                      className="accent-[var(--accent)]"
                    />
                    Sentence chunking
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.ttsAutoFallback !== false}
                      onChange={(e) => onPatchSettings({ ttsAutoFallback: e.target.checked })}
                      className="accent-[var(--accent)]"
                    />
                    Auto-fallback
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(settings.micVadAutoStop)}
                      onChange={(e) => onPatchSettings({ micVadAutoStop: e.target.checked })}
                      className="accent-[var(--accent)]"
                    />
                    Mic auto-stop (VAD)
                  </label>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <label className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                    STT Model
                  </label>
                  <input
                    type="text"
                    value={sttModelText}
                    onChange={(e) => {
                      setSttModelText(e.target.value);
                      queueTextPatch({ sttModel: e.target.value });
                    }}
                    onBlur={flushPendingTextPatch}
                    placeholder="whisper-1"
                    className="w-28 min-h-[30px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 text-[11px] font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Provider-style TTS Engine Modal Sheet */}
      {engineModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="TTS Engines"
          onClick={() => setEngineModalOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setEngineModalOpen(false);
          }}
          tabIndex={-1}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[85vh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 pt-4 pb-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                TTS Engine
              </h3>
              <button
                type="button"
                aria-label="Close TTS engine picker"
                onClick={() => setEngineModalOpen(false)}
                className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {ENGINE_GROUPS.map((group) => (
                <div key={group.title} className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)] px-0.5">
                    {group.title}
                  </div>
                  {group.ids.map((id) => {
                    const meta = TTS_ENGINE_META[id];
                    const selected = activeEngine === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        data-testid={`tts-engine-option-${id}`}
                        onClick={() => {
                          onPatchSettings({ ttsProvider: id });
                          setEngineModalOpen(false);
                        }}
                        className={`w-full text-left rounded-xl border p-3 transition-colors flex items-center justify-between gap-3 ${
                          selected
                            ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--text-primary)]">
                            {meta.label}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                            {meta.shortDesc}
                          </div>
                        </div>
                        {selected && <Check className="w-4 h-4 text-[var(--accent)] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
