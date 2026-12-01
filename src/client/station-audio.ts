const key = 'caseclosed.station-audio.v1';
type Channel = 'music' | 'effects';
type Settings = Record<Channel, number>;

const defaults: Settings = { music: 24, effects: 65 };

function readSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Settings> | null;
    const volume = (channel: Channel) => {
      const value = saved?.[channel];
      return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : defaults[channel];
    };
    return { music: volume('music'), effects: volume('effects') };
  } catch { return { ...defaults }; }
}

// A short, original station motif in four bars. Notes are MIDI pitches.
const harmony = [[45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 59], [40, 47, 52, 56]];
const melody = [[72, 69, 64], [72, 69, 65], [74, 71, 67], [71, 68, 64]];
const beat = .65;

export class StationAudio {
  private levels = readSettings();
  private context?: AudioContext;
  private music?: GainNode;
  private effects?: GainNode;
  private timer?: number;
  private nextBeat = 0;
  private note = 0;

  constructor() {
    window.addEventListener('pointerdown', this.activate, { passive: true, once: true });
    window.addEventListener('keydown', this.activate, { once: true });
    window.addEventListener('storage', event => {
      if (event.key !== key) return;
      this.levels = readSettings();
      this.updateGains();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.context?.suspend().catch(() => {});
      else if (this.context) void this.context.resume().catch(() => {});
    });
    window.addEventListener('pagehide', event => {
      if (!event.persisted) window.clearInterval(this.timer);
    });
  }

  get(channel: Channel) { return this.levels[channel]; }

  set(channel: Channel, volume: number) {
    this.levels[channel] = Math.max(0, Math.min(100, volume));
    try { localStorage.setItem(key, JSON.stringify(this.levels)); } catch { /* In-memory settings still apply. */ }
    this.updateGains();
  }

  tap() {
    this.activate();
    if (!this.context || !this.effects || this.levels.effects === 0) return;
    this.tone(this.effects, this.context.currentTime, 75, .10, .13, 'triangle');
  }

  private activate = () => {
    if (this.context || typeof AudioContext === 'undefined') return;
    const ctx = new AudioContext();
    this.context = ctx;
    this.music = ctx.createGain();
    this.effects = ctx.createGain();
    this.music.connect(ctx.destination);
    this.effects.connect(ctx.destination);
    this.updateGains();
    this.nextBeat = ctx.currentTime + .12;
    void ctx.resume().catch(() => {});
    this.timer = window.setInterval(() => this.schedule(), 90);
  };

  private updateGains() {
    if (!this.context || !this.music || !this.effects) return;
    const gain = (value: number) => (value / 100) ** 2;
    this.music.gain.setTargetAtTime(this.levels.music * .006, this.context.currentTime, .025);
    this.effects.gain.setTargetAtTime(gain(this.levels.effects), this.context.currentTime, .015);
  }

  private schedule() {
    const ctx = this.context;
    if (!ctx || !this.music || ctx.state !== 'running') return;
    if (this.nextBeat < ctx.currentTime) this.nextBeat = ctx.currentTime + .04;
    while (this.nextBeat < ctx.currentTime + .22) {
      const bar = Math.floor(this.note / 4) % harmony.length;
      const step = this.note % 4;
      const chord = harmony[bar]!;
      if (this.levels.music > 0) {
        if (step === 0) {
          this.tone(this.music, this.nextBeat, chord[0]!, 1.4, .25, 'sine');
          for (const pitch of chord.slice(1)) this.tone(this.music, this.nextBeat, pitch, 1.8, .09, 'triangle');
        } else this.tone(this.music, this.nextBeat, melody[bar]![step - 1]!, .65, .14, 'sine');
      }
      this.nextBeat += beat;
      this.note++;
    }
  }

  private tone(output: GainNode, time: number, midi: number, duration: number, loudness: number, type: OscillatorType) {
    const ctx = output.context;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(loudness, time + .025);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    oscillator.connect(envelope);
    envelope.connect(output);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
    oscillator.start(time);
    oscillator.stop(time + duration + .01);
  }
}
