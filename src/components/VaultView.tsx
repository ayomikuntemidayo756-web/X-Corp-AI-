import React, { useEffect, useState } from 'react';
import {
  Archive,
  Download,
  Eye,
  FileText,
  Image as ImageIcon,
  Mic,
  ShieldCheck,
  Trash2,
  Upload,
  Video,
  DatabaseBackup,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import type { BotConfig, VaultItem, VaultItemKind } from '../types/bot';

interface VaultViewProps {
  config: BotConfig;
  vaultItems: VaultItem[];
  waConnected?: boolean;
  onUpdateConfig: (patch: Partial<BotConfig>) => Promise<void>;
  onDeleteItem: (item: VaultItem) => Promise<void>;
  onClearVault: () => Promise<void>;
  onPostToStatus?: (item: VaultItem, caption?: string) => Promise<{ summary: string }>;
  onDownloadBackup?: () => Promise<void>;
  onRestoreBackup?: (backupPayload: Record<string, unknown>) => Promise<{ summary: string }>;
}

type VaultFilter = 'all' | VaultItemKind;

function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function kindLabel(kind: VaultItemKind): string {
  if (kind === 'deleted') return 'Deleted Message';
  if (kind === 'view_once') return 'View-Once';
  return 'Saved Media';
}

function VaultMediaPreview({
  mediaId,
  mediaType,
  mimeType,
  contactName,
}: {
  mediaId: string;
  mediaType: VaultItem['mediaType'];
  mimeType?: string;
  contactName: string;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    async function load() {
      setLoading(true);
      setError(false);
      try {
        const token = await auth.currentUser?.getIdToken();
        if (!token) throw new Error('Not signed in');
        const res = await fetch(`/api/wa/media/${encodeURIComponent(mediaId)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error('Media unavailable');
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (active) {
          setBlobUrl(objectUrl);
          setLoading(false);
        }
      } catch {
        if (active) {
          setError(true);
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [mediaId]);

  if (loading) {
    return (
      <div className="h-32 rounded-xl bg-[#060A13] border border-slate-800 flex items-center justify-center text-xs text-slate-400">
        Loading media...
      </div>
    );
  }

  if (error || !blobUrl) {
    return (
      <div className="p-3.5 rounded-xl bg-[#060A13] border border-slate-800 text-xs text-slate-400">
        Media file expired or unavailable on server disk.
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {(mediaType === 'image' || mediaType === 'sticker') && (
        <img
          src={blobUrl}
          alt={`Captured ${mediaType} from ${contactName}`}
          referrerPolicy="no-referrer"
          className="max-h-72 w-auto max-w-full rounded-xl border border-slate-800 object-contain bg-[#060A13]"
        />
      )}
      {mediaType === 'video' && (
        <video
          src={blobUrl}
          controls
          playsInline
          className="max-h-72 w-full rounded-xl border border-slate-800 bg-black"
        />
      )}
      {mediaType === 'audio' && (
        <audio src={blobUrl} controls className="w-full max-w-full" />
      )}
      {mediaType === 'document' && (
        <div className="p-3 rounded-xl bg-[#060A13] border border-slate-800 flex items-center gap-2.5 text-xs text-slate-200">
          <FileText className="w-4 h-4 text-[#5FF7CE] shrink-0" />
          <span className="truncate">{mimeType || 'Document file'}</span>
        </div>
      )}

      <a
        href={blobUrl}
        download={mediaId}
        className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 transition-colors"
      >
        <Download className="w-3.5 h-3.5 text-[#5FF7CE]" />
        Download
      </a>
    </div>
  );
}

export default function VaultView({
  config,
  vaultItems,
  waConnected = false,
  onUpdateConfig,
  onDeleteItem,
  onClearVault,
  onPostToStatus,
  onDownloadBackup,
  onRestoreBackup,
}: VaultViewProps) {
  const [filter, setFilter] = useState<VaultFilter>('all');
  const [postingId, setPostingId] = useState<string | null>(null);
  const [statusFeedbackById, setStatusFeedbackById] = useState<
    Record<string, { type: 'ok' | 'err'; text: string }>
  >({});
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [backupNotice, setBackupNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const backupInputRef = React.useRef<HTMLInputElement | null>(null);

  async function handleDownloadBackupClick() {
    if (!onDownloadBackup || backingUp) return;
    setBackingUp(true);
    setBackupNotice(null);
    try {
      await onDownloadBackup();
      setBackupNotice({ type: 'ok', text: 'Backup downloaded cleanly (no API keys included).' });
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to export backup.',
      });
    } finally {
      setBackingUp(false);
    }
  }

  async function handleBackupFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onRestoreBackup) return;
    setRestoring(true);
    setBackupNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const res = await onRestoreBackup(parsed);
      setBackupNotice({ type: 'ok', text: res.summary });
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Invalid X-Corp AI JSON backup file.',
      });
    } finally {
      setRestoring(false);
    }
  }

  async function handlePostVaultItem(item: VaultItem) {
    if (!onPostToStatus || postingId) return;
    setPostingId(item.id);
    setStatusFeedbackById((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    try {
      const res = await onPostToStatus(item, item.caption || item.textContent || undefined);
      setStatusFeedbackById((prev) => ({
        ...prev,
        [item.id]: { type: 'ok', text: res.summary },
      }));
    } catch (err) {
      setStatusFeedbackById((prev) => ({
        ...prev,
        [item.id]: {
          type: 'err',
          text: err instanceof Error ? err.message : 'Unable to upload to WhatsApp Status.',
        },
      }));
    } finally {
      setPostingId(null);
    }
  }

  const deletedCount = vaultItems.filter((i) => i.kind === 'deleted').length;
  const viewOnceCount = vaultItems.filter((i) => i.kind === 'view_once').length;
  const mediaCount = vaultItems.filter((i) => i.kind === 'media').length;

  const filtered = vaultItems.filter((item) => (filter === 'all' ? true : item.kind === filter));

  return (
    <div className="space-y-6 min-w-0">
      {/* Protection Toggles */}
      <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#5FF7CE]/12 border border-[#5FF7CE]/30 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-[#5FF7CE]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white">
                Recovery & Media Vault
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Automatically captures deleted messages, View-Once photos/videos/audio, and saved media from your linked WhatsApp.
              </p>
            </div>
          </div>

          {vaultItems.length > 0 && (
            <button
              type="button"
              onClick={onClearVault}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-red-950/60 hover:bg-red-900/60 border border-red-800/70 text-xs font-semibold text-red-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Vault
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
          <button
            type="button"
            onClick={() => onUpdateConfig({ antiDeleteEnabled: !config.antiDeleteEnabled })}
            className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
              config.antiDeleteEnabled
                ? 'bg-[#5FF7CE]/12 border-[#5FF7CE]/40 text-white'
                : 'bg-[#060A13] border-slate-800 text-slate-400'
            }`}
          >
            <span className="text-xs font-semibold truncate">Anti-Delete</span>
            <span className={`text-xs font-semibold shrink-0 ${config.antiDeleteEnabled ? 'text-[#5FF7CE]' : 'text-slate-500'}`}>
              {config.antiDeleteEnabled ? 'On' : 'Off'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onUpdateConfig({ antiViewOnceEnabled: !config.antiViewOnceEnabled })}
            className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
              config.antiViewOnceEnabled
                ? 'bg-[#5FF7CE]/12 border-[#5FF7CE]/40 text-white'
                : 'bg-[#060A13] border-slate-800 text-slate-400'
            }`}
          >
            <span className="text-xs font-semibold truncate">View-Once Capture</span>
            <span className={`text-xs font-semibold shrink-0 ${config.antiViewOnceEnabled ? 'text-[#5FF7CE]' : 'text-slate-500'}`}>
              {config.antiViewOnceEnabled ? 'On' : 'Off'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onUpdateConfig({ forwardRecoveredToSelf: !config.forwardRecoveredToSelf })}
            className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
              config.forwardRecoveredToSelf
                ? 'bg-[#5FF7CE]/12 border-[#5FF7CE]/40 text-white'
                : 'bg-[#060A13] border-slate-800 text-slate-400'
            }`}
          >
            <span className="text-xs font-semibold truncate">Send Copies to Me</span>
            <span className={`text-xs font-semibold shrink-0 ${config.forwardRecoveredToSelf ? 'text-[#5FF7CE]' : 'text-slate-500'}`}>
              {config.forwardRecoveredToSelf ? 'On' : 'Off'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onUpdateConfig({ autoSaveMedia: !config.autoSaveMedia })}
            className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
              config.autoSaveMedia
                ? 'bg-[#5FF7CE]/12 border-[#5FF7CE]/40 text-white'
                : 'bg-[#060A13] border-slate-800 text-slate-400'
            }`}
          >
            <span className="text-xs font-semibold truncate">Auto-Save Media</span>
            <span className={`text-xs font-semibold shrink-0 ${config.autoSaveMedia ? 'text-[#5FF7CE]' : 'text-slate-500'}`}>
              {config.autoSaveMedia ? 'On' : 'Off'}
            </span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="grid grid-cols-2 sm:inline-grid sm:grid-cols-4 gap-1.5 p-1.5 bg-[#0B1220] border border-slate-800/90 rounded-2xl w-full sm:w-auto">
        {(
          [
            { id: 'all', label: `All (${vaultItems.length})` },
            { id: 'deleted', label: `Deleted (${deletedCount})` },
            { id: 'view_once', label: `View-Once (${viewOnceCount})` },
            { id: 'media', label: `Media (${mediaCount})` },
          ] as Array<{ id: VaultFilter; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap truncate cursor-pointer ${
              filter === tab.id
                ? 'bg-[#5FF7CE] text-[#041418]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Captured Items Feed */}
      <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl overflow-hidden divide-y divide-slate-800/70">
        {filtered.length === 0 ? (
          <div className="p-8 sm:p-10 text-center space-y-2">
            <Archive className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-200">No recovered items yet</p>
            <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
              When someone deletes a WhatsApp message, sends a View-Once photo/voice note, or you reply with{' '}
              <span className="font-mono text-[#5FF7CE]">{config.menuPrefix}save</span> or{' '}
              <span className="font-mono text-[#5FF7CE]">{config.menuPrefix}vv</span>, it appears here automatically.
            </p>
          </div>
        ) : (
          filtered.map((item) => (
            <div key={item.id} className="p-4 sm:p-6 space-y-3.5 min-w-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-sm font-semibold text-white truncate max-w-[200px] sm:max-w-none">
                      {item.contactName}
                    </span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span
                      className={`font-medium inline-flex items-center gap-1 ${
                        item.kind === 'deleted'
                          ? 'text-amber-300'
                          : item.kind === 'view_once'
                            ? 'text-[#5FF7CE]'
                            : 'text-sky-300'
                      }`}
                    >
                      {item.kind === 'view_once' && <Eye className="w-3.5 h-3.5" />}
                      {item.mediaType === 'image' && <ImageIcon className="w-3.5 h-3.5" />}
                      {item.mediaType === 'video' && <Video className="w-3.5 h-3.5" />}
                      {item.mediaType === 'audio' && <Mic className="w-3.5 h-3.5" />}
                      {kindLabel(item.kind)}
                    </span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="text-slate-400 tabular-nums">
                      {formatTimestamp(item.timestamp)}
                    </span>
                    {item.fileSize ? (
                      <>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span className="text-slate-400 tabular-nums">
                          {formatBytes(item.fileSize)}
                        </span>
                      </>
                    ) : null}
                  </div>
                  {item.phone && (
                    <p className="text-xs font-mono text-slate-400">+{item.phone}</p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onDeleteItem(item)}
                  aria-label={`Remove ${item.contactName} vault item`}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-400 hover:bg-slate-800/70 transition-colors shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {(item.textContent || item.caption) && (
                <div className="p-3.5 rounded-xl bg-[#060A13] border border-slate-800/80 text-sm text-slate-100 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {item.textContent || item.caption}
                </div>
              )}

              {item.mediaId && (
                <div className="space-y-2.5">
                  <VaultMediaPreview
                    mediaId={item.mediaId}
                    mediaType={item.mediaType}
                    mimeType={item.mimeType}
                    contactName={item.contactName}
                  />

                  {onPostToStatus && (item.mediaType === 'image' || item.mediaType === 'video') && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled={!waConnected || postingId === item.id}
                        onClick={() => void handlePostVaultItem(item)}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#5FF7CE]/15 hover:bg-[#5FF7CE]/25 border border-[#5FF7CE]/40 disabled:opacity-50 text-xs font-semibold text-[#5FF7CE] transition-colors cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {postingId === item.id
                          ? 'Posting to Status...'
                          : !waConnected
                            ? 'Link WhatsApp to Post Status'
                            : 'Post to Status'}
                      </button>

                      {statusFeedbackById[item.id] && (
                        <p
                          className={`text-xs ${
                            statusFeedbackById[item.id].type === 'ok'
                              ? 'text-emerald-300'
                              : 'text-red-300'
                          }`}
                        >
                          {statusFeedbackById[item.id].text}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* System Backup & Config Restore */}
      {(onDownloadBackup || onRestoreBackup) && (
        <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                <DatabaseBackup className="w-5 h-5 text-[#5FF7CE]" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-white">
                  System Backup &amp; Config Restore
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  Export or restore all bot settings, aliases, contacts, group rules, keyword rules, schedules, and game leaderboard as JSON. Secrets &amp; WhatsApp session keys are never exported.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {onDownloadBackup && (
                <button
                  type="button"
                  onClick={() => void handleDownloadBackupClick()}
                  disabled={backingUp}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#5FF7CE] hover:bg-[#47E4BA] disabled:opacity-50 text-[#041418] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {backingUp ? 'Exporting...' : 'Download JSON Backup'}
                </button>
              )}
              {onRestoreBackup && (
                <>
                  <button
                    type="button"
                    onClick={() => backupInputRef.current?.click()}
                    disabled={restoring}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#5FF7CE]" />
                    {restoring ? 'Restoring...' : 'Restore from JSON'}
                  </button>
                  <input
                    ref={backupInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={handleBackupFileChange}
                    className="hidden"
                  />
                </>
              )}
            </div>
          </div>

          {backupNotice && (
            <div
              className={`px-3.5 py-2.5 rounded-xl text-xs border ${
                backupNotice.type === 'ok'
                  ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-200'
                  : 'bg-red-950/50 border-red-800/60 text-red-200'
              }`}
            >
              {backupNotice.text}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
