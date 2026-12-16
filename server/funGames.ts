import type { LeaderboardEntry } from '../src/types/bot.ts';

interface HangmanSession {
  kind: 'hangman';
  word: string;
  category: string;
  guessed: string[];
  wrongCount: number;
  maxWrong: number;
}

interface WordleSession {
  kind: 'wordle';
  answer: string;
  guesses: string[];
  maxGuesses: number;
}

interface GuessNumberSession {
  kind: 'guessnumber';
  target: number;
  attempts: number;
  maxAttempts: number;
}

interface TicTacToeSession {
  kind: 'ttt';
  board: Array<'' | 'X' | 'O'>;
  playerX: string;
  playerO: string; // 'BOT' or opponent JID/name
  turn: 'X' | 'O';
}

interface BingoSession {
  kind: 'bingo';
  grid: Array<{ num: number; marked: boolean }>; // 25 cells, index 12 = free
  drawn: number[];
}

interface QuizSession {
  kind: 'quiz';
  question: string;
  options: [string, string, string, string];
  correctIndex: number; // 0-3 (A-D)
  category: string;
  attempts: number;
}

interface ScrambleSession {
  kind: 'scramble';
  word: string;
  scrambled: string;
  hint: string;
  attempts: number;
}

interface DailySession {
  kind: 'daily';
  dateKey: string;
  word: string;
  guesses: string[];
  maxGuesses: number;
}

export type ChatGameSession = (
  | HangmanSession
  | WordleSession
  | GuessNumberSession
  | TicTacToeSession
  | BingoSession
  | QuizSession
  | ScrambleSession
  | DailySession
) & {
  chatJid: string;
  ownerUid: string;
  startedBy: string;
  updatedAt: number;
};

export interface FunCommandResult {
  matched: boolean;
  reply?: string;
  gifTag?: string;
  mentions?: string[];
  reason?: string;
  gameEnded?: boolean;
  gameStarted?: boolean;
  pointsAwarded?: number;
}

const leaderboardByUid = new Map<string, Map<string, LeaderboardEntry>>();
const dailySolvedByUser = new Map<string, Set<string>>();
let onLeaderboardPersist: ((uid: string, entries: LeaderboardEntry[]) => void) | null = null;

export function configureLeaderboardPersistence(
  cb: (uid: string, entries: LeaderboardEntry[]) => void
): void {
  onLeaderboardPersist = cb;
}

export function loadLeaderboardForUid(uid: string, entries: LeaderboardEntry[]): void {
  const map = new Map<string, LeaderboardEntry>();
  for (const e of entries) {
    if (e?.playerKey) map.set(e.playerKey, e);
  }
  leaderboardByUid.set(uid, map);
}

export function getLeaderboardForUid(uid: string, limit = 15): LeaderboardEntry[] {
  const map = leaderboardByUid.get(uid);
  if (!map) return [];
  return Array.from(map.values())
    .sort((a, b) => b.points - a.points || b.wins - a.wins)
    .slice(0, limit);
}

export function recordPlayerGameScore(
  uid: string,
  playerId: string,
  playerName: string,
  pointsDelta: number,
  won: boolean
): LeaderboardEntry {
  let map = leaderboardByUid.get(uid);
  if (!map) {
    map = new Map<string, LeaderboardEntry>();
    leaderboardByUid.set(uid, map);
  }
  const cleanKey = (playerId || playerName || 'player').split('@')[0].trim() || 'player';
  const prev = map.get(cleanKey);
  const entry: LeaderboardEntry = {
    playerKey: cleanKey,
    playerName: playerName?.trim() || prev?.playerName || cleanKey,
    points: Math.max(0, (prev?.points ?? 0) + pointsDelta),
    wins: (prev?.wins ?? 0) + (won ? 1 : 0),
    gamesPlayed: (prev?.gamesPlayed ?? 0) + 1,
    lastPlayedAt: new Date().toISOString(),
  };
  map.set(cleanKey, entry);
  onLeaderboardPersist?.(uid, Array.from(map.values()));
  return entry;
}

// Strictly keyed per user + per chatJid so games NEVER cross-contaminate chats
const activeGames = new Map<string, ChatGameSession>();
const SESSION_TTL_MS = 30 * 60 * 1000;

function gameKey(uid: string, chatJid: string): string {
  return `${uid}:${chatJid || 'default'}`;
}

function getSession(uid: string, chatJid: string): ChatGameSession | undefined {
  const key = gameKey(uid, chatJid);
  const s = activeGames.get(key);
  if (!s) return undefined;
  if (Date.now() - s.updatedAt > SESSION_TTL_MS) {
    activeGames.delete(key);
    return undefined;
  }
  return s;
}

function setSession(uid: string, chatJid: string, session: ChatGameSession): void {
  session.updatedAt = Date.now();
  activeGames.set(gameKey(uid, chatJid), session);
  if (activeGames.size > 400) {
    const oldest = activeGames.keys().next().value;
    if (oldest) activeGames.delete(oldest);
  }
}

export function clearChatGameSession(uid: string, chatJid: string): boolean {
  return activeGames.delete(gameKey(uid, chatJid));
}

export function getActiveGameCount(uid?: string): number {
  if (!uid) return activeGames.size;
  let count = 0;
  for (const s of activeGames.values()) {
    if (s.ownerUid === uid && Date.now() - s.updatedAt <= SESSION_TTL_MS) count += 1;
  }
  return count;
}

const HANGMAN_WORDS: Array<{ word: string; category: string }> = [
  { word: 'WHATSAPP', category: 'Messaging' },
  { word: 'LAGOS', category: 'Cities' },
  { word: 'PINEAPPLE', category: 'Food' },
  { word: 'ASTRONAUT', category: 'Space' },
  { word: 'QUANTUM', category: 'Science' },
  { word: 'CHOCOLATE', category: 'Food' },
  { word: 'ELEPHANT', category: 'Animals' },
  { word: 'KEYBOARD', category: 'Tech' },
  { word: 'DIAMOND', category: 'Gems' },
  { word: 'HURRICANE', category: 'Weather' },
  { word: 'GUITAR', category: 'Music' },
  { word: 'SAFARI', category: 'Adventure' },
  { word: 'VOLCANO', category: 'Nature' },
  { word: 'ALGORITHM', category: 'Computing' },
  { word: 'PASSPORT', category: 'Travel' },
  { word: 'FESTIVAL', category: 'Culture' },
  { word: 'UMBRELLA', category: 'Everyday' },
  { word: 'WATERFALL', category: 'Nature' },
  { word: 'PENGUIN', category: 'Animals' },
  { word: 'CRYPTO', category: 'Finance' },
];

const HANGMAN_STAGES = [
  '```\n +---+\n |   |\n     |\n     |\n     |\n======```',
  '```\n +---+\n |   |\n O   |\n     |\n     |\n======```',
  '```\n +---+\n |   |\n O   |\n |   |\n     |\n======```',
  '```\n +---+\n |   |\n O   |\n/|   |\n     |\n======```',
  '```\n +---+\n |   |\n O   |\n/|\\  |\n     |\n======```',
  '```\n +---+\n |   |\n O   |\n/|\\  |\n/    |\n======```',
  '```\n +---+\n |   |\n O   |\n/|\\  |\n/ \\  |\n======```',
];

const WORDLE_WORDS = [
  'CRANE', 'SLATE', 'AUDIO', 'TRACE', 'PLANT', 'SMILE', 'BRAIN', 'FLAME',
  'STORM', 'LIGHT', 'HEART', 'DREAM', 'SPARK', 'MAGIC', 'CROWN', 'RIVER',
  'OCEAN', 'STONE', 'MUSIC', 'TIGER', 'SHARK', 'EAGLE', 'APPLE', 'GRAPE',
  'MANGO', 'BREAD', 'HONEY', 'SUGAR', 'SPICE', 'CHAIR', 'TABLE', 'PHONE',
  'CLOUD', 'ROBOT', 'LASER', 'ORBIT', 'SPACE', 'WORLD', 'PEACE', 'BRAVE',
  'HAPPY', 'SMART', 'QUICK', 'FOCUS', 'TRUST', 'GLORY', 'PRIZE', 'LUCKY',
  'POWER', 'CHESS', 'GHOST', 'ANGEL', 'DEVIL', 'KNIGHT'.slice(0, 5), 'SWORD',
  'BLADE', 'SHIELD'.slice(0, 5), 'QUEST', 'VAULT', 'PIXEL', 'BYTES', 'STACK',
  'CACHE', 'PROXY', 'INPUT', 'SHIFT', 'ALPHA', 'OMEGA', 'DELTA', 'SIGMA',
].filter((w) => w.length === 5);

const WOULD_YOU_RATHER = [
  'Would you rather have free Wi-Fi anywhere on Earth OR never wait in traffic again?',
  'Would you rather read minds for a day OR travel anywhere by teleportation once?',
  'Would you rather wake up with $50,000 today OR earn $200 a day for life?',
  'Would you rather speak every language fluently OR talk to animals?',
  'Would you rather give up your phone for a month OR give up music for a year?',
  'Would you rather always know when someone is lying OR always get away with any white lie?',
  'Would you rather live without air conditioning OR live without hot water?',
  'Would you rather only eat sweet foods OR only eat savory foods forever?',
  'Would you rather be able to pause time OR rewind 5 minutes once a day?',
  'Would you rather work 3 days a week for good pay OR travel nonstop with a remote laptop?',
];

const NEVER_HAVE_I_EVER = [
  'Never have I ever typed a long reply, deleted the whole thing, and just replied "ok".',
  'Never have I ever left someone on read because I forgot I already opened the chat.',
  'Never have I ever pretended to understand a meme and laughed anyway.',
  'Never have I ever sent a message to the wrong WhatsApp group.',
  'Never have I ever checked my phone at 3 AM just to see the time and stayed awake 2 hours.',
  'Never have I ever told someone "I am on my way" before even taking a shower.',
  'Never have I ever paused a voice note halfway through and forgotten to finish listening.',
  'Never have I ever stalked a status update and hoped they did not notice.',
  'Never have I ever blamed "bad network" when I simply ignored a call.',
  'Never have I ever laughed out loud in public at something on WhatsApp.',
];

const PARTY_CHALLENGES = [
  '⚡ *Challenge:* Drop the 4th photo or emoji you used most recently in this chat (no cheating)!',
  '⚡ *Challenge:* Describe your current mood using ONLY 3 emojis.',
  '⚡ *Challenge:* Send a genuine 1-line compliment to the last person who spoke here.',
  '⚡ *Challenge:* Type the next message in pure Nigerian Pidgin — no standard English allowed!',
  '⚡ *Challenge:* Share one unpopular food opinion that you will defend forever.',
  '⚡ *Challenge:* Name 3 songs you could listen to on repeat all week.',
  '⚡ *Challenge:* Admit the last thing you bought that you definitely did not need.',
  '⚡ *Challenge:* Reply to this with a 1-sentence motivational roast for yourself.',
];

const QUIZ_BANK: Array<{
  category: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: number;
}> = [
  {
    category: 'Tech',
    question: 'What does HTTP status code 503 specifically indicate?',
    options: ['Not Found', 'Service Unavailable', 'Unauthorized', 'Moved Permanently'],
    correctIndex: 1,
  },
  {
    category: 'Geography',
    question: 'Which city is the federal capital of Nigeria?',
    options: ['Lagos', 'Kano', 'Abuja', 'Ibadan'],
    correctIndex: 2,
  },
  {
    category: 'Science',
    question: 'Which planet in our solar system has the shortest day (~10 hours)?',
    options: ['Mercury', 'Mars', 'Jupiter', 'Saturn'],
    correctIndex: 2,
  },
  {
    category: 'General',
    question: 'How many sides does a dodecagon have?',
    options: ['10', '12', '14', '20'],
    correctIndex: 1,
  },
  {
    category: 'Computing',
    question: 'In Git, which command downloads remote commits WITHOUT merging them into your branch?',
    options: ['git pull', 'git fetch', 'git clone', 'git rebase'],
    correctIndex: 1,
  },
  {
    category: 'Nature',
    question: 'Which mammal is capable of true sustained flight?',
    options: ['Flying Squirrel', 'Sugar Glider', 'Bat', 'Colugo'],
    correctIndex: 2,
  },
  {
    category: 'Space',
    question: 'About how long does light from the Sun take to reach Earth?',
    options: ['8 seconds', '8 minutes', '8 hours', '8 days'],
    correctIndex: 1,
  },
  {
    category: 'History',
    question: 'In which year was the World Wide Web opened to the general public?',
    options: ['1984', '1991', '1997', '2001'],
    correctIndex: 1,
  },
  {
    category: 'Chemistry',
    question: 'What is the chemical symbol for Potassium?',
    options: ['P', 'Pt', 'K', 'Po'],
    correctIndex: 2,
  },
  {
    category: 'Culture',
    question: 'Which African country won the 2023 Africa Cup of Nations (played in 2024)?',
    options: ['Nigeria', 'Ivory Coast', 'Senegal', 'Morocco'],
    correctIndex: 1,
  },
];

const SCRAMBLE_WORDS: Array<{ word: string; hint: string }> = [
  { word: 'WHATSAPP', hint: 'Popular green messaging app' },
  { word: 'PYTHON', hint: 'Popular snake and programming language' },
  { word: 'GALAXY', hint: 'Massive system of billions of stars' },
  { word: 'DIAMOND', hint: 'Hardest natural gemstone' },
  { word: 'AVOCADO', hint: 'Green creamy fruit used for guacamole' },
  { word: 'PHOENIX', hint: 'Mythical bird reborn from ashes' },
  { word: 'VOLCANO', hint: 'Mountain that erupts lava' },
  { word: 'COMPASS', hint: 'Navigation tool pointing north' },
  { word: 'NETWORK', hint: 'Connected computers or systems' },
  { word: 'HORIZON', hint: 'Line where earth meets the sky' },
  { word: 'LANTERN', hint: 'Portable lamp with a protective glass case' },
  { word: 'QUARTZ', hint: 'Crystal mineral used in watches' },
];

function scrambleWord(word: string): string {
  const letters = word.split('');
  for (let attempt = 0; attempt < 8; attempt++) {
    for (let i = letters.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [letters[i], letters[j]] = [letters[j], letters[i]];
    }
    if (letters.join('') !== word) break;
  }
  return letters.join(' ');
}

function getDailyWordAndKey(): { dateKey: string; word: string } {
  const dateKey = new Date().toISOString().slice(0, 10);
  let hash = 0;
  for (let i = 0; i < dateKey.length; i++) {
    hash = (hash * 31 + dateKey.charCodeAt(i)) >>> 0;
  }
  const word = WORDLE_WORDS[hash % WORDLE_WORDS.length] || 'CRANE';
  return { dateKey, word };
}

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function renderHangman(s: HangmanSession): string {
  const masked = s.word
    .split('')
    .map((ch) => (s.guessed.includes(ch) ? ch : '_'))
    .join(' ');
  const stage = HANGMAN_STAGES[Math.min(s.wrongCount, HANGMAN_STAGES.length - 1)];
  return [
    `🪢 *Hangman* — Category: *${s.category}*`,
    stage,
    `Word: *${masked}*`,
    `Mistakes: ${s.wrongCount}/${s.maxWrong} | Tried: ${s.guessed.join(', ') || 'none'}`,
  ].join('\n');
}

function evaluateWordleGuess(guess: string, answer: string): string {
  const res = Array(5).fill('⬛');
  const remaining: Record<string, number> = {};
  for (let i = 0; i < 5; i++) {
    if (guess[i] === answer[i]) {
      res[i] = '🟩';
    } else {
      remaining[answer[i]] = (remaining[answer[i]] ?? 0) + 1;
    }
  }
  for (let i = 0; i < 5; i++) {
    if (res[i] === '🟩') continue;
    const ch = guess[i];
    if ((remaining[ch] ?? 0) > 0) {
      res[i] = '🟨';
      remaining[ch] -= 1;
    }
  }
  return `${res.join('')}  *${guess}*`;
}

const TTT_CELLS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];
const TTT_WINS = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

function checkTttWinner(board: Array<'' | 'X' | 'O'>): 'X' | 'O' | 'DRAW' | null {
  for (const [a, b, c] of TTT_WINS) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return board[a] as 'X' | 'O';
    }
  }
  if (board.every((cell) => cell !== '')) return 'DRAW';
  return null;
}

function pickBotTttMove(board: Array<'' | 'X' | 'O'>): number {
  for (const mark of ['O', 'X'] as const) {
    for (let i = 0; i < 9; i++) {
      if (!board[i]) {
        const copy = [...board];
        copy[i] = mark;
        if (checkTttWinner(copy) === mark) return i;
      }
    }
  }
  if (!board[4]) return 4;
  const openCorners = [0, 2, 6, 8].filter((i) => !board[i]);
  if (openCorners.length > 0) return pickRandom(openCorners);
  const openAny = board.map((v, i) => (v === '' ? i : -1)).filter((i) => i !== -1);
  return openAny[0] ?? -1;
}

function renderTttBoard(board: Array<'' | 'X' | 'O'>): string {
  const cell = (i: number) => (board[i] === 'X' ? '❌' : board[i] === 'O' ? '⭕' : TTT_CELLS[i]);
  return [
    `${cell(0)} ${cell(1)} ${cell(2)}`,
    `${cell(3)} ${cell(4)} ${cell(5)}`,
    `${cell(6)} ${cell(7)} ${cell(8)}`,
  ].join('\n');
}

function createBingoBoard(): Array<{ num: number; marked: boolean }> {
  const ranges = [
    [1, 15],
    [16, 30],
    [31, 45],
    [46, 60],
    [61, 75],
  ];
  const cols: number[][] = ranges.map(([min, max]) => {
    const nums: number[] = [];
    for (let n = min; n <= max; n++) nums.push(n);
    for (let i = nums.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [nums[i], nums[j]] = [nums[j], nums[i]];
    }
    return nums.slice(0, 5);
  });

  const cells: Array<{ num: number; marked: boolean }> = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const isCenter = row === 2 && col === 2;
      cells.push({
        num: isCenter ? 0 : cols[col][row],
        marked: isCenter,
      });
    }
  }
  return cells;
}

function checkBingoWin(grid: Array<{ num: number; marked: boolean }>): boolean {
  for (let r = 0; r < 5; r++) {
    if ([0, 1, 2, 3, 4].every((c) => grid[r * 5 + c].marked)) return true;
  }
  for (let c = 0; c < 5; c++) {
    if ([0, 1, 2, 3, 4].every((r) => grid[r * 5 + c].marked)) return true;
  }
  if ([0, 6, 12, 18, 24].every((idx) => grid[idx].marked)) return true;
  if ([4, 8, 12, 16, 20].every((idx) => grid[idx].marked)) return true;
  return false;
}

function renderBingoCard(s: BingoSession): string {
  const rows: string[] = ['`  B   I   N   G   O`'];
  for (let r = 0; r < 5; r++) {
    const cols: string[] = [];
    for (let c = 0; c < 5; c++) {
      const cell = s.grid[r * 5 + c];
      if (cell.num === 0) cols.push('⭐');
      else if (cell.marked) cols.push(`[${String(cell.num).padStart(2, '0')}]`);
      else cols.push(` ${String(cell.num).padStart(2, '0')} `);
    }
    rows.push('`' + cols.join('') + '`');
  }
  return rows.join('\n');
}

export function runFunOrGameCommand(params: {
  uid: string;
  chatJid: string;
  senderId: string;
  senderName: string;
  cmd: string;
  arg: string;
  prefix: string;
}): FunCommandResult {
  const { uid, chatJid, senderId, senderName, cmd, arg, prefix } = params;
  const lowerArg = arg.trim().toLowerCase();

  // Social / party standalone commands
  if (cmd === 'wouldyourather' || cmd === 'wyr') {
    return {
      matched: true,
      reply: `🤔 *Would You Rather:*\n${pickRandom(WOULD_YOU_RATHER)}`,
      gifTag: 'confused',
      reason: 'Command: wouldyourather',
    };
  }
  if (cmd === 'neverever' || cmd === 'nhie') {
    return {
      matched: true,
      reply: `🙈 *Never Have I Ever:*\n${pickRandom(NEVER_HAVE_I_EVER)}`,
      gifTag: 'nervous',
      reason: 'Command: neverever',
    };
  }
  if (cmd === 'challenge') {
    return {
      matched: true,
      reply: pickRandom(PARTY_CHALLENGES),
      gifTag: 'yay',
      reason: 'Command: challenge',
    };
  }

  // Global cancel active game (.cancelgame / .stopgame / .endgame)
  if (cmd === 'cancelgame' || cmd === 'stopgame' || cmd === 'endgame') {
    const had = clearChatGameSession(uid, chatJid);
    return {
      matched: true,
      reply: had
        ? '🛑 Ended the active game in this chat.'
        : `No active game running right now. Start one with *${prefix}ttt*, *${prefix}wordle*, *${prefix}quiz*, or *${prefix}scramble*!`,
      reason: `Command: ${cmd}`,
      gameEnded: had,
    };
  }

  // Leaderboard (.leaderboard / .lb / .scores)
  if (cmd === 'leaderboard' || cmd === 'lb' || cmd === 'scores') {
    const top = getLeaderboardForUid(uid, 10);
    if (top.length === 0) {
      return {
        matched: true,
        reply: `🏆 *Game Leaderboard*\nNo points scored yet! Play *${prefix}quiz*, *${prefix}wordle*, *${prefix}scramble*, *${prefix}ttt*, or *${prefix}daily* to earn points.`,
        gifTag: 'celebrate',
        reason: 'Command: leaderboard (empty)',
      };
    }
    const medals = ['🥇', '🥈', '🥉'];
    const lines = top.map(
      (e, idx) =>
        `${medals[idx] ?? `${idx + 1}.`} *${e.playerName}* — *${e.points} pts* (${e.wins}W / ${e.gamesPlayed}G)`
    );
    return {
      matched: true,
      reply: `🏆 *X-Corp Game Leaderboard*\n\n${lines.join('\n')}`,
      gifTag: 'celebrate',
      reason: 'Command: leaderboard',
    };
  }

  // Quit active game in this chat
  if (lowerArg === 'quit' || lowerArg === 'stop' || lowerArg === 'exit' || lowerArg === 'reset') {
    if (['ttt', 'tictactoe', 'hangman', 'wordle', 'guessnumber', 'numguess', 'bingo', 'quiz', 'scramble', 'wordgame', 'daily'].includes(cmd)) {
      const had = clearChatGameSession(uid, chatJid);
      return {
        matched: true,
        reply: had ? '🛑 Ended the active game in this chat.' : 'No active game running in this chat.',
        reason: `Command: ${cmd} quit`,
        gameEnded: had,
      };
    }
  }

  // 1. Tic-Tac-Toe (.ttt)
  if (cmd === 'ttt' || cmd === 'tictactoe') {
    const existing = getSession(uid, chatJid);
    const numMatch = lowerArg.match(/^[1-9]$/);
    if (numMatch && existing?.kind === 'ttt') {
      const pos = Number(numMatch[0]) - 1;
      if (existing.board[pos]) {
        return { matched: true, reply: `Spot *${pos + 1}* is already taken! Pick another open number (1-9).`, reason: 'Command: ttt occupied' };
      }
      if (existing.playerO !== 'BOT') {
        const expected = existing.turn === 'X' ? existing.playerX : existing.playerO;
        if (senderId !== expected && senderName !== expected) {
          return { matched: true, reply: `It is *${existing.turn}*'s turn right now!`, reason: 'Command: ttt turn' };
        }
      }
      existing.board[pos] = existing.turn;
      let winner = checkTttWinner(existing.board);
      if (winner) {
        clearChatGameSession(uid, chatJid);
        if (winner === 'X' || winner === 'O') {
          const winnerName = winner === 'X' ? existing.playerX : existing.playerO;
          recordPlayerGameScore(uid, winnerName, winnerName, 15, true);
        } else {
          recordPlayerGameScore(uid, senderId, senderName, 5, false);
        }
        const label =
          winner === 'DRAW'
            ? "🤝 It's a *Draw*!"
            : winner === 'X'
              ? `🏆 *${existing.playerX}* (❌) wins! (+15 pts)`
              : `🏆 *${existing.playerO}* (⭕) wins! (+15 pts)`;
        return {
          matched: true,
          reply: `🎮 *Tic-Tac-Toe Finished!*\n\n${renderTttBoard(existing.board)}\n\n${label}`,
          gifTag: winner === 'DRAW' ? 'shrug' : 'celebrate',
          gameEnded: true,
          reason: 'Command: ttt finished',
        };
      }

      if (existing.playerO === 'BOT') {
        const botMove = pickBotTttMove(existing.board);
        if (botMove !== -1) existing.board[botMove] = 'O';
        winner = checkTttWinner(existing.board);
        if (winner) {
          clearChatGameSession(uid, chatJid);
          if (winner === 'X') {
            recordPlayerGameScore(uid, senderId, senderName, 15, true);
          } else {
            recordPlayerGameScore(uid, senderId, senderName, winner === 'DRAW' ? 5 : 1, false);
          }
          const label =
            winner === 'DRAW'
              ? "🤝 It's a *Draw*! (+5 pts)"
              : winner === 'X'
                ? `🏆 *${senderName}* (❌) wins! (+15 pts)`
                : '🤖 *Bot (⭕)* wins!';
          return {
            matched: true,
            reply: `🎮 *Tic-Tac-Toe Finished!*\n\n${renderTttBoard(existing.board)}\n\n${label}`,
            gifTag: winner === 'X' ? 'celebrate' : winner === 'O' ? 'smug' : 'shrug',
            gameEnded: true,
            reason: 'Command: ttt finished',
          };
        }
        setSession(uid, chatJid, existing);
        return {
          matched: true,
          reply: `🎮 *Tic-Tac-Toe* (You ❌ vs Bot ⭕)\n\n${renderTttBoard(existing.board)}\n\nYour turn! Reply *${prefix}ttt 1-9*`,
          reason: 'Command: ttt move',
        };
      } else {
        existing.turn = existing.turn === 'X' ? 'O' : 'X';
        setSession(uid, chatJid, existing);
        return {
          matched: true,
          reply: `🎮 *Tic-Tac-Toe* (${existing.turn}'s turn)\n\n${renderTttBoard(existing.board)}\n\nPlay with *${prefix}ttt 1-9*`,
          reason: 'Command: ttt pvp move',
        };
      }
    }

    const opponent = arg && !lowerArg.match(/^[1-9]$/) ? arg.trim() : 'BOT';
    const session: ChatGameSession = {
      kind: 'ttt',
      board: ['', '', '', '', '', '', '', '', ''],
      playerX: senderName,
      playerO: opponent,
      turn: 'X',
      chatJid,
      ownerUid: uid,
      startedBy: senderName,
      updatedAt: Date.now(),
    };
    setSession(uid, chatJid, session);
    return {
      matched: true,
      reply: `🎮 *Tic-Tac-Toe Started!* (${senderName} ❌ vs ${opponent === 'BOT' ? 'Bot 🤖 ⭕' : `${opponent} ⭕`})\n\n${renderTttBoard(session.board)}\n\nMake your move: *${prefix}ttt 5* (or type *1-9*, or *${prefix}ttt quit*)`,
      gifTag: 'cool',
      gameStarted: true,
      reason: 'Command: ttt start',
    };
  }

  // 2. Guess the Number (.guessnumber / .numguess)
  if (cmd === 'guessnumber' || cmd === 'numguess') {
    const target = Math.floor(Math.random() * 100) + 1;
    const session: ChatGameSession = {
      kind: 'guessnumber',
      target,
      attempts: 0,
      maxAttempts: 8,
      chatJid,
      ownerUid: uid,
      startedBy: senderName,
      updatedAt: Date.now(),
    };
    setSession(uid, chatJid, session);
    return {
      matched: true,
      reply: `🔢 *Guess the Number (1–100)* started for this chat!\nYou have *8 tries*.\nGuess with *${prefix}guess 50* (or *${prefix}guessnumber quit*).`,
      gifTag: 'huh',
      gameStarted: true,
      reason: 'Command: guessnumber start',
    };
  }

  // 3. Hangman (.hangman)
  if (cmd === 'hangman') {
    if (arg && /^[a-z]+$/i.test(arg.trim())) {
      const existing = getSession(uid, chatJid);
      if (existing?.kind === 'hangman') {
        return handleGuessInSession(uid, chatJid, existing, arg.trim(), prefix);
      }
    }
    const pick = pickRandom(HANGMAN_WORDS);
    const session: ChatGameSession = {
      kind: 'hangman',
      word: pick.word,
      category: pick.category,
      guessed: [],
      wrongCount: 0,
      maxWrong: 6,
      chatJid,
      ownerUid: uid,
      startedBy: senderName,
      updatedAt: Date.now(),
    };
    setSession(uid, chatJid, session);
    return {
      matched: true,
      reply: `${renderHangman(session)}\n\nGuess a letter or word: *${prefix}guess E* (or *${prefix}hangman quit*)`,
      gifTag: 'nervous',
      gameStarted: true,
      reason: 'Command: hangman start',
    };
  }

  // 4. Wordle (.wordle)
  if (cmd === 'wordle') {
    if (arg && /^[a-z]{5}$/i.test(arg.trim())) {
      let existing = getSession(uid, chatJid);
      if (!existing || existing.kind !== 'wordle') {
        existing = {
          kind: 'wordle',
          answer: pickRandom(WORDLE_WORDS),
          guesses: [],
          maxGuesses: 6,
          chatJid,
          ownerUid: uid,
          startedBy: senderName,
          updatedAt: Date.now(),
        };
        setSession(uid, chatJid, existing);
      }
      return handleGuessInSession(uid, chatJid, existing, arg.trim(), prefix);
    }

    const session: ChatGameSession = {
      kind: 'wordle',
      answer: pickRandom(WORDLE_WORDS),
      guesses: [],
      maxGuesses: 6,
      chatJid,
      ownerUid: uid,
      startedBy: senderName,
      updatedAt: Date.now(),
    };
    setSession(uid, chatJid, session);
    return {
      matched: true,
      reply: `🟩🟨⬛ *Wordle Started!*\nGuess the secret *5-letter word* in 6 tries.\nPlay with *${prefix}guess CRANE* or *${prefix}wordle SLATE*`,
      gifTag: 'yay',
      gameStarted: true,
      reason: 'Command: wordle start',
    };
  }

  // 5. Bingo (.bingo)
  if (cmd === 'bingo') {
    let existing = getSession(uid, chatJid);
    if (!arg || lowerArg === 'new' || !existing || existing.kind !== 'bingo') {
      const fresh: BingoSession & { chatJid: string; ownerUid: string; startedBy: string; updatedAt: number } = {
        kind: 'bingo',
        grid: createBingoBoard(),
        drawn: [],
        chatJid,
        ownerUid: uid,
        startedBy: senderName,
        updatedAt: Date.now(),
      };
      setSession(uid, chatJid, fresh);
      return {
        matched: true,
        reply: `🎱 *Bingo Card Generated!*\n\n${renderBingoCard(fresh)}\n\nDraw numbers with *${prefix}bingo draw* or mark manually with *${prefix}bingo mark 24*`,
        gifTag: 'celebrate',
        gameStarted: true,
        reason: 'Command: bingo start',
      };
    }

    if (lowerArg === 'draw') {
      const pool: number[] = [];
      for (let n = 1; n <= 75; n++) {
        if (!existing.drawn.includes(n)) pool.push(n);
      }
      if (pool.length === 0) {
        clearChatGameSession(uid, chatJid);
        return { matched: true, reply: '🎱 All 75 Bingo balls were drawn! Start fresh with *!bingo new*.', gameEnded: true, reason: 'Command: bingo empty' };
      }
      const ball = pickRandom(pool);
      existing.drawn.push(ball);
      const cell = existing.grid.find((c) => c.num === ball);
      let hitText = 'Not on your card.';
      if (cell) {
        cell.marked = true;
        hitText = '✅ *Marked on your card!*';
      }
      const won = checkBingoWin(existing.grid);
      if (won) {
        clearChatGameSession(uid, chatJid);
        recordPlayerGameScore(uid, senderId, senderName, 20, true);
        return {
          matched: true,
          reply: `🎱 Ball drawn: *${ball}* — ${hitText}\n\n${renderBingoCard(existing)}\n\n🎉 *BINGO! ${senderName} wins in ${existing.drawn.length} draws!* (+20 pts)`,
          gifTag: 'celebrate',
          gameEnded: true,
          reason: 'Command: bingo win',
        };
      }
      setSession(uid, chatJid, existing);
      return {
        matched: true,
        reply: `🎱 Ball drawn: *${ball}* — ${hitText}\n\n${renderBingoCard(existing)}\n\nDrawn (${existing.drawn.length}): ${existing.drawn.slice(-8).join(', ')}`,
        reason: 'Command: bingo draw',
      };
    }

    if (lowerArg.startsWith('mark ')) {
      const num = Number(lowerArg.replace('mark ', '').trim());
      if (!Number.isInteger(num) || num < 1 || num > 75) {
        return { matched: true, reply: `Enter a valid number (1-75): *${prefix}bingo mark 14*`, reason: 'Command: bingo hint' };
      }
      const cell = existing.grid.find((c) => c.num === num);
      if (!cell) {
        return { matched: true, reply: `Number *${num}* is not on your Bingo card.`, reason: 'Command: bingo miss' };
      }
      cell.marked = true;
      const won = checkBingoWin(existing.grid);
      if (won) {
        clearChatGameSession(uid, chatJid);
        recordPlayerGameScore(uid, senderId, senderName, 20, true);
        return {
          matched: true,
          reply: `✅ Marked *${num}*!\n\n${renderBingoCard(existing)}\n\n🎉 *BINGO! ${senderName} completed a line!* (+20 pts)`,
          gifTag: 'celebrate',
          gameEnded: true,
          reason: 'Command: bingo win',
        };
      }
      setSession(uid, chatJid, existing);
      return {
        matched: true,
        reply: `✅ Marked *${num}*!\n\n${renderBingoCard(existing)}`,
        reason: 'Command: bingo mark',
      };
    }

    return {
      matched: true,
      reply: `🎱 *Current Bingo Card:*\n\n${renderBingoCard(existing)}\n\nUse *${prefix}bingo draw*, *${prefix}bingo mark 12*, or *${prefix}bingo new*`,
      reason: 'Command: bingo status',
    };
  }

  // 5b. Interactive Multiple-Choice Quiz (.quiz)
  if (cmd === 'quiz') {
    const existing = getSession(uid, chatJid);
    if (arg && existing?.kind === 'quiz') {
      return handleGuessInSession(uid, chatJid, existing, arg.trim(), prefix, senderId, senderName);
    }
    const q = pickRandom(QUIZ_BANK);
    const session: ChatGameSession = {
      kind: 'quiz',
      question: q.question,
      options: q.options,
      correctIndex: q.correctIndex,
      category: q.category,
      attempts: 0,
      chatJid,
      ownerUid: uid,
      startedBy: senderName,
      updatedAt: Date.now(),
    };
    setSession(uid, chatJid, session);
    const labels = ['A', 'B', 'C', 'D'];
    const optionsText = q.options.map((o, i) => `*${labels[i]}.* ${o}`).join('\n');
    return {
      matched: true,
      reply: `🧠 *Quiz Time (${q.category})*\n\n${q.question}\n\n${optionsText}\n\nReply with *A*, *B*, *C*, or *D* (or *${prefix}guess B*)!`,
      gifTag: 'confused',
      gameStarted: true,
      reason: 'Command: quiz start',
    };
  }

  // 5c. Word Scramble (.scramble / .wordgame)
  if (cmd === 'scramble' || cmd === 'wordgame') {
    const existing = getSession(uid, chatJid);
    if (arg && existing?.kind === 'scramble') {
      return handleGuessInSession(uid, chatJid, existing, arg.trim(), prefix, senderId, senderName);
    }
    const pick = pickRandom(SCRAMBLE_WORDS);
    const scrambled = scrambleWord(pick.word);
    const session: ChatGameSession = {
      kind: 'scramble',
      word: pick.word,
      scrambled,
      hint: pick.hint,
      attempts: 0,
      chatJid,
      ownerUid: uid,
      startedBy: senderName,
      updatedAt: Date.now(),
    };
    setSession(uid, chatJid, session);
    return {
      matched: true,
      reply: `🔤 *Word Scramble Started!*\n\nUnscramble: *${scrambled}*\n💡 Hint: _${pick.hint}_\n\nType the word or *${prefix}guess WORD*! (+15 pts)`,
      gifTag: 'huh',
      gameStarted: true,
      reason: 'Command: scramble start',
    };
  }

  // 5d. Daily Challenge (.daily)
  if (cmd === 'daily') {
    const { dateKey, word } = getDailyWordAndKey();
    const userDayKey = `${uid}:${senderId.split('@')[0]}`;
    const solvedSet = dailySolvedByUser.get(userDayKey);
    if (solvedSet?.has(dateKey)) {
      return {
        matched: true,
        reply: `📅 You already conquered today's Daily Challenge (*${dateKey}*)! Come back tomorrow or play *${prefix}wordle* / *${prefix}quiz*.`,
        gifTag: 'thumbsup',
        reason: 'Command: daily already solved',
      };
    }
    if (arg && /^[a-z]{5}$/i.test(arg.trim())) {
      let existing = getSession(uid, chatJid);
      if (!existing || existing.kind !== 'daily') {
        existing = {
          kind: 'daily',
          dateKey,
          word,
          guesses: [],
          maxGuesses: 6,
          chatJid,
          ownerUid: uid,
          startedBy: senderName,
          updatedAt: Date.now(),
        };
        setSession(uid, chatJid, existing);
      }
      return handleGuessInSession(uid, chatJid, existing, arg.trim(), prefix, senderId, senderName);
    }
    const session: ChatGameSession = {
      kind: 'daily',
      dateKey,
      word,
      guesses: [],
      maxGuesses: 6,
      chatJid,
      ownerUid: uid,
      startedBy: senderName,
      updatedAt: Date.now(),
    };
    setSession(uid, chatJid, session);
    return {
      matched: true,
      reply: `📅 *Daily Challenge (${dateKey})*\nSolve today's shared *5-letter Wordle* in 6 tries to earn *+20 pts*!\nReply any 5-letter word or *${prefix}guess CRANE*.`,
      gifTag: 'yay',
      gameStarted: true,
      reason: 'Command: daily start',
    };
  }

  // 6. Universal .guess <value> handler scoped strictly to THIS chatJid
  if (cmd === 'guess') {
    const existing = getSession(uid, chatJid);
    if (!existing) {
      return {
        matched: true,
        reply: `No active game in this chat. Start one with *${prefix}guessnumber*, *${prefix}hangman*, *${prefix}wordle*, *${prefix}quiz*, or *${prefix}scramble*!`,
        reason: 'Command: guess (no game)',
      };
    }
    if (!arg) {
      return {
        matched: true,
        reply: `Pass your guess after the command, e.g. *${prefix}guess 42* or *${prefix}guess E*`,
        reason: 'Command: guess hint',
      };
    }
    return handleGuessInSession(uid, chatJid, existing, arg.trim(), prefix, senderId, senderName);
  }

  return { matched: false };
}

function handleGuessInSession(
  uid: string,
  chatJid: string,
  session: ChatGameSession,
  rawGuess: string,
  prefix: string,
  senderId = '',
  senderName = 'Player'
): FunCommandResult {
  if (session.kind === 'guessnumber') {
    const num = Number(rawGuess);
    if (!Number.isInteger(num) || num < 1 || num > 100) {
      return { matched: true, reply: 'Enter a whole number between *1* and *100*.', reason: 'Game: guessnumber invalid' };
    }
    session.attempts += 1;
    if (num === session.target) {
      clearChatGameSession(uid, chatJid);
      recordPlayerGameScore(uid, senderId || senderName, senderName, 10, true);
      return {
        matched: true,
        reply: `🎯 *Bullseye!* The secret number was *${session.target}*! ${senderName} cracked it in *${session.attempts}* tries! (+10 pts)`,
        gifTag: 'celebrate',
        gameEnded: true,
        reason: 'Game: guessnumber win',
      };
    }
    if (session.attempts >= session.maxAttempts) {
      clearChatGameSession(uid, chatJid);
      recordPlayerGameScore(uid, senderId || senderName, senderName, 1, false);
      return {
        matched: true,
        reply: `💥 Out of tries! The secret number was *${session.target}*. Start again with *${prefix}guessnumber*!`,
        gifTag: 'sad',
        gameEnded: true,
        reason: 'Game: guessnumber lose',
      };
    }
    const diff = Math.abs(num - session.target);
    const heat = diff <= 5 ? '🔥 Boiling hot!' : diff <= 15 ? '♨️ Getting warm!' : '❄️ Cold.';
    const dir = num < session.target ? 'Go *higher* ⬆️' : 'Go *lower* ⬇️';
    setSession(uid, chatJid, session);
    return {
      matched: true,
      reply: `${dir} (${heat})\nTries left: *${session.maxAttempts - session.attempts}*`,
      reason: 'Game: guessnumber turn',
    };
  }

  if (session.kind === 'hangman') {
    const clean = rawGuess.toUpperCase().replace(/[^A-Z]/g, '');
    if (!clean) {
      return { matched: true, reply: 'Guess a single letter (A–Z) or the full word.', reason: 'Game: hangman invalid' };
    }
    if (clean.length > 1) {
      if (clean === session.word) {
        clearChatGameSession(uid, chatJid);
        recordPlayerGameScore(uid, senderId || senderName, senderName, 15, true);
        return {
          matched: true,
          reply: `🏆 *${senderName} solved it!* The word was *${session.word}*! (+15 pts)`,
          gifTag: 'celebrate',
          gameEnded: true,
          reason: 'Game: hangman win',
        };
      }
      session.wrongCount += 1;
    } else {
      if (session.guessed.includes(clean)) {
        return { matched: true, reply: `You already tried letter *${clean}*!`, reason: 'Game: hangman repeat' };
      }
      session.guessed.push(clean);
      if (!session.word.includes(clean)) {
        session.wrongCount += 1;
      }
    }

    const allRevealed = session.word.split('').every((ch) => session.guessed.includes(ch));
    if (allRevealed) {
      clearChatGameSession(uid, chatJid);
      recordPlayerGameScore(uid, senderId || senderName, senderName, 15, true);
      return {
        matched: true,
        reply: `🏆 *Hangman Cleared!* Word: *${session.word}*\nMistakes: ${session.wrongCount}/${session.maxWrong} (+15 pts)`,
        gifTag: 'celebrate',
        gameEnded: true,
        reason: 'Game: hangman win',
      };
    }
    if (session.wrongCount >= session.maxWrong) {
      clearChatGameSession(uid, chatJid);
      recordPlayerGameScore(uid, senderId || senderName, senderName, 1, false);
      return {
        matched: true,
        reply: `${renderHangman(session)}\n\n💀 *Game Over!* The word was *${session.word}*.`,
        gifTag: 'cry',
        gameEnded: true,
        reason: 'Game: hangman lose',
      };
    }
    setSession(uid, chatJid, session);
    return {
      matched: true,
      reply: `${renderHangman(session)}\n\nNext guess: *${prefix}guess <letter>*`,
      reason: 'Game: hangman turn',
    };
  }

  if (session.kind === 'wordle' || session.kind === 'daily') {
    const guess = rawGuess.toUpperCase().replace(/[^A-Z]/g, '');
    const targetWord = session.kind === 'daily' ? session.word : session.answer;
    if (guess.length !== 5) {
      return { matched: true, reply: 'Guesses must be exactly *5 letters* (e.g. *CRANE*).', reason: `Game: ${session.kind} invalid` };
    }
    session.guesses.push(guess);
    const board = session.guesses.map((g) => evaluateWordleGuess(g, targetWord)).join('\n');
    if (guess === targetWord) {
      clearChatGameSession(uid, chatJid);
      const pts = session.kind === 'daily' ? 20 : 15;
      recordPlayerGameScore(uid, senderId || senderName, senderName, pts, true);
      if (session.kind === 'daily') {
        const uKey = `${uid}:${(senderId || senderName).split('@')[0]}`;
        const set = dailySolvedByUser.get(uKey) ?? new Set<string>();
        set.add(session.dateKey);
        dailySolvedByUser.set(uKey, set);
      }
      return {
        matched: true,
        reply: `🟩🟨⬛ *${session.kind === 'daily' ? 'Daily Challenge' : 'Wordle'} Solved in ${session.guesses.length}/${session.maxGuesses}!* (+${pts} pts)\n\n${board}`,
        gifTag: 'celebrate',
        gameEnded: true,
        reason: `Game: ${session.kind} win`,
      };
    }
    if (session.guesses.length >= session.maxGuesses) {
      clearChatGameSession(uid, chatJid);
      recordPlayerGameScore(uid, senderId || senderName, senderName, 1, false);
      return {
        matched: true,
        reply: `🟩🟨⬛ *${session.kind === 'daily' ? 'Daily Challenge' : 'Wordle'} Over!*\n\n${board}\n\nSecret word: *${targetWord}*`,
        gifTag: 'facepalm',
        gameEnded: true,
        reason: `Game: ${session.kind} lose`,
      };
    }
    setSession(uid, chatJid, session);
    return {
      matched: true,
      reply: `🟩🟨⬛ *${session.kind === 'daily' ? 'Daily' : 'Wordle'} (${session.guesses.length}/${session.maxGuesses})*\n\n${board}\n\nNext: *${prefix}guess <5-letter word>*`,
      reason: `Game: ${session.kind} turn`,
    };
  }

  if (session.kind === 'quiz') {
    const clean = rawGuess.trim().toUpperCase();
    const mapIdx: Record<string, number> = { A: 0, B: 1, C: 2, D: 3, '1': 0, '2': 1, '3': 2, '4': 3 };
    let chosenIdx = mapIdx[clean];
    if (chosenIdx === undefined) {
      const textIdx = session.options.findIndex((o) => o.toLowerCase() === rawGuess.trim().toLowerCase());
      if (textIdx !== -1) chosenIdx = textIdx;
    }
    if (chosenIdx === undefined) {
      return { matched: true, reply: 'Pick *A*, *B*, *C*, or *D*!', reason: 'Game: quiz invalid' };
    }
    session.attempts += 1;
    clearChatGameSession(uid, chatJid);
    const labels = ['A', 'B', 'C', 'D'];
    const rightOpt = `${labels[session.correctIndex]}. ${session.options[session.correctIndex]}`;
    if (chosenIdx === session.correctIndex) {
      recordPlayerGameScore(uid, senderId || senderName, senderName, 10, true);
      return {
        matched: true,
        reply: `✅ *Correct, ${senderName}!* (${rightOpt}) — *+10 pts* added to the leaderboard!`,
        gifTag: 'celebrate',
        gameEnded: true,
        reason: 'Game: quiz win',
      };
    }
    recordPlayerGameScore(uid, senderId || senderName, senderName, 0, false);
    return {
      matched: true,
      reply: `❌ Not quite! The right answer was *${rightOpt}*. Try another with *${prefix}quiz*!`,
      gifTag: 'facepalm',
      gameEnded: true,
      reason: 'Game: quiz wrong',
    };
  }

  if (session.kind === 'scramble') {
    const clean = rawGuess.toUpperCase().replace(/[^A-Z]/g, '');
    if (!clean) {
      return { matched: true, reply: 'Type the unscrambled word!', reason: 'Game: scramble invalid' };
    }
    session.attempts += 1;
    if (clean === session.word) {
      clearChatGameSession(uid, chatJid);
      recordPlayerGameScore(uid, senderId || senderName, senderName, 15, true);
      return {
        matched: true,
        reply: `🎉 *${senderName} unscrambled it!* Word: *${session.word}* (Tries: ${session.attempts}, *+15 pts*!)`,
        gifTag: 'celebrate',
        gameEnded: true,
        reason: 'Game: scramble win',
      };
    }
    if (session.attempts >= 5) {
      clearChatGameSession(uid, chatJid);
      recordPlayerGameScore(uid, senderId || senderName, senderName, 1, false);
      return {
        matched: true,
        reply: `⏱️ Out of tries! The word was *${session.word}*. Play again with *${prefix}scramble*.`,
        gifTag: 'shrug',
        gameEnded: true,
        reason: 'Game: scramble lose',
      };
    }
    setSession(uid, chatJid, session);
    return {
      matched: true,
      reply: `❌ Not *${clean}*! Scrambled: *${session.scrambled}*\nAttempts left: *${5 - session.attempts}*`,
      reason: 'Game: scramble wrong',
    };
  }

  return { matched: false };
}

// Handles natural unprefixed moves ONLY inside the exact chatJid that has an active game
export function tryHandleActiveChatGameInput(params: {
  uid: string;
  chatJid: string;
  senderId: string;
  senderName: string;
  text: string;
  prefix: string;
}): FunCommandResult {
  const { uid, chatJid, senderId, senderName, text, prefix } = params;
  const session = getSession(uid, chatJid);
  if (!session) return { matched: false };
  const trimmed = text.trim();

  if (session.kind === 'ttt' && /^[1-9]$/.test(trimmed)) {
    return runFunOrGameCommand({ uid, chatJid, senderId, senderName, cmd: 'ttt', arg: trimmed, prefix });
  }
  if (session.kind === 'guessnumber' && /^\d{1,3}$/.test(trimmed)) {
    const n = Number(trimmed);
    if (n >= 1 && n <= 100) {
      return handleGuessInSession(uid, chatJid, session, trimmed, prefix, senderId, senderName);
    }
  }
  if ((session.kind === 'wordle' || session.kind === 'daily') && /^[a-z]{5}$/i.test(trimmed)) {
    return handleGuessInSession(uid, chatJid, session, trimmed, prefix, senderId, senderName);
  }
  if (session.kind === 'quiz' && /^[a-d1-4]$/i.test(trimmed)) {
    return handleGuessInSession(uid, chatJid, session, trimmed, prefix, senderId, senderName);
  }
  if (session.kind === 'scramble' && /^[a-z]{3,14}$/i.test(trimmed)) {
    return handleGuessInSession(uid, chatJid, session, trimmed, prefix, senderId, senderName);
  }
  return { matched: false };
}
