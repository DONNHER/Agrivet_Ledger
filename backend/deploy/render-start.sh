#!/bin/sh
set -eu

# Render provides PORT and terminates TLS before forwarding to Apache.
case "$PORT" in
    ''|*[!0-9]*) echo 'PORT must be a number.' >&2; exit 1 ;;
esac
printf 'Listen %s\n' "$PORT" > /etc/apache2/ports.conf

# The persistent mount covers private documents and app backup archives.
private=/srv/argivet/storage/app/private
install -d -m 0750 -o www-data -g www-data "$private" "$private/shareholder-documents" "$private/backups"

export APP_VERSION="${RENDER_GIT_COMMIT:-$APP_VERSION}"
exec /usr/bin/supervisord -c /etc/supervisor/argivet.conf
