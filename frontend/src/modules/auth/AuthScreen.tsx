import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, ShieldCheck } from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { useAppStore } from '../../stores/app-store';
import type { AuthSession } from '../../types/domain';
import { AuthShowcasePanel } from './AuthShowcasePanel';
import { PasswordRecoveryView } from './PasswordRecoveryView';
import { getDesktopPosBridge } from '../../lib/posOffline';

export type AuthPortal = 'admin' | 'manager' | 'branch_manager' | 'cashier' | 'online-shop';

const DEMO_ACCOUNTS: Array<{
  portal: AuthPortal;
  role: string;
  name: string;
  email: string;
  password: string;
  scope: string;
}> = [
  {
    portal: 'admin',
    role: 'Admin',
    name: 'Elena Rostova',
    email: 'admin@argivitstore.com',
    password: 'Argivit2026!',
    scope: 'Full system · Stock Balances · Ledger · AI Analyst',
  },
  {
    portal: 'manager',
    role: 'Loan Processor',
    name: 'Marco Santos',
    email: 'manager@argivitstore.com',
    password: 'Argivit2026!',
    scope: 'Loan Ledger · Approvals · Disbursements · Repayments',
  },
  {
    portal: 'cashier',
    role: 'Cashier',
    name: 'Lea Mendoza',
    email: 'cashier@argivitstore.com',
    password: 'Argivit2026!',
    scope: 'POS Terminal · Register · Sales & Returns',
  },
  {
    portal: 'online-shop',
    role: 'Shareholder',
    name: 'Mateo Cruz',
    email: 'mateo@argivitstore.com',
    password: 'Argivit2026!',
    scope: 'Online Shop · Membership · Loans (6× Capital)',
  },
];

interface EmailChallenge {
  mfa_required: true;
  challenge_id: string;
  email_hint: string;
  expires_in: number;
}

interface CaptchaChallenge {
  challenge_token: string;
  prompt: string;
  expires_in: number;
}

export function AuthScreen({
  portal = 'online-shop',
  sellerSignup = false,
  onSellerSignup,
  onBackToPortal,
}: {
  portal?: AuthPortal;
  sellerSignup?: boolean;
  onSellerSignup?: () => void;
  onBackToPortal?: () => void;
}) {
  const setSession = useAppStore((s) => s.setSession);
  const allowRegistration = portal === 'online-shop';
  const [mode, setMode] = useState<'login' | 'register'>(sellerSignup ? 'register' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const desktopRegister = Boolean(getDesktopPosBridge());
  const portalRole = portal === 'branch_manager' || (desktopRegister && (portal === 'cashier' || portal === 'admin'))
    ? portal : undefined;
  const rememberCashier = desktopRegister && portalRole === 'cashier';
  const enrollmentPassword = useRef('');
  const [remember, setRemember] = useState(false);
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [countryCode, setCountryCode] = useState('+63');
  const [contactNumber, setContactNumber] = useState('');
  const [address, setAddress] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [touchedErrors, setTouchedErrors] = useState<Record<string, string>>({});
  const [challenge, setChallenge] = useState<EmailChallenge | null>(null);
  const [code, setCode] = useState('');
  const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const sampleAccounts = portalRole ? DEMO_ACCOUNTS.filter((account) => account.portal === portal) : [
    ...DEMO_ACCOUNTS.filter((account) => account.portal === portal),
    ...DEMO_ACCOUNTS.filter((account) => account.portal !== portal),
  ];

  useEffect(() => {
    let active = true;
    void apiRequest<{ password_recovery?: boolean }>('/auth/config')
      .then((res) => {
        if (active) {
          setRecoveryAvailable(res.data.password_recovery === true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  function validateField(field: string, value: string) {
    let msg = '';
    if (field === 'email') {
      if (!value.trim()) msg = 'Email address is required.';
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) msg = 'Enter a valid email address.';
    } else if (field === 'password') {
      if (!value) msg = 'Password is required.';
      else if (mode === 'register') {
        if (value.length < 8) msg = 'Password must be at least 8 characters.';
        else if (!/[A-Z]/.test(value) || !/[a-z]/.test(value) || !/[0-9]/.test(value) || !/[^A-Za-z0-9]/.test(value)) {
          msg = 'Include uppercase, lowercase, number, and symbol.';
        }
      }
    } else if (field === 'first_name' && !value.trim()) {
      msg = 'First name is required.';
    } else if (field === 'last_name' && !value.trim()) {
      msg = 'Last name is required.';
    }
    setTouchedErrors((prev) => ({ ...prev, [field]: msg }));
  }

  function formatPhoneInput(raw: string): string {
    const digits = raw.replace(/\D/g, '').slice(0, 10);
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)} ${digits.slice(3)}`;
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  }

  async function refreshCaptcha() {
    try {
      const res = await apiRequest<CaptchaChallenge>('/auth/captcha');
      setCaptcha(res.data);
      setCaptchaAnswer('');
    } catch {
      // Keep existing challenge if offline
    }
  }

  function showError(error: unknown) {
    setErrorMsg(error instanceof Error ? error.message : 'Authentication failed. Please retry.');
    if (error instanceof ApiError) {
      setFieldErrors(error.errors ?? {});
      const payload = error.data as { captcha_required?: boolean; captcha?: CaptchaChallenge } | null | undefined;
      if (payload?.captcha_required && payload.captcha) {
        setCaptcha(payload.captcha);
        setCaptchaAnswer('');
      }
    } else {
      setFieldErrors({});
    }
  }

  async function finishSignIn(result: AuthSession) {
    const desktop = getDesktopPosBridge();
    if (rememberCashier && desktop) {
      try {
        const user = await desktop.localEnroll(result.token, enrollmentPassword.current);
        setSession({ user, token: '', local_cashier: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Cashier enrollment failed.';
        throw new Error(message.replace(/^Error invoking remote method ['"]cashier:local-enroll['"]:\s*(?:Error:\s*)?/, ''));
      } finally {
        enrollmentPassword.current = '';
      }
      return;
    }
    setSession(result);
  }

  async function completePasswordStep(result: AuthSession | EmailChallenge, targetEmail: string) {
    if ('mfa_required' in result) {
      setEmail(targetEmail);
      setPassword('');
      setCode('');
      setChallenge(result);
      return;
    }
    await finishSignIn(result);
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge || loading || code.length !== 6) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const response = await apiRequest<AuthSession>('/auth/mfa/verify', {
        method: 'POST', body: JSON.stringify({ challenge_id: challenge.challenge_id, code }),
      });
      await finishSignIn(response.data);
    } catch (error) {
      showError(error);
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(targetEmail: string, targetPassword: string, renew = false) {
    setLoading(true);
    setErrorMsg(null);
    setFieldErrors({});
    setTouchedErrors({});
    try {
      const desktop = getDesktopPosBridge();
      if (rememberCashier && desktop && !renew) {
        const user = await desktop.localSignIn(targetEmail, targetPassword);
        if (user) {
          setSession({ user, token: '', local_cashier: true });
          return;
        }
      }
      if (rememberCashier) enrollmentPassword.current = targetPassword;
      const res = await apiRequest<AuthSession | EmailChallenge>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: targetEmail,
          password: targetPassword,
          remember: rememberCashier || remember,
          ...(portalRole ? { portal_role: portalRole } : {}),
          ...(captcha ? { captcha_token: captcha.challenge_token, captcha_answer: captchaAnswer.trim() } : {}),
        }),
      });
      setCaptcha(null);
      setCaptchaAnswer('');
      await completePasswordStep(res.data, targetEmail);
    } catch (err) {
      enrollmentPassword.current = '';
      showError(err);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (mode === 'login') {
      await handleLogin(email, password);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setFieldErrors({});
    try {
      const fullContact = contactNumber.trim() ? `${countryCode} ${contactNumber.trim()}` : '';
      const profile = { first_name: firstName, last_name: lastName, contact_number: fullContact, address };
      const res = await apiRequest<AuthSession | EmailChallenge>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ ...profile, email, password }),
      });
      await completePasswordStep(res.data, email);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }

  if (recovering) {
    return <PasswordRecoveryView emailSuggestion={email} onBack={() => setRecovering(false)} />;
  }

  if (challenge) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#F7F9F8] p-5">
        <section aria-labelledby="email-code-title" className="w-full max-w-md space-y-5 rounded-2xl border border-[#E2E8E4] bg-white p-6 sm:p-8">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-[#166534]">
            <ShieldCheck aria-hidden="true" className="h-5 w-5" />
          </div>
          <div>
            <h1 id="email-code-title" className="text-2xl font-bold text-slate-950">Check your email</h1>
            <p id="email-code-hint" className="mt-2 break-words text-sm text-slate-600">Enter the six-digit code sent to {challenge.email_hint}. It expires in {Math.ceil(challenge.expires_in / 60)} minutes.</p>
          </div>
          <form onSubmit={verifyCode} className="space-y-4">
            <label htmlFor="email-code" className="block text-sm font-semibold text-slate-800">
              Verification code
              <input id="email-code" autoFocus autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required
                value={code} onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, ''))} aria-invalid={Boolean(errorMsg)}
                aria-describedby={errorMsg ? 'email-code-hint email-code-error' : 'email-code-hint'}
                className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 px-4 font-mono text-xl tracking-[0.3em] focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-emerald-100" />
            </label>
            {errorMsg && <p id="email-code-error" role="alert" className="text-sm text-red-700">{errorMsg}</p>}
            <button type="submit" disabled={loading || code.length !== 6} className="min-h-11 w-full rounded-xl bg-[#15803D] px-4 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-50">
              {loading ? 'Verifying…' : 'Verify and sign in'}
            </button>
            <button type="button" disabled={loading} onClick={() => { setChallenge(null); setCode(''); setErrorMsg(null); setFieldErrors({}); setMode('login'); }}
              className="min-h-11 w-full text-sm font-semibold text-[#14532D] underline underline-offset-4 disabled:opacity-50">Back to sign in</button>
          </form>
        </section>
      </main>
    );
  }

  const portalMeta = {
    admin: {
      title: 'Admin login',
      subtitle: 'Sign in to cooperative administration, inventory, approvals, and governance.',
    },
    manager: {
      title: 'Loan Processor login',
      subtitle: 'Sign in to access the cooperative Loan Ledger, approvals, disbursements, and repayments.',
    },
    branch_manager: {
      title: 'Branch Manager login',
      subtitle: 'Sign in to manage cashier accounts at your branch.',
    },
    cashier: {
      title: 'Cashier POS login',
      subtitle: 'Sign in to operate the POS register, offline queue, and pre-order pickup.',
    },
    'online-shop': {
      title: mode === 'login' ? 'Online Shop sign in' : 'New shareholder registration',
      subtitle:
        mode === 'login'
          ? 'Sign in to browse the cooperative online shop, orders, and member loans.'
          : 'Public accounts default to Shareholder membership and require loan processor verification.',
    },
  }[portal];

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F9F8] text-[#0F172A] lg:grid lg:grid-cols-12">
      <AuthShowcasePanel />

      {/* Right Authentication Form Column */}
      <main className="flex flex-1 flex-col justify-center px-5 py-8 sm:px-8 sm:py-10 lg:col-span-6 lg:px-10 xl:px-14">
        <div className="mx-auto w-full max-w-md space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {onBackToPortal ? (
              <button
                type="button"
                onClick={onBackToPortal}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D] hover:text-[#166534]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to portal selection
              </button>
            ) : <span />}

            {allowRegistration ? (
              <div className="inline-flex rounded-lg border border-[#E2E8E4] bg-white p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setErrorMsg(null);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    mode === 'login'
                      ? 'bg-[#15803D] text-white'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setErrorMsg(null);
                    setEmail('');
                    setPassword('');
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    mode === 'register'
                      ? 'bg-[#15803D] text-white'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {sellerSignup ? 'Register as Seller' : 'Register Customer'}
                </button>
              </div>
            ) : null}
          </div>

          <div>
            <h2 className="font-display text-2xl font-bold text-[#0F172A]">
              {sellerSignup
                ? mode === 'register' ? 'Register as a seller' : 'Sign in to manage your store'
                : mode === 'register' ? 'Create an online shop account' : portalMeta.title}
            </h2>
            <p className="mt-1 text-sm text-[#475569]">
              {sellerSignup
                ? 'Use your Agrivit account to set up a store, publish products, and manage pickup requests.'
                : portalMeta.subtitle}
            </p>
          </div>

          {onSellerSignup && (
            <button type="button" onClick={onSellerSignup}
              className="inline-flex rounded-lg border border-emerald-200 px-3 py-2 text-sm font-semibold text-[#166534] hover:bg-emerald-50">
              Register as Seller
            </button>
          )}

          {errorMsg ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-[#991B1B]"
            >
              {errorMsg}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="reg-first" className="block text-xs font-medium text-[#334155]">
                    First Name <span className="text-[#DC2626]" aria-hidden="true">*</span>
                  </label>
                  <input
                    id="reg-first"
                    type="text"
                    required
                    aria-required="true"
                    aria-invalid={Boolean(touchedErrors.first_name || fieldErrors.first_name)}
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    onBlur={(e) => validateField('first_name', e.target.value)}
                    placeholder="Juan"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
                  />
                  {touchedErrors.first_name || fieldErrors.first_name ? (
                    <p role="alert" className="mt-1 text-xs text-[#DC2626]">
                      {fieldErrors.first_name?.[0] || touchedErrors.first_name}
                    </p>
                  ) : null}
                </div>
                <div>
                  <label htmlFor="reg-last" className="block text-xs font-medium text-[#334155]">
                    Last Name <span className="text-[#DC2626]" aria-hidden="true">*</span>
                  </label>
                  <input
                    id="reg-last"
                    type="text"
                    required
                    aria-required="true"
                    aria-invalid={Boolean(touchedErrors.last_name || fieldErrors.last_name)}
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    onBlur={(e) => validateField('last_name', e.target.value)}
                    placeholder="Dela Cruz"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
                  />
                  {touchedErrors.last_name || fieldErrors.last_name ? (
                    <p role="alert" className="mt-1 text-xs text-[#DC2626]">
                      {fieldErrors.last_name?.[0] || touchedErrors.last_name}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-[#334155]">
                Email Address <span className="text-[#DC2626]" aria-hidden="true">*</span>
              </label>
              <input
                id="auth-email"
                type="email"
                required
                aria-required="true"
                aria-invalid={Boolean(touchedErrors.email || fieldErrors.email)}
                value={email}
                onChange={(e) => {
                  const value = e.target.value;
                  setEmail(value);
                  if (touchedErrors.email) validateField('email', value);
                  if (fieldErrors.email) {
                    setFieldErrors((previous) => {
                      const next = { ...previous };
                      delete next.email;
                      return next;
                    });
                  }
                }}
                onBlur={(e) => validateField('email', e.target.value)}
                placeholder="name@argivitstore.com"
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
              />
              {touchedErrors.email || fieldErrors.email ? (
                <p role="alert" className="mt-1 text-xs text-[#DC2626]">
                  {fieldErrors.email?.[0] || touchedErrors.email}
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-[#334155]">
                Password <span className="text-[#DC2626]" aria-hidden="true">*</span>
              </label>
              <input
                id="auth-password"
                type="password"
                minLength={mode === 'register' ? 8 : undefined}
                required
                aria-required="true"
                aria-invalid={Boolean(touchedErrors.password || fieldErrors.password)}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onBlur={(e) => validateField('password', e.target.value)}
                placeholder="Enter password"
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
              />
              {mode === 'register' && <p className="mt-1 text-xs text-slate-600">Use at least eight characters with uppercase and lowercase letters, a number, and a symbol.</p>}
              {touchedErrors.password || fieldErrors.password ? (
                <p role="alert" className="mt-1 text-xs text-[#DC2626]">
                  {fieldErrors.password?.[0] || touchedErrors.password}
                </p>
              ) : null}
            </div>

            {mode === 'login' && captcha ? (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-[#92400E]">
                  <span>{captcha.prompt}</span>
                  <button
                    type="button"
                    onClick={() => void refreshCaptcha()}
                    className="text-[11px] underline hover:text-[#78350F]"
                  >
                    New challenge
                  </button>
                </div>
                <input
                  id="auth-captcha"
                  type="text"
                  inputMode="numeric"
                  required
                  aria-label="CAPTCHA security answer"
                  value={captchaAnswer}
                  onChange={(e) => setCaptchaAnswer(e.target.value.replace(/[^0-9-]/g, ''))}
                  placeholder="Enter numeric answer"
                  className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 font-mono text-sm focus:border-[#15803D] focus:outline-none"
                />
                {fieldErrors.captcha ? (
                  <p role="alert" className="text-xs text-[#DC2626]">{fieldErrors.captcha[0]}</p>
                ) : null}
              </div>
            ) : null}

            {mode === 'register' ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="reg-contact" className="block text-xs font-medium text-[#334155]">
                    Contact Number
                  </label>
                  <div className="mt-1 flex gap-1.5">
                    <select
                      aria-label="Country code"
                      value={countryCode}
                      onChange={(e) => setCountryCode(e.target.value)}
                      className="rounded-lg border border-[#CBD5E1] bg-white px-2 py-2 text-xs font-mono"
                    >
                      <option value="+63">+63 (PH)</option>
                      <option value="+1">+1 (US)</option>
                      <option value="+65">+65 (SG)</option>
                      <option value="+44">+44 (UK)</option>
                    </select>
                    <input
                      id="reg-contact"
                      type="tel"
                      value={contactNumber}
                      onChange={(e) => setContactNumber(formatPhoneInput(e.target.value))}
                      placeholder="917 000 0000"
                      className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-sm focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="reg-address" className="block text-xs font-medium text-[#334155]">
                    Municipality / Address
                  </label>
                  <input
                    id="reg-address"
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Cabanatuan City"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
                  />
                </div>
              </div>
            ) : null}

            {mode === 'login' && (!rememberCashier || recoveryAvailable) && (
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                {!rememberCashier && (
                  <label className="inline-flex min-h-8 items-center gap-2">
                    <input type="checkbox" className="h-4 w-4 accent-emerald-700" checked={remember}
                      onChange={(event) => setRemember(event.target.checked)} />
                    Remember me
                  </label>
                )}
                {recoveryAvailable && (
                  <button type="button" disabled={loading} onClick={() => { setPassword(''); setErrorMsg(null); setRecovering(true); }}
                    className="ml-auto min-h-8 font-semibold text-emerald-800 underline underline-offset-4">
                    Forgot password?
                  </button>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#15803D] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#166534] disabled:opacity-50"
            >
              <span>{loading ? 'Authenticating...' : mode === 'login' ? 'Sign In' : sellerSignup ? 'Create Seller Account' : 'Create Account'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            {rememberCashier && (
              <button type="button" disabled={loading || !email.trim() || !password}
                onClick={() => void handleLogin(email.trim(), password, true)}
                className="text-sm font-medium text-emerald-800 underline">
                Enroll or renew on the local network
              </button>
            )}
          </form>

          {mode === 'login' && sampleAccounts.length > 0 ? (
            <div className="border-t border-[#E2E8E4] pt-5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#334155]">
                  Sample Accounts (Click to Sign In)
                </span>
                <span className="rounded bg-[#F1F5F9] px-2 py-0.5 font-mono text-[11px] text-[#475569]">
                  Pass: Argivit2026!
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {sampleAccounts.map((acct) => {
                  const isCurrentPortal = acct.portal === portal;
                  return (
                    <button
                      key={acct.email}
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setEmail(acct.email);
                        setPassword(acct.password);
                        void handleLogin(acct.email, acct.password);
                      }}
                      className={`flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-colors disabled:opacity-50 ${
                        isCurrentPortal
                          ? 'border-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7]'
                          : 'border-[#E2E8E4] bg-white hover:border-[#15803D] hover:bg-[#F0FDF4]'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-1 text-xs font-semibold text-[#0F172A]">
                        <span>{acct.role}</span>
                        {isCurrentPortal ? (
                          <span className="rounded-full bg-[#15803D] px-1.5 py-0.5 text-[10px] font-medium text-white">
                            This portal
                          </span>
                        ) : (
                          <span className="font-mono text-[11px] font-normal text-[#15803D]">
                            {acct.name.split(' ')[0]}
                          </span>
                        )}
                      </div>
                      <span className="mt-0.5 w-full truncate font-mono text-[11px] text-[#334155]">
                        {acct.email}
                      </span>
                      <span className="mt-0.5 line-clamp-1 text-[10px] text-[#64748B]">
                        {acct.scope}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </main>
    </div>
  );
}
