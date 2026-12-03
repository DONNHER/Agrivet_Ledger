<?php

namespace App\Support;

use Carbon\CarbonImmutable;
use Illuminate\Mail\Message;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Throwable;

final class NotificationInbox
{
    public const KINDS = ['system', 'warning', 'critical', 'reminder'];
    public const LOAN_EVENT_PREFIX = 'loan-';

    public static function add(string $userId, string $key, string $kind, string $title, string $message): void
    {
        $role = DB::table('users')->where('id', $userId)->value('role');
        if (!str_starts_with($key, self::LOAN_EVENT_PREFIX)
            && $role === 'manager') {
            return;
        }
        if ($role === 'cashier' && (str_starts_with($key, self::LOAN_EVENT_PREFIX)
            || DB::table('audit_logs')->where('id', $key)->where('action', 'like', 'loan%')->exists())) {
            return;
        }

        $enabled = DB::table('notification_preferences')->where('user_id', $userId)->where('kind', $kind)->value('enabled');
        if ($enabled === null) {
            $defaults = SiteSettings::category('notifications');
            $defaultKey = 'default_'.$kind;
            if (array_key_exists($defaultKey, $defaults) && !(bool) $defaults[$defaultKey]) {
                return;
            }
        } elseif (!(bool) $enabled) {
            return;
        }

        DB::table('user_notifications')->insertOrIgnore([
            'id' => (string) Str::uuid(), 'user_id' => $userId, 'event_key' => $key,
            'kind' => $kind, 'title' => $title, 'message' => $message, 'created_at' => Api::now(),
        ]);
    }

    public static function notifyAdminsCritical(string $key, string $title, string $message): void
    {
        self::operators(['admin'], $key, 'critical', $title, $message);
        self::emailAdmins('[CRITICAL] '.$title, $message);
    }

    public static function emailAdmins(string $subject, string $body, ?string $attachmentPath = null): void
    {
        try {
            $emailSettings = SiteSettings::category('email');
            if (empty($emailSettings['enable_email_alerts']) && $attachmentPath === null) {
                return;
            }
            $backupSettings = SiteSettings::category('backup');
            $customRecipients = array_filter(array_map('trim', explode(',', (string) ($backupSettings['email_recipients'] ?? ''))));
            $adminEmails = DB::table('users')
                ->where('role', 'admin')
                ->where('account_status', 'active')
                ->whereNull('deleted_at')
                ->pluck('email')
                ->all();
            $recipients = array_values(array_unique(array_merge($adminEmails, $customRecipients)));
            foreach ($recipients as $recipient) {
                if (!filter_var($recipient, FILTER_VALIDATE_EMAIL)) {
                    continue;
                }
                self::deliverEmail($recipient, $subject, $body, $attachmentPath);
            }
        } catch (Throwable $error) {
            logger()->warning('Admin alert email skipped.', ['error' => $error->getMessage()]);
        }
    }

    public static function emailUser(string $email, string $subject, string $body, ?string $attachmentPath = null): bool
    {
        try {
            if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
                return false;
            }
            self::deliverEmail($email, $subject, $body, $attachmentPath);

            return true;
        } catch (Throwable $error) {
            logger()->warning('User email delivery failed.', ['error' => $error->getMessage()]);

            return false;
        }
    }

    public static function onAudit(string $event, string $action, string $entityId): void
    {
        if ($action === 'auth.suspicious_activity') {
            self::operators(['admin'], $event, 'critical', 'Repeated failed sign-in attempts',
                'Review suspicious activity in the audit log.');
        } elseif ($action === 'system.backup_failed') {
            self::operators(['admin'], $event, 'critical', 'Backup failed',
                'Review the backup log for the latest attempt.');
        } elseif (in_array($action, ['shareholder.approved', 'shareholder.rejected'], true)) {
            $userId = DB::table('shareholder_profiles')->where('id', $entityId)->value('user_id');
            if ($userId !== null) {
                self::add($userId, $event, 'system', 'Membership review updated', 'Open Membership to view the decision.');
            }
        } elseif ($action === 'loan_application.submitted') {
            self::operators(['manager'], self::LOAN_EVENT_PREFIX.'application-'.$entityId, 'system',
                'New loan application', 'Open Loan Management to review the request.');
        } elseif (in_array($action, ['loan_application.approved', 'loan_application.rejected'], true)) {
            $userId = DB::table('loan_applications as a')->join('shareholder_profiles as sp', 'sp.id', '=', 'a.shareholder_id')
                ->where('a.id', $entityId)->value('sp.user_id');
            if ($userId !== null) {
                self::add($userId, $event, 'system', 'Loan application reviewed', 'Open Loans to view the decision.');
            }
        }
    }

    public static function scheduled(): void
    {
        $today = CarbonImmutable::today('Asia/Manila');
        $date = $today->toDateString();
        $notifSettings = SiteSettings::category('notifications');
        $lowThreshold = max(1, (int) ($notifSettings['low_stock_threshold'] ?? 50));

        $outOfStock = DB::table('inventory_balances as i')->join('products as p', 'p.id', '=', 'i.product_id')
            ->where('i.location_id', Catalog::MAIN_LOCATION)
            ->where('p.status', 'active')->whereNull('p.deleted_at')->where('i.quantity_base', '<=', 0)->count();
        if ($outOfStock > 0) {
            $msg = "Inventory has {$outOfStock} active products with zero available stock.";
            self::operators(['admin'], 'stock-'.$date, 'warning', 'Products out of stock', $msg);
            self::emailAdmins('Low Stock Warning — Out of Stock Items', $msg);
        }

        $lowStock = DB::table('inventory_balances as i')->join('products as p', 'p.id', '=', 'i.product_id')
            ->where('i.location_id', Catalog::MAIN_LOCATION)
            ->where('p.status', 'active')->whereNull('p.deleted_at')
            ->where('i.quantity_base', '>', 0)->where('i.quantity_base', '<=', $lowThreshold)->count();
        if ($lowStock > 0) {
            $msg = "Inventory has {$lowStock} active products at or below {$lowThreshold} kg low-stock threshold.";
            self::operators(['admin'], 'lowstock-'.$date, 'warning', 'Low stock threshold alert', $msg);
            self::emailAdmins('Low Stock Warning — Replenishment Needed', $msg);
        }

        $capacity = disk_total_space(storage_path());
        $available = disk_free_space(storage_path());
        if ($capacity !== false && $capacity > 0 && $available !== false && 1 - $available / $capacity >= .85) {
            $pct = round((1 - $available / $capacity) * 100, 1);
            $msg = "Server storage is at {$pct}% capacity (≥85%). Review backup files, expired archives, and logs to free up space.";
            self::operators(['admin'], 'storage-'.$date, 'warning', 'Server storage above 85%', $msg);
            self::emailAdmins('System Warning: Server Storage Capacity ≥ 85%', $msg);
        }

        $due = DB::table('loan_installments as i')->join('loans as l', 'l.id', '=', 'i.loan_id')
            ->join('shareholder_profiles as sp', 'sp.id', '=', 'l.shareholder_id')
            ->join('users as u', 'u.id', '=', 'sp.user_id')
            ->whereIn('i.status', ['pending', 'partial'])->where('u.account_status', 'active')->whereNull('u.deleted_at')
            ->whereBetween('i.due_date', [$date, $today->addDays(4)->toDateString()])
            ->get(['i.id', 'i.due_date', 'u.id as user_id', 'u.email']);
        foreach ($due as $installment) {
            $dueDate = substr($installment->due_date, 0, 10);
            $msg = "An installment is due on {$dueDate}. View Loans for details.";
            self::add($installment->user_id, self::LOAN_EVENT_PREFIX.'due-'.$installment->id, 'reminder', 'Upcoming loan installment', $msg);
            if (!empty(SiteSettings::category('email')['enable_email_alerts'])) {
                self::emailUser($installment->email, 'Reminder: Upcoming Loan Installment', $msg);
            }
        }
    }

    private static function deliverEmail(string $to, string $subject, string $body, ?string $attachmentPath = null): void
    {
        $siteName = (string) (SiteSettings::category('branding')['site_name'] ?? 'Argivit Store');
        Mail::raw($body, static function (Message $message) use ($to, $subject, $siteName, $attachmentPath): void {
            $message->to($to)->subject("[{$siteName}] {$subject}");
            if ($attachmentPath !== null && is_file($attachmentPath) && filesize($attachmentPath) <= 10 * 1024 * 1024) {
                $message->attach($attachmentPath);
            }
        });
    }

    public static function operators(array $roles, string $key, string $kind, string $title, string $message): void
    {
        $users = DB::table('users')->whereIn('role', $roles)->where('account_status', 'active')->whereNull('deleted_at')->pluck('id');
        foreach ($users as $id) {
            self::add($id, $key, $kind, $title, $message);
        }
    }
}
