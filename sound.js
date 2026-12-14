(function (global) {
  const VOICES = {
    ask: [[523, 0, 0.5], [392, 0.18, 0.7]],
    offer: [[392, 0, 0.4], [523, 0.15, 0.6]],
    interest: [[659, 0, 0.5]],
    talk: [[523, 0, 0.9], [659, 0.1, 0.9], [784, 0.2, 1.1]],
    close: [[440, 0, 0.5], [330, 0.15, 0.7]],
    fade: [[262, 0, 0.9]],
    move: [[330, 0, 0.25]],
  };
  let context = null;
  let enabled = true;

  function start() {
    if (context || typeof AudioContext === 'undefined') return;
    context = new AudioContext();
  }

  function tone(frequency, delay, length, volume) {
    const t = context.currentTime + delay;
    const osc = context.createOscillator();
    const gain = context.createGain();
    const wobble = context.createOscillator();
    const wobbleGain = context.createGain();
    osc.type = 'sine';
    osc.frequency.value = frequency;
    wobble.frequency.value = 5;
    wobbleGain.gain.value = frequency * 0.006;
    wobble.connect(wobbleGain).connect(osc.frequency);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(context.destination);
    osc.start(t);
    wobble.start(t);
    osc.stop(t + length + 0.05);
    wobble.stop(t + length + 0.05);
  }

  function play(kind) {
    const voice = VOICES[kind];
    if (!enabled || !context || !voice) return;
    if (context.state === 'suspended') context.resume();
    for (const [frequency, delay, length] of voice) tone(frequency, delay, length, kind === 'move' ? 0.03 : 0.09);
  }

  function enable(value) {
    enabled = !!value;
  }

  global.DeskSound = { start, play, enable };
})(typeof window !== 'undefined' ? window : globalThis);
