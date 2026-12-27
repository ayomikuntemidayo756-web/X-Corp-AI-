import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { formatTextForWhatsApp } from './whatsappFormat.ts';

export interface SynthesizedVoiceNote {
  buffer: Buffer;
  mimetype: string;
  ptt: boolean;
  seconds: number;
  waveform?: Uint8Array;
}

const KNOWN_TTS_LANGS = new Set([
  'en', 'fr', 'es', 'pt', 'de', 'it', 'nl', 'ru', 'ar', 'hi', 'ja', 'ko', 'zh', 'tr', 'id',
  'pl', 'sv', 'no', 'da', 'fi', 'uk', 'vi', 'th', 'yo', 'ig', 'ha', 'sw', 'af', 'am',
  'en-us', 'en-gb', 'en-ng', 'pt-br', 'pt-pt', 'es-mx', 'es-es', 'fr-ca', 'zh-cn', 'zh-tw',
]);

/**
 * Strips WhatsApp/Markdown formatting, URLs, and emojis and expands common math symbols
 * so Google TTS speaks replies naturally without awkward pauses or failed chunks.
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
 * Parses optional `[lang]` prefix for `!tts [lang] <text>` while never mistaking normal words for codes.
 */
export function parseTtsCommandInput(
  rawArg: string,
  defaultLang = 'en'
): { lang: string; text: string } {
  const fallbackLang = /^[a-z]{2}(?:-[A-Z]{2})?$/i.test(defaultLang.trim())
    ? defaultLang.trim()
    : 'en';
  const trimmed = rawArg.trim();
  const match = trimmed.match(/^([a-z]{2}(?:-[a-z]{2})?)\s+([\s\S]+)$/i);
  if (match && KNOWN_TTS_LANGS.has(match[1].toLowerCase())) {
    return { lang: match[1], text: match[2].trim() };
  }
  return { lang: fallbackLang, text: trimmed };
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

/**
 * Generates a native WhatsApp Push-To-Talk voice note (`audio/ogg; codecs=opus`, mono 48kHz)
 * along with real duration (`seconds`) and a 64-bar `waveform` so WhatsApp never shows `0:00` or fails playback.
 * Never returns `ptt: true` if FFmpeg falls back to MP3.
 */
export async function synthesizeVoiceNote(
  text: string,
  lang = 'en'
): Promise<SynthesizedVoiceNote> {
  const safeLang = /^[a-z]{2}(?:-[A-Z]{2})?$/i.test(lang.trim()) ? lang.trim() : 'en';
  const chunks = splitSpeechChunks(text, 175).slice(0, 8);
  if (chunks.length === 0) throw new Error('No speakable text provided for voice note.');

  const mp3Buffers: Buffer[] = [];
  for (const part of chunks) {
    mp3Buffers.push(await fetchTtsChunkWithRetry(part, safeLang));
  }

  const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const partPaths: string[] = [];
  const tmpOut = path.join(os.tmpdir(), `xcorp_vn_${id}.ogg`);

  try {
    for (let i = 0; i < mp3Buffers.length; i += 1) {
      const p = path.join(os.tmpdir(), `xcorp_vn_${id}_${i}.mp3`);
      await fs.promises.writeFile(p, mp3Buffers[i]);
      partPaths.push(p);
    }

    const ffmpegArgs: string[] = ['-y', '-loglevel', 'error'];
    for (const p of partPaths) {
      ffmpegArgs.push('-i', p);
    }
    if (partPaths.length > 1) {
      const concatInputs = partPaths.map((_, idx) => `[${idx}:a]`).join('');
      ffmpegArgs.push(
        '-filter_complex',
        `${concatInputs}concat=n=${partPaths.length}:v=0:a=1[aout]`,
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
          ...(waveform ? { waveform } : {}),
        };
      }
    }

    // Fallback: only send as regular audio (ptt: false) so WhatsApp Android still plays it cleanly
    const fallbackBuf = Buffer.concat(mp3Buffers);
    const fallbackSec = partPaths[0] ? (await probeDurationSeconds(partPaths[0])) ?? 1 : 1;
    return {
      buffer: fallbackBuf,
      mimetype: 'audio/mpeg',
      ptt: false,
      seconds: fallbackSec,
    };
  } finally {
    for (const p of partPaths) fs.promises.unlink(p).catch(() => {});
    fs.promises.unlink(tmpOut).catch(() => {});
  }
}
