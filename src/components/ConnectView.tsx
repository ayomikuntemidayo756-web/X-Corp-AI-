import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  CheckCircle2,
  AlertTriangle,
  Link2,
  Unlink,
  RefreshCw,
  Terminal,
  Shield,
  FileText,
  UserCheck,
  Mic,
  Lock,
  Phone,
  PhoneOff,
  PhoneCall,
  QrCode,
  Volume2,
  Square,
  Loader2,
} from 'lucide-react';
import type {
  AiModelChoice,
  AnalyticsSnapshot,
  BotAdvancedConfig,
  BotConfig,
  PaymentProofDoc,
  PremiumStatusSnapshot,
  VoiceReplyMode,
  WhatsAppLinkStatus,
} from '../types/bot';
import PremiumCard from './PremiumCard';

interface ConnectViewProps {
  config: BotConfig;
  advancedConfig: BotAdvancedConfig;
  waStatus: WhatsAppLinkStatus;
  onRequestPairingCode: (phone: string) => Promise<void>;
  onRequestQrCode?: () => Promise<void>;
  onDisconnectWhatsApp: () => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onUpdateConfig: (patch: Partial<BotConfig>) => Promise<void>;
  onUpdateAdvancedConfig: (patch: Partial<BotAdvancedConfig>) => Promise<void>;
  onUpdateWaProfile: (payload: { name?: string; bio?: string }) => Promise<{ summary: string }>;
  onToggleCallBlocking?: (
    blocked?: boolean
  ) => Promise<void | { callsBlocked: boolean; message: string }>;
  onFetchAnalytics?: () => Promise<AnalyticsSnapshot>;
  onPreviewVoice?: (
    voice: string,
    lang: string
  ) => Promise<{ audioBase64: string; mimeType: string; voice: string; engineUsed: string }>;
  onFetchVoiceMode?: () => Promise<VoiceReplyMode>;
  onSaveVoiceMode?: (mode: VoiceReplyMode) => Promise<VoiceReplyMode>;
  onSubmitPremiumClaim?: (payload: {
    senderName: string;
    reference: string;
    note?: string;
  }) => Promise<PremiumStatusSnapshot>;
  paymentProofs?: PaymentProofDoc[];
  isAdmin?: boolean;
}

const AI_VOICE_CHOICES: ReadonlyArray<{
  id: string;
  label: string;
  meta: string;
  description: string;
}> = [
  { id: 'Kore', label: 'Kore', meta: 'Female · AI', description: 'Warm, clear & friendly' },
  { id: 'Zephyr', label: 'Zephyr', meta: 'Female · AI', description: 'Bright, upbeat & energetic' },
  { id: 'Puck', label: 'Puck', meta: 'Male · AI', description: 'Expressive, casual & playful' },
  { id: 'Charon', label: 'Charon', meta: 'Male · AI', description: 'Calm, deep & reassuring' },
  { id: 'Fenrir', label: 'Fenrir', meta: 'Male · AI', description: 'Bold, rich & confident' },
  { id: 'natural', label: 'Standard', meta: 'Classic TTS', description: 'Fast fallback, no AI quota' },
];

const PENDING_WA_PHONE_KEY = 'xcorp_pending_wa_phone';

export default function ConnectView({
  config,
  advancedConfig,
  waStatus,
  onRequestPairingCode,
  onRequestQrCode,
  onDisconnectWhatsApp,
  onRefreshStatus,
  onUpdateConfig,
  onUpdateAdvancedConfig,
  onUpdateWaProfile,
  onToggleCallBlocking,
  onFetchAnalytics,
  onPreviewVoice,
  onFetchVoiceMode,
  onSaveVoiceMode,
  onSubmitPremiumClaim,
  paymentProofs,
  isAdmin = false,
}: ConnectViewProps) {
  const [phoneInput, setPhoneInput] = useState(() => {
    try {
      return window.localStorage.getItem(PENDING_WA_PHONE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [submitting, setSubmitting] = useState(false);
  const [loadingQr, setLoadingQr] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [togglingCalls, setTogglingCalls] = useState(false);
  const callsBlocked = Boolean(advancedConfig.capabilityToggles?.antiCall);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [rateLimitStats, setRateLimitStats] = useState<{ blockedRequests: number; activeBuckets: number } | null>(null);

  // WhatsApp Profile & Bot Settings
  const [botDisplayName, setBotDisplayName] = useState(config.botName);
  const [waBio, setWaBio] = useState('Powered by X-Corp AI Assistant');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [voicePreviewError, setVoicePreviewError] = useState<string | null>(null);
  const [voiceReplyMode, setVoiceReplyMode] = useState<VoiceReplyMode>(
    config.voiceAutoReplyTts ? 'voice_notes' : 'off'
  );
  const [savingVoiceMode, setSavingVoiceMode] = useState(false);
  const previewAudioRef = React.useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!onFetchVoiceMode) return;
    onFetchVoiceMode()
      .then((mode) => setVoiceReplyMode(mode))
      .catch(() => undefined);
  }, [onFetchVoiceMode]);

  const handleChangeVoiceMode = async (mode: VoiceReplyMode) => {
    setVoiceReplyMode(mode);
    setSavingVoiceMode(true);
    try {
      if (onSaveVoiceMode) {
        await onSaveVoiceMode(mode);
      }
      await onUpdateConfig({ voiceAutoReplyTts: mode !== 'off' });
    } catch (err) {
      setVoicePreviewError(err instanceof Error ? err.message : 'Unable to save voice reply mode.');
    } finally {
      setSavingVoiceMode(false);
    }
  };

  useEffect(() => {
    setBotDisplayName(config.botName);
  }, [config.botName]);

  useEffect(() => {
    return () => {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current = null;
      }
    };
  }, []);

  const stopPreviewAudio = () => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    setPlayingVoiceId(null);
  };

  const handlePreviewVoiceChoice = async (voiceId: string) => {
    if (!onPreviewVoice) return;
    if (playingVoiceId === voiceId) {
      stopPreviewAudio();
      return;
    }
    stopPreviewAudio();
    setVoicePreviewError(null);
    setPreviewLoadingId(voiceId);
    try {
      const res = await onPreviewVoice(voiceId, config.ttsLanguage ?? 'en');
      const audio = new Audio(`data:${res.mimeType};base64,${res.audioBase64}`);
      previewAudioRef.current = audio;
      setPlayingVoiceId(voiceId);
      audio.onended = () => {
        if (previewAudioRef.current === audio) {
          previewAudioRef.current = null;
        }
        setPlayingVoiceId((cur) => (cur === voiceId ? null : cur));
      };
      audio.onerror = () => {
        setPlayingVoiceId((cur) => (cur === voiceId ? null : cur));
        setVoicePreviewError('Could not play voice preview audio.');
      };
      await audio.play();
    } catch (err) {
      setPlayingVoiceId(null);
      setVoicePreviewError(err instanceof Error ? err.message : 'Unable to preview voice.');
    } finally {
      setPreviewLoadingId((cur) => (cur === voiceId ? null : cur));
    }
  };

  useEffect(() => {
    if (!onFetchAnalytics) return;
    onFetchAnalytics()
      .then((snap) => {
        if (snap?.rateLimitStats) setRateLimitStats(snap.rateLimitStats);
      })
      .catch(() => undefined);
  }, [onFetchAnalytics]);

  const normalizedPreview = phoneInput.replace(/[^\d]/g, '');

  async function handlePairSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (normalizedPreview.length < 8 || normalizedPreview.length > 15) {
      setError('Enter your full WhatsApp number including country code (e.g. +234 801 234 5678).');
      return;
    }
    setSubmitting(true);
    try {
      await onRequestPairingCode(normalizedPreview);
      try {
        window.localStorage.removeItem(PENDING_WA_PHONE_KEY);
      } catch {
        // Non-fatal
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate pairing code.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleQrRequest() {
    if (!onRequestQrCode) return;
    setError(null);
    setLoadingQr(true);
    try {
      await onRequestQrCode();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate QR code.');
    } finally {
      setLoadingQr(false);
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    setError(null);
    try {
      await onDisconnectWhatsApp();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unlink WhatsApp.');
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await onRefreshStatus();
    } finally {
      setRefreshing(false);
    }
  }

  async function copyCode(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleSaveBotAndWhatsAppProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setProfileNotice(null);
    try {
      const cleanName = botDisplayName.trim() || 'X-Corp AI';
      await onUpdateConfig({ botName: cleanName });
      if (waStatus.status === 'connected') {
        const res = await onUpdateWaProfile({ name: cleanName, bio: waBio.trim() || undefined });
        setProfileNotice({ type: 'ok', text: `Saved dashboard name & ${res.summary}` });
      } else {
        setProfileNotice({
          type: 'ok',
          text: 'Saved bot display name. Link WhatsApp to push display name & About bio to WhatsApp.',
        });
      }
    } catch (err) {
      setProfileNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save profile settings.',
      });
    } finally {
      setSavingProfile(false);
    }
  }

  const rawCode = waStatus.pairingCode?.replace(/[^A-Za-z0-9]/g, '') ?? '';
  const firstHalf = rawCode.slice(0, 4).split('');
  const secondHalf = rawCode.slice(4, 8).split('');
  const privacy = advancedConfig.privacySettings;
  const logging = advancedConfig.loggingSettings;

  return (
    <div className="space-y-6 min-w-0">
      {onSubmitPremiumClaim && !isAdmin && !waStatus.telemetry?.premium?.isAdmin && !waStatus.telemetry?.quota?.isAdmin && (
        <PremiumCard
          premium={waStatus.telemetry?.premium}
          onSubmitClaim={onSubmitPremiumClaim}
          paymentProofs={paymentProofs}
        />
      )}
      {/* Linked Device Card */}
      <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5 min-w-0 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#5FF7CE]/12 border border-[#5FF7CE]/30 flex items-center justify-center shrink-0">
              <Link2 className="w-5 h-5 text-[#5FF7CE]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white">
                Link WhatsApp Account (Pairing Code)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Enter your WhatsApp phone number below to get an 8-character Linked Device pairing code. Existing Railway sessions resume automatically.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              aria-label="Refresh connection status"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>

            <div className="inline-flex items-center gap-2 text-xs font-semibold">
              {waStatus.status === 'connected' ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  Connected
                  {waStatus.phoneNumber ? ` (+${waStatus.phoneNumber.replace(/^\+/, '')})` : ''}
                </span>
              ) : waStatus.status === 'pairing' ? (
                <span className="inline-flex items-center gap-1.5 text-[#5FF7CE]">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Waiting for WhatsApp
                </span>
              ) : waStatus.status === 'connecting' ? (
                <span className="inline-flex items-center gap-1.5 text-amber-300">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Connecting...
                </span>
              ) : (
                <span className="text-slate-400">Not Linked</span>
              )}
            </div>
          </div>
        </div>

        {(error || waStatus.errorMessage) && (
          <div className="p-3.5 rounded-xl bg-rose-950/45 border border-rose-500/35 flex items-start gap-2.5 text-xs text-rose-100">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span className="leading-relaxed break-words [overflow-wrap:anywhere]">
              {error || waStatus.errorMessage}
            </span>
          </div>
        )}

        {waStatus.status === 'connected' ? (
          <div className="p-5 rounded-2xl bg-[#060A13] border border-emerald-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">
                WhatsApp Linked{waStatus.accountName ? ` — ${waStatus.accountName}` : ''}
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                Active on {config.menuPrefix}menu &amp; {config.reactionPrefix || '.'}hug commands, auto-replies, games, and Recovery Vault.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDisconnect}
              disabled={disconnecting}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-red-950/70 hover:bg-red-900/70 border border-red-800/70 text-xs font-semibold text-red-200 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Unlink className="w-4 h-4" />
              {disconnecting ? 'Unlinking...' : 'Unlink WhatsApp'}
            </button>
          </div>
        ) : waStatus.status === 'connecting' ? (
          <div className="p-5 rounded-2xl bg-[#060A13] border border-amber-700/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">
                Reconnecting WhatsApp Linked Device...
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                If your phone shows &quot;Syncing&quot; for more than a minute, unlink below and pair once more with a fresh code.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDisconnect}
              disabled={disconnecting}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-red-950/70 hover:bg-red-900/70 border border-red-800/70 text-xs font-semibold text-red-200 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Unlink className="w-4 h-4" />
              {disconnecting ? 'Unlinking...' : 'Unlink & Reset'}
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            <form onSubmit={handlePairSubmit} className="space-y-2.5">
              <div className="flex flex-col sm:flex-row gap-3 min-w-0">
                <input
                  type="tel"
                  value={phoneInput}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setPhoneInput(nextVal);
                    try {
                      if (nextVal.trim()) {
                        window.localStorage.setItem(PENDING_WA_PHONE_KEY, nextVal);
                      } else {
                        window.localStorage.removeItem(PENDING_WA_PHONE_KEY);
                      }
                    } catch {
                      // Non-fatal
                    }
                  }}
                  placeholder="Country code + WhatsApp number (e.g. +234 801 234 5678)"
                  className="flex-1 min-w-0 min-h-[48px] px-4 py-2.5 text-sm font-mono bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                />
                <button
                  type="submit"
                  disabled={submitting || loadingQr}
                  className="min-h-[48px] px-6 py-2.5 rounded-xl bg-[#5FF7CE] text-[#041418] font-semibold text-sm hover:bg-[#47E4BA] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {submitting ? 'Generating Code...' : 'Generate Pairing Code'}
                </button>
                {onRequestQrCode && (
                  <button
                    type="button"
                    onClick={handleQrRequest}
                    disabled={submitting || loadingQr}
                    className="min-h-[48px] px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-semibold text-slate-100 inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <QrCode className="w-4 h-4 text-[#5FF7CE]" />
                    {loadingQr ? 'Loading QR...' : 'QR Code'}
                  </button>
                )}
              </div>
              {normalizedPreview.length >= 4 && (
                <p className="text-xs text-slate-400">
                  Will request code for{' '}
                  <span className="font-mono text-slate-200">+{normalizedPreview}</span>
                </p>
              )}
            </form>

            {waStatus.pairingCode && (
              <div className="p-4 sm:p-5 rounded-2xl bg-[#060A13] border border-[#5FF7CE]/40 space-y-4 min-w-0 overflow-hidden">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
                  <div className="space-y-2 min-w-0">
                    <p className="text-xs font-medium text-slate-400">
                      Enter this code in WhatsApp
                    </p>
                    {rawCode.length === 8 ? (
                      <div className="max-w-full overflow-x-auto pb-1">
                        <div className="inline-flex items-center gap-1 sm:gap-1.5">
                          {firstHalf.map((ch, idx) => (
                            <span
                              key={`a-${idx}`}
                              className="w-7 h-9 sm:w-9 sm:h-11 rounded-lg bg-[#0B1220] border border-[#5FF7CE]/35 flex items-center justify-center font-mono text-base sm:text-xl font-bold text-[#5FF7CE] shrink-0"
                            >
                              {ch}
                            </span>
                          ))}
                          <span className="px-0.5 sm:px-1 text-slate-500 font-bold">-</span>
                          {secondHalf.map((ch, idx) => (
                            <span
                              key={`b-${idx}`}
                              className="w-7 h-9 sm:w-9 sm:h-11 rounded-lg bg-[#0B1220] border border-[#5FF7CE]/35 flex items-center justify-center font-mono text-base sm:text-xl font-bold text-[#5FF7CE] shrink-0"
                            >
                              {ch}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="text-2xl sm:text-3xl font-mono font-bold tracking-[0.16em] text-[#5FF7CE] tabular-nums break-all">
                        {waStatus.pairingCode}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => copyCode(rawCode || waStatus.pairingCode!)}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedCode ? (
                      <Check className="w-4 h-4 text-[#5FF7CE]" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                    {copiedCode ? 'Copied Code' : 'Copy Code'}
                  </button>
                </div>

                <ol className="text-xs text-slate-300 space-y-1.5 list-decimal list-inside leading-relaxed border-t border-slate-800 pt-3">
                  <li>
                    Open <strong>WhatsApp</strong> on your phone and tap{' '}
                    <strong>Linked Devices</strong>.
                  </li>
                  <li>
                    Tap <strong>Link a Device</strong>, then choose{' '}
                    <strong>Link with phone number instead</strong>.
                  </li>
                  <li>
                    Type <strong>{waStatus.pairingCode}</strong> to finish linking in seconds.
                  </li>
                </ol>
              </div>
            )}

            {waStatus.qrDataUrl && (
              <div className="p-4 sm:p-5 rounded-2xl bg-[#060A13] border border-slate-700/80 flex flex-col sm:flex-row items-center gap-5 min-w-0 overflow-hidden">
                <div className="p-2.5 rounded-2xl bg-white shrink-0">
                  <img
                    src={waStatus.qrDataUrl}
                    alt="WhatsApp Linked Device QR Code"
                    className="w-44 h-44 sm:w-48 sm:h-48 block"
                  />
                </div>
                <div className="space-y-2.5 min-w-0 text-center sm:text-left">
                  <p className="text-sm font-semibold text-white">
                    {waStatus.pairingCode ? 'Or Scan This QR Code' : 'Scan to Link WhatsApp'}
                  </p>
                  <ol className="text-xs text-slate-300 space-y-1.5 list-decimal list-inside leading-relaxed">
                    <li>Open <strong>WhatsApp</strong> on your phone.</li>
                    <li>Tap <strong>Linked Devices</strong> &rarr; <strong>Link a Device</strong>.</li>
                    <li>Point your camera at this QR code to connect instantly.</li>
                  </ol>
                  <p className="text-[11px] text-slate-400">
                    QR codes refresh automatically every ~20 seconds while waiting.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bot Profile & Command Prefixes */}
      <form
        onSubmit={handleSaveBotAndWhatsAppProfile}
        className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5 min-w-0"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
              <UserCheck className="w-5 h-5 text-[#5FF7CE]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white">Bot Profile &amp; Prefixes</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Sync your WhatsApp profile display name &amp; About bio, and configure general &amp; reaction command prefixes.
              </p>
            </div>
          </div>

          <button
            type="submit"
            disabled={savingProfile}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#5FF7CE] hover:bg-[#47E4BA] disabled:opacity-50 text-[#041418] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {savingProfile ? 'Saving Profile...' : 'Save & Sync Profile'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Bot &amp; WhatsApp Display Name
            </label>
            <input
              type="text"
              value={botDisplayName}
              onChange={(e) => setBotDisplayName(e.target.value)}
              placeholder="X-Corp AI"
              className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              WhatsApp About / Bio Text
            </label>
            <input
              type="text"
              value={waBio}
              onChange={(e) => setWaBio(e.target.value)}
              placeholder="Powered by X-Corp AI Assistant"
              className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
            />
          </div>
        </div>

        {profileNotice && (
          <div
            className={`px-3.5 py-2.5 rounded-xl text-xs border ${
              profileNotice.type === 'ok'
                ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-200'
                : 'bg-red-950/50 border-red-800/60 text-red-200'
            }`}
          >
            {profileNotice.text}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-800/80">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              General Menu Prefix (e.g. {config.menuPrefix}menu)
            </label>
            <select
              value={config.menuPrefix}
              onChange={(e) => onUpdateConfig({ menuPrefix: e.target.value })}
              className="w-full min-h-[42px] px-3 py-2 text-xs font-mono bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
            >
              <option value="!">Bang (!)</option>
              <option value=".">Dot (.)</option>
              <option value="/">Slash (/)</option>
              <option value="#">Hash (#)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Reaction GIF Prefix (e.g. {config.reactionPrefix || '.'}hug)
            </label>
            <select
              value={config.reactionPrefix || '.'}
              onChange={(e) => onUpdateConfig({ reactionPrefix: e.target.value })}
              className="w-full min-h-[42px] px-3 py-2 text-xs font-mono bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
            >
              <option value=".">Dot (.)</option>
              <option value="!">Bang (!)</option>
              <option value="/">Slash (/)</option>
              <option value="#">Hash (#)</option>
            </select>
          </div>
        </div>
      </form>

      {/* Privacy & Logging Preferences */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Shield className="w-4 h-4 text-[#5FF7CE]" />
            <h3 className="text-sm font-semibold text-white">Privacy &amp; Loop Protection</h3>
          </div>

          <div className="space-y-3">
            {[
              {
                key: 'neverReplyToBots' as const,
                title: 'Never Reply to Self / Other Bots',
                desc: 'Strictly prevents endless auto-reply loops between bots or your own messages.',
                val: privacy.neverReplyToBots,
              },
              {
                key: 'ignoreUnknownContacts' as const,
                title: 'Ignore Unsaved / Unknown Numbers',
                desc: 'Only auto-reply to known WhatsApp contacts or users in your contacts list.',
                val: privacy.ignoreUnknownContacts,
              },
              {
                key: 'stealthTyping' as const,
                title: 'Natural Typing Indicator',
                desc: 'Shows brief composing presence before delivering delayed AI responses.',
                val: privacy.stealthTyping,
              },
              {
                key: 'autoReadMessages' as const,
                title: 'Auto-Mark Incoming Chats Read',
                desc: 'Sends blue-tick read receipts when the bot answers incoming messages.',
                val: privacy.autoReadMessages,
              },
            ].map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-4 p-3 rounded-xl bg-[#060A13] border border-slate-800"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-100">{item.title}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{item.desc}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateAdvancedConfig({
                      privacySettings: {
                        ...privacy,
                        [item.key]: !item.val,
                      },
                    })
                  }
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold border shrink-0 cursor-pointer ${
                    item.val
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {item.val ? 'On' : 'Off'}
                </button>
              </div>
            ))}

            {/* Block Incoming WhatsApp Calls (Anti-Call Shield) */}
            <div
              className={`flex items-center justify-between gap-4 p-3.5 rounded-xl border transition-all ${
                callsBlocked
                  ? 'bg-red-950/25 border-red-800/60'
                  : 'bg-[#060A13] border-slate-800'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border mt-0.5 ${
                    callsBlocked
                      ? 'bg-red-500/15 border-red-500/30 text-red-400'
                      : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                  }`}
                >
                  {callsBlocked ? (
                    <PhoneOff className="w-3.5 h-3.5" />
                  ) : (
                    <PhoneCall className="w-3.5 h-3.5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-semibold text-slate-100">
                      Block Incoming Calls (Anti-Call Shield)
                    </p>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                        callsBlocked
                          ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                          : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      }`}
                    >
                      {callsBlocked ? 'Blocked' : 'Allowed'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Automatically reject voice & video calls with a courteous text notice.
                    Can also be switched with WhatsApp commands{' '}
                    <span className="font-mono text-[#5FF7CE]">!anticall on</span> /{' '}
                    <span className="font-mono text-[#5FF7CE]">!anticall off</span>.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={togglingCalls}
                onClick={async () => {
                  setTogglingCalls(true);
                  try {
                    if (onToggleCallBlocking) {
                      await onToggleCallBlocking(!callsBlocked);
                    } else {
                      await onUpdateAdvancedConfig({
                        capabilityToggles: {
                          ...advancedConfig.capabilityToggles,
                          antiCall: !callsBlocked,
                        },
                      });
                    }
                  } finally {
                    setTogglingCalls(false);
                  }
                }}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-semibold border shrink-0 cursor-pointer transition-all ${
                  callsBlocked
                    ? 'bg-red-500/20 text-red-200 border-red-500/50 hover:bg-red-500/30'
                    : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                }`}
              >
                {togglingCalls ? 'Saving...' : callsBlocked ? 'Unblock Calls' : 'Block Calls'}
              </button>
            </div>
          </div>
        </div>

        <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <FileText className="w-4 h-4 text-[#5FF7CE]" />
            <h3 className="text-sm font-semibold text-white">Logging &amp; Storage Preferences</h3>
          </div>

          <div className="space-y-3">
            {[
              {
                key: 'saveIncomingLogs' as const,
                title: 'Record Incoming Chat Activity',
                desc: 'Logs answered messages and latency metrics to your Firestore dashboard.',
                val: logging.saveIncomingLogs,
              },
              {
                key: 'saveSkippedLogs' as const,
                title: 'Record Skipped / Excluded Events',
                desc: 'Keep audit entries when rules, paused groups, or blocklists ignore a message.',
                val: logging.saveSkippedLogs,
              },
              {
                key: 'saveMediaPreviews' as const,
                title: 'Persist Vault Media Files',
                desc: 'Store deleted and View-Once photos/videos on server disk for Vault playback.',
                val: logging.saveMediaPreviews,
              },
              {
                key: 'maskSensitivePhones' as const,
                title: 'Mask Phone Numbers in Dashboard Logs',
                desc: 'Redacts full phone numbers inside saved activity log summaries.',
                val: logging.maskSensitivePhones,
              },
            ].map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-4 p-3 rounded-xl bg-[#060A13] border border-slate-800"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-100">{item.title}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{item.desc}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateAdvancedConfig({
                      loggingSettings: {
                        ...logging,
                        [item.key]: !item.val,
                      },
                    })
                  }
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold border shrink-0 cursor-pointer ${
                    item.val
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {item.val ? 'On' : 'Off'}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* AI Model, Language & Voice Studio */}
      <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5 min-w-0">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#5FF7CE]/12 border border-[#5FF7CE]/30 flex items-center justify-center shrink-0">
            <Mic className="w-5 h-5 text-[#5FF7CE]" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">
              AI Model, Language &amp; Voice Assistant Studio
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
              Configure primary Gemini failover engine, global reply language, incoming WhatsApp voice-note transcription, and spoken TTS voice replies.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Primary Gemini Model
            </label>
            <select
              value={config.aiModel ?? 'gemini-3.5-flash-lite'}
              onChange={(e) => onUpdateConfig({ aiModel: e.target.value as AiModelChoice })}
              className="w-full min-h-[42px] px-3 py-2 text-xs font-mono bg-[#060A13] border border-slate-800 rounded-xl text-slate-100"
            >
              <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Fast)</option>
              <option value="gemini-3.5-flash">gemini-3.5-flash (Balanced)</option>
              <option value="gemini-4-hydrogen">gemini-4-hydrogen (Deep)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Default Reply Language
            </label>
            <select
              value={config.defaultLanguage ?? 'auto'}
              onChange={(e) => onUpdateConfig({ defaultLanguage: e.target.value })}
              className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100"
            >
              <option value="auto">Auto-Detect Caller Language</option>
              <option value="English">English</option>
              <option value="Nigerian Pidgin">Nigerian Pidgin</option>
              <option value="Yoruba">Yoruba</option>
              <option value="Igbo">Igbo</option>
              <option value="Hausa">Hausa</option>
              <option value="French">French</option>
              <option value="Spanish">Spanish</option>
              <option value="Arabic">Arabic</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Voice Language
            </label>
            <select
              value={config.ttsLanguage ?? 'en'}
              onChange={(e) => onUpdateConfig({ ttsLanguage: e.target.value })}
              className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100"
            >
              <option value="en">English (en)</option>
              <option value="fr">French (fr)</option>
              <option value="es">Spanish (es)</option>
              <option value="pt">Portuguese (pt)</option>
              <option value="ar">Arabic (ar)</option>
              <option value="de">German (de)</option>
              <option value="hi">Hindi (hi)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Duplicate Guard Window (sec)
            </label>
            <input
              type="number"
              min={0}
              max={300}
              value={config.duplicateWindowSec ?? 20}
              onChange={(e) =>
                onUpdateConfig({ duplicateWindowSec: Math.max(0, Math.min(300, Number(e.target.value) || 0)) })
              }
              className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono tabular-nums bg-[#060A13] border border-slate-800 rounded-xl text-slate-100"
            />
          </div>
        </div>

        {/* AI Voice Choice Picker */}
        <div className="space-y-2.5 pt-2 border-t border-slate-800/80">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <div>
              <p className="text-xs font-semibold text-slate-100">AI Voice Choice</p>
              <p className="text-[11px] text-slate-400">
                Used for automatic voice-note replies and <span className="font-mono text-slate-300">!tts</span> / <span className="font-mono text-slate-300">!speak</span>. Type <span className="font-mono text-slate-300">!tts voices</span> on WhatsApp to switch per message.
              </p>
            </div>
            <span className="text-[11px] font-medium text-[#5FF7CE] shrink-0">
              Active:{' '}
              {
                (
                  AI_VOICE_CHOICES.find(
                    (v) => v.id.toLowerCase() === (config.ttsVoice || 'Kore').toLowerCase()
                  ) ?? AI_VOICE_CHOICES[0]
                ).label
              }
            </span>
          </div>

          {voicePreviewError && (
            <div className="px-3 py-2 rounded-xl bg-rose-950/35 border border-rose-500/35 text-[11px] text-rose-100 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>{voicePreviewError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {AI_VOICE_CHOICES.map((voice) => {
              const currentRaw = (config.ttsVoice || 'Kore').toLowerCase();
              const selected =
                voice.id.toLowerCase() === currentRaw ||
                (voice.id === 'Kore' && currentRaw === 'default');
              const loadingPreview = previewLoadingId === voice.id;
              const playing = playingVoiceId === voice.id;
              return (
                <div
                  key={voice.id}
                  onClick={() => void onUpdateConfig({ ttsVoice: voice.id })}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      void onUpdateConfig({ ttsVoice: voice.id });
                    }
                  }}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[#5FF7CE]/[0.10] border-[#5FF7CE]/45'
                      : 'bg-[#060A13] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-xs font-semibold ${
                          selected ? 'text-[#5FF7CE]' : 'text-slate-100'
                        }`}
                      >
                        {voice.label}
                      </span>
                      <span className="text-[10px] text-slate-400">{voice.meta}</span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">{voice.description}</p>
                  </div>

                  {onPreviewVoice && (
                    <button
                      type="button"
                      disabled={loadingPreview}
                      aria-label={playing ? `Stop ${voice.label} preview` : `Preview ${voice.label} voice`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handlePreviewVoiceChoice(voice.id);
                      }}
                      className={`min-h-[32px] px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-60 ${
                        playing
                          ? 'bg-[#5FF7CE]/20 border-[#5FF7CE]/50 text-[#5FF7CE]'
                          : 'bg-[#0B1220] border-slate-700/80 text-slate-200 hover:border-[#5FF7CE]/40'
                      }`}
                    >
                      {loadingPreview ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : playing ? (
                        <Square className="w-3 h-3" />
                      ) : (
                        <Volume2 className="w-3 h-3" />
                      )}
                      <span>{loadingPreview ? '...' : playing ? 'Stop' : 'Play'}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-2 border-t border-slate-800/80">
          <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-[#060A13] border border-slate-800">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-100">Auto-Transcribe DM Voice Notes</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Transcribes incoming private WhatsApp voice notes via Gemini audio understanding and replies with context
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdateConfig({ voiceAutoTranscribe: !(config.voiceAutoTranscribe ?? true) })
              }
              className={`min-h-[36px] px-3.5 py-1 rounded-lg text-xs font-semibold border shrink-0 cursor-pointer ${
                (config.voiceAutoTranscribe ?? true)
                  ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {(config.voiceAutoTranscribe ?? true) ? 'On' : 'Off'}
            </button>
          </div>

          <div className="p-3.5 rounded-xl bg-[#060A13] border border-slate-800 space-y-2.5">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-100">Auto Voice-Note Replies</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Choose when the bot automatically sends an OGG Opus voice note in your chosen voice
              </p>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'off' as const, label: 'Off' },
                  { id: 'voice_notes' as const, label: 'Voice Notes' },
                  { id: 'all_dms' as const, label: 'All DMs' },
                ]
              ).map((opt) => {
                const active = voiceReplyMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={savingVoiceMode}
                    onClick={() => void handleChangeVoiceMode(opt.id)}
                    className={`min-h-[34px] px-2 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-60 ${
                      active
                        ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                        : 'bg-[#0B1220] text-slate-400 border-slate-800 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Security & API Rate-Limit Protection Status */}
      <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Lock className="w-4 h-4 text-[#5FF7CE]" />
            <h3 className="text-sm font-semibold text-white">Security &amp; API Rate-Limit Status</h3>
          </div>
          {rateLimitStats && (
            <span className="text-xs font-mono text-slate-300 tabular-nums">
              {rateLimitStats.blockedRequests} blocked · {rateLimitStats.activeBuckets} active buckets
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-[#060A13] border border-slate-800">
            <p className="font-semibold text-emerald-300">Firebase Auth Enforced</p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              All dashboard API routes require verified Firebase ID Bearer tokens
            </p>
          </div>
          <div className="p-3 rounded-xl bg-[#060A13] border border-slate-800">
            <p className="font-semibold text-[#5FF7CE]">Keys Held Server-Side</p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              GEMINI_API_KEY, GIPHY_API_KEY &amp; Baileys creds never enter client bundles or backups
            </p>
          </div>
          <div className="p-3 rounded-xl bg-[#060A13] border border-slate-800">
            <p className="font-semibold text-sky-300">API Abuse Protection</p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Per-UID/IP sliding rate limiter &amp; duplicate WhatsApp message-ID guard active
            </p>
          </div>
        </div>
      </div>

      {/* Footer Note */}
      <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 flex items-center gap-3">
        <Terminal className="w-4 h-4 text-[#5FF7CE] shrink-0" />
        <p className="text-xs text-slate-400">
          All settings are persisted to Firebase Firestore and synchronized into your server cache so they survive Railway restarts and deployments.
        </p>
      </div>
    </div>
  );
}
