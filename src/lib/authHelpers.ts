import { GoogleAuthProvider } from 'firebase/auth';

export function createGoogleProvider(loginHint?: string | null): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  const params: Record<string, string> = {
    prompt: 'select_account',
  };
  const trimmedHint = typeof loginHint === 'string' ? loginHint.trim() : '';
  if (trimmedHint) {
    params.login_hint = trimmedHint;
  }
  provider.setCustomParameters(params);
  return provider;
}

export function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isPopupBlockedOrCancelledError(err: unknown): boolean {
  const code = (err as { code?: string })?.code ?? '';
  return (
    code === 'auth/popup-blocked' ||
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    code === 'auth/operation-not-supported-in-this-environment'
  );
}

export function isUnauthorizedDomainError(err: unknown): boolean {
  const code = (err as { code?: string })?.code ?? '';
  return code === 'auth/unauthorized-domain';
}

export function mapAuthError(err: unknown, context: 'signin' | 'verify' = 'signin'): string {
  const code = (err as { code?: string })?.code ?? '';
  const hostname = typeof window !== 'undefined' ? window.location.hostname : 'this domain';

  switch (code) {
    case 'auth/email-already-in-use':
      return context === 'verify'
        ? 'That Google email already has its own account. Tap "Sign Out & Use Google" to sign in directly with Google.'
        : 'An account with this email already exists. Switch to Sign In instead.';
    case 'auth/credential-already-in-use':
    case 'auth/provider-already-linked':
      return 'That Google account is already linked. Tap "Sign Out & Use Google" to sign in directly with Google.';
    case 'auth/account-exists-with-different-credential':
      return 'This email already uses a password account. Sign in with your email and password, then verify inside the dashboard.';
    case 'auth/unauthorized-domain':
      return `Google sign-in is not enabled for "${hostname}" yet. Add "${hostname}" in Firebase Console → Authentication → Settings → Authorized domains, or use Send Email Link.`;
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return isRunningInIframe()
        ? 'Google sign-in popup closed before finishing. Allow popups or tap "Open in Full Tab" and try again.'
        : 'Google sign-in popup closed before finishing. Try again or tap "Try Google Redirect".';
    case 'auth/popup-blocked':
      return isRunningInIframe()
        ? 'Your browser blocked the Google popup inside this preview frame. Allow popups or tap "Open in Full Tab".'
        : 'Your browser blocked the Google popup. Allow popups or tap "Try Google Redirect".';
    case 'auth/operation-not-supported-in-this-environment':
      return 'Popup sign-in is unsupported in this browser view. Open this page in Chrome/Safari or use Send Email Link.';
    case 'auth/requires-recent-login':
      return 'Please sign out and sign back in with "Continue with Google" to refresh your session.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password. Please check your credentials and try again.';
    case 'auth/operation-not-allowed':
      return 'This sign-in provider is disabled in Firebase Console. Open Authentication → Sign-in method to enable it.';
    case 'auth/network-request-failed':
      return 'Network request failed while reaching Google Auth. Check your internet connection and retry.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    default:
      return err instanceof Error ? err.message : 'Authentication failed. Please try again.';
  }
}
