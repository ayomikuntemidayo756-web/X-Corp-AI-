import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  PauseCircle,
  ShieldAlert,
  KeyRound,
  RefreshCw,
  PhoneCall,
  Cpu,
} from 'lucide-react';
import type { CapabilityAuditItem, CapabilityClassification } from '../types/bot';

interface CapabilitiesViewProps {
  onFetchCapabilities: () => Promise<{
    capabilities: CapabilityAuditItem[];
    ffmpegInstalled: boolean;
  }>;
  onToggleCapability: (toggleKey: string, enabled: boolean) => Promise<void>;
}

const CLASSIFICATION_LABELS: Record<CapabilityClassification | 'all', string> = {
  all: 'All Capabilities',
  enabled: 'Enabled',
  available: 'Available',
  disabled: 'Disabled',
  requires_permissions: 'Needs Permissions',
  requires_external_api: 'Needs API Key',
  unsupported: 'Protocol Limit',
};

function renderStatusMeta(classification: CapabilityClassification) {
  switch (classification) {
    case 'enabled':
      return {
        label: 'Enabled',
        color: 'text-emerald-300',
        Icon: CheckCircle2,
      };
    case 'available':
      return {
        label: 'Available',
        color: 'text-[#6EF7D2]',
        Icon: CheckCircle2,
      };
    case 'disabled':
      return {
        label: 'Disabled',
        color: 'text-slate-400',
        Icon: PauseCircle,
      };
    case 'requires_permissions':
      return {
        label: 'Requires Permission',
        color: 'text-amber-300',
        Icon: ShieldAlert,
      };
    case 'requires_external_api':
      return {
        label: 'Requires Server API Key',
        color: 'text-sky-300',
        Icon: KeyRound,
      };
    case 'unsupported':
    default:
      return {
        label: 'Unsupported by WhatsApp Web',
        color: 'text-red-300',
        Icon: XCircle,
      };
  }
}

export default function CapabilitiesView({
  onFetchCapabilities,
  onToggleCapability,
}: CapabilitiesViewProps) {
  const [capabilities, setCapabilities] = useState<CapabilityAuditItem[]>([]);
  const [ffmpegInstalled, setFfmpegInstalled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CapabilityClassification | 'all'>('all');
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  const loadCapabilities = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await onFetchCapabilities();
      setCapabilities(data.capabilities);
      setFfmpegInstalled(data.ffmpegInstalled);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to audit bot capabilities.');
    } finally {
      setLoading(false);
    }
  }, [onFetchCapabilities]);

  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  async function handleToggle(item: CapabilityAuditItem) {
    if (!item.controllable || !item.toggleKey || togglingKey) return;
    setTogglingKey(item.toggleKey);
    try {
      await onToggleCapability(item.toggleKey, !item.enabled);
      await loadCapabilities();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update capability.');
    } finally {
      setTogglingKey(null);
    }
  }

  const filtered = capabilities.filter((c) =>
    filter === 'all' ? true : c.classification === filter
  );

  return (
    <div className="space-y-6 min-w-0">
      {/* Header & Engine Readiness */}
      <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#6EF7D2]/12 border border-[#6EF7D2]/30 flex items-center justify-center shrink-0">
              <Cpu className="w-5 h-5 text-[#6EF7D2]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white">Capability & Protocol Audit</h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Real-time classification of every X-Corp AI feature, media processor, permission requirement, and WhatsApp Web protocol boundary.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadCapabilities()}
            disabled={loading}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Audit
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-slate-800/80">
          <div className="p-3.5 rounded-xl bg-[#080D18] border border-slate-800 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white">FFmpeg Media Engine</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Handles MP4 GIF conversion, H.264 status video transcoding & thumbnails
              </p>
            </div>
            <span
              className={`text-xs font-semibold shrink-0 ${
                ffmpegInstalled ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {ffmpegInstalled ? 'Installed' : 'Not Found'}
            </span>
          </div>

          <div className="p-3.5 rounded-xl bg-[#080D18] border border-slate-800 flex items-start gap-3">
            <PhoneCall className="w-4 h-4 text-[#6EF7D2] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white">
                WhatsApp Call Commands (.call & .video)
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                Voice & video calls run as WhatsApp bot commands only—requiring explicit{' '}
                <span className="font-mono text-slate-200">.confirmcall</span> confirmation. Live call links work via WhatsApp Web; direct silent WebRTC dial-out is honestly reported as unsupported.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(CLASSIFICATION_LABELS) as Array<CapabilityClassification | 'all'>).map(
          (key) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === key
                  ? 'bg-[#6EF7D2] text-[#07131C] border-[#6EF7D2]'
                  : 'bg-[#0E1626] text-slate-300 border-slate-800 hover:border-slate-700'
              }`}
            >
              {CLASSIFICATION_LABELS[key]}
            </button>
          )
        )}
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-950/60 border border-red-800/70 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* Capability Rows */}
      <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl overflow-hidden divide-y divide-slate-800/80">
        {loading && capabilities.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            Auditing live bot capabilities...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            No capabilities match the selected filter.
          </div>
        ) : (
          filtered.map((item) => {
            const meta = renderStatusMeta(item.classification);
            const StatusIcon = meta.Icon;
            const isToggling = item.toggleKey && togglingKey === item.toggleKey;

            return (
              <div
                key={item.id}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-sm font-semibold text-white">{item.name}</span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="text-slate-400">{item.category}</span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className={`inline-flex items-center gap-1 font-medium ${meta.color}`}>
                      <StatusIcon className="w-3.5 h-3.5 shrink-0" />
                      {meta.label}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{item.description}</p>
                  {item.note && (
                    <p className="text-[11px] text-slate-400">{item.note}</p>
                  )}
                </div>

                {item.controllable && item.toggleKey && (
                  <button
                    type="button"
                    disabled={Boolean(isToggling)}
                    onClick={() => void handleToggle(item)}
                    className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      item.enabled
                        ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {isToggling ? 'Updating...' : item.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
