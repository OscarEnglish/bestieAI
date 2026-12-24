"use client";

import { GoogleGenAI, Modality, StartSensitivity, EndSensitivity } from "@google/genai";

export interface GeminiLiveCallbacks {
  onStateChange: (state: "listening" | "speaking" | "thinking") => void;
  onMicLevel: (level: number) => void;
  onUserTranscript: (text: string) => void;
  onAiTranscript: (text: string) => void;
  onTurnComplete: (userText: string, aiText: string) => void;
  onError: (reason: string) => void;
}

function downsampleTo16kPcm16(buffer: Float32Array, inputRate: number): Int16Array {
  if (inputRate === 16000) {
    const out = new Int16Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) {
      const s = Math.max(-1, Math.min(1, buffer[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / 16000;
  const newLen = Math.max(1, Math.round(buffer.length / ratio));
  const out = new Int16Array(newLen);
  let outIdx = 0;
  let inIdx = 0;
  while (outIdx < newLen) {
    const nextInIdx = Math.round((outIdx + 1) * ratio);
    let sum = 0;
    let count = 0;
    for (let i = inIdx; i < nextInIdx && i < buffer.length; i++) {
      sum += buffer[i];
      count++;
    }
    const val = count > 0 ? sum / count : 0;
    const s = Math.max(-1, Math.min(1, val));
    out[outIdx] = s < 0 ? s * 0x8000 : s * 0x7fff;
    outIdx++;
    inIdx = nextInIdx;
  }
  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToFloat32Pcm24k(b64: string): Float32Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const samples = Math.floor(bytes.length / 2);
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

/**
 * Direct bidirectional Gemini Multimodal Live API WebSocket session:
 * streams 16kHz PCM mic input continuously, plays 24kHz PCM audio output
 * with seamless barge-in interruption, and emits live transcripts.
 */
export class GeminiLiveCallSession {
  private session: any = null;
  private micStream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;

  private playCtx: AudioContext | null = null;
  private playGainNode: GainNode | null = null;
  private playCompressor: DynamicsCompressorNode | null = null;
  private nextPlayTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();

  private muted = false;
  private speakerMuted = false;
  private speakerBoost = false;
  private closed = false;
  private currentUserTurn = "";
  private currentAiTurn = "";
  private resumptionHandle: string | null = null;
  private reconnecting = false;
  private activeModel: string | null = null;
  private connectParams: {
    token: string;
    models: string[];
    voiceName: string;
    systemInstruction: string;
    greetingPrompt?: string;
    onRefreshToken?: () => Promise<string | null>;
  } | null = null;
  private visibilityHandler: (() => void) | null = null;
  private callbacks: GeminiLiveCallbacks;

  constructor(callbacks: GeminiLiveCallbacks) {
    this.callbacks = callbacks;
  }

  async connect(params: {
    token: string;
    models: string[];
    voiceName: string;
    systemInstruction: string;
    greetingPrompt?: string;
    onRefreshToken?: () => Promise<string | null>;
  }): Promise<void> {
    this.connectParams = params;

    // Request mic FIRST so audio hardware is ready the instant the socket opens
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
    this.micStream = stream;

    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.playCtx = new AudioCtxCtor({ sampleRate: 24000 });
    if (this.playCtx.state === "suspended") await this.playCtx.resume();
    const compressor = this.playCtx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, this.playCtx.currentTime);
    compressor.ratio.setValueAtTime(6, this.playCtx.currentTime);
    const gainNode = this.playCtx.createGain();
    gainNode.gain.setValueAtTime(this.speakerBoost ? 2.4 : 1.0, this.playCtx.currentTime);
    gainNode.connect(compressor);
    compressor.connect(this.playCtx.destination);
    this.playGainNode = gainNode;
    this.playCompressor = compressor;

    await this.openSocket(false);

    // Start streaming 16kHz PCM mic chunks into the open Live session (kept alive across reconnects)
    const micCtx = new AudioCtxCtor();
    if (micCtx.state === "suspended") await micCtx.resume();
    this.micCtx = micCtx;
    const sampleRate = micCtx.sampleRate || 44100;

    const source = micCtx.createMediaStreamSource(stream);
    const processor = micCtx.createScriptProcessor(1024, 1, 1);
    const silentGain = micCtx.createGain();
    silentGain.gain.value = 0;

    processor.onaudioprocess = (ev) => {
      if (this.closed || !this.session || this.reconnecting) return;
      const input = ev.inputBuffer.getChannelData(0);
      if (!input || input.length === 0) return;

      if (this.muted) {
        this.callbacks.onMicLevel(0.06);
        return;
      }

      let sumSq = 0;
      for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
      const rms = Math.sqrt(sumSq / input.length);
      this.callbacks.onMicLevel(Math.min(1, Math.max(0.06, rms * 6.0)));

      const pcm16 = downsampleTo16kPcm16(input, sampleRate);
      try {
        this.session.sendRealtimeInput({
          audio: {
            data: int16ToBase64(pcm16),
            mimeType: "audio/pcm;rate=16000",
          },
        });
      } catch {}
    };

    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(micCtx.destination);
    this.sourceNode = source;
    this.processorNode = processor;
    this.silentGain = silentGain;

    this.callbacks.onStateChange("listening");

    // Register MediaSession + visibility resume so Android/Desktop keep audio active across tab/screen switches
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: "Bestie AI • Live Call",
          artist: "Osen Labs",
        });
        navigator.mediaSession.playbackState = "playing";
      } catch {}
    }
    if (typeof document !== "undefined" && !this.visibilityHandler) {
      this.visibilityHandler = () => {
        if (this.closed) return;
        this.micCtx?.resume().catch(() => {});
        this.playCtx?.resume().catch(() => {});
      };
      document.addEventListener("visibilitychange", this.visibilityHandler);
    }

    // Prompt AI to greet the user first naturally
    if (params.greetingPrompt) {
      try {
        this.session.sendClientContent({
          turns: [{ role: "user", parts: [{ text: params.greetingPrompt }] }],
          turnComplete: true,
        });
      } catch {}
    }
  }

  private async openSocket(isResume: boolean): Promise<void> {
    if (!this.connectParams || this.closed) return;
    const params = this.connectParams;
    let activeToken = params.token;
    if (isResume && params.onRefreshToken) {
      const fresh = await params.onRefreshToken().catch(() => null);
      if (fresh) {
        activeToken = fresh;
        params.token = fresh;
      }
    }

    const ai = new GoogleGenAI({
      apiKey: activeToken,
      httpOptions: { apiVersion: "v1alpha" },
    });

    const modelsToTry =
      isResume && this.activeModel
        ? [this.activeModel, ...params.models.filter((m) => m !== this.activeModel)]
        : params.models;

    let lastErr: any = null;
    for (const model of modelsToTry) {
      if (this.closed) return;
      try {
        await new Promise<void>(async (resolve, reject) => {
          let settled = false;
          try {
            const session = await ai.live.connect({
              model,
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: params.voiceName },
                  },
                },
                thinkingConfig: { thinkingBudget: 0 },
                contextWindowCompression: { slidingWindow: {} },
                sessionResumption: this.resumptionHandle
                  ? { handle: this.resumptionHandle }
                  : {},
                realtimeInputConfig: {
                  automaticActivityDetection: {
                    startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                    endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
                    prefixPaddingMs: 120,
                    silenceDurationMs: 200,
                  },
                },
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                systemInstruction: params.systemInstruction,
              },
              callbacks: {
                onopen: () => {
                  if (!settled) {
                    settled = true;
                    resolve();
                  }
                },
                onmessage: (msg: any) => this.handleServerMessage(msg),
                onerror: (ev: any) => {
                  if (!settled) {
                    settled = true;
                    reject(ev?.error || new Error("Live socket error"));
                  } else if (!this.closed) {
                    void this.attemptResume();
                  }
                },
                onclose: () => {
                  if (!settled) {
                    settled = true;
                    reject(new Error("Live socket closed before opening"));
                  } else if (!this.closed && !this.reconnecting) {
                    void this.attemptResume();
                  }
                },
              },
            });
            this.session = session;
            this.activeModel = model;
            if (!settled) {
              settled = true;
              resolve();
            }
          } catch (e) {
            if (!settled) {
              settled = true;
              reject(e);
            }
          }
        });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        try {
          this.session?.close();
        } catch {}
        this.session = null;
      }
    }

    if (lastErr || !this.session) {
      throw lastErr || new Error("All Gemini Live models failed to connect");
    }
  }

  private async attemptResume(): Promise<void> {
    if (this.closed || this.reconnecting) return;
    if (!this.resumptionHandle) {
      this.callbacks.onError("Gemini Live session ended");
      return;
    }
    this.reconnecting = true;
    try {
      try {
        this.session?.close();
      } catch {}
      this.session = null;
      await this.openSocket(true);
      if (!this.closed) {
        this.callbacks.onStateChange("listening");
      }
    } catch {
      if (!this.closed) {
        this.callbacks.onError("Gemini Live reconnect failed");
      }
    } finally {
      this.reconnecting = false;
    }
  }

  private handleServerMessage(msg: any): void {
    if (this.closed) return;

    if (msg?.sessionResumptionUpdate?.resumable && msg?.sessionResumptionUpdate?.newHandle) {
      this.resumptionHandle = msg.sessionResumptionUpdate.newHandle;
    }

    // Server warning before scheduled WebSocket rotation -> reconnect transparently
    if (msg?.goAway && this.resumptionHandle && !this.reconnecting) {
      void this.attemptResume();
      return;
    }

    const sc = msg?.serverContent;
    if (!sc) return;

    // Barge-in interruption: user started talking over AI -> stop queued AI audio immediately
    if (sc.interrupted) {
      this.stopPlaybackQueue();
      this.callbacks.onStateChange("listening");
    }

    if (sc.inputTranscription?.text) {
      this.currentUserTurn = `${this.currentUserTurn} ${sc.inputTranscription.text}`.trim();
      this.callbacks.onUserTranscript(this.currentUserTurn);
    }

    if (sc.outputTranscription?.text) {
      this.currentAiTurn = `${this.currentAiTurn}${sc.outputTranscription.text}`;
      this.callbacks.onAiTranscript(this.currentAiTurn.trim());
    }

    const parts = sc.modelTurn?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        const inline = part?.inlineData;
        if (inline?.data && (!inline.mimeType || inline.mimeType.startsWith("audio/"))) {
          this.callbacks.onStateChange("speaking");
          this.enqueuePcmAudio(inline.data);
        }
      }
    }

    if (sc.turnComplete) {
      const u = this.currentUserTurn.trim();
      const a = this.currentAiTurn.trim();
      this.currentUserTurn = "";
      this.currentAiTurn = "";
      if (u && a) {
        this.callbacks.onTurnComplete(u, a);
      }
      if (this.activeSources.size === 0) {
        this.callbacks.onStateChange("listening");
      }
    }
  }

  private enqueuePcmAudio(base64Pcm: string): void {
    if (this.speakerMuted || !this.playCtx) return;
    try {
      if (this.playCtx.state === "suspended") {
        this.playCtx.resume().catch(() => {});
      }
      const samples = base64ToFloat32Pcm24k(base64Pcm);
      if (samples.length === 0) return;

      const buffer = this.playCtx.createBuffer(1, samples.length, 24000);
      buffer.getChannelData(0).set(samples);

      const source = this.playCtx.createBufferSource();
      source.buffer = buffer;
      source.connect(this.playGainNode || this.playCtx.destination);

      const now = this.playCtx.currentTime;
      if (this.nextPlayTime < now) this.nextPlayTime = now + 0.02;
      source.start(this.nextPlayTime);
      this.nextPlayTime += buffer.duration;

      this.activeSources.add(source);
      source.onended = () => {
        this.activeSources.delete(source);
        if (!this.closed && this.activeSources.size === 0) {
          this.callbacks.onStateChange("listening");
        }
      };
    } catch {}
  }

  private stopPlaybackQueue(): void {
    this.nextPlayTime = 0;
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {}
    }
    this.activeSources.clear();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  setSpeakerMuted(muted: boolean): void {
    this.speakerMuted = muted;
    if (muted) this.stopPlaybackQueue();
  }

  setSpeakerBoost(boosted: boolean): void {
    this.speakerBoost = boosted;
    if (this.playGainNode && this.playCtx) {
      this.playGainNode.gain.setValueAtTime(boosted ? 2.4 : 1.0, this.playCtx.currentTime);
    }
  }

  finishTurn(): void {
    if (this.closed || !this.session) return;
    try {
      this.session.sendRealtimeInput({ audioStreamEnd: true });
      this.callbacks.onStateChange("thinking");
    } catch {}
  }

  interrupt(): void {
    this.stopPlaybackQueue();
    this.callbacks.onStateChange("listening");
  }

  close(): void {
    this.closed = true;
    this.stopPlaybackQueue();
    if (typeof document !== "undefined" && this.visibilityHandler) {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      try {
        navigator.mediaSession.playbackState = "none";
      } catch {}
    }
    try {
      this.session?.close();
    } catch {}
    this.session = null;
    try {
      this.processorNode?.disconnect();
      this.sourceNode?.disconnect();
      this.silentGain?.disconnect();
    } catch {}
    this.processorNode = null;
    this.sourceNode = null;
    this.silentGain = null;
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.micCtx) {
      this.micCtx.close().catch(() => {});
      this.micCtx = null;
    }
    this.playGainNode = null;
    this.playCompressor = null;
    if (this.playCtx) {
      this.playCtx.close().catch(() => {});
      this.playCtx = null;
    }
  }
}
