// Two small glass sounds, made on the phone. Off until you turn them on. They mix with your music instead of stopping it.
let ctx = null;
function clink(at, pitch, loud) {
  for (const [ratio, level, fade] of [[1, 1, .5], [2.76, .5, .28], [5.4, .22, .14]]) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = pitch * ratio; g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(loud * level, at + .004); g.gain.exponentialRampToValueAtTime(.0001, at + fade);
    o.connect(g).connect(ctx.destination); o.start(at); o.stop(at + fade + .05);
  }
}
export function play(name) {
  try {
    if (!ctx) { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; ctx = new (window.AudioContext || window.webkitAudioContext)(); }
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    const t = ctx.currentTime + .01;
    if (name === 'right') clink(t, 1900, .07);
    else [1500, 1900, 2400].forEach((f, i) => clink(t + i * .13, f, .06));
  } catch { /* no sound is fine */ }
}
