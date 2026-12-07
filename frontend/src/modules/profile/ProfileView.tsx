import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, History, LogOut, Mail, ShieldCheck, Store, User as UserIcon, Wallet } from 'lucide-react';
import { ApiError, apiRequest } from '../../lib/api';
import { formatDateTime, formatPHP, formatRoleLabel } from '../../lib/productAssets';
import { useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import type { AuthSession, ShareholderProfile } from '../../types/domain';
import { MapLocationActions } from '../../components/ui/MapLocationActions';
import { StatusLabel } from '../../components/ui/StateViews';
import { membershipQuery } from '../shareholders/membershipQuery';
import { SubmittedDocuments } from '../shareholders/SubmittedDocuments';
import { SessionDevices } from '../auth/SessionDevices';

export function ProfileView() {
  const queryClient = useQueryClient();
  const { session, setSession, logout, setActiveWorkspace } = useAppStore();
  const [showSignInHistory, setShowSignInHistory] = useState(false);

  const user = session?.user;
  const impersonatedBy = session?.impersonated_by ?? null;

  const shareholderQuery = useQuery(membershipQuery(user?.role === 'shareholder' ? user.id : undefined));

  if (!user) return null;

  async function handleSignOut() {
    if (!session?.local_cashier) {
      await apiRequest('/auth/logout', { method: 'POST', signal: AbortSignal.timeout(4500) }).catch(() => {});
    }
    queryClient.clear();
    logout();
  }

  async function handleExitImpersonation() {
    try {
      const res = await apiRequest<AuthSession>('/admin/impersonation', {
        method: 'DELETE',
      });
      setSession(res.data);
      queryClient.invalidateQueries();
    } catch {
      await handleSignOut();
    }
  }

  const initials = user.name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  const shData = shareholderQuery.data;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Account Summary Card */}
      <section className="rounded-xl border border-[#E2E8E4] bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8E4] pb-5">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[#14532D] font-display text-lg font-bold text-white">
              {initials || <UserIcon className="h-6 w-6" />}
            </div>
            <div>
              <h2 className="font-display text-xl font-bold text-[#0F172A]">{user.name}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                <span className="inline-flex items-center gap-1">
                  <Mail className="h-3.5 w-3.5" />
                  {user.email}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-[#334155]">{formatRoleLabel(user.role)}</span>
              </div>
            </div>
          </div>

          <StatusLabel
            tone={user.account_status === 'active' ? 'green' : 'red'}
            label={user.account_status}
          />
        </div>

        <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-[#64748B]">Workspace Role</dt>
            <dd className="mt-1 font-medium text-[#0F172A]">{formatRoleLabel(user.role)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[#64748B]">Account Created</dt>
            <dd className="mt-1 font-mono text-xs text-[#334155] tabular-nums">
              {formatDateTime(user.created_at)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#64748B]">User ID</dt>
            <dd className="mt-1 truncate font-mono text-xs text-[#334155]">{user.id}</dd>
          </div>
        </dl>

        {impersonatedBy ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-[#92400E]">
            <span>
              Currently impersonated by Admin <strong>{impersonatedBy.name}</strong> ({impersonatedBy.email})
            </span>
            <button
              type="button"
              onClick={handleExitImpersonation}
              className="rounded-md border border-amber-300 bg-white px-3 py-1.5 font-medium text-[#92400E] hover:bg-amber-100"
            >
              Exit Impersonation
            </button>
          </div>
        ) : null}
      </section>

      {user.role === 'shareholder' && !impersonatedBy && (
        <>
          {shData?.profile && <>
            <ShopProfileForm key={user.id} profile={shData.profile} />
            <section className="space-y-3 rounded-xl border border-[#E2E8E4] bg-white p-5">
              <h3 className="font-display text-base font-semibold text-slate-900">My location</h3>
              <MapLocationActions key={user.id} savedAddress={shData.profile.address} />
            </section>
          </>}
          {shareholderQuery.isError && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Could not load your shop profile. <button type="button" className="font-semibold underline" onClick={() => shareholderQuery.refetch()}>Retry</button>
          </p>}
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8E4] bg-white p-5">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900">Selling on Agrivit</h3>
              <p className="mt-1 text-sm text-slate-600">Set up your store or manage your listings and pickup requests.</p>
            </div>
            <button type="button" onClick={() => setActiveWorkspace('seller')}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 px-4 py-2 text-sm font-semibold text-[#166534] hover:bg-emerald-50">
              <Store aria-hidden="true" className="h-4 w-4" /> My Store
            </button>
          </section>
        </>
      )}

      {/* Shareholder Membership Summary (when signed in as Shareholder) */}
      {user.role === 'shareholder' && shData?.profile ? (
        <section className="rounded-xl border border-[#E2E8E4] bg-white p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#15803D]" />
              <h3 className="font-display text-base font-semibold text-[#0F172A]">
                Cooperative Membership
              </h3>
            </div>
            <StatusLabel
              tone={
                shData.profile.verification_status === 'approved'
                  ? 'green'
                  : shData.profile.verification_status === 'rejected'
                  ? 'red'
                  : 'amber'
              }
              label={shData.profile.verification_status.replace('_', ' ')}
            />
          </div>

          <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-[#64748B]">Membership Number</dt>
              <dd className="mt-1 font-mono text-xs font-semibold text-[#0F172A]">
                {shData.profile.membership_number}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#64748B]">Contact Number</dt>
              <dd className="mt-1 font-mono text-xs text-[#334155]">
                {shData.profile.contact_number || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#64748B]">Share Capital</dt>
              <dd className="mt-1 inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[#15803D] tabular-nums">
                <Wallet className="h-3.5 w-3.5" />
                {formatPHP(shData.capital_account?.paid_amount ?? 0)} /{' '}
                {formatPHP(shData.required_share_capital)}
              </dd>
            </div>
          </dl>
          <div className="space-y-2 border-t border-[#E2E8E4] pt-4">
            <h4 className="font-display text-sm font-semibold text-slate-900">Submitted documents</h4>
            <SubmittedDocuments documents={shData.documents} />
          </div>
        </section>
      ) : null}

      {/* Sign-in History Toggle Card */}
      {session?.session && !impersonatedBy ? (
        <section className="rounded-xl border border-[#E2E8E4] bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-base font-semibold text-[#0F172A]">Sign-in history</h3>
              <p className="mt-0.5 text-xs text-[#64748B]">
                View your recent sign-ins and manage active sessions on other devices.
              </p>
            </div>
            <button
              type="button"
              aria-expanded={showSignInHistory}
              onClick={() => setShowSignInHistory((prev) => !prev)}
              className="inline-flex items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] transition-colors hover:border-[#15803D] hover:bg-[#F0FDF4] hover:text-[#14532D] whitespace-nowrap"
            >
              <History className="h-4 w-4 text-[#15803D]" />
              <span>{showSignInHistory ? 'Hide sign-in history' : 'Show sign-in history'}</span>
              {showSignInHistory ? (
                <ChevronUp className="h-4 w-4 text-[#64748B]" />
              ) : (
                <ChevronDown className="h-4 w-4 text-[#64748B]" />
              )}
            </button>
          </div>
          {showSignInHistory ? (
            <div className="border-t border-[#E2E8E4] pt-4">
              <SessionDevices userId={user.id} hideHeading />
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Session & Sign Out */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E2E8E4] bg-white p-6">
        <div>
          <h3 className="font-display text-base font-semibold text-[#0F172A]">Session</h3>
          <p className="mt-0.5 text-xs text-[#64748B]">
            {session?.local_cashier
              ? 'Sign out of this register.'
              : 'Sign out to end and revoke your active session on this browser.'}
          </p>
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          className="inline-flex items-center gap-2 rounded-lg bg-[#DC2626] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-red-700 whitespace-nowrap"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </button>
      </section>
    </div>
  );
}

function ShopProfileForm({ profile }: { profile: ShareholderProfile }) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (fields: Record<string, string | null>) => apiRequest<{ display_name: string }>('/shareholders/me', {
      method: 'PATCH',
      body: JSON.stringify(fields),
    }),
    onSuccess: ({ data, message }) => {
      const { session, setSession } = useAppStore.getState();
      if (session?.user.id !== profile.user_id || session.impersonated_by) return;
      setSession({ ...session, user: { ...session.user, name: data.display_name } });
      void queryClient.invalidateQueries({ queryKey: ['shareholder-me', profile.user_id] });
      toast.success(message);
    },
  });

  function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mutation.isPending) return;
    const form = new FormData(event.currentTarget);
    mutation.mutate(Object.fromEntries(
      ['first_name', 'last_name', 'contact_number', 'address'].map((key) => [key, String(form.get(key) ?? '').trim() || null]),
    ));
  }

  const message = mutation.error instanceof ApiError
    ? Object.values(mutation.error.errors ?? {}).flat().join(' ') || mutation.error.message
    : mutation.error?.message;
  const field = 'mt-1 block w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm';

  return (
    <form onSubmit={saveProfile} className="space-y-4 rounded-xl border border-[#E2E8E4] bg-white p-5">
      <h3 className="font-display text-base font-semibold text-slate-900">Edit shop profile</h3>
      <div className="grid gap-3 text-sm text-slate-700 sm:grid-cols-2">
        <label>First name
          <input name="first_name" autoComplete="given-name" required maxLength={80} defaultValue={profile.first_name} className={field} />
        </label>
        <label>Last name
          <input name="last_name" autoComplete="family-name" required maxLength={80} defaultValue={profile.last_name} className={field} />
        </label>
        <label>Contact number
          <input name="contact_number" type="tel" autoComplete="tel" minLength={5} maxLength={40} defaultValue={profile.contact_number ?? ''} className={field} />
        </label>
        <label>Address
          <input name="address" autoComplete="street-address" minLength={5} maxLength={500} defaultValue={profile.address ?? ''} className={field} />
        </label>
      </div>
      {message && <p role="alert" className="text-sm text-red-700">{message}</p>}
      <button type="submit" disabled={mutation.isPending}
        className="rounded-lg bg-[#15803D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-50">
        {mutation.isPending ? 'Saving…' : 'Save Profile'}
      </button>
    </form>
  );
}
