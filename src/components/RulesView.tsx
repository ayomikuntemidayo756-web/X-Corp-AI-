import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Zap,
  Sparkles,
  Check,
  CheckCircle2,
  PauseCircle,
  Search,
  ShieldCheck,
  Eye,
  Users,
  Upload,
  X,
  Globe,
  Lock,
  Ban,
  RefreshCw,
  MessageSquare,
  Clock,
  Send,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { readApiJson } from '../lib/api';
import type {
  AiModelChoice,
  ApprovedContact,
  BotConfig,
  EmojiLevel,
  GroupConfig,
  GroupReplyTrigger,
  GroupRuleStatus,
  PersonalityStyle,
  ReplyRule,
  ResponseLength,
  ScheduledTask,
  WhatsAppGroupInfo,
} from '../types/bot';

const LANGUAGE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Global / Auto-Detect' },
  { value: 'English', label: 'English' },
  { value: 'Nigerian Pidgin', label: 'Nigerian Pidgin' },
  { value: 'Yoruba', label: 'Yoruba' },
  { value: 'Igbo', label: 'Igbo' },
  { value: 'Hausa', label: 'Hausa' },
  { value: 'French', label: 'French' },
  { value: 'Spanish', label: 'Spanish' },
  { value: 'Portuguese', label: 'Portuguese' },
  { value: 'Arabic', label: 'Arabic' },
  { value: 'German', label: 'German' },
];

interface ImportCandidate {
  key: string;
  name: string;
  phone: string;
  source: 'whatsapp' | 'phone';
}

function parseVcfContacts(vcfText: string): ImportCandidate[] {
  const cards = vcfText.split(/END:VCARD/i);
  const results: ImportCandidate[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    if (!/BEGIN:VCARD/i.test(card)) continue;
    const unfolded = card.replace(/\r?\n[ \t]/g, '');
    const fnMatch = unfolded.match(/^FN[^:]*:(.+)$/im);
    const nMatch = unfolded.match(/^N[^:]*:([^;\r\n]+);?([^;\r\n]*)/im);
    const rawName = (
      fnMatch?.[1] ||
      [nMatch?.[2], nMatch?.[1]].filter(Boolean).join(' ') ||
      ''
    ).trim();

    const telMatches = Array.from(unfolded.matchAll(/^TEL[^:]*:(.+)$/gim));
    for (const m of telMatches) {
      const digits = (m[1] || '').replace(/[^\d]/g, '');
      if (digits.length < 7) continue;
      if (seen.has(digits)) continue;
      seen.add(digits);
      results.push({
        key: digits,
        name: rawName || `+${digits}`,
        phone: digits,
        source: 'phone',
      });
    }
  }
  return results.sort((a, b) => a.name.localeCompare(b.name));
}

const STATUS_EMOJIS: Array<{ value: string; label: string }> = [
  { value: '❤️', label: '❤️' },
  { value: '🔥', label: '🔥' },
  { value: '👏', label: '👏' },
  { value: '😍', label: '😍' },
  { value: '🙌', label: '🙌' },
  { value: '💯', label: '💯' },
  { value: 'random', label: 'Random' },
];

const PERSONALITY_OPTIONS: Array<{ value: PersonalityStyle; label: string; desc: string }> = [
  { value: 'professional', label: 'Professional', desc: 'Polite, concise & well-structured' },
  { value: 'friendly', label: 'Friendly', desc: 'Warm, approachable & helpful' },
  { value: 'funny', label: 'Funny', desc: 'Playful wit & light banter' },
  { value: 'sarcastic', label: 'Sarcastic', desc: 'Sharp dry humor (never hostile)' },
  { value: 'intelligent', label: 'Intelligent', desc: 'Insightful & well-reasoned' },
  { value: 'casual', label: 'Casual', desc: 'Relaxed everyday texting vibe' },
  { value: 'nigerian_pidgin', label: 'Nigerian Pidgin', desc: 'Natural Pidgin conversation' },
  { value: 'nigerian_english', label: 'Nigerian English', desc: 'Authentic Nigerian English' },
  { value: 'standard_english', label: 'Standard English', desc: 'Clear international English' },
  { value: 'custom', label: 'Custom Prompt', desc: 'Follows your custom instructions' },
];

const PROMPT_TEMPLATES: Array<{ label: string; prompt: string }> = [
  {
    label: 'Friendly Nigerian Guy',
    prompt:
      'Reply like a friendly Nigerian guy—warm, witty, natural, and respectful. Use light conversational flow, never sound robotic.',
  },
  {
    label: 'Entertaining Pidgin',
    prompt:
      'Use Nigerian Pidgin and make conversations entertaining while still giving accurate answers when asked serious questions.',
  },
  {
    label: 'Smart & Professional',
    prompt:
      'Be professional when responding to serious questions, warm for casual greetings, and never sound robotic or repetitive.',
  },
];

interface RulesViewProps {
  config: BotConfig;
  rules: ReplyRule[];
  contacts: ApprovedContact[];
  groupConfigs: GroupConfig[];
  waConnected: boolean;
  onUpdateConfig: (patch: Partial<BotConfig>) => Promise<void>;
  onCreateRule: (rule: Omit<ReplyRule, 'id'>) => Promise<void>;
  onToggleRule: (id: string, enabled: boolean) => Promise<void>;
  onDeleteRule: (id: string) => Promise<void>;
  onAddContact: (data: {
    name: string;
    phone?: string;
    relationship: string;
    customInstruction: string;
    blocked?: boolean;
    personality?: PersonalityStyle | '';
    language?: string;
    replyDelayMs?: number;
    maxWords?: number;
  }) => Promise<void>;
  onUpdateContact: (id: string, patch: Partial<ApprovedContact>) => Promise<void>;
  onDeleteContact: (id: string) => Promise<void>;
  onFetchGroups: () => Promise<WhatsAppGroupInfo[]>;
  onUpsertGroupConfig: (group: Omit<GroupConfig, 'id'> & { id?: string }) => Promise<void>;
  onUpdateGroupConfig: (id: string, patch: Partial<GroupConfig>) => Promise<void>;
  onDeleteGroupConfig: (id: string) => Promise<void>;
  onFetchSchedules?: () => Promise<ScheduledTask[]>;
  onCreateSchedule?: (payload: {
    targetJid: string;
    targetLabel: string;
    message: string;
    sendAt: string;
    repeat: 'none' | 'daily' | 'weekly';
  }) => Promise<ScheduledTask[]>;
  onToggleSchedule?: (id: string, enabled: boolean) => Promise<ScheduledTask[]>;
  onDeleteSchedule?: (id: string) => Promise<ScheduledTask[]>;
}

type SubTab = 'contacts' | 'groups' | 'persona' | 'rules' | 'schedules';

export default function RulesView({
  config,
  rules,
  contacts,
  groupConfigs,
  waConnected,
  onUpdateConfig,
  onCreateRule,
  onToggleRule,
  onDeleteRule,
  onAddContact,
  onUpdateContact,
  onDeleteContact,
  onFetchGroups,
  onUpsertGroupConfig,
  onUpdateGroupConfig,
  onDeleteGroupConfig,
  onFetchSchedules,
  onCreateSchedule,
  onToggleSchedule,
  onDeleteSchedule,
}: RulesViewProps) {
  const [subTab, setSubTab] = useState<SubTab>('contacts');

  // Rule state
  const [ruleName, setRuleName] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [matchType, setMatchType] = useState<'contains' | 'exact'>('contains');
  const [mode, setMode] = useState<'instant' | 'ai_hint'>('instant');
  const [responseTemplate, setResponseTemplate] = useState('');
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [addingRule, setAddingRule] = useState(false);

  // Contact state
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactRel, setContactRel] = useState('');
  const [contactNote, setContactNote] = useState('');
  const [contactBlocked, setContactBlocked] = useState(false);
  const [contactPersonality, setContactPersonality] = useState<PersonalityStyle | ''>('');
  const [contactLanguage, setContactLanguage] = useState('');
  const [contactSearch, setContactSearch] = useState('');
  const [contactFilterMode, setContactFilterMode] = useState<'all' | 'approved' | 'excluded'>('all');
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactNotice, setContactNotice] = useState<string | null>(null);
  const [addingContact, setAddingContact] = useState(false);

  // Groups state
  const [discoveredGroups, setDiscoveredGroups] = useState<WhatsAppGroupInfo[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupSearch, setGroupSearch] = useState('');
  const [groupNotice, setGroupNotice] = useState<string | null>(null);
  const [groupError, setGroupError] = useState<string | null>(null);

  // Import modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importLoading, setImportLoading] = useState(false);
  const [importSearch, setImportSearch] = useState('');
  const [importCandidates, setImportCandidates] = useState<ImportCandidate[]>([]);
  const [selectedImportKeys, setSelectedImportKeys] = useState<Set<string>>(new Set());
  const [importingSelected, setImportingSelected] = useState(false);
  const vcfInputRef = useRef<HTMLInputElement | null>(null);

  // Persona, Quiet Hours & Greeting state
  const [botName, setBotName] = useState(config.botName);
  const [systemPrompt, setSystemPrompt] = useState(config.systemPrompt);
  const [maxWords, setMaxWords] = useState(config.maxWords);
  const [autoTagText, setAutoTagText] = useState(config.autoTagText);
  const [replyDelayMs, setReplyDelayMs] = useState(config.replyDelayMs ?? 600);
  const [aiTemperature, setAiTemperature] = useState(config.aiTemperature ?? 0.7);
  const [quietHoursStart, setQuietHoursStart] = useState(config.quietHoursStart ?? '23:00');
  const [quietHoursEnd, setQuietHoursEnd] = useState(config.quietHoursEnd ?? '07:00');
  const [quietHoursTz, setQuietHoursTz] = useState(config.quietHoursTimezoneOffset ?? 1);
  const [autoGreetingText, setAutoGreetingText] = useState(
    config.autoGreetingText ??
      'Hi! Thanks for reaching out. Your message has been received and X-Corp AI is assisting right away.'
  );
  const [savingPersona, setSavingPersona] = useState(false);
  const [personaSaved, setPersonaSaved] = useState(false);
  const [personaError, setPersonaError] = useState<string | null>(null);

  // Scheduled Messages state
  const [schedules, setSchedules] = useState<ScheduledTask[]>([]);
  const [schedulesLoading, setSchedulesLoading] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [schedTargetMode, setSchedTargetMode] = useState<'custom' | 'contact' | 'group'>('custom');
  const [schedTargetJid, setSchedTargetJid] = useState('');
  const [schedTargetLabel, setSchedTargetLabel] = useState('');
  const [schedMessage, setSchedMessage] = useState('');
  const [schedSendAt, setSchedSendAt] = useState(() => {
    const dt = new Date(Date.now() + 30 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  });
  const [schedRepeat, setSchedRepeat] = useState<'none' | 'daily' | 'weekly'>('none');
  const [creatingSchedule, setCreatingSchedule] = useState(false);

  useEffect(() => {
    setBotName(config.botName);
    setSystemPrompt(config.systemPrompt);
    setMaxWords(config.maxWords);
    setAutoTagText(config.autoTagText);
    setReplyDelayMs(config.replyDelayMs ?? 600);
    setAiTemperature(config.aiTemperature ?? 0.7);
    setQuietHoursStart(config.quietHoursStart ?? '23:00');
    setQuietHoursEnd(config.quietHoursEnd ?? '07:00');
    setQuietHoursTz(config.quietHoursTimezoneOffset ?? 1);
    if (config.autoGreetingText !== undefined) {
      setAutoGreetingText(config.autoGreetingText);
    }
  }, [
    config.botName,
    config.systemPrompt,
    config.maxWords,
    config.autoTagText,
    config.replyDelayMs,
    config.aiTemperature,
    config.quietHoursStart,
    config.quietHoursEnd,
    config.quietHoursTimezoneOffset,
    config.autoGreetingText,
  ]);

  useEffect(() => {
    if (subTab === 'schedules' && onFetchSchedules) {
      setSchedulesLoading(true);
      setScheduleError(null);
      onFetchSchedules()
        .then((list) => setSchedules(list))
        .catch((err) => setScheduleError(err instanceof Error ? err.message : 'Unable to load scheduled tasks.'))
        .finally(() => setSchedulesLoading(false));
    }
  }, [subTab, onFetchSchedules]);

  const activePersonality: PersonalityStyle = config.personalityStyle ?? 'friendly';
  const activeLength: ResponseLength = config.responseLength ?? 'balanced';
  const activeEmoji: EmojiLevel = config.emojiLevel ?? 'balanced';
  const activeModel: AiModelChoice = config.aiModel ?? 'gemini-3.5-flash-lite';

  async function handleAddRule(e: React.FormEvent) {
    e.preventDefault();
    setRuleError(null);
    const keywords = keywordsText
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);

    if (!ruleName.trim() || keywords.length === 0 || !responseTemplate.trim()) {
      setRuleError('Fill in the rule name, keywords, and reply text.');
      return;
    }

    setAddingRule(true);
    try {
      await onCreateRule({
        name: ruleName.trim(),
        keywords,
        matchType,
        mode,
        responseTemplate: responseTemplate.trim(),
        enabled: true,
      });
      setRuleName('');
      setKeywordsText('');
      setResponseTemplate('');
    } catch (err) {
      setRuleError(err instanceof Error ? err.message : 'Unable to save rule.');
    } finally {
      setAddingRule(false);
    }
  }

  async function handleAddContactSubmit(e: React.FormEvent) {
    e.preventDefault();
    setContactError(null);
    if (!contactName.trim()) {
      setContactError('Contact name is required.');
      return;
    }
    setAddingContact(true);
    try {
      await onAddContact({
        name: contactName.trim(),
        phone: contactPhone.trim() || undefined,
        relationship: contactRel.trim() || 'Contact',
        customInstruction: contactNote.trim(),
        blocked: contactBlocked,
        personality: contactPersonality || undefined,
        language: contactLanguage || undefined,
      });
      setContactName('');
      setContactPhone('');
      setContactRel('');
      setContactNote('');
      setContactBlocked(false);
      setContactPersonality('');
      setContactLanguage('');
    } catch (err) {
      setContactError(err instanceof Error ? err.message : 'Unable to add contact.');
    } finally {
      setAddingContact(false);
    }
  }

  async function handleSavePersona(e: React.FormEvent) {
    e.preventDefault();
    setSavingPersona(true);
    setPersonaSaved(false);
    setPersonaError(null);
    try {
      await onUpdateConfig({
        botName: botName.trim() || 'X-Corp AI',
        systemPrompt: systemPrompt.trim(),
        maxWords: Number(maxWords) || 45,
        autoTagText: autoTagText.trim() || '[Auto-reply]',
        replyDelayMs: Number(replyDelayMs) || 0,
        aiTemperature: Number(aiTemperature),
        quietHoursStart: quietHoursStart || '23:00',
        quietHoursEnd: quietHoursEnd || '07:00',
        quietHoursTimezoneOffset: Number(quietHoursTz) || 0,
        autoGreetingText: autoGreetingText.trim(),
      });
      setPersonaSaved(true);
      setTimeout(() => setPersonaSaved(false), 2000);
    } catch (err) {
      setPersonaError(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setSavingPersona(false);
    }
  }

  async function handleCreateScheduleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onCreateSchedule) return;
    setScheduleError(null);
    let resolvedJid = schedTargetJid.trim();
    if (schedTargetMode === 'custom' && resolvedJid && !resolvedJid.includes('@')) {
      const digits = resolvedJid.replace(/[^\d]/g, '');
      if (digits.length < 7) {
        setScheduleError('Enter a valid phone number with country code or a WhatsApp group JID.');
        return;
      }
      resolvedJid = `${digits}@s.whatsapp.net`;
    }
    if (!resolvedJid || !schedMessage.trim() || !schedSendAt) {
      setScheduleError('Recipient, message text, and date/time are required.');
      return;
    }
    setCreatingSchedule(true);
    try {
      const updated = await onCreateSchedule({
        targetJid: resolvedJid,
        targetLabel: schedTargetLabel.trim() || resolvedJid,
        message: schedMessage.trim(),
        sendAt: new Date(schedSendAt).toISOString(),
        repeat: schedRepeat,
      });
      setSchedules(updated);
      setSchedMessage('');
    } catch (err) {
      setScheduleError(err instanceof Error ? err.message : 'Failed to create scheduled message.');
    } finally {
      setCreatingSchedule(false);
    }
  }

  async function handleLoadWhatsAppGroups() {
    setGroupError(null);
    setGroupNotice(null);
    setGroupsLoading(true);
    try {
      const list = await onFetchGroups();
      setDiscoveredGroups(list);
      if (list.length === 0) {
        setGroupNotice('No joined WhatsApp groups found yet.');
      } else {
        setGroupNotice(`Loaded ${list.length} joined WhatsApp group(s).`);
      }
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : 'Unable to load WhatsApp groups.');
    } finally {
      setGroupsLoading(false);
    }
  }

  async function handleAddOrUpdateDiscoveredGroup(
    g: WhatsAppGroupInfo,
    overrides?: Partial<GroupConfig>
  ) {
    setGroupError(null);
    const existing = groupConfigs.find((item) => item.groupJid === g.id);
    try {
      await onUpsertGroupConfig({
        id: existing?.id,
        groupJid: g.id,
        subject: g.subject,
        status: overrides?.status ?? existing?.status ?? 'allowed',
        enabled: overrides?.enabled ?? existing?.enabled ?? true,
        replyTrigger: overrides?.replyTrigger ?? existing?.replyTrigger ?? 'mention',
        personality: overrides?.personality ?? existing?.personality ?? '',
        language: overrides?.language ?? existing?.language ?? '',
        groupRules: overrides?.groupRules ?? existing?.groupRules ?? '',
        customInstruction: overrides?.customInstruction ?? existing?.customInstruction ?? '',
        welcomeEnabled: overrides?.welcomeEnabled ?? existing?.welcomeEnabled ?? false,
        welcomeMessage:
          overrides?.welcomeMessage ??
          existing?.welcomeMessage ??
          'Welcome {{user}} to {{group}}!',
        goodbyeEnabled: overrides?.goodbyeEnabled ?? existing?.goodbyeEnabled ?? false,
        goodbyeMessage:
          overrides?.goodbyeMessage ??
          existing?.goodbyeMessage ??
          'Goodbye {{user}}, we will miss you in {{group}}.',
        antiSpamEnabled: overrides?.antiSpamEnabled ?? existing?.antiSpamEnabled ?? true,
        antiLinkEnabled: overrides?.antiLinkEnabled ?? existing?.antiLinkEnabled ?? false,
        messageCount: existing?.messageCount ?? 0,
        replyCount: existing?.replyCount ?? 0,
        lastActiveAt: existing?.lastActiveAt,
      });
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : 'Failed to save group rule.');
    }
  }

  function isAlreadyApproved(candidate: ImportCandidate): boolean {
    return contacts.some((c) => {
      const cPhone = (c.phone ?? '').replace(/[^\d]/g, '');
      if (candidate.phone && cPhone && cPhone === candidate.phone) return true;
      return c.name.trim().toLowerCase() === candidate.name.trim().toLowerCase();
    });
  }

  async function handleImportWhatsAppContacts() {
    setContactError(null);
    setContactNotice(null);
    setImportLoading(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Please sign in first.');
      const res = await fetch('/api/wa/contacts', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await readApiJson<{
        contacts?: Array<{ name: string; phone: string; jid: string }>;
        error?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Could not load WhatsApp contacts.');

      const list: ImportCandidate[] = (data.contacts ?? []).map((c) => ({
        key: c.phone || c.jid,
        name: c.name?.trim() || (c.phone ? `+${c.phone}` : 'Contact'),
        phone: c.phone || '',
        source: 'whatsapp',
      }));

      setImportCandidates(list);
      setSelectedImportKeys(new Set());
      setImportSearch('');
      setImportModalOpen(true);
      if (list.length === 0) {
        setContactNotice(
          'No WhatsApp contacts synced yet. Link WhatsApp and receive/send messages or open a group chat, then try again.'
        );
      }
    } catch (err) {
      setContactError(err instanceof Error ? err.message : 'Unable to fetch WhatsApp contacts.');
    } finally {
      setImportLoading(false);
    }
  }

  async function handleImportPhoneContacts() {
    setContactError(null);
    setContactNotice(null);
    const navContacts = (
      navigator as Navigator & {
        contacts?: {
          select: (
            props: string[],
            opts?: { multiple?: boolean }
          ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
        };
      }
    ).contacts;

    if (navContacts && typeof navContacts.select === 'function') {
      try {
        const picked = await navContacts.select(['name', 'tel'], { multiple: true });
        if (!picked || picked.length === 0) return;
        const list: ImportCandidate[] = [];
        const seen = new Set<string>();
        for (const item of picked) {
          const name = item.name?.[0]?.trim() || '';
          for (const rawTel of item.tel ?? []) {
            const digits = rawTel.replace(/[^\d]/g, '');
            if (digits.length < 7 || seen.has(digits)) continue;
            seen.add(digits);
            list.push({
              key: digits,
              name: name || `+${digits}`,
              phone: digits,
              source: 'phone',
            });
          }
        }
        if (list.length > 0) {
          setImportCandidates(list);
          setSelectedImportKeys(
            new Set(list.filter((c) => !isAlreadyApproved(c)).map((c) => c.key))
          );
          setImportSearch('');
          setImportModalOpen(true);
          return;
        }
      } catch {
        // Fallback to .vcf
      }
    }

    vcfInputRef.current?.click();
  }

  async function handleVcfFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseVcfContacts(text);
      if (parsed.length === 0) {
        setContactError('No contacts with phone numbers were found inside that .vcf file.');
        return;
      }
      setImportCandidates(parsed);
      setSelectedImportKeys(
        new Set(parsed.filter((c) => !isAlreadyApproved(c)).map((c) => c.key))
      );
      setImportSearch('');
      setImportModalOpen(true);
    } catch {
      setContactError('Failed to read the selected contacts file.');
    }
  }

  async function handleConfirmImport() {
    const toImport = importCandidates.filter(
      (c) => selectedImportKeys.has(c.key) && !isAlreadyApproved(c)
    );
    if (toImport.length === 0) {
      setImportModalOpen(false);
      return;
    }
    setImportingSelected(true);
    try {
      let addedCount = 0;
      for (const candidate of toImport) {
        await onAddContact({
          name: candidate.name,
          phone: candidate.phone || undefined,
          relationship: candidate.source === 'whatsapp' ? 'WhatsApp' : 'Phone Contact',
          customInstruction: '',
        });
        addedCount += 1;
      }
      setImportModalOpen(false);
      setContactNotice(
        `Imported ${addedCount} contact${addedCount === 1 ? '' : 's'} into your auto-reply list.`
      );
    } catch (err) {
      setContactError(err instanceof Error ? err.message : 'Failed to import selected contacts.');
    } finally {
      setImportingSelected(false);
    }
  }

  const filteredContacts = contacts.filter((c) => {
    if (contactFilterMode === 'approved' && c.blocked) return false;
    if (contactFilterMode === 'excluded' && !c.blocked) return false;
    const q = contactSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      (c.phone ?? '').includes(q) ||
      c.relationship.toLowerCase().includes(q)
    );
  });

  const filteredGroups = groupConfigs.filter((g) => {
    const q = groupSearch.trim().toLowerCase();
    if (!q) return true;
    return g.subject.toLowerCase().includes(q) || g.groupJid.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6 min-w-0">
      {/* Sub-navigation Tabs */}
      <div className="grid grid-cols-2 sm:inline-grid sm:grid-cols-5 gap-1.5 p-1.5 bg-[#0B1220] border border-slate-800/90 rounded-2xl w-full sm:w-auto">
        {(
          [
            { id: 'contacts', label: 'Contacts & DMs' },
            { id: 'groups', label: 'WhatsApp Groups' },
            { id: 'persona', label: 'AI Personality' },
            { id: 'rules', label: 'Keyword Rules' },
            { id: 'schedules', label: 'Schedules' },
          ] as Array<{ id: SubTab; label: string }>
        ).map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[40px] px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap truncate cursor-pointer ${
                active ? 'bg-[#5FF7CE] text-[#041418]' : 'text-slate-300 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Sub-tab 1: Contacts & Direct Chat Auto-Reply Rules */}
      {subTab === 'contacts' && (
        <div className="space-y-6 min-w-0">
          <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-white">Direct Chat Auto-Reply Control</h2>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  Decide whether the bot replies to all private chats or only approved contacts, and exclude specific people cleanly.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig({ autoReplyPrivateChats: !config.autoReplyPrivateChats })
                  }
                  className={`min-h-[42px] px-4 py-2 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap cursor-pointer ${
                    config.autoReplyPrivateChats
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  Private Auto-Reply: {config.autoReplyPrivateChats ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig({ enforceServerAllowlist: !config.enforceServerAllowlist })
                  }
                  className={`min-h-[42px] px-4 py-2 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap cursor-pointer ${
                    config.enforceServerAllowlist
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-200 border-slate-700'
                  }`}
                >
                  {config.enforceServerAllowlist ? 'Approved Contacts Only' : 'Everyone (Except Excluded)'}
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleImportWhatsAppContacts}
                disabled={importLoading}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#5FF7CE] hover:bg-[#47E4BA] text-[#041418] font-semibold text-xs inline-flex items-center gap-2 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Users className="w-4 h-4" />
                {importLoading ? 'Loading Contacts...' : 'Import from WhatsApp'}
              </button>

              <button
                type="button"
                onClick={handleImportPhoneContacts}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4 text-[#5FF7CE]" />
                Import Phone Contacts (.vcf)
              </button>

              <input
                ref={vcfInputRef}
                type="file"
                accept=".vcf,.vcard,text/vcard,text/x-vcard"
                onChange={handleVcfFileSelected}
                className="hidden"
              />
            </div>

            {contactNotice && <p className="text-xs text-[#5FF7CE]">{contactNotice}</p>}
          </div>

          <form
            onSubmit={handleAddContactSubmit}
            className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4"
          >
            <h3 className="text-sm font-semibold text-white">Add Contact Rule</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Contact Name
                </label>
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Exact WhatsApp name"
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Phone Number
                </label>
                <input
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="2348012345678"
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Rule Type
                </label>
                <select
                  value={contactBlocked ? 'excluded' : 'approved'}
                  onChange={(e) => setContactBlocked(e.target.value === 'excluded')}
                  className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
                >
                  <option value="approved">Allow Auto-Reply</option>
                  <option value="excluded">Exclude (Never Auto-Reply)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Personality Override
                </label>
                <select
                  value={contactPersonality}
                  onChange={(e) => setContactPersonality(e.target.value as PersonalityStyle | '')}
                  className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
                >
                  <option value="">Use Global Default</option>
                  {PERSONALITY_OPTIONS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Preferred Language
                </label>
                <select
                  value={contactLanguage}
                  onChange={(e) => setContactLanguage(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
                >
                  {LANGUAGE_OPTIONS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Relationship / Tag
                </label>
                <input
                  type="text"
                  value={contactRel}
                  onChange={(e) => setContactRel(e.target.value)}
                  placeholder="Client, Friend..."
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Custom Contact Instruction (optional)
                </label>
                <input
                  type="text"
                  value={contactNote}
                  onChange={(e) => setContactNote(e.target.value)}
                  placeholder="e.g. Reply warmly in Pidgin, or address formally..."
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                />
              </div>
              <button
                type="submit"
                disabled={addingContact}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#5FF7CE] text-[#041418] font-semibold text-sm inline-flex items-center justify-center gap-1.5 hover:bg-[#47E4BA] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Contact Rule
              </button>
            </div>
            {contactError && <p className="text-xs text-red-400">{contactError}</p>}
          </form>

          <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-xl bg-[#060A13] border border-slate-800 p-1">
                  {(
                    [
                      { id: 'all', label: `All (${contacts.length})` },
                      {
                        id: 'approved',
                        label: `Allowed (${contacts.filter((c) => !c.blocked).length})`,
                      },
                      {
                        id: 'excluded',
                        label: `Excluded (${contacts.filter((c) => c.blocked).length})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setContactFilterMode(f.id)}
                      className={`min-h-[30px] px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                        contactFilterMode === f.id
                          ? 'bg-[#5FF7CE] text-[#041418]'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  placeholder="Search contacts..."
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                />
              </div>
            </div>

            <div className="divide-y divide-slate-800/70">
              {filteredContacts.length === 0 ? (
                <div className="p-8 text-center">
                  <p className="text-sm font-medium text-slate-300">No contacts matching filter</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Add approved or excluded contacts above, or import them directly from WhatsApp.
                  </p>
                </div>
              ) : (
                filteredContacts.map((c) => (
                  <div
                    key={c.id}
                    className="px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-sm font-semibold text-white">{c.name}</span>
                        <span className="text-slate-600">·</span>
                        <span className="text-slate-300">{c.relationship}</span>
                        {c.phone && (
                          <>
                            <span className="text-slate-600">·</span>
                            <span className="font-mono text-slate-400">+{c.phone}</span>
                          </>
                        )}
                        <span className="text-slate-600">·</span>
                        <span className="font-mono text-slate-400 tabular-nums">
                          {c.messageCount || 0} msgs
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 truncate">
                        {c.customInstruction || 'Uses global or selected per-contact personality'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        aria-label={`Personality for ${c.name}`}
                        value={c.personality ?? ''}
                        onChange={(e) =>
                          onUpdateContact(c.id, {
                            personality: e.target.value as PersonalityStyle | '',
                          })
                        }
                        className="min-h-[38px] px-2.5 py-1 rounded-xl bg-[#060A13] border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-[#5FF7CE]"
                      >
                        <option value="">Default Personality</option>
                        {PERSONALITY_OPTIONS.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label={`Language for ${c.name}`}
                        value={c.language ?? ''}
                        onChange={(e) =>
                          onUpdateContact(c.id, {
                            language: e.target.value,
                          })
                        }
                        className="min-h-[38px] px-2.5 py-1 rounded-xl bg-[#060A13] border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-[#5FF7CE]"
                      >
                        {LANGUAGE_OPTIONS.map((l) => (
                          <option key={l.value} value={l.value}>
                            {l.value ? l.label : 'Auto Language'}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() =>
                          onUpdateContact(c.id, {
                            blocked: !c.blocked,
                            enabled: c.blocked ? true : false,
                          })
                        }
                        className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl border inline-flex items-center gap-1.5 cursor-pointer ${
                          c.blocked
                            ? 'bg-red-950/60 text-red-200 border-red-800/70'
                            : 'bg-[#060A13] text-slate-300 border-slate-700 hover:border-slate-600'
                        }`}
                      >
                        <Ban className="w-3.5 h-3.5" />
                        {c.blocked ? 'Excluded' : 'Exclude'}
                      </button>

                      {!c.blocked && (
                        <button
                          type="button"
                          onClick={() => onUpdateContact(c.id, { enabled: !c.enabled })}
                          className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl border inline-flex items-center gap-1.5 cursor-pointer ${
                            c.enabled
                              ? 'bg-[#5FF7CE]/12 text-emerald-300 border-[#5FF7CE]/30'
                              : 'bg-slate-800 text-slate-400 border-slate-700'
                          }`}
                        >
                          {c.enabled ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                              Active
                            </>
                          ) : (
                            <>
                              <PauseCircle className="w-3.5 h-3.5 text-slate-500" />
                              Paused
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onDeleteContact(c.id)}
                        aria-label={`Delete ${c.name}`}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-red-400 rounded-xl hover:bg-slate-800 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sub-tab 2: WhatsApp Groups Automation */}
      {subTab === 'groups' && (
        <div className="space-y-6 min-w-0">
          <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-white">WhatsApp Group Automation</h2>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  Approve or silence individual WhatsApp groups, require mentions or quote-replies, set group-specific personalities, and enable welcome/goodbye &amp; anti-link rules.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ autoReplyGroups: !config.autoReplyGroups })}
                  className={`min-h-[42px] px-4 py-2 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap cursor-pointer ${
                    config.autoReplyGroups
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  Global Groups: {config.autoReplyGroups ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  disabled={!waConnected || groupsLoading}
                  onClick={() => void handleLoadWhatsAppGroups()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#5FF7CE] hover:bg-[#47E4BA] disabled:opacity-50 text-[#041418] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${groupsLoading ? 'animate-spin' : ''}`} />
                  {groupsLoading ? 'Scanning Groups...' : 'Load Joined Groups'}
                </button>
              </div>
            </div>

            {groupNotice && <p className="text-xs text-[#5FF7CE]">{groupNotice}</p>}
            {groupError && <p className="text-xs text-red-400">{groupError}</p>}

            {/* Discovered Groups Quick-Add Picker */}
            {discoveredGroups.length > 0 && (
              <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
                <p className="text-xs font-semibold text-slate-200">
                  Joined WhatsApp Groups ({discoveredGroups.length})
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
                  {discoveredGroups.map((g) => {
                    const existing = groupConfigs.find((cfg) => cfg.groupJid === g.id);
                    return (
                      <div
                        key={g.id}
                        className="p-3 rounded-xl bg-[#060A13] border border-slate-800 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">{g.subject}</p>
                          <p className="text-[11px] text-slate-400 tabular-nums">
                            {g.participantsCount} members ·{' '}
                            <span className={g.isAdmin ? 'text-emerald-300' : 'text-slate-400'}>
                              {g.isAdmin ? 'Bot is Admin' : 'Member'}
                            </span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              void handleAddOrUpdateDiscoveredGroup(g, {
                                status: 'allowed',
                                enabled: true,
                              })
                            }
                            className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                              existing?.status === 'allowed'
                                ? 'bg-[#5FF7CE] text-[#041418] border-[#5FF7CE]'
                                : 'bg-[#0B1220] text-slate-200 border-slate-700 hover:border-[#5FF7CE]/50'
                            }`}
                          >
                            Allow
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleAddOrUpdateDiscoveredGroup(g, {
                                status: 'excluded',
                                enabled: false,
                                replyTrigger: 'ignore',
                              })
                            }
                            className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                              existing?.status === 'excluded'
                                ? 'bg-red-900/70 text-red-100 border-red-700'
                                : 'bg-[#0B1220] text-slate-400 border-slate-700 hover:border-red-700'
                            }`}
                          >
                            Exclude
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Configured Groups List */}
          <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-300 tabular-nums">
                Configured Group Rules ({filteredGroups.length})
              </span>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={groupSearch}
                  onChange={(e) => setGroupSearch(e.target.value)}
                  placeholder="Filter configured groups..."
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                />
              </div>
            </div>

            {filteredGroups.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <MessageSquare className="w-7 h-7 text-slate-600 mx-auto" />
                <p className="text-sm font-medium text-slate-200">No group rules configured yet</p>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Click &quot;Load Joined Groups&quot; above after linking WhatsApp to choose which groups allow auto-replies, mentions, welcome messages, or anti-link protection.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {filteredGroups.map((g) => (
                  <div key={g.id} className="p-4 sm:p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-sm font-semibold text-white truncate">
                            {g.subject}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className="font-mono text-slate-400 tabular-nums">
                            {g.messageCount} msgs / {g.replyCount} replies
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                          {g.groupJid}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <select
                          aria-label={`Status for ${g.subject}`}
                          value={g.status}
                          onChange={(e) =>
                            onUpdateGroupConfig(g.id, {
                              status: e.target.value as GroupRuleStatus,
                              enabled: e.target.value !== 'excluded',
                            })
                          }
                          className="min-h-[36px] px-2.5 py-1 rounded-xl bg-[#060A13] border border-slate-700 text-xs text-white"
                        >
                          <option value="allowed">Allowed</option>
                          <option value="default">Default</option>
                          <option value="excluded">Excluded (Silent)</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => onUpdateGroupConfig(g.id, { enabled: !g.enabled })}
                          className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-semibold border cursor-pointer ${
                            g.enabled
                              ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                              : 'bg-slate-800 text-slate-400 border-slate-700'
                          }`}
                        >
                          {g.enabled ? 'Active' : 'Paused'}
                        </button>

                        <button
                          type="button"
                          onClick={() => onDeleteGroupConfig(g.id)}
                          aria-label={`Remove ${g.subject}`}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-400 hover:bg-slate-800 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          When Should Bot Reply?
                        </label>
                        <select
                          value={g.replyTrigger}
                          onChange={(e) =>
                            onUpdateGroupConfig(g.id, {
                              replyTrigger: e.target.value as GroupReplyTrigger,
                            })
                          }
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#060A13] border border-slate-800 text-xs text-slate-100"
                        >
                          <option value="mention">Only when mentioned (@bot)</option>
                          <option value="quote">Only when quoted / replied to</option>
                          <option value="all">All messages in this group</option>
                          <option value="ignore">Ignore all group messages</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Group Personality
                        </label>
                        <select
                          value={g.personality}
                          onChange={(e) =>
                            onUpdateGroupConfig(g.id, {
                              personality: e.target.value as PersonalityStyle | '',
                            })
                          }
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#060A13] border border-slate-800 text-xs text-slate-100"
                        >
                          <option value="">Global Default</option>
                          {PERSONALITY_OPTIONS.map((p) => (
                            <option key={p.value} value={p.value}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Group Language
                        </label>
                        <select
                          value={g.language ?? ''}
                          onChange={(e) =>
                            onUpdateGroupConfig(g.id, {
                              language: e.target.value,
                            })
                          }
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#060A13] border border-slate-800 text-xs text-slate-100"
                        >
                          {LANGUAGE_OPTIONS.map((l) => (
                            <option key={l.value} value={l.value}>
                              {l.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Custom Group Instruction
                        </label>
                        <input
                          type="text"
                          defaultValue={g.customInstruction}
                          onBlur={(e) => {
                            if (e.target.value !== g.customInstruction) {
                              void onUpdateGroupConfig(g.id, {
                                customInstruction: e.target.value,
                              });
                            }
                          }}
                          placeholder="e.g. Keep group tone fun..."
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#060A13] border border-slate-800 text-xs text-slate-100 placeholder-slate-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Group Rules (displayed by <span className="font-mono text-slate-200">{config.menuPrefix}rules</span> command in chat)
                      </label>
                      <textarea
                        rows={2}
                        defaultValue={g.groupRules ?? ''}
                        onBlur={(e) => {
                          if (e.target.value !== (g.groupRules ?? '')) {
                            void onUpdateGroupConfig(g.id, {
                              groupRules: e.target.value,
                            });
                          }
                        }}
                        placeholder="e.g. 1. Be respectful. 2. No spam links. 3. Stay on topic."
                        className="w-full px-3 py-2 rounded-xl bg-[#060A13] border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateGroupConfig(g.id, { welcomeEnabled: !g.welcomeEnabled })
                        }
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                          g.welcomeEnabled
                            ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                            : 'bg-[#060A13] text-slate-400 border-slate-800'
                        }`}
                      >
                        Welcome: {g.welcomeEnabled ? 'On' : 'Off'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateGroupConfig(g.id, { goodbyeEnabled: !g.goodbyeEnabled })
                        }
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                          g.goodbyeEnabled
                            ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                            : 'bg-[#060A13] text-slate-400 border-slate-800'
                        }`}
                      >
                        Goodbye: {g.goodbyeEnabled ? 'On' : 'Off'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateGroupConfig(g.id, { antiLinkEnabled: !g.antiLinkEnabled })
                        }
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                          g.antiLinkEnabled
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                            : 'bg-[#060A13] text-slate-400 border-slate-800'
                        }`}
                      >
                        Anti-Link: {g.antiLinkEnabled ? 'On' : 'Off'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateGroupConfig(g.id, { antiSpamEnabled: !g.antiSpamEnabled })
                        }
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                          g.antiSpamEnabled
                            ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                            : 'bg-[#060A13] text-slate-400 border-slate-800'
                        }`}
                      >
                        Anti-Spam: {g.antiSpamEnabled ? 'On' : 'Off'}
                      </button>
                    </div>

                    {(g.welcomeEnabled || g.goodbyeEnabled) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        {g.welcomeEnabled && (
                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Welcome Template (supports {'{{user}}'} &amp; {'{{group}}'})
                            </label>
                            <input
                              type="text"
                              defaultValue={g.welcomeMessage}
                              onBlur={(e) => {
                                if (e.target.value !== g.welcomeMessage) {
                                  void onUpdateGroupConfig(g.id, {
                                    welcomeMessage: e.target.value,
                                  });
                                }
                              }}
                              className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#060A13] border border-slate-800 text-xs text-slate-100"
                            />
                          </div>
                        )}
                        {g.goodbyeEnabled && (
                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Goodbye Template (supports {'{{user}}'} &amp; {'{{group}}'})
                            </label>
                            <input
                              type="text"
                              defaultValue={g.goodbyeMessage}
                              onBlur={(e) => {
                                if (e.target.value !== g.goodbyeMessage) {
                                  void onUpdateGroupConfig(g.id, {
                                    goodbyeMessage: e.target.value,
                                  });
                                }
                              }}
                              className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#060A13] border border-slate-800 text-xs text-slate-100"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-tab 3: Full AI Personality Studio, Model, Delays & Recovery */}
      {subTab === 'persona' && (
        <form
          onSubmit={handleSavePersona}
          className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-6 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white">
                AI Personality, Response Style &amp; Automation
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Choose from 10 personalities including Nigerian Pidgin &amp; Nigerian English, tune length &amp; reply speed, and configure Status/Recovery automation.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingPersona}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#5FF7CE] text-[#041418] font-semibold text-sm inline-flex items-center gap-2 hover:bg-[#47E4BA] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {personaSaved ? <Check className="w-4 h-4" /> : null}
              {savingPersona ? 'Saving...' : personaSaved ? 'Saved' : 'Save Changes'}
            </button>
          </div>
          {personaError && <p className="text-xs text-red-400">{personaError}</p>}

          <div className="space-y-5 min-w-0">
            {/* Access Mode */}
            <div className="p-4 rounded-xl bg-[#060A13] border border-slate-800/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-100">Bot Access Mode</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  {(config.botMode || 'public') === 'public'
                    ? 'Public: Contacts and approved groups can use menu commands and trigger auto-replies.'
                    : 'Private: Only you (the linked owner) can use commands; contacts receive no bot replies.'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ botMode: 'public' })}
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border inline-flex items-center gap-1.5 cursor-pointer ${
                    (config.botMode || 'public') === 'public'
                      ? 'bg-[#5FF7CE] text-[#041418] border-[#5FF7CE]'
                      : 'bg-slate-900 text-slate-300 border-slate-700'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  Public
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ botMode: 'private' })}
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border inline-flex items-center gap-1.5 cursor-pointer ${
                    config.botMode === 'private'
                      ? 'bg-amber-400 text-[#041418] border-amber-400'
                      : 'bg-slate-900 text-slate-300 border-slate-700'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                  Private
                </button>
              </div>
            </div>

            {/* 10 Personality Grid */}
            <div className="space-y-2.5">
              <label className="block text-xs font-medium text-slate-300">
                Select Primary Bot Personality
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                {PERSONALITY_OPTIONS.map((opt) => {
                  const active = activePersonality === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onUpdateConfig({ personalityStyle: opt.value })}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#5FF7CE]/15 border-[#5FF7CE] text-white'
                          : 'bg-[#060A13] border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <p className={`text-xs font-semibold ${active ? 'text-[#5FF7CE]' : 'text-white'}`}>
                        {opt.label}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Length, Emoji, Model & Temperature */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Response Length
                </label>
                <select
                  value={activeLength}
                  onChange={(e) =>
                    onUpdateConfig({ responseLength: e.target.value as ResponseLength })
                  }
                  className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100"
                >
                  <option value="short">Short Replies</option>
                  <option value="balanced">Balanced Replies</option>
                  <option value="detailed">Detailed Replies</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Emoji Style
                </label>
                <select
                  value={activeEmoji}
                  onChange={(e) => onUpdateConfig({ emojiLevel: e.target.value as EmojiLevel })}
                  className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100"
                >
                  <option value="minimal">Minimal Emojis</option>
                  <option value="balanced">Balanced Emojis</option>
                  <option value="rich">Emoji-Rich Replies</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  AI Model Engine
                </label>
                <select
                  value={activeModel}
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
                  Max Words per Reply
                </label>
                <input
                  type="number"
                  min={8}
                  max={300}
                  value={maxWords}
                  onChange={(e) => setMaxWords(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono tabular-nums bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
                />
              </div>
            </div>

            {/* Reply Delay & Temperature Slider */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-[#060A13] border border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">Natural Reply Delay</span>
                  <span className="font-mono text-[#5FF7CE] tabular-nums">
                    {(replyDelayMs / 1000).toFixed(2)}s ({replyDelayMs} ms)
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={15000}
                  step={250}
                  value={replyDelayMs}
                  onChange={(e) => setReplyDelayMs(Number(e.target.value))}
                  className="w-full accent-[#5FF7CE]"
                />
                <p className="text-[11px] text-slate-400">
                  Adds a human-like pause (with optional typing indicator) before sending AI replies.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-[#060A13] border border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">Creativity (Temperature)</span>
                  <span className="font-mono text-[#5FF7CE] tabular-nums">
                    {activeModel === 'gemini-4-hydrogen' ? 'Auto-Managed' : aiTemperature.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  disabled={activeModel === 'gemini-4-hydrogen'}
                  value={aiTemperature}
                  onChange={(e) => setAiTemperature(Number(e.target.value))}
                  className="w-full accent-[#5FF7CE] disabled:opacity-40"
                />
                <p className="text-[11px] text-slate-400">
                  {activeModel === 'gemini-4-hydrogen'
                    ? 'Temperature & sampling parameters are locked on gemini-4-hydrogen for optimal model stability.'
                    : 'Lower values stay strictly factual; higher values make casual banter more expressive.'}
                </p>
              </div>
            </div>

            {/* Custom Personality Instructions + Prompt Chips */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-300">
                  Custom Personality Instructions
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {PROMPT_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => setSystemPrompt(tpl.prompt)}
                      className="px-2.5 py-1 rounded-lg bg-[#060A13] hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300 cursor-pointer"
                    >
                      + {tpl.label}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={4}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder='e.g. "Reply like a friendly Nigerian guy." or "Use Nigerian Pidgin and make conversations entertaining."'
                className="w-full px-4 py-3 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE] leading-relaxed"
              />
            </div>

            {/* Bot Display Name */}
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Bot Display Name
              </label>
              <input
                type="text"
                value={botName}
                onChange={(e) => setBotName(e.target.value)}
                className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
              />
            </div>

            {/* WhatsApp Status Auto-View & Auto-React */}
            <div className="pt-4 border-t border-slate-800/80 space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#5FF7CE]">
                <Eye className="w-4 h-4" />
                <span>WhatsApp Status Automation</span>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100">Auto-View Statuses</p>
                  <p className="text-xs text-slate-400">
                    Automatically open &amp; mark contacts&apos; new WhatsApp Status updates as viewed
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ autoViewStatus: !config.autoViewStatus })}
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                    config.autoViewStatus
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {config.autoViewStatus ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100">Auto-React to Statuses</p>
                  <p className="text-xs text-slate-400">
                    Send an emoji reaction right after viewing a contact&apos;s WhatsApp Status
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ autoReactStatus: !config.autoReactStatus })}
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                    config.autoReactStatus
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {config.autoReactStatus ? 'On' : 'Off'}
                </button>
              </div>

              {config.autoReactStatus && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-300">
                    Status Reaction Emoji
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {STATUS_EMOJIS.map((emoji) => {
                      const active = config.statusReactEmoji === emoji.value;
                      return (
                        <button
                          key={emoji.value}
                          type="button"
                          onClick={() => onUpdateConfig({ statusReactEmoji: emoji.value })}
                          className={`min-h-[40px] px-3.5 py-1.5 text-sm font-semibold rounded-xl border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#5FF7CE] text-[#041418] border-[#5FF7CE]'
                              : 'bg-[#060A13] text-slate-200 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          {emoji.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Recovery & Memory */}
            <div className="pt-4 border-t border-slate-800/80 space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#5FF7CE]">
                <ShieldCheck className="w-4 h-4" />
                <span>Recovery Vault &amp; Conversation Continuity</span>
              </div>

              {[
                {
                  key: 'antiDeleteEnabled' as const,
                  title: 'Anti-Delete Recovery',
                  desc: 'Recover deleted texts and media into your Vault before they vanish',
                  val: config.antiDeleteEnabled,
                },
                {
                  key: 'antiViewOnceEnabled' as const,
                  title: 'View-Once Capture',
                  desc: 'Auto-save View-Once photos, videos, and voice notes to your Vault',
                  val: config.antiViewOnceEnabled,
                },
                {
                  key: 'forwardRecoveredToSelf' as const,
                  title: 'Send Recovered Items to Me',
                  desc: 'Forward recovered deleted & View-Once items straight to your own WhatsApp chat',
                  val: config.forwardRecoveredToSelf,
                },
                {
                  key: 'autoSaveMedia' as const,
                  title: 'Auto-Save All Incoming Media',
                  desc: 'Automatically save incoming photos, videos, and voice notes into Vault',
                  val: config.autoSaveMedia,
                },
                {
                  key: 'useConversationMemory' as const,
                  title: 'Per-Chat Conversation Memory',
                  desc: 'Remembers recent context per individual chat thread without leaking into other chats',
                  val: config.useConversationMemory,
                },
                {
                  key: 'appendAutoTag' as const,
                  title: 'Append Auto-Reply Label',
                  desc: 'Adds a short footer note so contacts know the reply was automated',
                  val: config.appendAutoTag,
                },
              ].map((item) => (
                <div key={item.key} className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-100">{item.title}</p>
                    <p className="text-xs text-slate-400">{item.desc}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateConfig({ [item.key]: !item.val })}
                    className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                      item.val
                        ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {item.val ? 'On' : 'Off'}
                  </button>
                </div>
              ))}

              {config.appendAutoTag && (
                <input
                  type="text"
                  value={autoTagText}
                  onChange={(e) => setAutoTagText(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 text-xs font-mono bg-[#060A13] border border-slate-800 rounded-xl text-slate-200 focus:outline-none focus:border-[#5FF7CE]"
                />
              )}
            </div>

            {/* Quiet Hours & Auto-Greeting Automation */}
            <div className="pt-4 border-t border-slate-800/80 space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#5FF7CE]">
                <Clock className="w-4 h-4" />
                <span>Quiet Hours &amp; Custom Auto-Greeting</span>
              </div>

              <div className="p-4 rounded-xl bg-[#060A13] border border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-100">Quiet Hours (Do Not Auto-Reply Window)</p>
                    <p className="text-xs text-slate-400">
                      Pause automatic AI replies during sleeping or focus hours (manual commands still work)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateConfig({ quietHoursEnabled: !config.quietHoursEnabled })}
                    className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                      config.quietHoursEnabled
                        ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {config.quietHoursEnabled ? 'On' : 'Off'}
                  </button>
                </div>

                {config.quietHoursEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-800/80">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Start Time (24h)</label>
                      <input
                        type="time"
                        value={quietHoursStart}
                        onChange={(e) => setQuietHoursStart(e.target.value)}
                        className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#0B1220] border border-slate-800 text-xs font-mono text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">End Time (24h)</label>
                      <input
                        type="time"
                        value={quietHoursEnd}
                        onChange={(e) => setQuietHoursEnd(e.target.value)}
                        className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#0B1220] border border-slate-800 text-xs font-mono text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">UTC Offset (e.g. +1 Lagos)</label>
                      <input
                        type="number"
                        min={-12}
                        max={14}
                        value={quietHoursTz}
                        onChange={(e) => setQuietHoursTz(Number(e.target.value))}
                        className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#0B1220] border border-slate-800 text-xs font-mono text-slate-100"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="p-4 rounded-xl bg-[#060A13] border border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-100">First-Contact Auto-Greeting</p>
                    <p className="text-xs text-slate-400">
                      Automatically prepend a warm custom greeting on a user&apos;s very first DM message
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateConfig({ autoGreetingEnabled: !config.autoGreetingEnabled })}
                    className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                      config.autoGreetingEnabled
                        ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {config.autoGreetingEnabled ? 'On' : 'Off'}
                  </button>
                </div>

                {config.autoGreetingEnabled && (
                  <textarea
                    rows={2}
                    value={autoGreetingText}
                    onChange={(e) => setAutoGreetingText(e.target.value)}
                    placeholder="Write your custom greeting message..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B1220] border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
                  />
                )}
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Sub-tab 4: Keyword Rules */}
      {subTab === 'rules' && (
        <div className="space-y-6 min-w-0">
          <form
            onSubmit={handleAddRule}
            className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4"
          >
            <div>
              <h2 className="text-base font-semibold text-white">Create Keyword Rule</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Instant rules reply immediately; AI Knowledge Hints give Gemini verified facts when keywords appear.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Rule Name</label>
                <input
                  type="text"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder="e.g. Store Hours"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Keywords (comma-separated)
                </label>
                <input
                  type="text"
                  value={keywordsText}
                  onChange={(e) => setKeywordsText(e.target.value)}
                  placeholder="hours, open, closing"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Match Type</label>
                <select
                  value={matchType}
                  onChange={(e) => setMatchType(e.target.value as 'contains' | 'exact')}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
                >
                  <option value="contains">Contains keyword</option>
                  <option value="exact">Exact message</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Reply Mode</label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as 'instant' | 'ai_hint')}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#5FF7CE]"
                >
                  <option value="instant">Instant Static Reply</option>
                  <option value="ai_hint">AI Knowledge Hint</option>
                </select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {mode === 'instant' ? 'Exact Reply Text' : 'Fact Shared with AI'}
                </label>
                <input
                  type="text"
                  value={responseTemplate}
                  onChange={(e) => setResponseTemplate(e.target.value)}
                  placeholder="Write the automatic reply or verified information..."
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                />
              </div>
              <button
                type="submit"
                disabled={addingRule}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#5FF7CE] text-[#041418] font-semibold text-sm inline-flex items-center justify-center gap-1.5 hover:bg-[#47E4BA] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Rule
              </button>
            </div>
            {ruleError && <p className="text-xs text-red-400">{ruleError}</p>}
          </form>

          <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl overflow-hidden divide-y divide-slate-800/70">
            {rules.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-slate-200">No custom keyword rules yet</p>
                <p className="text-xs text-slate-400 mt-1">
                  Add your first keyword rule above for instant replies or verified facts.
                </p>
              </div>
            ) : (
              rules.map((rule) => (
                <div
                  key={rule.id}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-sm font-semibold text-white break-words">
                        {rule.name}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="inline-flex items-center gap-1 text-xs text-slate-300">
                        {rule.mode === 'instant' ? (
                          <Zap className="w-3.5 h-3.5 text-amber-400" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-[#5FF7CE]" />
                        )}
                        {rule.mode === 'instant' ? 'Instant' : 'AI Hint'}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-xs font-mono text-slate-400 break-words [overflow-wrap:anywhere]">
                        {rule.keywords.join(', ')}
                      </span>
                    </div>
                    <p className="text-sm text-slate-300 break-words [overflow-wrap:anywhere]">
                      {rule.responseTemplate}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleRule(rule.id, !rule.enabled)}
                      className={`min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                        rule.enabled
                          ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      {rule.enabled ? 'Active' : 'Off'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteRule(rule.id)}
                      aria-label={`Delete ${rule.name}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-red-400 rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Sub-tab 5: Scheduled Messages */}
      {subTab === 'schedules' && (
        <div className="space-y-6 min-w-0">
          <form
            onSubmit={handleCreateScheduleSubmit}
            className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-white">Scheduled WhatsApp Messages</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Queue one-time, daily, or weekly reminders and updates to WhatsApp contacts or groups. Survives server restarts.
                </p>
              </div>
              {!waConnected && (
                <span className="text-xs text-amber-300 font-medium">
                  Link WhatsApp before scheduled send times
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Recipient Type
                </label>
                <select
                  value={schedTargetMode}
                  onChange={(e) => {
                    const modeVal = e.target.value as 'custom' | 'contact' | 'group';
                    setSchedTargetMode(modeVal);
                    setSchedTargetJid('');
                    setSchedTargetLabel('');
                  }}
                  className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100"
                >
                  <option value="custom">Phone Number or JID</option>
                  <option value="contact">Saved Contact</option>
                  <option value="group">Configured Group</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Target Recipient
                </label>
                {schedTargetMode === 'contact' ? (
                  <select
                    value={schedTargetJid}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSchedTargetJid(val);
                      const found = contacts.find((c) => `${c.phone}@s.whatsapp.net` === val);
                      setSchedTargetLabel(found?.name || val);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100"
                  >
                    <option value="">Select contact...</option>
                    {contacts
                      .filter((c) => Boolean(c.phone))
                      .map((c) => (
                        <option key={c.id} value={`${c.phone}@s.whatsapp.net`}>
                          {c.name} (+{c.phone})
                        </option>
                      ))}
                  </select>
                ) : schedTargetMode === 'group' ? (
                  <select
                    value={schedTargetJid}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSchedTargetJid(val);
                      const found = groupConfigs.find((g) => g.groupJid === val);
                      setSchedTargetLabel(found?.subject || val);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100"
                  >
                    <option value="">Select group...</option>
                    {groupConfigs.map((g) => (
                      <option key={g.id} value={g.groupJid}>
                        {g.subject}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={schedTargetJid}
                    onChange={(e) => {
                      setSchedTargetJid(e.target.value);
                      setSchedTargetLabel(e.target.value);
                    }}
                    placeholder="2348012345678"
                    className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Send At (Local Time)
                </label>
                <input
                  type="datetime-local"
                  value={schedSendAt}
                  onChange={(e) => setSchedSendAt(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-xs font-mono bg-[#060A13] border border-slate-800 rounded-xl text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Repeat Schedule
                </label>
                <select
                  value={schedRepeat}
                  onChange={(e) => setSchedRepeat(e.target.value as 'none' | 'daily' | 'weekly')}
                  className="w-full min-h-[42px] px-3 py-2 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100"
                >
                  <option value="none">One-Time</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                </select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Message Text
                </label>
                <input
                  type="text"
                  value={schedMessage}
                  onChange={(e) => setSchedMessage(e.target.value)}
                  placeholder="Write the WhatsApp message to send automatically..."
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500"
                />
              </div>
              <button
                type="submit"
                disabled={creatingSchedule}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#5FF7CE] text-[#041418] font-semibold text-sm inline-flex items-center justify-center gap-1.5 hover:bg-[#47E4BA] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                {creatingSchedule ? 'Scheduling...' : 'Schedule Message'}
              </button>
            </div>
            {scheduleError && <p className="text-xs text-red-400">{scheduleError}</p>}
          </form>

          <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl overflow-hidden divide-y divide-slate-800/70">
            {schedulesLoading ? (
              <div className="p-8 text-center text-xs text-slate-400">Loading scheduled tasks...</div>
            ) : schedules.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <Clock className="w-7 h-7 text-slate-600 mx-auto" />
                <p className="text-sm font-medium text-slate-200">No scheduled messages yet</p>
                <p className="text-xs text-slate-400">
                  Create a schedule above or send{' '}
                  <span className="font-mono text-[#5FF7CE]">{config.menuPrefix}schedule 30m Reminder text</span>{' '}
                  inside WhatsApp.
                </p>
              </div>
            ) : (
              schedules.map((task) => (
                <div
                  key={task.id}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-sm font-semibold text-white">{task.targetLabel}</span>
                      <span className="text-slate-600">·</span>
                      <span className="font-mono text-slate-400">
                        {new Date(task.sendAt).toLocaleString()}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-300 capitalize">{task.repeat}</span>
                      <span className="text-slate-600">·</span>
                      <span
                        className={`font-semibold ${
                          task.status === 'sent'
                            ? 'text-emerald-300'
                            : task.status === 'failed'
                              ? 'text-red-300'
                              : 'text-[#5FF7CE]'
                        }`}
                      >
                        {task.status}
                      </span>
                    </div>
                    <p className="text-sm text-slate-300 break-words [overflow-wrap:anywhere]">
                      {task.message}
                    </p>
                    {task.lastError && (
                      <p className="text-xs text-red-400">Error: {task.lastError}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {onToggleSchedule && (
                      <button
                        type="button"
                        onClick={async () => {
                          const updated = await onToggleSchedule(task.id, !task.enabled);
                          setSchedules(updated);
                        }}
                        className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl border cursor-pointer ${
                          task.enabled
                            ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                            : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}
                      >
                        {task.enabled ? 'Active' : 'Paused'}
                      </button>
                    )}
                    {onDeleteSchedule && (
                      <button
                        type="button"
                        onClick={async () => {
                          const updated = await onDeleteSchedule(task.id);
                          setSchedules(updated);
                        }}
                        aria-label={`Delete schedule for ${task.targetLabel}`}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-red-400 rounded-xl hover:bg-slate-800 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Contact Selection / Import Modal */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4">
          <div className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl bg-[#0B1220] border border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-white">Choose Contacts to Auto-Reply</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Select which contacts should be added to your Contacts list.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                aria-label="Close contact picker"
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-slate-800/80 flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={importSearch}
                  onChange={(e) => setImportSearch(e.target.value)}
                  placeholder="Search name or phone..."
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-xs bg-[#060A13] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]"
                />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const selectable = importCandidates
                      .filter((c) => !isAlreadyApproved(c))
                      .map((c) => c.key);
                    setSelectedImportKeys(new Set(selectable));
                  }}
                  className="min-h-[36px] px-3 py-1 text-xs font-semibold rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedImportKeys(new Set())}
                  className="min-h-[36px] px-3 py-1 text-xs font-semibold rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
              {importCandidates.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  No contacts found yet. You can also export a{' '}
                  <span className="font-mono text-slate-200">.vcf</span> file from your phone Contacts app and import it.
                </div>
              ) : (
                importCandidates
                  .filter((c) => {
                    const q = importSearch.trim().toLowerCase();
                    if (!q) return true;
                    return c.name.toLowerCase().includes(q) || c.phone.includes(q);
                  })
                  .map((c) => {
                    const already = isAlreadyApproved(c);
                    const checked = already || selectedImportKeys.has(c.key);
                    return (
                      <label
                        key={c.key}
                        className={`px-5 py-3 flex items-center justify-between gap-3 ${
                          already ? 'opacity-60 cursor-default' : 'hover:bg-slate-900/40 cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            disabled={already}
                            checked={checked}
                            onChange={() => {
                              if (already) return;
                              setSelectedImportKeys((prev) => {
                                const next = new Set(prev);
                                if (next.has(c.key)) next.delete(c.key);
                                else next.add(c.key);
                                return next;
                              });
                            }}
                            className="w-4 h-4 accent-[#5FF7CE] rounded shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-white truncate">{c.name}</p>
                            {c.phone && (
                              <p className="text-xs font-mono text-slate-400">+{c.phone}</p>
                            )}
                          </div>
                        </div>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {already ? 'Added' : c.source === 'whatsapp' ? 'WhatsApp' : 'Phone'}
                        </span>
                      </label>
                    );
                  })
              )}
            </div>

            <div className="px-5 py-4 border-t border-slate-800 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importingSelected || selectedImportKeys.size === 0}
                onClick={handleConfirmImport}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#5FF7CE] hover:bg-[#47E4BA] text-[#041418] text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {importingSelected
                  ? 'Importing...'
                  : `Import Selected (${selectedImportKeys.size})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
