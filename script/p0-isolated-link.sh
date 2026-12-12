#!/bin/bash
# Run as the original user. Only the network namespace setup needs sudo.
set -euo pipefail
if (( EUID == 0 || $# == 0 )); then
  echo "Run as a non-root user: $0 /path/to/node script/benchmark-p0.mts ..." >&2
  exit 2
fi
node=$(type -P -- "$1")
[[ -x "$node" && -f "$node" ]] || exit 2
shift
umask 077
work=$(/usr/bin/mktemp -d /tmp/p0-link.XXXXXXXXXX)
cleanup() {
  /usr/bin/rm -f -- "$work/bridge.py" "$work/args.json" "$work/bridge.sock"
  /usr/bin/rmdir -- "$work"
}
trap cleanup EXIT
/usr/bin/cat >"$work/bridge.py" <<'PY'
import asyncio
import json
import os
from pathlib import Path
import signal
import sys

BASE = Path(__file__).parent
SOCKET = BASE / "bridge.sock"
CONFIG = BASE / "args.json"
ENDPOINT = ("127.0.0.1", 31871)
INNER = sys.argv[1] == "inner"
NET = os.readlink("/proc/self/ns/net")
PATH = "/usr/sbin:/usr/bin:/sbin:/bin"

# Run only *inside* unshare --net. Refuse to touch a shared or populated namespace.
# No user-supplied code, working directory or arguments are read before setpriv.
SETUP = r"""
set -eu
outer=$1
uid=$2
gid=$3
helper=$4
inner=$(readlink /proc/self/ns/net)
printf 'p0-link outer=%s inner=%s\n' "$outer" "$inner" >&2
[ -n "$outer" ] && [ -n "$inner" ] && [ "$outer" != "$inner" ] || exit 70
[ "$inner" != "$(readlink /proc/1/ns/net)" ] || exit 71
[ "$(ip -o link show | awk '{print $2}')" = "lo:" ] || exit 72
[ "$uid" -gt 0 ] && [ "$gid" -gt 0 ] || exit 73
ip link set dev lo up
tc qdisc add dev lo root netem delay 60ms loss 1%
report() { tc -s qdisc show dev lo >&2; }
trap report EXIT
report
setpriv --reuid="$uid" --regid="$gid" --init-groups --no-new-privs \
  --bounding-set=-all --inh-caps=-all --ambient-caps=-all \
  /usr/bin/env -i PATH="$PATH" LANG=C.UTF-8 /usr/bin/python3 -I -B "$helper" inner
"""

async def copy(source, target):
    while chunk := await source.read(65536):
        target.write(chunk)
        await target.drain()
    target.write_eof()

async def bridge(reader, writer):
    peer = None
    try:
        incoming, peer = (await asyncio.open_unix_connection(SOCKET) if INNER
                          else await asyncio.open_connection(*ENDPOINT))
        await asyncio.gather(copy(reader, peer), copy(incoming, writer))
    except OSError:
        pass
    finally:
        writer.close()
        if peer:
            peer.close()

async def main():
    uid, gid = os.getuid(), os.getgid()
    if uid == 0 or os.geteuid() != uid:
        raise SystemExit("The bridge must not run as root")
    stopping = asyncio.Event()
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        asyncio.get_running_loop().add_signal_handler(sig, stopping.set)
    if INNER:
        cfg = json.loads(CONFIG.read_text())
        if uid != cfg["uid"] or gid != cfg["gid"] or NET == cfg["net"]:
            raise SystemExit("Unexpected test credentials or namespace")
        listener = await asyncio.start_server(bridge, *ENDPOINT, backlog=256)
        command = cfg["argv"]
        cwd = cfg["cwd"]
        env = {"HOME": cfg["home"], "LANG": "C.UTF-8", "PATH": os.path.dirname(command[0]) + ":" + PATH}
        print(f"p0-link client={NET} uid={uid} gid={gid} endpoint=127.0.0.1:31871", file=sys.stderr)
    else:
        CONFIG.write_text(json.dumps(dict(uid=uid, gid=gid, net=NET, cwd=os.getcwd(), home=os.environ["HOME"],
                                          argv=[os.path.abspath(sys.argv[2]), *sys.argv[3:]])))
        listener = await asyncio.start_unix_server(bridge, SOCKET, backlog=256)
        command = ["/usr/bin/sudo", "-n", "--", "/usr/bin/env", "-i", "PATH=" + PATH,
                   "LANG=C.UTF-8", "/usr/bin/unshare", "--net", "/bin/sh", "-c", SETUP,
                   "p0-setup", NET, str(uid), str(gid), __file__]
        cwd = "/"
        env = {"LANG": "C.UTF-8", "PATH": PATH}
    async with listener:
        child = await asyncio.create_subprocess_exec(*command, cwd=cwd, env=env, stdin=asyncio.subprocess.DEVNULL)
        while child.returncode is None:
            if stopping.is_set() or not CONFIG.exists():
                if INNER:
                    child.terminate()
                    try:
                        await asyncio.wait_for(child.wait(), 5)
                    except asyncio.TimeoutError:
                        child.kill()
                else:
                    # Ask the inner user process to stop before the final tc dump.
                    CONFIG.unlink(missing_ok=True)
                break
            await asyncio.sleep(0.2)
        code = await child.wait()
        return code if code >= 0 else 128 - code

sys.exit(asyncio.run(main()))
PY
/usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin LANG=C.UTF-8 HOME="$HOME" \
  /usr/bin/python3 -I -B "$work/bridge.py" outer "$node" "$@"
