export const DEFAULT_MAX_CONCURRENT_SESSIONS = 10;

export interface SessionStatusLike {
  uid: string;
  status: 'disconnected' | 'pairing' | 'connecting' | 'connected' | 'error';
  hasSocket?: boolean;
}

export function clampMaxSessions(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_MAX_CONCURRENT_SESSIONS;
  return Math.max(1, Math.min(500, Math.floor(num)));
}

export function isSessionActive(entry: SessionStatusLike): boolean {
  return (
    entry.status === 'connected' ||
    entry.status === 'connecting' ||
    entry.status === 'pairing' ||
    Boolean(entry.hasSocket)
  );
}

export function countActiveSessions(sessions: SessionStatusLike[]): number {
  return sessions.filter(isSessionActive).length;
}

export function canStartNewSession(params: {
  uid: string;
  isAdmin: boolean;
  maxSessions: number;
  sessions: SessionStatusLike[];
}): { allowed: boolean; activeCount: number; maxSessions: number; reason?: string } {
  const maxSessions = clampMaxSessions(params.maxSessions);
  const activeCount = countActiveSessions(params.sessions);

  if (params.isAdmin) {
    return { allowed: true, activeCount, maxSessions };
  }

  const alreadyActive = params.sessions.some((s) => s.uid === params.uid && isSessionActive(s));
  if (alreadyActive) {
    return { allowed: true, activeCount, maxSessions };
  }

  if (activeCount >= maxSessions) {
    return {
      allowed: false,
      activeCount,
      maxSessions,
      reason: `Server is at maximum concurrent WhatsApp session capacity (${activeCount}/${maxSessions}). Please try again later.`,
    };
  }

  return { allowed: true, activeCount, maxSessions };
}
