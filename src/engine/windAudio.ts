// Pure Web Audio API procedural high-altitude wind & glider airframe whisper
export class WindAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private lowFilter: BiquadFilterNode | null = null;
  private highFilter: BiquadFilterNode | null = null;
  private isRunning = false;

  public setEnabled(enabled: boolean): void {
    if (enabled) {
      this.start();
    } else {
      this.stop();
    }
  }

  private start(): void {
    if (this.isRunning) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(0.18, this.ctx.currentTime, 0.35);
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Generate 3-second seamless pink noise buffer
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * 3;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
      b6 = white * 0.115926;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    // Deep airframe rumble + soft upper-troposphere breeze whisper
    const lowFilter = ctx.createBiquadFilter();
    lowFilter.type = 'lowpass';
    lowFilter.frequency.value = 260;
    lowFilter.Q.value = 0.7;

    const highFilter = ctx.createBiquadFilter();
    highFilter.type = 'bandpass';
    highFilter.frequency.value = 520;
    highFilter.Q.value = 1.2;

    const lowGain = ctx.createGain();
    lowGain.gain.value = 0.75;

    const highGain = ctx.createGain();
    highGain.gain.value = 0.25;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    masterGain.gain.setTargetAtTime(0.18, ctx.currentTime, 0.45);

    source.connect(lowFilter);
    source.connect(highFilter);
    lowFilter.connect(lowGain);
    highFilter.connect(highGain);
    lowGain.connect(masterGain);
    highGain.connect(masterGain);
    masterGain.connect(ctx.destination);

    source.start();

    this.lowFilter = lowFilter;
    this.highFilter = highFilter;
    this.masterGain = masterGain;
    this.isRunning = true;
  }

  public update(speedRatio: number, altitudeMeters: number): void {
    if (!this.isRunning || !this.ctx || !this.lowFilter || !this.highFilter) return;
    const t = this.ctx.currentTime;
    const altFactor = Math.max(0.4, Math.min(1.2, 1.0 - (altitudeMeters - 2500) / 8000));
    const speedClamped = Math.max(0.2, Math.min(2.5, speedRatio));
    this.lowFilter.frequency.setTargetAtTime(190 + speedClamped * 140 * altFactor, t, 0.25);
    this.highFilter.frequency.setTargetAtTime(380 + speedClamped * 280, t, 0.25);
  }

  private stop(): void {
    if (!this.isRunning || !this.ctx || !this.masterGain) return;
    this.masterGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.2);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.isRunning = false;
  }
}
