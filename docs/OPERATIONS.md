# Installation and operations

## Local demo

From the repository directory with Docker Compose available:

```sh
docker compose up -d --build --wait
curl --fail http://127.0.0.1:4174/api/health
```

Sign in at [localhost:4174](http://localhost:4174/) using the fictional accounts listed on the demo login page. Use `docker compose down` to stop and preserve the named volume. To start a fresh demo while preserving an existing volume, run with a different Compose project name and a free port.

Without Docker, install Node.js 24 and run `SKATOCHKA_DEMO=1 node server/server.cjs` in a POSIX shell. In PowerShell use `$env:SKATOCHKA_DEMO='1'; node server/server.cjs`. The default database directory differs between demo and non-demo mode. To choose a directory explicitly, set `TOCHKA_DATA_DIR`. Use two different directories for the two modes.

## Isolated VPS deployment

The current build is a release candidate. Exercise installation, access boundaries, upgrade and restore in a staging environment with fictional data first.

1. On a Linux VPS, install supported Docker Engine and Compose and copy the approved checkout.
2. Copy `.env.example` to `.env` locally. Set `SKATOCHKA_DEMO=0`, `TOCHKA_SECURE_COOKIE=1` and optionally `SKATOCHKA_PORT`, `SKATOCHKA_NAME` and an IANA `SKATOCHKA_TIME_ZONE`. The default time zone is UTC. To customize the bundled logo, replace `favicon.svg` with your own SVG before building.
3. Configure a TLS reverse proxy to the loopback port. Preserve the original Host header. Pass requests and responses without caching. Use a dedicated host name for the instance. Keep the host port off public interfaces.
4. Start using a dedicated Compose project name, for example `docker compose -p skatochka-school up -d --build --wait`. Always use the same project name for this instance.
5. Retrieve the one-time token over a trusted administrator shell with `docker compose -p skatochka-school exec app cat /app/runtime/setup-token.txt`. Open the instance's HTTPS URL at `/login.html?setup=<token>` and create the teacher account with a unique password. The server deletes the token after setup.
6. Create a synthetic learner and verify login, permissions, assignment, attachment and logout before onboarding anyone. Verify that HTTP redirects at the proxy and the session cookie has the Secure attribute.

Each installation gets a fresh volume. Use a separate host and volume for demo use. Branding via instance name applies to the shell. The language selector controls translated sign-in UI, navigation and example tasks. Remaining features use Russian. Some date formats still follow the original module behavior.

## Back up and upgrade

The SQLite backup uses the SQLite online backup API and includes attachments. It also contains sensitive account and session data. Store it access-controlled and encrypted according to your institution's requirements. Choose a new path and keep it outside the Git working tree.

```sh
docker compose -p skatochka-school exec app node server/backup.cjs /tmp/skatochka-backup.sqlite
docker compose -p skatochka-school cp app:/tmp/skatochka-backup.sqlite /private/backups/skatochka-2027-01-01.sqlite
docker compose -p skatochka-school exec app rm /tmp/skatochka-backup.sqlite
```

For a restore rehearsal, use a fresh Compose project whose app is stopped, a different host port, and `SKATOCHKA_DEMO=0`:

```sh
docker compose -p skatochka-restore build
docker compose -p skatochka-restore run --rm --no-deps \
  -v /private/backups/skatochka-2027-01-01.sqlite:/restore.sqlite:ro app \
  node -e 'const fs = require("node:fs"); fs.copyFileSync("/restore.sqlite", "/app/runtime/tochka.sqlite", fs.constants.COPYFILE_EXCL); fs.chmodSync("/app/runtime/tochka.sqlite", 0o600)'
docker compose -p skatochka-restore up -d --wait
```

The staging restore uses a distinct URL. Verify representative synthetic accounts, schedule, assignment and attachment access. For future release upgrades, record the running revision, verify a backup, read the target changelog and rehearse against a restored staging snapshot. Then use `docker compose -p skatochka-school up -d --build --wait` on the approved revision. If an upgrade changes schema, roll back using the previous application revision with a pre-upgrade backup in a fresh volume.

The restore commands above apply to non-demo instances. Create fresh demos from the bundled seed.
