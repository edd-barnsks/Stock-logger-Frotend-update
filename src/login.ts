import './login.css';
import { enablePasswordToggles } from './password-toggle';

enablePasswordToggles();

function showLoader(text: string) {
  const loader = document.getElementById('loadingOverlay');
  if (loader) {
    const textEl = loader.querySelector('.loading-text');
    if (textEl) textEl.textContent = text;
    loader.classList.remove('hidden');
  }
}

function showError(msgId: string, text: string) {
  const msgEl = document.getElementById(msgId);
  if (msgEl) {
    msgEl.textContent = text;
    msgEl.classList.add('error', 'visible');

    msgEl.style.animation = 'none';
    msgEl.offsetHeight;
    msgEl.style.animation = 'shake 0.4s ease';
  }
}

function clearError(msgId: string) {
  const msgEl = document.getElementById(msgId);
  if (msgEl) {
    msgEl.textContent = '';
    msgEl.classList.remove('error', 'visible');
  }
}

let signInPending = false;
function setSignInPending(pending: boolean) {
  signInPending = pending;
  document.querySelectorAll<HTMLButtonElement>('#loginForm button[type="submit"]')
    .forEach((button) => { button.disabled = pending; });
}

function resetLoginControls() {
  setSignInPending(false);
  document.getElementById('loadingOverlay')?.classList.add('hidden');
}
resetLoginControls();
window.addEventListener('pageshow', resetLoginControls);

function authenticationErrorMessage(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  if (code === 'invalid_credentials') return 'Invalid email or password.';
  if (code === 'email_not_confirmed') return 'Please confirm your email address before signing in.';
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit') {
    return 'Too many attempts. Please wait a few minutes and try again.';
  }
  if (error instanceof Error && error.message.startsWith('Missing Supabase configuration.')) {
    return 'Sign-in is not configured. Please contact your administrator.';
  }
  return 'Unable to connect. Please try again.';
}

async function signIn() {
  const messageId = 'loginMsg';
  if (signInPending) return;
  clearError(messageId);
  const identifier = (
    document.getElementById('loginEmail') as HTMLInputElement
  )?.value.trim();

  const password = (
    document.getElementById('loginPassword') as HTMLInputElement
  )?.value;

  if (!identifier || !password) {
    showError(messageId, 'Please enter your email and password.');
    return;
  }

  if (!identifier.includes('@')) {
    showError(messageId, 'Please use your registered email address.');
    return;
  }

  setSignInPending(true);

  try {
    const { supabase } = await import('./supabase');
    const { data, error } = await supabase.auth.signInWithPassword({
      email: identifier,
      password,
    });

    if (error || !data.user) {
      showError(messageId, error ? authenticationErrorMessage(error) : 'Invalid email or password.');
      return;
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('username, role, active')
      .eq('id', data.user.id)
      .single();

    if (profileError || !profile || profile.active !== true || !['admin', 'employee'].includes(profile.role)) {
      localStorage.removeItem('wh-session');
      await supabase.auth.signOut({ scope: 'local' });
      showError(messageId, 'Your account is inactive or not configured.');
      return;
    }

    clearError(messageId);

    localStorage.setItem(
      'wh-session',
      JSON.stringify({
        username: profile.username || data.user.email,
        role: profile.role,
      })
    );

    showLoader(
      profile.role === 'admin'
        ? 'Authenticating as Admin...'
        : 'Authenticating as Cashier...'
    );

    window.location.href = '/app.html';
  } catch (error) {
    console.error('Login error:', error);
    document.getElementById('loadingOverlay')?.classList.add('hidden');
    showError(messageId, authenticationErrorMessage(error));
  } finally {
    setSignInPending(false);
  }
}

document.getElementById('loginForm')?.addEventListener('submit', (e) => {
  e.preventDefault();
  void signIn();
});

const resetOverlay = document.getElementById('resetModal') as HTMLElement;
const resetStep1   = document.getElementById('resetStep1') as HTMLElement;
const resetStep2   = document.getElementById('resetStep2') as HTMLElement;
const resetUsernameInput = document.getElementById('resetUsername') as HTMLInputElement;
const resetMsg     = document.getElementById('resetMsg') as HTMLElement;
const resetSuccessInfo = document.getElementById('resetSuccessInfo') as HTMLElement;

function openResetModal() {
  resetStep1.classList.remove('hidden');
  resetStep2.classList.add('hidden');
  resetUsernameInput.value = '';
  resetMsg.textContent = '';
  resetMsg.className = 'reset-msg';
  resetOverlay.classList.add('open');
  requestAnimationFrame(() => resetUsernameInput.focus());
}

function closeResetModal() {
  resetOverlay.classList.remove('open');
}

document.getElementById('forgotPassword')?.addEventListener('click', openResetModal);
document.getElementById('closeResetModal')?.addEventListener('click', closeResetModal);
document.getElementById('cancelResetModal')?.addEventListener('click', closeResetModal);

resetOverlay.addEventListener('click', (e) => {
  if (e.target === resetOverlay) closeResetModal();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && resetOverlay.classList.contains('open')) closeResetModal();
});

const confirmResetButton = document.getElementById('confirmReset') as HTMLButtonElement;

confirmResetButton?.addEventListener('click', async () => {
  if (confirmResetButton.disabled) return;
  const email = resetUsernameInput.value.trim();

  if (!email) {
    resetMsg.textContent = 'Please enter your registered email address.';
    resetMsg.className = 'reset-msg error';
    return;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    resetMsg.textContent = 'Please enter a valid email address.';
    resetMsg.className = 'reset-msg error';
    return;
  }

  confirmResetButton.disabled = true;
  confirmResetButton.textContent = 'Sending...';

  try {
    const { supabase } = await import('./supabase');
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password.html`,
    });

    if (error) {
      console.error('Password recovery error:', error);
      resetMsg.textContent = 'Unable to send the reset email. Please try again.';
      resetMsg.className = 'reset-msg error';
      return;
    }

    resetStep1.classList.add('hidden');
    resetStep2.classList.remove('hidden');
    resetSuccessInfo.textContent =
      'If an account matches that email, you will receive a password recovery link. Please check your inbox and spam folder.';
  } catch (error) {
    console.error('Password recovery error:', error);
    resetMsg.textContent = 'Unable to connect. Please try again.';
    resetMsg.className = 'reset-msg error';
  } finally {
    confirmResetButton.disabled = false;
    confirmResetButton.textContent = 'Reset';
  }
});

document.getElementById('closeResetSuccess')?.addEventListener('click', closeResetModal);

void import('./login-background')
  .then(({ initLoginBackground }) => initLoginBackground())
  .catch((error: unknown) => {
    console.error('The sign-in rack could not be initialized:', error);
  });
