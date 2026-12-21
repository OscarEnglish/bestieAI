/**
 * Cross-platform 16kHz Mono PCM WAV recorder using Web Audio API.
 * - Plays back cleanly on iOS Safari/Chrome, Android Chrome, and Desktop.
 * - Produces clean `audio/wav` natively understood by Gemini without codec errors.
 * - Streams real-time mic amplitude bars for a WhatsApp-style waveform meter.
 */

export interface WavRecordingResult {
  blob: Blob;
  mimeType: "audio/wav";
  durationSeconds: number;
  hasSound: boolean;
}

export class WavVoiceRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private silentGain: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 44100;
  private startedAt = 0;
  private peakAmplitude = 0;
  private meterRaf: number | null = null;
  private onLevelCallback: ((level: number) => void) | null = null;

  async start(onLevel?: (level: number) => void): Promise<void> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Voice recording isn't supported in this browser.");
    }

    this.onLevelCallback = onLevel || null;
    this.chunks = [];
    this.peakAmplitude = 0;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    this.stream = stream;

    const AudioCtxCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtxCtor();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    this.audioCtx = ctx;
    this.sampleRate = ctx.sampleRate || 44100;

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.5;

    // ScriptProcessorNode has universal support on iOS Safari & WKWebView
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    processor.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      if (!input || input.length === 0) return;
      const copy = new Float32Array(input.length);
      let maxVal = 0;
      for (let i = 0; i < input.length; i++) {
        const v = input[i];
        copy[i] = v;
        const abs = v < 0 ? -v : v;
        if (abs > maxVal) maxVal = abs;
      }
      if (maxVal > this.peakAmplitude) this.peakAmplitude = maxVal;
      this.chunks.push(copy);
    };

    source.connect(analyser);
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);

    this.sourceNode = source;
    this.analyserNode = analyser;
    this.processorNode = processor;
    this.silentGain = silentGain;
    this.startedAt = Date.now();

    this.startLevelLoop();
  }

  private startLevelLoop() {
    if (!this.analyserNode || !this.onLevelCallback) return;
    const data = new Uint8Array(this.analyserNode.frequencyBinCount);
    let lastEmit = 0;

    const tick = (ts: number) => {
      if (!this.analyserNode) return;
      if (ts - lastEmit >= 70) {
        lastEmit = ts;
        this.analyserNode.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const centered = (data[i] - 128) / 128;
          sumSq += centered * centered;
        }
        const rms = Math.sqrt(sumSq / data.length);
        // Scale RMS cleanly into [0.06 .. 1] for crisp visible WhatsApp bars
        const normalized = Math.min(1, Math.max(0.06, rms * 5.2));
        this.onLevelCallback?.(normalized);
      }
      this.meterRaf = requestAnimationFrame(tick);
    };
    this.meterRaf = requestAnimationFrame(tick);
  }

  cancel(): void {
    this.teardown();
    this.chunks = [];
  }

  async stop(): Promise<WavRecordingResult | null> {
    const durationSeconds = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));
    const capturedChunks = this.chunks;
    const sourceRate = this.sampleRate;
    const peak = this.peakAmplitude;

    this.teardown();
    this.chunks = [];

    if (capturedChunks.length === 0) return null;

    const merged = mergeFloat32Arrays(capturedChunks);
    if (merged.length === 0) return null;

    const downsampled = downsampleBuffer(merged, sourceRate, 16000);
    const wavBuffer = encodePcm16Wav(downsampled, 16000);
    const blob = new Blob([wavBuffer], { type: "audio/wav" });

    return {
      blob,
      mimeType: "audio/wav",
      durationSeconds,
      hasSound: peak > 0.008,
    };
  }

  private teardown() {
    if (this.meterRaf !== null) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = null;
    }
    this.onLevelCallback = null;
    try {
      this.processorNode?.disconnect();
      this.analyserNode?.disconnect();
      this.sourceNode?.disconnect();
      this.silentGain?.disconnect();
    } catch {}
    this.processorNode = null;
    this.analyserNode = null;
    this.sourceNode = null;
    this.silentGain = null;

    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}

export interface ContinuousCallRecorderOptions {
  onLevel?: (level: number) => void;
  onUtteranceReady: (blob: Blob) => void;
  speechThreshold?: number;
  silenceMs?: number;
  minSpeechMs?: number;
  maxUtteranceMs?: number;
}

/**
 * Keeps ONE MediaStream + AudioContext alive for an entire voice call.
 * Prevents iOS Safari from freezing or re-prompting between turns, discards
 * audio while paused (AI speaking), and auto-clips WAV utterances via VAD.
 */
export class ContinuousCallRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private silentGain: GainNode | null = null;
  private meterRaf: number | null = null;

  private chunks: Float32Array[] = [];
  private sampleRate = 44100;
  private capturing = false;
  private hasSpeech = false;
  private speechStartedAt = 0;
  private lastSpeechAt = 0;
  private closed = false;

  private opts: Required<Omit<ContinuousCallRecorderOptions, "onLevel">> & {
    onLevel?: (level: number) => void;
  };

  constructor(options: ContinuousCallRecorderOptions) {
    this.opts = {
      onLevel: options.onLevel,
      onUtteranceReady: options.onUtteranceReady,
      speechThreshold: options.speechThreshold ?? 0.018,
      silenceMs: options.silenceMs ?? 1250,
      minSpeechMs: options.minSpeechMs ?? 350,
      maxUtteranceMs: options.maxUtteranceMs ?? 15000,
    };
  }

  async start(): Promise<void> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone recording isn't supported in this browser.");
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    if (this.closed) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = stream;

    const AudioCtxCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtxCtor();
    if (ctx.state === "suspended") await ctx.resume();
    this.audioCtx = ctx;
    this.sampleRate = ctx.sampleRate || 44100;

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.45;

    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    processor.onaudioprocess = (ev) => {
      if (this.closed || !this.capturing) return;
      const input = ev.inputBuffer.getChannelData(0);
      if (!input || input.length === 0) return;

      const copy = new Float32Array(input.length);
      let sumSq = 0;
      for (let i = 0; i < input.length; i++) {
        const v = input[i];
        copy[i] = v;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / input.length);
      const now = Date.now();

      if (rms >= this.opts.speechThreshold) {
        if (!this.hasSpeech) {
          this.hasSpeech = true;
          this.speechStartedAt = now;
        }
        this.lastSpeechAt = now;
      }

      // Keep ~1.1s pre-roll before speech starts so the first word is never clipped
      this.chunks.push(copy);
      if (!this.hasSpeech && this.chunks.length > 14) {
        this.chunks.shift();
      }

      if (this.hasSpeech) {
        const speechMs = this.lastSpeechAt - this.speechStartedAt;
        const silentFor = now - this.lastSpeechAt;
        const totalSpeechWindow = now - this.speechStartedAt;

        if (
          (silentFor >= this.opts.silenceMs && speechMs >= this.opts.minSpeechMs) ||
          totalSpeechWindow >= this.opts.maxUtteranceMs
        ) {
          const blob = this.extractSegment(true);
          if (blob) {
            this.capturing = false;
            this.opts.onUtteranceReady(blob);
          }
        }
      }
    };

    source.connect(analyser);
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);

    this.sourceNode = source;
    this.analyserNode = analyser;
    this.processorNode = processor;
    this.silentGain = silentGain;

    this.startLevelLoop();
  }

  setCaptureActive(active: boolean): void {
    if (this.closed) return;
    this.capturing = active;
    if (active) {
      this.chunks = [];
      this.hasSpeech = false;
      this.speechStartedAt = 0;
      this.lastSpeechAt = 0;
      if (this.audioCtx?.state === "suspended") {
        this.audioCtx.resume().catch(() => {});
      }
    } else {
      this.chunks = [];
      this.hasSpeech = false;
    }
  }

  flushNow(): Blob | null {
    if (!this.hasSpeech || this.chunks.length === 0) return null;
    const blob = this.extractSegment(false);
    if (blob) this.capturing = false;
    return blob;
  }

  private extractSegment(requireSpeechDuration: boolean): Blob | null {
    const captured = this.chunks;
    const speechMs = this.hasSpeech ? this.lastSpeechAt - this.speechStartedAt : 0;
    this.chunks = [];
    this.hasSpeech = false;
    this.speechStartedAt = 0;
    this.lastSpeechAt = 0;

    if (captured.length === 0) return null;
    if (requireSpeechDuration && speechMs < this.opts.minSpeechMs) return null;

    const merged = mergeFloat32Arrays(captured);
    if (merged.length < 1600) return null;
    const downsampled = downsampleBuffer(merged, this.sampleRate, 16000);
    // Normalize quiet phone mic audio so Gemini hears crisp, loud speech instead of guessing
    let peak = 0;
    for (let i = 0; i < downsampled.length; i++) {
      const a = Math.abs(downsampled[i]);
      if (a > peak) peak = a;
    }
    if (peak > 0.01 && peak < 0.7) {
      const gain = Math.min(8, 0.85 / peak);
      for (let i = 0; i < downsampled.length; i++) {
        downsampled[i] = Math.max(-1, Math.min(1, downsampled[i] * gain));
      }
    }
    const wavBuffer = encodePcm16Wav(downsampled, 16000);
    return new Blob([wavBuffer], { type: "audio/wav" });
  }

  private startLevelLoop(): void {
    if (!this.analyserNode || !this.opts.onLevel) return;
    const data = new Uint8Array(this.analyserNode.frequencyBinCount);
    let lastEmit = 0;

    const tick = (ts: number) => {
      if (this.closed || !this.analyserNode) return;
      if (ts - lastEmit >= 65) {
        lastEmit = ts;
        if (!this.capturing) {
          this.opts.onLevel?.(0.06);
        } else {
          this.analyserNode.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const centered = (data[i] - 128) / 128;
            sumSq += centered * centered;
          }
          const rms = Math.sqrt(sumSq / data.length);
          const normalized = Math.min(1, Math.max(0.06, rms * 6.0));
          this.opts.onLevel?.(normalized);
        }
      }
      this.meterRaf = requestAnimationFrame(tick);
    };
    this.meterRaf = requestAnimationFrame(tick);
  }

  stop(): void {
    this.closed = true;
    this.capturing = false;
    if (this.meterRaf !== null) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = null;
    }
    try {
      this.processorNode?.disconnect();
      this.analyserNode?.disconnect();
      this.sourceNode?.disconnect();
      this.silentGain?.disconnect();
    } catch {}
    this.processorNode = null;
    this.analyserNode = null;
    this.sourceNode = null;
    this.silentGain = null;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.chunks = [];
  }
}

function mergeFloat32Arrays(arrays: Float32Array[]): Float32Array {
  let totalLen = 0;
  for (const a of arrays) totalLen += a.length;
  const out = new Float32Array(totalLen);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function downsampleBuffer(buffer: Float32Array, inputRate: number, outputRate: number): Float32Array {
  if (outputRate >= inputRate) return buffer;
  const ratio = inputRate / outputRate;
  const newLength = Math.max(1, Math.round(buffer.length / ratio));
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function encodePcm16Wav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(view, 36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

function writeAscii(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}
