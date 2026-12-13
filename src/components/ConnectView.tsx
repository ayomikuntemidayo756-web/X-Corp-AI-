import React, { useState } from 'react';
import {
  Check,
  Copy,
  Smartphone,
  CheckCircle2,
  AlertTriangle,
  Link2,
  Unlink,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import type { BotConfig, WhatsAppLinkStatus } from '../types/bot';
import { PWAInstallButton } from './PWAInstallButton';

interface ConnectViewProps {
  config: BotConfig;
  waStatus: WhatsAppLinkStatus;
  onRequestPairingCode: (phone: string) => Promise<void>;
  onDisconnectWhatsApp: () => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onUpdateConfig: (patch: Partial<BotConfig>) => Promise<void>;
}

const PENDING_WA_PHONE_KEY = 'xcorp_pending_wa_phone';

export default function ConnectView({
  config,
  waStatus,
  onRequestPairingCode,
  onDisconnectWhatsApp,
  onRefreshStatus,
  onUpdateConfig,
}: ConnectViewProps) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const [phoneInput, setPhoneInput] = useState(() => {
    try {
      return window.localStorage.getItem(PENDING_WA_PHONE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [menuCategory, setMenuCategory] = useState<string>('All');
  const [submitting, setSubmitting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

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

  async function copyValue(value: string, which: 'code' | 'url') {
    try {
      await navigator.clipboard.writeText(value);
      if (which === 'code') {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 2000);
      } else {
        setCopiedUrl(true);
        setTimeout(() => setCopiedUrl(false), 2000);
      }
    } catch {
      // Clipboard unavailable
    }
  }

  const rawCode = waStatus.pairingCode?.replace(/[^A-Za-z0-9]/g, '') ?? '';
  const firstHalf = rawCode.slice(0, 4).split('');
  const secondHalf = rawCode.slice(4, 8).split('');
  const categories = [
    'All',
    ...Array.from(new Set(waStatus.menuCommands.map((cmd) => cmd.category))).filter(Boolean),
  ];
  const filteredCommands =
    menuCategory === 'All'
      ? waStatus.menuCommands
      : waStatus.menuCommands.filter((cmd) => cmd.category === menuCategory);

  return (
    <div className="space-y-6 min-w-0">
      {/* Linked Device Card */}
      <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5 min-w-0 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#6EF7D2]/12 border border-[#6EF7D2]/30 flex items-center justify-center shrink-0">
              <Link2 className="w-5 h-5 text-[#6EF7D2]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white">
                Link Any WhatsApp Account (Pairing Code)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                No environment variables or API tokens needed. Enter your WhatsApp phone number below to get an 8-character Linked Device code.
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
                <span className="inline-flex items-center gap-1.5 text-[#6EF7D2]">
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
          <div className="p-3.5 rounded-xl bg-red-950/60 border border-red-800/70 flex items-start gap-2.5 text-xs text-red-200">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error || waStatus.errorMessage}</span>
          </div>
        )}

        {waStatus.status === 'connected' ? (
          <div className="p-5 rounded-2xl bg-[#080D18] border border-emerald-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">
                WhatsApp Linked{waStatus.accountName ? ` — ${waStatus.accountName}` : ''}
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                Your bot is actively reading incoming messages, running {config.menuPrefix}menu commands, and replying automatically.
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
          <div className="p-5 rounded-2xl bg-[#080D18] border border-amber-700/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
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
                  className="flex-1 min-w-0 min-h-[48px] px-4 py-2.5 text-sm font-mono bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[48px] px-6 py-2.5 rounded-xl bg-[#6EF7D2] text-[#07131C] font-semibold text-sm hover:bg-[#57e5bf] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {submitting ? 'Generating Code...' : 'Generate Pairing Code'}
                </button>
              </div>
              {normalizedPreview.length >= 4 && (
                <p className="text-xs text-slate-400">
                  Will request code for{' '}
                  <span className="font-mono text-slate-200">+{normalizedPreview}</span>
                </p>
              )}
            </form>

            {waStatus.pairingCode && (
              <div className="p-4 sm:p-5 rounded-2xl bg-[#080D18] border border-[#6EF7D2]/40 space-y-4 min-w-0 overflow-hidden">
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
                              className="w-7 h-9 sm:w-9 sm:h-11 rounded-lg bg-[#0E1626] border border-[#6EF7D2]/35 flex items-center justify-center font-mono text-base sm:text-xl font-bold text-[#6EF7D2] shrink-0"
                            >
                              {ch}
                            </span>
                          ))}
                          <span className="px-0.5 sm:px-1 text-slate-500 font-bold">-</span>
                          {secondHalf.map((ch, idx) => (
                            <span
                              key={`b-${idx}`}
                              className="w-7 h-9 sm:w-9 sm:h-11 rounded-lg bg-[#0E1626] border border-[#6EF7D2]/35 flex items-center justify-center font-mono text-base sm:text-xl font-bold text-[#6EF7D2] shrink-0"
                            >
                              {ch}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="text-2xl sm:text-3xl font-mono font-bold tracking-[0.16em] text-[#6EF7D2] tabular-nums break-all">
                        {waStatus.pairingCode}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => copyValue(rawCode || waStatus.pairingCode!, 'code')}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedCode ? (
                      <Check className="w-4 h-4 text-[#6EF7D2]" />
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
          </div>
        )}
      </div>

      {/* Interactive WhatsApp Bot Menu */}
      <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5 min-w-0 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-slate-800 border border-slate-700/80 flex items-center justify-center shrink-0">
              <Terminal className="w-5 h-5 text-[#6EF7D2]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white">
                Interactive WhatsApp Bot Menu
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Anyone (or you in &quot;Message Yourself&quot;) can type{' '}
                <span className="font-mono text-[#6EF7D2]">{config.menuPrefix}menu</span> on
                WhatsApp for recovery tools, AI utilities, polls, games, jokes, and more.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <select
              value={config.menuPrefix}
              onChange={(e) => onUpdateConfig({ menuPrefix: e.target.value })}
              aria-label="Command prefix"
              className="min-h-[40px] px-3 py-1.5 text-xs font-mono bg-[#080D18] border border-slate-700 rounded-xl text-slate-100 focus:outline-none focus:border-[#6EF7D2]"
            >
              <option value="!">Prefix: !</option>
              <option value=".">Prefix: .</option>
              <option value="/">Prefix: /</option>
              <option value="#">Prefix: #</option>
            </select>

            <button
              type="button"
              onClick={() => onUpdateConfig({ menuEnabled: !config.menuEnabled })}
              className={`min-h-[40px] px-4 py-1.5 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                config.menuEnabled
                  ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {config.menuEnabled ? 'Menu Active' : 'Menu Off'}
            </button>
          </div>
        </div>

        {categories.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setMenuCategory(cat)}
                className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  menuCategory === cat
                    ? 'bg-[#6EF7D2] text-[#07131C] border-[#6EF7D2]'
                    : 'bg-[#080D18] text-slate-300 border-slate-800 hover:border-slate-700'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 min-w-0">
          {filteredCommands.map((item) => (
            <div
              key={item.command}
              className="px-3.5 py-2.5 rounded-xl bg-[#080D18] border border-slate-800/80 flex items-center justify-between gap-3 min-w-0"
            >
              <div className="min-w-0">
                <p className="text-xs font-mono font-semibold text-[#6EF7D2] truncate">
                  {config.menuPrefix}
                  {item.command}
                </p>
                <p className="text-xs text-slate-400 truncate mt-0.5">{item.description}</p>
              </div>
              <span className="text-[11px] text-slate-500 shrink-0">{item.category}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Install / Package as APK */}
      <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4 min-w-0 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-slate-800 border border-slate-700/80 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5 text-slate-200" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-white">
                Install as Phone App / Convert to APK
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Install directly on Android Chrome or paste this live URL into PWABuilder to export a standalone .apk without Android Studio.
              </p>
            </div>
          </div>
          <PWAInstallButton />
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 min-w-0">
          <div className="flex-1 min-w-0 min-h-[44px] px-4 py-2.5 bg-[#080D18] border border-slate-800 rounded-xl font-mono text-xs text-slate-200 flex items-center overflow-x-auto whitespace-nowrap">
            {origin}
          </div>
          <button
            type="button"
            onClick={() => copyValue(origin, 'url')}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedUrl ? (
              <Check className="w-4 h-4 text-[#6EF7D2]" />
            ) : (
              <Copy className="w-4 h-4" />
            )}
            {copiedUrl ? 'Copied App URL' : 'Copy App URL'}
          </button>
        </div>
      </div>
    </div>
  );
}
