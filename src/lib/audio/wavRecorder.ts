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
