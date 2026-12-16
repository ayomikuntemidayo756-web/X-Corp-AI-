import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Home,
  SlidersHorizontal,
  Link2,
  Power,
  AlertTriangle,
  LogOut,
  Archive,
  Terminal,
  Cpu,
} from 'lucide-react';
import { auth, testConnection } from './lib/firebase';
import { readApiJson } from './lib/api';
import {
  addContactDoc,
  addRuleDoc,
  clearAllLogs,
  clearVaultDocs,
  createDefaultAdvancedConfig,
  createDefaultBotConfig,
  deleteContactDoc,
  deleteGroupConfigDoc,
  deleteRuleDoc,
  deleteVaultItemDoc,
  ensureUserDocuments,
  persistVaultItems,
  persistWhatsAppEvents,
  saveAdvancedConfig,
  saveBotConfig,
  subscribeUserBotData,
  toggleRuleDoc,
  updateContactDoc,
  updateGroupConfigDoc,
  upsertGroupConfigDoc,
} from './lib/firestoreStore';
import type {
  ActivityLogEntry,
  AnalyticsSnapshot,
  ApprovedContact,
  AuditEventEntry,
  BotAdvancedConfig,
  BotConfig,
  BotTelemetryStats,
  CapabilityAuditItem,
  ChatMessage,
  ConversationThread,
  GifProvider,
  GroupConfig,
  PendingWhatsAppEvent,
  PersonalityStyle,
  PostWhatsAppStatusPayload,
  ReplyRule,
  ScheduledTask,
  SendGroupReplyPayload,
  VaultItem,
  WhatsAppGroupInfo,
  WhatsAppLinkStatus,
  WhatsAppStatusPrivacy,
} from './types/bot';
import AuthGate from './components/AuthGate';
import HomeView from './components/HomeView';
import VaultView from './components/VaultView';
import RulesView from './components/RulesView';
import CommandsView, { type GifTestResult } from './components/CommandsView';
import CapabilitiesView from './components/CapabilitiesView';
import ConnectView from './components/ConnectView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';

type TabKey = 'home' | 'rules' | 'commands' | 'capabilities' | 'vault' | 'connect';

const NAV_TABS: Array<{
  key: TabKey;
  label: string;
  desktopLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'home', label: 'Dashboard', desktopLabel: 'Dashboard', icon: Home },
  { key: 'rules', label: 'Automation', desktopLabel: 'Automation Studio', icon: SlidersHorizontal },
  { key: 'commands', label: 'Commands', desktopLabel: 'Commands & GIFs', icon: Terminal },
  { key: 'capabilities', label: 'Audit', desktopLabel: 'Capability Centre', icon: Cpu },
  { key: 'vault', label: 'Vault', desktopLabel: 'Recovery Vault', icon: Archive },
  { key: 'connect', label: 'Settings', desktopLabel: 'Settings & Link', icon: Link2 },
];

const INITIAL_WA_STATUS: WhatsAppLinkStatus = {
  status: 'disconnected',
  pairingCode: null,
  phoneNumber: null,
  accountName: null,
  errorMessage: null,
  menuCommands: [],
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [activeTab, setActiveTab] = useState<TabKey>('home');

  const [config, setConfig] = useState<BotConfig>(createDefaultBotConfig);
  const [advancedConfig, setAdvancedConfig] = useState<BotAdvancedConfig>(
    createDefaultAdvancedConfig
  );
  const [contacts, setContacts] = useState<ApprovedContact[]>([]);
  const [groupConfigs, setGroupConfigs] = useState<GroupConfig[]>([]);
  const [rules, setRules] = useState<ReplyRule[]>([]);
  const [threads, setThreads] = useState<Record<string, ConversationThread>>({});
  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [vaultItems, setVaultItems] = useState<VaultItem[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [waStatus, setWaStatus] = useState<WhatsAppLinkStatus>(INITIAL_WA_STATUS);
  const [telemetry, setTelemetry] = useState<BotTelemetryStats | undefined>(undefined);
  const [uptimeFormatted, setUptimeFormatted] = useState<string>('0m');
  const [activeGamesCount, setActiveGamesCount] = useState<number>(0);

  const threadsRef = useRef<Record<string, ConversationThread>>({});
  threadsRef.current = threads;
  const configRef = useRef<BotConfig>(config);
  configRef.current = config;

  // 1. Firebase Auth state listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setConfig(createDefaultBotConfig());
        setAdvancedConfig(createDefaultAdvancedConfig());
        setContacts([]);
        setGroupConfigs([]);
        setRules([]);
        setThreads({});
        setLogs([]);
        setVaultItems([]);
        setWaStatus(INITIAL_WA_STATUS);
        setTelemetry(undefined);
        setLoadError(null);
        setDataLoading(false);
      }
    });
    return () => unsub();
  }, []);

  // 2. Ensure user Firestore docs & subscribe to real-time data
  useEffect(() => {
    if (!user) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;

    setDataLoading(true);
    setLoadError(null);
    void testConnection();

    ensureUserDocuments(
      user.uid,
      user.email ?? `${user.uid}@user.local`,
      user.displayName ?? (user.email?.split('@')[0] || 'User')
    )
      .then(() => {
        if (!active) return;
        unsubscribe = subscribeUserBotData(user.uid, {
          onConfig: (next) => {
            setConfig(next);
            setDataLoading(false);
          },
          onAdvancedConfig: (nextAdv) => setAdvancedConfig(nextAdv),
          onContacts: (next) => setContacts(next),
          onGroups: (nextGroups) => setGroupConfigs(nextGroups),
          onRules: (next) => setRules(next),
          onThreads: (next) => setThreads(next),
          onLogs: (next) => setLogs(next),
          onVault: (next) => setVaultItems(next),
          onError: (err) => {
            setLoadError(err.message);
            setDataLoading(false);
          },
        });
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to initialize account storage.');
        setDataLoading(false);
      });

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, [user]);

  const getAuthHeaders = useCallback(async (forceRefresh = false) => {
    const current = auth.currentUser;
    if (!current) {
      throw new Error('Please sign in first.');
    }
    const token = await current.getIdToken(forceRefresh);
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
  }, []);

  // 3. Sync Firestore config/advancedConfig/contacts/groupConfigs/rules/memory into backend runtime
  useEffect(() => {
    if (!user || dataLoading) return;

    const timer = setTimeout(async () => {
      try {
        const headers = await getAuthHeaders();
        const memory: Record<string, ChatMessage[]> = {};
        for (const [threadId, thread] of Object.entries(threads)) {
          memory[thread.id || threadId] = thread.messages;
        }
        await fetch('/api/sync-config', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            config,
            advancedConfig,
            contacts,
            groupConfigs,
            rules,
            memory,
          }),
        });
      } catch {
        // Non-fatal background sync
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [user, dataLoading, config, advancedConfig, contacts, groupConfigs, rules, threads, getAuthHeaders]);

  // 4. Poll Linked Device status, live dashboard telemetry & persist incoming WhatsApp events into Firestore
  const pollWhatsAppStatus = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return;
    try {
      let headers = await getAuthHeaders();
      let [statusRes, dashRes] = await Promise.all([
        fetch('/api/wa/status', { headers }),
        fetch('/api/bot/dashboard', { headers }).catch(() => null),
      ]);

      if (statusRes.status === 401) {
        headers = await getAuthHeaders(true);
        [statusRes, dashRes] = await Promise.all([
          fetch('/api/wa/status', { headers }),
          fetch('/api/bot/dashboard', { headers }).catch(() => null),
        ]);
      }

      if (statusRes.ok) {
        const data = await readApiJson<
          WhatsAppLinkStatus & {
            events?: PendingWhatsAppEvent[];
            vaultItems?: VaultItem[];
            configPatch?: Partial<BotConfig>;
          }
        >(statusRes);

        setWaStatus({
          status: data.status,
          pairingCode: data.pairingCode ?? null,
          phoneNumber: data.phoneNumber ?? null,
          accountName: data.accountName ?? null,
          errorMessage: data.errorMessage ?? null,
          menuCommands: Array.isArray(data.menuCommands) ? data.menuCommands : [],
          statusPrivacy: data.statusPrivacy,
          telemetry: data.telemetry,
        });
        if (data.telemetry) setTelemetry(data.telemetry);

        if (data.configPatch && Object.keys(data.configPatch).length > 0) {
          const merged = { ...configRef.current, ...data.configPatch };
          setConfig(merged);
          await saveBotConfig(current.uid, merged);
        }
        if (Array.isArray(data.events) && data.events.length > 0) {
          await persistWhatsAppEvents(current.uid, data.events, threadsRef.current);
        }
        if (Array.isArray(data.vaultItems) && data.vaultItems.length > 0) {
          await persistVaultItems(current.uid, data.vaultItems);
        }
      }

      if (dashRes && dashRes.ok) {
        const dashData = await readApiJson<{
          uptimeFormatted?: string;
          activeGamesCount?: number;
          telemetry?: BotTelemetryStats;
        }>(dashRes);
        if (dashData.uptimeFormatted) setUptimeFormatted(dashData.uptimeFormatted);
        if (typeof dashData.activeGamesCount === 'number') {
          setActiveGamesCount(dashData.activeGamesCount);
        }
        if (dashData.telemetry) setTelemetry(dashData.telemetry);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('permission') || msg.includes('Firestore Error')) {
        setLoadError(
          'Database permission error while saving WhatsApp activity. Check rules or sign in again.'
        );
      }
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    if (!user || dataLoading) return;
    let cancelled = false;
    let inFlight = false;

    const runPoll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        await pollWhatsAppStatus();
      } finally {
        inFlight = false;
      }
    };

    runPoll();
    const timer = setInterval(runPoll, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [user, dataLoading, pollWhatsAppStatus]);

  async function handleUpdateConfig(patch: Partial<BotConfig>) {
    if (!user) return;
    const prev = config;
    const next = { ...config, ...patch };
    setConfig(next);
    try {
      await saveBotConfig(user.uid, next);
      setLoadError(null);
    } catch (err) {
      setConfig(prev);
      setLoadError(
        err instanceof Error ? err.message : 'Unable to save settings change to database.'
      );
    }
  }

  async function handleUpdateAdvancedConfig(patch: Partial<BotAdvancedConfig>) {
    if (!user) return;
    const prev = advancedConfig;
    const next: BotAdvancedConfig = {
      ...advancedConfig,
      ...patch,
      capabilityToggles: {
        ...advancedConfig.capabilityToggles,
        ...(patch.capabilityToggles ?? {}),
      },
      loggingSettings: {
        ...advancedConfig.loggingSettings,
        ...(patch.loggingSettings ?? {}),
      },
      privacySettings: {
        ...advancedConfig.privacySettings,
        ...(patch.privacySettings ?? {}),
      },
      commandPermissions: patch.commandPermissions ?? advancedConfig.commandPermissions,
      commandAliases: patch.commandAliases ?? advancedConfig.commandAliases ?? {},
      customCommandDescriptions:
        patch.customCommandDescriptions ?? advancedConfig.customCommandDescriptions ?? {},
    };
    setAdvancedConfig(next);
    try {
      await saveAdvancedConfig(user.uid, next);
      setLoadError(null);
    } catch (err) {
      setAdvancedConfig(prev);
      setLoadError(
        err instanceof Error ? err.message : 'Unable to save advanced settings to database.'
      );
    }
  }

  async function handleAddContact(data: {
    name: string;
    phone?: string;
    relationship: string;
    customInstruction: string;
    blocked?: boolean;
    personality?: PersonalityStyle | '';
    language?: string;
    replyDelayMs?: number;
    maxWords?: number;
  }) {
    if (!user) return;
    await addContactDoc(user.uid, data);
  }

  async function handleUpdateContact(id: string, patch: Partial<ApprovedContact>) {
    if (!user) return;
    await updateContactDoc(user.uid, id, patch);
  }

  async function handleDeleteContact(id: string) {
    if (!user) return;
    await deleteContactDoc(user.uid, id);
  }

  async function handleUpsertGroupConfig(group: Omit<GroupConfig, 'id'> & { id?: string }) {
    if (!user) return;
    await upsertGroupConfigDoc(user.uid, group);
  }

  async function handleUpdateGroupConfig(id: string, patch: Partial<GroupConfig>) {
    if (!user) return;
    await updateGroupConfigDoc(user.uid, id, patch);
  }

  async function handleDeleteGroupConfig(id: string) {
    if (!user) return;
    await deleteGroupConfigDoc(user.uid, id);
  }

  async function handleCreateRule(rule: Omit<ReplyRule, 'id'>) {
    if (!user) return;
    await addRuleDoc(user.uid, rule);
  }

  async function handleToggleRule(id: string, enabled: boolean) {
    if (!user) return;
    await toggleRuleDoc(user.uid, id, enabled);
  }

  async function handleDeleteRule(id: string) {
    if (!user) return;
    await deleteRuleDoc(user.uid, id);
  }

  async function handleRequestPairingCode(phone: string) {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/wa/pair', {
      method: 'POST',
      headers,
      body: JSON.stringify({ phoneNumber: phone }),
    });
    const data = await readApiJson<{
      status?: WhatsAppLinkStatus['status'];
      pairingCode?: string | null;
      phoneNumber?: string | null;
      error?: string;
    }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Failed to generate pairing code.');
    }
    setWaStatus((prev) => ({
      ...prev,
      status: data.status ?? 'pairing',
      pairingCode: data.pairingCode ?? null,
      phoneNumber: data.phoneNumber ?? phone,
      errorMessage: null,
    }));
  }

  async function handleDisconnectWhatsApp() {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/wa/disconnect', {
      method: 'POST',
      headers,
    });
    if (!res.ok) {
      const payload = await readApiJson<{ error?: string }>(res);
      throw new Error(payload.error || 'Failed to unlink WhatsApp.');
    }
    setWaStatus((prev) => ({
      ...prev,
      status: 'disconnected',
      pairingCode: null,
      phoneNumber: null,
      accountName: null,
      errorMessage: null,
    }));
  }

  async function handleDeleteVaultItem(item: VaultItem) {
    if (!user) return;
    if (item.mediaId) {
      try {
        const headers = await getAuthHeaders();
        await fetch(`/api/wa/media/${encodeURIComponent(item.mediaId)}`, {
          method: 'DELETE',
          headers,
        });
      } catch {
        // Non-fatal
      }
    }
    try {
      await deleteVaultItemDoc(user.uid, item.id);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to delete vault item.');
    }
  }

  async function handleClearVault() {
    if (!user) return;
    const mediaIds = vaultItems
      .map((item) => item.mediaId)
      .filter((id): id is string => Boolean(id));
    if (mediaIds.length > 0) {
      try {
        const headers = await getAuthHeaders();
        await Promise.all(
          mediaIds.map((mediaId) =>
            fetch(`/api/wa/media/${encodeURIComponent(mediaId)}`, {
              method: 'DELETE',
              headers,
            }).catch(() => undefined)
          )
        );
      } catch {
        // Non-fatal
      }
    }
    try {
      await clearVaultDocs(user.uid);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to clear vault items.');
    }
  }

  async function handleClearErrors() {
    const headers = await getAuthHeaders();
    await fetch('/api/bot/reset-errors', { method: 'POST', headers });
    setTelemetry((prev) => (prev ? { ...prev, recentErrors: [] } : prev));
    setWaStatus((prev) => ({ ...prev, errorMessage: null }));
  }

  async function handleClearLogs() {
    if (!user) return;
    await clearAllLogs(user.uid);
  }

  async function handleTestGif(params: {
    tag: string;
    provider: GifProvider;
    sendToSelf: boolean;
  }): Promise<GifTestResult> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/bot/test-gif', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = await readApiJson<GifTestResult & { error?: string }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'GIF test failed.');
    }
    return data;
  }

  const handleFetchCapabilities = useCallback(async () => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/bot/capabilities', { headers });
    const data = await readApiJson<{
      capabilities: CapabilityAuditItem[];
      ffmpegInstalled: boolean;
      error?: string;
    }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Failed to load capability audit.');
    }
    return {
      capabilities: Array.isArray(data.capabilities) ? data.capabilities : [],
      ffmpegInstalled: Boolean(data.ffmpegInstalled),
    };
  }, [getAuthHeaders]);

  async function handleToggleCapability(toggleKey: string, enabled: boolean) {
    await handleUpdateAdvancedConfig({
      capabilityToggles: {
        ...advancedConfig.capabilityToggles,
        [toggleKey]: enabled,
      },
    });
  }

  async function handleUpdateWaProfile(payload: { name?: string; bio?: string }) {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/wa/profile', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await readApiJson<{ ok?: boolean; summary?: string; error?: string }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Failed to update WhatsApp profile.');
    }
    return { summary: data.summary || 'Updated WhatsApp profile.' };
  }

  async function handlePostWhatsAppStatus(
    payload: PostWhatsAppStatusPayload
  ): Promise<{ summary: string }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/wa/status-post', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await readApiJson<{ ok?: boolean; summary?: string; error?: string }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Failed to upload WhatsApp Status.');
    }
    return { summary: data.summary || 'Uploaded to WhatsApp Status.' };
  }

  async function handleSaveStatusPrivacy(privacy: WhatsAppStatusPrivacy): Promise<void> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/wa/status-privacy', {
      method: 'POST',
      headers,
      body: JSON.stringify(privacy),
    });
    const data = await readApiJson<{
      ok?: boolean;
      statusPrivacy?: WhatsAppStatusPrivacy;
      error?: string;
    }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Failed to save status privacy settings.');
    }
    setWaStatus((prev) => ({
      ...prev,
      statusPrivacy: data.statusPrivacy ?? privacy,
    }));
  }

  const handleFetchWhatsAppGroups = useCallback(async (): Promise<WhatsAppGroupInfo[]> => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/wa/groups', { headers });
    const data = await readApiJson<{ groups?: WhatsAppGroupInfo[]; error?: string }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Failed to load WhatsApp groups.');
    }
    return Array.isArray(data.groups) ? data.groups : [];
  }, [getAuthHeaders]);

  async function handleSendGroupReply(
    payload: SendGroupReplyPayload
  ): Promise<{ summary: string }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/wa/group-reply', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await readApiJson<{ ok?: boolean; summary?: string; error?: string }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Failed to send group message.');
    }
    return { summary: data.summary || 'Sent message to WhatsApp group.' };
  }

  const handleFetchAuditEvents = useCallback(async (): Promise<AuditEventEntry[]> => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/bot/audit', { headers });
    const data = await readApiJson<{ events?: AuditEventEntry[]; error?: string }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Failed to load audit timeline.');
    }
    return Array.isArray(data.events) ? data.events : [];
  }, [getAuthHeaders]);

  const handleExportAuditCsv = useCallback(async (): Promise<void> => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/bot/audit?format=csv', { headers });
    if (!res.ok) {
      throw new Error('Failed to export audit CSV.');
    }
    const csvText = await res.text();
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xcorp-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [getAuthHeaders]);

  const handleFetchAnalytics = useCallback(async (): Promise<AnalyticsSnapshot> => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/bot/analytics', { headers });
    const data = await readApiJson<AnalyticsSnapshot & { error?: string }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Failed to load bot analytics.');
    }
    return data;
  }, [getAuthHeaders]);

  const handleFetchSchedules = useCallback(async (): Promise<ScheduledTask[]> => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/bot/schedules', { headers });
    const data = await readApiJson<{ tasks?: ScheduledTask[]; error?: string }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Failed to load scheduled messages.');
    }
    return Array.isArray(data.tasks) ? data.tasks : [];
  }, [getAuthHeaders]);

  const handleCreateSchedule = useCallback(
    async (payload: {
      targetJid: string;
      targetLabel: string;
      message: string;
      sendAt: string;
      repeat: 'none' | 'daily' | 'weekly';
    }): Promise<ScheduledTask[]> => {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/bot/schedules', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const data = await readApiJson<{ tasks?: ScheduledTask[]; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create scheduled message.');
      }
      return Array.isArray(data.tasks) ? data.tasks : [];
    },
    [getAuthHeaders]
  );

  const handleToggleSchedule = useCallback(
    async (id: string, enabled: boolean): Promise<ScheduledTask[]> => {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/bot/schedules/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled }),
      });
      const data = await readApiJson<{ tasks?: ScheduledTask[]; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update schedule.');
      }
      return Array.isArray(data.tasks) ? data.tasks : [];
    },
    [getAuthHeaders]
  );

  const handleDeleteSchedule = useCallback(
    async (id: string): Promise<ScheduledTask[]> => {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/bot/schedules/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers,
      });
      const data = await readApiJson<{ tasks?: ScheduledTask[]; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete schedule.');
      }
      return Array.isArray(data.tasks) ? data.tasks : [];
    },
    [getAuthHeaders]
  );

  const handleDownloadBackup = useCallback(async (): Promise<void> => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/bot/backup', { headers });
    const data = await readApiJson<Record<string, unknown> & { error?: string }>(res);
    if (!res.ok) {
      throw new Error(String(data.error || 'Failed to export backup.'));
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xcorp-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [getAuthHeaders]);

  const handleRestoreBackup = useCallback(
    async (backupPayload: Record<string, unknown>): Promise<{ summary: string }> => {
      if (!user) throw new Error('Please sign in first.');
      const headers = await getAuthHeaders();
      const res = await fetch('/api/bot/restore', {
        method: 'POST',
        headers,
        body: JSON.stringify(backupPayload),
      });
      const data = await readApiJson<{
        ok?: boolean;
        config?: BotConfig;
        advancedConfig?: BotAdvancedConfig;
        contacts?: ApprovedContact[];
        groupConfigs?: GroupConfig[];
        rules?: ReplyRule[];
        error?: string;
      }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to restore backup file.');
      }
      if (data.config) {
        const mergedCfg = { ...createDefaultBotConfig(), ...data.config };
        setConfig(mergedCfg);
        await saveBotConfig(user.uid, mergedCfg);
      }
      if (data.advancedConfig) {
        const defAdv = createDefaultAdvancedConfig();
        const mergedAdv: BotAdvancedConfig = {
          ...defAdv,
          ...data.advancedConfig,
          capabilityToggles: { ...defAdv.capabilityToggles, ...(data.advancedConfig.capabilityToggles ?? {}) },
          loggingSettings: { ...defAdv.loggingSettings, ...(data.advancedConfig.loggingSettings ?? {}) },
          privacySettings: { ...defAdv.privacySettings, ...(data.advancedConfig.privacySettings ?? {}) },
        };
        setAdvancedConfig(mergedAdv);
        await saveAdvancedConfig(user.uid, mergedAdv);
      }
      let syncedContacts = 0;
      if (Array.isArray(data.contacts)) {
        const existingPhones = new Set(contacts.map((c) => c.phone).filter(Boolean));
        const existingNames = new Set(contacts.map((c) => c.name.trim().toLowerCase()));
        for (const c of data.contacts.slice(0, 150)) {
          if (!c?.name) continue;
          if (c.phone && existingPhones.has(c.phone)) continue;
          if (!c.phone && existingNames.has(c.name.trim().toLowerCase())) continue;
          await addContactDoc(user.uid, {
            name: c.name,
            phone: c.phone,
            relationship: c.relationship || 'Contact',
            customInstruction: c.customInstruction || '',
            blocked: c.blocked,
            personality: c.personality,
            language: c.language,
            replyDelayMs: c.replyDelayMs,
            maxWords: c.maxWords,
          });
          syncedContacts += 1;
        }
      }
      let syncedGroups = 0;
      if (Array.isArray(data.groupConfigs)) {
        for (const g of data.groupConfigs.slice(0, 100)) {
          if (!g?.groupJid) continue;
          await upsertGroupConfigDoc(user.uid, g);
          syncedGroups += 1;
        }
      }
      let syncedRules = 0;
      if (Array.isArray(data.rules)) {
        const existingRuleNames = new Set(rules.map((r) => r.name.trim().toLowerCase()));
        for (const r of data.rules.slice(0, 100)) {
          if (!r?.name || existingRuleNames.has(r.name.trim().toLowerCase())) continue;
          await addRuleDoc(user.uid, {
            name: r.name,
            keywords: Array.isArray(r.keywords) ? r.keywords : [],
            matchType: r.matchType === 'exact' ? 'exact' : 'contains',
            responseTemplate: r.responseTemplate || '',
            mode: r.mode === 'instant' ? 'instant' : 'ai_hint',
            enabled: Boolean(r.enabled),
          });
          syncedRules += 1;
        }
      }
      return {
        summary: `Restored settings (${syncedContacts} new contacts, ${syncedGroups} groups, ${syncedRules} new keyword rules).`,
      };
    },
    [user, contacts, rules, getAuthHeaders]
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#070B14] text-slate-100 flex items-center justify-center p-6">
        <div className="w-8 h-8 rounded-full border-2 border-[#6EF7D2] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  const currentTabMeta = NAV_TABS.find((t) => t.key === activeTab) ?? NAV_TABS[0];

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col lg:flex-row min-w-0 overflow-x-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0A101D] border-r border-slate-800/80 z-30">
        <div className="h-14 px-6 border-b border-slate-800/80 flex items-center">
          <a
            href="#home"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('home');
            }}
            className="font-display text-lg font-bold tracking-tight text-[#6EF7D2] whitespace-nowrap shrink-0"
          >
            X-Corp AI
          </a>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {NAV_TABS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#6EF7D2]/12 text-[#6EF7D2]'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/50'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.desktopLabel}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800/80 space-y-2.5">
          <button
            type="button"
            onClick={() =>
              handleUpdateConfig({
                automationEnabled: !config.automationEnabled,
                pauseUntil: null,
              })
            }
            className={`w-full min-h-[44px] flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
              config.automationEnabled
                ? 'bg-[#6EF7D2]/12 text-[#6EF7D2] border-[#6EF7D2]/40'
                : 'bg-slate-900 text-slate-300 border-slate-700'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <Power className="w-3.5 h-3.5" />
              Auto-Reply
            </span>
            <span>{config.automationEnabled ? 'Active' : 'Paused'}</span>
          </button>

          <PWAInstallButton compact />

          <div className="pt-2 border-t border-slate-800/70 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-200 truncate">
                {user.displayName || 'Account'}
              </p>
              <p className="text-[11px] text-slate-400 truncate">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={() => signOut(auth)}
              aria-label="Sign out"
              title="Sign out"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Compact Sticky Top Bar */}
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-[#070B14]/85 backdrop-blur-md border-b border-slate-800/80 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="lg:hidden font-display text-base font-bold text-[#6EF7D2] whitespace-nowrap shrink-0">
              X-Corp AI
            </span>
            <span className="hidden lg:inline text-sm text-slate-400">WhatsApp Bot</span>
            <span className="text-slate-600" aria-hidden="true">
              /
            </span>
            <h1 className="font-display text-sm sm:text-base font-semibold text-white truncate">
              {currentTabMeta.desktopLabel}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="lg:hidden">
              <PWAInstallButton compact />
            </div>
            <button
              type="button"
              onClick={() =>
                handleUpdateConfig({
                  automationEnabled: !config.automationEnabled,
                  pauseUntil: null,
                })
              }
              className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                config.automationEnabled
                  ? 'bg-[#6EF7D2] text-[#07131C] border-[#6EF7D2] hover:bg-[#57e5bf]'
                  : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>{config.automationEnabled ? 'Active' : 'Paused'}</span>
            </button>
            <button
              type="button"
              onClick={() => signOut(auth)}
              aria-label="Sign out"
              title="Sign out"
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-slate-800/80 text-slate-300 hover:text-white border border-slate-700 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <main className="flex-1 p-3.5 sm:p-6 lg:p-8 pb-24 lg:pb-8 max-w-7xl w-full min-w-0 mx-auto space-y-6">
          {loadError && (
            <div className="px-4 py-3.5 rounded-2xl bg-red-950/60 border border-red-800/70 flex items-center justify-between gap-4 text-xs sm:text-sm text-red-200">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                <span className="break-words [overflow-wrap:anywhere]">{loadError}</span>
              </div>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="min-h-[36px] px-3 py-1.5 text-xs font-semibold bg-red-900/70 hover:bg-red-900 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {dataLoading ? (
            <div className="space-y-5">
              <div className="h-52 bg-[#0E1626] border border-slate-800/80 rounded-2xl animate-pulse" />
              <div className="h-64 bg-[#0E1626] border border-slate-800/80 rounded-2xl animate-pulse" />
            </div>
          ) : (
            <>
              {activeTab === 'home' && (
                <HomeView
                  config={config}
                  contacts={contacts}
                  groupConfigs={groupConfigs}
                  rules={rules}
                  logs={logs}
                  vaultCount={vaultItems.length}
                  waStatus={waStatus}
                  telemetry={telemetry}
                  uptimeFormatted={uptimeFormatted}
                  activeGamesCount={activeGamesCount}
                  onUpdateConfig={handleUpdateConfig}
                  onNavigate={(tab) => setActiveTab(tab)}
                  onClearErrors={handleClearErrors}
                  onClearLogs={handleClearLogs}
                  onPostStatus={handlePostWhatsAppStatus}
                  onSaveStatusPrivacy={handleSaveStatusPrivacy}
                  onFetchGroups={handleFetchWhatsAppGroups}
                  onSendGroupReply={handleSendGroupReply}
                />
              )}
              {activeTab === 'rules' && (
                <RulesView
                  config={config}
                  rules={rules}
                  contacts={contacts}
                  groupConfigs={groupConfigs}
                  waConnected={waStatus.status === 'connected'}
                  onUpdateConfig={handleUpdateConfig}
                  onCreateRule={handleCreateRule}
                  onToggleRule={handleToggleRule}
                  onDeleteRule={handleDeleteRule}
                  onAddContact={handleAddContact}
                  onUpdateContact={handleUpdateContact}
                  onDeleteContact={handleDeleteContact}
                  onFetchGroups={handleFetchWhatsAppGroups}
                  onUpsertGroupConfig={handleUpsertGroupConfig}
                  onUpdateGroupConfig={handleUpdateGroupConfig}
                  onDeleteGroupConfig={handleDeleteGroupConfig}
                  onFetchSchedules={handleFetchSchedules}
                  onCreateSchedule={handleCreateSchedule}
                  onToggleSchedule={handleToggleSchedule}
                  onDeleteSchedule={handleDeleteSchedule}
                />
              )}
              {activeTab === 'commands' && (
                <CommandsView
                  config={config}
                  advancedConfig={advancedConfig}
                  menuCommands={waStatus.menuCommands}
                  telemetry={telemetry}
                  waConnected={waStatus.status === 'connected'}
                  onUpdateConfig={handleUpdateConfig}
                  onUpdateAdvancedConfig={handleUpdateAdvancedConfig}
                  onTestGif={handleTestGif}
                  onFetchAnalytics={handleFetchAnalytics}
                />
              )}
              {activeTab === 'capabilities' && (
                <CapabilitiesView
                  onFetchCapabilities={handleFetchCapabilities}
                  onToggleCapability={handleToggleCapability}
                  onFetchAuditEvents={handleFetchAuditEvents}
                  onExportAuditCsv={handleExportAuditCsv}
                  onFetchAnalytics={handleFetchAnalytics}
                />
              )}
              {activeTab === 'vault' && (
                <VaultView
                  config={config}
                  vaultItems={vaultItems}
                  waConnected={waStatus.status === 'connected'}
                  onUpdateConfig={handleUpdateConfig}
                  onDeleteItem={handleDeleteVaultItem}
                  onClearVault={handleClearVault}
                  onPostToStatus={(item, caption) =>
                    handlePostWhatsAppStatus({ vaultMediaId: item.mediaId, caption })
                  }
                  onDownloadBackup={handleDownloadBackup}
                  onRestoreBackup={handleRestoreBackup}
                />
              )}
              {activeTab === 'connect' && (
                <ConnectView
                  config={config}
                  advancedConfig={advancedConfig}
                  waStatus={waStatus}
                  onRequestPairingCode={handleRequestPairingCode}
                  onDisconnectWhatsApp={handleDisconnectWhatsApp}
                  onRefreshStatus={pollWhatsAppStatus}
                  onUpdateConfig={handleUpdateConfig}
                  onUpdateAdvancedConfig={handleUpdateAdvancedConfig}
                  onUpdateWaProfile={handleUpdateWaProfile}
                  onFetchAnalytics={handleFetchAnalytics}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Primary mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#0A101D]/95 backdrop-blur-md border-t border-slate-800/90 grid grid-cols-6 items-center px-1"
      >
        {NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`min-h-[48px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                active ? 'text-[#6EF7D2]' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-[18px] h-[18px] shrink-0" />
              <span className="text-[10px] font-medium tracking-tight leading-none truncate max-w-full">
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>

      <OfflineIndicator />
    </div>
  );
}
