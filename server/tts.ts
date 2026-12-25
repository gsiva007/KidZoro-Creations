import { GoogleGenAI } from '@google/genai';
import type { ScriptLanguage } from '../shared/types.ts';

// Dedicated v1beta client for Gemini 3.8 TTS models (SDK 3.0+ defaults to v1).
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export type TtsVoiceName = 'Charon' | 'Fenrir' | 'Puck' | 'Kore' | 'Zephyr';

export interface TtsGenerateResult {
  wavBuffer: Buffer;
  mimeType: string;
  model: string;
  voice: TtsVoiceName;
  languageCode: string;
}

const VOICE_OPTIONS: Array<{ id: TtsVoiceName; label: string; description: string }> = [
  { id: 'Charon', label: 'Charon (Deep Male · Recommended)', description: 'Warm, mature, medium-deep reviewer tone' },
  { id: 'Fenrir', label: 'Fenrir (Bold Male)', description: 'Energetic, cinematic storytelling delivery' },
  { id: 'Puck', label: 'Puck (Conversational Male)', description: 'Friendly, casual creator pacing' },
  { id: 'Kore', label: 'Kore (Clear Neutral)', description: 'Crisp studio articulation' },
  { id: 'Zephyr', label: 'Zephyr (Soft Neutral)', description: 'Smooth emotional narration' },
];

export function listTtsVoices() {
  return VOICE_OPTIONS;
}

function getLanguageCode(language: ScriptLanguage): string {
  if (language === 'Tamil') return 'ta-IN';
  if (language === 'Tanglish') return 'ta-IN';
  return 'en-IN';
}

function getDefaultStyleInstruction(language: ScriptLanguage, customStyle?: string): string {
  if (customStyle && customStyle.trim()) return customStyle.trim().slice(0, 300);
  if (language === 'Tamil') {
    return 'Mature, charming, medium-deep native Tamil male YouTube anime and movie reviewer. Speak in natural conversational spoken Tamil with clear pronunciation, lively pauses, and warm human emphasis. Pronounce English title names naturally. Avoid robotic cadence.';
  }
  if (language === 'Tanglish') {
    return 'Friendly, confident South Indian male YouTube reviewer speaking natural Tanglish (conversational Tamil mixed with English) with medium-deep pitch and expressive pacing.';
  }
  return 'Mature, warm, medium-deep Indian English male YouTube reviewer speaking with confident conversational pacing and clear emphasis.';
}

export async function generateSpeechWav(params: {
  text: string;
  language: ScriptLanguage;
  voice?: TtsVoiceName;
  style?: string;
}): Promise<TtsGenerateResult> {
  if (!process.env.GEMINI_API_KEY) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.') as Error & {
      status?: number;
      code?: string;
    };
    err.status = 503;
    err.code = 'TTS_UNCONFIGURED';
    throw err;
  }

  const cleanText = params.text.trim();
  if (!cleanText) {
    const err = new Error('Narration text is required to generate voice audio.') as Error & {
      status?: number;
    };
    err.status = 400;
    throw err;
  }

  const model = 'gemini-3.8-flash-lite-tts';
  const voice: TtsVoiceName = params.voice || 'Charon';
  const languageCode = getLanguageCode(params.language);
  const styleText = getDefaultStyleInstruction(params.language, params.style);

  const interaction = await audioAi.interactions.create({
    model,
    input: [
      {
        type: 'text',
        text: cleanText,
        annotations: [
          {
            type: 'speech_metadata',
            style: styleText,
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: languageCode,
          voice,
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    const err = new Error('Gemini TTS did not return audio data. Please try shorter text or retry.') as Error & {
      status?: number;
      code?: string;
    };
    err.status = 502;
    err.code = 'TTS_EMPTY_RESPONSE';
    throw err;
  }

  const wavBuffer = Buffer.from(audio.data, 'base64');
  if (wavBuffer.length < 44) {
    const err = new Error('Generated TTS audio file appears incomplete.') as Error & {
      status?: number;
    };
    err.status = 502;
    throw err;
  }

  return {
    wavBuffer,
    mimeType: audio.mime_type || 'audio/wav',
    model,
    voice,
    languageCode,
  };
}
