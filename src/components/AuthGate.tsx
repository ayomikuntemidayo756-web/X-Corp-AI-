import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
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

type AuthMode = 'signin' | 'signup' | 'reset';

function mapAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Switch to Sign In instead.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password. Please check your credentials and try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is disabled in Firebase Console. Open Authentication → Sign-in method and enable Email/Password.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    default:
      return err instanceof Error ? err.message : 'Authentication failed. Please try again.';
  }
}

export default function AuthGate() {
  const [mode, setMode] = useState<AuthMode>('signup');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
              Sign in with email and pair any WhatsApp number inside the app for automatic AI replies, voice notes, free GIF reactions, chat games, and deleted message recovery.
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
          )}

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-950/40 border border-rose-500/35 flex items-start gap-2.5 text-xs text-rose-200 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{error}</span>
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
