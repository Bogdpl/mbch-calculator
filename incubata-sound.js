(() => {
  "use strict";
  const bank = window.IncubataSoundBank;
  const preference = "incubata:sound-off";
  const selector = "[data-incubata-sound]";
  const decoded = new Map();
  const playing = new Set();
  const recent = new Map();
  let context, output, round, current, generation = 0, unlocked;
  let muted = false, splashPlayed = false;
  try { muted = localStorage.getItem(preference) === "1"; } catch {}

  function sync() {
    const label = muted ? "Включить звуки" : "Выключить звуки";
    for (const button of document.querySelectorAll(selector)) {
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-pressed", String(!muted));
      button.title = label;
    }
  }

  function unlock() {
    if (muted) return;
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        context = new Audio();
        output = context.createGain();
        output.gain.value = .78;
        output.connect(context.destination);
        round = context.createPeriodicWave(new Float32Array(3), new Float32Array([0, 1, .075]));
      } catch {
        context = null;
        return;
      }
    }
    if (context.state === "running") return Promise.resolve();
    unlocked ??= context.resume().finally(() => { unlocked = null; });
    unlocked.catch(() => {});
    return unlocked;
  }

  function fade(node) {
    if (!node || !playing.has(node)) return;
    const now = context.currentTime;
    const gain = node.gain.gain;
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(now);
    else {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
    }
    gain.linearRampToValueAtTime(0, now + .010);
    try { node.source.stop(now + .012); } catch {}
  }

  function connect(source, kind) {
    const gain = context.createGain();
    const node = {source, gain, kind};
    source.connect(gain);
    gain.connect(output);
    playing.add(node);
    source.addEventListener("ended", () => {
      source.disconnect();
      gain.disconnect();
      playing.delete(node);
      if (current === node) current = null;
    }, {once: true});
    return node;
  }

  function stopTyping() {
    for (const node of playing) {
      if (node.kind === "type") fade(node);
    }
  }

  function stopAll() {
    generation++;
    for (const node of playing) fade(node);
    recent.clear();
  }

  function bufferFor(id) {
    if (!decoded.has(id)) {
      const bytes = Uint8Array.from(atob(bank[id]), character => character.charCodeAt(0));
      const buffer = context.decodeAudioData(bytes.buffer).catch(error => {
        decoded.delete(id);
        throw error;
      });
      decoded.set(id, buffer);
    }
    return decoded.get(id);
  }

  function fx(id) {
    if (muted || !context || document.hidden || !Object.hasOwn(bank, id)) return;
    const at = performance.now();
    if (at - (recent.get(id) ?? -Infinity) < 105) return;
    recent.set(id, at);
    const serial = ++generation;
    return Promise.all([unlocked, bufferFor(id)]).then(([, buffer]) => {
      if (muted || document.hidden || context.state !== "running" || serial !== generation) return;
      fade(current);
      const source = context.createBufferSource();
      source.buffer = buffer;
      current = connect(source, "effect");
      source.start();
    }).catch(() => {});
  }

  const punctuation = {
    "!": [[0, 626, .056, .064], [.064, 519, .048, .038]],
    "?": [[0, 466, .053, .043], [.070, 622, .062, .052]],
    ":": [[0, 509, .044, .049], [.067, 509, .044, .039]],
    "…": [[0, 475, .036, .037], [.080, 447, .035, .026], [.167, 418, .035, .018]],
  };
  const steps = [0, 0, 2, 0, -2];

  function tick(index, symbol, quiet = false) {
    if (muted || document.hidden || context?.state !== "running") return;
    const tones = punctuation[symbol] ?? [[0, 470 * 2 ** (steps[index % steps.length] / 12), .043, .048]];
    for (const [offset, frequency, duration, level] of tones) {
      const source = context.createOscillator();
      source.setPeriodicWave(round);
      source.frequency.value = frequency;
      const {gain} = connect(source, "type");
      const start = context.currentTime + offset;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(level * (quiet ? .58 : 1), start + .0034);
      gain.gain.exponentialRampToValueAtTime(.001, start + duration - .008);
      gain.gain.linearRampToValueAtTime(0, start + duration);
      source.start(start);
      source.stop(start + duration);
    }
  }

  function caption(node, text, frame) {
    if (CAT.phase === "closing") return text;
    const meta = node.spec.incType;
    if (!node.typing) {
      const visible = meta.opacity.findIndex(([, value]) => value >= .25);
      if (visible < 0) return text;
      const start = meta.opacity[Math.max(0, visible - 1)][0] + 45;
      const end = meta.opacity.slice(visible + 1).find(([, value]) => value < .25)?.[0] ?? start + 3500;
      const cadence = Math.max(12, Math.min(37, (end - start - 165) / Math.max(1, meta.total)));
      node.typing = {text:null, index:0, frame:-1, start, cadence};
    }
    const state = node.typing;
    if (state.text !== text || frame < state.frame) {
      state.startedAt = state.text === null || frame < state.frame ? state.start : Math.max(state.start, frame);
      state.text = text;
      state.index = 0;
      state.ink = 0;
    }
    state.frame = frame;
    const through = Math.min(text.length, Math.max(0, 1 + Math.floor((frame - state.startedAt) / state.cadence) - meta.offset));
    if (through === state.index) return text.slice(0, through);
    let accent, type;
    for (let i = state.index; i < through; i++) {
      const character = text[i];
      if (Object.hasOwn(punctuation, character)) accent = character;
      else if (/[\p{L}\p{N}]/u.test(character) && state.ink++ % 3 === 0) type = true;
    }
    if (accent || type) tick(state.ink, accent, meta.quiet);
    state.index = through;
    return text.slice(0, through);
  }

  function gesture(event) {
    if (!event.isTrusted || event.target.closest?.(selector)) return;
    unlock();
    if (!splashPlayed && !muted && !window.IncubataIntro?.owns && event.target.closest?.("#intro:not(.out)")) {
      splashPlayed = true;
      fx("start/startup");
    }
  }

  window.addEventListener("pointerup", gesture, true);
  window.addEventListener("keydown", gesture, true);
  window.addEventListener("click", event => {
    if (!event.isTrusted) return;
    if (!event.target.closest?.(selector)) {
      gesture(event);
      return;
    }
    muted = !muted;
    if (muted) stopAll();
    else unlock();
    try { localStorage.setItem(preference, muted ? "1" : "0"); } catch {}
    sync();
  }, true);
  window.addEventListener("storage", event => {
    if (event.key !== preference) return;
    muted = event.newValue === "1";
    if (muted) stopAll();
    sync();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopAll();
  });
  window.IncubataSound = {fx, tick, caption, stopTyping, sync};
  sync();
})();
