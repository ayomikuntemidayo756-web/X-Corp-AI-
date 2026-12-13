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
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col justify-center items-center p-4 sm:p-6 overflow-x-hidden">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
        {/* Left Feature Summary */}
        <div className="lg:col-span-5 space-y-5 text-center lg:text-left min-w-0">
          <div className="inline-flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#0F2D27] border border-[#6EF7D2]/40 flex items-center justify-center">
              <span className="font-display text-lg font-bold text-[#6EF7D2]">X</span>
            </div>
            <span className="font-display text-xl font-bold text-white tracking-tight">
              X-Corp AI
            </span>
          </div>

          <h1 className="font-display text-2xl sm:text-3xl lg:text-[34px] font-bold text-white leading-tight tracking-tight">
            Your personal WhatsApp bot, linked in seconds.
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed max-w-md mx-auto lg:mx-0">
            Account sign-in uses your email & password, and you can pair any WhatsApp phone number right inside the app to auto-read, reply, view statuses, and recover deleted chats.
          </p>

          <div className="hidden sm:grid grid-cols-1 gap-3 pt-2 text-left max-w-md mx-auto lg:mx-0">
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-[#0E1626]/80 border border-slate-800/80">
              <Link2 className="w-4 h-4 text-[#6EF7D2] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-white">Link Any WhatsApp Number</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Connects via an 8-character Linked Device code—no developer tokens needed.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-[#0E1626]/80 border border-slate-800/80">
              <MessageSquareText className="w-4 h-4 text-[#6EF7D2] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-white">Smart Replies & Status Reactor</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Answers incoming chats naturally, views & reacts to statuses, and saves View-Once & deleted messages.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-[#0E1626]/80 border border-slate-800/80">
              <Sparkles className="w-4 h-4 text-[#6EF7D2] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-white">Built-In WhatsApp Menu</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Includes !menu, !vv, !save, !analyze, !poll, !translate, !joke, !8ball, and !ai.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Auth Card */}
        <div className="lg:col-span-7 w-full max-w-md mx-auto bg-[#0E1626] border border-slate-800/90 rounded-2xl p-5 sm:p-7 space-y-5 shadow-2xl min-w-0">
          {mode !== 'reset' && (
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#080D18] border border-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                  setNotice(null);
                }}
                className={`min-h-[42px] text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                  mode === 'signup'
                    ? 'bg-[#6EF7D2] text-[#07131C]'
                    : 'text-slate-300 hover:text-white'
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
                className={`min-h-[42px] text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                  mode === 'signin'
                    ? 'bg-[#6EF7D2] text-[#07131C]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Sign In
              </button>
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-xl bg-red-950/60 border border-red-800/70 flex items-start gap-2.5 text-xs text-red-200 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{error}</span>
            </div>
          )}

          {notice && (
            <div className="p-3.5 rounded-xl bg-emerald-950/50 border border-emerald-800/70 flex items-start gap-2.5 text-xs text-emerald-200 leading-relaxed">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{notice}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <>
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
                      className="w-full min-h-[46px] pl-10 pr-4 py-2.5 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Email Address (used to sign in)
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full min-h-[46px] pl-10 pr-4 py-2.5 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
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
                      className="text-xs text-[#6EF7D2] hover:underline cursor-pointer"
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
                    className="w-full min-h-[46px] pl-10 pr-4 py-2.5 text-sm bg-[#080D18] border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] rounded-xl bg-[#6EF7D2] text-[#07131C] font-semibold text-sm inline-flex items-center justify-center gap-2 hover:bg-[#57e5bf] active:scale-[0.99] disabled:opacity-50 transition-all cursor-pointer"
            >
              <span>
                {submitting
                  ? 'Please wait...'
                  : mode === 'signup'
                    ? 'Create Email Account'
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
      </div>
    </div>
  );
}
