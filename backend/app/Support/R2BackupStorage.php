<?php

namespace App\Support;

use Aws\S3\S3Client;
use RuntimeException;
use Throwable;

final class R2BackupStorage
{
    public static function settings(): array
    {
        $cfg = config('argivit.r2', []);
        $site = SiteSettings::category('backup');

        $endpoint = trim((string) ($cfg['endpoint'] ?: ($site['r2_endpoint'] ?? '')));
        $bucket = trim((string) ($cfg['bucket'] ?: ($site['r2_bucket'] ?? 'argivit-backups')));
        $prefix = trim((string) ($cfg['prefix'] ?: ($site['r2_prefix'] ?? 'backups')), '/');
        $key = trim((string) ($cfg['access_key_id'] ?? ''));
        $secret = trim((string) ($cfg['secret_access_key'] ?? ''));
        $enabled = (bool) ($cfg['enabled'] ?? false) || !empty($site['r2_enabled']);

        return [
            'enabled' => $enabled,
            'configured' => $enabled && $endpoint !== '' && $bucket !== '' && $key !== '' && $secret !== '',
            'has_credentials' => $key !== '' && $secret !== '',
            'endpoint' => $endpoint,
            'bucket' => $bucket,
            'region' => (string) ($cfg['region'] ?: 'auto'),
            'prefix' => $prefix !== '' ? $prefix : 'backups',
            'access_key_id' => $key,
            'secret_access_key' => $secret,
        ];
    }

    public static function publicStatus(): array
    {
        $s = self::settings();

        return [
            'provider' => 'Cloudflare R2',
            'enabled' => $s['enabled'],
            'configured' => $s['configured'],
            'has_credentials' => $s['has_credentials'],
            'bucket' => $s['bucket'],
            'endpoint' => $s['endpoint'],
            'prefix' => $s['prefix'],
        ];
    }

    public static function isConfigured(): bool
    {
        return self::settings()['configured'];
    }

    public static function objectKey(string $filename, bool $scheduled): string
    {
        $prefix = self::settings()['prefix'];
        $folder = $scheduled ? 'scheduled' : 'manual';

        return "{$prefix}/{$folder}/{$filename}";
    }

    public static function upload(string $localPath, string $objectKey): array
    {
        $settings = self::settings();
        if (!$settings['configured']) {
            throw new RuntimeException('Cloudflare R2 backup credentials are not configured.');
        }
        $bytes = filesize($localPath);
        if ($bytes === false || $bytes <= 0) {
            throw new RuntimeException('Backup file is empty or unreadable.');
        }
        $sha256 = hash_file('sha256', $localPath);
        $stream = fopen($localPath, 'rb');
        if ($stream === false) {
            throw new RuntimeException('Could not open backup file for R2 upload.');
        }

        $client = self::client($settings);
        try {
            $client->putObject([
                'Bucket' => $settings['bucket'],
                'Key' => $objectKey,
                'Body' => $stream,
                'ContentType' => str_ends_with($objectKey, '.zip') ? 'application/zip' : 'application/octet-stream',
                'CacheControl' => 'private, no-store',
                'Metadata' => [
                    'sha256' => (string) $sha256,
                    'source' => 'argivit-store',
                ],
            ]);
        } finally {
            if (is_resource($stream)) {
                fclose($stream);
            }
        }

        // Verify uploaded object exists in R2 with matching byte length
        $head = $client->headObject([
            'Bucket' => $settings['bucket'],
            'Key' => $objectKey,
        ]);
        $remoteBytes = (int) ($head['ContentLength'] ?? 0);
        if ($remoteBytes !== $bytes) {
            throw new RuntimeException("R2 integrity check failed: expected {$bytes} bytes, got {$remoteBytes} bytes.");
        }

        return [
            'bucket' => $settings['bucket'],
            'key' => $objectKey,
            'size_bytes' => $remoteBytes,
            'sha256' => $sha256,
            'etag' => trim((string) ($head['ETag'] ?? ''), '"'),
        ];
    }

    public static function delete(string $objectKey): void
    {
        $settings = self::settings();
        if (!$settings['configured']) {
            return;
        }
        try {
            self::client($settings)->deleteObject([
                'Bucket' => $settings['bucket'],
                'Key' => $objectKey,
            ]);
        } catch (Throwable $error) {
            logger()->warning('Could not delete expired R2 backup object.', [
                'key' => $objectKey,
                'error' => $error->getMessage(),
            ]);
        }
    }

    public static function testConnection(): array
    {
        $settings = self::settings();
        if (!$settings['has_credentials'] || $settings['endpoint'] === '' || $settings['bucket'] === '') {
            throw new RuntimeException(
                'Set ARGIVIT_R2_ACCESS_KEY_ID, ARGIVIT_R2_SECRET_ACCESS_KEY, ARGIVIT_R2_ENDPOINT, and ARGIVIT_R2_BUCKET in backend/.env first.'
            );
        }
        $client = self::client($settings);
        $client->headBucket(['Bucket' => $settings['bucket']]);
        $listed = $client->listObjectsV2([
            'Bucket' => $settings['bucket'],
            'Prefix' => $settings['prefix'].'/',
            'MaxKeys' => 10,
        ]);
        $objects = [];
        foreach ($listed['Contents'] ?? [] as $item) {
            $objects[] = [
                'key' => (string) ($item['Key'] ?? ''),
                'size_bytes' => (int) ($item['Size'] ?? 0),
                'last_modified' => isset($item['LastModified']) ? (string) $item['LastModified'] : null,
            ];
        }

        return [
            'bucket' => $settings['bucket'],
            'endpoint' => $settings['endpoint'],
            'prefix' => $settings['prefix'],
            'object_count' => count($objects),
            'recent_objects' => $objects,
        ];
    }

    private static function client(array $settings): S3Client
    {
        return new S3Client([
            'version' => 'latest',
            'region' => $settings['region'],
            'endpoint' => $settings['endpoint'],
            'credentials' => [
                'key' => $settings['access_key_id'],
                'secret' => $settings['secret_access_key'],
            ],
            'use_path_style_endpoint' => true,
            'request_checksum_calculation' => 'when_required',
            'response_checksum_validation' => 'when_required',
            'http' => ['connect_timeout' => 5, 'timeout' => 120],
        ]);
    }
}
