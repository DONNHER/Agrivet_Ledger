<?php

namespace App\Support;

use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

final class Api
{
    public static function ok(string $message, mixed $data = null, mixed $meta = null, int $status = 200, ?string $location = null): JsonResponse
    {
        $response = response()->json(['success' => true, 'message' => $message, 'data' => $data, 'meta' => $meta], $status);
        if ($status === 201) {
            $resolvedLocation = $location;
            if ($resolvedLocation === null && is_array($data) && isset($data['id']) && is_scalar($data['id'])) {
                $path = rtrim((string) request()?->getPathInfo(), '/');
                if ($path !== '') {
                    $resolvedLocation = $path.'/'.$data['id'];
                }
            }
            if ($resolvedLocation !== null) {
                $response->header('Location', $resolvedLocation);
            }
        }

        return $response;
    }

    public static function fail(string $message, int $status = 400, ?array $errors = null, ?string $code = null): JsonResponse
    {
        $errorCode = $code ?? match (true) {
            $status === 400 => 'BAD_REQUEST',
            $status === 401 => 'UNAUTHORIZED',
            $status === 403 => 'FORBIDDEN',
            $status === 404 => 'NOT_FOUND',
            $status === 409 => 'CONFLICT',
            $status === 422 => 'VALIDATION_ERROR',
            $status === 429 => 'RATE_LIMIT_EXCEEDED',
            $status >= 500 => 'INTERNAL_SERVER_ERROR',
            default => 'API_ERROR',
        };

        $details = [];
        if ($errors !== null) {
            foreach ($errors as $field => $messages) {
                if (is_array($messages)) {
                    foreach ($messages as $item) {
                        $details[] = ['field' => (string) $field, 'message' => (string) $item];
                    }
                } elseif (is_scalar($messages)) {
                    $details[] = ['field' => (string) $field, 'message' => (string) $messages];
                }
            }
        }

        $body = [
            'success' => false,
            'message' => $message,
            'data' => null,
            'meta' => null,
            'error' => [
                'code' => $errorCode,
                'message' => $message,
                'details' => $details,
            ],
        ];
        if ($errors !== null) {
            $body['errors'] = $errors;
        }

        return response()->json($body, $status);
    }

    public static function resolveLimit(Request $request, int $default = 10, int $max = 100): int
    {
        $raw = $request->query('limit', $request->query('per_page', $default));

        return min($max, max(1, (int) ($raw ?: $default)));
    }

    public static function hasPagination(Request $request): bool
    {
        return $request->query->has('page') || $request->query->has('limit') || $request->query->has('per_page');
    }

    public static function paginationMeta(int $page, int $limit, int $total, int $returnedCount, array $extra = []): array
    {
        $totalPages = max(1, (int) ceil($total / max(1, $limit)));
        $offset = ($page - 1) * $limit;

        return array_merge([
            'page' => $page,
            'limit' => $limit,
            'per_page' => $limit,
            'total' => $total,
            'total_pages' => $totalPages,
            'has_more' => $offset + $returnedCount < $total,
        ], $extra);
    }

    /**
     * Parses ?sort=-created_at or ?sort=name against an allowlist of column SQL expressions.
     */
    public static function resolveOrderBy(Request $request, array $allowedColumns, string $defaultOrderSql): string
    {
        $raw = trim((string) $request->query('sort', ''));
        if ($raw === '') {
            return $defaultOrderSql;
        }
        $desc = str_starts_with($raw, '-');
        $key = ltrim($raw, '+-');
        if (!isset($allowedColumns[$key])) {
            return $defaultOrderSql;
        }
        $dir = $desc ? 'DESC' : 'ASC';

        return $allowedColumns[$key].' '.$dir;
    }

    public static function actor(Request $request): array
    {
        return $request->attributes->get('argivit.actor', []);
    }

    public static function id(string $prefix): string
    {
        return $prefix.'-'.bin2hex(random_bytes(4));
    }

    public static function now(): string
    {
        return CarbonImmutable::now('UTC')->format('Y-m-d\TH:i:s.v\Z');
    }

    public static function audit(array $actor, string $action, string $entityType, string $entityId, array $metadata = []): void
    {
        $id = (string) Str::uuid();
        Sql::run(
            'INSERT INTO audit_logs (id, actor_id, actor_name, action, entity_type, entity_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [$id, $actor['id'], $actor['name'], $action, $entityType, $entityId,
                json_encode((object) $metadata, JSON_THROW_ON_ERROR), self::now()],
        );
        NotificationInbox::onAudit($id, $action, $entityId);
    }

    public static function diff(array $before, array $after): array
    {
        $changes = [];
        foreach ($after as $key => $newVal) {
            $oldVal = $before[$key] ?? null;
            if ((string) json_encode($oldVal) !== (string) json_encode($newVal)) {
                $changes[$key] = ['old' => $oldVal, 'new' => $newVal];
            }
        }

        return ['changes' => $changes];
    }
}
