let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playToneSequence(
  notes: Array<{ freq: number; startOffset: number; duration: number; type: OscillatorType; peakGain: number }>
): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const baseTime = ctx.currentTime + 0.01;
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = note.type;
      osc.frequency.setValueAtTime(note.freq, baseTime + note.startOffset);
      gain.gain.setValueAtTime(0.0001, baseTime + note.startOffset);
      gain.gain.exponentialRampToValueAtTime(
        note.peakGain,
        baseTime + note.startOffset + 0.015
      );
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        baseTime + note.startOffset + note.duration
      );
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(baseTime + note.startOffset);
      osc.stop(baseTime + note.startOffset + note.duration + 0.02);
    }
  } catch {
    // Audio playback is best-effort and may be blocked in headless test environments.
  }
}

export function playCompletionChime(): void {
  playToneSequence([
    { freq: 880, startOffset: 0, duration: 0.11, type: "sine", peakGain: 0.07 },
    { freq: 1174.66, startOffset: 0.09, duration: 0.22, type: "sine", peakGain: 0.08 },
  ]);
}

export function playErrorChime(): void {
  playToneSequence([
    { freq: 440, startOffset: 0, duration: 0.12, type: "triangle", peakGain: 0.06 },
    { freq: 330, startOffset: 0.14, duration: 0.18, type: "triangle", peakGain: 0.06 },
  ]);
}
