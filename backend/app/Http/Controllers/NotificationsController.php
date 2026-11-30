<?php

namespace App\Http\Controllers;

use App\Support\Api;
use App\Support\NotificationInbox;
use App\Support\Sessions;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\StreamedResponse;

final class NotificationsController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        return Api::ok('Notifications retrieved.', $this->snapshot(Api::actor($request)))
            ->header('Cache-Control', 'no-store');
    }

    public function stream(Request $request): JsonResponse|StreamedResponse
    {
        $actor = Api::actor($request);
        $session = $request->attributes->get('argivit.session');
        if (!config('argivit.notification_stream') || $session === null || $request->attributes->has('argivit.impersonator')) {
            return Api::fail('Live streaming is unavailable for this session.', 409);
        }

        return response()->stream(function () use ($actor, $session): void {
            $previous = null;
            for ($attempt = 0; $attempt < 10 && !connection_aborted(); $attempt++) {
                if (Sessions::validOrigin($session, $actor) === null) {
                    return;
                }
                $encoded = json_encode($this->snapshot($actor), JSON_THROW_ON_ERROR);
                if ($encoded !== $previous) {
                    echo 'data: '.$encoded."\n\n";
                    $previous = $encoded;
                } else {
                    echo ": keep-alive\n\n";
                }
                if (ob_get_level() > 0) {
                    ob_flush();
                }
                flush();
                if ($attempt < 9) {
                    sleep(2);
                }
            }
        }, 200, ['Content-Type' => 'text/event-stream', 'Cache-Control' => 'no-cache, no-store', 'X-Accel-Buffering' => 'no']);
    }

    public function markRead(Request $request): JsonResponse
    {
        $this->inbox(Api::actor($request))->whereNull('read_at')->update(['read_at' => Api::now()]);

        return Api::ok('All notifications marked as read.');
    }

    public function show(Request $request, string $id): JsonResponse
    {
        $row = $this->noticeDetails($this->inbox(Api::actor($request))->where('user_notifications.id', $id))->first();
        if ($row === null) {
            return Api::fail('This notification is unavailable.', 404);
        }

        return Api::ok('Notification retrieved.', $this->formatNotice($row))->header('Cache-Control', 'no-store');
    }

    public function markOneRead(Request $request, string $id): JsonResponse
    {
        $this->inbox(Api::actor($request))->where('id', $id)->whereNull('read_at')->update(['read_at' => Api::now()]);

        return Api::ok('Notification marked as read.');
    }

    public function dismiss(Request $request, string $id): JsonResponse
    {
        $this->inbox(Api::actor($request))->where('id', $id)->update(['dismissed_at' => Api::now()]);

        return Api::ok('Notification removed.');
    }

    public function preference(Request $request): JsonResponse
    {
        $input = $request->validate(['kind' => ['required', Rule::in(NotificationInbox::KINDS)], 'enabled' => 'required|boolean']);
        DB::table('notification_preferences')->upsert([
            'user_id' => Api::actor($request)['id'], 'kind' => $input['kind'], 'enabled' => (int) $input['enabled'],
        ], ['user_id', 'kind'], ['enabled']);

        return Api::ok('Notification preference saved.');
    }

    private function snapshot(array $actor): array
    {
        $query = $this->inbox($actor);
        $preferences = array_map(static fn ($enabled): bool => (bool) $enabled,
            DB::table('notification_preferences')->where('user_id', $actor['id'])->pluck('enabled', 'kind')->all());

        return [
            'items' => $this->noticeDetails(clone $query)
                ->orderByDesc('user_notifications.created_at')->orderByDesc('user_notifications.id')->limit(30)
                ->get()->map($this->formatNotice(...))->all(),
            'unread' => (clone $query)->whereNull('read_at')->count(),
            'preferences' => $preferences + array_fill_keys(NotificationInbox::KINDS, true),
            'stream_enabled' => (bool) config('argivit.notification_stream'),
        ];
    }

    private function noticeDetails(Builder $query): Builder
    {
        return $query->leftJoin('audit_logs as audit', 'audit.id', '=', 'user_notifications.event_key')
            ->select('user_notifications.*', 'audit.action as audit_action', 'audit.entity_id as audit_entity_id');
    }

    private function formatNotice(object $row): array
    {
        $key = $row->event_key;
        $target = match (true) {
            preg_match('/^return-(?:approval|approved|rejected)-(rap-[a-f0-9]+)$/D', $key, $match) === 1 =>
                ['type' => 'return_approval', 'id' => $match[1]],
            str_starts_with($key, NotificationInbox::LOAN_EVENT_PREFIX.'application-') =>
                ['type' => 'loan_applications', 'id' => substr($key, strlen(NotificationInbox::LOAN_EVENT_PREFIX.'application-'))],
            str_starts_with($key, NotificationInbox::LOAN_EVENT_PREFIX.'due-') => ['type' => 'loan_accounts'],
            str_starts_with($key, 'stock-'), str_starts_with($key, 'lowstock-') => ['type' => 'inventory'],
            str_starts_with($key, 'storage-'), $row->audit_action === 'system.backup_failed' => ['type' => 'backups'],
            $row->audit_action === 'auth.suspicious_activity' => ['type' => 'audit'],
            in_array($row->audit_action, ['shareholder.approved', 'shareholder.rejected'], true) => ['type' => 'membership'],
            in_array($row->audit_action, ['loan_application.approved', 'loan_application.rejected'], true) =>
                ['type' => 'loan_applications', 'id' => $row->audit_entity_id],
            default => null,
        };

        return [
            'id' => $row->id, 'kind' => $row->kind, 'title' => $row->title, 'message' => $row->message,
            'created_at' => $row->created_at, 'read_at' => $row->read_at, 'target' => $target,
        ];
    }

    private function inbox(array $actor): Builder
    {
        $inbox = DB::table('user_notifications')->where('user_notifications.user_id', $actor['id'])
            ->whereNull('user_notifications.dismissed_at');
        if ($actor['role'] === 'manager') {
            $inbox->where('event_key', 'like', NotificationInbox::LOAN_EVENT_PREFIX.'%');
        } elseif ($actor['role'] === 'cashier') {
            $inbox->where('event_key', 'not like', NotificationInbox::LOAN_EVENT_PREFIX.'%')
                ->whereNotExists(function (Builder $audit): void {
                    $audit->selectRaw('1')->from('audit_logs as loan_audit')
                        ->whereColumn('loan_audit.id', 'user_notifications.event_key')
                        ->where('loan_audit.action', 'like', 'loan%');
                });
        }

        return $inbox;
    }
}
