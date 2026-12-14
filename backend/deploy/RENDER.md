# Move AgriVet Ledger from Kali to Render and Neon

Run the production React shop and the Laravel API on one Render Docker web service. The shop sends its API requests to the same origin. The Electron register uses that HTTPS origin for enrollment, sync, pickup, and returns. Its enrolled cashier sign-in, unsynced sales, and saved receipts stay in local SQLite. PostgreSQL runs in the existing Neon project. Private uploads and local backup archives use the Render service's persistent disk.

Keep Kali available for the export and verification. Keep the current database and storage volumes as a rollback copy.

## 1. Prepare the destination and collect settings

- In the existing Neon project, create an isolated branch for rehearsal. Create a new empty database on that branch. Use PostgreSQL 17 or newer and a role that owns the target database. Get the direct connection URL from **Connect** with connection pooling disabled. Use the same topology for the final import into a separate, empty destination database. For scheduled backups, the Render image's `pg_dump` major version must be at least the Neon server's major version. Check it in the Render shell before enabling the scheduler.
- Prepare a paid Render Docker web service only after reviewing its plan and disk charges. Use the [Render Docker setup](https://render.com/docs/docker) and [persistent disk settings](https://render.com/docs/disks).

Use the following settings on the **New Web Service** form.

| Setting | Value |
| --- | --- |
| Repository | `DONNHER/Agrivet_Ledger` |
| Branch | The branch containing the tested Render changes |
| Language | Docker |
| Root Directory | Repository root, leave blank |
| Dockerfile Path | `./backend/deploy/Dockerfile` |
| Docker Build Context | `.` |
| Docker Command | Leave blank to use the image default |
| Pre-Deploy Command | `php artisan migrate --force --no-interaction` |
| Health Check Path | `/api/ready` |
| Persistent disk mount | `/srv/argivet/storage/app/private` |
| Auto-deploy | Off during rehearsal and cutover |

From the checkout on Kali, export only settings supported by Render from the running API. This creates a private file outside the repo. It requires VMware if the running API is inside the VM.

```bash
(
  set -euo pipefail
  umask 077
  staging=$(mktemp -d "$HOME/agrivet-render.XXXXXX")
  docker compose --env-file "$HOME/.config/argivet-ledger/server.env" \
    -f backend/deploy/compose.yaml exec -T pos_api printenv -0 |
    python3 -c '
import json, sys
settings = dict(row.split("=", 1) for row in sys.stdin.buffer.read().decode().split("\0") if "=" in row)
if not settings.get("APP_KEY"):
    sys.exit("The running API did not provide APP_KEY.")
keys = {"APP_KEY", "JWT_SECRET", "ARGIVIT_EMAIL_MFA", "GEMINI_API_KEY", "GEMINI_MODEL"}
for key, value in sorted(settings.items()):
    if value and (key in keys or key.startswith(("MAIL_", "ARGIVIT_R2_"))):
        print(key + "=" + json.dumps(value, ensure_ascii=False))
' > "$staging/render.env"
  printf 'Private settings saved to %s/render.env\n' "$staging"
)
```

Use the file to enter settings privately on Render's **Environment** page. `APP_KEY` must match the active Kali application key, and `JWT_SECRET` must match if configured. Keep current mail, MFA, AI, and backup integrations when in use. A rehearsal environment should have scheduled jobs disabled, and any email checks should use an approved test mailbox. The stored MFA policy can require SMTP even when the environment default is off. [Render environment variables](https://render.com/docs/configure-environment-variables)

Add these deployment-specific settings. Keep the database URL in Render and outside the repository. The direct URL avoids transaction-pooling differences with the application's `argivit` schema search path and works for migrations and the existing backup process.

| Variable | Value |
| --- | --- |
| `APP_ENV` | `production` |
| `APP_DEBUG` | `false` |
| `APP_URL`, `ARGIVIT_WEB_URL` | Render's assigned HTTPS origin, or your verified custom domain |
| `LOG_CHANNEL` | `stderr` |
| `DB_CONNECTION` | `pgsql` |
| `DATABASE_URL` | Direct Neon connection URL for the new database, with TLS enabled |
| `DB_SSLMODE` | `require` |
| `DOCUMENT_STORAGE_DISK` | `local` |
| `CACHE_STORE`, `SESSION_DRIVER` | `file`, `array`, respectively |
| `ARGIVIT_POS_DEVICE_PICKUP` | `true` |
| `ARGIVIT_ENABLE_SCHEDULER` | `false` for rehearsal, `true` after cutover |

## 2. Rehearse the migration

From the Kali checkout, make a private snapshot and compare the restored schema, counts, and representative upload downloads before the production maintenance window. Use the same steps in section 3 on the rehearsal branch, but do not stop the old app or move enrolled registers during rehearsal. A rehearsal snapshot taken during regular operations may have files that are newer than the database dump.

Verify the build with the user-run commands below from the repository root, with Docker running. The default Dockerfile stage is the Render image. Existing Kali workflows explicitly select their own targets.

```bash
bash -n backend/deploy/render-start.sh
php -l backend/routes/web.php
docker build --target render -f backend/deploy/Dockerfile -t agrivet-render-check .
docker run --rm --entrypoint apache2ctl agrivet-render-check -t
```

## 3. Take and restore the final snapshot

Announce a maintenance window. Renew any near-expiry register enrollment on Kali, finish checkouts, and sync every register until its queue is empty. Close the registers during the final cutover. Once the updated workflows are on `main`, set the GitHub Actions repository variable `AGRIVET_DEPLOY_TARGET` to `render` under **Settings → Secrets and variables → Actions → Variables**. This skips Kali deployments and the tunnel watchdog while keeping the CI test job. Confirm no old workflow is queued or running before stopping the old API and scheduler.

Run from the checkout on Kali. The `stop` command takes the old shop API and POS API offline. It preserves the containers, volumes, and disk data. Omit that line for the rehearsal copy only.

```bash
(
  set -euo pipefail
  umask 077
  snapshot=$(mktemp -d "$HOME/agrivet-cutover.XXXXXX")
  compose=(docker compose --env-file "$HOME/.config/argivet-ledger/server.env" -f backend/deploy/compose.yaml)
  pos_id=$("${compose[@]}" ps -q pos_api)
  test -n "$pos_id"
  "${compose[@]}" stop pos_api loan_api scheduler
  "${compose[@]}" exec -T postgres sh -ec \
    'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl' \
    > "$snapshot/ledger.dump"
  "${compose[@]}" exec -T postgres pg_restore --list < "$snapshot/ledger.dump" > "$snapshot/manifest.txt"
  grep -Fq 'TABLE DATA public argivit_migrations' "$snapshot/manifest.txt"
  docker cp "$pos_id:/srv/argivet/storage/app/private/." - | gzip > "$snapshot/private.tar.gz"
  gzip -t "$snapshot/private.tar.gz"
  printf 'Verified archive files in %s\n' "$snapshot"
)
```

Use the full database archive. The built-in application backup scopes its dump to `argivit`, while Laravel's migration history lives in `public.argivit_migrations`.

In a Kali terminal with PostgreSQL 17 or newer client tools, change into the snapshot directory printed above. This writes to the new, empty Neon database. It performs the restore in one transaction and carries over source users, product and loan records, and register sync credentials.

```bash
(
  set -euo pipefail
  printf 'Direct Neon URL for the new empty database: '
  IFS= read -r -s neon_url
  printf '\n'
  PGDATABASE="$neon_url" psql -X -v ON_ERROR_STOP=1 -c \
    "SELECT current_database(), current_setting('server_version'), to_regnamespace('argivit'), to_regclass('public.argivit_migrations');"
  printf 'Type RESTORE after verifying the database name and empty schema: '
  IFS= read -r answer
  test "$answer" = RESTORE
  PGDATABASE="$neon_url" pg_restore --single-transaction --exit-on-error --no-owner --no-acl ledger.dump
  PGDATABASE="$neon_url" psql -X -v ON_ERROR_STOP=1 -c \
    'SELECT (SELECT count(*) FROM argivit.users) AS users, (SELECT count(*) FROM argivit.products) AS products, (SELECT count(*) FROM argivit.sales) AS sales, (SELECT count(*) FROM argivit.loans) AS loans, (SELECT count(*) FROM argivit.shareholder_documents) AS documents;'
)
```

The first query should show the intended database name and blank values for both AgriVet objects. Compare the final counts with the same read-only query on Kali. [Neon import instructions](https://neon.com/docs/import/migrate-from-postgres)

Deploy the Render service against the restored database. Once it is up and its persistent disk is mounted, transfer the private archive over Render SSH using the service's destination from **Connect → SSH**. Run the first line from the snapshot directory and substitute the actual destination. Run the remaining lines in the Render service shell. The extraction writes into the new private disk and preserves the original relative paths.

```bash
scp -s private.tar.gz SERVICE_ID@ssh.REGION.render.com:/tmp/argivet-private.tar.gz
```

```bash
archive=/tmp/argivet-private.tar.gz
private=/srv/argivet/storage/app/private
tar -tzf "$archive" | sed -n '1,10p'
tar --no-same-owner --no-same-permissions -xzf "$archive" -C "$private"
chown -R www-data:www-data "$private"
rm -f "$archive"
```

Inspect the listing privately before extraction. The expected root contains `shareholder-documents` and any existing `backups` directory. Render's shell user needs sufficient permissions to write the disk and set ownership. [Render disk file transfers](https://render.com/docs/disks#transferring-files)

## 4. Verify and cut over

Check both `/api/ready` and `/api/v1/health` on the Render origin. Confirm the health response has the intended Git commit, and sign in through `/online-shop` with an existing authorized account. Compare inventory, sales, loans, and document counts. Open a migrated private document as an authorized user. Test email verification if enabled.

Upgrade the desktop app using the existing Windows user profile. A new register should enter the Render HTTPS origin as its **Laravel server URL**, leave **Online sync URL** blank when both use one server, and complete enrollment once online. On an existing register, sign in as the enrolled cashier. Open **Register → Server connection**, enter the Render HTTPS origin, and select **Move this enrolled register to a new HTTPS address** before saving. Verify locally saved receipts and offline cashier sign-in, then reconnect and confirm a controlled test sale reaches the expected server once. Verify pickup and the sales ledger against Render.

After verification, direct users to the Render origin and enable the Render scheduler. Keep the old scheduler and old API writers stopped. A rollback before new traffic can reuse the original Kali deployment. If Render has accepted new sales, loans, or uploads, reconcile and transfer those writes before restarting old writers. Keep both archives secure and confirm a backup against Neon after cutover.
