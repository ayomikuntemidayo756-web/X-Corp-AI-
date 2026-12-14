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
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { readApiJson } from '../lib/api';
import type { ApprovedContact, BotConfig, ReplyRule, TonePreset } from '../types/bot';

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

interface RulesViewProps {
  config: BotConfig;
  rules: ReplyRule[];
  contacts: ApprovedContact[];
  onUpdateConfig: (patch: Partial<BotConfig>) => Promise<void>;
  onCreateRule: (rule: Omit<ReplyRule, 'id'>) => Promise<void>;
  onToggleRule: (id: string, enabled: boolean) => Promise<void>;
  onDeleteRule: (id: string) => Promise<void>;
  onAddContact: (data: {
    name: string;
    phone?: string;
    relationship: string;
    customInstruction: string;
  }) => Promise<void>;
  onUpdateContact: (id: string, patch: Partial<ApprovedContact>) => Promise<void>;
  onDeleteContact: (id: string) => Promise<void>;
}

type SubTab = 'rules' | 'contacts' | 'persona';

const TONE_OPTIONS: Array<{ value: TonePreset; label: string }> = [
  { value: 'casual', label: 'Personal' },
  { value: 'professional', label: 'Work' },
  { value: 'busy', label: 'Busy' },
  { value: 'concise', label: 'Ultra-Short' },
  { value: 'custom', label: 'Custom' },
];

export default function RulesView({
  config,
  rules,
  contacts,
  onUpdateConfig,
  onCreateRule,
  onToggleRule,
  onDeleteRule,
  onAddContact,
  onUpdateContact,
  onDeleteContact,
}: RulesViewProps) {
  const [subTab, setSubTab] = useState<SubTab>('rules');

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
  const [contactSearch, setContactSearch] = useState('');
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactNotice, setContactNotice] = useState<string | null>(null);
  const [addingContact, setAddingContact] = useState(false);

  // Import modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importLoading, setImportLoading] = useState(false);
  const [importSearch, setImportSearch] = useState('');
  const [importCandidates, setImportCandidates] = useState<ImportCandidate[]>([]);
  const [selectedImportKeys, setSelectedImportKeys] = useState<Set<string>>(new Set());
  const [importingSelected, setImportingSelected] = useState(false);
  const vcfInputRef = useRef<HTMLInputElement | null>(null);

  // Persona state
  const [botName, setBotName] = useState(config.botName);
  const [systemPrompt, setSystemPrompt] = useState(config.systemPrompt);
  const [maxWords, setMaxWords] = useState(config.maxWords);
  const [autoTagText, setAutoTagText] = useState(config.autoTagText);
  const [savingPersona, setSavingPersona] = useState(false);
  const [personaSaved, setPersonaSaved] = useState(false);
  const [personaError, setPersonaError] = useState<string | null>(null);

  useEffect(() => {
    setBotName(config.botName);
    setSystemPrompt(config.systemPrompt);
    setMaxWords(config.maxWords);
    setAutoTagText(config.autoTagText);
  }, [config.botName, config.systemPrompt, config.maxWords, config.autoTagText]);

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
      });
      setContactName('');
      setContactPhone('');
      setContactRel('');
      setContactNote('');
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
        botName: botName.trim() || 'X-Corp Bot',
        systemPrompt: systemPrompt.trim(),
        maxWords: Number(maxWords) || 45,
        autoTagText: autoTagText.trim() || '[Auto-reply]',
      });
      setPersonaSaved(true);
      setTimeout(() => setPersonaSaved(false), 2000);
    } catch (err) {
      setPersonaError(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setSavingPersona(false);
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
        setContactNotice('No WhatsApp contacts synced yet. Link WhatsApp and receive/send messages or open a group chat, then try again.');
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
          setSelectedImportKeys(new Set(list.filter((c) => !isAlreadyApproved(c)).map((c) => c.key)));
          setImportSearch('');
          setImportModalOpen(true);
          return;
        }
      } catch {
        // User cancelled or browser blocked native picker; fall back to .vcf file input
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
      setSelectedImportKeys(new Set(parsed.filter((c) => !isAlreadyApproved(c)).map((c) => c.key)));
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
      setContactNotice(`Imported ${addedCount} contact${addedCount === 1 ? '' : 's'} into your auto-reply list.`);
    } catch (err) {
      setContactError(err instanceof Error ? err.message : 'Failed to import selected contacts.');
    } finally {
      setImportingSelected(false);
    }
  }

  const filteredContacts = contacts.filter((c) => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      (c.phone ?? '').includes(q) ||
      c.relationship.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6 min-w-0">
      <div className="grid grid-cols-3 sm:inline-grid sm:grid-cols-3 gap-1.5 p-1.5 bg-[#0E1626] border border-slate-800/90 rounded-2xl w-full sm:w-auto">
        {(
          [
            { id: 'rules', label: 'Rules' },
            { id: 'contacts', label: 'Contacts' },
            { id: 'persona', label: 'Bot & Status' },
          ] as Array<{ id: SubTab; label: string }>
        ).map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[40px] px-2.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap truncate cursor-pointer ${
                active ? 'bg-[#6EF7D2] text-[#07131C]' : 'text-slate-300 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Sub-tab 1: Rules */}
      {subTab === 'rules' && (
        <div className="space-y-6 min-w-0">
          <form
            onSubmit={handleAddRule}
            className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4"
          >
            <div>
              <h2 className="text-base font-semibold text-white">Create Keyword Rule</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Instant rules reply immediately; AI Context Hints give Gemini verified facts when keywords appear.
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
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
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
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Match Type</label>
                <select
                  value={matchType}
                  onChange={(e) => setMatchType(e.target.value as 'contains' | 'exact')}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#6EF7D2]"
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
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#6EF7D2]"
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
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
                />
              </div>
              <button
                type="submit"
                disabled={addingRule}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#6EF7D2] text-[#07131C] font-semibold text-sm inline-flex items-center justify-center gap-1.5 hover:bg-[#57e5bf] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Rule
              </button>
            </div>
            {ruleError && <p className="text-xs text-red-400">{ruleError}</p>}
          </form>

          <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl overflow-hidden divide-y divide-slate-800/70">
            {rules.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-slate-200">No custom rules yet</p>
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
                      <span className="text-sm font-semibold text-white break-words">{rule.name}</span>
                      <span className="text-slate-600">·</span>
                      <span className="inline-flex items-center gap-1 text-xs text-slate-300">
                        {rule.mode === 'instant' ? (
                          <Zap className="w-3.5 h-3.5 text-amber-400" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-[#6EF7D2]" />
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
                          ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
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

      {/* Sub-tab 2: Contacts */}
      {subTab === 'contacts' && (
        <div className="space-y-6 min-w-0">
          <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-white">Who Receives Auto-Replies</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Choose whether the bot replies to everyone or only the contacts you select below.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig({ enforceServerAllowlist: !config.enforceServerAllowlist })
                }
                className={`min-h-[44px] px-4 py-2 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  config.enforceServerAllowlist
                    ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                    : 'bg-slate-800 text-slate-200 border-slate-700'
                }`}
              >
                {config.enforceServerAllowlist ? 'Approved Contacts Only' : 'Reply to Everyone'}
              </button>
            </div>

            <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleImportWhatsAppContacts}
                disabled={importLoading}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#6EF7D2] hover:bg-[#57e5bf] text-[#07131C] font-semibold text-xs inline-flex items-center gap-2 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Users className="w-4 h-4" />
                {importLoading ? 'Loading Contacts...' : 'Import from WhatsApp'}
              </button>

              <button
                type="button"
                onClick={handleImportPhoneContacts}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4 text-[#6EF7D2]" />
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

            {contactNotice && (
              <p className="text-xs text-[#6EF7D2]">{contactNotice}</p>
            )}
          </div>

          <form
            onSubmit={handleAddContactSubmit}
            className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Contact Name
                </label>
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Exact WhatsApp name"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  WhatsApp Number (optional)
                </label>
                <input
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="2348012345678"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Relationship
                </label>
                <input
                  type="text"
                  value={contactRel}
                  onChange={(e) => setContactRel(e.target.value)}
                  placeholder="Client, Friend, Family"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tone Guidance (optional)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={contactNote}
                    onChange={(e) => setContactNote(e.target.value)}
                    placeholder="Keep casual..."
                    className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
                  />
                  <button
                    type="submit"
                    disabled={addingContact}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#6EF7D2] text-[#07131C] font-semibold text-sm inline-flex items-center gap-1.5 hover:bg-[#57e5bf] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Add
                  </button>
                </div>
              </div>
            </div>
            {contactError && <p className="text-xs text-red-400">{contactError}</p>}
          </form>

          <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span className="text-xs text-slate-400 tabular-nums">
                {filteredContacts.length} contacts
              </span>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  placeholder="Search contacts..."
                  className="w-full min-h-[40px] pl-9 pr-3 py-1.5 text-xs bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
                />
              </div>
            </div>

            <div className="divide-y divide-slate-800/70">
              {filteredContacts.length === 0 ? (
                <div className="p-8 text-center">
                  <p className="text-sm font-medium text-slate-300">No contacts saved yet</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Add contacts above if you want per-contact tone instructions or an allowlist.
                  </p>
                </div>
              ) : (
                filteredContacts.map((c) => (
                  <div
                    key={c.id}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-white">{c.name}</span>
                        <span className="text-slate-600">·</span>
                        <span className="text-xs text-slate-300">{c.relationship}</span>
                        {c.phone && (
                          <>
                            <span className="text-slate-600">·</span>
                            <span className="text-xs font-mono text-slate-400">+{c.phone}</span>
                          </>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 truncate">
                        {c.customInstruction || 'Uses your default bot persona'}
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onUpdateContact(c.id, { enabled: !c.enabled })}
                        className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-xl border inline-flex items-center gap-1.5 cursor-pointer ${
                          c.enabled
                            ? 'bg-[#6EF7D2]/12 text-emerald-300 border-[#6EF7D2]/30'
                            : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}
                      >
                        {c.enabled ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                            Enabled
                          </>
                        ) : (
                          <>
                            <PauseCircle className="w-3.5 h-3.5 text-slate-500" />
                            Paused
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteContact(c.id)}
                        aria-label={`Delete ${c.name}`}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-red-400 rounded-xl hover:bg-slate-800 cursor-pointer"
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

      {/* Sub-tab 3: Bot Persona, Recovery & Status Controls */}
      {subTab === 'persona' && (
        <form
          onSubmit={handleSavePersona}
          className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-6 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white">Assistant Identity, Recovery & Status</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Customize how your bot replies, recovers deleted/View-Once items, and reacts to WhatsApp statuses.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingPersona}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#6EF7D2] text-[#07131C] font-semibold text-sm inline-flex items-center gap-2 hover:bg-[#57e5bf] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {personaSaved ? <Check className="w-4 h-4" /> : null}
              {savingPersona ? 'Saving...' : personaSaved ? 'Saved' : 'Save Changes'}
            </button>
          </div>
          {personaError && <p className="text-xs text-red-400">{personaError}</p>}

          <div className="space-y-4 min-w-0">
            <div className="p-4 rounded-xl bg-[#080D18] border border-slate-800/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-100">Bot Access Mode</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  {(config.botMode || 'public') === 'public'
                    ? 'Public: Contacts and groups can use menu commands and trigger auto-replies.'
                    : 'Private: Only you (the linked owner) can use commands; contacts receive no bot replies.'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ botMode: 'public' })}
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border inline-flex items-center gap-1.5 cursor-pointer ${
                    (config.botMode || 'public') === 'public'
                      ? 'bg-[#6EF7D2] text-[#07131C] border-[#6EF7D2]'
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
                      ? 'bg-amber-400 text-[#07131C] border-amber-400'
                      : 'bg-slate-900 text-slate-300 border-slate-700'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                  Private
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-2">Reply Tone</label>
              <div className="flex flex-wrap gap-2">
                {TONE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onUpdateConfig({ tone: opt.value })}
                    className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                      config.tone === opt.value
                        ? 'bg-[#6EF7D2] text-[#07131C] border-[#6EF7D2]'
                        : 'bg-[#080D18] text-slate-300 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Instructions for AI Replies
              </label>
              <textarea
                rows={4}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                className="w-full px-4 py-3 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#6EF7D2] leading-relaxed"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Bot Display Name
                </label>
                <input
                  type="text"
                  value={botName}
                  onChange={(e) => setBotName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#6EF7D2]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Max Words per Reply
                </label>
                <input
                  type="number"
                  min={8}
                  max={200}
                  value={maxWords}
                  onChange={(e) => setMaxWords(Number(e.target.value))}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-[#6EF7D2]"
                />
              </div>
            </div>

            {/* WhatsApp Status Auto-View & Auto-React */}
            <div className="pt-4 border-t border-slate-800/80 space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#6EF7D2]">
                <Eye className="w-4 h-4" />
                <span>WhatsApp Status Automation</span>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100">Auto-View Statuses</p>
                  <p className="text-xs text-slate-400">
                    Automatically open & mark contacts&apos; new WhatsApp Status updates as viewed
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ autoViewStatus: !config.autoViewStatus })}
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                    config.autoViewStatus
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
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
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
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
                              ? 'bg-[#6EF7D2] text-[#07131C] border-[#6EF7D2]'
                              : 'bg-[#080D18] text-slate-200 border-slate-800 hover:border-slate-700'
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

            {/* Anti-Delete & Media Protection */}
            <div className="pt-4 border-t border-slate-800/80 space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#6EF7D2]">
                <ShieldCheck className="w-4 h-4" />
                <span>Message Recovery & Media Protection</span>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100">Anti-Delete Recovery</p>
                  <p className="text-xs text-slate-400">
                    Recover deleted texts and media into your Vault before they vanish
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ antiDeleteEnabled: !config.antiDeleteEnabled })}
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                    config.antiDeleteEnabled
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {config.antiDeleteEnabled ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100">View-Once Capture</p>
                  <p className="text-xs text-slate-400">
                    Auto-save View-Once photos, videos, and voice notes to your Vault
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig({ antiViewOnceEnabled: !config.antiViewOnceEnabled })
                  }
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                    config.antiViewOnceEnabled
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {config.antiViewOnceEnabled ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100">Send Recovered Items to Me</p>
                  <p className="text-xs text-slate-400">
                    Forward recovered deleted &amp; View-Once items straight to your own WhatsApp chat
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig({ forwardRecoveredToSelf: !config.forwardRecoveredToSelf })
                  }
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                    config.forwardRecoveredToSelf
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {config.forwardRecoveredToSelf ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100">Auto-Save All Incoming Media</p>
                  <p className="text-xs text-slate-400">
                    Automatically save every incoming photo, video, and voice note into Vault
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ autoSaveMedia: !config.autoSaveMedia })}
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                    config.autoSaveMedia
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {config.autoSaveMedia ? 'On' : 'Off'}
                </button>
              </div>
            </div>

            {/* Chat Scopes & Memory */}
            <div className="pt-4 border-t border-slate-800/80 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100">Private Chat Auto-Replies</p>
                  <p className="text-xs text-slate-400">
                    Automatically read and reply to direct 1-on-1 WhatsApp chats
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig({ autoReplyPrivateChats: !config.autoReplyPrivateChats })
                  }
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                    config.autoReplyPrivateChats
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {config.autoReplyPrivateChats ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100">Group Chat Auto-Replies</p>
                  <p className="text-xs text-slate-400">
                    Allow AI auto-replies inside WhatsApp groups (bot menu commands still work when enabled)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ autoReplyGroups: !config.autoReplyGroups })}
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                    config.autoReplyGroups
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {config.autoReplyGroups ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100">Conversation Memory</p>
                  <p className="text-xs text-slate-400">
                    Uses recent turns with each contact so replies stay in context and never repeat
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig({ useConversationMemory: !config.useConversationMemory })
                  }
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                    config.useConversationMemory
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {config.useConversationMemory ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100">Append Auto-Reply Label</p>
                  <p className="text-xs text-slate-400">
                    Adds a short footer note so contacts know the reply was automated
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ appendAutoTag: !config.appendAutoTag })}
                  className={`min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl border shrink-0 cursor-pointer ${
                    config.appendAutoTag
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {config.appendAutoTag ? 'On' : 'Off'}
                </button>
              </div>

              {config.appendAutoTag && (
                <input
                  type="text"
                  value={autoTagText}
                  onChange={(e) => setAutoTagText(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 text-xs font-mono bg-[#080D18] border border-slate-800 rounded-xl text-slate-200 focus:outline-none focus:border-[#6EF7D2]"
                />
              )}
            </div>
          </div>
        </form>
      )}

      {/* Contact Selection / Import Modal */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4">
          <div className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl bg-[#0E1626] border border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-white">Choose Contacts to Auto-Reply</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Select which contacts should be added to your Approved Contacts list.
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
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-xs bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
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
                  No contacts found yet. You can also export a <span className="font-mono text-slate-200">.vcf</span> file from your phone Contacts app and import it.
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
                            className="w-4 h-4 accent-[#6EF7D2] rounded shrink-0"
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
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#6EF7D2] hover:bg-[#57e5bf] text-[#07131C] text-xs font-semibold disabled:opacity-50 cursor-pointer"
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
