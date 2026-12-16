import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { GifProvider } from '../src/types/bot.ts';

export const VALID_GIF_REACTIONS = new Set([
  'airkiss', 'angrystare', 'bite', 'bleh', 'blush', 'brofist', 'bye', 'celebrate', 'cheers',
  'clap', 'confused', 'cool', 'cry', 'cuddle', 'dance', 'drool', 'evillaugh',
  'facepalm', 'handhold', 'happy', 'headbang', 'hug', 'huh', 'kiss', 'laugh',
  'lick', 'love', 'mad', 'nervous', 'no', 'nom', 'nosebleed', 'nuzzle', 'nyah',
  'pat', 'peek', 'pinch', 'poke', 'pout', 'punch', 'roll', 'run', 'sad',
  'scared', 'shout', 'shrug', 'shy', 'sigh', 'sing', 'sip', 'slap', 'sleep',
  'slowclap', 'smack', 'smile', 'smug', 'sneeze', 'sorry', 'stare', 'stop',
  'surprised', 'sweat', 'thumbsup', 'tickle', 'tired', 'wave', 'wink', 'woah',
  'yawn', 'yay', 'yes',
]);

export const REACTION_GIF_ALIASES: Record<string, string> = {
  highfive: 'brofist',
  high_five: 'brofist',
  cheer: 'celebrate',
  salute: 'thumbsup',
  joke: 'laugh',
  dadjoke: 'laugh',
  fact: 'woah',
  quote: 'smile',
  motivation: 'thumbsup',
  advice: 'thumbsup',
  pickup: 'wink',
  trivia: 'confused',
  riddle: 'huh',
  '8ball': 'huh',
  truth: 'nervous',
  dare: 'smug',
  ship: 'love',
  aura: 'cool',
  dice: 'roll',
  flip: 'happy',
  slot_spin: 'nervous',
  slot_win: 'celebrate',
  slot_match: 'yay',
  rps_win: 'celebrate',
  rps_lose: 'smug',
  rps_tie: 'shrug',
  roast: 'smug',
  compliment: 'blush',
  wyr: 'confused',
  wouldyourather: 'confused',
  neverever: 'nervous',
  challenge: 'yay',
  ttt: 'cool',
  bingo: 'celebrate',
  wordle: 'yay',
  hangman: 'nervous',
  guessnumber: 'huh',
};

const WAIFU_PICS_TAG_MAP: Record<string, string> = {
  hug: 'hug',
  pat: 'pat',
  poke: 'poke',
  dance: 'dance',
  cry: 'cry',
  wave: 'wave',
  highfive: 'highfive',
  brofist: 'highfive',
  happy: 'happy',
  celebrate: 'happy',
  yay: 'happy',
  laugh: 'happy',
  clap: 'happy',
  cheers: 'happy',
  wink: 'wink',
  smile: 'smile',
  slap: 'slap',
  kiss: 'kiss',
  cuddle: 'cuddle',
  blush: 'blush',
  shy: 'blush',
  smug: 'smug',
  punch: 'bonk',
  bite: 'bite',
  nom: 'nom',
  yeet: 'yeet',
  kick: 'kick',
  bye: 'wave',
};

export interface CachedGifItem {
  mp4: Buffer;
  jpegThumbnail?: string;
  width: number;
  height: number;
  seconds: number;
  providerUsed: string;
}

interface DiskGifMeta {
  tag: string;
  providerUsed: string;
  width: number;
  height: number;
  seconds: number;
  jpegThumbnail?: string;
  createdAt: string;
}

const memoryCache = new Map<string, CachedGifItem[]>();
let gifCacheDir = path.resolve(process.cwd(), 'data', 'gif-cache');
let ffmpegCheckResult: boolean | null = null;

export function configureGifEngine(dataDir: string): void {
  gifCacheDir = path.resolve(dataDir, 'gif-cache');
  if (!fs.existsSync(gifCacheDir)) {
    fs.mkdirSync(gifCacheDir, { recursive: true });
  }
  loadDiskGifCache();
}

export async function isFfmpegInstalled(): Promise<boolean> {
  if (ffmpegCheckResult !== null) return ffmpegCheckResult;
  ffmpegCheckResult = await new Promise<boolean>((resolve) => {
    execFile('ffmpeg', ['-version'], { timeout: 3000 }, (err) => {
      resolve(!err);
    });
  });
  return ffmpegCheckResult;
}

function loadDiskGifCache(): void {
  try {
    if (!fs.existsSync(gifCacheDir)) return;
    const files = fs.readdirSync(gifCacheDir).filter((f) => f.endsWith('.mp4'));
    for (const file of files.slice(-120)) {
      const mp4Path = path.join(gifCacheDir, file);
      const metaPath = mp4Path.replace(/\.mp4$/, '.meta.json');
      if (!fs.existsSync(metaPath)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as DiskGifMeta;
        const mp4 = fs.readFileSync(mp4Path);
        if (!meta.tag || !isValidMp4Buffer(mp4)) continue;
        const pool = memoryCache.get(meta.tag) ?? [];
        if (pool.length < 4) {
          pool.push({
            mp4,
            jpegThumbnail: meta.jpegThumbnail,
            width: meta.width || 320,
            height: meta.height || 240,
            seconds: meta.seconds || 3,
            providerUsed: meta.providerUsed || 'disk-cache',
          });
          memoryCache.set(meta.tag, pool);
        }
      } catch {
        // Ignore corrupted cache entry
      }
    }
  } catch {
    // Non-fatal
  }
}

function persistGifToDisk(tag: string, item: CachedGifItem): void {
  try {
    if (!fs.existsSync(gifCacheDir)) {
      fs.mkdirSync(gifCacheDir, { recursive: true });
    }
    const existingForTag = fs
      .readdirSync(gifCacheDir)
      .filter((f) => f.startsWith(`${tag}_`) && f.endsWith('.mp4'));
    if (existingForTag.length >= 4) return;

    const hash = crypto.createHash('sha1').update(item.mp4).digest('hex').slice(0, 10);
    const base = `${tag}_${hash}`;
    const mp4Path = path.join(gifCacheDir, `${base}.mp4`);
    const metaPath = path.join(gifCacheDir, `${base}.meta.json`);
    if (fs.existsSync(mp4Path)) return;

    const meta: DiskGifMeta = {
      tag,
      providerUsed: item.providerUsed,
      width: item.width,
      height: item.height,
      seconds: item.seconds,
      jpegThumbnail: item.jpegThumbnail,
      createdAt: new Date().toISOString(),
    };
    fs.writeFileSync(mp4Path, item.mp4);
    fs.writeFileSync(metaPath, JSON.stringify(meta));
  } catch {
    // Non-fatal disk cache write
  }
}

function isValidMp4Buffer(buf: Buffer): boolean {
  if (!buf || buf.length < 512) return false;
  const headerSlice = buf.subarray(0, 32).toString('latin1');
  return headerSlice.includes('ftyp');
}

function probeVideoDimensions(
  mp4Path: string
): Promise<{ width: number; height: number; seconds: number }> {
  return new Promise((resolve) => {
    execFile(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height,duration',
        '-of',
        'json',
        mp4Path,
      ],
      { timeout: 3000 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({ width: 320, height: 240, seconds: 3 });
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as {
            streams?: Array<{ width?: number; height?: number; duration?: string | number }>;
          };
          const s = parsed.streams?.[0];
          const width = Number(s?.width) > 0 ? Math.round(Number(s?.width)) : 320;
          const height = Number(s?.height) > 0 ? Math.round(Number(s?.height)) : 240;
          const rawDur = Number(s?.duration);
          const seconds =
            Number.isFinite(rawDur) && rawDur > 0 ? Math.max(1, Math.min(8, Math.round(rawDur))) : 3;
          resolve({ width, height, seconds });
        } catch {
          resolve({ width: 320, height: 240, seconds: 3 });
        }
      }
    );
  });
}

export function convertMediaBufferToWhatsAppGifMp4(
  inputBuffer: Buffer,
  inputExt = 'gif',
  providerUsed = 'otakugifs'
): Promise<CachedGifItem> {
  return new Promise((resolve, reject) => {
    const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const safeExt = inputExt.replace(/[^a-z0-9]/gi, '') || 'gif';
    const tmpIn = path.join(os.tmpdir(), `xcorp_${id}_in.${safeExt}`);
    const tmpOut = path.join(os.tmpdir(), `xcorp_${id}_out.mp4`);
    const tmpThumb = path.join(os.tmpdir(), `xcorp_${id}_thumb.jpg`);

    fs.promises
      .writeFile(tmpIn, inputBuffer)
      .then(() => {
        execFile(
          'ffmpeg',
          [
            '-y',
            '-i',
            tmpIn,
            '-movflags',
            'faststart',
            '-pix_fmt',
            'yuv420p',
            '-vf',
            "fps=15,scale='min(480,trunc(iw/2)*2)':-2:flags=lanczos",
            '-c:v',
            'libx264',
            '-profile:v',
            'baseline',
            '-level',
            '3.0',
            '-preset',
            'ultrafast',
            '-crf',
            '27',
            '-t',
            '6',
            '-an',
            tmpOut,
          ],
          { timeout: 14000 },
          async (err, _stdout, stderr) => {
            if (err) {
              fs.promises.unlink(tmpIn).catch(() => {});
              fs.promises.unlink(tmpOut).catch(() => {});
              reject(new Error(stderr || err.message));
              return;
            }
            try {
              const mp4 = await fs.promises.readFile(tmpOut);
              if (!isValidMp4Buffer(mp4)) {
                throw new Error('FFmpeg produced an invalid or empty MP4 output.');
              }

              const dims = await probeVideoDimensions(tmpOut);
              let jpegThumbnail: string | undefined;
              await new Promise<void>((resThumb) => {
                execFile(
                  'ffmpeg',
                  ['-y', '-i', tmpOut, '-vframes', '1', '-vf', 'scale=160:-2', '-q:v', '6', tmpThumb],
                  { timeout: 4000 },
                  () => resThumb()
                );
              });
              try {
                const thumbBuf = await fs.promises.readFile(tmpThumb);
                if (thumbBuf.length > 0) jpegThumbnail = thumbBuf.toString('base64');
              } catch {
                // Optional thumbnail
              }
              resolve({
                mp4,
                jpegThumbnail,
                width: dims.width,
                height: dims.height,
                seconds: dims.seconds,
                providerUsed,
              });
            } catch (readErr) {
              reject(readErr);
            } finally {
              fs.promises.unlink(tmpIn).catch(() => {});
              fs.promises.unlink(tmpOut).catch(() => {});
              fs.promises.unlink(tmpThumb).catch(() => {});
            }
          }
        );
      })
      .catch(reject);
  });
}

async function fetchMediaUrl(url: string): Promise<{ buffer: Buffer; ext: string } | null> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'XCorpAI-WhatsAppBot/2.0' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) return null;

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 256 || buf.length > 10 * 1024 * 1024) return null;

  let ext = 'gif';
  if (contentType.includes('mp4') || url.toLowerCase().includes('.mp4')) ext = 'mp4';
  else if (contentType.includes('webp') || url.toLowerCase().includes('.webp')) ext = 'webp';
  return { buffer: buf, ext };
}

async function fetchFromOtakuGifs(tag: string): Promise<{ url: string; provider: string } | null> {
  const otakuTag = REACTION_GIF_ALIASES[tag] ?? tag;
  const safeTag = VALID_GIF_REACTIONS.has(otakuTag) ? otakuTag : 'happy';
  const apiRes = await fetch(
    `https://api.otakugifs.xyz/gif?reaction=${encodeURIComponent(safeTag)}`,
    {
      headers: { 'User-Agent': 'XCorpAI-WhatsAppBot/2.0' },
      signal: AbortSignal.timeout(7000),
    }
  );
  if (!apiRes.ok) return null;
  const payload = (await apiRes.json()) as { url?: string };
  return payload.url ? { url: payload.url, provider: 'otakugifs' } : null;
}

async function fetchFromWaifuPics(rawTag: string): Promise<{ url: string; provider: string } | null> {
  const mapped =
    WAIFU_PICS_TAG_MAP[rawTag] ??
    WAIFU_PICS_TAG_MAP[REACTION_GIF_ALIASES[rawTag] ?? ''] ??
    null;
  if (!mapped) return null;
  const apiRes = await fetch(`https://api.waifu.pics/sfw/${encodeURIComponent(mapped)}`, {
    headers: { 'User-Agent': 'XCorpAI-WhatsAppBot/2.0' },
    signal: AbortSignal.timeout(7000),
  });
  if (!apiRes.ok) return null;
  const payload = (await apiRes.json()) as { url?: string };
  return payload.url ? { url: payload.url, provider: 'waifu' } : null;
}

async function fetchFromTenor(tag: string): Promise<{ url: string; provider: string } | null> {
  const key = process.env.TENOR_API_KEY?.trim();
  if (!key) return null;
  const q = encodeURIComponent(`anime ${tag} reaction`);
  const res = await fetch(
    `https://tenor.googleapis.com/v2/search?q=${q}&key=${encodeURIComponent(key)}&limit=8&media_filter=mp4,gif`,
    { signal: AbortSignal.timeout(7000) }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    results?: Array<{ media_formats?: { mp4?: { url?: string }; gif?: { url?: string } } }>;
  };
  const items = data.results ?? [];
  if (items.length === 0) return null;
  const pick = items[Math.floor(Math.random() * items.length)];
  const url = pick?.media_formats?.mp4?.url || pick?.media_formats?.gif?.url;
  return url ? { url, provider: 'tenor' } : null;
}

const GIPHY_QUERY_ALIASES: Record<string, string> = {
  highfive: 'high five reaction',
  brofist: 'fist bump reaction',
  airkiss: 'blowing kiss reaction',
  angrystare: 'angry stare reaction',
  evillaugh: 'evil laugh reaction',
  handhold: 'holding hands reaction',
  headbang: 'headbang reaction',
  nosebleed: 'anime nosebleed reaction',
  slowclap: 'slow clap reaction',
  thumbsup: 'thumbs up reaction',
  bye: 'goodbye wave reaction',
  wouldyourather: 'thinking confused reaction',
  neverever: 'shocked guilty reaction',
  guessnumber: 'thinking numbers reaction',
};

function buildGiphySearchQuery(rawTag: string, isKnownReaction: boolean): string {
  const clean = rawTag.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!clean) return 'happy reaction';
  if (GIPHY_QUERY_ALIASES[clean]) return GIPHY_QUERY_ALIASES[clean];
  if (clean.includes(' ')) return clean;
  return isKnownReaction ? `${clean} reaction` : clean;
}

function getCacheKeyAndTag(rawTag: string): {
  cleanRaw: string;
  canonicalTag: string;
  cacheKey: string;
  isKnownReaction: boolean;
} {
  const cleanRaw = rawTag.trim().toLowerCase() || 'happy';
  const mapped = REACTION_GIF_ALIASES[cleanRaw] ?? cleanRaw;
  const isKnownReaction = VALID_GIF_REACTIONS.has(mapped);
  const canonicalTag = isKnownReaction ? mapped : cleanRaw;
  const slug = canonicalTag.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || 'happy';
  return {
    cleanRaw,
    canonicalTag,
    cacheKey: isKnownReaction ? canonicalTag : `q_${slug}`,
    isKnownReaction,
  };
}

async function fetchFromGiphyApi(
  searchQuery: string,
  apiKey: string,
  mode: 'search' | 'trending' | 'random' = 'search'
): Promise<Array<{ url: string; provider: string }>> {
  const endpoint =
    mode === 'trending'
      ? `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(apiKey)}&limit=12&rating=pg-13`
      : mode === 'random'
        ? `https://api.giphy.com/v1/gifs/random?api_key=${encodeURIComponent(apiKey)}&rating=pg-13`
        : `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(searchQuery)}&limit=10&rating=pg-13`;
  const res = await fetch(endpoint, { signal: AbortSignal.timeout(7000) });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    data?:
      | Array<{
          images?: {
            downsized_small?: { mp4?: string };
            fixed_height?: { mp4?: string; url?: string };
            original?: { mp4?: string; url?: string };
          };
        }>
      | {
          images?: {
            downsized_small?: { mp4?: string };
            fixed_height?: { mp4?: string; url?: string };
            original?: { mp4?: string; url?: string };
          };
        };
  };
  const items = Array.isArray(data.data) ? data.data : data.data ? [data.data] : [];
  if (items.length === 0) return [];
  const shuffled = [...items].sort(() => Math.random() - 0.5);
  const urls: Array<{ url: string; provider: string }> = [];
  for (const item of shuffled) {
    const u =
      item.images?.downsized_small?.mp4 ||
      item.images?.fixed_height?.mp4 ||
      item.images?.original?.mp4 ||
      item.images?.fixed_height?.url ||
      item.images?.original?.url;
    if (u) urls.push({ url: u, provider: 'giphy' });
  }
  return urls;
}

async function fetchFromGiphyPublicSearch(
  searchQuery: string
): Promise<Array<{ url: string; provider: string }>> {
  const slug = searchQuery
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'happy-reaction';
  const res = await fetch(`https://giphy.com/search/${encodeURIComponent(slug)}`, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return [];
  const html = await res.text();
  const idMatches = Array.from(
    html.matchAll(/media[0-9]*\.giphy\.com\/media\/(?:v1\.[^/"'\\]+\/)?([A-Za-z0-9]{10,24})/g)
  ).map((m) => m[1]);
  const uniqueIds = Array.from(new Set(idMatches)).slice(0, 12);
  if (uniqueIds.length === 0) return [];

  const shuffled = [...uniqueIds].sort(() => Math.random() - 0.5).slice(0, 4);
  const candidates: Array<{ url: string; provider: string }> = [];
  for (const id of shuffled) {
    candidates.push({ url: `https://media.giphy.com/media/${id}/giphy.mp4`, provider: 'giphy-public' });
    candidates.push({ url: `https://media.giphy.com/media/${id}/giphy.gif`, provider: 'giphy-public' });
  }
  return candidates;
}

async function fetchGiphyCandidates(
  rawTag: string,
  isKnownReaction: boolean
): Promise<Array<{ url: string; provider: string }>> {
  const cleanLower = rawTag.trim().toLowerCase();
  const mode: 'search' | 'trending' | 'random' =
    cleanLower === 'trending' ? 'trending' : cleanLower === 'random' ? 'random' : 'search';
  const query = buildGiphySearchQuery(rawTag, isKnownReaction);
  const key = process.env.GIPHY_API_KEY?.trim();
  if (key) {
    try {
      const apiResults = await fetchFromGiphyApi(query, key, mode);
      if (apiResults.length > 0) return apiResults;
    } catch {
      // Fall through to Giphy public search if API key fails or hits rate limit
    }
  }
  return fetchFromGiphyPublicSearch(mode === 'trending' || mode === 'random' ? 'trending reaction' : query);
}

function buildProviderOrder(preferred: GifProvider): GifProvider[] {
  if (preferred !== 'auto') {
    return [preferred];
  }
  const all: GifProvider[] = ['giphy'];
  if (process.env.TENOR_API_KEY?.trim()) all.push('tenor');
  all.push('otakugifs', 'waifu');
  return all;
}

export async function fetchFreshReactionGif(
  rawTag: string,
  preferredProvider: GifProvider = 'auto'
): Promise<{ item: CachedGifItem | null; error?: string }> {
  const { cleanRaw, canonicalTag, cacheKey, isKnownReaction } = getCacheKeyAndTag(rawTag);

  const ffmpegReady = await isFfmpegInstalled();
  if (!ffmpegReady) {
    return {
      item: null,
      error: 'FFmpeg binary is not available on the server to convert animated GIFs to WhatsApp MP4.',
    };
  }

  const order = buildProviderOrder(preferredProvider);
  const errors: string[] = [];

  for (const provider of order) {
    const maxAttempts = provider === 'otakugifs' ? 2 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        let candidates: Array<{ url: string; provider: string }> = [];
        if (provider === 'tenor') {
          const single = await fetchFromTenor(cleanRaw);
          if (single) candidates = [single];
        } else if (provider === 'giphy') {
          candidates = await fetchGiphyCandidates(cleanRaw, isKnownReaction);
        } else if (provider === 'waifu') {
          const single = await fetchFromWaifuPics(cleanRaw);
          if (single) candidates = [single];
        } else {
          const single = await fetchFromOtakuGifs(isKnownReaction ? canonicalTag : 'happy');
          if (single) candidates = [single];
        }

        if (candidates.length === 0) {
          errors.push(`${provider}: no matching GIFs returned for "${cleanRaw}"`);
          continue;
        }

        for (const candidate of candidates.slice(0, 3)) {
          const media = await fetchMediaUrl(candidate.url);
          if (!media) {
            errors.push(`${candidate.provider}: unreadable media URL`);
            continue;
          }

          const converted = await convertMediaBufferToWhatsAppGifMp4(
            media.buffer,
            media.ext,
            candidate.provider
          );

          const pool = memoryCache.get(cacheKey) ?? [];
          memoryCache.set(cacheKey, [...pool, converted].slice(-4));
          if (memoryCache.size > 60) {
            const oldest = memoryCache.keys().next().value;
            if (oldest) memoryCache.delete(oldest);
          }
          persistGifToDisk(cacheKey, converted);
          return { item: converted };
        }
      } catch (err) {
        errors.push(`${provider}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  return {
    item: null,
    error: errors[0] || `All GIF providers failed for tag "${cleanRaw}"`,
  };
}

export async function fetchReactionGifAsMp4(
  rawTag: string,
  preferredProvider: GifProvider = 'auto'
): Promise<CachedGifItem | null> {
  const { cleanRaw, cacheKey } = getCacheKeyAndTag(rawTag);

  const cachedPool = memoryCache.get(cacheKey) ?? [];
  const matchingCached =
    preferredProvider === 'auto'
      ? cachedPool
      : cachedPool.filter((item) => item.providerUsed.startsWith(preferredProvider));

  if (preferredProvider === 'auto' && cleanRaw !== 'random' && cleanRaw !== 'trending' && matchingCached.length >= 2) {
    const picked = matchingCached[Math.floor(Math.random() * matchingCached.length)];
    if (matchingCached.length < 4) {
      void fetchFreshReactionGif(cleanRaw, preferredProvider).catch(() => {});
    }
    return picked;
  }

  const fresh = await fetchFreshReactionGif(cleanRaw, preferredProvider);
  if (fresh.item) return fresh.item;

  if (preferredProvider !== 'auto') {
    const fallbackAuto = await fetchFreshReactionGif(cleanRaw, 'auto');
    if (fallbackAuto.item) return fallbackAuto.item;
  }

  return matchingCached[0] ?? cachedPool[0] ?? null;
}

export function prewarmReactionGifs(): void {
  const hotTags = [
    'hug',
    'pat',
    'poke',
    'dance',
    'cry',
    'wave',
    'highfive',
    'facepalm',
    'happy',
    'sad',
    'laugh',
    'shy',
    'clap',
    'smile',
    'wink',
  ];
  void (async () => {
    for (const tag of hotTags) {
      const { cacheKey } = getCacheKeyAndTag(tag);
      if ((memoryCache.get(cacheKey)?.length ?? 0) === 0) {
        await fetchFreshReactionGif(tag, 'auto').catch(() => {});
      }
    }
  })();
}

export async function testGifDelivery(
  rawTag: string,
  preferredProvider: GifProvider = 'auto'
): Promise<{
  ok: boolean;
  tag: string;
  providerRequested: GifProvider;
  providerUsed?: string;
  ffmpegInstalled: boolean;
  byteSize?: number;
  width?: number;
  height?: number;
  seconds?: number;
  hasThumbnail?: boolean;
  previewDataUrl?: string;
  error?: string;
}> {
  const tag = rawTag.trim().toLowerCase() || 'hug';
  const ffmpegInstalled = await isFfmpegInstalled();
  const res = await fetchFreshReactionGif(tag, preferredProvider);
  if (res.item) {
    return {
      ok: true,
      tag,
      providerRequested: preferredProvider,
      providerUsed: res.item.providerUsed,
      ffmpegInstalled,
      byteSize: res.item.mp4.length,
      width: res.item.width,
      height: res.item.height,
      seconds: res.item.seconds,
      hasThumbnail: Boolean(res.item.jpegThumbnail),
      previewDataUrl: `data:video/mp4;base64,${res.item.mp4.toString('base64')}`,
    };
  }
  if (preferredProvider === 'auto') {
    const fallback = await fetchReactionGifAsMp4(tag, preferredProvider);
    if (fallback) {
      return {
        ok: true,
        tag,
        providerRequested: preferredProvider,
        providerUsed: `${fallback.providerUsed} (cached)`,
        ffmpegInstalled,
        byteSize: fallback.mp4.length,
        width: fallback.width,
        height: fallback.height,
        seconds: fallback.seconds,
        hasThumbnail: Boolean(fallback.jpegThumbnail),
        previewDataUrl: `data:video/mp4;base64,${fallback.mp4.toString('base64')}`,
      };
    }
  }
  return {
    ok: false,
    tag,
    providerRequested: preferredProvider,
    ffmpegInstalled,
    error: res.error || 'Unable to fetch or convert GIF.',
  };
}
