import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, ApiError } from '../../lib/api';
import { useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import { ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';

export interface StaffAccountInput {
  name: string;
  email: string;
  phone: string;
  password: string;
}

export const EMPTY_STAFF_ACCOUNT: StaffAccountInput = { name: '', email: '', phone: '', password: '' };

export function StaffAccountFields({ value, onChange, disabled }: {
  value: StaffAccountInput;
  onChange: (value: StaffAccountInput) => void;
  disabled?: boolean;
}) {
  const fields = [
    { key: 'name', label: 'Full name', type: 'text', minLength: 2, maxLength: 120 },
    { key: 'email', label: 'Email', type: 'email', maxLength: 254 },
    { key: 'phone', label: 'Phone (optional)', type: 'tel', maxLength: 64 },
    { key: 'password', label: 'Initial password', type: 'password', minLength: 8, maxLength: 72 },
  ] as const;

  return (
    <fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-2">
      {fields.map(({ key, label, type, ...limits }) => (
        <label key={key} className="grid gap-1 text-sm text-slate-700">
          {label}
          <input
            {...limits}
            type={type}
            value={value[key]}
            required={key !== 'phone'}
            autoComplete={key === 'password' ? 'new-password' : 'off'}
            onChange={(event) => onChange({ ...value, [key]: event.target.value })}
            className="min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2"
          />
        </label>
      ))}
      <p className="text-xs text-slate-600 sm:col-span-2">Use at least 8 characters and follow your store’s password requirements.</p>
    </fieldset>
  );
}

export function staffFormError(error: Error): string {
  return error instanceof ApiError ? Object.values(error.errors ?? {}).flat().join(' ') || error.message : error.message;
}

interface BranchStaff {
  branch: { id: string; name: string; address: string | null };
  cashiers: { id: string; name: string; email: string; phone: string | null; account_status: string }[];
}

export function BranchStaffView() {
  const userId = useAppStore((state) => state.session?.user.id);
  const queryClient = useQueryClient();
  const [details, setDetails] = useState(EMPTY_STAFF_ACCOUNT);
  const [open, setOpen] = useState(false);
  const queryKey = ['branch-cashiers', userId];
  const staff = useQuery({
    queryKey,
    queryFn: async () => (await apiRequest<BranchStaff>('/branch/cashiers')).data,
  });
  const create = useMutation({
    mutationFn: (data: StaffAccountInput) => apiRequest('/branch/cashiers', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
    onSuccess: ({ message }) => {
      setDetails(EMPTY_STAFF_ACCOUNT);
      setOpen(false);
      toast.success(message);
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  if (staff.isPending) return <LoadingSkeleton rows={4} />;
  if (staff.isError) return <ErrorState message={staff.error.message} onRetry={() => staff.refetch()} />;

  return (
    <section className="space-y-4 rounded-xl border border-[#E2E8E4] bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold">{staff.data.branch.name}</h1>
          {staff.data.branch.address && <p className="mt-1 text-sm text-slate-600">{staff.data.branch.address}</p>}
        </div>
        {!open && <button type="button" onClick={() => { create.reset(); setOpen(true); }}
          className="rounded-lg bg-[#15803D] px-3 py-2 text-sm font-medium text-white">Add Cashier</button>}
      </div>
      {open && (
        <form onSubmit={(event) => { event.preventDefault(); create.mutate(details); }}
          className="max-w-2xl space-y-3 rounded-lg border border-[#E2E8E4] p-4">
          <h2 className="font-semibold">New cashier account</h2>
          <StaffAccountFields value={details} onChange={setDetails} disabled={create.isPending} />
          {create.error && <p role="alert" className="text-sm text-red-700">{staffFormError(create.error)}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={create.isPending}
              className="rounded-lg bg-[#15803D] px-3 py-2 text-sm text-white disabled:opacity-50">
              {create.isPending ? 'Creating…' : 'Create Cashier'}
            </button>
            <button type="button" disabled={create.isPending} onClick={() => { setDetails(EMPTY_STAFF_ACCOUNT); setOpen(false); }}
              className="rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm">Cancel</button>
          </div>
        </form>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="pb-2 text-left font-semibold">Cashier accounts</caption>
          <thead className="bg-[#F7F9F8] text-slate-700">
            <tr><th className="p-3">Name</th><th className="p-3">Email</th><th className="p-3">Phone</th><th className="p-3">Status</th></tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8E4]">
            {staff.data.cashiers.map((cashier) => (
              <tr key={cashier.id}>
                <td className="p-3">{cashier.name}</td><td className="p-3">{cashier.email}</td>
                <td className="p-3">{cashier.phone || '—'}</td><td className="p-3 capitalize">{cashier.account_status}</td>
              </tr>
            ))}
            {staff.data.cashiers.length === 0 && <tr><td colSpan={4} className="p-3 text-slate-600">No cashier accounts yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
