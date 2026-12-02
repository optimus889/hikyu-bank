#!/usr/bin/env python3
"""Start, inspect and stop this isolated Hikyu Bank V10 Part 2 demo."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import socket
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
PART = Path(__file__).resolve().parent
PRIVATE = ROOT / "private"
CONFIG = PRIVATE / "part2-local.json"
PIDS = PRIVATE / "part2-processes.json"
PORTS = {"https_port", "http_port", "app_port", "replica_port", "workflow_port", "database_port"}


def read(path):
    return json.loads(path.read_text())


def write(path, data):
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(data, indent=2) + "\n")
    temporary.replace(path)


def configuration(source):
    candidate = read(source or (CONFIG if CONFIG.exists() else PART / "local.example.json"))
    if set(candidate) != PORTS or any(type(p) is not int or not 1024 <= p <= 65535 for p in candidate.values()) or len(set(candidate.values())) != len(PORTS):
        raise SystemExit("Specify six distinct integer ports from 1024 through 65535.")
    if CONFIG.exists() and candidate != read(CONFIG):
        raise SystemExit("Use a separate extraction for different deployment ports.")
    return candidate


def run(command, *, env=None, quiet=False):
    return subprocess.run(command, cwd=ROOT, env=env, check=True,
                          stdout=subprocess.DEVNULL if quiet else None,
                          stderr=subprocess.DEVNULL if quiet else None)


def make_tls():
    tls = PRIVATE / "tls"
    tls.mkdir(exist_ok=True, mode=0o700)
    if not (tls / "ca.crt").is_file() or not (tls / "ca.key").is_file():
        run(["openssl", "req", "-x509", "-newkey", "rsa:3072", "-nodes", "-sha256",
             "-days", "365", "-subj", "/CN=Hikyu V10 Local Demo CA",
             "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0",
             "-addext", "keyUsage=critical,keyCertSign,cRLSign",
             "-keyout", str(tls / "ca.key"), "-out", str(tls / "ca.crt")], quiet=True)
    leaf = tls / "server.crt"
    check = subprocess.run(["openssl", "x509", "-checkend", "86400", "-noout", "-in", str(leaf)],
                           capture_output=True)
    if (tls / "server.key").is_file() and check.returncode == 0:
        return
    request = tls / "server.csr"
    extensions = tls / "server.ext"
    extensions.write_text("basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n"
                          "extendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n")
    run(["openssl", "req", "-new", "-newkey", "rsa:2048", "-nodes", "-sha256",
         "-subj", "/CN=localhost", "-keyout", str(tls / "server.key"), "-out", str(request)], quiet=True)
    run(["openssl", "x509", "-req", "-sha256", "-days", "30", "-in", str(request),
         "-CA", str(tls / "ca.crt"), "-CAkey", str(tls / "ca.key"), "-CAcreateserial",
         "-extfile", str(extensions), "-out", str(leaf)], quiet=True)


def fingerprint(pid):
    if not isinstance(pid, int) or pid <= 1:
        return None
    proc = subprocess.run(["ps", "-p", str(pid), "-o", "stat=", "-o", "lstart="],
                          capture_output=True, text=True)
    record = proc.stdout.strip().split(maxsplit=1)
    try:
        if len(record) == 2 and not record[0].startswith("Z") and os.getpgid(pid) == pid:
            return record[1]
    except ProcessLookupError:
        pass
    return None


def tracked(record):
    return record and fingerprint(record["pid"]) == record["started"]


def tcp_open(port):
    with socket.socket() as probe:
        probe.settimeout(0.3)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def wait_for(check, description, timeout=40):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if check():
            return
        time.sleep(0.25)
    raise SystemExit(f"Timed out waiting for {description}. Inspect this installation's private logs.")


def fetch(port, path, *, tls=False):
    handlers = [urllib.request.ProxyHandler({})]
    if tls:
        handlers.append(urllib.request.HTTPSHandler(context=ssl.create_default_context(
            cafile=str(PRIVATE / "tls/ca.crt"))))
    opener = urllib.request.build_opener(*handlers)
    url = ("https" if tls else "http") + f"://127.0.0.1:{port}{path}"
    try:
        with opener.open(url, timeout=2) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)
    except (OSError, ValueError):
        return 0, None


def start(name, command, env, records, health=None, ports=()):
    record = records.get(name)
    if not tracked(record):
        if any(tcp_open(port) for port in ports):
            raise SystemExit(f"A required port for {name} is already in use by an untracked process.")
        with (PRIVATE / (name + ".log")).open("ab") as log:
            process = subprocess.Popen(command, cwd=ROOT, env=env, start_new_session=True,
                                       stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
        signature = fingerprint(process.pid)
        if not signature:
            raise SystemExit(f"{name} exited during startup. Inspect private/{name}.log.")
        record = {"pid": process.pid, "started": signature}
        records[name] = record
        write(PIDS, records)
    if health:
        wait_for(lambda: tracked(record) and health(), name)


def stop(name, records, ports=()):
    record = records.get(name)
    if tracked(record):
        try:
            os.killpg(record["pid"], signal.SIGTERM)
        except ProcessLookupError:
            pass
        wait_for(lambda: not tracked(record) and not any(map(tcp_open, ports)), name + " shutdown")
    records.pop(name, None)
    write(PIDS, records)


def compose(env, action):
    cfg = read(PRIVATE / "saltcorn-env.json")
    deployment = read(PRIVATE / "deployment.json")
    suffix = hashlib.sha256(str(ROOT).encode()).hexdigest()[:10]
    if deployment["compose_project"] != "hikyu-v8-" + suffix:
        raise SystemExit("This local database belongs to another extraction.")
    command = ["docker", "compose", "-p", deployment["compose_project"],
               "-f", str(ROOT / "backend/compose.v6.yaml")]
    run(command + action, env={**env, "V6_DB_PASSWORD": cfg["PGPASSWORD"],
                               "V6_DB_PORT": cfg["PGPORT"]})


def deploy(config, records, env):
    local = PRIVATE / "v8-runtime.json"
    expected = {"app_port": config["app_port"], "workflow_port": config["workflow_port"]}
    if local.exists() and read(local) != expected:
        raise SystemExit("This location has a different legacy demo configuration. Extract a separate copy.")
    write(local, expected)
    if (PRIVATE / "saltcorn-env.json").exists() and int(read(PRIVATE / "saltcorn-env.json")["PGPORT"]) != config["database_port"]:
        raise SystemExit("The existing private database uses a different port.")
    if not (PRIVATE / "v10-ready.json").is_file():
        if any(tcp_open(config[key]) for key in PORTS - {"database_port"}):
            raise SystemExit("Use fresh ports for initial setup. At least one listener already exists.")
        if not (PRIVATE / "deployment.json").exists() and tcp_open(config["database_port"]):
            raise SystemExit("Select an unused local database port.")
        run([sys.executable, "backend/prepare_v10.py"], env=env)
    elif not tracked(records.get("web-1")) and not tracked(records.get("web-2")):
        compose(env, ["up", "-d", "--wait"])

    if not tracked(records.get("web-1")) and not tracked(records.get("web-2")):
        run(["node", "backend/part2/init-db.cjs"], env=env)
    make_tls()
    wf_port = config["workflow_port"]
    start("workflow", ["bash", str(PRIVATE / "start-workflow.sh")], env, records,
          lambda: fetch(wf_port, "/health")[0] == 200, (wf_port,))
    runtime = {**env, "HIKYU_RUNTIME_DB": "1"}
    for index, port in enumerate((config["app_port"], config["replica_port"]), 1):
        name = f"web-{index}"
        start(name, ["node", str(ROOT / "backend/saltcorn/run.cjs"), "serve", "-h",
                     "127.0.0.1", "-p", str(port), "--nomigrate", "--noscheduler"],
              {**runtime, "HIKYU_WEB_INSTANCE": name}, records,
              lambda: fetch(port, "/hikyu-v10/healthz") == (200, {"ready": True, "instance": name}),
              (port,))
    start("sync", ["node", str(ROOT / "backend/saltcorn/sync.cjs")], runtime, records)
    start("integration", ["node", str(ROOT / "backend/v7/integration/worker.cjs")], runtime, records)
    https = config["https_port"]
    start("edge", ["node", str(PART / "edge.cjs")], env, records,
          lambda: fetch(https, "/readyz", tls=True)[0] == 200, (https, config["http_port"]))
    print(f"Hikyu Bank V10 Part 2 is ready at https://localhost:{https}/page/transactions")
    print("Local CA certificate: private/tls/ca.crt")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["start", "health", "stop", "stop-web"])
    parser.add_argument("--config", type=Path, help="use this template on the first start")
    parser.add_argument("--instance", type=int, choices=[1, 2], help="instance for stop-web")
    args = parser.parse_args()
    if args.action == "stop-web" and not args.instance:
        parser.error("stop-web requires --instance 1 or 2")
    if args.action != "start" and not CONFIG.exists():
        raise SystemExit("Run the repository's Part 2 start command first.")
    os.umask(0o077)
    PRIVATE.mkdir(exist_ok=True, mode=0o700)
    if PRIVATE.stat().st_mode & 0o077:
        raise SystemExit("Set the private directory permissions to 0700 before starting.")
    with (PRIVATE / "part2.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        config = configuration(args.config)
        if not CONFIG.exists():
            write(CONFIG, config)
        records = read(PIDS) if PIDS.exists() else {}
        env = {**os.environ, "V6_ROOT": str(ROOT), "HIKYU_SETUP_ONLY": "1",
               "V6_DB_PORT": str(config["database_port"]),
               "HIKYU_WORKFLOW_PORT": str(config["workflow_port"]),
               "HIKYU_WORKFLOW_URL": f"http://127.0.0.1:{config['workflow_port']}",
               "HIKYU_EVIDENCE_DIR": str(ROOT / "evidence/v8/runtime")}
        for key in ("HIKYU_RUNTIME_DB", "DATABASE_URL", "SQLITE_FILEPATH", "FORCE_SQLITE", "NO_DB_CONNECTION"):
            env.pop(key, None)
        (ROOT / "evidence/v8/runtime").mkdir(parents=True, exist_ok=True)
        if args.action == "start":
            deploy(config, records, env)
        elif args.action == "health":
            status, body = fetch(config["https_port"], "/readyz", tls=True)
            print(json.dumps({"http_status": status, "readiness": body}, indent=2))
            if status != 200:
                raise SystemExit(1)
        elif args.action == "stop-web":
            port = config["app_port"] if args.instance == 1 else config["replica_port"]
            stop(f"web-{args.instance}", records, (port,))
            print(f"Stopped web-{args.instance} for this installation.")
        else:
            for name, ports in [
                ("edge", (config["https_port"], config["http_port"])),
                ("integration", ()), ("sync", ()), ("web-2", (config["replica_port"],)),
                ("web-1", (config["app_port"],)), ("workflow", (config["workflow_port"],)),
            ]:
                stop(name, records, ports)
            if (PRIVATE / "deployment.json").exists():
                compose(env, ["stop"])
            print("Stopped this project. Local data and certificates are retained.")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(f"Setup command exited with status {error.returncode}.")
    except FileNotFoundError as error:
        sys.exit(f"Required command or file missing: {error.filename}")
