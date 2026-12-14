# Deploy Agrivet Ledger on Kali

For the hosted web app and desktop API, see [the Render and Neon migration guide](RENDER.md).

`ci-cd.yml` runs Laravel and React checks on GitHub for pushes and pull requests targeting `main`. A passing push to the canonical repository deploys on the Linux x64 runner labeled `agrivet-deploy`. The app images and both health responses identify the exact commit.

## VM and GitHub

Install the repository's Actions runner from **Settings → Actions → Runners** on Kali. Use a dedicated Agrivet runner directory and the label `agrivet-deploy`. The runner account needs Docker access and the same deployment settings directory used by the manual deployment. Require approval for all external contributors' fork workflows. Create a `production` environment restricted to `main`, and protect `main` with the `test` check and no force pushes.

Copy `server.env.example` to `~/.config/argivet-ledger/server.env`. Use mode `600` and set the VMware address, a unique PostgreSQL password, and a Laravel application key. Keep this file outside the Git checkout. Reserve the VM address so Windows can reconnect to the same origin and sync its saved sales.

From a checkout of the approved commit, run:

```sh
bash backend/deploy/deploy.sh "$(git rev-parse HEAD)"
```

GitHub builds and uploads the commit-tagged images after the test gate. The Kali runner has 10 minutes to download the archive and 8 minutes to verify its SHA-256 checksum and load the images. If either step fails, Kali builds from the same tested commit using its Docker cache where available. Both paths apply Laravel migrations, seed reference data, and verify the version on both Laravel instances and the loan gateway. A manual deploy builds from the checkout. PostgreSQL runs on the private Compose network. The stack also runs one Laravel scheduler and shares persistent private storage between the two API containers.

## Endpoints

- Windows POS connects over the permanent HTTPS origin when the named tunnel is configured. The private VMware connection is `http://192.168.95.128:8081`. The cashier installer stores its catalog and pending sales in local SQLite.
- The loan frontend listens on Kali at `http://127.0.0.1:8082`. Its public gateway allows the loan, membership and required account endpoints. It rejects POS, inventory and sync requests.
- The health URLs are `/api/v1/health` on each endpoint. The JSON includes the deployed commit.

### Permanent Windows POS connection

Create a remotely managed Cloudflare Tunnel named `agrivet-pos`. Add a published application route for a hostname in your Cloudflare DNS zone, such as `pos-api.example.com`. Set its service to `http://pos_api:80`. Add the connector token to `ARGIVET_POS_TUNNEL_TOKEN` in the private Kali `server.env` file.

From the project checkout on Kali, start the connector for the deployed release.

```sh
export APP_VERSION="$(cat ~/.config/argivet-ledger/current-release)"
docker compose --env-file ~/.config/argivet-ledger/server.env -f backend/deploy/compose.yaml --profile pos-tunnel up -d --no-deps pos_tunnel
```

From the other laptop, open `https://pos-api.example.com/api/v1/health` using your actual hostname and check for `"status":"online"` and the expected release version. Enter the HTTPS origin without the health path in **Register → Server connection**. Sign in with a cashier account. The app sends pending sales to this backend after it connects. If an existing register has queued sales, sync them on its current connection before switching origins.

### Windows POS on workers.dev

The separate `agrivet-pos-api` Worker forwards health checks, catalog and recent receipt downloads, and sales batch uploads to the POS sync gateway through a Quick Tunnel. The gateway allows the same routes. Sync requires a cashier credential issued during enrollment.

From the deployed checkout on Kali, start the POS Quick Tunnel and find its current URL.

```sh
export APP_VERSION="$(cat ~/.config/argivet-ledger/current-release)"
docker compose --env-file ~/.config/argivet-ledger/server.env -f backend/deploy/compose.yaml --profile pos-worker up -d --no-deps pos_sync_gateway pos_quick_tunnel
docker compose --env-file ~/.config/argivet-ledger/server.env -f backend/deploy/compose.yaml logs --tail 50 pos_quick_tunnel
```

From the project root on Windows, use Wrangler with the Cloudflare account that hosts the frontend. When prompted for the Worker secret, enter the current HTTPS `trycloudflare.com` origin from the POS tunnel logs without a trailing slash.

```powershell
npx.cmd wrangler login
npx.cmd wrangler deploy --config backend/deploy/pos-worker/wrangler.toml
npx.cmd wrangler secret put POS_TUNNEL_ORIGIN --config backend/deploy/pos-worker/wrangler.toml
```

Open `/api/v1/health` on the `workers.dev` URL printed by Wrangler. In **Register → Server connection**, enter the Kali LAN address for enrollment and the Worker origin in **Online sync URL**. While connected to Kali's LAN, sign in on the cashier portal once to enroll and download the catalog. Subsequent sign-ins and cash sales use local SQLite. The register uploads queued sales and downloads catalog updates and its 50 most recent receipts when the Worker is reachable.

After deploying a release with new POS sync routes, recreate the POS sync gateway from the deployed Kali checkout so Nginx reads the updated configuration. Deploy the Worker again from the Windows checkout with the command above. The POS Quick Tunnel can continue to use its current URL.

```sh
export APP_VERSION="$(cat ~/.config/argivet-ledger/current-release)"
docker compose --env-file ~/.config/argivet-ledger/server.env -f backend/deploy/compose.yaml --profile pos-worker up -d --no-deps --force-recreate pos_sync_gateway
```

On the Windows register, **Sales & Returns** opens the live ledger through the enrolled server address. The online sync URL only carries background sync requests. Cashiers request a return there, an administrator approves it in the admin workspace, and the cashier finishes the refund through the live ledger. The register keeps downloaded receipts and acknowledges uploads without discarding the local sale payload.

Sync authorization expires after 30 days. Use **Enroll or renew on the local network** to renew it. If the POS Quick Tunnel URL changes, repeat the secret update with the new origin. The Worker URL stays the same.

To start the demo tunnel:

```sh
export APP_VERSION="$(cat ~/.config/argivet-ledger/current-release)"
docker compose --env-file ~/.config/argivet-ledger/server.env -f backend/deploy/compose.yaml --profile quick-tunnel up -d --no-build tunnel
docker compose --env-file ~/.config/argivet-ledger/server.env -f backend/deploy/compose.yaml logs tunnel
```

The Quick Tunnel URL is temporary and can change after a restart. It uses polling for notifications. Set a stable HTTPS origin and SMTP before enabling password recovery in production.

## Rollback

Keep the previous application images until the release is accepted. For a compatible schema, run `bash backend/deploy/deploy.sh <previous-sha> rollback` from the current checkout. This restores the prior application images without rewinding the database. In Git, revert the offending change to keep the next automated deploy consistent. Test both health endpoints on each release and verify a failing pull request never schedules deployment.
