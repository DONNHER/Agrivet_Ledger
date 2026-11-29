import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Copy, Database, FileSpreadsheet, KeyRound, Mail, Palette, Shield, Trash2, Wrench } from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { validateImageFile } from '../../lib/formUx';
import { formatDateTime } from '../../lib/productAssets';
import { toast } from '../../stores/toast-store';
import { ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';

type SettingsSection = 'branding' | 'bir' | 'email' | 'security' | 'backup' | 'notifications' | 'maintenance' | 'api';

interface SiteSettingsPayload {
  settings: {
    branding: {
      site_name: string;
      tagline: string;
      logo_data_url: string;
      favicon_data_url: string;
      primary_color: string;
      accent_color: string;
    };
    email: {
      smtp_host: string;
      smtp_port: number;
      smtp_encryption: string;
      smtp_username: string;
      smtp_password_set?: boolean;
      from_address: string;
      from_name: string;
      enable_email_alerts: boolean;
      templates: Record<string, string>;
    };
    security: {
      min_password_length: number;
      require_uppercase: boolean;
      require_lowercase: boolean;
      require_numbers: boolean;
      require_symbols: boolean;
      session_timeout_minutes: number;
      max_failed_attempts: number;
      captcha_after_failures: number;
      enforce_2fa_admins: boolean;
    };
    backup: {
      database_schedule: string;
      uploads_schedule: string;
      full_schedule: string;
      retention_days: number;
      email_recipients: string;
      email_on_success: boolean;
      email_on_failure: boolean;
      attach_backup_email: boolean;
      r2_enabled: boolean;
      r2_endpoint: string;
      r2_bucket: string;
      r2_prefix: string;
    };
    notifications: {
      default_system: boolean;
      default_warning: boolean;
      default_critical: boolean;
      default_reminder: boolean;
      low_stock_threshold: number;
    };
    maintenance: {
      enabled: boolean;
      message: string;
    };
    api: {
      global_rate_limit_per_min: number;
      auth_rate_limit_per_min: number;
    };
    bir: {
      registered_name: string;
      tin: string;
      rdo_code: string;
      registered_address: string;
      tax_classification: 'coop_vat_exempt' | 'vat_registered' | 'non_vat';
      vat_rate: number;
      percentage_tax_rate: number;
      bir_certificate_no: string;
      cas_ac_no: string;
      signatory_name: string;
      signatory_title: string;
    };
  };
  api_keys: Array<{
    id: string;
    name: string;
    key_prefix: string;
    scopes: string[];
    rate_limit_per_min: number;
    last_used_at: string | null;
    revoked_at: string | null;
    created_at: string;
  }>;
}

export function SiteSettingsPanel() {
  const queryClient = useQueryClient();
  const [section, setSection] = useState<SettingsSection>('branding');
  const [draft, setDraft] = useState<SiteSettingsPayload['settings'] | null>(null);
  const [smtpPassword, setSmtpPassword] = useState('');
  const [testEmailTo, setTestEmailTo] = useState('');
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyRate, setNewKeyRate] = useState('100');
  const [createdKeyToken, setCreatedKeyToken] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['admin-site-settings'],
    queryFn: async () => (await apiRequest<SiteSettingsPayload>('/admin/site-settings')).data,
  });

  useEffect(() => {
    if (query.data?.settings) {
      setDraft(query.data.settings);
    }
  }, [query.data]);

  const saveMutation = useMutation({
    mutationFn: async ({ category, payload }: { category: SettingsSection; payload: Record<string, unknown> }) =>
      apiRequest(`/admin/site-settings/${category}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      toast.success(res.message);
      setSmtpPassword('');
      queryClient.invalidateQueries({ queryKey: ['admin-site-settings'] });
      queryClient.invalidateQueries({ queryKey: ['public-site-settings'] });
      queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Could not save settings.'),
  });

  const testEmailMutation = useMutation({
    mutationFn: async () =>
      apiRequest('/admin/site-settings/test-email', {
        method: 'POST',
        body: JSON.stringify({ to: testEmailTo }),
      }),
    onSuccess: (res) => toast.success(res.message),
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Test email failed.'),
  });

  const testR2Mutation = useMutation({
    mutationFn: async () => apiRequest('/admin/backups/test-r2', { method: 'POST' }),
    onSuccess: (res) => toast.success(res.message),
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Cloudflare R2 test failed.'),
  });

  const createKeyMutation = useMutation({
    mutationFn: async () =>
      apiRequest<{ plaintext_key: string }>('/admin/api-keys', {
        method: 'POST',
        body: JSON.stringify({ name: newKeyName, rate_limit_per_min: Number(newKeyRate) }),
      }),
    onSuccess: (res) => {
      setCreatedKeyToken(res.data.plaintext_key);
      setNewKeyName('');
      toast.success(res.message);
      queryClient.invalidateQueries({ queryKey: ['admin-site-settings'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Could not create API key.'),
  });

  const revokeKeyMutation = useMutation({
    mutationFn: async (id: string) => apiRequest(`/admin/api-keys/${id}`, { method: 'DELETE' }),
    onSuccess: (res) => {
      toast.success(res.message);
      queryClient.invalidateQueries({ queryKey: ['admin-site-settings'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Could not revoke key.'),
  });

  if (query.isLoading || !draft) return <LoadingSkeleton rows={5} />;
  if (query.isError) return <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />;

  async function handleImageUpload(field: 'logo_data_url' | 'favicon_data_url', file?: File) {
    if (!file || !draft) return;
    const res = await validateImageFile(file, {
      maxBytes: field === 'favicon_data_url' ? 200_000 : 500_000,
      maxWidth: field === 'favicon_data_url' ? 512 : 1200,
      maxHeight: field === 'favicon_data_url' ? 512 : 1200,
    });
    if (!res.valid || !res.dataUrl) {
      toast.error(res.error || 'Invalid image.');
      return;
    }
    setDraft({ ...draft, branding: { ...draft.branding, [field]: res.dataUrl } });
    toast.info('Image validated and staged. Click Save Branding to apply.');
  }

  function submitSection(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    if (section === 'email') {
      saveMutation.mutate({
        category: 'email',
        payload: { ...draft.email, ...(smtpPassword ? { smtp_password: smtpPassword } : {}) },
      });
      return;
    }
    saveMutation.mutate({ category: section, payload: draft[section] as Record<string, unknown> });
  }

  const navItems: Array<{ id: SettingsSection; label: string; icon: typeof Palette }> = [
    { id: 'branding', label: 'Branding', icon: Palette },
    { id: 'bir', label: 'BIR Tax Profile', icon: FileSpreadsheet },
    { id: 'email', label: 'Email & SMTP', icon: Mail },
    { id: 'security', label: 'Security Policy', icon: Shield },
    { id: 'backup', label: 'Backup Config', icon: Database },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'maintenance', label: 'Maintenance', icon: Wrench },
    { id: 'api', label: 'API & Keys', icon: KeyRound },
  ];

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <div className="rounded-xl border border-[#E2E8E4] bg-white p-2 lg:col-span-3 h-fit space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                section === item.id ? 'bg-[#15803D] text-white' : 'text-[#475569] hover:bg-[#F7F9F8]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="rounded-xl border border-[#E2E8E4] bg-white p-6 lg:col-span-9 space-y-5">
        <form onSubmit={submitSection} className="space-y-4">
          {section === 'branding' ? (
            <>
              <div>
                <h3 className="font-display text-base font-semibold text-[#0F172A]">Site Branding & Theme</h3>
                <p className="text-xs text-[#64748B]">Configure site name, logo, favicon, and theme colors applied live across all portals</p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#334155]">
                    Site Name <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={draft.branding.site_name}
                    onChange={(e) => setDraft({ ...draft, branding: { ...draft.branding, site_name: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Tagline</label>
                  <input
                    type="text"
                    value={draft.branding.tagline}
                    onChange={(e) => setDraft({ ...draft, branding: { ...draft.branding, tagline: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Primary Theme Color</label>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      type="color"
                      value={draft.branding.primary_color}
                      onChange={(e) => setDraft({ ...draft, branding: { ...draft.branding, primary_color: e.target.value } })}
                      className="h-9 w-12 rounded border border-[#CBD5E1]"
                    />
                    <input
                      type="text"
                      value={draft.branding.primary_color}
                      onChange={(e) => setDraft({ ...draft, branding: { ...draft.branding, primary_color: e.target.value } })}
                      className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Accent Color</label>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      type="color"
                      value={draft.branding.accent_color}
                      onChange={(e) => setDraft({ ...draft, branding: { ...draft.branding, accent_color: e.target.value } })}
                      className="h-9 w-12 rounded border border-[#CBD5E1]"
                    />
                    <input
                      type="text"
                      value={draft.branding.accent_color}
                      onChange={(e) => setDraft({ ...draft, branding: { ...draft.branding, accent_color: e.target.value } })}
                      className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Logo Image (max 500 KB, ≤1200px)</label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={(e) => void handleImageUpload('logo_data_url', e.target.files?.[0])}
                    className="mt-1 text-xs"
                  />
                  {draft.branding.logo_data_url ? (
                    <img src={draft.branding.logo_data_url} alt="Site logo preview" className="mt-2 h-10 rounded border p-1" />
                  ) : null}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Favicon (max 200 KB, ≤512px)</label>
                  <input
                    type="file"
                    accept="image/png,image/svg+xml,image/webp"
                    onChange={(e) => void handleImageUpload('favicon_data_url', e.target.files?.[0])}
                    className="mt-1 text-xs"
                  />
                </div>
              </div>
            </>
          ) : null}

          {section === 'bir' ? (
            <>
              <div>
                <h3 className="font-display text-base font-semibold text-[#0F172A]">
                  BIR Taxpayer Profile & Accounting Classification (Philippines)
                </h3>
                <p className="text-xs text-[#64748B]">
                  Stamped automatically onto all BIR Sales Journals, POS Z-Readings, RMC 57-2015 Annex A Inventory Lists, Cash Books, and Financial Statements
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#334155]">
                    Registered Taxpayer / Cooperative Name <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={draft.bir.registered_name}
                    onChange={(e) => setDraft({ ...draft, bir: { ...draft.bir, registered_name: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">
                    TIN (Taxpayer Identification Number) <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={draft.bir.tin}
                    onChange={(e) => setDraft({ ...draft, bir: { ...draft.bir, tin: e.target.value } })}
                    placeholder="000-000-000-000"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">
                    RDO Code <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={draft.bir.rdo_code}
                    onChange={(e) => setDraft({ ...draft, bir: { ...draft.bir, rdo_code: e.target.value } })}
                    placeholder="023B"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#334155]">
                    Registered Business Address <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={draft.bir.registered_address}
                    onChange={(e) => setDraft({ ...draft, bir: { ...draft.bir, registered_address: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#334155]">
                    Tax Classification <span className="text-[#DC2626]">*</span>
                  </label>
                  <select
                    value={draft.bir.tax_classification}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        bir: {
                          ...draft.bir,
                          tax_classification: e.target.value as SiteSettingsPayload['settings']['bir']['tax_classification'],
                        },
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                  >
                    <option value="coop_vat_exempt">CDA Agricultural Cooperative — VAT-Exempt (RA 9520 / NIRC Sec. 109)</option>
                    <option value="vat_registered">VAT-Registered Enterprise (12% Output VAT)</option>
                    <option value="non_vat">Non-VAT Enterprise (3% Percentage Tax)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">BIR Certificate of Tax Exemption / COR No.</label>
                  <input
                    type="text"
                    value={draft.bir.bir_certificate_no}
                    onChange={(e) => setDraft({ ...draft, bir: { ...draft.bir, bir_certificate_no: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">BIR CAS Acknowledgment Certificate (AC) No.</label>
                  <input
                    type="text"
                    value={draft.bir.cas_ac_no}
                    onChange={(e) => setDraft({ ...draft, bir: { ...draft.bir, cas_ac_no: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Authorized Sworn Signatory Name</label>
                  <input
                    type="text"
                    value={draft.bir.signatory_name}
                    onChange={(e) => setDraft({ ...draft, bir: { ...draft.bir, signatory_name: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Authorized Signatory Title</label>
                  <input
                    type="text"
                    value={draft.bir.signatory_title}
                    onChange={(e) => setDraft({ ...draft, bir: { ...draft.bir, signatory_title: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </>
          ) : null}

          {section === 'email' ? (
            <>
              <div>
                <h3 className="font-display text-base font-semibold text-[#0F172A]">Email / SMTP & Notification Templates</h3>
                <p className="text-xs text-[#64748B]">Configure SMTP settings, toggle automated alert emails, and customize templates</p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#0F172A]">
                <input
                  type="checkbox"
                  checked={draft.email.enable_email_alerts}
                  onChange={(e) => setDraft({ ...draft, email: { ...draft.email, enable_email_alerts: e.target.checked } })}
                  className="accent-[#15803D]"
                />
                Enable automated SMTP email alerts (security alerts, low stock, storage ≥85%, loan reminders)
              </label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#334155]">SMTP Host</label>
                  <input
                    type="text"
                    value={draft.email.smtp_host}
                    onChange={(e) => setDraft({ ...draft, email: { ...draft.email, smtp_host: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">SMTP Port</label>
                  <input
                    type="number"
                    value={draft.email.smtp_port}
                    onChange={(e) => setDraft({ ...draft, email: { ...draft.email, smtp_port: Number(e.target.value) } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">SMTP Username</label>
                  <input
                    type="text"
                    value={draft.email.smtp_username}
                    onChange={(e) => setDraft({ ...draft, email: { ...draft.email, smtp_username: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">
                    SMTP Password {draft.email.smtp_password_set ? '(Configured)' : ''}
                  </label>
                  <input
                    type="password"
                    value={smtpPassword}
                    onChange={(e) => setSmtpPassword(e.target.value)}
                    placeholder="Leave blank to keep existing"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">From Email Address</label>
                  <input
                    type="email"
                    value={draft.email.from_address}
                    onChange={(e) => setDraft({ ...draft, email: { ...draft.email, from_address: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">From Name</label>
                  <input
                    type="text"
                    value={draft.email.from_name}
                    onChange={(e) => setDraft({ ...draft, email: { ...draft.email, from_name: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="space-y-2 border-t border-[#E2E8E4] pt-3">
                <div className="text-xs font-semibold text-[#334155]">Notification Email Templates</div>
                {Object.entries(draft.email.templates).map(([key, tpl]) => (
                  <div key={key}>
                    <label className="block text-[11px] font-mono uppercase text-[#64748B]">{key}</label>
                    <input
                      type="text"
                      value={tpl}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          email: { ...draft.email, templates: { ...draft.email.templates, [key]: e.target.value } },
                        })
                      }
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs"
                    />
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#E2E8E4] bg-[#F7F9F8] p-3">
                <input
                  type="email"
                  value={testEmailTo}
                  onChange={(e) => setTestEmailTo(e.target.value)}
                  placeholder="Recipient email for test..."
                  className="flex-1 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={!testEmailTo.trim() || testEmailMutation.isPending}
                  onClick={() => testEmailMutation.mutate()}
                  className="rounded-lg border border-[#15803D] bg-white px-3 py-1.5 text-xs font-medium text-[#15803D] disabled:opacity-50"
                >
                  {testEmailMutation.isPending ? 'Sending...' : 'Send Test Email'}
                </button>
              </div>
            </>
          ) : null}

          {section === 'security' ? (
            <>
              <div>
                <h3 className="font-display text-base font-semibold text-[#0F172A]">Security & Authentication Policy</h3>
                <p className="text-xs text-[#64748B]">Configure password complexity, inactivity timeout, lockout & CAPTCHA thresholds</p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Min Password Length (8–32)</label>
                  <input
                    type="number"
                    min={8}
                    max={32}
                    value={draft.security.min_password_length}
                    onChange={(e) =>
                      setDraft({ ...draft, security: { ...draft.security, min_password_length: Number(e.target.value) } })
                    }
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Session Inactivity Timeout (minutes)</label>
                  <input
                    type="number"
                    min={5}
                    max={480}
                    value={draft.security.session_timeout_minutes}
                    onChange={(e) =>
                      setDraft({ ...draft, security: { ...draft.security, session_timeout_minutes: Number(e.target.value) } })
                    }
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Lockout After Failed Attempts</label>
                  <input
                    type="number"
                    min={3}
                    max={15}
                    value={draft.security.max_failed_attempts}
                    onChange={(e) =>
                      setDraft({ ...draft, security: { ...draft.security, max_failed_attempts: Number(e.target.value) } })
                    }
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Trigger CAPTCHA After Failures</label>
                  <input
                    type="number"
                    min={2}
                    max={10}
                    value={draft.security.captcha_after_failures}
                    onChange={(e) =>
                      setDraft({ ...draft, security: { ...draft.security, captcha_after_failures: Number(e.target.value) } })
                    }
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
                {(
                  [
                    ['require_uppercase', 'Require uppercase letters (A–Z)'],
                    ['require_lowercase', 'Require lowercase letters (a–z)'],
                    ['require_numbers', 'Require numeric digits (0–9)'],
                    ['require_symbols', 'Require special characters (!@#$)'],
                    ['enforce_2fa_admins', 'Enforce Email 2FA for administrators'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.security[key])}
                      onChange={(e) =>
                        setDraft({ ...draft, security: { ...draft.security, [key]: e.target.checked } })
                      }
                      className="accent-[#15803D]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </>
          ) : null}

          {section === 'backup' ? (
            <>
              <div>
                <h3 className="font-display text-base font-semibold text-[#0F172A]">Automated Backup Configuration</h3>
                <p className="text-xs text-[#64748B]">Configure schedules, 30-day retention policy, and email notification recipients</p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Database Backup Schedule</label>
                  <input
                    type="text"
                    value={draft.backup.database_schedule}
                    onChange={(e) => setDraft({ ...draft, backup: { ...draft.backup, database_schedule: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Uploads Archive Schedule</label>
                  <input
                    type="text"
                    value={draft.backup.uploads_schedule}
                    onChange={(e) => setDraft({ ...draft, backup: { ...draft.backup, uploads_schedule: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Full System Backup Schedule</label>
                  <input
                    type="text"
                    value={draft.backup.full_schedule}
                    onChange={(e) => setDraft({ ...draft, backup: { ...draft.backup, full_schedule: e.target.value } })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Retention Period (Days)</label>
                  <input
                    type="number"
                    min={7}
                    max={365}
                    value={draft.backup.retention_days}
                    onChange={(e) =>
                      setDraft({ ...draft, backup: { ...draft.backup, retention_days: Number(e.target.value) } })
                    }
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#334155]">
                    Alert & Backup Email Recipients (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={draft.backup.email_recipients}
                    onChange={(e) => setDraft({ ...draft, backup: { ...draft.backup, email_recipients: e.target.value } })}
                    placeholder="admin@argivitstore.com, ops@argivitstore.com"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-4 text-xs">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.backup.email_on_success}
                    onChange={(e) => setDraft({ ...draft, backup: { ...draft.backup, email_on_success: e.target.checked } })}
                    className="accent-[#15803D]"
                  />
                  Email on backup success
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.backup.email_on_failure}
                    onChange={(e) => setDraft({ ...draft, backup: { ...draft.backup, email_on_failure: e.target.checked } })}
                    className="accent-[#15803D]"
                  />
                  Email on backup failure
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.backup.attach_backup_email}
                    onChange={(e) => setDraft({ ...draft, backup: { ...draft.backup, attach_backup_email: e.target.checked } })}
                    className="accent-[#15803D]"
                  />
                  Attach archive to email (when ≤ 10 MB)
                </label>
              </div>

              <div className="space-y-3 rounded-xl border border-[#E2E8E4] bg-[#F7F9F8] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-[#0F172A]">Cloudflare R2 Cloud Storage Destination</div>
                    <div className="text-[11px] text-[#64748B]">
                      Automatically upload and verify backups in your private Cloudflare R2 bucket (10 GB free tier). Keep Access Key &amp; Secret Key in server <code>backend/.env</code>.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={testR2Mutation.isPending}
                    onClick={() => testR2Mutation.mutate()}
                    className="rounded-lg border border-[#15803D] bg-white px-3 py-1.5 text-xs font-medium text-[#15803D] hover:bg-emerald-50 disabled:opacity-50"
                  >
                    {testR2Mutation.isPending ? 'Testing R2...' : 'Test R2 Connection'}
                  </button>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.backup.r2_enabled)}
                    onChange={(e) => setDraft({ ...draft, backup: { ...draft.backup, r2_enabled: e.target.checked } })}
                    className="accent-[#15803D]"
                  />
                  Enable Cloudflare R2 Cloud Backup Sync
                </label>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                  <div className="sm:col-span-3">
                    <label className="block font-medium text-[#334155]">R2 S3 API Endpoint</label>
                    <input
                      type="url"
                      value={draft.backup.r2_endpoint || ''}
                      onChange={(e) => setDraft({ ...draft, backup: { ...draft.backup, r2_endpoint: e.target.value } })}
                      placeholder="https://<account-id>.r2.cloudflarestorage.com"
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-[#334155]">R2 Bucket Name</label>
                    <input
                      type="text"
                      value={draft.backup.r2_bucket || ''}
                      onChange={(e) => setDraft({ ...draft, backup: { ...draft.backup, r2_bucket: e.target.value } })}
                      placeholder="argivit-backups"
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#334155]">Object Prefix</label>
                    <input
                      type="text"
                      value={draft.backup.r2_prefix || ''}
                      onChange={(e) => setDraft({ ...draft, backup: { ...draft.backup, r2_prefix: e.target.value } })}
                      placeholder="backups"
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs"
                    />
                  </div>
                </div>
              </div>
            </>
          ) : null}

          {section === 'notifications' ? (
            <>
              <div>
                <h3 className="font-display text-base font-semibold text-[#0F172A]">Default Notification Preferences</h3>
                <p className="text-xs text-[#64748B]">System-wide defaults for new users and inventory alert thresholds</p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                {(
                  [
                    ['default_system', 'Enable System Notifications by default'],
                    ['default_warning', 'Enable Warning Alerts by default'],
                    ['default_critical', 'Enable Critical Alerts by default'],
                    ['default_reminder', 'Enable Reminder Notifications by default'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft.notifications[key]}
                      onChange={(e) =>
                        setDraft({ ...draft, notifications: { ...draft.notifications, [key]: e.target.checked } })
                      }
                      className="accent-[#15803D]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              <div className="max-w-xs">
                <label className="block text-xs font-medium text-[#334155]">Low Stock Alert Threshold (kg)</label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={draft.notifications.low_stock_threshold}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      notifications: { ...draft.notifications, low_stock_threshold: Number(e.target.value) },
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                />
              </div>
            </>
          ) : null}

          {section === 'maintenance' ? (
            <>
              <div>
                <h3 className="font-display text-base font-semibold text-[#0F172A]">Maintenance Mode</h3>
                <p className="text-xs text-[#64748B]">
                  Temporarily pause access for Managers, Cashiers, and Shareholders while Administrators stay logged in
                </p>
              </div>
              <label className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs font-semibold text-[#92400E]">
                <input
                  type="checkbox"
                  checked={draft.maintenance.enabled}
                  onChange={(e) =>
                    setDraft({ ...draft, maintenance: { ...draft.maintenance, enabled: e.target.checked } })
                  }
                  className="h-4 w-4 accent-[#D97706]"
                />
                Enable Maintenance Mode (non-admin requests return 503 with custom notice below)
              </label>
              <div>
                <label className="block text-xs font-medium text-[#334155]">
                  Custom Maintenance Message <span className="text-[#DC2626]">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={draft.maintenance.message}
                  onChange={(e) =>
                    setDraft({ ...draft, maintenance: { ...draft.maintenance, message: e.target.value } })
                  }
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </div>
            </>
          ) : null}

          {section === 'api' ? (
            <>
              <div>
                <h3 className="font-display text-base font-semibold text-[#0F172A]">API Rate Limits & API Keys</h3>
                <p className="text-xs text-[#64748B]">Configure per-IP API rate limits and manage integration API keys</p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Global Rate Limit (req/min per IP)</label>
                  <input
                    type="number"
                    min={10}
                    max={1000}
                    value={draft.api.global_rate_limit_per_min}
                    onChange={(e) =>
                      setDraft({ ...draft, api: { ...draft.api, global_rate_limit_per_min: Number(e.target.value) } })
                    }
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">Auth Endpoint Rate Limit (req/min)</label>
                  <input
                    type="number"
                    min={5}
                    max={200}
                    value={draft.api.auth_rate_limit_per_min}
                    onChange={(e) =>
                      setDraft({ ...draft, api: { ...draft.api, auth_rate_limit_per_min: Number(e.target.value) } })
                    }
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>
            </>
          ) : null}

          <div className="pt-2">
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="rounded-lg bg-[#15803D] px-5 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
            >
              {saveMutation.isPending ? 'Saving...' : `Save ${section.charAt(0).toUpperCase() + section.slice(1)} Settings`}
            </button>
          </div>
        </form>

        {/* API Keys Management Table (shown under API section) */}
        {section === 'api' ? (
          <div className="space-y-4 border-t border-[#E2E8E4] pt-5">
            <h4 className="font-display text-sm font-semibold text-[#0F172A]">API Keys</h4>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="Integration name (e.g. Accounting Sync)"
                className="flex-1 rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs"
              />
              <input
                type="number"
                value={newKeyRate}
                onChange={(e) => setNewKeyRate(e.target.value)}
                className="w-24 rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs"
                title="Requests per minute"
              />
              <button
                type="button"
                disabled={!newKeyName.trim() || createKeyMutation.isPending}
                onClick={() => createKeyMutation.mutate()}
                className="rounded-lg bg-[#0F172A] px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                Generate Key
              </button>
            </div>

            {createdKeyToken ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-[#14532D]">New API Key (copy now — shown once):</div>
                  <code className="break-all font-mono text-[#0F172A]">{createdKeyToken}</code>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(createdKeyToken);
                    toast.success('API key copied to clipboard.');
                  }}
                  className="inline-flex items-center gap-1 rounded bg-[#15803D] px-2.5 py-1 text-white"
                >
                  <Copy className="h-3 w-3" /> Copy
                </button>
              </div>
            ) : null}

            <div className="overflow-x-auto rounded-lg border border-[#E2E8E4]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-[#475569]">
                  <tr>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Prefix</th>
                    <th className="px-4 py-2.5">Limit</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Created</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8E4]">
                  {(query.data?.api_keys || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-4 text-center text-[#64748B]">
                        No API keys generated yet.
                      </td>
                    </tr>
                  ) : (
                    query.data!.api_keys.map((k) => (
                      <tr key={k.id}>
                        <td className="px-4 py-2.5 font-medium text-[#0F172A]">{k.name}</td>
                        <td className="px-4 py-2.5 font-mono text-[#475569]">{k.key_prefix}…</td>
                        <td className="px-4 py-2.5 font-mono">{k.rate_limit_per_min}/min</td>
                        <td className="px-4 py-2.5">
                          <StatusLabel tone={k.revoked_at ? 'red' : 'green'} label={k.revoked_at ? 'Revoked' : 'Active'} />
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[#64748B]">{formatDateTime(k.created_at)}</td>
                        <td className="px-4 py-2.5 text-right">
                          {!k.revoked_at ? (
                            <button
                              type="button"
                              onClick={() => revokeKeyMutation.mutate(k.id)}
                              className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-[#DC2626] hover:bg-red-50"
                            >
                              <Trash2 className="h-3 w-3" /> Revoke
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
