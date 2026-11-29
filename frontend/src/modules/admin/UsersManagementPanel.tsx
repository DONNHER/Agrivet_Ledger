import { useEffect, useRef, useState, type FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import {
  Activity,
  Edit3,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  UserCog,
  UserPlus,
  X,
} from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { formatDateTime, formatRoleLabel } from '../../lib/productAssets';
import { useFormDraft, useUnsavedChangesWarning } from '../../lib/formUx';
import { useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import type { AuditLog, AuthSession, User, UserRole } from '../../types/domain';
import { AdvancedDataTable, type TableColumn } from '../../components/ui/AdvancedDataTable';
import { PasswordConfirmModal, type ImpactRow } from '../../components/ui/PasswordConfirmModal';
import { ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';
import { UserSecurityPanel } from './UserSecurityPanel';

const ALL_PERMISSIONS = [
  { id: 'inventory.write', label: 'Manage Inventory' },
  { id: 'orders.manage', label: 'Manage Orders' },
  { id: 'loans.approve', label: 'Approve Loans' },
  { id: 'shareholders.verify', label: 'Verify Members' },
  { id: 'reports.export', label: 'Export Reports' },
  { id: 'users.manage', label: 'Manage Users' },
  { id: 'settings.manage', label: 'Site Settings' },
  { id: 'backups.manage', label: 'Run Backups' },
];

interface UserAnalyticsData {
  user: User;
  last_active_at: string | null;
  login_count: number;
  total_audit_actions: number;
  top_modules: Array<{ module: string; hits: number }>;
  top_features: Array<{ module: string; feature: string; hits: number; last_used_at: string }>;
  audit_logs: AuditLog[];
}

export function UsersManagementPanel() {
  const session = useAppStore((s) => s.session);
  const setSession = useAppStore((s) => s.setSession);
  const isAdmin = session?.user.role === 'admin';
  const queryClient = useQueryClient();

  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [securityUserId, setSecurityUserId] = useState<string | null>(null);
  const [analyticsUserId, setAnalyticsUserId] = useState<string | null>(null);

  // Create / Edit User modal state
  const [editorMode, setEditorMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formRole, setFormRole] = useState<UserRole>('shareholder');
  const [formStatus, setFormStatus] = useState<'active' | 'disabled'>('active');
  const [formPassword, setFormPassword] = useState('');
  const [formPermissions, setFormPermissions] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  // Bulk import state
  const [showImport, setShowImport] = useState(false);
  const [importMode, setImportMode] = useState<'skip' | 'update'>('skip');
  const [importResult, setImportResult] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Delete / Bulk confirm modal state
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'single' | 'bulk';
    ids: string[];
    title: string;
    description: string;
    impacts: ImpactRow[];
    requirePassword: boolean;
    action: 'delete' | 'activate' | 'deactivate';
  } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const isDirty = editorMode !== 'closed' && (formName.trim() !== '' || formEmail.trim() !== '');
  useUnsavedChangesWarning(isDirty);
  const draft = useFormDraft(
    'argivit_create_user_draft',
    { name: formName, email: formEmail, phone: formPhone, role: formRole },
    editorMode === 'create'
  );

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 220);
    return () => clearTimeout(t);
  }, [searchInput]);

  const usersQuery = useQuery({
    queryKey: ['admin-users', includeDeleted, roleFilter, statusFilter, debouncedSearch, page, perPage],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        per_page: String(perPage),
      });
      if (includeDeleted) params.set('include_deleted', '1');
      if (roleFilter) params.set('role', roleFilter);
      if (statusFilter) params.set('status', statusFilter);
      if (debouncedSearch) params.set('q', debouncedSearch);
      return apiRequest<User[]>(`/users?${params.toString()}`);
    },
  });

  const analyticsQuery = useQuery({
    queryKey: ['admin-user-analytics', analyticsUserId],
    enabled: Boolean(analyticsUserId),
    queryFn: async () =>
      (await apiRequest<UserAnalyticsData>(`/admin/users/${analyticsUserId}/analytics`)).data,
  });

  const saveUserMutation = useMutation({
    mutationFn: async () => {
      if (editorMode === 'create') {
        return apiRequest<User>('/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            name: formName,
            email: formEmail,
            phone: formPhone,
            role: formRole,
            account_status: formStatus,
            password: formPassword,
            permissions: formPermissions,
          }),
        });
      }
      return apiRequest<User>(`/admin/users/${editingUser!.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: formName,
          email: formEmail,
          phone: formPhone,
          role: formRole,
          account_status: formStatus,
          permissions: formPermissions,
          version: editingUser?.version ?? 1,
          ...(formPassword.trim() ? { password: formPassword } : {}),
        }),
      });
    },
    onSuccess: (res) => {
      toast.success(res.message);
      draft.clearDraft();
      setEditorMode('closed');
      setEditingUser(null);
      setFormError(null);
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Save failed.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async ({ password }: { password: string }) => {
      if (!deleteTarget) return;
      if (deleteTarget.kind === 'single') {
        return apiRequest(`/admin/users/${deleteTarget.ids[0]}`, {
          method: 'DELETE',
          body: JSON.stringify({ confirm_password: password }),
        });
      }
      return apiRequest('/admin/users/bulk', {
        method: 'POST',
        body: JSON.stringify({
          action: deleteTarget.action,
          ids: deleteTarget.ids,
          ...(deleteTarget.action === 'delete' ? { confirm_password: password } : {}),
        }),
      });
    },
    onSuccess: (res) => {
      toast.success(res?.message || 'Action completed.');
      setDeleteTarget(null);
      setDeleteError(null);
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => {
      setDeleteError(err instanceof ApiError ? err.message : 'Action failed.');
    },
  });

  const restoreMutation = useMutation({
    mutationFn: async (id: string) => apiRequest(`/admin/users/${id}/restore`, { method: 'POST' }),
    onSuccess: (res) => {
      toast.success(res.message);
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Restore failed.'),
  });

  const impersonateMutation = useMutation({
    mutationFn: async (targetUserId: string) =>
      apiRequest<AuthSession>('/admin/impersonation', {
        method: 'POST',
        body: JSON.stringify({ target_user_id: targetUserId }),
      }),
    onSuccess: (res) => {
      queryClient.clear();
      setSession(res.data);
      toast.info(res.message);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Impersonation failed.'),
  });

  function openCreate() {
    setEditingUser(null);
    setFormName('');
    setFormEmail('');
    setFormPhone('');
    setFormRole('shareholder');
    setFormStatus('active');
    setFormPassword('');
    setFormPermissions([]);
    setFormError(null);
    setEditorMode('create');
  }

  function openEdit(u: User) {
    setEditingUser(u);
    setFormName(u.name);
    setFormEmail(u.email);
    setFormPhone(u.phone || '');
    setFormRole(u.role);
    setFormStatus(u.account_status);
    setFormPassword('');
    setFormPermissions(u.permissions || []);
    setFormError(null);
    setEditorMode('edit');
  }

  async function requestDeleteUser(u: User) {
    setDeleteError(null);
    let impacts: ImpactRow[] = [
      { label: 'Target User', value: `${u.name} (${u.email})` },
      { label: 'Deletion Type', value: 'Soft delete (restorable by Admin)' },
    ];
    try {
      const info = (
        await apiRequest<{
          active_sessions: number;
          sales_recorded: number;
          orders_count: number;
          loans_count: number;
        }>(`/admin/users/${u.id}/cascade`)
      ).data;
      impacts = [
        ...impacts,
        { label: 'Active Sessions Revoked', value: String(info.active_sessions) },
        { label: 'Linked Orders / Loans', value: `${info.orders_count} orders · ${info.loans_count} loans` },
        { label: 'POS Sales Recorded', value: String(info.sales_recorded) },
      ];
    } catch {
      // fallback to basic summary
    }
    setDeleteTarget({
      kind: 'single',
      ids: [u.id],
      title: 'Confirm User Account Soft-Delete',
      description:
        'Soft-deleting this account revokes all active sessions immediately while preserving historical ledger and audit records.',
      impacts,
      requirePassword: true,
      action: 'delete',
    });
  }

  function downloadUserTemplate() {
    const ws = XLSX.utils.json_to_sheet([
      { Name: 'Maria Clara', Email: 'maria@example.com', Role: 'shareholder', Phone: '+63 917 123 4567', Password: '' },
      { Name: 'Jose Rizal', Email: 'jose@example.com', Role: 'cashier', Phone: '+63 918 555 0101', Password: '' },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'UsersTemplate');
    XLSX.writeFile(wb, 'argivit-users-import-template.xlsx');
    toast.success('Downloaded user import template.');
  }

  async function handleUserFileUpload(file: File) {
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
      const rows = raw.map((r, i) => ({
        rowNumber: i + 2,
        name: String(r.Name ?? r.name ?? '').trim(),
        email: String(r.Email ?? r.email ?? '').trim(),
        role: String(r.Role ?? r.role ?? 'shareholder').toLowerCase().trim(),
        phone: String(r.Phone ?? r.phone ?? '').trim(),
        password: String(r.Password ?? r.password ?? '').trim() || undefined,
      }));
      const res = await apiRequest<{
        created_count: number;
        updated_count: number;
        skipped_count: number;
        failed_count: number;
      }>('/admin/users/import', {
        method: 'POST',
        body: JSON.stringify({ duplicate_mode: importMode, rows }),
      });
      setImportResult(res.message);
      toast.success(res.message);
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'User import failed.');
    }
  }

  function handleSaveSubmit(e: FormEvent) {
    e.preventDefault();
    saveUserMutation.mutate();
  }

  if (usersQuery.isLoading) return <LoadingSkeleton rows={5} />;
  if (usersQuery.isError) {
    return <ErrorState message={(usersQuery.error as Error).message} onRetry={() => usersQuery.refetch()} />;
  }

  const filteredUsers = usersQuery.data?.data || [];
  const usersMeta = (usersQuery.data?.meta as { total?: number; total_pages?: number } | undefined) || {};

  const columns: TableColumn<User>[] = [
    {
      key: 'name',
      label: 'User',
      exportValue: (u) => `${u.name} <${u.email}>`,
      sortValue: (u) => u.name,
      render: (u) => (
        <div>
          <div className="flex items-center gap-1.5 font-medium text-[#0F172A]">
            <span>{u.name}</span>
            {u.deleted_at ? <StatusLabel tone="red" label="Deleted" /> : null}
          </div>
          <div className="font-mono text-[11px] text-[#64748B]">{u.email}</div>
          {u.phone ? <div className="font-mono text-[11px] text-[#64748B]">{u.phone}</div> : null}
        </div>
      ),
    },
    {
      key: 'role',
      label: 'Role',
      exportValue: (u) => formatRoleLabel(u.role),
      render: (u) => <span className="font-medium text-[#334155]">{formatRoleLabel(u.role)}</span>,
    },
    {
      key: 'account_status',
      label: 'Status',
      exportValue: (u) => u.account_status,
      render: (u) => (
        <StatusLabel tone={u.account_status === 'active' ? 'green' : 'red'} label={u.account_status} />
      ),
    },
    {
      key: 'last_active_at',
      label: 'Last Active',
      exportValue: (u) => u.last_active_at || 'Never',
      render: (u) => (
        <span className="font-mono text-[11px] text-[#64748B]">
          {u.last_active_at ? formatDateTime(u.last_active_at) : '—'}
        </span>
      ),
    },
    {
      key: 'created_at',
      label: 'Created',
      defaultVisible: false,
      exportValue: (u) => u.created_at,
      render: (u) => <span className="font-mono text-[11px] text-[#64748B]">{formatDateTime(u.created_at)}</span>,
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (u) => {
        const protectedAdmin = !isAdmin && u.role === 'admin';
        if (u.deleted_at) {
          return protectedAdmin ? (
            <span className="text-[11px] text-[#94A3B8]">Admin (Protected)</span>
          ) : (
            <button
              type="button"
              onClick={() => restoreMutation.mutate(u.id)}
              className="inline-flex items-center gap-1 rounded border border-[#15803D] px-2.5 py-1 text-xs font-medium text-[#15803D] hover:bg-emerald-50"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Restore
            </button>
          );
        }
        if (protectedAdmin) {
          return <span className="text-[11px] text-[#94A3B8]">Admin (Protected)</span>;
        }
        return (
          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => openEdit(u)}
              className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] px-2 py-1 text-[11px] font-medium text-[#334155] hover:border-[#15803D]"
            >
              <Edit3 className="h-3 w-3" /> Edit
            </button>
            <button
              type="button"
              onClick={() => setAnalyticsUserId(u.id)}
              className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] px-2 py-1 text-[11px] font-medium text-[#334155] hover:border-[#15803D]"
            >
              <Activity className="h-3 w-3" /> Analytics
            </button>
            {u.id !== session?.user.id ? (
              <>
                <button
                  type="button"
                  onClick={() => setSecurityUserId(u.id)}
                  className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] px-2 py-1 text-[11px] font-medium text-[#334155]"
                >
                  <ShieldCheck className="h-3 w-3" /> Security
                </button>
                {isAdmin ? (
                  <button
                    type="button"
                    onClick={() => impersonateMutation.mutate(u.id)}
                    className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] px-2 py-1 text-[11px] font-medium text-[#334155] hover:border-[#15803D]"
                  >
                    <UserCog className="h-3 w-3" /> Impersonate
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void requestDeleteUser(u)}
                  className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-[#DC2626] hover:bg-red-50"
                >
                  <Trash2 className="h-3 w-3" /> Delete
                </button>
              </>
            ) : (
              <span className="text-[11px] text-[#94A3B8]">Current Session</span>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <AdvancedDataTable
        tableId="admin_users"
        title="Advanced User Management (Admin Only)"
        subtitle="Create, edit, soft-delete, restore, assign permissions, bulk import/export, and inspect user activity"
        rows={filteredUsers}
        columns={columns}
        exportFilename="argivit-users"
        rowClassName={(u) => (u.deleted_at ? 'bg-red-50/40' : 'hover:bg-[#F7F9F8]')}
        serverPagination={{
          page,
          perPage,
          total: usersMeta.total ?? filteredUsers.length,
          totalPages: usersMeta.total_pages ?? 1,
          isFetching: usersQuery.isFetching,
          search: searchInput,
          onSearchChange: setSearchInput,
          onPageChange: setPage,
          onPerPageChange: (next) => {
            setPerPage(next);
            setPage(1);
          },
        }}
        headerActions={
          <>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#166534]"
            >
              <UserPlus className="h-3.5 w-3.5" /> New User
            </button>
            <button
              type="button"
              onClick={() => setShowImport((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8]"
            >
              <Upload className="h-3.5 w-3.5" /> Bulk Import
            </button>
          </>
        }
        filterBar={
          <>
            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Roles</option>
              <option value="admin">Admin</option>
              <option value="manager">Loan Processor</option>
              <option value="cashier">Cashier</option>
              <option value="shareholder">Shareholder</option>
            </select>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="active">Active</option>
              <option value="disabled">Disabled</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <input
                type="checkbox"
                checked={includeDeleted}
                onChange={(e) => setIncludeDeleted(e.target.checked)}
                className="accent-[#15803D]"
              />
              Show Deleted
            </label>
          </>
        }
        bulkActions={[
          {
            id: 'activate',
            label: 'Activate Selected',
            onExecute: (selected) =>
              setDeleteTarget({
                kind: 'bulk',
                ids: selected.map((s) => s.id),
                title: 'Confirm Bulk Activate Users',
                description: `Re-enable ${selected.length} selected user account(s).`,
                impacts: [{ label: 'Selected Accounts', value: String(selected.length) }],
                requirePassword: false,
                action: 'activate',
              }),
          },
          {
            id: 'deactivate',
            label: 'Disable Selected',
            onExecute: (selected) =>
              setDeleteTarget({
                kind: 'bulk',
                ids: selected.map((s) => s.id),
                title: 'Confirm Bulk Disable Users',
                description: `Disable ${selected.length} selected user account(s) and sign them out of all devices.`,
                impacts: [{ label: 'Accounts Disabled & Signed Out', value: String(selected.length) }],
                requirePassword: false,
                action: 'deactivate',
              }),
          },
          {
            id: 'delete',
            label: 'Delete Selected',
            tone: 'danger',
            onExecute: (selected) =>
              setDeleteTarget({
                kind: 'bulk',
                ids: selected.map((s) => s.id),
                title: 'Confirm Bulk Soft-Delete Users',
                description: `Soft-delete ${selected.length} user account(s). Active sessions will be revoked immediately.`,
                impacts: [
                  { label: 'Accounts Affected', value: String(selected.length) },
                  { label: 'Recovery', value: 'Restorable from Show Deleted filter' },
                ],
                requirePassword: true,
                action: 'delete',
              }),
          },
        ]}
      />

      {/* Bulk User Import Panel */}
      {showImport ? (
        <div className="rounded-xl border border-[#E2E8E4] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#0F172A]">Bulk User Import (Excel / CSV)</h3>
            <button type="button" onClick={() => setShowImport(false)} className="text-xs text-[#64748B]">
              Close
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <button
              type="button"
              onClick={downloadUserTemplate}
              className="rounded-lg border border-[#CBD5E1] px-3 py-1.5 font-medium text-[#334155] hover:bg-[#F7F9F8]"
            >
              Download Template (.xlsx)
            </button>
            <select
              value={importMode}
              onChange={(e) => setImportMode(e.target.value as 'skip' | 'update')}
              className="rounded-lg border border-[#CBD5E1] px-2.5 py-1.5"
            >
              <option value="skip">Duplicates: Skip existing emails</option>
              <option value="update">Duplicates: Update name/role/phone</option>
            </select>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUserFileUpload(file);
              }}
              className="text-xs"
            />
          </div>
          {importResult ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-[#14532D]">
              {importResult}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Security Devices Panel */}
      {filteredUsers
        .filter((u) => u.id === securityUserId)
        .map((u) => (
          <UserSecurityPanel key={u.id} user={u} onClose={() => setSecurityUserId(null)} />
        ))}

      {/* User Activity Analytics & Detail Audit Panel */}
      {analyticsUserId ? (
        <div className="rounded-xl border border-[#E2E8E4] bg-white p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E2E8E4] pb-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#0F172A]">
                User Activity Analytics & Audit Trail
              </h3>
              <p className="text-xs text-[#64748B]">
                Last active timestamp, login volume, most used modules, and recent audit events
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAnalyticsUserId(null)}
              className="rounded p-1 text-[#64748B] hover:bg-[#F7F9F8]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {analyticsQuery.isLoading ? (
            <LoadingSkeleton rows={3} />
          ) : analyticsQuery.data ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                <div className="rounded-lg border border-[#E2E8E4] p-3">
                  <div className="text-[#64748B]">Last Active</div>
                  <div className="mt-1 font-mono font-semibold text-[#0F172A]">
                    {analyticsQuery.data.last_active_at
                      ? formatDateTime(analyticsQuery.data.last_active_at)
                      : 'No activity recorded'}
                  </div>
                </div>
                <div className="rounded-lg border border-[#E2E8E4] p-3">
                  <div className="text-[#64748B]">Sign-Ins Recorded</div>
                  <div className="mt-1 font-mono text-base font-semibold text-[#15803D]">
                    {analyticsQuery.data.login_count}
                  </div>
                </div>
                <div className="rounded-lg border border-[#E2E8E4] p-3">
                  <div className="text-[#64748B]">Total Audited Actions</div>
                  <div className="mt-1 font-mono text-base font-semibold text-[#0F172A]">
                    {analyticsQuery.data.total_audit_actions}
                  </div>
                </div>
              </div>

              {analyticsQuery.data.top_modules.length > 0 ? (
                <div>
                  <div className="mb-2 text-xs font-semibold text-[#334155]">Most Used Features / Modules</div>
                  <div className="flex flex-wrap gap-2">
                    {analyticsQuery.data.top_modules.map((m) => (
                      <span
                        key={m.module}
                        className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 font-mono text-xs text-[#14532D]"
                      >
                        {m.module}: {m.hits} hits
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              <div>
                <div className="mb-2 text-xs font-semibold text-[#334155]">User Audit Trail (Latest 10)</div>
                <div className="divide-y divide-[#E2E8E4] rounded-lg border border-[#E2E8E4]">
                  {analyticsQuery.data.audit_logs.slice(0, 10).map((log) => (
                    <div key={log.id} className="flex items-center justify-between px-3 py-2 text-xs">
                      <span className="font-mono text-[#0F172A]">{log.action}</span>
                      <span className="font-mono text-[11px] text-[#64748B]">{formatDateTime(log.created_at)}</span>
                    </div>
                  ))}
                  {analyticsQuery.data.audit_logs.length === 0 ? (
                    <div className="px-3 py-3 text-xs text-[#64748B]">No audit events yet.</div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Create / Edit User Modal */}
      {editorMode !== 'closed' ? (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleSaveSubmit}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E2E8E4] bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#0F172A]">
                {editorMode === 'create' ? 'Create User Account' : `Edit User — ${editingUser?.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditorMode('closed')}
                className="rounded p-1 text-[#64748B] hover:bg-[#F7F9F8]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {editorMode === 'create' && draft.savedDraft && !formName && !formEmail ? (
              <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-[#14532D]">
                <span>Saved draft available.</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFormName(String(draft.savedDraft?.name || ''));
                      setFormEmail(String(draft.savedDraft?.email || ''));
                      setFormPhone(String(draft.savedDraft?.phone || ''));
                      setFormRole((draft.savedDraft?.role as UserRole) || 'shareholder');
                    }}
                    className="font-semibold underline"
                  >
                    Restore Draft
                  </button>
                  <button type="button" onClick={draft.clearDraft} className="underline">
                    Discard
                  </button>
                </div>
              </div>
            ) : null}

            {formError ? (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#991B1B]">
                {formError}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[#334155]">
                  Full Name <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#334155]">
                  Email <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#334155]">Phone Number</label>
                <input
                  type="tel"
                  value={formPhone}
                  onChange={(e) => setFormPhone(e.target.value)}
                  placeholder="+63 917 000 0000"
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#334155]">
                  Role <span className="text-[#DC2626]">*</span>
                </label>
                <select
                  value={formRole}
                  onChange={(e) => setFormRole(e.target.value as UserRole)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                >
                  {isAdmin ? <option value="admin">Admin</option> : null}
                  <option value="manager">Loan Processor</option>
                  <option value="cashier">Cashier</option>
                  <option value="shareholder">Shareholder</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#334155]">Status</label>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as 'active' | 'disabled')}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                >
                  <option value="active">Active</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#334155]">
                  {editorMode === 'create' ? (
                    <>
                      Password <span className="text-[#DC2626]">*</span>
                    </>
                  ) : (
                    'Reset Password (Optional)'
                  )}
                </label>
                <input
                  type="password"
                  required={editorMode === 'create'}
                  minLength={8}
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  placeholder="Min 8 chars, Aa1!"
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-medium text-[#334155]">Granular Permissions</div>
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#E2E8E4] bg-[#F7F9F8] p-3 text-xs">
                {ALL_PERMISSIONS.map((perm) => (
                  <label key={perm.id} className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={formPermissions.includes(perm.id)}
                      onChange={() =>
                        setFormPermissions((prev) =>
                          prev.includes(perm.id) ? prev.filter((p) => p !== perm.id) : [...prev, perm.id]
                        )
                      }
                      className="accent-[#15803D]"
                    />
                    <span>{perm.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditorMode('closed')}
                className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium text-[#334155]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saveUserMutation.isPending}
                className="rounded-lg bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
              >
                {saveUserMutation.isPending ? 'Saving...' : editorMode === 'create' ? 'Create User' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Password Re-entry Delete / Bulk Action Modal */}
      <PasswordConfirmModal
        open={Boolean(deleteTarget)}
        title={deleteTarget?.title || ''}
        description={deleteTarget?.description || ''}
        impacts={deleteTarget?.impacts || []}
        requirePassword={deleteTarget?.requirePassword ?? true}
        confirmLabel={deleteTarget?.action === 'delete' ? 'Confirm Soft-Delete' : 'Confirm Action'}
        tone={deleteTarget?.action === 'delete' ? 'red' : 'amber'}
        pending={deleteMutation.isPending}
        error={deleteError}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={(password) => deleteMutation.mutate({ password })}
      />
    </div>
  );
}
