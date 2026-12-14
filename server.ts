import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import pino from 'pino';
import { initializeApp, getApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import makeWASocket, {
  Browsers,
  BufferJSON,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  initAuthCreds,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  proto,
  WAMessageStubType,
  type AnyMessageContent,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataSet,
  type SignalDataTypeMap,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type {
  ActivityLogEntry,
  ApprovedContact,
  BotConfig,
  ChatMessage,
  PendingWhatsAppEvent,
  ReplyRule,
  TonePreset,
  VaultItem,
  VaultMediaType,
} from './src/types/bot.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, 'data');
const WA_SESSIONS_DIR = path.resolve(DATA_DIR, 'wa-sessions');
const WA_MEDIA_DIR = path.resolve(DATA_DIR, 'wa-media');
const FIREBASE_CONFIG_PATH = path.resolve(__dirname, 'firebase-applet-config.json');

if (!fs.existsSync(WA_SESSIONS_DIR)) {
  fs.mkdirSync(WA_SESSIONS_DIR, { recursive: true });
}
if (!fs.existsSync(WA_MEDIA_DIR)) {
  fs.mkdirSync(WA_MEDIA_DIR, { recursive: true });
}

const firebaseConfigRaw = JSON.parse(fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf-8')) as {
  projectId: string;
};

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfigRaw.projectId });
const adminAuth = getAuth(adminApp);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const baileyLogger = pino({ level: 'error' });

const TONE_DESCRIPTIONS: Record<TonePreset, string> = {
  casual:
    'Warm, natural, friendly WhatsApp texting style. Use relaxed phrasing like a real person messaging a friend.',
  professional:
    'Polite, clear, and courteous professional tone suitable for clients or colleagues.',
  busy:
    'Brief, polite, and focused on letting the sender know you are currently occupied and will follow up properly soon.',
  concise:
    'Ultra-short, direct, and efficient. Answer in as few words as possible without sounding rude.',
  custom: 'Follow the user-defined persona instructions strictly.',
};

const MENU_COMMANDS = [
  { command: 'menu', description: 'Show all bot commands & features', category: 'Bot' },
  { command: 'vv', description: 'Reveal a View-Once photo, video, or audio', category: 'Recovery' },
  { command: 'save', description: 'Save quoted media into your X-Corp Vault', category: 'Recovery' },
  { command: 'vault', description: 'Check recovered deleted & View-Once count', category: 'Recovery' },
  { command: 'analyze', description: 'Describe an image or transcribe a voice note', category: 'Media AI' },
  { command: 'read', description: 'Extract text or read details from media', category: 'Media AI' },
  { command: 'ai', description: 'Ask AI anything (e.g. !ai explain quantum physics)', category: 'AI Tools' },
  { command: 'translate', description: 'Translate text or quoted chat (!translate Spanish hi)', category: 'AI Tools' },
  { command: 'summarize', description: 'Summarize recent chat or quoted text', category: 'AI Tools' },
  { command: 'define', description: 'Dictionary definition & example sentence', category: 'AI Tools' },
  { command: 'poll', description: 'Create a WhatsApp poll (!poll Lunch? | Pizza | Tacos)', category: 'Tools' },
  { command: 'calc', description: 'Evaluate math expressions (!calc (45*12)/3)', category: 'Tools' },
  { command: 'time', description: 'Current world time (!time Lagos or Tokyo)', category: 'Tools' },
  { command: 'remind', description: 'Set a reminder timer (!remind 10m call Alex)', category: 'Tools' },
  { command: 'joke', description: 'Get a fresh joke every time', category: 'Fun' },
  { command: 'fact', description: 'Discover a surprising verified fact', category: 'Fun' },
  { command: 'quote', description: 'Get a fresh quote or perspective', category: 'Fun' },
  { command: 'compliment', description: 'Send a warm personalized compliment', category: 'Fun' },
  { command: 'advice', description: 'Get a practical piece of life advice', category: 'Fun' },
  { command: 'pickup', description: 'Get a clever, lighthearted line', category: 'Fun' },
  { command: 'roast', description: 'Playful friendly roast (!roast Alex)', category: 'Fun' },
  { command: 'story', description: 'Generate a micro-story (!story space cat)', category: 'Fun' },
  { command: 'trivia', description: 'Play a quick trivia question', category: 'Games' },
  { command: 'riddle', description: 'Get a brain-teaser riddle', category: 'Games' },
  { command: '8ball', description: 'Ask the Magic 8-Ball any yes/no question', category: 'Games' },
  { command: 'rps', description: 'Play Rock Paper Scissors (!rps rock)', category: 'Games' },
  { command: 'slot', description: 'Spin the emoji slot machine', category: 'Games' },
  { command: 'dice', description: 'Roll a 6-sided die', category: 'Games' },
  { command: 'flip', description: 'Flip a coin (Heads or Tails)', category: 'Games' },
  { command: 'truth', description: 'Get a fun Truth question', category: 'Games' },
  { command: 'dare', description: 'Get a harmless Dare challenge', category: 'Games' },
  { command: 'status', description: 'Check bot mode & recovery protections', category: 'Bot' },
  { command: 'ping', description: 'Check bot response speed', category: 'Bot' },
];

const BUILTIN_JOKES = [
  'Why do programmers prefer dark mode? Because light attracts bugs.',
  'I told my phone I needed a break, and now it only shows me KitKat ads.',
  'Why did the scarecrow win an award? Because he was outstanding in his field.',
  'Parallel lines have so much in common. It is a shame they will never meet.',
  'I asked my calendar if it had any plans for the weekend. It said its days were numbered.',
  'My wife told me to stop impersonating a flamingo. I had to put my foot down.',
  'Why do cows wear bells? Because their horns do not work.',
];

const BUILTIN_QUOTES = [
  '"Small daily progress beats waiting for the perfect moment."',
  '"Simplicity is about subtracting the obvious and adding the meaningful." — John Maeda',
  '"Done is better than perfect when momentum is on the line."',
  '"Focus on what moves the needle today; let tomorrow worry about itself."',
  '"Consistency quietly outperforms intensity over every long horizon."',
  '"Action cures anxiety faster than overthinking ever will."',
];

const BUILTIN_FACTS = [
  'Octopuses have three hearts: two pump blood to the gills, and one pumps it to the rest of the body.',
  'Honey found in ancient Egyptian tombs is still preserved because of its low moisture and natural acidity.',
  'Bananas are botanically classified as berries, while strawberries are not.',
  'A day on Venus is longer than a year on Venus because it rotates very slowly.',
  'Wombat droppings are cube-shaped so they do not roll off rocks when marking territory.',
  'Sharks existed on Earth before trees and before Saturn’s rings formed.',
];

const BUILTIN_RIDDLES = [
  'I speak without a mouth and hear without ears. I have no body, but I come alive with wind. What am I?\n\nAnswer: An echo.',
  'The more of this there is, the less you see. What is it?\n\nAnswer: Darkness.',
  'I have keys but no locks, space but no room, and you can enter but never go outside. What am I?\n\nAnswer: A keyboard.',
  'What has cities, but no houses; forests, but no trees; and water, but no fish?\n\nAnswer: A map.',
  'What gets wetter the more it dries?\n\nAnswer: A towel.',
];

const BUILTIN_TRUTHS = [
  'What is the most spontaneous thing you have done this year?',
  'Which contact in your phone always makes you laugh?',
  'What song have you been playing on repeat lately?',
  'What is one small habit you secretly wish you could quit?',
  'What was the last screenshot you took on your phone?',
];

const BUILTIN_DARES = [
  'Describe your current mood using only 3 emojis.',
  'Type your next message without using the letter "e".',
  'Send a voice note humming the last song stuck in your head.',
  'Reply with your honest review of the last meal you ate.',
  'Text the 3rd person in your recent chats a random compliment.',
];

const BUILTIN_COMPLIMENTS = [
  'You bring genuinely good energy into every conversation you start.',
  'Your taste and attention to detail honestly stand out.',
  'People around you probably appreciate your reliability way more than they say.',
  'You have a knack for making complicated days feel lighter.',
];

const BUILTIN_ADVICE = [
  'If something takes less than two minutes and keeps nagging at you, clear it right now.',
  'Drink a glass of water before making any decision while tired or annoyed.',
  'Reply honestly rather than perfectly; clarity always beats stalling.',
  'Protect the first hour of your morning before opening everyone else’s priorities.',
];

const BUILTIN_PICKUPS = [
  'Are you Wi-Fi? Because I am suddenly getting a really strong connection here.',
  'Do you have a map? Because I just got lost trying to think of a clever opener.',
  'Is your name Google? Because you seem to have everything I was looking for.',
  'Are you a charger? Because my battery instantly went back to 100% seeing your text.',
];

const BUILTIN_TRIVIA = [
  'Trivia: Which planet has the most confirmed moons in our solar system?\n\nAnswer: Saturn!',
  'Trivia: What is the chemical symbol for Gold?\n\nAnswer: Au.',
  'Trivia: Which country invented paper?\n\nAnswer: China (Han Dynasty).',
  'Trivia: How many bones are in the adult human body?\n\nAnswer: 206.',
];

const EIGHT_BALL_ANSWERS = [
  'It is certain.',
  'Without a doubt.',
  'Signs point to yes.',
  'Ask again later — outlook is foggy.',
  'Better not tell you now.',
  'Concentrate and ask again.',
  'My sources say no.',
  'Very doubtful.',
];

interface ArchivedMessage {
  id: string;
  remoteJid: string;
  senderName: string;
  phone?: string;
  fromMe: boolean;
  isGroup: boolean;
  mediaType: VaultMediaType;
  textContent?: string;
  caption?: string;
  mediaId?: string;
  mimeType?: string;
  fileSize?: number;
  isViewOnce: boolean;
  rawMsg: WAMessage;
  timestamp: string;
}

interface UserBotRuntime {
  uid: string;
  config: BotConfig;
  contacts: ApprovedContact[];
  rules: ReplyRule[];
  memory: Record<string, ChatMessage[]>;
  pendingEvents: PendingWhatsAppEvent[];
  pendingVaultItems: VaultItem[];
  sock: WASocket | null;
  status: 'disconnected' | 'pairing' | 'connecting' | 'connected' | 'error';
  pairingCode: string | null;
  phoneNumber: string | null;
  accountName: string | null;
  errorMessage: string | null;
  sentBotMessageIds: Set<string>;
  messageCache: Map<string, proto.IMessage>;
  messageArchive: Map<string, ArchivedMessage>;
  lastViewOnceByChat: Map<string, ArchivedMessage>;
  recoveredRevokeIds: Set<string>;
  recentBotReplies: Map<string, string[]>;
  lastBuiltinPick: Map<string, number>;
  activeReminders: Set<ReturnType<typeof setTimeout>>;
  vaultStats: { deleted: number; viewOnce: number; media: number };
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  manualDisconnect: boolean;
}

const userRuntimes = new Map<string, UserBotRuntime>();

function defaultRuntimeConfig(): BotConfig {
  return {
    automationEnabled: true,
    enforceServerAllowlist: false,
    tone: 'casual',
    botName: 'X-Corp Bot',
    systemPrompt:
      'You are replying to WhatsApp messages on behalf of the account owner. Sound natural, warm, and helpful.',
    maxWords: 45,
    appendAutoTag: false,
    autoTagText: '[Auto-reply]',
    useConversationMemory: true,
    ignoreGroupPattern: true,
    menuEnabled: true,
    menuPrefix: '!',
    autoReplyPrivateChats: true,
    autoReplyGroups: false,
    botMode: 'public',
    antiDeleteEnabled: true,
    antiViewOnceEnabled: true,
    forwardRecoveredToSelf: true,
    autoSaveMedia: false,
    autoViewStatus: true,
    autoReactStatus: true,
    statusReactEmoji: '❤️',
  };
}

function getOrCreateRuntime(uid: string): UserBotRuntime {
  let rt = userRuntimes.get(uid);
  if (!rt) {
    rt = {
      uid,
      config: defaultRuntimeConfig(),
      contacts: [],
      rules: [],
      memory: {},
      pendingEvents: [],
      pendingVaultItems: [],
      sock: null,
      status: 'disconnected',
      pairingCode: null,
      phoneNumber: null,
      accountName: null,
      errorMessage: null,
      sentBotMessageIds: new Set<string>(),
      messageCache: new Map<string, proto.IMessage>(),
      messageArchive: new Map<string, ArchivedMessage>(),
      lastViewOnceByChat: new Map<string, ArchivedMessage>(),
      recoveredRevokeIds: new Set<string>(),
      recentBotReplies: new Map<string, string[]>(),
      lastBuiltinPick: new Map<string, number>(),
      activeReminders: new Set<ReturnType<typeof setTimeout>>(),
      vaultStats: { deleted: 0, viewOnce: 0, media: 0 },
      reconnectTimer: null,
      manualDisconnect: false,
    };
    userRuntimes.set(uid, rt);
  }
  return rt;
}

function getSafeSessionDir(uid: string): string {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeUid) throw new Error('Invalid user ID.');
  const resolved = path.resolve(WA_SESSIONS_DIR, safeUid);
  if (!resolved.startsWith(WA_SESSIONS_DIR + path.sep)) {
    throw new Error('Invalid session path.');
  }
  return resolved;
}

function getSafeUserMediaDir(uid: string): string {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeUid) throw new Error('Invalid user ID.');
  const resolved = path.resolve(WA_MEDIA_DIR, safeUid);
  if (!resolved.startsWith(WA_MEDIA_DIR + path.sep)) {
    throw new Error('Invalid media directory.');
  }
  if (!fs.existsSync(resolved)) {
    fs.mkdirSync(resolved, { recursive: true });
  }
  return resolved;
}

function getSafeMediaPath(uid: string, mediaId: string): string {
  const userDir = getSafeUserMediaDir(uid);
  const safeMediaId = mediaId.replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!safeMediaId || safeMediaId === '.' || safeMediaId === '..') {
    throw new Error('Invalid media ID.');
  }
  const resolved = path.resolve(userDir, safeMediaId);
  if (!resolved.startsWith(userDir + path.sep)) {
    throw new Error('Invalid media path.');
  }
  return resolved;
}

function extensionForMime(mimeType: string, mediaType: VaultMediaType): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return '.jpg';
  if (lower.includes('png')) return '.png';
  if (lower.includes('webp')) return '.webp';
  if (lower.includes('gif')) return '.gif';
  if (lower.includes('mp4')) return '.mp4';
  if (lower.includes('ogg')) return '.ogg';
  if (lower.includes('mpeg') || lower.includes('mp3')) return '.mp3';
  if (lower.includes('pdf')) return '.pdf';
  if (mediaType === 'image') return '.jpg';
  if (mediaType === 'video') return '.mp4';
  if (mediaType === 'audio') return '.ogg';
  if (mediaType === 'sticker') return '.webp';
  return '.bin';
}

function saveMediaFile(
  uid: string,
  buffer: Buffer,
  mediaType: VaultMediaType,
  mimeType: string
): { mediaId: string; fileSize: number } {
  const ext = extensionForMime(mimeType, mediaType);
  const mediaId = `${makeId('m')}${ext}`;
  const filePath = getSafeMediaPath(uid, mediaId);
  const metaPath = `${filePath}.meta.json`;
  fs.writeFileSync(filePath, buffer);
  fs.writeFileSync(metaPath, JSON.stringify({ mimeType, mediaType, fileSize: buffer.length }));

  // Keep user media directory bounded (~80 files max) so disk never fills
  try {
    const userDir = getSafeUserMediaDir(uid);
    const files = fs
      .readdirSync(userDir)
      .filter((f) => !f.endsWith('.meta.json'))
      .map((f) => ({
        name: f,
        mtime: fs.statSync(path.join(userDir, f)).mtimeMs,
      }))
      .sort((a, b) => a.mtime - b.mtime);
    while (files.length > 80) {
      const oldest = files.shift();
      if (!oldest) break;
      fs.unlinkSync(path.join(userDir, oldest.name));
      fs.unlinkSync(path.join(userDir, `${oldest.name}.meta.json`));
    }
  } catch {
    // Non-fatal cleanup
  }

  return { mediaId, fileSize: buffer.length };
}

function readMediaBuffer(
  uid: string,
  mediaId: string
): { buffer: Buffer; mimeType: string; mediaType: VaultMediaType } | null {
  try {
    const filePath = getSafeMediaPath(uid, mediaId);
    if (!fs.existsSync(filePath)) return null;
    const buffer = fs.readFileSync(filePath);
    let mimeType = 'application/octet-stream';
    let mediaType: VaultMediaType = 'document';
    const metaPath = `${filePath}.meta.json`;
    if (fs.existsSync(metaPath)) {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as {
        mimeType?: string;
        mediaType?: VaultMediaType;
      };
      if (meta.mimeType) mimeType = meta.mimeType;
      if (meta.mediaType) mediaType = meta.mediaType;
    }
    return { buffer, mimeType, mediaType };
  } catch {
    return null;
  }
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizePhone(raw?: string): string {
  return (raw ?? '').replace(/[^\d]/g, '');
}

function pickNonRepeating(runtime: UserBotRuntime, poolKey: string, arr: string[]): string {
  if (arr.length <= 1) return arr[0] ?? '';
  const prevIdx = runtime.lastBuiltinPick.get(poolKey);
  let idx = Math.floor(Math.random() * arr.length);
  if (idx === prevIdx) {
    idx = (idx + 1 + Math.floor(Math.random() * (arr.length - 1))) % arr.length;
  }
  runtime.lastBuiltinPick.set(poolKey, idx);
  return arr[idx];
}

function recordBotReply(runtime: UserBotRuntime, key: string, replyText: string): void {
  const clean = replyText.trim();
  if (!clean) return;
  const prev = runtime.recentBotReplies.get(key) ?? [];
  const next = [...prev, clean].slice(-8);
  runtime.recentBotReplies.set(key, next);
  if (runtime.recentBotReplies.size > 120) {
    const firstKey = runtime.recentBotReplies.keys().next().value;
    if (firstKey) runtime.recentBotReplies.delete(firstKey);
  }
}

function getRecentRepliesHint(runtime: UserBotRuntime, key: string): string {
  const history = runtime.recentBotReplies.get(key) ?? [];
  const globalRecent = runtime.recentBotReplies.get('__global__') ?? [];
  const combined = Array.from(new Set([...history.slice(-5), ...globalRecent.slice(-3)])).slice(-6);
  if (combined.length === 0) return '';
  return (
    'Anti-repetition rule: NEVER repeat, reuse, or closely paraphrase any of your previous replies listed below. ' +
    'Even if the user asks a similar question, choose fresh phrasing, a new angle, or new content every time.\n' +
    'Recent replies already sent (DO NOT repeat these):\n' +
    combined.map((r) => `- ${r.replace(/\n+/g, ' ').slice(0, 160)}`).join('\n')
  );
}

// Safe recursive-descent math expression evaluator (no eval / Function)
function evaluateMathExpression(expr: string): number {
  const clean = expr.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/');
  if (!clean || clean.length > 120 || /[^0-9+\-*/%^().a-zA-Z]/.test(clean)) {
    throw new Error('Invalid math characters');
  }
  let pos = 0;

  function peek(): string {
    return clean[pos] ?? '';
  }

  function parseExpression(): number {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = clean[pos++];
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  }

  function parseTerm(): number {
    let val = parsePower();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = clean[pos++];
      const rhs = parsePower();
      if (op === '*') val *= rhs;
      else if (op === '/') {
        if (rhs === 0) throw new Error('Division by zero');
        val /= rhs;
      } else {
        if (rhs === 0) throw new Error('Modulo by zero');
        val %= rhs;
      }
    }
    return val;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek() === '^') {
      pos++;
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek() === '+') {
      pos++;
      return parseUnary();
    }
    if (peek() === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    if (peek() === '(') {
      pos++;
      const val = parseExpression();
      if (clean[pos] !== ')') throw new Error('Mismatched parentheses');
      pos++;
      return val;
    }

    const funcMatch = clean.slice(pos).match(/^(sqrt|abs|sin|cos|tan|log|round|floor|ceil|pi|e)/i);
    if (funcMatch) {
      const name = funcMatch[1].toLowerCase();
      pos += name.length;
      if (name === 'pi') return Math.PI;
      if (name === 'e') return Math.E;
      if (peek() !== '(') throw new Error(`Expected ( after ${name}`);
      pos++;
      const arg = parseExpression();
      if (clean[pos] !== ')') throw new Error('Mismatched parentheses');
      pos++;
      if (name === 'sqrt') return Math.sqrt(arg);
      if (name === 'abs') return Math.abs(arg);
      if (name === 'sin') return Math.sin(arg);
      if (name === 'cos') return Math.cos(arg);
      if (name === 'tan') return Math.tan(arg);
      if (name === 'log') return Math.log10(arg);
      if (name === 'round') return Math.round(arg);
      if (name === 'floor') return Math.floor(arg);
      if (name === 'ceil') return Math.ceil(arg);
    }

    const numMatch = clean.slice(pos).match(/^\d+(\.\d+)?/);
    if (!numMatch) throw new Error('Expected a number');
    pos += numMatch[0].length;
    return Number(numMatch[0]);
  }

  const result = parseExpression();
  if (pos !== clean.length || !Number.isFinite(result)) {
    throw new Error('Could not parse math expression');
  }
  return result;
}

function resolveWorldTime(queryText: string): string {
  const CITY_ZONES: Record<string, string> = {
    lagos: 'Africa/Lagos',
    nigeria: 'Africa/Lagos',
    abuja: 'Africa/Lagos',
    london: 'Europe/London',
    uk: 'Europe/London',
    paris: 'Europe/Paris',
    berlin: 'Europe/Berlin',
    newyork: 'America/New_York',
    nyc: 'America/New_York',
    losangeles: 'America/Los_Angeles',
    la: 'America/Los_Angeles',
    chicago: 'America/Chicago',
    toronto: 'America/Toronto',
    dubai: 'Asia/Dubai',
    tokyo: 'Asia/Tokyo',
    japan: 'Asia/Tokyo',
    india: 'Asia/Kolkata',
    delhi: 'Asia/Kolkata',
    mumbai: 'Asia/Kolkata',
    nairobi: 'Africa/Nairobi',
    accra: 'Africa/Accra',
    johannesburg: 'Africa/Johannesburg',
    cairo: 'Africa/Cairo',
    sydney: 'Australia/Sydney',
    singapore: 'Asia/Singapore',
    utc: 'UTC',
  };

  const q = queryText.trim();
  const key = q.toLowerCase().replace(/[^a-z]/g, '');
  let tz = CITY_ZONES[key] || (q.includes('/') ? q : 'UTC');

  try {
    const now = new Date();
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(now);
    return `🕒 *${q ? q : 'UTC'}* (${tz})\n${formatted}`;
  } catch {
    tz = 'UTC';
    const utcNow = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
    return `🕒 Could not find timezone "${q}".\n*UTC:* ${utcNow}\nTry e.g. \`!time Lagos\`, \`!time London\`, \`!time Tokyo\`, or \`America/New_York\`.`;
  }
}

function matchesRule(message: string, rule: ReplyRule): boolean {
  const normalized = message.trim().toLowerCase();
  if (!normalized || rule.keywords.length === 0) return false;
  return rule.keywords.some((kw) => {
    const target = kw.trim().toLowerCase();
    if (!target) return false;
    return rule.matchType === 'exact' ? normalized === target : normalized.includes(target);
  });
}

function formatFinalReply(raw: string, config: BotConfig): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (config.appendAutoTag && config.autoTagText.trim()) {
    return `${trimmed}\n${config.autoTagText.trim()}`;
  }
  return trimmed;
}

function buildMenuText(config: BotConfig): string {
  const p = config.menuPrefix || '!';
  return [
    `*${config.botName || 'X-Corp Bot'} — Menu*`,
    '',
    '*Recovery & Media Vault*',
    `• ${p}vv — Reveal View-Once photo/video/audio`,
    `• ${p}save — Save quoted media to Vault`,
    `• ${p}vault — Check captured items summary`,
    `• ${p}analyze / ${p}read — AI vision & voice transcription`,
    '',
    '*AI & Smart Tools*',
    `• ${p}ai [question] — Ask AI anything`,
    `• ${p}translate [lang] [text] — Instant translation`,
    `• ${p}summarize — Summarize recent chat or quoted text`,
    `• ${p}define [word] — Definition & usage`,
    `• ${p}poll Q | Opt 1 | Opt 2 — Create native WhatsApp poll`,
    `• ${p}calc [math] — Calculator`,
    `• ${p}time [city] — World clock`,
    `• ${p}remind [10m] [note] — Set reminder alert`,
    '',
    '*Fun, Social & Games*',
    `• ${p}joke · ${p}fact · ${p}quote · ${p}advice`,
    `• ${p}compliment · ${p}roast · ${p}pickup · ${p}story`,
    `• ${p}trivia · ${p}riddle · ${p}8ball · ${p}rps`,
    `• ${p}slot · ${p}dice · ${p}flip · ${p}truth · ${p}dare`,
    '',
    '*Bot Controls*',
    `• ${p}status · ${p}ping · ${p}menu`,
  ].join('\n');
}

function extractContextInfo(msg?: proto.IMessage | null): proto.IContextInfo | undefined {
  const m = unwrapMessageContent(msg);
  if (!m) return undefined;
  return (
    m.extendedTextMessage?.contextInfo ??
    m.imageMessage?.contextInfo ??
    m.videoMessage?.contextInfo ??
    m.audioMessage?.contextInfo ??
    m.documentMessage?.contextInfo ??
    m.stickerMessage?.contextInfo ??
    undefined
  );
}

function unwrapMessageContent(raw?: proto.IMessage | null): proto.IMessage | null | undefined {
  let current = raw;
  for (let i = 0; i < 6 && current; i++) {
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
    } else if (current.viewOnceMessage?.message) {
      current = current.viewOnceMessage.message;
    } else if (current.viewOnceMessage) {
      const vo = current.viewOnceMessage as any;
      current = vo.message || vo;
    } else if (current.viewOnceMessageV2?.message) {
      current = current.viewOnceMessageV2.message;
    } else if (current.viewOnceMessageV2) {
      const vo2 = current.viewOnceMessageV2 as any;
      current = vo2.message || vo2;
    } else if (current.viewOnceMessageV2Extension?.message) {
      current = current.viewOnceMessageV2Extension.message;
    } else if (current.viewOnceMessageV2Extension) {
      const vox = current.viewOnceMessageV2Extension as any;
      current = vox.message || vox;
    } else if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
    } else if (current.editedMessage?.message) {
      current = current.editedMessage.message;
    } else if (current.deviceSentMessage?.message) {
      current = current.deviceSentMessage.message;
    } else {
      break;
    }
  }
  return current;
}

function isMessageViewOnce(raw?: proto.IMessage | null): boolean {
  if (!raw) return false;
  if (
    raw.viewOnceMessage ||
    raw.viewOnceMessageV2 ||
    raw.viewOnceMessageV2Extension ||
    raw.ephemeralMessage?.message?.viewOnceMessage ||
    raw.ephemeralMessage?.message?.viewOnceMessageV2 ||
    raw.ephemeralMessage?.message?.viewOnceMessageV2Extension ||
    raw.documentWithCaptionMessage?.message?.viewOnceMessage ||
    raw.documentWithCaptionMessage?.message?.viewOnceMessageV2
  ) {
    return true;
  }
  const inner = unwrapMessageContent(raw);
  return Boolean(
    inner?.imageMessage?.viewOnce ||
      inner?.videoMessage?.viewOnce ||
      inner?.audioMessage?.viewOnce ||
      inner?.viewOnceMessage ||
      inner?.viewOnceMessageV2 ||
      inner?.viewOnceMessageV2Extension
  );
}

function detectMediaDescriptor(raw?: proto.IMessage | null): {
  mediaType: VaultMediaType;
  mimeType: string;
  caption?: string;
  fileLength?: number;
} {
  const m = unwrapMessageContent(raw);
  if (!m) return { mediaType: 'text', mimeType: 'text/plain' };
  if (m.imageMessage) {
    return {
      mediaType: 'image',
      mimeType: m.imageMessage.mimetype || 'image/jpeg',
      caption: m.imageMessage.caption || undefined,
      fileLength: Number(m.imageMessage.fileLength || 0) || undefined,
    };
  }
  if (m.videoMessage) {
    return {
      mediaType: 'video',
      mimeType: m.videoMessage.mimetype || 'video/mp4',
      caption: m.videoMessage.caption || undefined,
      fileLength: Number(m.videoMessage.fileLength || 0) || undefined,
    };
  }
  if (m.audioMessage) {
    return {
      mediaType: 'audio',
      mimeType: m.audioMessage.mimetype || 'audio/ogg; codecs=opus',
      fileLength: Number(m.audioMessage.fileLength || 0) || undefined,
    };
  }
  if (m.stickerMessage) {
    return {
      mediaType: 'sticker',
      mimeType: m.stickerMessage.mimetype || 'image/webp',
      fileLength: Number(m.stickerMessage.fileLength || 0) || undefined,
    };
  }
  if (m.documentMessage) {
    return {
      mediaType: 'document',
      mimeType: m.documentMessage.mimetype || 'application/octet-stream',
      caption: m.documentMessage.caption || m.documentMessage.fileName || undefined,
      fileLength: Number(m.documentMessage.fileLength || 0) || undefined,
    };
  }
  return { mediaType: 'text', mimeType: 'text/plain' };
}

function extractWhatsAppText(msg: { message?: proto.IMessage | null }): string {
  const m = unwrapMessageContent(msg.message);
  if (!m) return '';
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return m.imageMessage.caption;
  if (m.videoMessage?.caption) return m.videoMessage.caption;
  if (m.documentMessage?.caption) return m.documentMessage.caption;
  if (m.buttonsResponseMessage?.selectedDisplayText) {
    return m.buttonsResponseMessage.selectedDisplayText;
  }
  if (m.listResponseMessage?.title) return m.listResponseMessage.title;
  return '';
}

async function downloadBaileysBuffer(sock: WASocket, msg: WAMessage): Promise<Buffer | null> {
  try {
    return await downloadMediaMessage(
      msg,
      'buffer',
      {},
      { logger: baileyLogger, reuploadRequest: sock.updateMediaMessage }
    );
  } catch {
    const inner = unwrapMessageContent(msg.message);
    if (!inner || inner === msg.message) return null;
    try {
      return await downloadMediaMessage(
        { ...msg, message: inner },
        'buffer',
        {},
        { logger: baileyLogger, reuploadRequest: sock.updateMediaMessage }
      );
    } catch {
      return null;
    }
  }
}

function buildMediaPayload(
  buffer: Buffer,
  mediaType: VaultMediaType,
  mimeType: string,
  caption?: string
): AnyMessageContent {
  if (mediaType === 'image' || mediaType === 'sticker') {
    return { image: buffer, caption };
  }
  if (mediaType === 'video') {
    return { video: buffer, caption };
  }
  if (mediaType === 'audio') {
    return { audio: buffer, mimetype: mimeType || 'audio/ogg; codecs=opus', ptt: false };
  }
  return {
    document: buffer,
    mimetype: mimeType || 'application/octet-stream',
    fileName: `recovered${extensionForMime(mimeType, mediaType)}`,
    caption,
  };
}

function getOwnWhatsAppJid(sock: WASocket | null): string {
  if (!sock?.user?.id) return '';
  return jidNormalizedUser(sock.user.id);
}

async function sendMediaOrTextToJid(
  runtime: UserBotRuntime,
  sock: WASocket,
  jid: string,
  payload: AnyMessageContent,
  quoted?: WAMessage
): Promise<void> {
  let sent;
  try {
    sent = await sock.sendMessage(jid, payload, quoted ? { quoted } : undefined);
  } catch {
    sent = await sock.sendMessage(jid, payload);
  }
  if (sent?.key?.id) {
    runtime.sentBotMessageIds.add(sent.key.id);
  }
}

interface CommandExecutionContext {
  sock?: WASocket | null;
  remoteJid?: string;
  rawMsg?: WAMessage;
  threadKey: string;
}

async function runMenuCommand(
  runtime: UserBotRuntime,
  message: string,
  senderName: string,
  startedAt: number,
  ctx?: CommandExecutionContext
): Promise<{
  matched: boolean;
  reply?: string;
  alreadySentOnWhatsApp?: boolean;
  reason?: string;
  error?: string;
}> {
  if (!runtime.config.menuEnabled) return { matched: false };
  const trimmed = message.trim();
  const configuredPrefix = runtime.config.menuPrefix || '!';
  const prefix = configuredPrefix;
  const candidatePrefixes = Array.from(new Set([configuredPrefix, '!', '.', '/', '#']));
  const matchedPrefix = candidatePrefixes.find((p) => trimmed.startsWith(p));
  if (!matchedPrefix) return { matched: false };

  const withoutPrefix = trimmed.slice(matchedPrefix.length).trim();
  if (!withoutPrefix) return { matched: false };

  const spaceIdx = withoutPrefix.indexOf(' ');
  const cmd = (spaceIdx === -1 ? withoutPrefix : withoutPrefix.slice(0, spaceIdx)).toLowerCase();
  const arg = spaceIdx === -1 ? '' : withoutPrefix.slice(spaceIdx + 1).trim();

  if (cmd === 'menu' || cmd === 'help' || cmd === 'commands') {
    return { matched: true, reply: buildMenuText(runtime.config), reason: 'Bot Menu requested' };
  }
  if (cmd === 'ping') {
    const ms = Math.max(1, Date.now() - startedAt);
    return { matched: true, reply: `Pong! ${runtime.config.botName} is online (${ms} ms).`, reason: 'Command: ping' };
  }
  if (cmd === 'status') {
    return {
      matched: true,
      reply: [
        `*${runtime.config.botName} Status*`,
        `• Tone: *${runtime.config.tone}* (max ${runtime.config.maxWords} words)`,
        `• Anti-Delete: ${runtime.config.antiDeleteEnabled ? 'On' : 'Off'}`,
        `• View-Once Capture: ${runtime.config.antiViewOnceEnabled ? 'On' : 'Off'}`,
        `• Auto-Save Media: ${runtime.config.autoSaveMedia ? 'On' : 'Off'}`,
      ].join('\n'),
      reason: 'Command: status',
    };
  }
  if (cmd === 'vault') {
    return {
      matched: true,
      reply: [
        `*${runtime.config.botName} Vault*`,
        `• Deleted messages recovered: *${runtime.vaultStats.deleted}*`,
        `• View-Once captured: *${runtime.vaultStats.viewOnce}*`,
        `• Saved media items: *${runtime.vaultStats.media}*`,
        `Open the Vault tab in X-Corp AI to inspect or download any item.`,
      ].join('\n'),
      reason: 'Command: vault',
    };
  }
  if (cmd === 'dice' || cmd === 'roll') {
    const roll = Math.floor(Math.random() * 6) + 1;
    return { matched: true, reply: `🎲 You rolled a *${roll}*!`, reason: 'Command: dice' };
  }
  if (cmd === 'flip' || cmd === 'coin') {
    const side = Math.random() < 0.5 ? 'Heads' : 'Tails';
    return { matched: true, reply: `🪙 Coin landed on *${side}*!`, reason: 'Command: flip' };
  }
  if (cmd === 'rps') {
    const choices = ['rock', 'paper', 'scissors'] as const;
    const player = arg.toLowerCase();
    if (!choices.includes(player as (typeof choices)[number])) {
      return {
        matched: true,
        reply: `Choose one: *${prefix}rps rock*, *${prefix}rps paper*, or *${prefix}rps scissors*`,
        reason: 'Command: rps hint',
      };
    }
    const bot = choices[Math.floor(Math.random() * choices.length)];
    let outcome = "It's a tie!";
    if (
      (player === 'rock' && bot === 'scissors') ||
      (player === 'paper' && bot === 'rock') ||
      (player === 'scissors' && bot === 'paper')
    ) {
      outcome = 'You win!';
    } else if (player !== bot) {
      outcome = 'Bot wins!';
    }
    const emoji: Record<string, string> = { rock: '🪨', paper: '📄', scissors: '✂️' };
    return {
      matched: true,
      reply: `${emoji[player]} vs ${emoji[bot]} — *${outcome}*`,
      reason: 'Command: rps',
    };
  }
  if (cmd === 'slot' || cmd === 'slots') {
    const reels = ['🍒', '🍋', '💎', '🔔', '⭐', '7️⃣'];
    const a = reels[Math.floor(Math.random() * reels.length)];
    const b = reels[Math.floor(Math.random() * reels.length)];
    const c = reels[Math.floor(Math.random() * reels.length)];
    const verdict = a === b && b === c ? 'JACKPOT!' : a === b || b === c || a === c ? 'Double match!' : 'Try again!';
    return {
      matched: true,
      reply: `🎰 [ ${a} | ${b} | ${c} ]\n*${verdict}*`,
      reason: 'Command: slot',
    };
  }
  if (cmd === '8ball') {
    const ans = pickNonRepeating(runtime, '8ball', EIGHT_BALL_ANSWERS);
    return {
      matched: true,
      reply: arg ? `🎱 *Q:* ${arg}\n*A:* ${ans}` : `🎱 ${ans}`,
      reason: 'Command: 8ball',
    };
  }
  if (cmd === 'truth') {
    return { matched: true, reply: `💬 *Truth:* ${pickNonRepeating(runtime, 'truth', BUILTIN_TRUTHS)}`, reason: 'Command: truth' };
  }
  if (cmd === 'dare') {
    return { matched: true, reply: `⚡ *Dare:* ${pickNonRepeating(runtime, 'dare', BUILTIN_DARES)}`, reason: 'Command: dare' };
  }
  if (cmd === 'calc' || cmd === 'math') {
    if (!arg) {
      return { matched: true, reply: `Usage: *${prefix}calc (42 * 8) / 4*`, reason: 'Command: calc hint' };
    }
    try {
      const value = evaluateMathExpression(arg);
      const formatted = Number.isInteger(value) ? String(value) : Number(value.toFixed(6)).toString();
      return { matched: true, reply: `🧮 ${arg} = *${formatted}*`, reason: 'Command: calc' };
    } catch {
      return { matched: true, reply: `Could not evaluate "${arg}". Try e.g. *${prefix}calc 15 * 24 + 10*`, reason: 'Command: calc' };
    }
  }
  if (cmd === 'time' || cmd === 'clock') {
    return { matched: true, reply: resolveWorldTime(arg), reason: 'Command: time' };
  }
  if (cmd === 'remind') {
    const match = arg.match(/^(\d+)\s*(s|sec|secs|m|min|mins|h|hr|hrs)\s+(.+)$/i);
    if (!match) {
      return {
        matched: true,
        reply: `Usage: *${prefix}remind 10m Check the oven* (supports s, m, or h up to 24h)`,
        reason: 'Command: remind hint',
      };
    }
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    const note = match[3].trim();
    const mult = unit.startsWith('h') ? 3600000 : unit.startsWith('m') ? 60000 : 1000;
    const delayMs = Math.min(24 * 3600000, Math.max(2000, amount * mult));

    if (ctx?.sock && ctx.remoteJid) {
      const targetJid = ctx.remoteJid;
      const targetSock = ctx.sock;
      const timer = setTimeout(async () => {
        runtime.activeReminders.delete(timer);
        if (runtime.sock !== targetSock || runtime.status !== 'connected') return;
        try {
          const sent = await targetSock.sendMessage(targetJid, {
            text: `⏰ *Reminder:* ${note}`,
          });
          if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
        } catch {
          // Non-fatal reminder send failure
        }
      }, delayMs);
      runtime.activeReminders.add(timer);
    }
    return {
      matched: true,
      reply: `⏰ Reminder set for *${amount}${unit[0]}*: "${note}"`,
      reason: 'Command: remind',
    };
  }
  if (cmd === 'poll') {
    const parts = arg
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length < 3) {
      return {
        matched: true,
        reply: `Usage: *${prefix}poll Dinner tonight? | Pizza | Burgers | Tacos* (min 2 options)`,
        reason: 'Command: poll hint',
      };
    }
    const [question, ...options] = parts;
    if (ctx?.sock && ctx.remoteJid) {
      try {
        const sent = await ctx.sock.sendMessage(ctx.remoteJid, {
          poll: {
            name: question.slice(0, 255),
            values: options.slice(0, 12),
            selectableCount: 1,
          },
        });
        if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
        return {
          matched: true,
          reply: `Poll created: ${question}`,
          alreadySentOnWhatsApp: true,
          reason: 'Command: poll',
        };
      } catch (err) {
        return {
          matched: true,
          error: err instanceof Error ? err.message : 'Failed to create poll',
        };
      }
    }
    return {
      matched: true,
      reply: `📊 *Poll Preview:* ${question}\n${options.map((o, i) => `${i + 1}. ${o}`).join('\n')}`,
      reason: 'Command: poll',
    };
  }

  // Reveal View-Once command (!vv)
  if (cmd === 'vv' || cmd === 'viewonce') {
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: 'Open the Vault tab to inspect captured View-Once media.', reason: 'Command: vv' };
    }
    const contextInfo = extractContextInfo(ctx.rawMsg?.message);
    const quotedId = contextInfo?.stanzaId;
    let targetArchived = quotedId ? runtime.messageArchive.get(quotedId) : undefined;
    if (!targetArchived && contextInfo?.quotedMessage) {
      const syntheticMsg = {
        key: { remoteJid: ctx.remoteJid, id: quotedId || makeId('vv') },
        message: contextInfo.quotedMessage,
      } as WAMessage;
      const desc = detectMediaDescriptor(contextInfo.quotedMessage);
      if (desc.mediaType !== 'text') {
        const buf = await downloadBaileysBuffer(ctx.sock, syntheticMsg);
        if (buf) {
          const saved = saveMediaFile(runtime.uid, buf, desc.mediaType, desc.mimeType);
          targetArchived = {
            id: syntheticMsg.key.id!,
            remoteJid: ctx.remoteJid,
            senderName,
            fromMe: false,
            isGroup: ctx.remoteJid.endsWith('@g.us'),
            mediaType: desc.mediaType,
            caption: desc.caption,
            mediaId: saved.mediaId,
            mimeType: desc.mimeType,
            fileSize: saved.fileSize,
            isViewOnce: true,
            rawMsg: syntheticMsg,
            timestamp: new Date().toISOString(),
          };
        }
      }
    }
    if (!targetArchived) {
      targetArchived = runtime.lastViewOnceByChat.get(ctx.remoteJid);
    }

    if (!targetArchived || !targetArchived.mediaId) {
      return {
        matched: true,
        reply: 'Reply directly to a View-Once message with *!vv*, or check the Vault tab for previously captured items.',
        reason: 'Command: vv (none found)',
      };
    }

    const mediaData = readMediaBuffer(runtime.uid, targetArchived.mediaId);
    if (!mediaData) {
      return { matched: true, reply: 'Could not read the View-Once media file from Vault.', reason: 'Command: vv' };
    }

    const caption = `👁️ *View-Once Revealed*\n*From:* ${targetArchived.senderName}${targetArchived.caption ? `\n*Caption:* ${targetArchived.caption}` : ''}`;
    await sendMediaOrTextToJid(
      runtime,
      ctx.sock,
      ctx.remoteJid,
      buildMediaPayload(mediaData.buffer, mediaData.mediaType, mediaData.mimeType, caption),
      ctx.rawMsg
    );
    return {
      matched: true,
      reply: `Revealed View-Once ${mediaData.mediaType} from ${targetArchived.senderName}`,
      alreadySentOnWhatsApp: true,
      reason: 'Command: vv',
    };
  }

  // Save quoted media into Vault (!save)
  if (cmd === 'save') {
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: 'Reply to any WhatsApp photo, video, voice note, or document with *!save*.', reason: 'Command: save' };
    }
    const contextInfo = extractContextInfo(ctx.rawMsg?.message);
    const quotedId = contextInfo?.stanzaId;
    let archived = quotedId ? runtime.messageArchive.get(quotedId) : undefined;
    let buffer: Buffer | null = null;
    let mediaType: VaultMediaType = archived?.mediaType ?? 'text';
    let mimeType = archived?.mimeType ?? 'application/octet-stream';
    let caption = archived?.caption;

    if (archived?.mediaId) {
      const existing = readMediaBuffer(runtime.uid, archived.mediaId);
      if (existing) {
        buffer = existing.buffer;
        mediaType = existing.mediaType;
        mimeType = existing.mimeType;
      }
    }

    if (!buffer && contextInfo?.quotedMessage) {
      const desc = detectMediaDescriptor(contextInfo.quotedMessage);
      if (desc.mediaType !== 'text') {
        const qMsg = {
          key: { remoteJid: ctx.remoteJid, id: quotedId || makeId('save') },
          message: contextInfo.quotedMessage,
        } as WAMessage;
        buffer = await downloadBaileysBuffer(ctx.sock, qMsg);
        mediaType = desc.mediaType;
        mimeType = desc.mimeType;
        caption = desc.caption;
      }
    }

    if (!buffer || mediaType === 'text') {
      return {
        matched: true,
        reply: 'Reply directly to a photo, video, voice note, sticker, or document with *!save*.',
        reason: 'Command: save (no media)',
      };
    }

    const saved = saveMediaFile(runtime.uid, buffer, mediaType, mimeType);
    const item: VaultItem = {
      id: makeId('vault'),
      kind: 'media',
      contactName: archived?.senderName ?? senderName,
      phone: archived?.phone,
      mediaType,
      caption,
      mediaId: saved.mediaId,
      mimeType,
      fileSize: saved.fileSize,
      timestamp: new Date().toISOString(),
    };
    runtime.pendingVaultItems = [...runtime.pendingVaultItems, item].slice(-50);
    runtime.vaultStats.media += 1;

    return {
      matched: true,
      reply: `💾 Saved ${mediaType} (${Math.max(1, Math.round(saved.fileSize / 1024))} KB) to your X-Corp Vault.`,
      reason: 'Command: save',
    };
  }

  // Multimodal Analyze / Read command (!analyze, !read, !transcribe)
  if (cmd === 'analyze' || cmd === 'read' || cmd === 'describe' || cmd === 'transcribe') {
    if (!process.env.GEMINI_API_KEY) {
      return { matched: true, error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' };
    }
    let buffer: Buffer | null = null;
    let mimeType = 'image/jpeg';
    let mediaType: VaultMediaType = 'text';

    if (ctx?.sock && ctx.rawMsg?.message) {
      const selfDesc = detectMediaDescriptor(ctx.rawMsg.message);
      if (selfDesc.mediaType !== 'text') {
        buffer = await downloadBaileysBuffer(ctx.sock, ctx.rawMsg);
        mimeType = selfDesc.mimeType;
        mediaType = selfDesc.mediaType;
      } else {
        const contextInfo = extractContextInfo(ctx.rawMsg.message);
        const quotedId = contextInfo?.stanzaId;
        const archived = quotedId ? runtime.messageArchive.get(quotedId) : undefined;
        if (archived?.mediaId) {
          const read = readMediaBuffer(runtime.uid, archived.mediaId);
          if (read) {
            buffer = read.buffer;
            mimeType = read.mimeType;
            mediaType = read.mediaType;
          }
        }
        if (!buffer && contextInfo?.quotedMessage) {
          const qDesc = detectMediaDescriptor(contextInfo.quotedMessage);
          if (qDesc.mediaType !== 'text') {
            const qMsg = {
              key: { remoteJid: ctx.remoteJid || '', id: quotedId || makeId('analyze') },
              message: contextInfo.quotedMessage,
            } as WAMessage;
            buffer = await downloadBaileysBuffer(ctx.sock, qMsg);
            mimeType = qDesc.mimeType;
            mediaType = qDesc.mediaType;
          }
        }
      }
    }

    if (!buffer || mediaType === 'text') {
      return {
        matched: true,
        reply: `Reply to an image, voice note, or PDF with *${prefix}${cmd}* (or send an image with *${prefix}${cmd}* as the caption).`,
        reason: `Command: ${cmd} (no media)`,
      };
    }

    if (buffer.length > 15 * 1024 * 1024) {
      return { matched: true, reply: 'Media file is too large (max 15 MB for AI analysis).', reason: `Command: ${cmd}` };
    }

    const cleanMime = mimeType.split(';')[0].trim();
    const promptText =
      arg ||
      (mediaType === 'audio'
        ? 'Transcribe this audio clearly and summarize the key message in 1-2 lines.'
        : cmd === 'read'
          ? 'Extract and read all visible text accurately, plus summarize what is shown.'
          : 'Describe clearly what is in this image or document in concise WhatsApp format.');

    try {
      const resp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { inlineData: { mimeType: cleanMime, data: buffer.toString('base64') } },
            { text: promptText },
          ],
        },
        config: {
          systemInstruction:
            'You are an accurate multimodal WhatsApp assistant. Keep answers clean and easy to read on mobile.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const text = (resp.text ?? '').trim();
      if (!text) throw new Error('Could not analyze media.');
      return { matched: true, reply: text, reason: `Command: ${cmd}` };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'Media analysis failed.' };
    }
  }

  // AI-enhanced commands with anti-repetition
  const aiCommands = new Set([
    'joke',
    'fact',
    'quote',
    'riddle',
    'roast',
    'compliment',
    'advice',
    'pickup',
    'story',
    'trivia',
    'translate',
    'summarize',
    'define',
    'ai',
    'ask',
  ]);

  if (aiCommands.has(cmd)) {
    if (!process.env.GEMINI_API_KEY) {
      if (cmd === 'joke') return { matched: true, reply: pickNonRepeating(runtime, 'joke', BUILTIN_JOKES), reason: 'Command: joke' };
      if (cmd === 'fact') return { matched: true, reply: pickNonRepeating(runtime, 'fact', BUILTIN_FACTS), reason: 'Command: fact' };
      if (cmd === 'quote') return { matched: true, reply: pickNonRepeating(runtime, 'quote', BUILTIN_QUOTES), reason: 'Command: quote' };
      if (cmd === 'riddle') return { matched: true, reply: pickNonRepeating(runtime, 'riddle', BUILTIN_RIDDLES), reason: 'Command: riddle' };
      if (cmd === 'compliment') return { matched: true, reply: pickNonRepeating(runtime, 'compliment', BUILTIN_COMPLIMENTS), reason: 'Command: compliment' };
      if (cmd === 'advice') return { matched: true, reply: pickNonRepeating(runtime, 'advice', BUILTIN_ADVICE), reason: 'Command: advice' };
      if (cmd === 'pickup') return { matched: true, reply: pickNonRepeating(runtime, 'pickup', BUILTIN_PICKUPS), reason: 'Command: pickup' };
      if (cmd === 'trivia') return { matched: true, reply: pickNonRepeating(runtime, 'trivia', BUILTIN_TRIVIA), reason: 'Command: trivia' };
      return { matched: true, error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' };
    }

    const contextInfo = extractContextInfo(ctx?.rawMsg?.message);
    const quotedText = contextInfo?.quotedMessage
      ? extractWhatsAppText({ message: contextInfo.quotedMessage }).trim()
      : '';

    const variationSeed = makeId('var');
    let prompt = '';
    if (cmd === 'joke') {
      prompt = `Tell one completely fresh, clever, clean joke suitable for WhatsApp (theme seed: ${variationSeed}). Output only the joke.`;
    } else if (cmd === 'fact') {
      prompt = `Share one surprising, lesser-known, accurate fun fact in 1-2 sentences (variation: ${variationSeed}).`;
    } else if (cmd === 'quote') {
      prompt = `Share one memorable, thoughtful quote (with author if real) that feels fresh and inspiring (variation: ${variationSeed}).`;
    } else if (cmd === 'riddle') {
      prompt = `Write one clever original brain-teaser riddle and put the answer after two blank lines (variation: ${variationSeed}).`;
    } else if (cmd === 'roast') {
      const target = arg || senderName;
      prompt = `Write a short, lighthearted, friendly roast for "${target}" in 1-2 sentences. Keep it playful and kind-hearted (variation: ${variationSeed}).`;
    } else if (cmd === 'compliment') {
      const target = arg || senderName;
      prompt = `Write one genuine, warm, specific-feeling compliment for "${target}" in 1-2 sentences (variation: ${variationSeed}).`;
    } else if (cmd === 'advice') {
      prompt = `Give one sharp, practical piece of everyday life or productivity advice in 1-2 sentences (variation: ${variationSeed}).`;
    } else if (cmd === 'pickup') {
      prompt = `Share one witty, clean, lighthearted pickup line in 1 sentence (variation: ${variationSeed}).`;
    } else if (cmd === 'story') {
      prompt = `Write an engaging 3-4 sentence micro-story${arg ? ` about "${arg}"` : ''} with a clever twist (variation: ${variationSeed}).`;
    } else if (cmd === 'trivia') {
      prompt = `Write one fun multiple-choice or quick trivia question and include the answer below after a blank line (variation: ${variationSeed}).`;
    } else if (cmd === 'define') {
      if (!arg) {
        return { matched: true, reply: `Usage: *${prefix}define serendipity*`, reason: 'Command: define hint' };
      }
      prompt = `Define "${arg}" simply: part of speech, clear 1-sentence meaning, and 1 natural example sentence.`;
    } else if (cmd === 'translate') {
      const words = arg.split(/\s+/).filter(Boolean);
      const targetLang = words[0];
      const bodyText = words.slice(1).join(' ') || quotedText;
      if (!targetLang || !bodyText) {
        return {
          matched: true,
          reply: `Usage: *${prefix}translate Spanish Good morning!* (or reply to any message with *${prefix}translate French*)`,
          reason: 'Command: translate hint',
        };
      }
      prompt = `Translate the following text naturally into ${targetLang}. Output the translation cleanly:\n\n${bodyText}`;
    } else if (cmd === 'summarize') {
      const recentChat = (runtime.memory[ctx?.threadKey ?? senderName] ?? [])
        .slice(-12)
        .map((m) => `${m.role === 'contact' ? senderName : 'You'}: ${m.text}`)
        .join('\n');
      const sourceText = arg || quotedText || recentChat;
      if (!sourceText) {
        return {
          matched: true,
          reply: `Reply to a long message with *${prefix}summarize* or paste text after *${prefix}summarize*.`,
          reason: 'Command: summarize hint',
        };
      }
      prompt = `Summarize this concisely in 2-4 bullet points for WhatsApp:\n\n${sourceText}`;
    } else {
      const question = arg || quotedText;
      if (!question) {
        return {
          matched: true,
          reply: `Ask anything after the command, e.g. *${prefix}ai What is the capital of Japan?*`,
          reason: 'Command: ai prompt hint',
        };
      }
      prompt = question;
    }

    const antiRepeat = getRecentRepliesHint(runtime, `cmd:${cmd}`);
    const systemInstruction = [
      'You are a witty, helpful WhatsApp bot responding to a menu command. Keep answers concise, natural, and plain-formatted for WhatsApp.',
      antiRepeat,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const resp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const text = (resp.text ?? '').trim();
      if (!text) throw new Error('Empty AI response.');
      recordBotReply(runtime, `cmd:${cmd}`, text);
      recordBotReply(runtime, '__global__', text);
      return { matched: true, reply: text, reason: `Command: ${cmd}` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { matched: true, error: msg };
    }
  }

  return { matched: false };
}

async function generateAutoReplyForRuntime(
  runtime: UserBotRuntime,
  params: {
    contactName: string;
    phone?: string;
    message: string;
    isGroup: boolean;
    source: 'whatsapp-linked' | 'app';
    ctx?: CommandExecutionContext;
  }
): Promise<{
  reply: string | null;
  alreadySentOnWhatsApp?: boolean;
  skipped: boolean;
  reason: string;
  engine: ActivityLogEntry['engine'];
  status: ActivityLogEntry['status'];
  latencyMs: number;
  error?: string;
}> {
  const startMs = Date.now();
  const cleanMsg = params.message.trim();
  const cleanPhone = normalizePhone(params.phone);

  // 1. Check Bot Menu commands first
  const menuRes = await runMenuCommand(runtime, cleanMsg, params.contactName, startMs, params.ctx);
  if (menuRes.matched) {
    const latencyMs = Date.now() - startMs;
    if (menuRes.error) {
      return {
        reply: null,
        skipped: false,
        reason: menuRes.error,
        engine: 'bot-menu',
        status: 'error',
        latencyMs,
        error: menuRes.error,
      };
    }
    return {
      reply: menuRes.reply ?? '',
      alreadySentOnWhatsApp: menuRes.alreadySentOnWhatsApp,
      skipped: false,
      reason: menuRes.reason ?? 'Bot Menu',
      engine: 'bot-menu',
      status: 'replied',
      latencyMs,
    };
  }

  // 2. Global automation toggle
  if (!runtime.config.automationEnabled) {
    return {
      reply: null,
      skipped: true,
      reason: 'Auto-reply is paused',
      engine: 'policy',
      status: 'skipped',
      latencyMs: Date.now() - startMs,
    };
  }

  // 3. Private vs Group policy
  if (params.isGroup && !runtime.config.autoReplyGroups) {
    return {
      reply: null,
      skipped: true,
      reason: 'Group auto-reply is off',
      engine: 'policy',
      status: 'skipped',
      latencyMs: Date.now() - startMs,
    };
  }
  if (!params.isGroup && !runtime.config.autoReplyPrivateChats) {
    return {
      reply: null,
      skipped: true,
      reason: 'Private chat auto-reply is off',
      engine: 'policy',
      status: 'skipped',
      latencyMs: Date.now() - startMs,
    };
  }

  // 4. Approved Contacts Allowlist check
  const matchedContact = runtime.contacts.find((c) => {
    if (c.name.toLowerCase() === params.contactName.toLowerCase()) return true;
    if (cleanPhone && normalizePhone(c.phone) === cleanPhone) return true;
    return false;
  });

  if (runtime.config.enforceServerAllowlist) {
    if (!matchedContact || !matchedContact.enabled) {
      return {
        reply: null,
        skipped: true,
        reason: !matchedContact
          ? `"${params.contactName}" is not in Approved Contacts`
          : `Auto-reply paused for "${matchedContact.name}"`,
        engine: 'policy',
        status: 'skipped',
        latencyMs: Date.now() - startMs,
      };
    }
  }

  // 5. Instant Keyword Rules
  const activeRules = runtime.rules.filter((r) => r.enabled);
  const instantMatch = activeRules.find((r) => r.mode === 'instant' && matchesRule(cleanMsg, r));
  if (instantMatch) {
    return {
      reply: formatFinalReply(instantMatch.responseTemplate, runtime.config),
      skipped: false,
      reason: `Instant rule: ${instantMatch.name}`,
      engine: 'instant-rule',
      status: 'replied',
      latencyMs: Date.now() - startMs,
    };
  }

  // 6. Gemini AI Reply (with anti-repetition enforcement)
  if (!process.env.GEMINI_API_KEY) {
    return {
      reply: null,
      skipped: false,
      reason: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      engine: 'gemini-4-hydrogen',
      status: 'error',
      latencyMs: Date.now() - startMs,
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    };
  }

  try {
    const hintMatches = activeRules.filter((r) => r.mode === 'ai_hint' && matchesRule(cleanMsg, r));
    const toneGuidance = TONE_DESCRIPTIONS[runtime.config.tone] ?? TONE_DESCRIPTIONS.casual;
    const threadKey = matchedContact?.name ?? params.contactName;
    const antiRepeat = getRecentRepliesHint(runtime, threadKey);

    const systemParts: string[] = [
      `Assistant identity: ${runtime.config.botName}.`,
      runtime.config.systemPrompt,
      `Tone guidance: ${toneGuidance}`,
      `Current date and time: ${new Date().toLocaleString()}`,
      `Length rule: Keep the reply under ${runtime.config.maxWords} words. Output ONLY the WhatsApp reply text itself—no quotes, no markdown headings.`,
      `Proactive Intelligence Directives:
1. Be remarkably smart, insightful, and proactive. Never give bare, dead-end, or lazy answers.
2. Anticipate what the sender actually needs or might wonder next, and address it thoughtfully.
3. Suggest helpful follow-ups, practical next steps, or smart options to make their life easier.
4. When relevant, proactively mention helpful tools or commands available (e.g. typing !menu, !remind, !poll, !calc, !summarize, or !analyze).
5. Maintain a natural, warm, and highly capable persona—sounding like an elite personal assistant who is always one step ahead.`,
      'Natural variation rule: Vary your greeting, sentence structure, and vocabulary across turns so similar questions get fresh, distinct, human-sounding answers instead of repetitive templates.',
      `Sender: ${threadKey}.`,
    ];

    if (antiRepeat) {
      systemParts.push(antiRepeat);
    }
    if (matchedContact?.relationship) {
      systemParts.push(`Relationship: ${matchedContact.relationship}.`);
    }
    if (matchedContact?.customInstruction) {
      systemParts.push(`Contact-specific instruction: ${matchedContact.customInstruction}`);
    }
    if (hintMatches.length > 0) {
      systemParts.push(
        'Priority verified facts:\n' +
          hintMatches.map((h) => `- ${h.name}: ${h.responseTemplate}`).join('\n')
      );
    }

    const historyTurns = runtime.config.useConversationMemory
      ? (runtime.memory[threadKey] ?? [])
          .slice(-8)
          .map((m) => `${m.role === 'contact' ? threadKey : 'You'}: ${m.text}`)
      : [];

    const promptContent =
      historyTurns.length > 0
        ? `Recent chat:\n${historyTurns.join('\n')}\n\nLatest incoming message from ${threadKey}:\n${cleanMsg}\n\nWrite a smart, proactive, non-repetitive reply:`
        : `Incoming WhatsApp message from ${threadKey}:\n${cleanMsg}\n\nWrite a smart, proactive, natural reply:`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: promptContent,
      config: {
        systemInstruction: systemParts.join('\n\n'),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const generated = (response.text ?? '').trim();
    if (!generated) throw new Error('Model returned an empty reply.');

    recordBotReply(runtime, threadKey, generated);
    recordBotReply(runtime, '__global__', generated);

    const finalReply = formatFinalReply(generated, runtime.config);
    return {
      reply: finalReply,
      skipped: false,
      reason:
        hintMatches.length > 0
          ? `Matched hint: ${hintMatches.map((h) => h.name).join(', ')}`
          : 'Generated via Gemini 4 Hydrogen',
      engine: 'gemini-4-hydrogen',
      status: 'replied',
      latencyMs: Date.now() - startMs,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      reply: null,
      skipped: false,
      reason: errMsg,
      engine: 'gemini-4-hydrogen',
      status: 'error',
      latencyMs: Date.now() - startMs,
      error: errMsg,
    };
  }
}

function formatPairingCode(raw: string): string {
  const clean = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

function saveRuntimeCache(runtime: UserBotRuntime): void {
  try {
    const sessionDir = getSafeSessionDir(runtime.uid);
    if (!fs.existsSync(sessionDir)) return;
    const cachePath = path.join(sessionDir, 'bot-cache.json');
    fs.writeFileSync(
      cachePath,
      JSON.stringify({
        config: runtime.config,
        contacts: runtime.contacts,
        rules: runtime.rules,
      })
    );
  } catch {
    // Non-fatal cache write
  }
}

function loadRuntimeCache(runtime: UserBotRuntime): void {
  try {
    const sessionDir = getSafeSessionDir(runtime.uid);
    const cachePath = path.join(sessionDir, 'bot-cache.json');
    if (!fs.existsSync(cachePath)) return;
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf-8')) as {
      config?: Partial<BotConfig>;
      contacts?: ApprovedContact[];
      rules?: ReplyRule[];
    };
    if (parsed.config) runtime.config = { ...runtime.config, ...parsed.config };
    if (Array.isArray(parsed.contacts)) runtime.contacts = parsed.contacts;
    if (Array.isArray(parsed.rules)) runtime.rules = parsed.rules;
  } catch {
    // Non-fatal cache read
  }
}

const ESSENTIAL_KEY_TYPES = [
  'pre-key',
  'session',
  'sender-key-memory',
  'sender-key',
  'app-state-sync-key',
  'app-state-sync-version',
  'lid-mapping',
  'device-list',
  'tctoken',
  'identity-key',
] as const;

function decodeLegacyId(type: string, encodedId: string): string {
  if (type === 'sender-key') return encodedId.replace(/--/g, '::');
  if (type === 'app-state-sync-key') return encodedId.replace(/__/g, '/');
  return encodedId;
}

function hasSavedSessionFiles(sessionDir: string): { registered: boolean } {
  const fastPath = path.join(sessionDir, 'auth-state.json');
  const legacyPath = path.join(sessionDir, 'creds.json');
  for (const candidate of [fastPath, legacyPath]) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8')) as {
        creds?: { registered?: boolean; me?: { id?: string } };
        registered?: boolean;
        me?: { id?: string };
      };
      const credsObj = parsed.creds ?? parsed;
      if (credsObj.registered || credsObj.me?.id) {
        return { registered: true };
      }
    } catch {
      // Ignore corrupt read
    }
  }
  return { registered: false };
}

async function useFastSingleFileAuthState(sessionDir: string): Promise<{
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
  flushNow: () => Promise<void>;
}> {
  if (!fs.existsSync(sessionDir)) {
    fs.mkdirSync(sessionDir, { recursive: true });
  }

  const statePath = path.join(sessionDir, 'auth-state.json');
  const bakPath = `${statePath}.bak`;
  const tmpPath = `${statePath}.tmp`;

  let creds: AuthenticationCreds = initAuthCreds();
  let keyStore: Record<string, Record<string, unknown>> = {};

  const tryParseStateFile = (target: string): boolean => {
    if (!fs.existsSync(target)) return false;
    try {
      const raw = fs.readFileSync(target, 'utf-8');
      const parsed = JSON.parse(raw, BufferJSON.reviver) as {
        creds?: AuthenticationCreds;
        keys?: Record<string, Record<string, unknown>>;
      };
      if (parsed?.creds) {
        creds = parsed.creds;
        keyStore = parsed.keys && typeof parsed.keys === 'object' ? parsed.keys : {};
        return true;
      }
    } catch {
      // Try backup or legacy
    }
    return false;
  };

  if (!tryParseStateFile(statePath) && !tryParseStateFile(bakPath)) {
    const legacyCredsPath = path.join(sessionDir, 'creds.json');
    if (fs.existsSync(legacyCredsPath)) {
      try {
        creds = JSON.parse(fs.readFileSync(legacyCredsPath, 'utf-8'), BufferJSON.reviver);
      } catch {
        creds = initAuthCreds();
      }
      try {
        const files = fs.readdirSync(sessionDir);
        for (const file of files) {
          if (!file.endsWith('.json') || file === 'creds.json' || file === 'bot-cache.json') {
            continue;
          }
          if (file.startsWith('message-secret-')) continue;
          const matchedType = ESSENTIAL_KEY_TYPES.find((t) =>
            file.startsWith(`${t.replace(/:/g, '-')}-`)
          );
          if (!matchedType) continue;
          try {
            const encodedId = file.slice(matchedType.length + 1, -'.json'.length);
            const id = decodeLegacyId(matchedType, encodedId);
            const val = JSON.parse(
              fs.readFileSync(path.join(sessionDir, file), 'utf-8'),
              BufferJSON.reviver
            );
            if (!keyStore[matchedType]) keyStore[matchedType] = {};
            keyStore[matchedType][id] = val;
          } catch {
            // Skip individual corrupt legacy file
          }
        }
        for (const file of files) {
          if (file === 'bot-cache.json' || file === 'auth-state.json' || file === 'auth-state.json.bak') {
            continue;
          }
          try {
            fs.unlinkSync(path.join(sessionDir, file));
          } catch {
            // Ignore unlink failure
          }
        }
      } catch {
        // Ignore directory migration error
      }
    }
  }

  let writeChain: Promise<void> = Promise.resolve();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const persistNow = async () => {
    const serialized = JSON.stringify({ creds, keys: keyStore }, BufferJSON.replacer);
    writeChain = writeChain.then(async () => {
      await fs.promises.writeFile(tmpPath, serialized);
      if (fs.existsSync(statePath)) {
        await fs.promises.rename(statePath, bakPath).catch(() => {});
      }
      await fs.promises.rename(tmpPath, statePath);
    });
    await writeChain;
  };

  const schedulePersist = () => {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      persistNow().catch((err) => {
        console.error('[WA AuthState] Failed to flush auth-state.json:', err);
      });
    }, 250);
  };

  await persistNow();

  const keys: AuthenticationState['keys'] = {
    get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
      const bucket = keyStore[type] ?? {};
      const result: { [id: string]: SignalDataTypeMap[T] } = {};
      for (const id of ids) {
        let value = bucket[id];
        if (type === 'app-state-sync-key' && value) {
          value = proto.Message.AppStateSyncKeyData.fromObject(
            value as Record<string, unknown>
          );
        }
        if (value !== null && value !== undefined) {
          result[id] = value as SignalDataTypeMap[T];
        }
      }
      return result;
    },
    set: async (data: SignalDataSet) => {
      for (const category of Object.keys(data) as Array<keyof SignalDataSet>) {
        const entries = data[category];
        if (!entries) continue;
        if (!keyStore[category]) keyStore[category] = {};
        const bucket = keyStore[category];
        for (const id of Object.keys(entries)) {
          const val = entries[id];
          if (val !== null && val !== undefined) {
            bucket[id] = val;
          } else {
            delete bucket[id];
          }
        }
        if (category === 'message-secret') {
          const allIds = Object.keys(bucket);
          if (allIds.length > 200) {
            for (const staleId of allIds.slice(0, allIds.length - 200)) {
              delete bucket[staleId];
            }
          }
        }
      }
      schedulePersist();
    },
    clear: async () => {
      keyStore = {};
      schedulePersist();
    },
  };

  return {
    state: { creds, keys },
    saveCreds: async () => {
      schedulePersist();
    },
    flushNow: persistNow,
  };
}

async function handleRevokeRecovery(
  runtime: UserBotRuntime,
  sock: WASocket,
  targetMsgId: string
): Promise<void> {
  if (!runtime.config.antiDeleteEnabled) return;
  if (!targetMsgId || runtime.recoveredRevokeIds.has(targetMsgId)) return;
  if (runtime.sentBotMessageIds.has(targetMsgId)) return;

  const archived = runtime.messageArchive.get(targetMsgId);
  if (!archived) return;

  runtime.recoveredRevokeIds.add(targetMsgId);
  if (runtime.recoveredRevokeIds.size > 500) {
    const first = runtime.recoveredRevokeIds.values().next().value;
    if (first) runtime.recoveredRevokeIds.delete(first);
  }

  const nowIso = new Date().toISOString();
  const vaultItem: VaultItem = {
    id: makeId('del'),
    kind: 'deleted',
    contactName: archived.senderName,
    phone: archived.phone,
    mediaType: archived.mediaType,
    ...(archived.textContent ? { textContent: archived.textContent } : {}),
    ...(archived.caption ? { caption: archived.caption } : {}),
    ...(archived.mediaId ? { mediaId: archived.mediaId } : {}),
    ...(archived.mimeType ? { mimeType: archived.mimeType } : {}),
    ...(typeof archived.fileSize === 'number' ? { fileSize: archived.fileSize } : {}),
    timestamp: nowIso,
  };
  runtime.pendingVaultItems = [...runtime.pendingVaultItems, vaultItem].slice(-50);
  runtime.vaultStats.deleted += 1;

  const summaryText =
    archived.textContent ||
    archived.caption ||
    `[Deleted ${archived.mediaType}]`;
  const revokeEvent: PendingWhatsAppEvent = {
    threadId: archived.remoteJid,
    contactName: archived.senderName,
    phone: archived.phone,
    incomingMessage: {
      id: makeId('msg'),
      role: 'contact',
      text: `🗑️ [Deleted message recovered]: ${summaryText}`,
      timestamp: nowIso,
    },
    logEntry: {
      id: makeId('log'),
      timestamp: nowIso,
      source: 'whatsapp-linked',
      contact: archived.senderName,
      phone: archived.phone,
      incomingMessage: summaryText,
      reply: null,
      status: 'skipped',
      reason: 'Anti-Delete recovered deleted message into Vault',
      engine: 'policy',
      latencyMs: 0,
    },
  };
  runtime.pendingEvents = [...runtime.pendingEvents, revokeEvent].slice(-50);

  // Optionally forward recovered deleted message straight to user's own WhatsApp ("Message Yourself")
  const ownJid = getOwnWhatsAppJid(sock);
  if (runtime.config.forwardRecoveredToSelf && ownJid) {
    try {
      const header = `🗑️ *Deleted Message Recovered*\n*From:* ${archived.senderName}${archived.phone ? ` (+${archived.phone})` : ''}`;
      if (archived.mediaId && archived.mediaType !== 'text') {
        const media = readMediaBuffer(runtime.uid, archived.mediaId);
        if (media) {
          const cap = `${header}${archived.caption || archived.textContent ? `\n*Text:* ${archived.caption || archived.textContent}` : ''}`;
          await sendMediaOrTextToJid(
            runtime,
            sock,
            ownJid,
            buildMediaPayload(media.buffer, media.mediaType, media.mimeType, cap)
          );
          return;
        }
      }
      await sendMediaOrTextToJid(runtime, sock, ownJid, {
        text: `${header}\n*Message:* ${summaryText}`,
      });
    } catch {
      // Non-fatal self-forward error
    }
  }
}

async function archiveAndInspectMedia(
  runtime: UserBotRuntime,
  sock: WASocket,
  msg: WAMessage,
  meta: {
    remoteJid: string;
    senderName: string;
    phone?: string;
    fromMe: boolean;
    isGroup: boolean;
    text: string;
  }
): Promise<ArchivedMessage | null> {
  const msgId = msg.key.id;
  if (!msgId || !msg.message) return null;

  const isViewOnce = isMessageViewOnce(msg.message);
  const desc = detectMediaDescriptor(msg.message);
  let mediaId: string | undefined;
  let fileSize: number | undefined;

  const shouldDownloadMedia =
    desc.mediaType !== 'text' &&
    (!desc.fileLength || desc.fileLength <= 15 * 1024 * 1024) &&
    ((isViewOnce && runtime.config.antiViewOnceEnabled) ||
      (!meta.fromMe && runtime.config.autoSaveMedia) ||
      (!meta.fromMe && runtime.config.antiDeleteEnabled && (!desc.fileLength || desc.fileLength <= 10 * 1024 * 1024)));

  if (shouldDownloadMedia) {
    const buffer = await downloadBaileysBuffer(sock, msg);
    if (buffer && buffer.length > 0) {
      const saved = saveMediaFile(runtime.uid, buffer, desc.mediaType, desc.mimeType);
      mediaId = saved.mediaId;
      fileSize = saved.fileSize;
    }
  }

  const nowIso = new Date().toISOString();
  const archived: ArchivedMessage = {
    id: msgId,
    remoteJid: meta.remoteJid,
    senderName: meta.senderName,
    phone: meta.phone,
    fromMe: meta.fromMe,
    isGroup: meta.isGroup,
    mediaType: desc.mediaType,
    textContent: meta.text || undefined,
    caption: desc.caption,
    mediaId,
    mimeType: desc.mediaType !== 'text' ? desc.mimeType : undefined,
    fileSize,
    isViewOnce,
    rawMsg: msg,
    timestamp: nowIso,
  };

  runtime.messageArchive.set(msgId, archived);
  if (runtime.messageArchive.size > 600) {
    const oldest = runtime.messageArchive.keys().next().value;
    if (oldest) runtime.messageArchive.delete(oldest);
  }

  // Handle View-Once capture
  if (isViewOnce && runtime.config.antiViewOnceEnabled) {
    runtime.lastViewOnceByChat.set(meta.remoteJid, archived);
    const vaultItem: VaultItem = {
      id: makeId('vv'),
      kind: 'view_once',
      contactName: meta.senderName,
      phone: meta.phone,
      mediaType: desc.mediaType,
      ...(meta.text ? { textContent: meta.text } : {}),
      ...(desc.caption ? { caption: desc.caption } : {}),
      ...(mediaId ? { mediaId } : {}),
      ...(desc.mediaType !== 'text' ? { mimeType: desc.mimeType } : {}),
      ...(typeof fileSize === 'number' ? { fileSize } : {}),
      timestamp: nowIso,
    };
    runtime.pendingVaultItems = [...runtime.pendingVaultItems, vaultItem].slice(-50);
    runtime.vaultStats.viewOnce += 1;

    const ownJid = getOwnWhatsAppJid(sock);
    if (runtime.config.forwardRecoveredToSelf && ownJid && mediaId) {
      const media = readMediaBuffer(runtime.uid, mediaId);
      if (media) {
        const cap = `👁️ *View-Once Captured*\n*From:* ${meta.senderName}${meta.phone ? ` (+${meta.phone})` : ''}${desc.caption ? `\n*Caption:* ${desc.caption}` : ''}`;
        sendMediaOrTextToJid(
          runtime,
          sock,
          ownJid,
          buildMediaPayload(media.buffer, media.mediaType, media.mimeType, cap)
        ).catch(() => {});
      }
    }
  } else if (!meta.fromMe && runtime.config.autoSaveMedia && mediaId && desc.mediaType !== 'text') {
    const vaultItem: VaultItem = {
      id: makeId('med'),
      kind: 'media',
      contactName: meta.senderName,
      phone: meta.phone,
      mediaType: desc.mediaType,
      ...(desc.caption ? { caption: desc.caption } : {}),
      mediaId,
      mimeType: desc.mimeType,
      fileSize,
      timestamp: nowIso,
    };
    runtime.pendingVaultItems = [...runtime.pendingVaultItems, vaultItem].slice(-50);
    runtime.vaultStats.media += 1;
  }

  return archived;
}

async function startWhatsAppSocket(
  runtime: UserBotRuntime,
  options?: { pairPhone?: string; resetAuth?: boolean }
): Promise<string | null> {
  if (runtime.reconnectTimer) {
    clearTimeout(runtime.reconnectTimer);
    runtime.reconnectTimer = null;
  }

  if (runtime.sock) {
    runtime.manualDisconnect = true;
    try {
      runtime.sock.end(undefined);
    } catch {
      // ignore close errors
    }
    runtime.sock = null;
  }

  const sessionDir = getSafeSessionDir(runtime.uid);
  if (options?.resetAuth && fs.existsSync(sessionDir)) {
    fs.rmSync(sessionDir, { recursive: true, force: true, maxRetries: 3 });
  }
  if (!fs.existsSync(sessionDir)) {
    fs.mkdirSync(sessionDir, { recursive: true });
  }

  runtime.manualDisconnect = false;
  runtime.errorMessage = null;
  runtime.status = options?.pairPhone ? 'pairing' : 'connecting';

  const { state, saveCreds, flushNow } = await useFastSingleFileAuthState(sessionDir);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    logger: baileyLogger,
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    keepAliveIntervalMs: 25000,
    getMessage: async (key) => (key.id ? runtime.messageCache.get(key.id) : undefined),
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, baileyLogger),
    },
  });

  runtime.sock = sock;
  sock.ev.on('creds.update', async () => {
    await saveCreds();
  });

  sock.ev.on('connection.update', () => {
    flushNow().catch(() => {});
  });

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === 'close' && runtime.sock !== sock) {
      // Stale socket (replaced or closed on purpose): never touch shared state or reconnect.
      return;
    }
    if (connection === 'close') {
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
        ?.statusCode;
      console.log(`[WA:${runtime.uid}] Connection closed, status code: ${code ?? 'unknown'}`);
    }
    if (connection === 'open') {
      runtime.status = 'connected';
      runtime.pairingCode = null;
      runtime.errorMessage = null;
      const userJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : '';
      runtime.phoneNumber = userJid ? userJid.split('@')[0] : runtime.phoneNumber;
      runtime.accountName = sock.user?.name || 'WhatsApp Linked';
      console.log(`[WA:${runtime.uid}] Connected as +${runtime.phoneNumber}`);
    } else if (connection === 'close') {
      if (runtime.manualDisconnect) {
        runtime.status = 'disconnected';
        return;
      }
      const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
        ?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;
      if (loggedOut) {
        console.log(`[WA:${runtime.uid}] Logged out from phone.`);
        runtime.status = 'disconnected';
        runtime.pairingCode = null;
        runtime.phoneNumber = null;
        runtime.accountName = null;
        if (fs.existsSync(sessionDir)) {
          fs.rmSync(sessionDir, { recursive: true, force: true, maxRetries: 3 });
        }
      } else {
        runtime.status = 'connecting';
        runtime.reconnectTimer = setTimeout(() => {
          startWhatsAppSocket(runtime).catch((err) => {
            runtime.status = 'error';
            runtime.errorMessage = err instanceof Error ? err.message : 'Reconnect failed';
          });
        }, 2500);
      }
    }
  });

  // Listen for Anti-Delete updates (messages.update)
  sock.ev.on('messages.update', async (updates) => {
    for (const upd of updates) {
      const stubType = upd.update?.messageStubType;
      const isRevoke =
        stubType === WAMessageStubType.REVOKE ||
        stubType === WAMessageStubType.ADMIN_REVOKE ||
        upd.update?.message === null;
      if (isRevoke && upd.key?.id) {
        await handleRevokeRecovery(runtime, sock, upd.key.id);
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      const remoteJid = msg.key.remoteJid;
      const msgId = msg.key.id;
      if (!remoteJid || !msgId) continue;
      if (runtime.sentBotMessageIds.has(msgId)) continue;
      if (remoteJid.endsWith('@newsletter')) continue;

      // Auto-View & Auto-React to WhatsApp Status updates (status@broadcast)
      if (remoteJid === 'status@broadcast') {
        if (msg.key.fromMe) continue;
        const participantJid = msg.key.participant || '';
        const participantAlt = (msg.key as { participantAlt?: string }).participantAlt || '';
        const ownJid = getOwnWhatsAppJid(sock);
        const senderRaw = (participantAlt || participantJid).split('@')[0] || 'Contact';
        const statusAuthor = msg.pushName?.trim() || (senderRaw ? `+${senderRaw}` : 'Status Contact');

        if (runtime.config.autoViewStatus) {
          await sock.readMessages([msg.key]).catch(() => {});
        }

        let reactedEmoji: string | null = null;
        if (runtime.config.autoReactStatus && (participantJid || participantAlt)) {
          const configuredEmoji = (runtime.config.statusReactEmoji || '❤️').trim();
          const emoji =
            configuredEmoji.toLowerCase() === 'random'
              ? pickNonRepeating(runtime, 'status-react', ['❤️', '🔥', '👏', '😍', '🙌', '💯'])
              : configuredEmoji;
          const statusJidList = Array.from(
            new Set([participantJid, participantAlt, ownJid].filter(Boolean))
          );
          try {
            const sent = await sock.sendMessage(
              'status@broadcast',
              { react: { text: emoji, key: msg.key } },
              { statusJidList }
            );
            if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
            reactedEmoji = emoji;
          } catch {
            // Non-fatal status reaction failure
          }
        }

        if (runtime.config.autoViewStatus || reactedEmoji) {
          const nowIso = new Date().toISOString();
          const captionPreview = extractWhatsAppText(msg).trim() || '[Status Update]';
          const statusEvent: PendingWhatsAppEvent = {
            threadId: 'status_updates',
            contactName: statusAuthor,
            phone: senderRaw || undefined,
            skipThread: true,
            incomingMessage: {
              id: makeId('msg'),
              role: 'contact',
              text: captionPreview,
              timestamp: nowIso,
            },
            logEntry: {
              id: makeId('log'),
              timestamp: nowIso,
              source: 'whatsapp-linked',
              contact: statusAuthor,
              phone: senderRaw || undefined,
              incomingMessage: `Status: ${captionPreview}`,
              reply: reactedEmoji ? `Reacted ${reactedEmoji}` : 'Viewed status',
              status: 'replied',
              reason: reactedEmoji
                ? `Auto-viewed & reacted ${reactedEmoji} to status`
                : 'Auto-viewed status',
              engine: 'policy',
              latencyMs: 0,
            },
          };
          runtime.pendingEvents = [...runtime.pendingEvents, statusEvent].slice(-50);
        }
        continue;
      }

      if (msg.message) {
        runtime.messageCache.set(msgId, msg.message);
        if (runtime.messageCache.size > 400) {
          const oldest = runtime.messageCache.keys().next().value;
          if (oldest) runtime.messageCache.delete(oldest);
        }
      }

      // Check for protocolMessage REVOKE (Delete for Everyone)
      const unwrapped = unwrapMessageContent(msg.message);
      const protoMsg = unwrapped?.protocolMessage;
      if (
        protoMsg?.type === proto.Message.ProtocolMessage.Type.REVOKE &&
        protoMsg.key?.id
      ) {
        await handleRevokeRecovery(runtime, sock, protoMsg.key.id);
        continue;
      }

      const normalizedRemote = jidNormalizedUser(remoteJid);
      const remoteAlt = (msg.key as { remoteJidAlt?: string }).remoteJidAlt;
      const normalizedAlt = remoteAlt ? jidNormalizedUser(remoteAlt) : '';
      const ownJid = getOwnWhatsAppJid(sock);
      const ownLid = (sock.user as { lid?: string } | undefined)?.lid
        ? jidNormalizedUser((sock.user as { lid?: string }).lid!)
        : '';

      const isSelfChat = Boolean(
        (ownJid && (normalizedRemote === ownJid || normalizedAlt === ownJid)) ||
          (ownLid && (normalizedRemote === ownLid || normalizedAlt === ownLid))
      );

      const isGroup = remoteJid.endsWith('@g.us');
      const pnJid = remoteJid.endsWith('@s.whatsapp.net')
        ? remoteJid
        : remoteAlt?.endsWith('@s.whatsapp.net')
          ? remoteAlt
          : '';
      const rawPhone = pnJid ? pnJid.split('@')[0] : remoteJid.split('@')[0] ?? '';
      const contactName = isSelfChat
        ? 'My Notes (Self)'
        : msg.pushName?.trim() || (rawPhone ? `+${rawPhone}` : remoteJid);

      const text = extractWhatsAppText(msg).trim();

      // Always archive incoming/outgoing messages for Anti-Delete, View-Once, & Auto-Save Media
      await archiveAndInspectMedia(runtime, sock, msg, {
        remoteJid,
        senderName: contactName,
        phone: isGroup ? undefined : rawPhone,
        fromMe: Boolean(msg.key.fromMe),
        isGroup,
        text,
      });

      const prefix = runtime.config.menuPrefix || '!';
      const commandPrefixes = Array.from(new Set([prefix, '!', '.', '/', '#']));
      const isCommand = commandPrefixes.some((p) => text.startsWith(p));

      // Allow owner to run commands anywhere; in self-chat, respond to every user message
      if (msg.key.fromMe && !isSelfChat) {
        if (!(runtime.config.menuEnabled && isCommand)) {
          continue;
        }
      }

      if (!text) continue;

      console.log(
        `[WA:${runtime.uid}] Message from "${contactName}" (remote: ${remoteJid}, isSelf: ${isSelfChat}, fromMe: ${msg.key.fromMe}): "${text.slice(0, 100)}"`
      );

      const result = await generateAutoReplyForRuntime(runtime, {
        contactName,
        phone: isGroup ? undefined : rawPhone,
        message: text,
        isGroup,
        source: 'whatsapp-linked',
        ctx: { sock, remoteJid, rawMsg: msg, threadKey: contactName },
      });

      console.log(
        `[WA:${runtime.uid}] Auto-reply result for "${contactName}": status=${result.status}, engine=${result.engine}, reason="${result.reason}", reply="${result.reply ? result.reply.slice(0, 80) : 'none'}"`
      );

      const nowIso = new Date().toISOString();
      const incomingEntry: ChatMessage = {
        id: makeId('msg'),
        role: 'contact',
        text,
        timestamp: nowIso,
      };

      let replyEntry: ChatMessage | undefined;
      if (result.reply && !result.skipped && result.status === 'replied') {
        if (result.alreadySentOnWhatsApp) {
          replyEntry = {
            id: makeId('msg'),
            role: 'bot',
            text: result.reply,
            timestamp: new Date().toISOString(),
            engine: result.engine,
            latencyMs: result.latencyMs,
            status: 'delivered',
          };
        } else {
          try {
            await sock.readMessages([msg.key]).catch(() => {});
            await sock.sendPresenceUpdate('composing', remoteJid).catch(() => {});

            let sent;
            try {
              sent = await sock.sendMessage(
                remoteJid,
                { text: result.reply },
                { quoted: msg }
              );
            } catch {
              try {
                sent = await sock.sendMessage(remoteJid, { text: result.reply });
              } catch (primaryErr) {
                if (pnJid && pnJid !== remoteJid) {
                  sent = await sock.sendMessage(pnJid, { text: result.reply });
                } else {
                  throw primaryErr;
                }
              }
            }

            await sock.sendPresenceUpdate('paused', remoteJid).catch(() => {});

            if (sent?.key?.id) {
              runtime.sentBotMessageIds.add(sent.key.id);
              if (runtime.sentBotMessageIds.size > 300) {
                const first = runtime.sentBotMessageIds.values().next().value;
                if (first) runtime.sentBotMessageIds.delete(first);
              }
            }
            console.log(`[WA:${runtime.uid}] Successfully delivered WhatsApp reply to ${remoteJid}`);
            replyEntry = {
              id: makeId('msg'),
              role: 'bot',
              text: result.reply,
              timestamp: new Date().toISOString(),
              engine: result.engine,
              latencyMs: result.latencyMs,
              status: 'delivered',
            };
          } catch (sendErr) {
            console.error(`[WA:${runtime.uid}] Failed to send WhatsApp reply to ${remoteJid}:`, sendErr);
            result.status = 'error';
            result.reason =
              sendErr instanceof Error ? sendErr.message : 'Failed to send WhatsApp reply';
            runtime.errorMessage = result.reason;
          }
        }
      }

      const prevMem = runtime.memory[contactName] ?? [];
      runtime.memory[contactName] = [
        ...prevMem,
        incomingEntry,
        ...(replyEntry ? [replyEntry] : []),
      ].slice(-40);

      const logEntry: ActivityLogEntry = {
        id: makeId('log'),
        timestamp: nowIso,
        source: 'whatsapp-linked',
        contact: contactName,
        phone: isGroup ? undefined : rawPhone,
        incomingMessage: text,
        reply: replyEntry?.text ?? null,
        status: result.status,
        reason: result.reason,
        engine: result.engine,
        latencyMs: result.latencyMs,
      };

      runtime.pendingEvents = [
        ...runtime.pendingEvents,
        {
          threadId: remoteJid,
          contactName,
          phone: isGroup ? undefined : rawPhone,
          incomingMessage: incomingEntry,
          replyMessage: replyEntry,
          logEntry,
        },
      ].slice(-50);
    }
  });

  if (options?.pairPhone && !state.creds.registered) {
    const cleanPhone = normalizePhone(options.pairPhone);
    if (cleanPhone.length < 8 || cleanPhone.length > 15) {
      throw new Error('Enter a valid phone number with country code (e.g. 15551234567).');
    }
    runtime.phoneNumber = cleanPhone;
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const code = await sock.requestPairingCode(cleanPhone);
    const formatted = formatPairingCode(code);
    runtime.pairingCode = formatted;
    return formatted;
  }

  return null;
}

async function requireFirebaseAuth(
  req: express.Request,
  res: express.Response
): Promise<string | null> {
  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return null;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    return decoded.uid;
  } catch {
    res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
    return null;
  }
}

async function startServer(): Promise<void> {
  const app = express();
  const httpServer = http.createServer(app);
  const allowedOrigins = new Set(
    (process.env.CORS_ORIGINS ??
      'https://x-corpai.netlify.app,https://ayomikuntemidayo756-web.github.io')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
  );
  app.use((req, res, next) => {
    const origin = req.get('Origin');
    if (!origin) {
      next();
      return;
    }

    if (!allowedOrigins.has(origin)) {
      if (req.method === 'OPTIONS') {
        res.status(403).json({ error: 'Origin is not allowed.' });
        return;
      }
      next();
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()) });
  });

  // Authenticated Vault media retrieval
  app.get('/api/wa/media/:mediaId', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const rawId = req.params.mediaId ?? '';
    const media = readMediaBuffer(uid, rawId);
    if (!media) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    res.setHeader('Content-Type', media.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(media.buffer);
  });

  app.delete('/api/wa/media/:mediaId', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    try {
      const filePath = getSafeMediaPath(uid, req.params.mediaId ?? '');
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      const metaPath = `${filePath}.meta.json`;
      if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
    } catch {
      // Ignore missing or invalid
    }
    res.json({ ok: true });
  });

  // Sync user's Firestore settings/rules/contacts into server memory for live WhatsApp replies
  app.post('/api/sync-config', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as {
      config?: Partial<BotConfig>;
      contacts?: ApprovedContact[];
      rules?: ReplyRule[];
      memory?: Record<string, ChatMessage[]>;
    };

    if (body.config) {
      runtime.config = { ...runtime.config, ...body.config };
    }
    if (Array.isArray(body.contacts)) {
      runtime.contacts = body.contacts;
    }
    if (Array.isArray(body.rules)) {
      runtime.rules = body.rules;
    }
    if (body.memory && typeof body.memory === 'object') {
      runtime.memory = body.memory;
    }
    saveRuntimeCache(runtime);

    if (runtime.status === 'disconnected' && !runtime.sock && !runtime.manualDisconnect) {
      const sessionDir = getSafeSessionDir(uid);
      if (hasSavedSessionFiles(sessionDir).registered) {
        startWhatsAppSocket(runtime).catch((err) => {
          runtime.status = 'error';
          runtime.errorMessage = err instanceof Error ? err.message : 'Session resume failed';
        });
      }
    }

    res.json({ ok: true });
  });

  // Get live WhatsApp Linked Device status & drain queued incoming events & vault items
  app.get('/api/wa/status', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = getOrCreateRuntime(uid);
    const events = runtime.pendingEvents;
    runtime.pendingEvents = [];
    const vaultItems = runtime.pendingVaultItems;
    runtime.pendingVaultItems = [];

    res.json({
      status: runtime.status,
      pairingCode: runtime.pairingCode,
      phoneNumber: runtime.phoneNumber,
      accountName: runtime.accountName,
      errorMessage: runtime.errorMessage,
      menuCommands: MENU_COMMANDS,
      events,
      vaultItems,
    });
  });

  // Generate an 8-character WhatsApp Linked Device pairing code for user's phone number
  app.post('/api/wa/pair', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;

    const body = (req.body ?? {}) as { phoneNumber?: unknown };
    const rawPhone = typeof body.phoneNumber === 'string' ? body.phoneNumber : '';
    const cleanPhone = normalizePhone(rawPhone);

    if (cleanPhone.length < 8 || cleanPhone.length > 15) {
      res.status(400).json({
        error: 'Enter your full WhatsApp number with country code (digits only, e.g. 2348012345678).',
      });
      return;
    }

    const runtime = getOrCreateRuntime(uid);
    try {
      const code = await startWhatsAppSocket(runtime, {
        pairPhone: cleanPhone,
        resetAuth: true,
      });
      res.json({
        status: runtime.status,
        pairingCode: code,
        phoneNumber: cleanPhone,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate pairing code.';
      runtime.status = 'error';
      runtime.errorMessage = msg;
      res.status(502).json({ error: msg });
    }
  });

  // Unlink / disconnect WhatsApp Linked Device
  app.post('/api/wa/disconnect', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = getOrCreateRuntime(uid);
    runtime.manualDisconnect = true;
    if (runtime.reconnectTimer) {
      clearTimeout(runtime.reconnectTimer);
      runtime.reconnectTimer = null;
    }
    if (runtime.sock) {
      try {
        await runtime.sock.logout();
      } catch {
        // ignore logout error if already closed
      }
      try {
        runtime.sock.end(undefined);
      } catch {
        // ignore
      }
      runtime.sock = null;
    }
    const sessionDir = getSafeSessionDir(uid);
    if (fs.existsSync(sessionDir)) {
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
    runtime.status = 'disconnected';
    runtime.pairingCode = null;
    runtime.phoneNumber = null;
    runtime.accountName = null;
    runtime.errorMessage = null;

    res.json({ ok: true });
  });

  // Send manual WhatsApp message via Linked Device
  app.post('/api/wa/send', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as { phone?: unknown; contact?: unknown; message?: unknown };
    const rawPhone = typeof body.phone === 'string' ? normalizePhone(body.phone) : '';
    const contactName = typeof body.contact === 'string' ? body.contact.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    if (!message) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }

    const matched = runtime.contacts.find(
      (c) => c.name.toLowerCase() === contactName.toLowerCase()
    );
    const targetPhone = rawPhone || normalizePhone(matched?.phone);

    let delivered = false;
    if (runtime.sock && runtime.status === 'connected' && targetPhone) {
      try {
        const jid = `${targetPhone}@s.whatsapp.net`;
        const sent = await runtime.sock.sendMessage(jid, { text: message });
        if (sent?.key?.id) {
          runtime.sentBotMessageIds.add(sent.key.id);
        }
        delivered = true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to send via WhatsApp.';
        res.status(502).json({ error: msg });
        return;
      }
    }

    res.json({
      ok: true,
      delivered,
      message: {
        id: makeId('msg'),
        role: 'owner',
        text: message,
        timestamp: new Date().toISOString(),
        engine: 'manual',
        status: delivered ? 'delivered' : 'sent',
      },
    });
  });

  // Evaluate bot reply / menu command directly from Chats screen
  app.post('/api/reply', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as { contact?: unknown; phone?: unknown; message?: unknown };
    const contact = typeof body.contact === 'string' ? body.contact.trim() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : undefined;
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    if (!contact || !message) {
      res.status(400).json({ error: 'Contact and message are required.' });
      return;
    }

    const result = await generateAutoReplyForRuntime(runtime, {
      contactName: contact,
      phone,
      message,
      isGroup: false,
      source: 'app',
      ctx: { sock: runtime.sock, threadKey: contact },
    });

    if (result.error) {
      res.status(502).json({ error: result.error, latencyMs: result.latencyMs });
      return;
    }

    const nowIso = new Date().toISOString();
    res.json({
      reply: result.reply ?? '',
      skipped: result.skipped,
      reason: result.reason,
      engine: result.engine,
      latencyMs: result.latencyMs,
      incomingMessage: {
        id: makeId('msg'),
        role: 'contact',
        text: message,
        timestamp: nowIso,
      },
      replyMessage: result.reply
        ? {
            id: makeId('msg'),
            role: 'bot',
            text: result.reply,
            timestamp: new Date().toISOString(),
            engine: result.engine,
            latencyMs: result.latencyMs,
            status: 'sent',
          }
        : undefined,
      logEntry: {
        id: makeId('log'),
        timestamp: nowIso,
        source: 'app',
        contact,
        ...(phone ? { phone: normalizePhone(phone) } : {}),
        incomingMessage: message,
        reply: result.reply,
        status: result.status,
        reason: result.reason,
        engine: result.engine,
        latencyMs: result.latencyMs,
      },
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`X-Corp AI server running on http://0.0.0.0:${port}`);

    try {
      const entries = fs.readdirSync(WA_SESSIONS_DIR, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const uid = entry.name;
        const sessionDir = path.join(WA_SESSIONS_DIR, uid);
        if (hasSavedSessionFiles(sessionDir).registered) {
          const rt = getOrCreateRuntime(uid);
          loadRuntimeCache(rt);
          startWhatsAppSocket(rt).catch((err) => {
            rt.status = 'error';
            rt.errorMessage = err instanceof Error ? err.message : 'Auto-resume failed';
          });
        }
      }
    } catch {
      // No saved sessions yet
    }
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
