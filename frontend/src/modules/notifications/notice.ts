export const notificationKinds = {
  system: 'System updates',
  warning: 'Warnings',
  critical: 'Security and critical alerts',
  reminder: 'Reminders',
} as const;

export type NotificationKind = keyof typeof notificationKinds;

export interface Notice {
  id: string;
  kind: NotificationKind;
  title: string;
  message: string;
  created_at: string;
  read_at: string | null;
  target?:
    | { type: 'return_approval' | 'loan_applications'; id: string }
    | { type: 'loan_accounts' | 'membership' | 'inventory' | 'backups' | 'audit' }
    | null;
}
