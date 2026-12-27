import fs from 'fs';
import type { Express, Request, Response } from 'express';
import { jidNormalizedUser, type WASocket } from '@whiskeysockets/baileys';
import type {
  ApprovedContact,
  BotConfig,
  BotTelemetryStats,
  MenuCommandMeta,
  PendingWhatsAppEvent,
  StatusPrivacyMode,
  VaultItem,
} from '../src/types/bot.ts';
import { canStartNewSession } from './sessionCap.ts';

export interface ArchivedMessageLike {
  id: string;
  remoteJid: string;
  senderName: string;
  fromMe: boolean;
  textContent?: string;
  caption?: string;
  mediaType: string;
  timestamp: string;
}

export interface DiscoveredContactLike {
  jid: string;
  name: string;
  phone?: string;
}

export interface WhatsAppRuntimeLike {
  uid: string;
  sock: WASocket | null;
  status: 'disconnected' | 'pairing' | 'connecting' | 'connected' | 'error';
  pairingCode: string | null;
  qrDataUrl: string | null;
  phoneNumber: string | null;
  accountName: string | null;
  errorMessage: string | null;
  accountEmail: string | null;
  isAdminAccount: boolean;
  statusPrivacyMode: StatusPrivacyMode;
  statusPrivacyContacts: string[];
  contacts: ApprovedContact[];
  knownContacts: Map<string, DiscoveredContactLike>;
  messageArchive: Map<string, ArchivedMessageLike>;
  sentBotMessageIds: Set<string>;
  pendingEvents: PendingWhatsAppEvent[];
  pendingVaultItems: VaultItem[];
  pendingConfigPatch: Partial<BotConfig>;
}

export interface WhatsAppRoutesDeps<TRuntime extends WhatsAppRuntimeLike> {
  menuCommands: MenuCommandMeta[];
  maxConcurrentSessions: number;
  requireFirebaseAuth: (req: Request, res: Response) => Promise<string | null>;
  getOrCreateRuntime: (uid: string) => TRuntime;
  getAllRuntimes: () => TRuntime[];
  getOwnWhatsAppJid: (sock: WASocket) => string;
  participantMatchesAnyJid: (
    participant: { id?: string; lid?: string; phoneNumber?: string },
    targets: string[]
  ) => boolean;
  sendWhatsAppMessageAction: (
    runtime: TRuntime,
    sock: WASocket | null,
    target: string,
    message: string,
    options?: {
      preferGroup?: boolean;
      replyToMsgId?: string;
      gifReaction?: string;
    }
  ) => Promise<{ ok: boolean; summary: string; jid?: string }>;
  cancelPendingContactReply: (
    runtime: TRuntime,
    ...keys: Array<string | undefined | null>
  ) => void;
  readMediaBuffer: (uid: string, rawId: string) => { buffer: Buffer; mimeType: string } | null;
  getSafeMediaPath: (uid: string, rawId: string) => string;
  recordRuntimeError: (runtime: TRuntime, source: string, message: string) => void;
  buildTelemetrySnapshot: (runtime: TRuntime) => BotTelemetryStats;
  saveRuntimeCache: (runtime: TRuntime) => void;
  saveKnownContact: (runtime: TRuntime, entry: { jid: string }) => void;
  normalizePhone: (raw?: string) => string;
  startWhatsAppSocket: (
    runtime: TRuntime,
    options: { pairPhone?: string; resetAuth: boolean; expectQr?: boolean }
  ) => Promise<string | null>;
  disconnectRuntime: (runtime: TRuntime, reason: string) => Promise<void>;
  makeId: (prefix: string) => string;
}

export function registerWhatsAppRoutes<TRuntime extends WhatsAppRuntimeLike>(
  app: Express,
  deps: WhatsAppRoutesDeps<TRuntime>
): void {
  // List joined WhatsApp groups & recent group messages for exact group replies
  app.get('/api/wa/groups', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = deps.getOrCreateRuntime(uid);
    if (!runtime.sock || runtime.status !== 'connected') {
      res.json({ groups: [] });
      return;
    }
    try {
      const participating = await runtime.sock.groupFetchAllParticipating();
      const archivedAll = Array.from(runtime.messageArchive.values());
      const ownJid = deps.getOwnWhatsAppJid(runtime.sock);
      const ownLid = (runtime.sock.user as { lid?: string } | undefined)?.lid
        ? jidNormalizedUser((runtime.sock.user as { lid?: string }).lid!)
        : '';

      const groups = Object.values(participating)
        .map((g) => {
          const isAdmin = Boolean(
            g.participants?.some(
              (p) =>
                (p.admin === 'admin' || p.admin === 'superadmin') &&
                deps.participantMatchesAnyJid(
                  p as { id?: string; lid?: string; phoneNumber?: string },
                  [ownJid, ownLid]
                )
            )
          );
          const recentMessages = archivedAll
            .filter((m) => m.remoteJid === g.id)
            .slice(-12)
            .map((m) => ({
              id: m.id,
              sender: m.senderName,
              fromMe: m.fromMe,
              text: (m.textContent || m.caption || `[${m.mediaType}]`).slice(0, 180),
              timestamp: m.timestamp,
            }));
          return {
            id: g.id,
            subject: g.subject || g.id,
            participantsCount: g.participants?.length ?? 0,
            isAdmin,
            recentMessages,
          };
        })
        .sort((a, b) => a.subject.localeCompare(b.subject));
      res.json({ groups });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to load WhatsApp groups.',
      });
    }
  });

  // Send exact verbatim message or quoted reply into a WhatsApp group chat
  app.post('/api/wa/group-reply', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = deps.getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as {
      group?: unknown;
      message?: unknown;
      replyToMessageId?: unknown;
      gifReaction?: unknown;
    };

    const group = typeof body.group === 'string' ? body.group.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const replyToMessageId =
      typeof body.replyToMessageId === 'string' ? body.replyToMessageId.trim() : undefined;
    const gifReaction =
      typeof body.gifReaction === 'string' ? body.gifReaction.trim() : undefined;

    if (!group || !message) {
      res
        .status(400)
        .json({ error: 'Select a WhatsApp group and enter the exact message to send.' });
      return;
    }

    const result = await deps.sendWhatsAppMessageAction(runtime, runtime.sock, group, message, {
      preferGroup: true,
      replyToMsgId: replyToMessageId,
      gifReaction,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.summary });
      return;
    }
    deps.cancelPendingContactReply(runtime, group, result.jid);
    res.json({ ok: true, summary: result.summary });
  });

  // Authenticated Vault media retrieval
  app.get('/api/wa/media/:mediaId', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;
    const rawId = req.params.mediaId ?? '';
    const media = deps.readMediaBuffer(uid, rawId);
    if (!media) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    res.setHeader('Content-Type', media.mimeType);
    res.setHeader('Content-Length', String(media.buffer.length));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(media.buffer);
  });

  app.delete('/api/wa/media/:mediaId', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;
    try {
      const filePath = deps.getSafeMediaPath(uid, req.params.mediaId ?? '');
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      const metaPath = `${filePath}.meta.json`;
      if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
    } catch {
      // Ignore missing or invalid
    }
    res.json({ ok: true });
  });

  app.post('/api/wa/profile', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = deps.getOrCreateRuntime(uid);
    if (!runtime.sock || runtime.status !== 'connected') {
      res.status(400).json({ error: 'Link WhatsApp first before updating your WhatsApp profile.' });
      return;
    }
    const body = (req.body ?? {}) as { name?: unknown; bio?: unknown };
    const actions: string[] = [];
    try {
      if (typeof body.name === 'string' && body.name.trim()) {
        await runtime.sock.updateProfileName(body.name.trim().slice(0, 60));
        actions.push('display name');
      }
      if (typeof body.bio === 'string' && body.bio.trim()) {
        await runtime.sock.updateProfileStatus(body.bio.trim().slice(0, 140));
        actions.push('About bio');
      }
      res.json({
        ok: true,
        summary: actions.length
          ? `Updated WhatsApp ${actions.join(' & ')}.`
          : 'No changes submitted.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update WhatsApp profile.';
      deps.recordRuntimeError(runtime, 'wa-profile', msg);
      res.status(502).json({ error: msg });
    }
  });

  // Get live WhatsApp Linked Device status & drain queued incoming events, vault items & config updates
  app.get('/api/wa/status', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = deps.getOrCreateRuntime(uid);
    runtime.accountEmail = (res.locals.authenticatedEmail as string | null) ?? runtime.accountEmail;
    runtime.isAdminAccount = res.locals.isAdmin === true;
    const events = runtime.pendingEvents;
    runtime.pendingEvents = [];
    const vaultItems = runtime.pendingVaultItems;
    runtime.pendingVaultItems = [];
    const configPatch =
      Object.keys(runtime.pendingConfigPatch).length > 0 ? runtime.pendingConfigPatch : undefined;
    runtime.pendingConfigPatch = {};

    res.json({
      status: runtime.status,
      pairingCode: runtime.pairingCode,
      qrDataUrl: runtime.qrDataUrl,
      phoneNumber: runtime.phoneNumber,
      accountName: runtime.accountName,
      errorMessage: runtime.errorMessage,
      menuCommands: deps.menuCommands,
      statusPrivacy: {
        mode: runtime.statusPrivacyMode,
        contacts: runtime.statusPrivacyContacts,
      },
      telemetry: deps.buildTelemetrySnapshot(runtime),
      events,
      vaultItems,
      configPatch,
    });
  });

  // Update default WhatsApp Status privacy audience (All Contacts / Only Share With / Exclude Contacts)
  app.post('/api/wa/status-privacy', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = deps.getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as { mode?: unknown; contacts?: unknown };
    const mode: StatusPrivacyMode =
      body.mode === 'only_share_with' || body.mode === 'exclude_contacts'
        ? body.mode
        : 'all_contacts';
    const contacts = Array.isArray(body.contacts)
      ? body.contacts.map((v) => String(v).trim()).filter(Boolean)
      : [];

    runtime.statusPrivacyMode = mode;
    runtime.statusPrivacyContacts = mode === 'all_contacts' ? [] : contacts;
    deps.saveRuntimeCache(runtime);

    res.json({
      ok: true,
      statusPrivacy: {
        mode: runtime.statusPrivacyMode,
        contacts: runtime.statusPrivacyContacts,
      },
    });
  });

  // Discover contacts from linked WhatsApp session & cached chats/groups for selective auto-reply
  app.get('/api/wa/contacts', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = deps.getOrCreateRuntime(uid);
    if (runtime.sock && runtime.status === 'connected') {
      try {
        const groups = await runtime.sock.groupFetchAllParticipating();
        for (const group of Object.values(groups)) {
          for (const p of group.participants ?? []) {
            if (p.id && p.id.endsWith('@s.whatsapp.net')) {
              deps.saveKnownContact(runtime, { jid: p.id });
            }
          }
        }
      } catch {
        // Non-fatal group participant scan error
      }
    }

    const ownPhone = deps.normalizePhone(runtime.phoneNumber ?? undefined);
    const list = Array.from(runtime.knownContacts.values())
      .filter((c) => !ownPhone || c.phone !== ownPhone)
      .sort((a, b) => a.name.localeCompare(b.name));

    res.json({ contacts: list });
  });

  // Generate an 8-character WhatsApp Linked Device pairing code for user's phone number
  app.post('/api/wa/pair', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;

    const body = (req.body ?? {}) as { phoneNumber?: unknown };
    const rawPhone = typeof body.phoneNumber === 'string' ? body.phoneNumber : '';
    const cleanPhone = deps.normalizePhone(rawPhone);

    if (cleanPhone.length < 8 || cleanPhone.length > 15) {
      res.status(400).json({
        error:
          'Enter your full WhatsApp number with country code (digits only, e.g. 2348012345678).',
      });
      return;
    }

    const capCheck = canStartNewSession({
      uid,
      isAdmin: res.locals.isAdmin === true,
      maxSessions: deps.maxConcurrentSessions,
      sessions: deps.getAllRuntimes().map((rt) => ({
        uid: rt.uid,
        status: rt.status,
        hasSocket: Boolean(rt.sock),
      })),
    });
    if (!capCheck.allowed) {
      res.status(503).json({
        error: capCheck.reason || 'Maximum concurrent WhatsApp sessions reached.',
      });
      return;
    }

    const runtime = deps.getOrCreateRuntime(uid);
    runtime.accountEmail = (res.locals.authenticatedEmail as string | null) ?? runtime.accountEmail;
    runtime.isAdminAccount = res.locals.isAdmin === true;
    try {
      const code = await deps.startWhatsAppSocket(runtime, {
        pairPhone: cleanPhone,
        resetAuth: true,
      });
      res.json({
        status: runtime.status,
        pairingCode: code,
        qrDataUrl: runtime.qrDataUrl,
        phoneNumber: cleanPhone,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate pairing code.';
      const hasFallbackQr = Boolean(runtime.qrDataUrl && runtime.status === 'pairing');
      if (!hasFallbackQr) {
        runtime.status = 'error';
      }
      runtime.errorMessage = msg;
      const isRateLimit = msg.toLowerCase().includes('rate-limited');
      res.status(isRateLimit ? 429 : 502).json({
        error: msg,
        ...(hasFallbackQr ? { status: runtime.status, qrDataUrl: runtime.qrDataUrl } : {}),
      });
    }
  });

  // Generate a scannable WhatsApp Linked Device QR code (fallback or preferred linking method)
  app.post('/api/wa/qr', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;

    const capCheck = canStartNewSession({
      uid,
      isAdmin: res.locals.isAdmin === true,
      maxSessions: deps.maxConcurrentSessions,
      sessions: deps.getAllRuntimes().map((rt) => ({
        uid: rt.uid,
        status: rt.status,
        hasSocket: Boolean(rt.sock),
      })),
    });
    if (!capCheck.allowed) {
      res.status(503).json({
        error: capCheck.reason || 'Maximum concurrent WhatsApp sessions reached.',
      });
      return;
    }

    const runtime = deps.getOrCreateRuntime(uid);
    runtime.accountEmail = (res.locals.authenticatedEmail as string | null) ?? runtime.accountEmail;
    runtime.isAdminAccount = res.locals.isAdmin === true;
    try {
      await deps.startWhatsAppSocket(runtime, {
        resetAuth: true,
        expectQr: true,
      });
      if (!runtime.qrDataUrl) {
        res.status(502).json({
          error: 'WhatsApp did not return a QR code in time. Please try again.',
        });
        return;
      }
      res.json({
        status: runtime.status,
        pairingCode: null,
        qrDataUrl: runtime.qrDataUrl,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate QR code.';
      runtime.status = 'error';
      runtime.errorMessage = msg;
      res.status(502).json({ error: msg });
    }
  });

  // Unlink / disconnect WhatsApp Linked Device
  app.post('/api/wa/disconnect', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = deps.getOrCreateRuntime(uid);
    await deps.disconnectRuntime(runtime, 'Disconnected by user');
    res.json({ ok: true });
  });

  // Send manual WhatsApp message via Linked Device
  app.post('/api/wa/send', async (req, res) => {
    const uid = await deps.requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = deps.getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as { phone?: unknown; contact?: unknown; message?: unknown };
    const rawPhone = typeof body.phone === 'string' ? deps.normalizePhone(body.phone) : '';
    const contactName = typeof body.contact === 'string' ? body.contact.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    if (!message) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }

    const matched = runtime.contacts.find(
      (c) => c.name.toLowerCase() === contactName.toLowerCase()
    );
    const targetPhone = rawPhone || deps.normalizePhone(matched?.phone);

    let delivered = false;
    if (runtime.sock && runtime.status === 'connected' && targetPhone) {
      try {
        const jid = `${targetPhone}@s.whatsapp.net`;
        const sent = await runtime.sock.sendMessage(jid, { text: message });
        if (sent?.key?.id) {
          runtime.sentBotMessageIds.add(sent.key.id);
        }
        deps.cancelPendingContactReply(runtime, jid, targetPhone);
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
        id: deps.makeId('msg'),
        role: 'owner',
        text: message,
        timestamp: new Date().toISOString(),
        engine: 'manual',
        status: delivered ? 'delivered' : 'sent',
      },
    });
  });
}
