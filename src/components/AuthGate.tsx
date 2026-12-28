import React, { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  sendPasswordResetEmail,
  updateProfile,
} from 'firebase/auth';
import {
  Mail,
  Lock,
  User,
  ArrowRight,
  AlertTriangle,
  CheckCircle2,
  Link2,
  MessageSquareText,
  Sparkles,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  createGoogleProvider,
  isPopupBlockedOrCancelledError,
  isRunningInIframe,
  mapAuthError,
} from '../lib/authHelpers';

type AuthMode = 'signin' | 'signup' | 'reset';

export default function AuthGate() {
  const [mode, setMode] = useState<AuthMode>('signup');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showPopupFallback, setShowPopupFallback] = useState(false);

  useEffect(() => {
    let active = true;
    getRedirectResult(auth).catch((err) => {
      if (!active) return;
      setError(mapAuthError(err, 'signin'));
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleGoogleRedirect() {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const provider = createGoogleProvider(email.trim() || null);
      await signInWithRedirect(auth, provider);
    } catch (err) {
      setError(mapAuthError(err, 'signin'));
      setSubmitting(false);
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setNotice(null);
    setShowPopupFallback(false);
    setSubmitting(true);
    try {
      const provider = createGoogleProvider(email.trim() || null);
      await signInWithPopup(auth, provider);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-blocked' && !isRunningInIframe()) {
        try {
          const provider = createGoogleProvider(email.trim() || null);
          await signInWithRedirect(auth, provider);
          return;
        } catch (redirectErr) {
          setError(mapAuthError(redirectErr, 'signin'));
          return;
        }
      }
      if (isPopupBlockedOrCancelledError(err)) {
        setShowPopupFallback(true);
      }
      setError(mapAuthError(err, 'signin'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Please enter your email address.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'reset') {
        await sendPasswordResetEmail(auth, cleanEmail);
        setNotice('Password reset instructions sent to your email.');
        return;
      }

      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }

      if (mode === 'signup') {
        const cleanName = displayName.trim() || cleanEmail.split('@')[0] || 'User';
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        await updateProfile(cred.user, { displayName: cleanName });
      } else {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      }
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#05080F] command-grid-bg text-slate-100 flex flex-col justify-center items-center p-4 sm:p-6 overflow-x-hidden">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Left Feature Summary */}
        <div className="lg:col-span-5 space-y-6 text-center lg:text-left min-w-0">
          <div className="inline-flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0C2623] border border-[#5FF7CE]/40 flex items-center justify-center shadow-[inset_0_1px_0_rgba(95,247,206,0.3)]">
              <span className="font-display text-base font-bold text-[#5FF7CE]">X</span>
            </div>
            <span className="font-display text-xl font-bold text-white tracking-tight">
              X-Corp <span className="text-[#5FF7CE]">AI</span>
            </span>
          </div>

          <div className="space-y-2.5">
            <h1 className="font-display text-2xl sm:text-3xl lg:text-[34px] font-bold text-white leading-[1.15] tracking-tight">
              Your personal WhatsApp command deck.
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed max-w-md mx-auto lg:mx-0">
              Sign in with Google or email and pair any WhatsApp number inside the app for automatic AI replies, voice notes, free GIF reactions, chat games, and deleted message recovery.
            </p>
          </div>

          <div className="hidden sm:block divide-y divide-slate-800/70 border-t border-slate-800/70 pt-1 text-left max-w-md mx-auto lg:mx-0">
            <div className="flex items-start gap-3 py-3.5">
              <Link2 className="w-4 h-4 text-[#5FF7CE] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-white">Direct Linked Device Pairing</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Connects via an 8-character WhatsApp code with zero developer tokens.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 py-3.5">
              <MessageSquareText className="w-4 h-4 text-[#5FF7CE] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-white">Adaptive Replies &amp; Vault Recovery</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Free-tier Gemini failover, call blocking, status tools, and private recovery vault.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 py-3.5">
              <Sparkles className="w-4 h-4 text-[#5FF7CE] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-white">Built-In Commands &amp; Games</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Includes !menu, !vv, !save, !translate, !poll, !ai, and free GIF reactions.
                </p>
              </div>
            </div>
          </div>

          <p className="hidden lg:block text-[11px] text-slate-500">
            Created by Temidayo Ayomide Odunayo
          </p>
        </div>

        {/* Right Auth Card */}
        <div className="lg:col-span-7 w-full max-w-md mx-auto deck-panel rounded-2xl p-5 sm:p-7 space-y-5 min-w-0">
          {mode !== 'reset' && (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleGoogleSignIn()}
                className="w-full min-h-[46px] px-4 rounded-xl bg-white hover:bg-slate-100 text-slate-900 font-semibold text-sm inline-flex items-center justify-center gap-2.5 disabled:opacity-50 cursor-pointer"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>Continue with Google</span>
              </button>

              <div className="flex items-center gap-3 text-[11px] uppercase tracking-wider text-slate-500">
                <span className="h-px flex-1 bg-slate-800" />
                <span>or email</span>
                <span className="h-px flex-1 bg-slate-800" />
              </div>

              <div className="grid grid-cols-2 gap-1 p-1 bg-[#060A13] border border-slate-800/90 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setError(null);
                    setNotice(null);
                  }}
                  className={`min-h-[42px] text-xs sm:text-sm font-semibold rounded-lg transition-all cursor-pointer ${
                    mode === 'signup'
                      ? 'deck-primary-btn'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Create Account
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                    setNotice(null);
                  }}
                  className={`min-h-[42px] text-xs sm:text-sm font-semibold rounded-lg transition-all cursor-pointer ${
                    mode === 'signin'
                      ? 'deck-primary-btn'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Sign In
                </button>
              </div>
            </>
          )}

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-950/40 border border-rose-500/35 space-y-2 text-xs text-rose-200 leading-relaxed">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span className="break-words min-w-0">{error}</span>
              </div>
              {showPopupFallback && (
                <div className="flex flex-wrap gap-2 pl-6">
                  {isRunningInIframe() ? (
                    <a
                      href={typeof window !== 'undefined' ? window.location.href : '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold"
                    >
                      Open in Full Tab
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleGoogleRedirect()}
                      className="inline-flex items-center px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Try Google Redirect
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {notice && (
            <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-500/35 flex items-start gap-2.5 text-xs text-emerald-200 leading-relaxed">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{notice}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Your Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Ayomikun"
                    className="w-full min-h-[46px] pl-10 pr-4 py-2.5 text-sm deck-input rounded-xl text-slate-100 placeholder-slate-500"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full min-h-[46px] pl-10 pr-4 py-2.5 text-sm deck-input rounded-xl text-slate-100 placeholder-slate-500"
                />
              </div>
            </div>

            {mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-300">Password</label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('reset');
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-xs text-[#5FF7CE] hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full min-h-[46px] pl-10 pr-4 py-2.5 text-sm deck-input rounded-xl text-slate-100 placeholder-slate-500"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] rounded-xl deck-primary-btn font-semibold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <span>
                {submitting
                  ? 'Please wait...'
                  : mode === 'signup'
                    ? 'Create Account'
                    : mode === 'signin'
                      ? 'Sign In'
                      : 'Send Reset Email'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {mode === 'reset' && (
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
                setNotice(null);
              }}
              className="w-full text-center text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Back to Sign In
            </button>
          )}
        </div>

        <p className="lg:hidden text-center text-[11px] text-slate-500">
          Created by Temidayo Ayomide Odunayo
        </p>
      </div>
    </div>
  );
}
