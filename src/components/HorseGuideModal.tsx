import React, { useEffect, useLayoutEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react';
import type { BackendConfig, BackendKind, UserPersona } from '../types/stable';
import { StableHorseLogo } from './StableHorseLogo';

interface HorseQuickstartModalProps {
  open: boolean;
  layoutId?: string;
  config: BackendConfig;
  persona: UserPersona;
  onSaveProvider: (next: { backend: BackendKind; apiKey?: string; baseUrl?: string }) => void;
  onSavePersona: (next: { name: string; description: string }) => void;
  onFinishToTour: () => void;
  onSkip: () => void;
}

const PROVIDER_CHOICES: Array<{ id: BackendKind; label: string; hint: string }> = [
  { id: 'gemini', label: 'Google Gemini', hint: 'Fast cloud API via AI Studio key' },
  { id: 'anthropic', label: 'Anthropic Claude', hint: 'Native Messages API' },
  { id: 'openai', label: 'OpenAI-compatible', hint: 'OpenRouter, DeepSeek, Groq, vLLM' },
  { id: 'llamacpp', label: 'llama.cpp (local)', hint: 'Local HTTP server on your machine' },
];

export const HorseQuickstartModal: React.FC<HorseQuickstartModalProps> = ({
  open,
  layoutId = 'studio-classic',
  config,
  persona,
  onSaveProvider,
  onSavePersona,
  onFinishToTour,
  onSkip,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [backend, setBackend] = useState<BackendKind>(config.activeBackend);
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(
    config.activeBackend === 'llamacpp'
      ? config.llamaCpp.baseUrl
      : config.openaiCompat.baseUrl
  );
  const [personaName, setPersonaName] = useState(persona.name || 'Traveler');
  const [personaDesc, setPersonaDesc] = useState(persona.description || '');

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setBackend(config.activeBackend);
    setApiKey('');
    setBaseUrl(
      config.activeBackend === 'llamacpp'
        ? config.llamaCpp.baseUrl
        : config.openaiCompat.baseUrl
    );
    setPersonaName(persona.name || 'Traveler');
    setPersonaDesc(persona.description || '');
  }, [open, config.activeBackend, config.llamaCpp.baseUrl, config.openaiCompat.baseUrl, persona.name, persona.description]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onSkip();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onSkip]);

  if (!open) return null;

  const needsBaseUrl = backend === 'openai' || backend === 'llamacpp';

  const handleNextFromProvider = () => {
    const trimmedKey = apiKey.trim();
    const trimmedUrl = baseUrl.trim();
    onSaveProvider({
      backend,
      ...(trimmedKey ? { apiKey: trimmedKey } : {}),
      ...(needsBaseUrl && trimmedUrl ? { baseUrl: trimmedUrl } : {}),
    });
    setStep(2);
  };

  const handleNextFromPersona = () => {
    onSavePersona({
      name: personaName.trim() || 'Traveler',
      description: personaDesc.trim(),
    });
    setStep(3);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Stable Quickstart"
    >
      <div
        data-testid="horse-quickstart-modal"
        className="w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]"
      >
        {/* Horse Narrator Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)]/60">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[var(--bg-active)] border border-[var(--accent)]/40 flex items-center justify-center text-[var(--accent)] shrink-0">
              <StableHorseLogo layoutId={layoutId} className="w-6 h-6" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="text-[11px] font-medium text-[var(--accent)]">
                Stable Guide · Step {step} of 3
              </div>
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                {step === 1
                  ? 'Welcome to the Stable. Pick your AI connection.'
                  : step === 2
                    ? 'Who are you in the story?'
                    : 'All saddled up—let me show you around Settings.'}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onSkip}
            aria-label="Skip quickstart"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {step === 1 && (
            <>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Choose the model provider you want to chat through. You can change or fine-tune this anytime in Provider, or skip for now and explore offline.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {PROVIDER_CHOICES.map((choice) => {
                  const selected = backend === choice.id;
                  return (
                    <button
                      key={choice.id}
                      type="button"
                      onClick={() => setBackend(choice.id)}
                      className={`min-h-[44px] text-left rounded-xl border px-3.5 py-2.5 transition-colors ${
                        selected
                          ? 'border-[var(--accent)] bg-[var(--bg-active)]/60'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-app)]/40 hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <div className="text-xs font-semibold text-[var(--text-primary)]">
                        {choice.label}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        {choice.hint}
                      </div>
                    </button>
                  );
                })}
              </div>

              {needsBaseUrl && (
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[var(--text-muted)]">
                    Server Base URL
                  </label>
                  <input
                    type="url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={
                      backend === 'llamacpp'
                        ? 'http://127.0.0.1:8080'
                        : 'https://openrouter.ai/api/v1'
                    }
                    className="w-full min-h-[44px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[var(--text-muted)]">
                  API Key (optional — stored encrypted in your local vault)
                </label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Paste API key or leave blank for later"
                  className="w-full min-h-[44px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                This is your default Persona—characters use your name and description whenever{' '}
                <code className="font-mono text-[var(--accent)]">{'{{user}}'}</code> appears.
              </p>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[var(--text-muted)]">
                  Persona Name
                </label>
                <input
                  type="text"
                  value={personaName}
                  onChange={(e) => setPersonaName(e.target.value)}
                  placeholder="e.g. Rowan"
                  className="w-full min-h-[44px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[var(--text-muted)]">
                  Short Bio (optional)
                </label>
                <textarea
                  rows={3}
                  value={personaDesc}
                  onChange={(e) => setPersonaDesc(e.target.value)}
                  placeholder="How you look, carry yourself, or your role in the story…"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none resize-y"
                />
              </div>
            </>
          )}

          {step === 3 && (
            <div className="space-y-3 text-xs text-[var(--text-secondary)] leading-relaxed">
              <p>
                Next I’ll drop you onto <strong className="text-[var(--text-primary)]">Settings</strong> and spotlight the best parts of Stable—so you know right where{' '}
                <strong className="text-[var(--text-primary)]">Tack Room</strong>,{' '}
                <strong className="text-[var(--text-primary)]">Extras Tab</strong>,{' '}
                <strong className="text-[var(--text-primary)]">21 Layouts</strong>, and{' '}
                <strong className="text-[var(--text-primary)]">Ultra Zen Mode</strong> live.
              </p>
              <p className="text-[var(--text-muted)]">
                Tip: anytime you want this tour again, tap either horse emblem{' '}
                <strong className="text-[var(--text-primary)]">five times</strong>—one in the top navigation bar, and one beside the Settings title.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5">
          {step === 1 ? (
            <button
              type="button"
              onClick={onSkip}
              className="min-h-[44px] px-3 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Skip setup
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
          )}

          {step === 1 && (
            <button
              type="button"
              onClick={handleNextFromProvider}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
            >
              <span>Next: Persona</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}

          {step === 2 && (
            <button
              type="button"
              onClick={handleNextFromPersona}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
            >
              <span>Next: Tour Settings</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}

          {step === 3 && (
            <button
              type="button"
              data-testid="quickstart-finish-btn"
              onClick={onFinishToTour}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Open Settings Tour</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

interface TourStepSpec {
  target: string;
  title: string;
  body: string;
}

const TOUR_STEPS: TourStepSpec[] = [
  {
    target: 'nav-bar',
    title: 'Top Bar Navigators',
    body: 'Jump between System prompts, Characters, Personas, Lorebooks, Provider, and Settings from here. Want it even cleaner? Extras lets you hide these text labels for an icon-only bar.',
  },
  {
    target: 'tack-room',
    title: 'Tack Room — Module Window Manager',
    body: 'Opens Stable’s focused module window. Scan your /modules folder or import declarative packs (Status HUD, Affinity Tracker, Slow-Burn Pacer, Scene Stamp). Default is OFF, with a layout-matched activation effect when switched on—and uninstalling keeps packs safely in your locker.',
  },
  {
    target: 'extras-tab',
    title: 'Extras Tab',
    body: 'Flips on the optional Extras tab for power toggles—chatbox buttons, sidebar tabs, icon-only top nav, custom *\\ commands, Regex Rules, and the Scratchpad whiteboard.',
  },
  {
    target: 'customize-layout',
    title: 'Appearance & Customize…',
    body: 'Swap across 21 full CSS layouts and paired dark/light themes. Pick your own formatting colors or fonts and Stable marks them Custom—so changing layouts keeps your palette intact.',
  },
  {
    target: 'ultra-zen',
    title: 'Ultra Zen Mode',
    body: 'Tucked right below Customize since it reshapes the whole frame: replaces the top bar outside chats with a draggable right-edge droplet navigator, and condenses chat header controls into a sleek skewer menu.',
  },
  {
    target: 'cross-device-sync',
    title: 'Cross-Device Sync',
    body: 'Opt-in encrypted delta snapshots so you can sync only what changed across devices—without sending full libraries every time. Toggle it off anytime to keep everything pure local.',
  },
];

interface HorseSpotlightTourProps {
  open: boolean;
  layoutId?: string;
  onClose: () => void;
}

export const HorseSpotlightTour: React.FC<HorseSpotlightTourProps> = ({
  open,
  layoutId = 'studio-classic',
  onClose,
}) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (open) setStepIdx(0);
  }, [open]);

  const activeStep = TOUR_STEPS[stepIdx] ?? TOUR_STEPS[0];

  useLayoutEffect(() => {
    if (!open || !activeStep) return;

    const findTarget = (): HTMLElement | null =>
      document.querySelector<HTMLElement>(`[data-tour-target="${activeStep.target}"]`);

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const el = findTarget();
    if (el) {
      el.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'center',
      });
    }

    const measure = () => {
      const target = findTarget();
      if (!target) {
        setRect(null);
        return;
      }
      const nextRect = target.getBoundingClientRect();
      if (nextRect.width === 0 && nextRect.height === 0) {
        setRect(null);
        return;
      }
      setRect(nextRect);
    };

    measure();
    const raf1 = window.requestAnimationFrame(measure);
    const t1 = window.setTimeout(measure, 280);
    const t2 = window.setTimeout(measure, 520);

    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, activeStep]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') {
        setStepIdx((i) => Math.min(TOUR_STEPS.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setStepIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !activeStep) return null;

  const isTargetInLowerHalf =
    rect !== null && rect.top + rect.height / 2 > window.innerHeight * 0.52;
  const pad = 6;

  return (
    <div
      className="fixed inset-0 z-[64]"
      role="dialog"
      aria-modal="true"
      aria-label="Stable guided spotlight tour"
    >
      {/* Dimmed backdrop when no live target rect is available */}
      {!rect && <div className="fixed inset-0 bg-black/65" onClick={onClose} />}

      {/* Click-blocker overlay around spotlight */}
      {rect && (
        <>
          <div className="fixed inset-0 z-[64]" onClick={onClose} />
          <div
            aria-hidden="true"
            className="stable-tour-spotlight"
            style={{
              top: Math.max(4, rect.top - pad),
              left: Math.max(4, rect.left - pad),
              width: Math.max(0, Math.min(window.innerWidth - 8, rect.width + pad * 2)),
              height: Math.max(0, Math.min(window.innerHeight - 8, rect.height + pad * 2)),
            }}
          />
        </>
      )}

      {/* Docked Horse Dialogue Card */}
      <div
        data-testid="horse-spotlight-card"
        className={`fixed left-1/2 -translate-x-1/2 z-[66] w-[calc(100vw-1.5rem)] max-w-md rounded-2xl border border-[var(--accent)]/60 bg-[var(--bg-surface)] p-4 shadow-2xl space-y-3 ${
          isTargetInLowerHalf ? 'top-4 sm:top-6' : 'bottom-4 sm:bottom-6'
        }`}
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--bg-active)] border border-[var(--accent)]/40 flex items-center justify-center text-[var(--accent)] shrink-0">
            <StableHorseLogo layoutId={layoutId} className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-[11px] font-medium text-[var(--accent)]">
              Stable Guide · {stepIdx + 1} of {TOUR_STEPS.length}
            </div>
            <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              {activeStep.title}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {activeStep.body}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tour"
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-2.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            Skip
          </button>

          <div className="flex items-center gap-1.5">
            {stepIdx > 0 && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                className="min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
            )}
            <button
              type="button"
              data-testid="tour-next-btn"
              onClick={() => {
                if (stepIdx >= TOUR_STEPS.length - 1) onClose();
                else setStepIdx((i) => i + 1);
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
            >
              <span>{stepIdx >= TOUR_STEPS.length - 1 ? 'Done' : 'Next'}</span>
              {stepIdx >= TOUR_STEPS.length - 1 ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <ArrowRight className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
