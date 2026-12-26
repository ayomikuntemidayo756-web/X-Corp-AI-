export interface MemoryTurnLike {
  role: 'contact' | 'bot' | 'owner';
  text: string;
}

export interface ConversationContextBlock {
  earlierAnchor: string;
  recentLines: string[];
}

export function filterCleanMemoryTurns<T extends MemoryTurnLike>(turns: T[]): T[] {
  const out: T[] = [];
  for (const m of turns) {
    if (!m || typeof m.text !== 'string') continue;
    const text = m.text.trim();
    if (!text) continue;
    if (
      text.startsWith('⚠️') ||
      text.startsWith('Hello! I am currently away from my phone') ||
      text.startsWith('Daily AI limit reached')
    ) {
      continue;
    }
    const prev = out[out.length - 1];
    if (prev && prev.role === m.role && prev.text.trim().toLowerCase() === text.toLowerCase()) {
      continue;
    }
    out.push(m);
  }
  return out;
}

export function buildConversationContextBlock(
  rawTurns: MemoryTurnLike[],
  senderLabel: string,
  underPressure: boolean
): ConversationContextBlock {
  const cleaned = filterCleanMemoryTurns(rawTurns);
  const verbatimLimit = underPressure ? 8 : 14;
  const maxTurnChars = underPressure ? 280 : 450;
  const recent = cleaned.slice(-verbatimLimit);
  const older = cleaned.slice(0, Math.max(0, cleaned.length - verbatimLimit));
  let earlierAnchor = '';
  if (older.length > 0 && !underPressure) {
    const snippetParts: string[] = [];
    for (const m of older.slice(-12)) {
      const compact = m.text.replace(/\s+/g, ' ').trim().slice(0, 80);
      if (!compact) continue;
      snippetParts.push(`${m.role === 'contact' ? senderLabel : 'You'}: ${compact}`);
    }
    earlierAnchor = snippetParts.join(' | ').slice(0, 460);
  }
  const recentLines = recent.map(
    (m) => `${m.role === 'contact' ? senderLabel : 'You'}: ${m.text.slice(0, maxTurnChars)}`
  );
  return { earlierAnchor, recentLines };
}
