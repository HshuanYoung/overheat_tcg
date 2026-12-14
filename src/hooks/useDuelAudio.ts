import { useEffect, useRef, useState } from 'react';
import type { CinemaEvent } from '../lib/duelCinema';
import type { CinemaClock } from './useDuelCinema';

const files = ['play','flip','hurt','land','attack','defend','shatter','dissolve'] as const;
type Sound = typeof files[number];
type Cue = [Sound, number];
const storageKey = 'overheat.duelMuted';

// Offsets in milliseconds are shared with the native player. No hidden
// identity is needed for the ordinary movement and flip sounds.
export function duelCues(event: CinemaEvent): Cue[] {
  switch (event.kind) {
    case 'play': return [['play', 0]];
    case 'pay': return [['flip', 150], ['land', 410]];
    case 'damage': return event.first ? [['hurt', 0], ['flip', 150], ['land', 410]] :
      [['flip', 150], ['land', 410]];
    case 'attack': return [['attack', 0]];
    case 'defend': return [['defend', 0]];
    case 'destroy': return event.cause === 'battle' ? [['shatter', 160]] : [['dissolve', 80]];
    case 'enter': return [['land', event.ms * .8]];
    default: return [];
  }
}

class Mixer {
  context = new AudioContext();
  master = this.context.createGain();
  samples = new Map<Sound, AudioBuffer>();
  fetching = new AbortController();
  constructor() {
    const limiter = this.context.createDynamicsCompressor();
    limiter.threshold.value = -13;
    limiter.ratio.value = 6;
    limiter.attack.value = .003;
    limiter.release.value = .16;
    this.master.gain.value = .68;
    this.master.connect(limiter).connect(this.context.destination);
    for (const name of files) {
      fetch('/sfx/' + name + '.wav', { signal: this.fetching.signal })
        .then(response => response.ok ? response.arrayBuffer() : Promise.reject())
        .then(raw => this.context.decodeAudioData(raw))
        .then(sample => this.samples.set(name, sample))
        .catch(() => { /* An unavailable sound must never stall the board. */ });
    }
  }
  unlock = () => {
    if (this.context.state === 'suspended') void this.context.resume().catch(() => {});
  };
  play(name: Sound) {
    const sample = this.samples.get(name);
    if (!sample || document.hidden || this.context.state !== 'running') return;
    const source = this.context.createBufferSource();
    source.buffer = sample;
    source.connect(this.master);
    source.start();
  }
  dispose() {
    this.fetching.abort();
    void this.context.close().catch(() => {});
  }
}

export function useDuelAudio(clock: CinemaClock, active?: CinemaEvent) {
  const [muted, setMuted] = useState(() => {
    try { return localStorage.getItem(storageKey) === '1'; } catch { return false; }
  });
  const mixer = useRef<Mixer>(null);
  const played = useRef({ seq: -1, cues: new Set<Sound>() });
  useEffect(() => {
    played.current = { seq: -1, cues: new Set() };
    if (typeof AudioContext === 'undefined') return;
    let audio: Mixer;
    try { audio = new Mixer(); } catch { return; }
    mixer.current = audio;
    for (const type of ['pointerdown','keydown','touchstart']) window.addEventListener(type, audio.unlock, true);
    if (navigator.userActivation?.hasBeenActive) audio.unlock();
    return () => {
      for (const type of ['pointerdown','keydown','touchstart']) window.removeEventListener(type, audio.unlock, true);
      audio.dispose();
      mixer.current = null;
    };
  }, [clock]);
  useEffect(() => {
    try { localStorage.setItem(storageKey, muted ? '1' : '0'); } catch { /* private browsing */ }
    const audio = mixer.current;
    if (!audio) return;
    const setVolume = () => { audio.master.gain.value = muted || document.hidden ? 0 : .68; };
    setVolume();
    document.addEventListener('visibilitychange', setVolume);
    return () => document.removeEventListener('visibilitychange', setVolume);
  }, [muted, clock]);
  useEffect(() => {
    if (!active || !mixer.current) return;
    if (active.seq !== played.current.seq) played.current = { seq: active.seq, cues: new Set() };
    const timers = duelCues(active).map(([sound, at]) => {
      const when = active.startAt! + at;
      return window.setTimeout(() => {
        if (played.current.seq !== active.seq || played.current.cues.has(sound)) return;
        played.current.cues.add(sound);
        // A decoder warming up or a returning background tab may be late.
        // Never bunch old cues together or replay a clip at its beginning.
        if (clock.now() - when < 80) mixer.current?.play(sound);
      }, Math.max(0, when-clock.now()));
    });
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [clock, active]); // A rejoined snapshot can rebase this sequence's pending cues.
  return { muted, toggleMute: () => setMuted(value => !value) };
}
