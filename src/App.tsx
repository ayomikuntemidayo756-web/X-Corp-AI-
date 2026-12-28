import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  getRedirectResult,
  linkWithPopup,
  linkWithRedirect,
  onAuthStateChanged,
  onIdTokenChanged,
  sendEmailVerification,
  signInWithCredential,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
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
  ShieldCheck,
  X,
} from 'lucide-react';
import { auth, testConnection } from './lib/firebase';
import {
  createGoogleProvider,
  isPopupBlockedOrCancelledError,
  isRunningInIframe,
  mapAuthError,
} from './lib/authHelpers';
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
  fetchAllPaymentProofsForAdmin,
  fetchUserPaymentProofs,
  isTransientOfflineError,
  persistVaultItems,
  persistWhatsAppEvents,
  reviewPaymentProofDoc,
  saveAdvancedConfig,
  saveBotConfig,
  submitPaymentProofDoc,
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
  AdminOverviewSnapshot,
  PaymentProofDoc,
  VoiceReplyMode,
  PremiumStatusSnapshot,
} from './types/bot';
import AuthGate from './components/AuthGate';
import HomeView from './components/HomeView';
import VaultView from './components/VaultView';
import RulesView from './components/RulesView';
import CommandsView, { type GifTestResult } from './components/CommandsView';
import CapabilitiesView from './components/CapabilitiesView';
import ConnectView from './components/ConnectView';
import AdminView from './components/AdminView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';

type TabKey = 'home' | 'rules' | 'commands' | 'capabilities' | 'vault' | 'connect' | 'admin';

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

const ADMIN_NAV_TAB = {
  key: 'admin' as TabKey,
  label: 'Admin',
  desktopLabel: 'Admin Console',
  icon: ShieldCheck,
};

const INITIAL_WA_STATUS: WhatsAppLinkStatus = {
  status: 'disconnected',
  pairingCode: null,
  phoneNumber: null,
  accountName: null,
  errorMessage: null,
  menuCommands: [],
};

function formatAppError(raw: unknown, uid?: string | null): string {
  const message = raw instanceof Error ? raw.message : String(raw ?? 'Unexpected error occurred.');
  const trimmed = message.trim();
  if (!trimmed) return 'Unexpected error occurred.';

  if (
    trimmed.includes('503') ||
    trimmed.includes('UNAVAILABLE') ||
    trimmed.includes('high demand') ||
    trimmed.includes('Spikes in demand')
  ) {
    return 'Google Gemini AI is temporarily busy (HTTP 503). Automatic retry and fallback model failover are active.';
  }
  if (trimmed.includes('429') || trimmed.includes('RESOURCE_EXHAUSTED')) {
    return 'AI rate limit reached (HTTP 429). Exponential backoff is retrying automatically.';
  }

  try {
    const parsed = JSON.parse(trimmed) as {
      error?: string | { message?: string };
      operationType?: string;
      path?: string | null;
      message?: string;
    };
    const innerMsg =
      typeof parsed.error === 'string'
        ? parsed.error
        : typeof parsed.error?.message === 'string'
          ? parsed.error.message
          : typeof parsed.message === 'string'
            ? parsed.message
            : '';

    if (
      innerMsg.toLowerCase().includes('missing or insufficient permissions') ||
      innerMsg.toLowerCase().includes('permission_denied')
    ) {
      const action = parsed.operationType ? `${parsed.operationType}` : 'access';
      const target = parsed.path ? ` (${parsed.path})` : '';
      return `Database permission denied during ${action}${target}. Tap Retry to repair account records or sign in again.`;
    }
    if (innerMsg.toLowerCase().includes('client is offline')) {
      return 'Unable to reach cloud sync right now. Check your internet connection and tap Retry.';
    }
    if (innerMsg) {
      const suffix = parsed.path ? ` (${parsed.path})` : '';
      return `${innerMsg}${suffix}`;
    }
  } catch {
    // Plain text message
  }

  if (trimmed.toLowerCase().includes('client is offline')) {
    return 'Unable to reach cloud sync right now. Check your internet connection and tap Retry.';
  }
  if (
    trimmed.toLowerCase().includes('missing or insufficient permissions') ||
    trimmed.toLowerCase().includes('permission_denied')
  ) {
    return 'Database permission denied. Tap Retry to repair account records or sign in again.';
  }
  return trimmed;
}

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
  const [paymentProofs, setPaymentProofs] = useState<PaymentProofDoc[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [waStatus, setWaStatus] = useState<WhatsAppLinkStatus>(INITIAL_WA_STATUS);
  const [telemetry, setTelemetry] = useState<BotTelemetryStats | undefined>(undefined);
  const [uptimeFormatted, setUptimeFormatted] = useState<string>('0m');
  const [activeGamesCount, setActiveGamesCount] = useState<number>(0);
  const [emailVerified, setEmailVerified] = useState<boolean>(true);
  const [verifyBusy, setVerifyBusy] = useState<boolean>(false);
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  const [verifyPopupFallback, setVerifyPopupFallback] = useState<boolean>(false);

  const threadsRef = useRef<Record<string, ConversationThread>>({});
  threadsRef.current = threads;
  const configRef = useRef<BotConfig>(config);
  configRef.current = config;
  const pairActionSeqRef = useRef(0);
  const pairingInFlightRef = useRef(false);

  // 1. Firebase Auth state listener & redirect completion handler
  useEffect(() => {
    let active = true;
    getRedirectResult(auth)
      .then(async (result) => {
        if (!active || !result?.user) return;
        await result.user.reload();
        await result.user.getIdToken(true);
        if (!active) return;
        setEmailVerified(Boolean(result.user.emailVerified));
      })
      .catch((err) => {
        if (!active) return;
        const code = (err as { code?: string })?.code ?? '';
        if (
          code === 'auth/credential-already-in-use' ||
          code === 'auth/email-already-in-use' ||
          code === 'auth/account-exists-with-different-credential'
        ) {
          const pendingCred = GoogleAuthProvider.credentialFromError(err as never);
          if (pendingCred) {
            signInWithCredential(auth, pendingCred).catch((signInErr) => {
              if (!active) return;
              setVerifyMessage(mapAuthError(signInErr, 'verify'));
            });
            return;
          }
        }
        setVerifyMessage(mapAuthError(err, 'verify'));
      });

    const unsubAuth = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setEmailVerified(firebaseUser ? Boolean(firebaseUser.emailVerified) : true);
      setVerifyMessage(null);
      setVerifyPopupFallback(false);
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
        setPaymentProofs([]);
        setWaStatus(INITIAL_WA_STATUS);
        setTelemetry(undefined);
        setLoadError(null);
        setDataLoading(false);
      }
    });

    const unsubToken = onIdTokenChanged(auth, (firebaseUser) => {
      if (firebaseUser) {
        setEmailVerified(Boolean(firebaseUser.emailVerified));
      }
    });

    return () => {
      active = false;
      unsubAuth();
      unsubToken();
    };
  }, []);

  // 2. Ensure user Firestore docs & subscribe to real-time data
  useEffect(() => {
    if (!user) return;
    const activeUser = user;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    setDataLoading(true);
    setLoadError(null);
    void testConnection();

    const startSubscription = () => {
      if (!active || unsubscribe) return;
      unsubscribe = subscribeUserBotData(activeUser.uid, {
        onConfig: (next) => {
          setConfig(next);
          setLoadError(null);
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
          if (isTransientOfflineError(err)) {
            setDataLoading(false);
            return;
          }
          setLoadError(formatAppError(err, activeUser.uid));
          setDataLoading(false);
        },
      });
      void fetchUserPaymentProofs(activeUser.uid)
        .then((proofs) => {
          if (active) setPaymentProofs(proofs);
        })
        .catch(() => undefined);
    };

    const bootstrap = () => {
      ensureUserDocuments(
        activeUser.uid,
        activeUser.email ?? `${activeUser.uid}@user.local`,
        activeUser.displayName ?? (activeUser.email?.split('@')[0] || 'User')
      )
        .then(() => {
          if (!active) return;
          setLoadError(null);
          startSubscription();
        })
        .catch((err) => {
          if (!active) return;
          if (isTransientOfflineError(err)) {
            startSubscription();
            setDataLoading(false);
            retryTimer = setTimeout(() => {
              if (active) bootstrap();
            }, 3500);
            return;
          }
          setLoadError(formatAppError(err, activeUser.uid));
          setDataLoading(false);
        });
    };

    bootstrap();

    const onOnline = () => {
      if (!active) return;
      setLoadError(null);
      bootstrap();
    };
    window.addEventListener('online', onOnline);

    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      if (retryTimer) clearTimeout(retryTimer);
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
  const pollWhatsAppStatus = useCallback(async (forceRefreshToken = false) => {
    const current = auth.currentUser;
    if (!current) return;
    try {
      const pollSeq = pairActionSeqRef.current;
      let headers = await getAuthHeaders(forceRefreshToken);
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

        if (pollSeq === pairActionSeqRef.current && !pairingInFlightRef.current) {
          setWaStatus({
            status: data.status,
            pairingCode: data.pairingCode ?? null,
            qrDataUrl: data.qrDataUrl ?? null,
            phoneNumber: data.phoneNumber ?? null,
            accountName: data.accountName ?? null,
            errorMessage: data.errorMessage ?? null,
            menuCommands: Array.isArray(data.menuCommands) ? data.menuCommands : [],
            statusPrivacy: data.statusPrivacy,
            telemetry: data.telemetry,
          });
        }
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
      const msg = formatAppError(err, current.uid);
      if (msg.toLowerCase().includes('permission')) {
        setLoadError(msg);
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
      setLoadError(formatAppError(err, user.uid));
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
      setLoadError(formatAppError(err, user.uid));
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
    pairActionSeqRef.current += 1;
    pairingInFlightRef.current = true;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/wa/pair', {
        method: 'POST',
        headers,
        body: JSON.stringify({ phoneNumber: phone }),
      });
      const data = await readApiJson<{
        status?: WhatsAppLinkStatus['status'];
        pairingCode?: string | null;
        qrDataUrl?: string | null;
        phoneNumber?: string | null;
        error?: string;
      }>(res);
      pairActionSeqRef.current += 1;
      if (!res.ok) {
        if (data.qrDataUrl) {
          setWaStatus((prev) => ({
            ...prev,
            status: data.status ?? 'pairing',
            pairingCode: null,
            qrDataUrl: data.qrDataUrl ?? null,
            errorMessage: data.error || 'Failed to generate pairing code.',
          }));
        }
        throw new Error(data.error || 'Failed to generate pairing code.');
      }
      setWaStatus((prev) => ({
        ...prev,
        status: data.status ?? 'pairing',
        pairingCode: data.pairingCode ?? null,
        qrDataUrl: data.qrDataUrl ?? null,
        phoneNumber: data.phoneNumber ?? phone,
        errorMessage: null,
      }));
    } finally {
      pairingInFlightRef.current = false;
    }
  }

  async function handleRequestQrCode() {
    pairActionSeqRef.current += 1;
    pairingInFlightRef.current = true;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/wa/qr', {
        method: 'POST',
        headers,
      });
      const data = await readApiJson<{
        status?: WhatsAppLinkStatus['status'];
        qrDataUrl?: string | null;
        error?: string;
      }>(res);
      pairActionSeqRef.current += 1;
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate QR code.');
      }
      setWaStatus((prev) => ({
        ...prev,
        status: data.status ?? 'pairing',
        pairingCode: null,
        qrDataUrl: data.qrDataUrl ?? null,
        errorMessage: null,
      }));
    } finally {
      pairingInFlightRef.current = false;
    }
  }

  async function handleDisconnectWhatsApp() {
    pairActionSeqRef.current += 1;
    const headers = await getAuthHeaders();
    const res = await fetch('/api/wa/disconnect', {
      method: 'POST',
      headers,
    });
    if (!res.ok) {
      const payload = await readApiJson<{ error?: string }>(res);
      throw new Error(payload.error || 'Failed to unlink WhatsApp.');
    }
    pairActionSeqRef.current += 1;
    setWaStatus((prev) => ({
      ...prev,
      status: 'disconnected',
      pairingCode: null,
      qrDataUrl: null,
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
      setLoadError(formatAppError(err, user.uid));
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
      setLoadError(formatAppError(err, user.uid));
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

  async function handleToggleCallBlocking(
    explicitBlocked?: boolean
  ): Promise<{ callsBlocked: boolean; message: string }> {
    const current = Boolean(advancedConfig.capabilityToggles?.antiCall);
    const nextVal = typeof explicitBlocked === 'boolean' ? explicitBlocked : !current;

    await handleToggleCapability('antiCall', nextVal);

    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/bot/toggle-calls', {
        method: 'POST',
        headers,
        body: JSON.stringify({ blocked: nextVal }),
      });
      const data = await readApiJson<{
        ok?: boolean;
        callsBlocked?: boolean;
        message?: string;
        error?: string;
      }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to sync call blocking with server.');
      }
      return {
        callsBlocked: Boolean(data.callsBlocked ?? nextVal),
        message:
          data.message ||
          (nextVal ? 'Incoming WhatsApp calls blocked.' : 'Incoming WhatsApp calls allowed.'),
      };
    } catch (err) {
      console.warn('Call blocking server sync warning:', err);
      return {
        callsBlocked: nextVal,
        message: nextVal ? 'Incoming WhatsApp calls blocked.' : 'Incoming WhatsApp calls allowed.',
      };
    }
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

  const handleFetchAdminOverview = useCallback(async (): Promise<AdminOverviewSnapshot> => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/admin/overview', { headers });
    const data = await readApiJson<AdminOverviewSnapshot & { error?: string }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Admin access required.');
    }
    return data;
  }, [getAuthHeaders]);

  const handleAdminDisconnectSession = useCallback(
    async (accountKey: string): Promise<void> => {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/sessions/${encodeURIComponent(accountKey)}/disconnect`,
        {
          method: 'POST',
          headers,
        }
      );
      const data = await readApiJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Unable to disconnect session.');
      }
    },
    [getAuthHeaders]
  );

  const handleAdminResetQuota = useCallback(
    async (accountKey: string): Promise<void> => {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/accounts/${encodeURIComponent(accountKey)}/reset-quota`,
        {
          method: 'POST',
          headers,
        }
      );
      const data = await readApiJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Unable to reset user quota.');
      }
    },
    [getAuthHeaders]
  );

  const handleAdminGrantPremium = useCallback(
    async (accountKey: string, days = 30): Promise<void> => {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/accounts/${encodeURIComponent(accountKey)}/grant-premium`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ days }),
        }
      );
      const data = await readApiJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Unable to activate premium.');
      }
    },
    [getAuthHeaders]
  );

  const handleAdminRevokePremium = useCallback(
    async (accountKey: string): Promise<void> => {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/admin/accounts/${encodeURIComponent(accountKey)}/revoke-premium`,
        {
          method: 'POST',
          headers,
        }
      );
      const data = await readApiJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Unable to revoke premium.');
      }
    },
    [getAuthHeaders]
  );

  const handleSubmitPremiumClaim = useCallback(
    async (payload: {
      senderName: string;
      reference: string;
      note?: string;
    }): Promise<PremiumStatusSnapshot> => {
      if (!user) throw new Error('Please sign in first.');
      const savedProof = await submitPaymentProofDoc(user.uid, user.email, {
        senderName: payload.senderName,
        reference: payload.reference,
        note: payload.note,
        bankName: 'Moniepoint / OPay',
        amountNgn: 1600,
      });
      setPaymentProofs((prev) => [savedProof, ...prev.filter((p) => p.id !== savedProof.id)]);

      // Best-effort sync to server memory so connected runtime reflects pending proof immediately.
      let serverPremium: PremiumStatusSnapshot | undefined;
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/bot/premium/claim', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await readApiJson<{ ok?: boolean; premium?: PremiumStatusSnapshot }>(res);
        if (res.ok && data.premium) {
          serverPremium = data.premium;
        }
        await pollWhatsAppStatus();
      } catch {
        // Proof is already permanently stored in Firestore.
      }

      if (serverPremium) return serverPremium;
      return {
        status: 'pending_review',
        isAdmin: false,
        hasAccess: false,
        priceNgn: 1600,
        currency: 'NGN',
        durationDays: 30,
        bankName: 'Moniepoint / OPay',
        accountNumber: '8060007253',
        accountName: 'Temidayo Ayomide Odunayo',
        activatedAt: null,
        expiresAt: null,
        daysRemaining: 0,
        lastPaymentRequest: {
          senderName: savedProof.senderName,
          reference: savedProof.reference,
          amountNgn: savedProof.amountNgn,
          note: savedProof.note,
          submittedAt: savedProof.submittedAt,
        },
      };
    },
    [user, getAuthHeaders, pollWhatsAppStatus]
  );

  const handleFetchAllPaymentProofs = useCallback(async (): Promise<PaymentProofDoc[]> => {
    return fetchAllPaymentProofsForAdmin();
  }, []);

  const handleReviewPaymentProof = useCallback(
    async (proof: PaymentProofDoc, status: 'approved' | 'rejected'): Promise<void> => {
      await reviewPaymentProofDoc(proof.id, status, user?.email ?? '');
      setPaymentProofs((prev) =>
        prev.map((p) =>
          p.id === proof.id
            ? {
                ...p,
                status,
                reviewedAt: new Date().toISOString(),
                reviewedBy: user?.email ?? '',
              }
            : p
        )
      );
      if (status === 'approved' && proof.ownerUid) {
        try {
          const headers = await getAuthHeaders();
          const res = await fetch('/api/admin/premium/grant-uid', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ uid: proof.ownerUid, days: 30, reference: proof.reference }),
          });
          if (!res.ok) {
            const data = await readApiJson<{ error?: string }>(res);
            throw new Error(data.error || 'Proof approved, but server activation failed.');
          }
          if (proof.ownerUid === user?.uid) {
            await pollWhatsAppStatus();
          }
        } catch (err) {
          if (err instanceof Error && /server activation failed/i.test(err.message)) {
            throw err;
          }
        }
      } else if (status === 'rejected' && proof.ownerUid) {
        try {
          const headers = await getAuthHeaders();
          await fetch('/api/admin/premium/reject-uid', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ uid: proof.ownerUid, reference: proof.reference }),
          });
        } catch {
          // Best-effort WhatsApp notification; proof rejection is already persisted in Firestore.
        }
      }
    },
    [user, getAuthHeaders, pollWhatsAppStatus]
  );

  const handleFetchVoiceMode = useCallback(async (): Promise<VoiceReplyMode> => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/bot/voice-mode', { headers });
    const data = await readApiJson<{ voiceReplyMode?: VoiceReplyMode }>(res);
    if (
      data.voiceReplyMode === 'off' ||
      data.voiceReplyMode === 'voice_notes' ||
      data.voiceReplyMode === 'all_dms'
    ) {
      return data.voiceReplyMode;
    }
    return 'off';
  }, [getAuthHeaders]);

  const handleSaveVoiceMode = useCallback(
    async (mode: VoiceReplyMode): Promise<VoiceReplyMode> => {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/bot/voice-mode', {
        method: 'POST',
        headers,
        body: JSON.stringify({ voiceReplyMode: mode }),
      });
      const data = await readApiJson<{ voiceReplyMode?: VoiceReplyMode; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save voice reply mode.');
      }
      return data.voiceReplyMode ?? mode;
    },
    [getAuthHeaders]
  );

  const handlePreviewVoice = useCallback(
    async (
      voice: string,
      lang: string
    ): Promise<{ audioBase64: string; mimeType: string; voice: string; engineUsed: string }> => {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/bot/voice-preview', {
        method: 'POST',
        headers,
        body: JSON.stringify({ voice, lang }),
      });
      const data = await readApiJson<{
        audioBase64?: string;
        mimeType?: string;
        voice?: string;
        engineUsed?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data.audioBase64 || !data.mimeType) {
        throw new Error(data.error || 'Could not generate voice preview.');
      }
      return {
        audioBase64: data.audioBase64,
        mimeType: data.mimeType,
        voice: data.voice || voice,
        engineUsed: data.engineUsed || 'classic',
      };
    },
    [getAuthHeaders]
  );

  const handleTestSandboxReply = useCallback(
    async (
      message: string,
      senderName = 'Test Contact'
    ): Promise<{
      reply: string;
      engine: string;
      latencyMs: number;
      reason: string;
      skipped?: boolean;
    }> => {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/reply', {
        method: 'POST',
        headers,
        body: JSON.stringify({ contact: senderName, message }),
      });
      const data = await readApiJson<{
        reply?: string;
        engine?: string;
        latencyMs?: number;
        reason?: string;
        skipped?: boolean;
        error?: string;
      }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate a test reply.');
      }
      return {
        reply: data.reply || '',
        engine: data.engine || 'policy',
        latencyMs: data.latencyMs || 0,
        reason: data.reason || '',
        skipped: Boolean(data.skipped),
      };
    },
    [getAuthHeaders]
  );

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

  async function handleVerifyWithGoogle() {
    const current = auth.currentUser;
    if (!current) return;
    setVerifyBusy(true);
    setVerifyMessage(null);
    setVerifyPopupFallback(false);
    const provider = createGoogleProvider(current.email);
    try {
      let verifiedUser = current;
      try {
        const res = await linkWithPopup(current, provider);
        verifiedUser = res.user;
      } catch (err) {
        const code = (err as { code?: string })?.code ?? '';
        if (
          code === 'auth/credential-already-in-use' ||
          code === 'auth/email-already-in-use' ||
          code === 'auth/provider-already-linked' ||
          code === 'auth/account-exists-with-different-credential'
        ) {
          const pendingCred = GoogleAuthProvider.credentialFromError(err as never);
          if (pendingCred) {
            const res = await signInWithCredential(auth, pendingCred);
            verifiedUser = res.user;
          } else {
            await current.reload();
            if (!auth.currentUser?.emailVerified) {
              if (!isRunningInIframe()) {
                await signInWithRedirect(auth, provider);
                return;
              }
              setVerifyMessage(mapAuthError(err, 'verify'));
              return;
            }
            verifiedUser = auth.currentUser;
          }
        } else {
          throw err;
        }
      }
      await verifiedUser.reload();
      const latest = auth.currentUser ?? verifiedUser;
      await latest.getIdToken(true);
      setEmailVerified(Boolean(latest.emailVerified));
      if (!latest.emailVerified) {
        setVerifyMessage(
          `Google linked, but ${latest.email || 'this account'} is still unverified because a different Google email may have been selected. Click "Sign Out & Use Google" to sign in directly with ${current.email || 'your admin Google account'}, or use Send Email Link.`
        );
      }
      await pollWhatsAppStatus(true);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-blocked' && !isRunningInIframe()) {
        try {
          await linkWithRedirect(current, provider);
          return;
        } catch (redirectErr) {
          setVerifyMessage(mapAuthError(redirectErr, 'verify'));
          return;
        }
      }
      if (isPopupBlockedOrCancelledError(err)) {
        setVerifyPopupFallback(true);
      }
      setVerifyMessage(mapAuthError(err, 'verify'));
    } finally {
      setVerifyBusy(false);
    }
  }

  async function handleVerifyWithGoogleRedirect() {
    const current = auth.currentUser;
    if (!current) return;
    setVerifyBusy(true);
    setVerifyMessage(null);
    try {
      const provider = createGoogleProvider(current.email);
      await linkWithRedirect(current, provider);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (
        code === 'auth/credential-already-in-use' ||
        code === 'auth/email-already-in-use' ||
        code === 'auth/provider-already-linked'
      ) {
        try {
          await signInWithRedirect(auth, createGoogleProvider(current.email));
          return;
        } catch (signInErr) {
          setVerifyMessage(mapAuthError(signInErr, 'verify'));
        }
      } else {
        setVerifyMessage(mapAuthError(err, 'verify'));
      }
      setVerifyBusy(false);
    }
  }

  async function handleSendVerificationEmail() {
    const current = auth.currentUser;
    if (!current) return;
    setVerifyBusy(true);
    setVerifyMessage(null);
    try {
      await sendEmailVerification(current);
      setVerifyMessage(
        `Verification email sent to ${current.email} (check Inbox and Spam). Open the link, then click Refresh.`
      );
    } catch (err) {
      setVerifyMessage(mapAuthError(err, 'verify'));
    } finally {
      setVerifyBusy(false);
    }
  }

  async function handleRefreshVerification() {
    const current = auth.currentUser;
    if (!current) return;
    setVerifyBusy(true);
    setVerifyMessage(null);
    try {
      await current.reload();
      const refreshed = auth.currentUser;
      if (refreshed) {
        await refreshed.getIdToken(true);
      }
      setEmailVerified(Boolean(refreshed?.emailVerified));
      await pollWhatsAppStatus(true);
      if (!refreshed?.emailVerified) {
        setVerifyMessage(
          'Email is still unverified. Click the link in your inbox (check Spam too) or sign out and tap "Continue with Google".'
        );
      }
    } catch (err) {
      setVerifyMessage(mapAuthError(err, 'verify'));
    } finally {
      setVerifyBusy(false);
    }
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#05080F] command-grid-bg text-slate-100 flex items-center justify-center p-6">
        <div className="w-8 h-8 rounded-full border-2 border-[#5FF7CE] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  const isAdminUser = Boolean(
    telemetry?.quota?.isAdmin ||
      waStatus.telemetry?.quota?.isAdmin ||
      telemetry?.premium?.isAdmin ||
      waStatus.telemetry?.premium?.isAdmin
  );
  const visibleNavTabs = isAdminUser ? [...NAV_TABS, ADMIN_NAV_TAB] : NAV_TABS;
  const effectiveTab: TabKey = activeTab === 'admin' && !isAdminUser ? 'home' : activeTab;
  const currentTabMeta = visibleNavTabs.find((t) => t.key === effectiveTab) ?? NAV_TABS[0];

  return (
    <div className="min-h-screen bg-[#05080F] command-grid-bg text-slate-100 flex flex-col lg:flex-row min-w-0 overflow-x-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#080D18]/95 border-r border-slate-800/75 z-30">
        <div className="h-14 px-5 border-b border-slate-800/75 flex items-center">
          <a
            href="#home"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('home');
            }}
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0"
          >
            <span className="w-7 h-7 rounded-lg bg-[#0C2623] border border-[#5FF7CE]/35 flex items-center justify-center shadow-[inset_0_1px_0_rgba(95,247,206,0.28)]">
              <span className="font-display text-xs font-bold text-[#5FF7CE]">X</span>
            </span>
            <span className="font-display text-base font-bold tracking-tight text-white">
              X-Corp <span className="text-[#5FF7CE]">AI</span>
            </span>
          </a>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {visibleNavTabs.map((item) => {
            const Icon = item.icon;
            const active = effectiveTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`w-full min-h-[42px] flex items-center gap-3 px-3.5 py-2 text-sm font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#5FF7CE]/[0.10] text-[#5FF7CE] border-[#5FF7CE]/25 shadow-[inset_0_1px_0_rgba(95,247,206,0.16)]'
                    : 'text-slate-300 border-transparent hover:text-white hover:bg-slate-800/45'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.desktopLabel}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800/75 space-y-2.5">
          <button
            type="button"
            onClick={() =>
              handleUpdateConfig({
                automationEnabled: !config.automationEnabled,
                pauseUntil: null,
              })
            }
            className={`w-full min-h-[42px] flex items-center justify-between px-3.5 py-2 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
              config.automationEnabled
                ? 'bg-[#5FF7CE]/[0.10] text-[#5FF7CE] border-[#5FF7CE]/30 hover:bg-[#5FF7CE]/[0.16]'
                : 'bg-[#060A13] text-slate-300 border-slate-800 hover:border-slate-700'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <Power className="w-3.5 h-3.5" />
              Auto-Reply
            </span>
            <span>{config.automationEnabled ? 'Active' : 'Paused'}</span>
          </button>

          <PWAInstallButton compact />

          <div className="pt-2.5 border-t border-slate-800/70 flex items-center justify-between gap-2">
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
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Compact Sticky Top Bar */}
        <header className="sticky top-0 z-30 h-14 px-3 sm:px-6 bg-[#05080F]/82 backdrop-blur-lg border-b border-slate-800/75 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <span className="lg:hidden font-display text-sm font-bold text-[#5FF7CE] whitespace-nowrap shrink-0">
              X-Corp AI
            </span>
            <span className="hidden lg:inline text-sm text-slate-400">Workspace</span>
            <span className="text-slate-600 shrink-0" aria-hidden="true">
              /
            </span>
            <h1 className="font-display text-sm sm:text-base font-semibold text-white whitespace-nowrap truncate">
              <span className="sm:hidden">{currentTabMeta.label}</span>
              <span className="hidden sm:inline">{currentTabMeta.desktopLabel}</span>
            </h1>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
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
              className={`min-h-[38px] px-2.5 sm:px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                config.automationEnabled
                  ? 'deck-primary-btn'
                  : 'bg-[#0B1220] text-slate-200 border border-slate-700/80 hover:bg-slate-800'
              }`}
            >
              <Power className="w-3.5 h-3.5 shrink-0" />
              <span>{config.automationEnabled ? 'Active' : 'Paused'}</span>
            </button>
            <button
              type="button"
              onClick={() => signOut(auth)}
              aria-label="Sign out"
              title="Sign out"
              className="lg:hidden min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-[#0B1220] text-slate-300 hover:text-white border border-slate-800 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <main className="flex-1 p-3.5 sm:p-6 lg:p-8 pb-24 lg:pb-10 max-w-7xl w-full min-w-0 mx-auto space-y-5 sm:space-y-6">
          {!emailVerified && !isAdminUser && (
            <div className="px-4 py-3.5 rounded-2xl bg-amber-950/35 border border-amber-500/35 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs sm:text-sm text-amber-100">
              <div className="flex items-start gap-2.5 min-w-0">
                <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div className="space-y-0.5 min-w-0">
                  <p className="font-semibold text-white">
                    Verify your email ({user.email}) to unlock Admin Console &amp; full access
                  </p>
                  <p className="text-xs text-amber-200/85">
                    {verifyMessage ||
                      'Password accounts start unverified. Verify instantly with Google or via email link so admin privileges apply automatically.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={() => void handleVerifyWithGoogle()}
                  className="min-h-[34px] px-3 py-1.5 text-xs font-bold bg-[#5FF7CE] hover:bg-[#4ae5bc] text-[#05080F] rounded-xl whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  Verify with Google
                </button>
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={() => void handleSendVerificationEmail()}
                  className="min-h-[34px] px-3 py-1.5 text-xs font-semibold bg-amber-900/60 hover:bg-amber-900 rounded-xl whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  Send Email Link
                </button>
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={() => void handleRefreshVerification()}
                  className="min-h-[34px] px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-xl whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  Refresh
                </button>
                {verifyPopupFallback && isRunningInIframe() && (
                  <a
                    href={typeof window !== 'undefined' ? window.location.href : '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[34px] px-3 py-1.5 text-xs font-semibold bg-white/10 hover:bg-white/20 text-white rounded-xl whitespace-nowrap inline-flex items-center"
                  >
                    Open in Full Tab
                  </a>
                )}
                {verifyPopupFallback && !isRunningInIframe() && (
                  <button
                    type="button"
                    disabled={verifyBusy}
                    onClick={() => void handleVerifyWithGoogleRedirect()}
                    className="min-h-[34px] px-3 py-1.5 text-xs font-semibold bg-white/10 hover:bg-white/20 text-white rounded-xl whitespace-nowrap disabled:opacity-50 cursor-pointer"
                  >
                    Try Google Redirect
                  </button>
                )}
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={() => void signOut(auth)}
                  className="min-h-[34px] px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  Sign Out &amp; Use Google
                </button>
              </div>
            </div>
          )}
          {loadError && (
            <div className="px-4 py-3.5 rounded-2xl bg-rose-950/35 border border-rose-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-rose-100">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span className="break-words [overflow-wrap:anywhere] leading-relaxed">
                  {loadError}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="min-h-[34px] px-3 py-1.5 text-xs font-semibold bg-rose-900/60 hover:bg-rose-900 rounded-xl whitespace-nowrap cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  aria-label="Dismiss message"
                  onClick={() => setLoadError(null)}
                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-xl text-rose-300 hover:text-white hover:bg-rose-900/40 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {dataLoading ? (
            <div className="space-y-5">
              <div className="h-52 deck-panel rounded-2xl animate-pulse" />
              <div className="h-64 deck-panel rounded-2xl animate-pulse" />
            </div>
          ) : (
            <>
              {effectiveTab === 'home' && (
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
                  advancedConfig={advancedConfig}
                  isCallsBlocked={Boolean(advancedConfig?.capabilityToggles?.antiCall)}
                  onUpdateConfig={handleUpdateConfig}
                  onToggleCallBlocking={handleToggleCallBlocking}
                  onUpdateAdvancedConfig={handleUpdateAdvancedConfig}
                  onNavigate={(tab) => setActiveTab(tab)}
                  onClearErrors={handleClearErrors}
                  onClearLogs={handleClearLogs}
                  onPostStatus={handlePostWhatsAppStatus}
                  onSaveStatusPrivacy={handleSaveStatusPrivacy}
                  onFetchGroups={handleFetchWhatsAppGroups}
                  onSendGroupReply={handleSendGroupReply}
                  onTestReply={handleTestSandboxReply}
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
                  onRequestQrCode={handleRequestQrCode}
                  onDisconnectWhatsApp={handleDisconnectWhatsApp}
                  onRefreshStatus={pollWhatsAppStatus}
                  onUpdateConfig={handleUpdateConfig}
                  onUpdateAdvancedConfig={handleUpdateAdvancedConfig}
                  onUpdateWaProfile={handleUpdateWaProfile}
                  onToggleCallBlocking={handleToggleCallBlocking}
                  onFetchAnalytics={handleFetchAnalytics}
                  onPreviewVoice={handlePreviewVoice}
                  onFetchVoiceMode={handleFetchVoiceMode}
                  onSaveVoiceMode={handleSaveVoiceMode}
                  onSubmitPremiumClaim={handleSubmitPremiumClaim}
                  paymentProofs={paymentProofs}
                />
              )}
              {effectiveTab === 'admin' && isAdminUser && (
                <AdminView
                  onFetchOverview={handleFetchAdminOverview}
                  onDisconnectSession={handleAdminDisconnectSession}
                  onResetQuota={handleAdminResetQuota}
                  onGrantPremium={handleAdminGrantPremium}
                  onRevokePremium={handleAdminRevokePremium}
                  onFetchPaymentProofs={handleFetchAllPaymentProofs}
                  onReviewPaymentProof={handleReviewPaymentProof}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Primary mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#080D18]/95 backdrop-blur-lg border-t border-slate-800/85 grid grid-flow-col auto-cols-[minmax(52px,1fr)] overflow-x-auto items-center px-1"
      >
        {visibleNavTabs.map((tab) => {
          const Icon = tab.icon;
          const active = effectiveTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`relative min-h-[48px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                active ? 'text-[#5FF7CE]' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-3 right-3 h-[2px] rounded-full bg-[#5FF7CE]"
                />
              )}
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
