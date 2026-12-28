import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Download,
  Package,
  Plus,
  ReceiptText,
  RefreshCw,
  Save,
  ShoppingBag,
  Store,
  Trash2,
} from 'lucide-react';
import type {
  BookingStatus,
  BusinessBooking,
  BusinessCatalogItem,
  BusinessFaqItem,
  BusinessOrder,
  BusinessProfile,
  BusinessSnapshot,
  CatalogItemCategory,
  OrderStatus,
} from '../types/bot';

interface BusinessViewProps {
  onFetchBusiness: () => Promise<BusinessSnapshot>;
  onSaveBusiness: (profile: BusinessProfile) => Promise<BusinessProfile>;
  onUpdateBookingStatus: (
    id: string,
    status: BookingStatus
  ) => Promise<{ bookings: BusinessBooking[]; customerNotified?: boolean }>;
  onDeleteBooking: (id: string) => Promise<BusinessBooking[]>;
  onUpdateOrderStatus: (
    id: string,
    status: OrderStatus
  ) => Promise<{ orders: BusinessOrder[]; customerNotified?: boolean }>;
  onDeleteOrder: (id: string) => Promise<BusinessOrder[]>;
  onExportBookingsCsv?: () => Promise<void>;
  onExportOrdersCsv?: () => Promise<void>;
}

type BusinessSubTab = 'setup' | 'catalog' | 'activity';

const CURRENCY_OPTIONS = ['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'KES', 'ZAR', 'CAD'];

const CURRENCY_SYMBOLS: Record<string, string> = {
  NGN: '₦',
  USD: '$',
  GBP: '£',
  EUR: '€',
  GHS: '₵',
  KES: 'KSh ',
  ZAR: 'R',
  CAD: 'CA$',
};

function formatMoney(amount: number, currency = 'NGN'): string {
  const code = (currency || 'NGN').trim().toUpperCase();
  const sym = CURRENCY_SYMBOLS[code] ?? `${code} `;
  const safe = Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
  const hasDecimals = Math.abs(safe % 1) > 0.001;
  const formatted = safe.toLocaleString('en-US', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return `${sym}${formatted}`;
}

function createEmptyProfile(): BusinessProfile {
  return {
    enabled: false,
    businessName: '',
    tagline: '',
    currency: 'NGN',
    operatingHours: 'Mon–Sat: 9:00 AM – 6:00 PM (Closed Sundays)',
    location: '',
    contactPhone: '',
    contactEmail: '',
    paymentInstructions: '',
    bookingEnabled: true,
    ordersEnabled: true,
    deliveryFee: 0,
    taxPercent: 0,
    notifyCustomersOnStatusChange: true,
    catalog: [],
    faqs: [],
  };
}

function humanBookingStatus(status: BookingStatus): string {
  if (status === 'pending') return 'Pending';
  if (status === 'confirmed') return 'Confirmed';
  if (status === 'completed') return 'Completed';
  return 'Cancelled';
}

function humanOrderStatus(status: OrderStatus): string {
  if (status === 'awaiting_payment') return 'Awaiting payment';
  if (status === 'paid') return 'Paid';
  if (status === 'preparing') return 'Preparing';
  if (status === 'completed') return 'Completed';
  return 'Cancelled';
}

function statusTextTone(status: BookingStatus | OrderStatus): string {
  if (status === 'completed' || status === 'paid' || status === 'confirmed') {
    return 'text-[#5FF7CE]';
  }
  if (status === 'preparing' || status === 'awaiting_payment' || status === 'pending') {
    return 'text-amber-300';
  }
  return 'text-rose-300';
}

export default function BusinessView({
  onFetchBusiness,
  onSaveBusiness,
  onUpdateBookingStatus,
  onDeleteBooking,
  onUpdateOrderStatus,
  onDeleteOrder,
  onExportBookingsCsv,
  onExportOrdersCsv,
}: BusinessViewProps) {
  const [subTab, setSubTab] = useState<BusinessSubTab>('setup');
  const [profile, setProfile] = useState<BusinessProfile>(createEmptyProfile);
  const [bookings, setBookings] = useState<BusinessBooking[]>([]);
  const [orders, setOrders] = useState<BusinessOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  // New FAQ draft fields
  const [faqQuestion, setFaqQuestion] = useState('');
  const [faqKeywords, setFaqKeywords] = useState('');
  const [faqAnswer, setFaqAnswer] = useState('');

  // New Catalog item draft fields
  const [itemName, setItemName] = useState('');
  const [itemCategory, setItemCategory] = useState<CatalogItemCategory>('service');
  const [itemPrice, setItemPrice] = useState('');
  const [itemDuration, setItemDuration] = useState('');
  const [itemDescription, setItemDescription] = useState('');
  const [itemInStock, setItemInStock] = useState(true);

  const load = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const snap = await onFetchBusiness();
        setProfile(snap.profile);
        setBookings(snap.bookings);
        setOrders(snap.orders);
        setDirty(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load business settings.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onFetchBusiness]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const updateProfileField = <K extends keyof BusinessProfile>(
    key: K,
    value: BusinessProfile[K]
  ) => {
    setProfile((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
    setNotice(null);
  };

  const handleSave = async (overrideProfile?: BusinessProfile) => {
    const target = overrideProfile ?? profile;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await onSaveBusiness(target);
      setProfile(saved);
      setDirty(false);
      setNotice('Business settings saved. Your WhatsApp bot is now using the updated details.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save business settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddFaq = () => {
    const question = faqQuestion.trim();
    const answer = faqAnswer.trim();
    if (!question || !answer) {
      setError('Enter both an FAQ question and answer before adding.');
      return;
    }
    const keywords = faqKeywords
      .split(',')
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 15);
    const nextFaq: BusinessFaqItem = {
      id: `faq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      question,
      keywords,
      answer,
    };
    const nextProfile: BusinessProfile = {
      ...profile,
      faqs: [...profile.faqs, nextFaq],
    };
    setProfile(nextProfile);
    setFaqQuestion('');
    setFaqKeywords('');
    setFaqAnswer('');
    setDirty(true);
    setError(null);
    setNotice('FAQ added. Save changes to apply to WhatsApp replies.');
  };

  const handleRemoveFaq = (id: string) => {
    setProfile((prev) => ({
      ...prev,
      faqs: prev.faqs.filter((f) => f.id !== id),
    }));
    setDirty(true);
    setNotice('FAQ removed. Save changes to update your bot.');
  };

  const handleUpdateFaq = (id: string, patch: Partial<BusinessFaqItem>) => {
    setProfile((prev) => ({
      ...prev,
      faqs: prev.faqs.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    }));
    setDirty(true);
    setNotice(null);
  };

  const handleAddCatalogItem = () => {
    const name = itemName.trim();
    if (!name) {
      setError('Enter a service or product name.');
      return;
    }
    const priceNum = Number(itemPrice);
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      setError('Enter a valid non-negative price.');
      return;
    }
    const durNum = itemDuration.trim() ? Number(itemDuration) : undefined;
    const durationMin =
      itemCategory === 'service' && typeof durNum === 'number' && Number.isFinite(durNum) && durNum > 0
        ? Math.min(1440, Math.round(durNum))
        : undefined;

    const newItem: BusinessCatalogItem = {
      id: `item_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      category: itemCategory,
      price: Math.round(priceNum * 100) / 100,
      description: itemDescription.trim().slice(0, 240),
      ...(durationMin ? { durationMin } : {}),
      inStock: itemInStock,
    };
    setProfile((prev) => ({
      ...prev,
      catalog: [...prev.catalog, newItem],
    }));
    setItemName('');
    setItemPrice('');
    setItemDuration('');
    setItemDescription('');
    setItemInStock(true);
    setDirty(true);
    setError(null);
    setNotice('Item added to catalog. Save changes to publish it to your bot.');
  };

  const handleUpdateCatalogItem = (id: string, patch: Partial<BusinessCatalogItem>) => {
    setProfile((prev) => ({
      ...prev,
      catalog: prev.catalog.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
    setDirty(true);
    setNotice(null);
  };

  const handleRemoveCatalogItem = (id: string) => {
    setProfile((prev) => ({
      ...prev,
      catalog: prev.catalog.filter((c) => c.id !== id),
    }));
    setDirty(true);
    setNotice('Catalog item removed. Save changes to publish.');
  };

  const handleBookingTransition = async (id: string, status: BookingStatus) => {
    setBusyId(`booking:${id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await onUpdateBookingStatus(id, status);
      setBookings(res.bookings);
      setNotice(
        `Booking ${id} marked as ${humanBookingStatus(status).toLowerCase()}${
          res.customerNotified ? ' — customer notified on WhatsApp.' : '.'
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update booking status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteBookingClick = async (id: string) => {
    const key = `booking:${id}`;
    if (confirmDeleteKey !== key) {
      setConfirmDeleteKey(key);
      return;
    }
    setBusyId(key);
    setError(null);
    setNotice(null);
    try {
      const next = await onDeleteBooking(id);
      setBookings(next);
      setConfirmDeleteKey(null);
      setNotice(`Deleted booking ${id}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete booking.');
    } finally {
      setBusyId(null);
    }
  };

  const handleOrderTransition = async (id: string, status: OrderStatus) => {
    setBusyId(`order:${id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await onUpdateOrderStatus(id, status);
      setOrders(res.orders);
      setNotice(
        `Order ${id} marked as ${humanOrderStatus(status).toLowerCase()}${
          res.customerNotified ? ' — customer notified on WhatsApp.' : '.'
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update order status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteOrderClick = async (id: string) => {
    const key = `order:${id}`;
    if (confirmDeleteKey !== key) {
      setConfirmDeleteKey(key);
      return;
    }
    setBusyId(key);
    setError(null);
    setNotice(null);
    try {
      const next = await onDeleteOrder(id);
      setOrders(next);
      setConfirmDeleteKey(null);
      setNotice(`Deleted order ${id}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete order.');
    } finally {
      setBusyId(null);
    }
  };

  const stats = useMemo(() => {
    const activeBookings = bookings.filter(
      (b) => b.status === 'pending' || b.status === 'confirmed'
    ).length;
    const openOrders = orders.filter(
      (o) => o.status === 'awaiting_payment' || o.status === 'paid' || o.status === 'preparing'
    ).length;
    const revenue = orders
      .filter((o) => o.status === 'paid' || o.status === 'preparing' || o.status === 'completed')
      .reduce((sum, o) => sum + (Number.isFinite(o.total) ? o.total : 0), 0);
    return { activeBookings, openOrders, revenue };
  }, [bookings, orders]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-36 deck-panel rounded-2xl animate-pulse" />
        <div className="h-72 deck-panel rounded-2xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-5 min-w-0">
      {/* Header Summary Panel */}
      <div className="deck-panel rounded-2xl p-4 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#5FF7CE]">
            <Store className="w-4 h-4 shrink-0" />
            <span>Local Business Automation</span>
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight">
            {profile.businessName.trim() || 'Shop, Bookings & Customer Care'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 leading-relaxed max-w-2xl">
            Configure your hours, exact prices, FAQs, and payment details so your WhatsApp bot answers warmly, schedules appointments, and takes verified orders automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={refreshing || saving}
            onClick={() => void load(true)}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 hover:border-slate-700 text-xs font-medium text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {subTab !== 'activity' && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="min-h-[40px] px-4 rounded-xl deck-primary-btn text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : dirty ? 'Save Changes' : 'Save'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Key Totals Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="deck-panel rounded-2xl p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Bot Mode
          </p>
          <p
            className={`mt-1.5 font-display text-lg font-bold ${
              profile.enabled ? 'text-[#5FF7CE]' : 'text-slate-300'
            }`}
          >
            {profile.enabled ? 'Active' : 'Off'}
          </p>
        </div>
        <div className="deck-panel rounded-2xl p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Catalog Items
          </p>
          <p className="mt-1.5 font-display text-lg font-bold text-white">
            {profile.catalog.length}
          </p>
        </div>
        <div className="deck-panel rounded-2xl p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Active Bookings
          </p>
          <p className="mt-1.5 font-display text-lg font-bold text-white">
            {stats.activeBookings}
          </p>
        </div>
        <div className="deck-panel rounded-2xl p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Paid / Completed Sales
          </p>
          <p className="mt-1.5 font-display text-lg font-bold text-[#5FF7CE] truncate">
            {formatMoney(stats.revenue, profile.currency)}
          </p>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-2 border-b border-slate-800/80 pb-2 overflow-x-auto">
        {(
          [
            { key: 'setup' as const, label: 'Setup & FAQ', icon: Store },
            { key: 'catalog' as const, label: `Catalog (${profile.catalog.length})`, icon: Package },
            {
              key: 'activity' as const,
              label: `Bookings & Orders (${bookings.length + orders.length})`,
              icon: CalendarClock,
            },
          ]
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setSubTab(tab.key)}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                active
                  ? 'bg-[#5FF7CE]/[0.10] text-[#5FF7CE] border-[#5FF7CE]/30'
                  : 'bg-transparent text-slate-300 border-transparent hover:bg-slate-800/45 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Inline Feedback */}
      {error && (
        <div className="px-4 py-3 rounded-xl bg-rose-950/35 border border-rose-500/35 text-xs text-rose-100 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span className="leading-relaxed break-words">{error}</span>
        </div>
      )}
      {notice && (
        <div className="px-4 py-3 rounded-xl bg-[#0C2623]/70 border border-[#5FF7CE]/30 text-xs text-[#C7FDEE] flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-[#5FF7CE] shrink-0 mt-0.5" />
          <span className="leading-relaxed break-words">{notice}</span>
        </div>
      )}

      {/* SUB-TAB 1: SETUP & FAQ */}
      {subTab === 'setup' && (
        <div className="space-y-5">
          <section className="deck-panel rounded-2xl p-4 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/75 pb-4">
              <div>
                <h3 className="font-display text-base font-semibold text-white">
                  Automation Controls
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Enable the business flows your WhatsApp assistant should handle for customers.
                </p>
              </div>
              <span
                className={`text-xs font-semibold ${
                  profile.enabled ? 'text-[#5FF7CE]' : 'text-slate-400'
                }`}
              >
                {dirty ? 'Unsaved changes' : profile.enabled ? 'Live on WhatsApp' : 'Paused'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                {
                  key: 'enabled' as const,
                  title: 'Business Mode',
                  desc: 'Answer hours, prices, location & FAQs using verified data.',
                },
                {
                  key: 'bookingEnabled' as const,
                  title: 'Appointment Booking',
                  desc: 'Collect name, service, date & time and confirm bookings.',
                },
                {
                  key: 'ordersEnabled' as const,
                  title: 'Sales & Checkout',
                  desc: 'Take orders, compute exact totals & verify receipts.',
                },
                {
                  key: 'notifyCustomersOnStatusChange' as const,
                  title: 'Customer Status Alerts',
                  desc: 'Auto-send warm WhatsApp updates when status changes.',
                },
              ].map((toggle) => {
                const active = profile[toggle.key];
                return (
                  <button
                    key={toggle.key}
                    type="button"
                    onClick={() => updateProfileField(toggle.key, !active)}
                    className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#5FF7CE]/[0.08] border-[#5FF7CE]/35'
                        : 'bg-[#060A13] border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white">{toggle.title}</span>
                      <span
                        className={`text-xs font-semibold ${
                          active ? 'text-[#5FF7CE]' : 'text-slate-500'
                        }`}
                      >
                        {active ? 'On' : 'Off'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">{toggle.desc}</p>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Business Name</span>
                <input
                  type="text"
                  value={profile.businessName}
                  onChange={(e) => updateProfileField('businessName', e.target.value)}
                  placeholder="e.g. Glow Studio Lagos"
                  maxLength={80}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Currency</span>
                <select
                  value={profile.currency}
                  onChange={(e) => updateProfileField('currency', e.target.value)}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white"
                >
                  {CURRENCY_OPTIONS.map((c) => (
                    <option key={c} value={c}>
                      {c} ({CURRENCY_SYMBOLS[c]?.trim() || c})
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5 md:col-span-2">
                <span className="text-xs font-medium text-slate-300">Tagline / Short Intro</span>
                <input
                  type="text"
                  value={profile.tagline}
                  onChange={(e) => updateProfileField('tagline', e.target.value)}
                  placeholder="e.g. Friendly haircuts, grooming & express home service"
                  maxLength={140}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Operating Hours</span>
                <input
                  type="text"
                  value={profile.operatingHours}
                  onChange={(e) => updateProfileField('operatingHours', e.target.value)}
                  placeholder="Mon–Sat: 9:00 AM – 6:00 PM"
                  maxLength={240}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Exact Location / Address</span>
                <input
                  type="text"
                  value={profile.location}
                  onChange={(e) => updateProfileField('location', e.target.value)}
                  placeholder="Street address, landmark, city"
                  maxLength={260}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Contact Phone</span>
                <input
                  type="text"
                  value={profile.contactPhone}
                  onChange={(e) => updateProfileField('contactPhone', e.target.value)}
                  placeholder="+234 800 000 0000"
                  maxLength={40}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Contact Email</span>
                <input
                  type="email"
                  value={profile.contactEmail}
                  onChange={(e) => updateProfileField('contactEmail', e.target.value)}
                  placeholder="hello@yourbusiness.com"
                  maxLength={120}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">
                  Standard Delivery Fee ({profile.currency})
                </span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={profile.deliveryFee}
                  onChange={(e) =>
                    updateProfileField('deliveryFee', Math.max(0, Number(e.target.value) || 0))
                  }
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Tax Rate (%)</span>
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="any"
                  value={profile.taxPercent}
                  onChange={(e) =>
                    updateProfileField(
                      'taxPercent',
                      Math.min(50, Math.max(0, Number(e.target.value) || 0))
                    )
                  }
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white"
                />
              </label>

              <label className="space-y-1.5 md:col-span-2">
                <span className="text-xs font-medium text-slate-300">
                  Checkout &amp; Payment Instructions
                </span>
                <textarea
                  rows={4}
                  value={profile.paymentInstructions}
                  onChange={(e) => updateProfileField('paymentInstructions', e.target.value)}
                  placeholder="Bank name, account number, account name, payment link, or cash-on-delivery policy..."
                  maxLength={600}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500 resize-y"
                />
              </label>
            </div>
          </section>

          {/* FAQs */}
          <section className="deck-panel rounded-2xl p-4 sm:p-6 space-y-5">
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                Customer Support FAQs
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Add answers to common questions so the bot responds accurately in a natural human tone.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#060A13] border border-slate-800/85 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={faqQuestion}
                  onChange={(e) => setFaqQuestion(e.target.value)}
                  placeholder="Question (e.g. Do you offer home delivery?)"
                  maxLength={160}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1220] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500"
                />
                <input
                  type="text"
                  value={faqKeywords}
                  onChange={(e) => setFaqKeywords(e.target.value)}
                  placeholder="Keywords (comma-separated, e.g. delivery, dispatch)"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1220] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500"
                />
              </div>
              <textarea
                rows={2}
                value={faqAnswer}
                onChange={(e) => setFaqAnswer(e.target.value)}
                placeholder="Verified answer..."
                maxLength={600}
                className="w-full px-3 py-2 rounded-xl bg-[#0B1220] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500 resize-y"
              />
              <button
                type="button"
                onClick={handleAddFaq}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#5FF7CE]/[0.12] hover:bg-[#5FF7CE]/[0.20] border border-[#5FF7CE]/30 text-xs font-semibold text-[#5FF7CE] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add FAQ</span>
              </button>
            </div>

            {profile.faqs.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No custom FAQs added yet. Hours, location, contact details, and catalog prices are already answered automatically.
              </p>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {profile.faqs.map((faq) => (
                  <div key={faq.id} className="py-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          value={faq.question}
                          onChange={(e) => handleUpdateFaq(faq.id, { question: e.target.value })}
                          className="w-full min-h-[38px] px-3 rounded-lg bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/50 outline-none text-sm font-medium text-white"
                        />
                        <input
                          type="text"
                          value={faq.keywords.join(', ')}
                          onChange={(e) =>
                            handleUpdateFaq(faq.id, {
                              keywords: e.target.value
                                .split(',')
                                .map((k) => k.trim().toLowerCase())
                                .filter(Boolean),
                            })
                          }
                          placeholder="Keywords (comma-separated)"
                          className="w-full min-h-[38px] px-3 rounded-lg bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/50 outline-none text-xs text-slate-300"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveFaq(faq.id)}
                        aria-label="Delete FAQ"
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-950/40 shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={faq.answer}
                      onChange={(e) => handleUpdateFaq(faq.id, { answer: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/50 outline-none text-xs text-slate-200 resize-y"
                    />
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUB-TAB 2: CATALOG */}
      {subTab === 'catalog' && (
        <div className="space-y-5">
          <section className="deck-panel rounded-2xl p-4 sm:p-6 space-y-4">
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                Add Service or Product
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Order totals are always calculated strictly from these verified prices on the server.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder="Item name (e.g. Executive Haircut)"
                maxLength={80}
                className="sm:col-span-2 min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500"
              />
              <select
                value={itemCategory}
                onChange={(e) => setItemCategory(e.target.value as CatalogItemCategory)}
                className="min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white"
              >
                <option value="service">Service</option>
                <option value="product">Product</option>
              </select>
              <input
                type="number"
                min="0"
                step="any"
                value={itemPrice}
                onChange={(e) => setItemPrice(e.target.value)}
                placeholder={`Price (${profile.currency})`}
                className="min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500"
              />
              {itemCategory === 'service' && (
                <input
                  type="number"
                  min="1"
                  max="1440"
                  value={itemDuration}
                  onChange={(e) => setItemDuration(e.target.value)}
                  placeholder="Duration (minutes, optional)"
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500"
                />
              )}
              <input
                type="text"
                value={itemDescription}
                onChange={(e) => setItemDescription(e.target.value)}
                placeholder="Short description (optional)"
                maxLength={240}
                className={`${
                  itemCategory === 'service' ? 'sm:col-span-2 lg:col-span-3' : 'sm:col-span-2 lg:col-span-4'
                } min-h-[42px] px-3.5 rounded-xl bg-[#060A13] border border-slate-800 focus:border-[#5FF7CE]/55 outline-none text-sm text-white placeholder:text-slate-500`}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={itemInStock}
                  onChange={(e) => setItemInStock(e.target.checked)}
                  className="accent-[#5FF7CE] w-4 h-4"
                />
                <span>Available / In stock</span>
              </label>
              <button
                type="button"
                onClick={handleAddCatalogItem}
                className="min-h-[38px] px-4 rounded-xl bg-[#5FF7CE]/[0.12] hover:bg-[#5FF7CE]/[0.20] border border-[#5FF7CE]/30 text-xs font-semibold text-[#5FF7CE] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add to Catalog</span>
              </button>
            </div>
          </section>

          <section className="deck-panel rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-800/80 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-white">
                Saved Catalog ({profile.catalog.length})
              </h3>
              <span className="text-xs text-slate-400">
                Customers can browse via <span className="text-slate-200 font-medium">!shop</span>
              </span>
            </div>

            {profile.catalog.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">
                No services or products listed yet. Add your first item above so customers can book or place orders right on WhatsApp.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {profile.catalog.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 sm:px-6 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) =>
                            handleUpdateCatalogItem(item.id, { name: e.target.value })
                          }
                          className="min-h-[38px] px-3 rounded-lg bg-[#060A13] border border-slate-800 text-sm font-medium text-white outline-none focus:border-[#5FF7CE]/50"
                        />
                        <select
                          value={item.category}
                          onChange={(e) =>
                            handleUpdateCatalogItem(item.id, {
                              category: e.target.value as CatalogItemCategory,
                            })
                          }
                          className="min-h-[38px] px-3 rounded-lg bg-[#060A13] border border-slate-800 text-xs text-slate-200 outline-none focus:border-[#5FF7CE]/50"
                        >
                          <option value="service">Service</option>
                          <option value="product">Product</option>
                        </select>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={item.price}
                          onChange={(e) =>
                            handleUpdateCatalogItem(item.id, {
                              price: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="min-h-[38px] px-3 rounded-lg bg-[#060A13] border border-slate-800 text-sm text-[#5FF7CE] font-semibold outline-none focus:border-[#5FF7CE]/50"
                        />
                      </div>
                      <input
                        type="text"
                        value={item.description}
                        onChange={(e) =>
                          handleUpdateCatalogItem(item.id, { description: e.target.value })
                        }
                        placeholder="Description"
                        className="w-full min-h-[36px] px-3 rounded-lg bg-[#060A13] border border-slate-800 text-xs text-slate-300 outline-none focus:border-[#5FF7CE]/50"
                      />
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateCatalogItem(item.id, { inStock: !item.inStock })
                        }
                        className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold cursor-pointer ${
                          item.inStock
                            ? 'bg-[#5FF7CE]/[0.08] border-[#5FF7CE]/30 text-[#5FF7CE]'
                            : 'bg-[#060A13] border-slate-800 text-slate-400'
                        }`}
                      >
                        {item.inStock ? 'Available' : 'Out of stock'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveCatalogItem(item.id)}
                        aria-label="Remove item"
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-950/40 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUB-TAB 3: BOOKINGS & ORDERS */}
      {subTab === 'activity' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {/* Bookings */}
          <section className="deck-panel rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-[#5FF7CE]" />
                <h3 className="font-display text-base font-semibold text-white">
                  Appointments ({bookings.length})
                </h3>
              </div>
              <div className="flex items-center gap-2">
                {onExportBookingsCsv && bookings.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void onExportBookingsCsv()}
                    className="min-h-[30px] px-2.5 rounded-lg bg-[#060A13] border border-slate-800 hover:border-[#5FF7CE]/40 text-[11px] font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                )}
                <span className="text-xs text-slate-400 hidden sm:inline">!bookings</span>
              </div>
            </div>

            {bookings.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">
                No appointments recorded yet. Customers can book in chat or with !book.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {bookings.map((b) => {
                  const delKey = `booking:${b.id}`;
                  const busy = busyId === delKey;
                  return (
                    <div key={b.id} className="p-4 sm:px-6 space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">
                            {b.serviceName}
                          </p>
                          <p className="text-xs text-slate-400">
                            {b.id} · {b.customerName}
                            {b.customerPhone ? ` (${b.customerPhone})` : ''}
                          </p>
                        </div>
                        <span className={`text-xs font-semibold shrink-0 ${statusTextTone(b.status)}`}>
                          {humanBookingStatus(b.status)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-200">
                        {b.date} at {b.time}
                        {b.servicePrice > 0
                          ? ` · ${formatMoney(b.servicePrice, profile.currency)}`
                          : ''}
                      </p>
                      {b.notes && <p className="text-xs text-slate-400">{b.notes}</p>}

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {b.status !== 'confirmed' && b.status !== 'completed' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleBookingTransition(b.id, 'confirmed')}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#060A13] border border-slate-700 hover:border-[#5FF7CE]/45 text-[11px] font-medium text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            Confirm
                          </button>
                        )}
                        {b.status !== 'completed' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleBookingTransition(b.id, 'completed')}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#5FF7CE]/[0.10] border border-[#5FF7CE]/30 text-[11px] font-semibold text-[#5FF7CE] cursor-pointer disabled:opacity-50"
                          >
                            Complete
                          </button>
                        )}
                        {b.status !== 'cancelled' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleBookingTransition(b.id, 'cancelled')}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#060A13] border border-slate-800 hover:border-rose-500/40 text-[11px] font-medium text-rose-300 cursor-pointer disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteBookingClick(b.id)}
                          className="min-h-[32px] px-2.5 rounded-lg bg-[#060A13] border border-slate-800 hover:border-rose-500/40 text-[11px] font-medium text-slate-400 hover:text-rose-300 cursor-pointer disabled:opacity-50 ml-auto"
                        >
                          {confirmDeleteKey === delKey ? 'Confirm delete' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Orders */}
          <section className="deck-panel rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-[#5FF7CE]" />
                <h3 className="font-display text-base font-semibold text-white">
                  Orders ({orders.length})
                </h3>
              </div>
              <div className="flex items-center gap-2">
                {onExportOrdersCsv && orders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void onExportOrdersCsv()}
                    className="min-h-[30px] px-2.5 rounded-lg bg-[#060A13] border border-slate-800 hover:border-[#5FF7CE]/40 text-[11px] font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                )}
                <span className="text-xs text-slate-400 hidden sm:inline">!orders</span>
              </div>
            </div>

            {orders.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">
                No orders recorded yet. Customers can order in chat or with !order.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {orders.map((o) => {
                  const delKey = `order:${o.id}`;
                  const busy = busyId === delKey;
                  return (
                    <div key={o.id} className="p-4 sm:px-6 space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">
                            {o.id} — {formatMoney(o.total, o.currency)}
                          </p>
                          <p className="text-xs text-slate-400">
                            {o.customerName}
                            {o.customerPhone ? ` (${o.customerPhone})` : ''}
                          </p>
                        </div>
                        <span className={`text-xs font-semibold shrink-0 ${statusTextTone(o.status)}`}>
                          {humanOrderStatus(o.status)}
                        </span>
                      </div>

                      <div className="text-xs text-slate-300 space-y-0.5">
                        {o.items.map((it, idx) => (
                          <p key={`${o.id}-${idx}`}>
                            {it.quantity}× {it.name} — {formatMoney(it.lineTotal, o.currency)}
                          </p>
                        ))}
                        {(o.deliveryFee > 0 || o.taxAmount > 0) && (
                          <p className="text-[11px] text-slate-400 pt-0.5">
                            Subtotal {formatMoney(o.subtotal, o.currency)}
                            {o.deliveryFee > 0
                              ? ` · Delivery ${formatMoney(o.deliveryFee, o.currency)}`
                              : ''}
                            {o.taxAmount > 0
                              ? ` · Tax ${formatMoney(o.taxAmount, o.currency)}`
                              : ''}
                          </p>
                        )}
                      </div>

                      {o.deliveryAddress && (
                        <p className="text-xs text-slate-400">Address: {o.deliveryAddress}</p>
                      )}
                      {o.paymentProofNote && (
                        <div className="px-3 py-2 rounded-lg bg-[#060A13] border border-amber-500/35 text-[11px] text-amber-200 flex items-start gap-2">
                          <ReceiptText className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
                          <span className="leading-relaxed break-words">{o.paymentProofNote}</span>
                        </div>
                      )}
                      {o.notes && <p className="text-xs text-slate-400">Note: {o.notes}</p>}

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {o.status === 'awaiting_payment' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleOrderTransition(o.id, 'paid')}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#5FF7CE]/[0.10] border border-[#5FF7CE]/30 text-[11px] font-semibold text-[#5FF7CE] cursor-pointer disabled:opacity-50"
                          >
                            Mark Paid
                          </button>
                        )}
                        {(o.status === 'paid' || o.status === 'awaiting_payment') && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleOrderTransition(o.id, 'preparing')}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#060A13] border border-slate-700 hover:border-[#5FF7CE]/45 text-[11px] font-medium text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            Preparing
                          </button>
                        )}
                        {o.status !== 'completed' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleOrderTransition(o.id, 'completed')}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#060A13] border border-slate-700 hover:border-[#5FF7CE]/45 text-[11px] font-medium text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            Complete
                          </button>
                        )}
                        {o.status !== 'cancelled' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleOrderTransition(o.id, 'cancelled')}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#060A13] border border-slate-800 hover:border-rose-500/40 text-[11px] font-medium text-rose-300 cursor-pointer disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteOrderClick(o.id)}
                          className="min-h-[32px] px-2.5 rounded-lg bg-[#060A13] border border-slate-800 hover:border-rose-500/40 text-[11px] font-medium text-slate-400 hover:text-rose-300 cursor-pointer disabled:opacity-50 ml-auto"
                        >
                          {confirmDeleteKey === delKey ? 'Confirm delete' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
