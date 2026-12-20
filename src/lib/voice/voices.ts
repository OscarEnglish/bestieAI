export interface TtsVoiceOption {
  id: string;
  label: string;
  lang: string;
  shortLabel: string;
}

export const TTS_VOICES: TtsVoiceOption[] = [
  { id: "en-NG-EzinneNeural", label: "Nigerian Female (Ezinne)", shortLabel: "NG • Female", lang: "en-NG" },
  { id: "en-NG-AbeoNeural", label: "Nigerian Male (Abeo)", shortLabel: "NG • Male", lang: "en-NG" },
  { id: "en-US-AriaNeural", label: "US Female (Aria)", shortLabel: "US • Female", lang: "en-US" },
  { id: "en-US-GuyNeural", label: "US Male (Guy)", shortLabel: "US • Male", lang: "en-US" },
  { id: "en-GB-SoniaNeural", label: "UK Female (Sonia)", shortLabel: "UK • Female", lang: "en-GB" },
  { id: "en-GB-RyanNeural", label: "UK Male (Ryan)", shortLabel: "UK • Male", lang: "en-GB" },
];

export const DEFAULT_TTS_VOICE = "en-GB-RyanNeural";

export function getTtsVoiceOption(voiceId?: string | null): TtsVoiceOption {
  return (
    TTS_VOICES.find((v) => v.id === voiceId) ||
    TTS_VOICES.find((v) => v.id === DEFAULT_TTS_VOICE) ||
    TTS_VOICES[0]
  );
}
