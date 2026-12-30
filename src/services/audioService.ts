/**
 * Zero-dependency audio utilities for Stable:
 * - Browser-native Web Speech synthesis (per-character voice, pitch, rate)
 * - OpenAI-compatible TTS via `/api/audio/speech`
 * - OpenAI-compatible STT dictation via `/api/audio/transcriptions`
 */

let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;

export function stopAllSpeech(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.src = '';
    } catch {
      // ignore
    }
    activeAudioEl = null;
  }
  if (activeAudioUrl) {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch {
      // ignore
    }
    activeAudioUrl = null;
  }
}

export function listBrowserVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  try {
    return window.speechSynthesis.getVoices();
  } catch {
    return [];
  }
}

export function speakWithBrowserTts(
  text: string,
  options?: {
    voiceUri?: string;
    pitch?: number;
    rate?: number;
    onEnd?: () => void;
    onError?: () => void;
  }
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  const clean = text.trim();
  if (!clean) return false;
  stopAllSpeech();
  const utt = new SpeechSynthesisUtterance(clean);
  if (options?.voiceUri) {
    const match = listBrowserVoices().find((v) => v.voiceURI === options.voiceUri);
    if (match) utt.voice = match;
  }
  if (typeof options?.pitch === 'number' && Number.isFinite(options.pitch)) {
    utt.pitch = Math.min(2, Math.max(0.5, options.pitch));
  }
  if (typeof options?.rate === 'number' && Number.isFinite(options.rate)) {
    utt.rate = Math.min(2, Math.max(0.5, options.rate));
  }
  utt.onend = () => options?.onEnd?.();
  utt.onerror = () => options?.onError?.();
  window.speechSynthesis.speak(utt);
  return true;
}

export async function speakWithOpenAiTts(options: {
  baseUrl: string;
  apiKey?: string;
  model?: string;
  voice?: string;
  speed?: number;
  text: string;
  accessToken?: string;
  onEnd?: () => void;
  onError?: (err: string) => void;
}): Promise<void> {
  const clean = options.text.trim().slice(0, 4096);
  if (!clean) return;
  stopAllSpeech();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.accessToken) headers['X-Stable-Token'] = options.accessToken;
  const res = await fetch('/api/audio/speech', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      baseUrl: options.baseUrl,
      apiKey: options.apiKey || undefined,
      model: options.model || 'tts-1',
      voice: options.voice || 'alloy',
      speed: options.speed ?? 1.0,
      input: clean,
      responseFormat: 'mp3',
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const msg = err?.error || `Speech synthesis failed (${res.status}).`;
    options.onError?.(msg);
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  activeAudioUrl = url;
  activeAudioEl = audio;
  audio.onended = () => {
    stopAllSpeech();
    options.onEnd?.();
  };
  audio.onerror = () => {
    stopAllSpeech();
    options.onError?.('Could not play generated audio.');
  };
  try {
    await audio.play();
  } catch (err) {
    if (activeAudioEl === audio) {
      stopAllSpeech();
    } else {
      URL.revokeObjectURL(url);
    }
    throw err;
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    binary += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function transcribeAudioBlob(options: {
  blob: Blob;
  baseUrl: string;
  apiKey?: string;
  model?: string;
  language?: string;
  accessToken?: string;
}): Promise<string> {
  const audioBase64 = await blobToBase64(options.blob);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.accessToken) headers['X-Stable-Token'] = options.accessToken;
  const res = await fetch('/api/audio/transcriptions', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      baseUrl: options.baseUrl,
      apiKey: options.apiKey || undefined,
      model: options.model || 'whisper-1',
      audioBase64,
      mimeType: options.blob.type || 'audio/webm',
      language: options.language || undefined,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Audio transcription failed (${res.status}).`);
  }
  return typeof data?.text === 'string' ? data.text.trim() : '';
}
