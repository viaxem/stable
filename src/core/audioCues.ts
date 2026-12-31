/**
 * Lightweight zero-asset WebAudio cue synthesizer for Tack Room LoreScript v2.
 * Silently no-ops on SSR, headless tests, or browsers blocking autoplay.
 */
export type TackRoomAudioCueName = 'chime' | 'dice' | 'click' | 'alert' | 'warm' | 'page';

const VALID_AUDIO_CUES: ReadonlySet<string> = new Set([
  'chime',
  'dice',
  'click',
  'alert',
  'warm',
  'page',
]);

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedCtx || sharedCtx.state === 'closed') {
      sharedCtx = new Ctor();
    }
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => undefined);
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

export function isValidAudioCue(name: string): name is TackRoomAudioCueName {
  return VALID_AUDIO_CUES.has(name);
}

export function playTackRoomAudioCue(cue: TackRoomAudioCueName): void {
  if (!isValidAudioCue(cue)) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const scheduleTone = (
    freq: number,
    endFreq: number,
    startOffset: number,
    duration: number,
    gainPeak: number,
    type: OscillatorType = 'sine'
  ) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now + startOffset);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + startOffset + duration);
    }
    gain.gain.setValueAtTime(0.0001, now + startOffset);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + startOffset);
    osc.stop(now + startOffset + duration + 0.02);
  };

  try {
    switch (cue) {
      case 'chime':
        scheduleTone(587.33, 587.33, 0, 0.22, 0.045, 'sine');
        scheduleTone(880, 880, 0.06, 0.28, 0.032, 'triangle');
        break;
      case 'warm':
        scheduleTone(392, 440, 0, 0.26, 0.035, 'sine');
        scheduleTone(523.25, 523.25, 0.08, 0.32, 0.026, 'sine');
        break;
      case 'dice':
        scheduleTone(310, 180, 0, 0.045, 0.05, 'triangle');
        scheduleTone(420, 260, 0.05, 0.05, 0.04, 'triangle');
        scheduleTone(520, 340, 0.1, 0.06, 0.035, 'sine');
        break;
      case 'click':
        scheduleTone(660, 440, 0, 0.04, 0.03, 'triangle');
        break;
      case 'alert':
        scheduleTone(440, 370, 0, 0.14, 0.045, 'sawtooth');
        scheduleTone(370, 330, 0.1, 0.16, 0.03, 'triangle');
        break;
      case 'page':
        scheduleTone(280, 420, 0, 0.075, 0.025, 'sine');
        break;
    }
  } catch {
    // Ignore autoplay or WebAudio hardware failures cleanly.
  }
}
