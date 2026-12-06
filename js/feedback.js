// Soft sound + vibration feedback. Tones are synthesised (no audio files).
// Only plays when the "Effets sonores" setting is on.

let ctx = null;

function tone(freq, start, duration, gain = 0.06) {
  ctx ??= new (window.AudioContext || window.webkitAudioContext)();
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(g).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.05);
}

const PATTERNS = {
  tap: () => tone(660, 0, 0.08, 0.035),
  card: () => {
    tone(523, 0, 0.12);
    tone(784, 0.07, 0.16);
  },
  special: () => [659, 784, 988, 1319].forEach((f, i) => tone(f, i * 0.07, 0.25)),
  success: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.4, 0.07)),
  timer: () => [880, 880, 1175].forEach((f, i) => tone(f, i * 0.22, 0.18, 0.08)),
};

const VIBRATE = { tap: 8, card: 12, special: [15, 40, 15], success: [20, 60, 20], timer: [60, 80, 60, 80, 120] };

export function feedback(kind, enabled) {
  if (!enabled) return;
  try {
    PATTERNS[kind]?.();
  } catch {
    /* audio not available */
  }
  navigator.vibrate?.(VIBRATE[kind] ?? 0);
}
