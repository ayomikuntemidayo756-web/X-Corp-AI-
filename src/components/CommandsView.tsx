import React, { useMemo, useState } from 'react';
import {
  Film,
  Play,
  Search,
  Terminal,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Sliders,
  Edit3,
  Trash2,
  Plus,
} from 'lucide-react';
import type {
  AnalyticsSnapshot,
  BotAdvancedConfig,
  BotConfig,
  BotTelemetryStats,
  CommandPermission,
  GifProvider,
  MenuCommandMeta,
} from '../types/bot';

export interface GifTestResult {
  ok: boolean;
  tag: string;
  providerRequested: string;
  providerUsed: string;
  ffmpegInstalled: boolean;
  byteSize: number;
  width: number;
  height: number;
  seconds: number;
  hasThumbnail: boolean;
  previewDataUrl?: string;
  error?: string;
}

interface CommandsViewProps {
  config: BotConfig;
  advancedConfig: BotAdvancedConfig;
  menuCommands: MenuCommandMeta[];
  telemetry?: BotTelemetryStats;
  waConnected: boolean;
  onUpdateConfig: (patch: Partial<BotConfig>) => Promise<void>;
  onUpdateAdvancedConfig: (patch: Partial<BotAdvancedConfig>) => Promise<void>;
  onTestGif: (params: {
    tag: string;
    provider: GifProvider;
    sendToSelf: boolean;
  }) => Promise<GifTestResult>;
  onFetchAnalytics?: () => Promise<AnalyticsSnapshot>;
}

const ORDERED_CATEGORIES = [
  'All',
  'AI COMMANDS',
  'AUTOMATION',
  'REACTIONS',
  'FUN ARENA',
  'GAMES',
  'MEDIA',
  'UTILITIES',
  'GROUP MANAGEMENT',
  'ADMINISTRATION',
  'SETTINGS',
];

const REACTION_TEST_TAGS = [
  'hug',
  'pat',
  'poke',
  'dance',
  'cry',
  'wave',
  'highfive',
  'facepalm',
  'happy',
  'sad',
  'laugh',
  'shy',
  'clap',
  'smile',
  'wink',
  'slap',
  'cheer',
  'salute',
  'kiss',
  'cuddle',
  'blush',
  'punch',
  'shrug',
  'thumbsup',
  'bye',
  'gif',
];

const GIF_PROVIDER_OPTIONS: Array<{ value: GifProvider; label: string }> = [
  { value: 'auto', label: 'Auto (Giphy Primary + Fallbacks)' },
  { value: 'giphy', label: 'Giphy (Connected)' },
  { value: 'otakugifs', label: 'OtakuGIFs (No Key Required)' },
  { value: 'waifu', label: 'Waifu.pics (No Key Required)' },
  { value: 'tenor', label: 'Tenor API (Server Key)' },
];

export default function CommandsView({
  config,
  advancedConfig,
  menuCommands,
  telemetry,
  waConnected,
  onUpdateConfig,
  onUpdateAdvancedConfig,
  onTestGif,
  onFetchAnalytics,
}: CommandsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');

  // Usage Analytics, Aliases & Custom Descriptions
  const [commandUsage, setCommandUsage] = useState<Record<string, number>>({});
  const [newAliasName, setNewAliasName] = useState('');
  const [newAliasTarget, setNewAliasTarget] = useState('menu');
  const [editingDescCmd, setEditingDescCmd] = useState<string | null>(null);
  const [editingDescValue, setEditingDescValue] = useState('');

  React.useEffect(() => {
    if (!onFetchAnalytics) return;
    onFetchAnalytics()
      .then((snap) => {
        if (snap?.commandUsage) setCommandUsage(snap.commandUsage);
      })
      .catch(() => undefined);
  }, [onFetchAnalytics]);

  // GIF Tester state
  const [testTag, setTestTag] = useState('hug');
  const [testProvider, setTestProvider] = useState<GifProvider>(config.gifProvider ?? 'auto');
  const [sendTestToSelf, setSendTestToSelf] = useState(false);
  const [testingGif, setTestingGif] = useState(false);
  const [gifTestResult, setGifTestResult] = useState<GifTestResult | null>(null);
  const [gifTestError, setGifTestError] = useState<string | null>(null);

  const reactionsEnabled = config.reactionsEnabled ?? true;
  const reactionPrefix = config.reactionPrefix || '.';
  const menuPrefix = config.menuPrefix || '!';

  const disabledCommandsSet = useMemo(
    () => new Set(advancedConfig.disabledCommands.map((c) => c.toLowerCase())),
    [advancedConfig.disabledCommands]
  );
  const disabledReactionsSet = useMemo(
    () => new Set(advancedConfig.disabledReactions.map((r) => r.toLowerCase())),
    [advancedConfig.disabledReactions]
  );

  const availableCategories = useMemo(() => {
    const present = new Set(menuCommands.map((m) => m.category));
    return ORDERED_CATEGORIES.filter((cat) => cat === 'All' || present.has(cat));
  }, [menuCommands]);

  const filteredCommands = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuCommands.filter((cmd) => {
      if (selectedCategory !== 'All' && cmd.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        cmd.command.toLowerCase().includes(q) ||
        cmd.description.toLowerCase().includes(q) ||
        cmd.category.toLowerCase().includes(q) ||
        (cmd.usage ?? '').toLowerCase().includes(q)
      );
    });
  }, [menuCommands, searchQuery, selectedCategory]);

  async function handleToggleCommand(cmd: MenuCommandMeta) {
    const key = cmd.command.toLowerCase();
    if (cmd.isReaction) {
      const next = new Set(disabledReactionsSet);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      await onUpdateAdvancedConfig({ disabledReactions: Array.from(next) });
      return;
    }
    const next = new Set(disabledCommandsSet);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    await onUpdateAdvancedConfig({ disabledCommands: Array.from(next) });
  }

  async function handleChangePermission(command: string, perm: CommandPermission) {
    await onUpdateAdvancedConfig({
      commandPermissions: {
        ...advancedConfig.commandPermissions,
        [command.toLowerCase()]: perm,
      },
    });
  }

  async function handleAddAlias(e: React.FormEvent) {
    e.preventDefault();
    const cleanAlias = newAliasName.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const cleanTarget = newAliasTarget.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!cleanAlias || !cleanTarget || cleanAlias === cleanTarget) return;
    await onUpdateAdvancedConfig({
      commandAliases: {
        ...(advancedConfig.commandAliases ?? {}),
        [cleanAlias]: cleanTarget,
      },
    });
    setNewAliasName('');
  }

  async function handleDeleteAlias(alias: string) {
    const next = { ...(advancedConfig.commandAliases ?? {}) };
    delete next[alias];
    await onUpdateAdvancedConfig({ commandAliases: next });
  }

  async function handleSaveCustomDesc(command: string) {
    const key = command.toLowerCase();
    const next = { ...(advancedConfig.customCommandDescriptions ?? {}) };
    const clean = editingDescValue.trim();
    if (clean) next[key] = clean;
    else delete next[key];
    await onUpdateAdvancedConfig({ customCommandDescriptions: next });
    setEditingDescCmd(null);
  }

  async function handleRunGifTest(e: React.FormEvent) {
    e.preventDefault();
    if (testingGif) return;
    setTestingGif(true);
    setGifTestError(null);
    try {
      const result = await onTestGif({
        tag: testTag,
        provider: testProvider,
        sendToSelf: waConnected && sendTestToSelf,
      });
      setGifTestResult(result);
      if (!result.ok && result.error) {
        setGifTestError(result.error);
      }
    } catch (err) {
      setGifTestError(err instanceof Error ? err.message : 'GIF diagnostic test failed.');
    } finally {
      setTestingGif(false);
    }
  }

  const enabledCommandsCount = menuCommands.filter((cmd) =>
    cmd.isReaction
      ? !disabledReactionsSet.has(cmd.command.toLowerCase())
      : !disabledCommandsSet.has(cmd.command.toLowerCase())
  ).length;

  return (
    <div className="space-y-6 min-w-0">
      {/* Reaction GIF Engine & Live Diagnostic Tester */}
      <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#6EF7D2]/12 border border-[#6EF7D2]/30 flex items-center justify-center shrink-0">
              <Film className="w-5 h-5 text-[#6EF7D2]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white">
                Animated Reaction GIF Engine
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Converts animated GIFs into WhatsApp-native H.264 MP4 (<span className="font-mono text-slate-300">gifPlayback</span>) with JPEG thumbnails and persistent disk caching.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onUpdateConfig({ reactionsEnabled: !reactionsEnabled })}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              reactionsEnabled
                ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            {reactionsEnabled ? 'Reactions Active' : 'Reactions Off'}
          </button>
        </div>

        {/* Configuration Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-2 border-t border-slate-800/80">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Reaction Prefix
            </label>
            <select
              value={reactionPrefix}
              onChange={(e) => onUpdateConfig({ reactionPrefix: e.target.value })}
              className="w-full min-h-[42px] px-3 py-2 text-xs font-mono bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#6EF7D2]"
            >
              <option value=".">Dot (e.g. .hug)</option>
              <option value="!">Bang (e.g. !hug)</option>
              <option value="/">Slash (e.g. /hug)</option>
              <option value="#">Hash (e.g. #hug)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Primary GIF Provider
            </label>
            <select
              value={config.gifProvider ?? 'auto'}
              onChange={(e) => {
                const next = e.target.value as GifProvider;
                setTestProvider(next);
                void onUpdateConfig({ gifProvider: next });
              }}
              className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#6EF7D2]"
            >
              {GIF_PROVIDER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              General Command Prefix
            </label>
            <select
              value={menuPrefix}
              onChange={(e) => onUpdateConfig({ menuPrefix: e.target.value })}
              className="w-full min-h-[42px] px-3 py-2 text-xs font-mono bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#6EF7D2]"
            >
              <option value="!">Bang (!menu)</option>
              <option value=".">Dot (.menu)</option>
              <option value="/">Slash (/menu)</option>
              <option value="#">Hash (#menu)</option>
            </select>
          </div>

          <div className="rounded-xl bg-[#080D18] border border-slate-800 p-3 flex flex-col justify-center">
            <p className="text-[11px] font-medium text-slate-400">Server Provider Keys</p>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1 text-xs font-mono">
              <span className={telemetry?.providerKeys?.gemini ? 'text-emerald-300' : 'text-amber-300'}>
                Gemini: {telemetry?.providerKeys?.gemini ? 'Ready' : 'Missing'}
              </span>
              <span className="text-slate-600">·</span>
              <span className={telemetry?.providerKeys?.tenor ? 'text-emerald-300' : 'text-slate-400'}>
                Tenor: {telemetry?.providerKeys?.tenor ? 'Set' : 'Public Fallback'}
              </span>
              <span className="text-slate-600">·</span>
              <span className="text-emerald-300">
                Giphy: {telemetry?.providerKeys?.giphy ? 'API Key Ready' : 'Connected (Public)'}
              </span>
            </div>
          </div>
        </div>

        {/* Live GIF Diagnostic Tester */}
        <form
          onSubmit={handleRunGifTest}
          className="rounded-xl bg-[#080D18] border border-slate-800/90 p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Live Reaction GIF Tester</h3>
              <p className="text-xs text-slate-400">
                Verify real MP4 playback, FFmpeg transcoding, dimensions, thumbnail, and optional WhatsApp delivery.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Reaction Command</label>
              <select
                value={testTag}
                onChange={(e) => setTestTag(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 text-xs font-mono bg-[#0E1626] border border-slate-800 rounded-xl text-white focus:outline-none focus:border-[#6EF7D2]"
              >
                {REACTION_TEST_TAGS.map((tag) => (
                  <option key={tag} value={tag}>
                    {reactionPrefix}{tag}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Test Provider</label>
              <select
                value={testProvider}
                onChange={(e) => setTestProvider(e.target.value as GifProvider)}
                className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#0E1626] border border-slate-800 rounded-xl text-white focus:outline-none focus:border-[#6EF7D2]"
              >
                {GIF_PROVIDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={testingGif}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#6EF7D2] hover:bg-[#57e5bf] disabled:opacity-50 text-[#07131C] text-xs font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{testingGif ? 'Transcoding MP4...' : 'Run Live GIF Test'}</span>
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              disabled={!waConnected}
              checked={waConnected && sendTestToSelf}
              onChange={(e) => setSendTestToSelf(e.target.checked)}
              className="w-4 h-4 accent-[#6EF7D2] rounded"
            />
            <span>
              Also send this animated GIF live to my WhatsApp Saved Chat
              {!waConnected ? ' (Link WhatsApp first)' : ''}
            </span>
          </label>

          {gifTestError && (
            <div className="p-3 rounded-xl bg-red-950/50 border border-red-800/70 flex items-center gap-2 text-xs text-red-200">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{gifTestError}</span>
            </div>
          )}

          {gifTestResult && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-3 border-t border-slate-800/80 items-center">
              <div className="md:col-span-5 flex justify-center bg-black/50 rounded-xl border border-slate-800 p-2">
                {gifTestResult.previewDataUrl ? (
                  <video
                    src={gifTestResult.previewDataUrl}
                    autoPlay
                    loop
                    muted
                    playsInline
                    controls
                    className="max-h-48 rounded-lg w-auto max-w-full"
                  />
                ) : (
                  <div className="h-32 flex items-center justify-center text-xs text-slate-400">
                    No MP4 preview returned
                  </div>
                )}
              </div>

              <div className="md:col-span-7 space-y-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-white">
                  {gifTestResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-red-400" />
                  )}
                  <span>
                    {gifTestResult.ok
                      ? `MP4 Animated Media Verified (${reactionPrefix}${gifTestResult.tag})`
                      : `GIF Test Failed (${reactionPrefix}${gifTestResult.tag})`}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 font-mono tabular-nums text-[11px]">
                  <div className="p-2 rounded-lg bg-[#0E1626] border border-slate-800">
                    <span className="text-slate-400 block">Provider Used</span>
                    <span className="text-[#6EF7D2] font-semibold">{gifTestResult.providerUsed}</span>
                  </div>
                  <div className="p-2 rounded-lg bg-[#0E1626] border border-slate-800">
                    <span className="text-slate-400 block">Resolution</span>
                    <span className="text-slate-100">
                      {gifTestResult.width}×{gifTestResult.height}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-[#0E1626] border border-slate-800">
                    <span className="text-slate-400 block">Size / Length</span>
                    <span className="text-slate-100">
                      {Math.round(gifTestResult.byteSize / 1024)} KB · {gifTestResult.seconds}s
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-[#0E1626] border border-slate-800">
                    <span className="text-slate-400 block">FFmpeg Engine</span>
                    <span className={gifTestResult.ffmpegInstalled ? 'text-emerald-300' : 'text-amber-300'}>
                      {gifTestResult.ffmpegInstalled ? 'Installed' : 'Passthrough'}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-[#0E1626] border border-slate-800">
                    <span className="text-slate-400 block">JPEG Thumb</span>
                    <span className={gifTestResult.hasThumbnail ? 'text-emerald-300' : 'text-slate-400'}>
                      {gifTestResult.hasThumbnail ? 'Generated' : 'None'}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-[#0E1626] border border-slate-800">
                    <span className="text-slate-400 block">WhatsApp Flag</span>
                    <span className="text-slate-100">gifPlayback</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </form>
      </div>

      {/* 10-Category Command Manager */}
      <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
              <Terminal className="w-5 h-5 text-[#6EF7D2]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white">
                WhatsApp Command Manager
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                {enabledCommandsCount} of {menuCommands.length} commands active across 10 categories. Toggle individual commands or restrict access to Admins / Owner.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onUpdateConfig({ menuEnabled: !config.menuEnabled })}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                config.menuEnabled
                  ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              Menu: {config.menuEnabled ? 'On' : 'Off'}
            </button>
          </div>
        </div>

        {/* Search + Category Filter Bar */}
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search commands (e.g. hug, ttt, call, sticker, anti-link, weather)..."
              className="w-full min-h-[42px] pl-10 pr-4 py-2 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {availableCategories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-[#6EF7D2] text-[#07131C] border-[#6EF7D2]'
                    : 'bg-[#080D18] text-slate-300 border-slate-800 hover:border-slate-700'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Commands List */}
        {filteredCommands.length === 0 ? (
          <div className="p-8 text-center rounded-xl bg-[#080D18] border border-slate-800">
            <Sliders className="w-6 h-6 text-slate-500 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-200">
              {menuCommands.length === 0
                ? 'Loading bot command catalog from server...'
                : 'No commands match your search'}
            </p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedCategory('All');
                }}
                className="mt-2 text-xs font-semibold text-[#6EF7D2] hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80 border border-slate-800/80 rounded-xl bg-[#080D18] overflow-hidden">
            {filteredCommands.map((cmd) => {
              const key = cmd.command.toLowerCase();
              const isDisabled = cmd.isReaction
                ? disabledReactionsSet.has(key)
                : disabledCommandsSet.has(key);
              const cmdPrefix = cmd.isReaction ? reactionPrefix : menuPrefix;
              const currentPerm: CommandPermission =
                advancedConfig.commandPermissions[key] ?? cmd.defaultPermission ?? 'everyone';
              const usedCount = commandUsage[key] ?? 0;
              const customDesc = advancedConfig.customCommandDescriptions?.[key];
              const aliasesForCmd = Object.entries(advancedConfig.commandAliases ?? {})
                .filter(([, target]) => target.toLowerCase() === key)
                .map(([alias]) => alias);

              return (
                <div
                  key={`${cmd.category}-${cmd.command}`}
                  className="p-3.5 sm:px-5 sm:py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0 hover:bg-slate-900/40 transition-colors"
                >
                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono text-sm font-semibold text-[#6EF7D2]">
                        {cmdPrefix}
                        {cmd.command}
                      </span>
                      {aliasesForCmd.length > 0 && (
                        <span className="text-[11px] font-mono text-slate-400">
                          ({aliasesForCmd.map((a) => `${cmdPrefix}${a}`).join(', ')})
                        </span>
                      )}
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="text-slate-400 font-medium">{cmd.category}</span>
                      {usedCount > 0 && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="font-mono text-emerald-300 tabular-nums">
                            {usedCount} runs
                          </span>
                        </>
                      )}
                      {cmd.usage && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="font-mono text-slate-400 truncate max-w-xs">
                            {cmd.usage}
                          </span>
                        </>
                      )}
                    </div>
                    {editingDescCmd === key ? (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={editingDescValue}
                          onChange={(e) => setEditingDescValue(e.target.value)}
                          placeholder={cmd.description}
                          className="flex-1 min-w-[200px] min-h-[34px] px-2.5 py-1 rounded-lg bg-[#0E1626] border border-[#6EF7D2]/50 text-xs text-white"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveCustomDesc(cmd.command)}
                          className="min-h-[34px] px-3 py-1 rounded-lg bg-[#6EF7D2] text-[#07131C] text-xs font-semibold cursor-pointer"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingDescCmd(null)}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-800 text-xs text-slate-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {customDesc || cmd.description}
                        {customDesc && (
                          <span className="ml-2 text-[10px] font-mono text-[#6EF7D2]">(custom)</span>
                        )}
                      </p>
                    )}
                    {cmd.example && (
                      <p className="text-[11px] font-mono text-slate-500">
                        Example: {cmdPrefix}
                        {cmd.example.replace(/^[.!#/]/, '')}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingDescCmd(key);
                        setEditingDescValue(customDesc || cmd.description);
                      }}
                      title="Edit command description"
                      aria-label={`Edit description for ${cmd.command}`}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-[#0E1626] border border-slate-700 text-slate-300 hover:text-[#6EF7D2] cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>

                    <select
                      aria-label={`Permission for ${cmd.command}`}
                      value={currentPerm}
                      onChange={(e) =>
                        handleChangePermission(cmd.command, e.target.value as CommandPermission)
                      }
                      className="min-h-[38px] px-2.5 py-1 rounded-lg bg-[#0E1626] border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-[#6EF7D2]"
                    >
                      <option value="everyone">Everyone</option>
                      <option value="admin">Group Admins</option>
                      <option value="owner">Owner Only</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => handleToggleCommand(cmd)}
                      className={`min-h-[38px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                        !isDisabled
                          ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      {!isDisabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Custom Command Aliases Card */}
      <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-white">Custom Command Aliases</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Create shortcuts (e.g. <span className="font-mono text-[#6EF7D2]">{menuPrefix}h</span> →{' '}
            <span className="font-mono text-slate-200">hug</span> or{' '}
            <span className="font-mono text-[#6EF7D2]">{menuPrefix}lb</span> →{' '}
            <span className="font-mono text-slate-200">leaderboard</span>).
          </p>
        </div>

        <form onSubmit={handleAddAlias} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Shortcut Alias</label>
            <input
              type="text"
              value={newAliasName}
              onChange={(e) => setNewAliasName(e.target.value)}
              placeholder="e.g. q, sc, h"
              className="w-full min-h-[40px] px-3 py-1.5 text-xs font-mono bg-[#080D18] border border-slate-800 rounded-xl text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Maps To Command</label>
            <select
              value={newAliasTarget}
              onChange={(e) => setNewAliasTarget(e.target.value)}
              className="w-full min-h-[40px] px-3 py-1.5 text-xs font-mono bg-[#080D18] border border-slate-800 rounded-xl text-slate-100"
            >
              {menuCommands.map((cmd) => (
                <option key={`al-${cmd.category}-${cmd.command}`} value={cmd.command}>
                  {cmd.command} ({cmd.category})
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#6EF7D2] hover:bg-[#57e5bf] text-[#07131C] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Alias
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {Object.entries(advancedConfig.commandAliases ?? {}).map(([alias, target]) => (
            <div
              key={alias}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#080D18] border border-slate-800 text-xs font-mono"
            >
              <span className="text-[#6EF7D2]">{alias}</span>
              <span className="text-slate-500">→</span>
              <span className="text-slate-200">{target}</span>
              <button
                type="button"
                onClick={() => void handleDeleteAlias(alias)}
                aria-label={`Remove alias ${alias}`}
                className="text-slate-400 hover:text-red-400 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Quick Cheat-Sheet Note */}
      <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-5 flex items-start gap-3">
        <Sparkles className="w-4 h-4 text-[#6EF7D2] shrink-0 mt-0.5" />
        <p className="text-xs text-slate-300 leading-relaxed">
          Tip: You can reply directly to any friend&apos;s message in WhatsApp with{' '}
          <span className="font-mono text-[#6EF7D2]">{reactionPrefix}hug</span>,{' '}
          <span className="font-mono text-[#6EF7D2]">{reactionPrefix}pat</span>, or{' '}
          <span className="font-mono text-[#6EF7D2]">{reactionPrefix}highfive</span> to target them automatically, or start chat-isolated games like{' '}
          <span className="font-mono text-[#6EF7D2]">{menuPrefix}ttt</span> and{' '}
          <span className="font-mono text-[#6EF7D2]">{menuPrefix}wordle</span> that stay inside the active chat.
        </p>
      </div>
    </div>
  );
}
