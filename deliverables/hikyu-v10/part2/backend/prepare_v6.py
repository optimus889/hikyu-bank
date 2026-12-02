#!/usr/bin/env python3
"""Prepare only this standalone V6 directory; no old deployment is contacted."""
import argparse, pathlib, os, json, secrets, shutil, subprocess, urllib.parse, xml.etree.ElementTree as ET, hashlib, socket, sys

from local_db_auth import verify_local_db

ROOT = pathlib.Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument("--check", action="store_true")
parser.add_argument("--start-only", action="store_true")
parser.add_argument("--repair-db-auth", action="store_true")
a = parser.parse_args()


def run(args, env=None):
    subprocess.run(args, cwd=ROOT, env=env, check=True)


if a.check:
    required = [
        "backend/saltcorn/package-lock.json",
        "backend/workflow/pom.xml",
        "backend/ai/local_classifier.py",
        "backend/workflow/mvnw",
        "backend/saltcorn/bootstrap.cjs",
    ]
    for name in required:
        if not (ROOT / name).is_file():
            raise SystemExit("Missing " + name)
    print(
        "Inherited runtime, lockfile, classifier, Maven wrapper and native bootstrap are present. Fresh installation is a separate check."
    )
    raise SystemExit(0)
# V8 runtime modules resolve their source root without rewriting tracked files.
private = ROOT / "private"
if a.repair_db_auth and not (private / "saltcorn-env.json").is_file():
    raise SystemExit("No local Saltcorn configuration was found. Run V9 setup first.")
private.mkdir(exist_ok=True)
private.chmod(0o700)
javac = shutil.which("javac")
jdk = pathlib.Path(os.environ.get("JAVA_HOME", "")) if os.environ.get("JAVA_HOME") else None
if not jdk and sys.platform == "darwin":
    java_home = subprocess.run(["/usr/libexec/java_home"], capture_output=True, text=True)
    if java_home.returncode == 0:
        jdk = pathlib.Path(java_home.stdout.strip())
if not jdk or not (jdk / "bin/javac").is_file():
    if javac:
        jdk = pathlib.Path(javac).resolve().parent.parent
    elif pathlib.Path("/workspace/hikyu-setup/jdk/bin/javac").is_file():
        jdk = pathlib.Path("/workspace/hikyu-setup/jdk")
    else:
        raise SystemExit(
            "Install a trusted JDK 17+ and set JAVA_HOME; no JDK compiler is available."
        )
for cmd in ["node", "npm", "python3", "docker"]:
    if not shutil.which(cmd):
        raise SystemExit("Required executable missing: " + cmd)
if not (private / "saltcorn-env.json").exists():
    password = secrets.token_urlsafe(36)
    port = os.environ.get("V6_DB_PORT")
    if not port:
        for candidate in range(55436, 55457):
            try:
                probe = socket.socket()
                probe.bind(("127.0.0.1", candidate))
                probe.close()
                port = str(candidate)
                break
            except OSError:
                probe.close()
        if not port:
            raise SystemExit("No free local PostgreSQL port in the task range.")
    cfg = {
        "PGHOST": "127.0.0.1",
        "PGPORT": port,
        "PGDATABASE": os.environ.get("HIKYU_DATABASE", "saltcorn_v7"),
        "PGUSER": "v6_demo",
        "PGPASSWORD": password,
        "SALTCORN_SESSION_SECRET": secrets.token_hex(32),
        "SALTCORN_JWT_SECRET": secrets.token_hex(32),
        "SALTCORN_FILE_STORE": str(private / "saltcorn-files"),
        "SALTCORN_NWORKERS": "1",
        "XDG_CONFIG_HOME": str(private / "xdg-config"),
        "XDG_DATA_HOME": str(private / "xdg-data"),
    }
    (private / "saltcorn-env.json").write_text(json.dumps(cfg, indent=2))
    (private / "saltcorn-env.json").chmod(0o600)
else:
    cfg = json.loads((private / "saltcorn-env.json").read_text())
env = {
    **os.environ,
    "V6_DB_PASSWORD": cfg["PGPASSWORD"],
    "V6_DB_PORT": cfg["PGPORT"],
    "JAVA_HOME": str(jdk),
}
env["PATH"] = str(jdk / "bin") + os.pathsep + env.get("PATH", "")
trust = pathlib.Path("/etc/ssl/certs/java/cacerts")
if trust.exists():
    env["MAVEN_OPTS"] = env.get("MAVEN_OPTS", "") + " -Djavax.net.ssl.trustStore=" + str(trust)
settings = ET.Element("settings", xmlns="http://maven.apache.org/SETTINGS/1.2.0")
proxy = env.get("HTTPS_PROXY")
if proxy:
    u = urllib.parse.urlparse(proxy)
    p = ET.SubElement(ET.SubElement(settings, "proxies"), "proxy")
    for k, v in {
        "id": "managed-proxy",
        "active": "true",
        "protocol": "http",
        "host": u.hostname,
        "port": str(u.port or 80),
        "nonProxyHosts": "localhost|127.0.0.1",
    }.items():
        ET.SubElement(p, k).text = v
ET.ElementTree(settings).write(private / "maven-settings.xml", encoding="unicode")
rolefile = private / "roles.json"
if not rolefile.exists():
    roles = [
        {"id": i, "role": r, "token": secrets.token_urlsafe(40)}
        for i, r in [
            ("connector.local", "connector"),
            ("requester.demo", "requester"),
            ("requester.other", "requester"),
            ("service.alpha", "service_agent"),
            ("reviewer.beta", "reviewer"),
            ("supervisor.gamma", "supervisor"),
        ]
    ]
    rolefile.write_text(json.dumps(roles, indent=2))
    rolefile.chmod(0o600)
project = (
    os.environ.get("HIKYU_COMPOSE_PREFIX", "hikyu-v7")
    + "-"
    + hashlib.sha256(str(ROOT).encode()).hexdigest()[:10]
)
(private / "deployment.json").write_text(
    json.dumps({"compose_project": project, "database_port": cfg["PGPORT"]}, indent=2)
)
compose = ["docker", "compose", "-p", project, "-f", str(ROOT / "backend/compose.v6.yaml")]
print("Database: waiting for the local PostgreSQL container.", flush=True)
run(compose + ["up", "-d", "--wait"], env)
if a.repair_db_auth or cfg["PGHOST"] == "127.0.0.1":
    try:
        verify_local_db(compose, env, cfg, project, repair=a.repair_db_auth)
    except subprocess.TimeoutExpired:
        raise SystemExit("The local PostgreSQL authentication check timed out.")
if a.repair_db_auth:
    raise SystemExit(0)
if a.start_only:
    check = subprocess.run(
        compose
        + [
            "exec",
            "-T",
            "database",
            "psql",
            "-U",
            "v6_demo",
            "-d",
            cfg["PGDATABASE"],
            "-tAc",
            "SELECT to_regclass('public._sc_tables') IS NOT NULL AND to_regclass('public.support_inbox') IS NOT NULL;",
        ],
        env=env,
        text=True,
        capture_output=True,
    )
    if check.returncode != 0 or check.stdout.strip() != "t":
        raise SystemExit(
            "The local database has not finished setup. Run python3 backend/prepare_v9.py --rebuild."
        )
    run(["python3", str(ROOT / "backend/start-services.py")], env)
    raise SystemExit(0)
# Only task-specific fresh databases are created; no database is reset or dropped.
for name in [cfg["PGDATABASE"], "hikyu_bank_test", "hikyu_v7_demo"]:
    q = compose + [
        "exec",
        "-T",
        "database",
        "psql",
        "-U",
        "v6_demo",
        "-d",
        "postgres",
        "-tAc",
        "SELECT 1 FROM pg_database WHERE datname='" + name + "'",
    ]
    r = subprocess.run(q, env=env, text=True, capture_output=True, check=True)
    if r.stdout.strip() != "1":
        run(
            compose
            + [
                "exec",
                "-T",
                "database",
                "psql",
                "-U",
                "v6_demo",
                "-d",
                "postgres",
                "-c",
                "CREATE DATABASE " + name + ";",
            ],
            env,
        )
saltcorn = ROOT / "backend/saltcorn"
npm_stamp = private / "saltcorn-dependencies.sha256"
npm_key = hashlib.sha256(
    (saltcorn / "package-lock.json").read_bytes()
    + (saltcorn / "package.json").read_bytes()
    + subprocess.check_output(
        ["node", "-p", "JSON.stringify([process.version, process.platform, process.arch])"]
    )
    + subprocess.check_output(["npm", "--version"])
).hexdigest()
if (
    not (saltcorn / "node_modules/.bin/saltcorn").is_file()
    or not npm_stamp.is_file()
    or npm_stamp.read_text().strip() != npm_key
):
    print("Saltcorn dependencies: running npm ci from the lockfile.", flush=True)
    run(["npm", "ci", "--legacy-peer-deps", "--prefix", str(saltcorn)], env)
    npm_stamp.write_text(npm_key + "\n")
else:
    print("Saltcorn dependencies: reusing the installed lockfile version.", flush=True)
print("Saltcorn: preparing the schema, pages and synthetic demo accounts.", flush=True)
cli = ["node", str(ROOT / "backend/saltcorn/run.cjs")]
schema_probe = subprocess.run(
    compose
    + [
        "exec",
        "-T",
        "database",
        "psql",
        "-U",
        "v6_demo",
        "-d",
        cfg["PGDATABASE"],
        "-tAc",
        "SELECT to_regclass('public._sc_tables') IS NOT NULL;",
    ],
    env=env,
    text=True,
    capture_output=True,
    check=True,
)
if schema_probe.stdout.strip() != "t":
    run(cli + ["add-schema", "-f"], env)
run(["node", str(ROOT / "backend/saltcorn/bootstrap.cjs")], env)
run(cli + ["install-plugin", "--directory", str(ROOT / "backend/saltcorn/hikyu-plugin")], env)
run(["node", str(ROOT / "backend/saltcorn/setup-support.cjs")], env)
run(["node", str(ROOT / "backend/saltcorn/setup-banking.cjs")], env)
run(["node", str(ROOT / "backend/saltcorn/protect.cjs")], env)
(private / "v6-initialized").write_text(
    "Initialized by V6 standalone setup. Never reset automatically.\n"
)
start = ROOT / "private/start-workflow.sh"
start.write_text(
    '#!/bin/bash\nset -euo pipefail\ncd "'
    + str(ROOT / "backend/workflow")
    + '"\nexec "'
    + str(jdk / "bin/java")
    + '" -cp "target/classes:$(cat classpath.txt)" demo.WorkflowServer\n'
)
print("Classifier: training the bundled local demo model.", flush=True)
with (private / "model-training.log").open("w") as out:
    subprocess.run(
        ["python3", str(ROOT / "backend/ai/local_classifier.py"), "--train"],
        env=env,
        stdout=out,
        check=True,
    )
print(
    "Flowable: preparing Maven, building the workflow and running tests. First-time downloads can be quiet.",
    flush=True,
)
try:
    subprocess.run(
        [
            "bash",
            str(ROOT / "backend/workflow/mvnw"),
            "-B",
            "-ntp",
            "-s",
            str(private / "maven-settings.xml"),
            "package",
            "dependency:build-classpath",
            "-Dmdep.outputFile=classpath.txt",
        ],
        cwd=ROOT / "backend/workflow",
        env=env,
        check=True,
        timeout=900,
    )
except subprocess.TimeoutExpired:
    raise SystemExit(
        "The Flowable Maven build exceeded 15 minutes. Check the Maven download or build output above, then retry setup."
    )
if os.environ.get("HIKYU_SETUP_ONLY") != "1":
    print("Services: starting the local Flowable and Saltcorn processes.", flush=True)
    run(["python3", str(ROOT / "backend/start-services.py")], env)
print(
    "V6 prepared. Credentials remain in the private local directory. Review the demo guide and declared parity gaps."
)
