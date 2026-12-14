#!/usr/bin/env bash
# Run as the service checkout owner: bash stage-downloads.sh [working-directory]
# Keep database credentials, backups and installers outside the Git checkout.
set +x
set -Eeuo pipefail
umask 077
export LC_ALL=C
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
[[ $# -le 1 ]] || fail 'Usage: bash stage-downloads.sh [working-directory]'
source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
work=${1:-}
if [[ -z $work ]]; then
  work=$(systemctl show overheat.service --property=WorkingDirectory --value 2>/dev/null || :)
  work=${work:-/home/ubuntu/overheat_test}
fi
[[ $work == /* && -d $work ]] || fail 'Specify an absolute service working directory.'
work=$(cd -- "$work" && pwd -P)
parent=$(dirname -- "$work")
[[ $parent != / && -f $work/.env && -f $work/node_modules/dotenv/package.json &&
   -s $work/dist/index.html && -s $work/build/server/index.js &&
   ! -L $work/dist && ! -L $work/build/server ]] || fail 'Check the service directory, .env, dotenv and both existing builds.'
for tool in git node tar gzip sha256sum flock mktemp awk df du install; do
  command -v "$tool" >/dev/null || fail "Missing command: $tool"
done
dump=$(command -v mariadb-dump || command -v mysqldump) || fail 'Install mariadb-client or mysql-client.'
commit=$(git -C "$work" rev-parse --verify 'HEAD^{commit}' 2>/dev/null) || fail 'Cannot identify the deployed Git commit.'
downloads="$parent/overheat-downloads"
current="$downloads/current"
backups="$parent/overheat-backups"
for dir in "$downloads" "$backups"; do
  [[ ! -L $dir && ( ! -e $dir || -d $dir ) ]] || fail 'Unexpected download or backup path.'
done
mkdir -p -m 755 -- "$downloads"
mkdir -p -m 700 -- "$backups"
[[ -O $backups && -w $downloads ]] || fail 'Run as the owner of the backup and download directories.'
chmod 700 "$backups"
exec 9>"$backups/.stage.lock"
flock -n 9 || fail 'Another staging job is running.'
previous=none
if [[ -e $current || -L $current ]]; then
  [[ -d $current ]] || fail 'The current release is not a valid directory.'
  command -v python3 >/dev/null || fail 'Python 3 is required to exchange an existing release atomically.'
  previous=present
fi

cd -- "$source_dir"
packages=(overheat-Windows.zip overheat-Android.apk)
[[ -s SHA256SUMS && ! -L SHA256SUMS ]] || fail 'Missing SHA256SUMS.'
# Verify only the two exact file names. Never open a path supplied by a manifest.
checks=''
for name in "${packages[@]}"; do
  [[ -s $name && -f $name && ! -L $name ]] || fail "Missing installer: $name"
  hash=$(awk -v target="$name" '{ sub(/\r$/, ""); sub(/^\*/, "", $2) }
    NF == 2 && $2 == target { print tolower($1) }' SHA256SUMS)
  [[ $hash =~ ^[0-9a-f]{64}$ ]] || fail "Invalid or duplicate checksum: $name"
  checks+="$hash  $name"$'\n'
done
printf '%s' "$checks" | sha256sum --check --status - || fail 'Installer checksum mismatch.'
echo 'PASS installer checksums'

available() { df -Pk -- "$1" | awk 'END { print $4 }'; }
size() { du -sk -- "$@" | awk '{ n += $1 } END { printf "%.0f", n }'; }
reserve=$((512 * 1024))
files_kb=$(size "${packages[@]}")
build_kb=$(size "$work/dist" "$work/build/server")
(( $(available "$downloads") > files_kb + reserve &&
   $(available "$backups") > build_kb + files_kb + reserve )) || fail 'Insufficient free space for the builds, installers and safety margin.'

backup=$(mktemp -d "$backups/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX")
cfg="$backup/.client.cnf"
stage=''
cleanup() {
  rm -f -- "$cfg"
  if [[ -n $stage && -d $stage ]]; then
    rm -f -- "$stage/overheat-Windows.zip" "$stage/overheat-Android.apk"
    rmdir -- "$stage" 2>/dev/null || :
  fi
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM
printf 'BACKUP_DIR=%s\n' "$backup"
printf '%s\n' "$commit" > "$backup/commit.txt"
printf '%s' "$checks" > "$backup/SHA256SUMS"
tar -C "$work" -czf "$backup/builds.tar.gz" -- dist build/server
tar -tzf "$backup/builds.tar.gz" >/dev/null
printf 'PASS previous builds and Git version %s\n' "$commit"

# Parse the deployed .env without shell evaluation. Never put credentials in
# process arguments, logs, the archive or inherited database environment.
db=$(cd -- "$work" && node - "$cfg" 2>/dev/null <<'NODE'
const fs = require('fs');
const env = require('dotenv').parse(fs.readFileSync('.env'));
const database = env.DB_NAME || 'overheat';
const port = Number(env.DB_PORT || 3306);
if (!Number.isInteger(port) || port < 1 || port > 65535 ||
    /^-|[\0\r\n]/.test(database)) process.exit(1);
const quote = s => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  .replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + '"';
const options = { host: env.DB_HOST || 'localhost', port: String(port),
  protocol: 'tcp', user: env.DB_USER || 'root', password: env.DB_PASSWORD || env.DB_PASS || '' };
fs.writeFileSync(process.argv[2], '[client]\n' + Object.entries(options)
  .map(([k,v]) => k + '=' + quote(v)).join('\n') + '\n', { flag: 'wx', mode: 0o600 });
process.stdout.write(database);
NODE
) || fail 'Cannot read database settings from the service .env.'
unset MYSQL_PWD MYSQL_HOST MYSQL_TCP_PORT MYSQL_UNIX_PORT
export MYSQL_TEST_LOGIN_FILE=/dev/null
# Limit the compressed dump so an unexpectedly large database cannot fill the disk.
limit=$(( $(available "$backups") - files_kb - reserve ))
(( limit > 0 )) || fail 'Insufficient space for a database dump.'
"$dump" --defaults-file="$cfg" --single-transaction --quick --skip-lock-tables \
  --no-tablespaces --hex-blob "$db" 2>/dev/null |
  (ulimit -f "$limit"; gzip -c > "$backup/database.sql.gz.part") ||
  fail 'Database dump failed. Check .env, database read access and free space.'
rm -f -- "$cfg"
gzip -t "$backup/database.sql.gz.part"
gzip -dc "$backup/database.sql.gz.part" | awk '
  /^CREATE TABLE `users` / { users=1 }
  /^CREATE TABLE `user_cards` / { cards=1 }
  END { exit !(users && cards) }' ||
  fail 'Backup is missing users or user_cards. Check DB_NAME.'
mv -- "$backup/database.sql.gz.part" "$backup/database.sql.gz"
echo 'PASS compressed database backup'

(( $(available "$downloads") > files_kb + reserve )) || fail 'Insufficient space for the installers.'
stage=$(mktemp -d "$downloads/release-XXXXXXXX")
for name in "${packages[@]}"; do
  install -m 644 -- "$name" "$stage/$name"
done
(cd -- "$stage" && sha256sum --check --status "$backup/SHA256SUMS") || fail 'Staged files did not verify.'
chmod 755 "$stage"
target=$stage
stage=''  # Never let the exit trap remove the previous release after a swap.
if [[ $previous == none ]]; then
  mv -T -- "$target" "$current"
else
  # Linux renameat2 exchanges two existing names without a missing-current window.
  python3 - "$target" "$current" <<'PY'
import ctypes, os, sys
exchange = ctypes.CDLL(None, use_errno=True).renameat2
if exchange(-100, os.fsencode(sys.argv[1]), -100, os.fsencode(sys.argv[2]), 2):
    sys.exit('ERROR: Atomic directory exchange failed. Current release was not changed.')
PY
  previous=$target
fi
printf 'PREVIOUS_DOWNLOADS=%s\n' "$previous"
printf 'CURRENT_DOWNLOADS=%s\n' "$current"
printf 'READY_TO_PUSH %s\n' "$commit"
