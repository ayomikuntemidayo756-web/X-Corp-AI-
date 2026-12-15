import type { WASocket } from '@whiskeysockets/baileys';
import type {
  ApprovedContact,
  BotAdvancedConfig,
  BotConfig,
  CapabilityAuditItem,
} from '../src/types/bot.ts';
import { isFfmpegInstalled } from './gifEngine.ts';

export type CallMediaType = 'voice' | 'video';

export interface ResolvedRecipientCandidate {
  jid: string;
  label: string;
  phone: string;
}

export interface PendingCallRequest {
  uid: string;
  chatJid: string;
  requesterId: string;
  targetJid: string;
  targetLabel: string;
  targetPhone: string;
  mediaType: CallMediaType;
  registeredOnWhatsApp: boolean | null;
  createdAt: number;
}

const CALL_CONFIRM_TTL_MS = 5 * 60 * 1000;
const pendingCalls = new Map<string, PendingCallRequest>();

function callKey(uid: string, chatJid: string): string {
  return `${uid}:${chatJid}`;
}

export function getPendingCall(uid: string, chatJid: string): PendingCallRequest | undefined {
  const req = pendingCalls.get(callKey(uid, chatJid));
  if (!req) return undefined;
  if (Date.now() - req.createdAt > CALL_CONFIRM_TTL_MS) {
    pendingCalls.delete(callKey(uid, chatJid));
    return undefined;
  }
  return req;
}

export function clearPendingCall(uid: string, chatJid: string): boolean {
  return pendingCalls.delete(callKey(uid, chatJid));
}

function normalizePhone(raw?: string): string {
  return (raw ?? '').replace(/[^\d]/g, '');
}

export function findCallTargetCandidates(params: {
  query: string;
  approvedContacts: ApprovedContact[];
  knownContacts: Map<string, { jid: string; name: string; phone?: string }>;
}): ResolvedRecipientCandidate[] {
  const q = params.query.trim();
  if (!q) return [];

  const qDigits = normalizePhone(q);
  const qLower = q.toLowerCase();
  const byPhone = new Map<string, ResolvedRecipientCandidate>();

  const addCandidate = (jid: string, label: string, phoneRaw?: string) => {
    const phone = normalizePhone(phoneRaw || jid.split('@')[0]);
    if (!phone || phone.length < 7) return;
    if (!byPhone.has(phone)) {
      byPhone.set(phone, {
        jid: jid.includes('@') ? jid : `${phone}@s.whatsapp.net`,
        label: label || `+${phone}`,
        phone,
      });
    }
  };

  for (const c of params.approvedContacts) {
    const cPhone = normalizePhone(c.phone);
    if (!cPhone) continue;
    const matchName = c.name.toLowerCase().includes(qLower);
    const matchPhone = qDigits.length >= 6 && (cPhone === qDigits || cPhone.endsWith(qDigits));
    if (matchName || matchPhone) {
      addCandidate(`${cPhone}@s.whatsapp.net`, c.name, cPhone);
    }
  }

  for (const kc of params.knownContacts.values()) {
    const kcPhone = normalizePhone(kc.phone || kc.jid.split('@')[0]);
    if (!kcPhone) continue;
    const matchName = kc.name.toLowerCase().includes(qLower);
    const matchPhone = qDigits.length >= 6 && (kcPhone === qDigits || kcPhone.endsWith(qDigits));
    if (matchName || matchPhone) {
      addCandidate(kc.jid || `${kcPhone}@s.whatsapp.net`, kc.name, kcPhone);
    }
  }

  if (byPhone.size === 0 && qDigits.length >= 7 && qDigits.length <= 15) {
    addCandidate(`${qDigits}@s.whatsapp.net`, `+${qDigits}`, qDigits);
  }

  const list = Array.from(byPhone.values());
  const exact = list.filter(
    (c) => c.label.toLowerCase() === qLower || (qDigits.length >= 7 && c.phone === qDigits)
  );
  return exact.length > 0 ? exact : list;
}

export async function executeConfirmedWhatsAppCall(params: {
  sock: WASocket | null | undefined;
  req: PendingCallRequest;
}): Promise<{ statusLabel: string; message: string }> {
  const { sock, req } = params;
  const mediaLabel = req.mediaType === 'video' ? 'Video Call' : 'Voice Call';
  const waMeUrl = `https://wa.me/${req.targetPhone}`;
  let callLinkUrl: string | null = null;
  let createCallLinkError: string | null = null;

  if (sock && typeof (sock as { createCallLink?: unknown }).createCallLink === 'function') {
    try {
      const link = await sock.createCallLink(req.mediaType === 'video' ? 'video' : 'audio');
      if (link && typeof link === 'string') {
        callLinkUrl = link.startsWith('http') ? link : `https://call.whatsapp.com/${req.mediaType === 'video' ? 'video' : 'voice'}/${link}`;
      }
    } catch (err) {
      createCallLinkError = err instanceof Error ? err.message : String(err);
    }
  }

  const lines: string[] = [];
  if (callLinkUrl) {
    lines.push(`📞 *Status: CALL INITIATION SUPPORTED* (${mediaLabel})`);
    lines.push(`*Target:* ${req.targetLabel} (+${req.targetPhone})`);
    lines.push(`*WhatsApp Registration:* ${req.registeredOnWhatsApp === false ? 'Not verified' : 'Verified'}`);
    lines.push('');
    lines.push(`🔗 *Joinable Call Link:* ${callLinkUrl}`);
    lines.push(`📲 *Direct Chat/Call:* ${waMeUrl}`);
    lines.push('');
    lines.push(
      '_Technical truth:_ Baileys Linked Device sockets can create official WhatsApp Call Links and hand off to your WhatsApp app, but cannot place a silent unattended VoIP audio/video stream.'
    );
    return { statusLabel: 'CALL INITIATION SUPPORTED', message: lines.join('\n') };
  }

  lines.push(`📞 *Status: ${createCallLinkError ? 'UNSUPPORTED (Auto-Dialing)' : 'CALL READY'}* — ${mediaLabel}`);
  lines.push(`*Target:* ${req.targetLabel} (+${req.targetPhone})`);
  lines.push(`📲 *Tap to call in WhatsApp:* ${waMeUrl}`);
  if (createCallLinkError) {
    lines.push(`*Call Link note:* ${createCallLinkError}`);
  }
  lines.push('');
  lines.push(
    '_Technical limit:_ Linked Device WebSockets (Baileys v7.2.1) do not transmit live WebRTC VoIP call media automatically without opening WhatsApp on your device.'
  );
  return {
    statusLabel: createCallLinkError ? 'UNSUPPORTED' : 'CALL READY',
    message: lines.join('\n'),
  };
}

export async function handleWhatsAppCallCommand(params: {
  uid: string;
  chatJid: string;
  senderId: string;
  isOwner: boolean;
  sock: WASocket | null | undefined;
  cmd: string;
  arg: string;
  prefix: string;
  approvedContacts: ApprovedContact[];
  knownContacts: Map<string, { jid: string; name: string; phone?: string }>;
  quotedParticipant?: string;
}): Promise<{ matched: boolean; reply?: string; reason?: string }> {
  const {
    uid,
    chatJid,
    senderId,
    isOwner,
    sock,
    cmd,
    arg,
    prefix,
    approvedContacts,
    knownContacts,
    quotedParticipant,
  } = params;

  const isCallCmd = cmd === 'call' || cmd === 'video' || cmd === 'confirmcall' || cmd === 'cancelcall';
  if (!isCallCmd) return { matched: false };

  if (!isOwner) {
    return {
      matched: true,
      reply: '👑 Owner-only command. Only the linked WhatsApp owner can initiate or confirm calls.',
      reason: `Owner-only call command blocked: ${cmd}`,
    };
  }

  if (cmd === 'cancelcall') {
    const had = clearPendingCall(uid, chatJid);
    return {
      matched: true,
      reply: had ? '❌ Call request cancelled.' : 'No pending call request in this chat.',
      reason: 'Command: cancelcall',
    };
  }

  if (cmd === 'confirmcall') {
    const pending = getPendingCall(uid, chatJid);
    if (!pending) {
      return {
        matched: true,
        reply: `No pending call waiting for confirmation. Start one with *${prefix}call +2348012345678* or *${prefix}video John*.`,
        reason: 'Command: confirmcall (none)',
      };
    }
    clearPendingCall(uid, chatJid);
    const res = await executeConfirmedWhatsAppCall({ sock, req: pending });
    return {
      matched: true,
      reply: res.message,
      reason: `Command: confirmcall (${res.statusLabel})`,
    };
  }

  // Handle .call / .video
  let mediaType: CallMediaType = cmd === 'video' ? 'video' : 'voice';
  let rawTarget = arg.trim();

  if (cmd === 'call') {
    if (/\s+video$/i.test(rawTarget)) {
      mediaType = 'video';
      rawTarget = rawTarget.replace(/\s+video$/i, '').trim();
    } else if (/\s+voice$/i.test(rawTarget)) {
      mediaType = 'voice';
      rawTarget = rawTarget.replace(/\s+voice$/i, '').trim();
    }
  }

  if (!rawTarget && quotedParticipant) {
    rawTarget = quotedParticipant.split('@')[0];
  } else if (!rawTarget && chatJid.endsWith('@s.whatsapp.net')) {
    rawTarget = chatJid.split('@')[0];
  }

  if (!rawTarget) {
    return {
      matched: true,
      reply: [
        `📞 *WhatsApp Call Assistant*`,
        `• *${prefix}call +2348012345678*`,
        `• *${prefix}call John voice*`,
        `• *${prefix}video John*`,
        `• *${prefix}confirmcall* / *${prefix}cancelcall*`,
        '',
        '_Note: Baileys Linked Devices always ask confirmation before preparing a call link or handoff, and cannot silently dial VoIP audio._',
      ].join('\n'),
      reason: `Command: ${cmd} help`,
    };
  }

  const candidates = findCallTargetCandidates({
    query: rawTarget,
    approvedContacts,
    knownContacts,
  });

  if (candidates.length === 0) {
    return {
      matched: true,
      reply: `⚠️ Could not resolve a phone number for *"${rawTarget}"*. Include their full number with country code, e.g. *${prefix}${cmd} 2348012345678*.`,
      reason: `Command: ${cmd} unresolved`,
    };
  }

  if (candidates.length > 1) {
    const list = candidates
      .slice(0, 5)
      .map((c, idx) => `${idx + 1}. *${c.label}* (+${c.phone})`)
      .join('\n');
    return {
      matched: true,
      reply: `Multiple contacts match *"${rawTarget}"*. Please call with the exact number:\n\n${list}`,
      reason: `Command: ${cmd} ambiguous`,
    };
  }

  const chosen = candidates[0];
  let registeredOnWhatsApp: boolean | null = null;
  if (sock) {
    try {
      const check = await sock.onWhatsApp(`${chosen.phone}@s.whatsapp.net`);
      const entry = Array.isArray(check) ? check[0] : undefined;
      if (entry && typeof entry.exists === 'boolean') {
        registeredOnWhatsApp = entry.exists;
      }
    } catch {
      // Optional check
    }
  }

  if (registeredOnWhatsApp === false) {
    return {
      matched: true,
      reply: `⚠️ *+${chosen.phone}* (${chosen.label}) does not appear to be registered on WhatsApp.`,
      reason: `Command: ${cmd} not on whatsapp`,
    };
  }

  pendingCalls.set(callKey(uid, chatJid), {
    uid,
    chatJid,
    requesterId: senderId,
    targetJid: chosen.jid,
    targetLabel: chosen.label,
    targetPhone: chosen.phone,
    mediaType,
    registeredOnWhatsApp,
    createdAt: Date.now(),
  });

  const typeLabel = mediaType === 'video' ? 'Video Call' : 'Voice Call';
  return {
    matched: true,
    reply: [
      `📞 *Status: WAITING FOR CONFIRMATION*`,
      `*Action:* Prepare ${typeLabel}`,
      `*Contact:* ${chosen.label} (+${chosen.phone})`,
      `*Registered:* ${registeredOnWhatsApp === true ? 'Verified on WhatsApp' : 'Phone formatted'}`,
      '',
      `Reply *${prefix}confirmcall* (or *yes*) to continue, or *${prefix}cancelcall* (*no*) to cancel.`,
    ].join('\n'),
    reason: `Command: ${cmd} pending confirm`,
  };
}

export async function tryHandlePendingCallConfirmation(params: {
  uid: string;
  chatJid: string;
  senderId: string;
  text: string;
  sock: WASocket | null | undefined;
}): Promise<{ matched: boolean; reply?: string; reason?: string }> {
  const pending = getPendingCall(params.uid, params.chatJid);
  if (!pending || pending.requesterId !== params.senderId) {
    return { matched: false };
  }
  const clean = params.text.trim().toLowerCase();
  if (clean === 'yes' || clean === 'confirm' || clean === 'y') {
    clearPendingCall(params.uid, params.chatJid);
    const res = await executeConfirmedWhatsAppCall({ sock: params.sock, req: pending });
    return {
      matched: true,
      reply: res.message,
      reason: `Call confirmation accepted (${res.statusLabel})`,
    };
  }
  if (clean === 'no' || clean === 'cancel' || clean === 'n') {
    clearPendingCall(params.uid, params.chatJid);
    return {
      matched: true,
      reply: '❌ Call request cancelled.',
      reason: 'Call confirmation declined',
    };
  }
  return { matched: false };
}

export async function buildCapabilityAudit(params: {
  config: BotConfig;
  advanced: BotAdvancedConfig;
}): Promise<{ capabilities: CapabilityAuditItem[]; ffmpegInstalled: boolean }> {
  const { config, advanced } = params;
  const toggles = advanced?.capabilityToggles ?? {};
  const ffmpegInstalled = await isFfmpegInstalled();
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasTenor = Boolean(process.env.TENOR_API_KEY?.trim());
  const hasGiphy = Boolean(process.env.GIPHY_API_KEY?.trim());

  const capabilities: CapabilityAuditItem[] = [
    {
      id: 'auto_reply',
      name: 'Smart AI Auto-Reply',
      category: 'Automation',
      description: 'Context-aware Gemini replies with custom personalities, per-contact overrides & loop prevention.',
      classification: !hasGemini
        ? 'requires_external_api'
        : config.automationEnabled
          ? 'enabled'
          : 'disabled',
      controllable: false,
      enabled: config.automationEnabled && hasGemini,
      note: hasGemini
        ? `Active model: ${config.aiModel || 'gemini-3.5-flash-lite'}`
        : 'Requires server GEMINI_API_KEY environment variable.',
    },
    {
      id: 'reaction_gifs',
      name: 'Animated Reaction GIFs',
      category: 'Reactions & Media',
      description: 'Converts anime/reaction GIFs into WhatsApp-native H.264 MP4 loops (gifPlayback) with disk cache.',
      classification: !ffmpegInstalled
        ? 'requires_external_api'
        : (toggles.reactionGifs ?? true) && (config.reactionsEnabled ?? true)
          ? 'enabled'
          : 'disabled',
      controllable: true,
      toggleKey: 'reactionGifs',
      enabled: (toggles.reactionGifs ?? true) && (config.reactionsEnabled ?? true),
      note: ffmpegInstalled
        ? 'FFmpeg verified. Providers: Giphy (Connected) + OtakuGifs + Waifu.pics' +
          (hasTenor ? ' + Tenor' : '')
        : 'FFmpeg binary not detected on server.',
    },
    {
      id: 'tenor_provider',
      name: 'Tenor GIF Search API',
      category: 'External Media APIs',
      description: 'Uses TENOR_API_KEY on the server for expanded GIF reactions.',
      classification: hasTenor ? 'available' : 'requires_external_api',
      controllable: false,
      enabled: hasTenor,
      note: hasTenor ? 'TENOR_API_KEY configured on server.' : 'Set TENOR_API_KEY in Railway/server environment.',
    },
    {
      id: 'giphy_provider',
      name: 'Giphy GIF Search',
      category: 'Reactions & Media',
      description: 'Searches Giphy for reaction GIFs and custom .gif queries, converted to WhatsApp MP4 loops.',
      classification: (toggles.reactionGifs ?? true) && (config.reactionsEnabled ?? true) ? 'enabled' : 'available',
      controllable: false,
      enabled: (toggles.reactionGifs ?? true) && (config.reactionsEnabled ?? true),
      note: hasGiphy
        ? 'Connected via official Giphy Data API (GIPHY_API_KEY).'
        : 'Connected via Giphy Public Search + Media CDN (optional GIPHY_API_KEY adds dedicated API quota).',
    },
    {
      id: 'games_arena',
      name: 'Fun Arena & Stateful Games',
      category: 'Entertainment',
      description: 'Isolated per-chat Tic-Tac-Toe, Hangman, Wordle, GuessNumber, Bingo, Truth/Dare, WYR & more.',
      classification: toggles.gamesArena ?? true ? 'enabled' : 'disabled',
      controllable: true,
      toggleKey: 'gamesArena',
      enabled: toggles.gamesArena ?? true,
    },
    {
      id: 'anti_delete',
      name: 'Anti-Delete Recovery',
      category: 'Protection & Vault',
      description: 'Captures text & media deleted for everyone and preserves them in the server Vault.',
      classification: config.antiDeleteEnabled ? 'enabled' : 'disabled',
      controllable: false,
      enabled: config.antiDeleteEnabled,
    },
    {
      id: 'anti_view_once',
      name: 'View-Once Media Capture',
      category: 'Protection & Vault',
      description: 'Preserves View-Once photos, videos & voice notes on server disk and unlocks !vv.',
      classification: config.antiViewOnceEnabled ? 'enabled' : 'disabled',
      controllable: false,
      enabled: config.antiViewOnceEnabled,
    },
    {
      id: 'status_poster',
      name: 'WhatsApp Status Uploader',
      category: 'Status & Broadcast',
      description: 'Post text, photo & video Status updates with audience selection from web or WhatsApp.',
      classification: toggles.statusPoster ?? true ? 'enabled' : 'disabled',
      controllable: true,
      toggleKey: 'statusPoster',
      enabled: toggles.statusPoster ?? true,
    },
    {
      id: 'group_welcome',
      name: 'Group Welcome Messages',
      category: 'Group Automation',
      description: 'Greets new members joining configured WhatsApp groups using customizable templates.',
      classification: toggles.groupWelcome ?? true ? 'enabled' : 'disabled',
      controllable: true,
      toggleKey: 'groupWelcome',
      enabled: toggles.groupWelcome ?? true,
    },
    {
      id: 'group_goodbye',
      name: 'Group Goodbye Notices',
      category: 'Group Automation',
      description: 'Sends farewell notices when members leave configured WhatsApp groups.',
      classification: toggles.groupGoodbye ?? false ? 'enabled' : 'disabled',
      controllable: true,
      toggleKey: 'groupGoodbye',
      enabled: toggles.groupGoodbye ?? false,
    },
    {
      id: 'anti_spam',
      name: 'Group Anti-Spam Shield',
      category: 'Group Automation',
      description: 'Rate-limits rapid message flooding in groups where Anti-Spam is active.',
      classification: toggles.antiSpam ?? true ? 'enabled' : 'disabled',
      controllable: true,
      toggleKey: 'antiSpam',
      enabled: toggles.antiSpam ?? true,
    },
    {
      id: 'anti_link',
      name: 'Group Anti-Link Enforcement',
      category: 'Group Moderation',
      description: 'Deletes unauthorized WhatsApp invite links when the bot is a Group Admin.',
      classification: 'requires_permissions',
      controllable: true,
      toggleKey: 'antiLink',
      enabled: toggles.antiLink ?? false,
      note: 'Requires the linked WhatsApp account to have Admin role in the target group.',
    },
    {
      id: 'group_admin_actions',
      name: 'Group Admin Moderation (!kick, !promote, !lock)',
      category: 'Group Moderation',
      description: 'Add/remove members, promote/demote admins, lock/unlock group settings, revoke invite links.',
      classification: 'requires_permissions',
      controllable: false,
      note: 'WhatsApp rejects moderation requests unless your linked account is an Admin in that group.',
    },
    {
      id: 'call_links',
      name: 'WhatsApp Call Links & Call Handoff (.call / .video)',
      category: 'Calls (Command Only)',
      description: 'Creates official WhatsApp voice/video call links (createCallLink) & confirmed wa.me call links.',
      classification: toggles.callLinks ?? true ? 'enabled' : 'disabled',
      controllable: true,
      toggleKey: 'callLinks',
      enabled: toggles.callLinks ?? true,
      note: 'Requires user confirmation (.confirmcall / yes) before issuing call links.',
    },
    {
      id: 'anti_call',
      name: 'Incoming Call Auto-Reject & Notice',
      category: 'Calls (Command Only)',
      description: 'Automatically declines incoming WhatsApp calls via Baileys rejectCall and sends a polite chat note.',
      classification: toggles.antiCall ?? false ? 'enabled' : 'disabled',
      controllable: true,
      toggleKey: 'antiCall',
      enabled: toggles.antiCall ?? false,
    },
    {
      id: 'voip_auto_dial',
      name: 'Silent Automated VoIP / WebRTC Audio-Video Calling',
      category: 'WhatsApp Protocol Limits',
      description: 'Placing live unattended two-way VoIP audio/video calls strictly from a Node Linked Device.',
      classification: 'unsupported',
      controllable: false,
      note: 'Not supported by @whiskeysockets/baileys or WhatsApp Web Linked Device protocol.',
    },
    {
      id: 'other_phone_apps',
      name: 'Control Non-WhatsApp Phone Apps (Instagram, Banking, Device Settings)',
      category: 'Platform Boundaries',
      description: 'Direct control over third-party mobile apps outside WhatsApp.',
      classification: 'unsupported',
      controllable: false,
      note: 'The bot only operates within WhatsApp Web protocol and web APIs.',
    },
  ];

  return { capabilities, ffmpegInstalled };
}
