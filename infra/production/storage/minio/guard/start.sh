#!/bin/sh
set -eu
umask 077

fail() {
  printf '%s\n' "HSM_MINIO_GUARD_$1" >&2
  exit 1
}

# No command, bind-address, configuration-file or backend override is accepted.
[ "$#" -eq 0 ] || fail COMMAND_OVERRIDE_REFUSED
[ "$(id -u)" -ne 0 ] || fail ROOT_USER_REFUSED
[ "${PORT:-9000}" = 9000 ] || fail PORT_MISMATCH
bundle=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$bundle"

# The image build records the actual copied binary and actual NGINX executable,
# as well as both guard files. Check BEFORE starting MinIO or opening /data.
sha256sum -c bundle.sha256 >/dev/null 2>&1 || fail BUNDLE_IDENTITY_MISMATCH

runtime_dir=$(mktemp -d /tmp/hsm-minio-guard.XXXXXXXX) || fail TEMP_DIRECTORY_FAILED
minio_pid=
nginx_pid=
stop_code=0

stop_children() {
  trap '' HUP INT TERM
  for child in "$nginx_pid" "$minio_pid"; do
    # Each child owns its own session/process group. Include NGINX workers
    # even if their master has already died; do not leave an orphan proxy.
    [ -z "$child" ] || kill -TERM "-$child" 2>/dev/null || :
    # Also cover a child that has not entered its new session yet.
    [ -z "$child" ] || kill -TERM "$child" 2>/dev/null || :
  done
  # A child ignoring TERM cannot leave a healthy-looking proxy behind.
  remaining=100
  while [ "$remaining" -gt 0 ]; do
    running=false
    for child in "$nginx_pid" "$minio_pid"; do
      if [ -n "$child" ]; then
        if kill -0 "-$child" 2>/dev/null || kill -0 "$child" 2>/dev/null; then running=true; fi
      fi
    done
    [ "$running" = true ] || break
    sleep 0.1
    remaining=$((remaining - 1))
  done
  for child in "$nginx_pid" "$minio_pid"; do
    if [ -n "$child" ]; then
      kill -KILL "-$child" 2>/dev/null || :
      kill -KILL "$child" 2>/dev/null || :
      wait "$child" 2>/dev/null || :
    fi
  done
  rm -rf -- "$runtime_dir"
}
trap stop_children EXIT
# Record the signal until the next checkpoint. Exiting between an asynchronous
# spawn and its PID assignment could otherwise leave an untracked child.
trap 'stop_code=143' TERM HUP
trap 'stop_code=130' INT

mkdir "$runtime_dir/minio-certs"
# Prevent inherited options/config files from changing the listener boundary.
unset MINIO_OPTS MINIO_VOLUMES MINIO_ADDRESS MINIO_CONSOLE_ADDRESS MINIO_CONFIG_ENV_FILE
export MINIO_BROWSER=off

# Syntax failure must not start a storage process. No external includes,
# environment-generated directives, or console proxy route exist.
"$bundle/nginx" -t -q -p "$runtime_dir/" -c "$bundle/nginx.conf" \
  >/dev/null 2>&1 || fail NGINX_CONFIGURATION_INVALID
[ "$stop_code" -eq 0 ] || exit "$stop_code"

"$bundle/setsid" "$bundle/minio" --certs-dir "$runtime_dir/minio-certs" server \
  --address 127.0.0.1:19000 --console-address 127.0.0.1:19001 /data &
minio_pid=$!
[ "$stop_code" -eq 0 ] || exit "$stop_code"
"$bundle/setsid" "$bundle/nginx" -p "$runtime_dir/" -c "$bundle/nginx.conf" -g 'daemon off;' &
nginx_pid=$!
[ "$stop_code" -eq 0 ] || exit "$stop_code"

# MinIO may not survive the proxy, nor the proxy a dead MinIO child. The
# loopback-only backend also prevents a network bypass during shutdown.
while kill -0 "$minio_pid" 2>/dev/null && kill -0 "$nginx_pid" 2>/dev/null; do
  sleep 0.2 &
  wait "$!" || :
  [ "$stop_code" -eq 0 ] || exit "$stop_code"
done
[ "$stop_code" -eq 0 ] || exit "$stop_code"
fail CHILD_EXITED
