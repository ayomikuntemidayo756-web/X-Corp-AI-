import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { GoogleGenAI } from '@google/genai';
import { formatTextForWhatsApp } from './whatsappFormat.ts';

export type AiVoiceId = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir' | 'natural';

export interface AiVoiceOption {
  id: AiVoiceId;
  label: string;
  gender: 'Female' | 'Male' | 'Standard';
  description: string;
  stylePrompt: string;
  engine: 'gemini' | 'classic';
}

export const DEFAULT_AI_VOICE_ID: AiVoiceId = 'Kore';

export const AI_VOICE_OPTIONS: ReadonlyArray<AiVoiceOption> = [
  {
    id: 'Kore',
    label: 'Kore',
    gender: 'Female',
    description: 'Warm, clear & friendly',
    stylePrompt: 'Warm, empathetic, natural human voice with gentle clarity',
    engine: 'gemini',
  },
  {
    id: 'Zephyr',
    label: 'Zephyr',
    gender: 'Female',
    description: 'Bright, upbeat & energetic',
    stylePrompt: 'Bright, cheerful, conversational human voice with lively warmth',
    engine: 'gemini',
  },
  {
    id: 'Puck',
    label: 'Puck',
    gender: 'Male',
    description: 'Expressive, casual & playful',
    stylePrompt: 'Lively, expressive, friendly human voice with natural rhythm',
    engine: 'gemini',
  },
  {
    id: 'Charon',
    label: 'Charon',
    gender: 'Male',
    description: 'Calm, deep & reassuring',
    stylePrompt: 'Calm, grounded, reassuring human voice with steady pacing',
    engine: 'gemini',
  },
  {
    id: 'Fenrir',
    label: 'Fenrir',
    gender: 'Male',
    description: 'Bold, rich & confident',
    stylePrompt: 'Warm, confident, rich human voice with clear presence',
    engine: 'gemini',
  },
  {
    id: 'natural',
    label: 'Standard',
    gender: 'Standard',
    description: 'Classic fast TTS fallback',
    stylePrompt: '',
    engine: 'classic',
  },
];

const VOICE_LOOKUP = new Map<string, AiVoiceOption>(
  AI_VOICE_OPTIONS.map((v) => [v.id.toLowerCase(), v])
);

export interface SynthesizedVoiceNote {
  buffer: Buffer;
  mimetype: string;
  ptt: boolean;
  seconds: number;
  voiceUsed: AiVoiceId;
  engineUsed: 'gemini' | 'classic';
  waveform?: Uint8Array;
}

export interface SynthesizeVoiceOptions {
  voice?: string;
  audioAi?: GoogleGenAI | null;
}

const KNOWN_TTS_LANGS = new Set([
  'en', 'fr', 'es', 'pt', 'de', 'it', 'nl', 'ru', 'ar', 'hi', 'ja', 'ko', 'zh', 'tr', 'id',
  'pl', 'sv', 'no', 'da', 'fi', 'uk', 'vi', 'th', 'yo', 'ig', 'ha', 'sw', 'af', 'am',
  'en-us', 'en-gb', 'en-ng', 'pt-br', 'pt-pt', 'es-mx', 'es-es', 'fr-ca', 'zh-cn', 'zh-tw',
]);

const GEMINI_LANG_MAP: Record<string, string> = {
  en: 'en-US',
  'en-us': 'en-US',
  'en-gb': 'en-GB',
  'en-ng': 'en-NG',
  fr: 'fr-FR',
  'fr-ca': 'fr-CA',
  es: 'es-ES',
  'es-mx': 'es-MX',
  'es-es': 'es-ES',
  pt: 'pt-BR',
  'pt-br': 'pt-BR',
  'pt-pt': 'pt-PT',
  de: 'de-DE',
  it: 'it-IT',
  nl: 'nl-NL',
  ru: 'ru-RU',
  ar: 'ar-XA',
  hi: 'hi-IN',
  ja: 'ja-JP',
  ko: 'ko-KR',
  zh: 'zh-CN',
  'zh-cn': 'zh-CN',
  'zh-tw': 'zh-TW',
  tr: 'tr-TR',
  id: 'id-ID',
  pl: 'pl-PL',
  sv: 'sv-SE',
  no: 'nb-NO',
  da: 'da-DK',
  fi: 'fi-FI',
  uk: 'uk-UA',
  vi: 'vi-VN',
  th: 'th-TH',
  af: 'af-ZA',
};

export function resolveAiVoice(raw?: string | null): AiVoiceOption {
  const key = (raw ?? '').trim().toLowerCase();
  if (!key || key === 'default') {
    return VOICE_LOOKUP.get(DEFAULT_AI_VOICE_ID.toLowerCase())!;
  }
  if (key === 'classic' || key === 'standard') {
    return VOICE_LOOKUP.get('natural')!;
  }
  return VOICE_LOOKUP.get(key) ?? VOICE_LOOKUP.get(DEFAULT_AI_VOICE_ID.toLowerCase())!;
}

export function isKnownAiVoiceToken(raw?: string | null): boolean {
  const key = (raw ?? '').trim().toLowerCase();
  return VOICE_LOOKUP.has(key) || key === 'standard' || key === 'classic';
}

export function toGeminiTtsLanguage(lang: string): string {
  const clean = (lang || 'en').trim().toLowerCase();
  return GEMINI_LANG_MAP[clean] ?? 'en-US';
}

export function formatVoiceChoicesForWhatsApp(activeVoice?: string | null): string {
  const current = resolveAiVoice(activeVoice);
  const lines = [
    '*Available AI Voice Choices*',
    `Current voice: *${current.label}* (${current.gender})`,
    '',
    ...AI_VOICE_OPTIONS.map(
      (v) =>
        `• *${v.label}* (${v.gender}) — ${v.description}${v.id === current.id ? ' ✓' : ''}`
    ),
    '',
    'Try: *!tts puck Hey there, nice to hear from you!* or *!tts kore fr Bonjour!*',
  ];
  return formatTextForWhatsApp(lines.join('\n'));
}

/**
 * Strips WhatsApp/Markdown formatting, URLs, and emojis and expands common math symbols
 * so TTS speaks replies naturally without awkward pauses or failed chunks.
 */
export function cleanTextForSpeech(raw: string): string {
  let s = formatTextForWhatsApp(raw || '');
  s = s
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_~`]/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/•/g, '. ')
    .replace(/×/g, ' times ')
    .replace(/÷/g, ' divided by ')
    .replace(/≤/g, ' less than or equal to ')
    .replace(/≥/g, ' greater than or equal to ')
    .replace(/≠/g, ' not equal to ')
    .replace(/≈/g, ' approximately ')
    .replace(/√/g, ' square root of ')
    .replace(/±/g, ' plus or minus ')
    .replace(/°/g, ' degrees ')
    .replace(/\b(\d+)\s*\/\s*(\d+)\b/g, '$1 over $2')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

/**
 * Splits speech text into sentence/word-bounded chunks <= maxLen for Google Translate TTS.
 */
export function splitSpeechChunks(text: string, maxLen = 175): string[] {
  const clean = cleanTextForSpeech(text);
  if (!clean) return [];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < clean.length) {
    const remaining = clean.length - cursor;
    if (remaining <= maxLen) {
      chunks.push(clean.slice(cursor).trim());
      break;
    }
    const window = clean.slice(cursor, cursor + maxLen);
    let cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '));
    if (cut >= Math.floor(maxLen * 0.4)) {
      cut += 1;
    } else {
      cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(' '));
      if (cut <= 0) cut = maxLen;
    }
    const part = clean.slice(cursor, cursor + cut).trim();
    if (part) chunks.push(part);
    cursor += cut;
    while (cursor < clean.length && clean[cursor] === ' ') cursor += 1;
  }
  return chunks.filter(Boolean);
}

/**
 * Parses optional `[voice]` and `[lang]` prefixes for `!tts [voice] [lang] <text>`
 * while never mistaking normal words for voice/language codes.
 */
export function parseTtsCommandInput(
  rawArg: string,
  defaultLang = 'en',
  defaultVoice: string = DEFAULT_AI_VOICE_ID
): { lang: string; voice: AiVoiceId; text: string } {
  const fallbackLang = /^[a-z]{2}(?:-[A-Z]{2})?$/i.test(defaultLang.trim())
    ? defaultLang.trim()
    : 'en';
  let voice = resolveAiVoice(defaultVoice).id;
  let lang = fallbackLang;
  let rest = rawArg.trim();

  const firstTokenMatch = rest.match(/^([a-z]{2,12}(?:-[a-z]{2})?)\s+([\s\S]+)$/i);
  if (firstTokenMatch && isKnownAiVoiceToken(firstTokenMatch[1])) {
    voice = resolveAiVoice(firstTokenMatch[1]).id;
    rest = firstTokenMatch[2].trim();
  }

  const langMatch = rest.match(/^([a-z]{2}(?:-[a-z]{2})?)\s+([\s\S]+)$/i);
  if (langMatch && KNOWN_TTS_LANGS.has(langMatch[1].toLowerCase())) {
    lang = langMatch[1];
    rest = langMatch[2].trim();
  }

  return { lang, voice, text: rest };
}

/**
 * Computes a WhatsApp-native 64-bar waveform (values 0..100) from mono signed 16-bit LE PCM samples.
 */
export function computeWaveformFromPcm(pcm: Buffer, bars = 64): Uint8Array {
  const result = new Uint8Array(bars);
  const sampleCount = Math.floor(pcm.length / 2);
  if (sampleCount <= 0 || bars <= 0) return result;

  const blockSize = Math.max(1, Math.floor(sampleCount / bars));
  const rms = new Float64Array(bars);
  let maxRms = 0;

  for (let b = 0; b < bars; b += 1) {
    const start = Math.min(sampleCount - 1, b * blockSize);
    const end = b === bars - 1 ? sampleCount : Math.min(sampleCount, start + blockSize);
    let sumSq = 0;
    let count = 0;
    for (let i = start; i < end; i += 1) {
      const val = pcm.readInt16LE(i * 2) / 32768;
      sumSq += val * val;
      count += 1;
    }
    const level = count > 0 ? Math.sqrt(sumSq / count) : 0;
    rms[b] = level;
    if (level > maxRms) maxRms = level;
  }

  if (maxRms <= 1e-6) return result;
  for (let b = 0; b < bars; b += 1) {
    const normalized = Math.pow(rms[b] / maxRms, 0.8) * 100;
    result[b] = Math.max(4, Math.min(100, Math.round(normalized)));
  }
  return result;
}

function execFilePromise(cmd: string, args: string[], timeout = 15000): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout }, (err) => resolve(!err));
  });
}

function execFileBuffer(cmd: string, args: string[], timeout = 15000): Promise<Buffer | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, encoding: 'buffer', maxBuffer: 12 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) {
        resolve(null);
        return;
      }
      resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
    });
  });
}

async function probeDurationSeconds(filePath: string): Promise<number | null> {
  const out = await execFileBuffer(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    8000
  );
  if (!out) return null;
  const val = Number.parseFloat(out.toString('utf-8').trim());
  if (!Number.isFinite(val) || val <= 0) return null;
  return Math.max(1, Math.round(val));
}

async function fetchTtsChunkWithRetry(part: string, lang: string): Promise<Buffer> {
  const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${encodeURIComponent(lang)}&client=tw-ob&q=${encodeURIComponent(part)}`;
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const audioRes = await fetch(ttsUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Referer: 'https://translate.google.com/',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!audioRes.ok) {
        throw new Error(`TTS service error (${audioRes.status})`);
      }
      const buf = Buffer.from(await audioRes.arrayBuffer());
      if (buf.length > 200) return buf;
      throw new Error('TTS returned empty audio.');
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    }
  }
  throw lastError ?? new Error('Unable to synthesize voice audio.');
}

async function generateGeminiTtsWav(
  audioAi: GoogleGenAI,
  text: string,
  lang: string,
  voiceOption: AiVoiceOption
): Promise<Buffer> {
  const clean = cleanTextForSpeech(text).slice(0, 900);
  if (!clean) throw new Error('No speakable text provided for voice note.');

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.8-flash-lite-tts',
    input: [
      {
        type: 'text',
        text: clean,
        annotations: [
          {
            type: 'speech_metadata',
            style: voiceOption.stylePrompt || 'Warm, natural human voice',
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: toGeminiTtsLanguage(lang),
          voice: voiceOption.id,
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('Gemini TTS returned no audio data.');
  }
  const wavBuffer = Buffer.from(audio.data, 'base64');
  if (wavBuffer.length < 300) {
    throw new Error('Gemini TTS returned empty audio.');
  }
  return wavBuffer;
}

async function encodeFilesToWhatsAppVoiceNote(
  inputPaths: string[],
  voiceUsed: AiVoiceId,
  engineUsed: 'gemini' | 'classic',
  fallbackBuffers: Buffer[],
  fallbackMime: string
): Promise<SynthesizedVoiceNote> {
  const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const tmpOut = path.join(os.tmpdir(), `xcorp_vn_${id}.ogg`);

  try {
    const ffmpegArgs: string[] = ['-y', '-loglevel', 'error'];
    for (const p of inputPaths) {
      ffmpegArgs.push('-i', p);
    }
    if (inputPaths.length > 1) {
      const concatInputs = inputPaths.map((_, idx) => `[${idx}:a]`).join('');
      ffmpegArgs.push(
        '-filter_complex',
        `${concatInputs}concat=n=${inputPaths.length}:v=0:a=1[aout]`,
        '-map',
        '[aout]'
      );
    }
    ffmpegArgs.push(
      '-vn',
      '-c:a',
      'libopus',
      '-b:a',
      '32k',
      '-vbr',
      'on',
      '-compression_level',
      '10',
      '-application',
      'voip',
      '-frame_duration',
      '20',
      '-ar',
      '48000',
      '-ac',
      '1',
      '-f',
      'ogg',
      tmpOut
    );

    const ok = await execFilePromise('ffmpeg', ffmpegArgs, 20000);
    if (ok) {
      const oggBuf = await fs.promises.readFile(tmpOut).catch(() => null);
      if (oggBuf && oggBuf.length > 300) {
        const [probedSec, pcmBuf] = await Promise.all([
          probeDurationSeconds(tmpOut),
          execFileBuffer(
            'ffmpeg',
            ['-v', 'error', '-i', tmpOut, '-f', 's16le', '-ac', '1', '-ar', '16000', 'pipe:1'],
            12000
          ),
        ]);
        const pcmSec = pcmBuf && pcmBuf.length > 0 ? Math.max(1, Math.round(pcmBuf.length / (16000 * 2))) : 1;
        const seconds = probedSec ?? pcmSec;
        const waveform = pcmBuf && pcmBuf.length >= 128 ? computeWaveformFromPcm(pcmBuf, 64) : undefined;
        return {
          buffer: oggBuf,
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true,
          seconds,
          voiceUsed,
          engineUsed,
          ...(waveform ? { waveform } : {}),
        };
      }
    }

    const fallbackBuf = Buffer.concat(fallbackBuffers);
    const fallbackSec = inputPaths[0] ? (await probeDurationSeconds(inputPaths[0])) ?? 1 : 1;
    return {
      buffer: fallbackBuf,
      mimetype: fallbackMime,
      ptt: false,
      seconds: fallbackSec,
      voiceUsed,
      engineUsed,
    };
  } finally {
    fs.promises.unlink(tmpOut).catch(() => {});
  }
}

/**
 * Generates a browser-playable audio clip (`audio/wav` for Gemini voices, `audio/mpeg` for classic)
 * for previewing voice choices directly in the dashboard.
 */
export async function synthesizeVoicePreview(
  voice: string,
  lang = 'en',
  audioAi?: GoogleGenAI | null,
  customText?: string
): Promise<{ audioBase64: string; mimeType: string; voice: AiVoiceId; engineUsed: 'gemini' | 'classic' }> {
  const voiceOption = resolveAiVoice(voice);
  const sampleText =
    (customText ?? '').trim().slice(0, 180) ||
    `Hi! I'm ${voiceOption.label}, your WhatsApp assistant voice. Sounds good, right?`;

  if (voiceOption.engine === 'gemini' && audioAi) {
    try {
      const wavBuf = await generateGeminiTtsWav(audioAi, sampleText, lang, voiceOption);
      return {
        audioBase64: wavBuf.toString('base64'),
        mimeType: 'audio/wav',
        voice: voiceOption.id,
        engineUsed: 'gemini',
      };
    } catch {
      // Fall back to classic TTS preview below if Gemini TTS is temporarily unavailable
    }
  }

  const safeLang = /^[a-z]{2}(?:-[A-Z]{2})?$/i.test(lang.trim()) ? lang.trim() : 'en';
  const chunks = splitSpeechChunks(sampleText, 175).slice(0, 2);
  const mp3Buffers: Buffer[] = [];
  for (const part of chunks) {
    mp3Buffers.push(await fetchTtsChunkWithRetry(part, safeLang));
  }
  return {
    audioBase64: Buffer.concat(mp3Buffers).toString('base64'),
    mimeType: 'audio/mpeg',
    voice: voiceOption.engine === 'classic' ? voiceOption.id : 'natural',
    engineUsed: 'classic',
  };
}

/**
 * Generates a native WhatsApp Push-To-Talk voice note (`audio/ogg; codecs=opus`, mono 48kHz)
 * along with real duration (`seconds`) and a 64-bar `waveform`.
 * Uses Gemini 3.8 TTS when a Gemini voice choice is selected and `audioAi` is supplied,
 * falling back cleanly to Google Translate TTS if unavailable.
 */
export async function synthesizeVoiceNote(
  text: string,
  lang = 'en',
  options?: SynthesizeVoiceOptions
): Promise<SynthesizedVoiceNote> {
  const safeLang = /^[a-z]{2}(?:-[A-Z]{2})?$/i.test(lang.trim()) ? lang.trim() : 'en';
  const voiceOption = resolveAiVoice(options?.voice);
  const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  // 1) Try Gemini expressive voice first when chosen and available
  if (voiceOption.engine === 'gemini' && options?.audioAi) {
    const tmpWav = path.join(os.tmpdir(), `xcorp_vn_${id}.wav`);
    try {
      const wavBuf = await generateGeminiTtsWav(options.audioAi, text, safeLang, voiceOption);
      await fs.promises.writeFile(tmpWav, wavBuf);
      return await encodeFilesToWhatsAppVoiceNote([tmpWav], voiceOption.id, 'gemini', [wavBuf], 'audio/wav');
    } catch {
      // Graceful fallback to classic TTS so WhatsApp voice notes never fail silently
    } finally {
      fs.promises.unlink(tmpWav).catch(() => {});
    }
  }

  // 2) Classic Google Translate TTS path (Standard choice or resilient fallback)
  const chunks = splitSpeechChunks(text, 175).slice(0, 8);
  if (chunks.length === 0) throw new Error('No speakable text provided for voice note.');

  const mp3Buffers: Buffer[] = [];
  for (const part of chunks) {
    mp3Buffers.push(await fetchTtsChunkWithRetry(part, safeLang));
  }

  const partPaths: string[] = [];
  try {
    for (let i = 0; i < mp3Buffers.length; i += 1) {
      const p = path.join(os.tmpdir(), `xcorp_vn_${id}_${i}.mp3`);
      await fs.promises.writeFile(p, mp3Buffers[i]);
      partPaths.push(p);
    }
    return await encodeFilesToWhatsAppVoiceNote(partPaths, 'natural', 'classic', mp3Buffers, 'audio/mpeg');
  } finally {
    for (const p of partPaths) fs.promises.unlink(p).catch(() => {});
  }
}
