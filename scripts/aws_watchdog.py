#!/usr/bin/env python3
"""
AWS Self-Healing Watchdog for AI Stock Trading Server.
Runs every 1 minute via systemd timer (stock-watchdog.timer).

Responsibilities:
1. Check Backend FastAPI health (http://127.0.0.1:8000/api/health).
   - If healthy: keep/update `ops/last_known_good/backend/` snapshot when code changed.
   - If unhealthy:
     a) Restart `stock-backend.service` and wait up to 12 seconds for /api/health == 200.
     b) If still unhealthy (e.g., SyntaxError / crash loop / broken deploy):
        AUTOMATICALLY ROLL BACK `backend/*.py` & `backend/routers/*.py` from
        `ops/last_known_good/backend/` and restart `stock-backend.service`!
2. Check Frontend Next.js (http://127.0.0.1:3000) and Nginx service.
   - Automatically restart if unresponsive or inactive.
3. Disk & Log Protection:
   - Rotate/truncate `backend_log.txt` if > 50MB.
   - Vacuum systemd journal if root disk usage >= 85%.
4. Persist incident & auto-recovery events to `ops/watchdog_events.jsonl`
   and optionally notify admin via configured SMTP (with cooldown).
"""
import datetime
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import time
import urllib.error
import urllib.request

PROJECT_ROOT = "/home/ubuntu/stock_project"
BACKEND_DIR = os.path.join(PROJECT_ROOT, "backend")
OPS_DIR = os.path.join(PROJECT_ROOT, "ops")
LKG_DIR = os.path.join(OPS_DIR, "last_known_good")
LKG_BACKEND_DIR = os.path.join(LKG_DIR, "backend")
LKG_HASH_FILE = os.path.join(LKG_DIR, "snapshot_hash.txt")
EVENTS_LOG = os.path.join(OPS_DIR, "watchdog_events.jsonl")
STATE_FILE = os.path.join(OPS_DIR, "watchdog_state.json")
BACKEND_LOG = os.path.join(PROJECT_ROOT, "backend_log.txt")
LOCK_FILE = "/tmp/stock_watchdog.lock"

BACKEND_HEALTH_URL = "http://127.0.0.1:8000/api/health"
FRONTEND_URL = "http://127.0.0.1:3000/"
MAX_LOG_BYTES = 50 * 1024 * 1024  # 50MB
DISK_WARN_PCT = 85

TRACKED_SUBDIRS = ["", "routers", "utils", "ingestion"]


def now_kst_str() -> str:
    kst = datetime.timezone(datetime.timedelta(hours=9))
    return datetime.datetime.now(kst).strftime("%Y-%m-%d %H:%M:%S KST")


def ensure_ops_dirs():
    os.makedirs(OPS_DIR, exist_ok=True)
    os.makedirs(LKG_BACKEND_DIR, exist_ok=True)


def run_cmd(cmd, timeout=30):
    try:
        res = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout,
        )
        return res.returncode, res.stdout.strip(), res.stderr.strip()
    except Exception as e:
        return 1, "", str(e)


def log_event(level: str, component: str, action: str, detail: str):
    ensure_ops_dirs()
    entry = {
        "timestamp": now_kst_str(),
        "level": level,
        "component": component,
        "action": action,
        "detail": detail,
    }
    try:
        with open(EVENTS_LOG, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
        # Keep only latest 500 events
        with open(EVENTS_LOG, "r", encoding="utf-8") as f:
            lines = f.readlines()
        if len(lines) > 500:
            with open(EVENTS_LOG, "w", encoding="utf-8") as f:
                f.writelines(lines[-500:])
    except Exception:
        pass
    print(f"[{entry['timestamp']}] [{level}] [{component}] {action}: {detail}")


def load_state() -> dict:
    try:
        if os.path.exists(STATE_FILE):
            with open(STATE_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
    except Exception:
        pass
    return {}


def save_state(state: dict):
    ensure_ops_dirs()
    try:
        with open(STATE_FILE, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False, indent=2)
    except Exception:
        pass


def send_admin_alert_email(subject: str, body: str):
    """Best-effort alert email using SMTP config stored in stock_system.db (15-min cooldown)."""
    state = load_state()
    last_alert_ts = float(state.get("last_alert_ts", 0))
    now_ts = time.time()
    if now_ts - last_alert_ts < 900:
        return

    db_candidates = [
        os.path.join(BACKEND_DIR, "stock_system.db"),
        os.path.join(PROJECT_ROOT, "data", "stock_system.db"),
    ]
    db_path = next((p for p in db_candidates if os.path.exists(p)), None)
    if not db_path:
        return

    try:
        conn = sqlite3.connect(db_path, timeout=5.0)
        cur = conn.cursor()
        cur.execute("SELECT key, value FROM system_settings WHERE key LIKE 'smtp_%'")
        rows = dict(cur.fetchall())
        conn.close()

        host = rows.get("smtp_host")
        port = int(rows.get("smtp_port") or 587)
        user = rows.get("smtp_user")
        pwd = rows.get("smtp_password")
        sender = rows.get("smtp_from") or user
        if not (host and user and pwd):
            return

        import smtplib
        from email.mime.text import MIMEText

        msg = MIMEText(body, "plain", "utf-8")
        msg["Subject"] = f"[AI Stock Server 자가복구 알림] {subject}"
        msg["From"] = sender
        msg["To"] = user

        with smtplib.SMTP(host, port, timeout=10) as server:
            server.starttls()
            server.login(user, pwd)
            server.sendmail(sender, [user], msg.as_string())

        state["last_alert_ts"] = now_ts
        save_state(state)
    except Exception:
        pass


def http_check(url: str, timeout: float = 5.0):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "StockWatchdog/1.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            code = resp.getcode()
            body = resp.read().decode("utf-8", errors="ignore")
            return (200 <= code < 400), code, body[:300]
    except urllib.error.HTTPError as e:
        return False, e.code, str(e)
    except Exception as e:
        return False, 0, str(e)


def compute_backend_py_hash() -> str:
    h = hashlib.sha256()
    for sub in TRACKED_SUBDIRS:
        target = os.path.join(BACKEND_DIR, sub) if sub else BACKEND_DIR
        if not os.path.isdir(target):
            continue
        for fname in sorted(os.listdir(target)):
            if not fname.endswith(".py") or fname.startswith("scratch_"):
                continue
            fpath = os.path.join(target, fname)
            if os.path.isfile(fpath):
                h.update((sub + "/" + fname).encode("utf-8"))
                try:
                    with open(fpath, "rb") as f:
                        h.update(f.read())
                except Exception:
                    pass
    return h.hexdigest()


def snapshot_last_known_good():
    ensure_ops_dirs()
    current_hash = compute_backend_py_hash()
    old_hash = ""
    if os.path.exists(LKG_HASH_FILE):
        try:
            with open(LKG_HASH_FILE, "r", encoding="utf-8") as f:
                old_hash = f.read().strip()
        except Exception:
            pass

    if current_hash == old_hash and os.path.exists(os.path.join(LKG_BACKEND_DIR, "main.py")):
        return

    copied = 0
    for sub in TRACKED_SUBDIRS:
        src_dir = os.path.join(BACKEND_DIR, sub) if sub else BACKEND_DIR
        dst_dir = os.path.join(LKG_BACKEND_DIR, sub) if sub else LKG_BACKEND_DIR
        if not os.path.isdir(src_dir):
            continue
        os.makedirs(dst_dir, exist_ok=True)
        for fname in os.listdir(src_dir):
            if not fname.endswith(".py") or fname.startswith("scratch_"):
                continue
            src_f = os.path.join(src_dir, fname)
            dst_f = os.path.join(dst_dir, fname)
            if os.path.isfile(src_f):
                shutil.copy2(src_f, dst_f)
                copied += 1

    with open(LKG_HASH_FILE, "w", encoding="utf-8") as f:
        f.write(current_hash)

    log_event("INFO", "snapshot", "UPDATE_LKG", f"Updated last-known-good snapshot ({copied} files, hash={current_hash[:10]})")


def rollback_from_last_known_good() -> bool:
    if not os.path.exists(os.path.join(LKG_BACKEND_DIR, "main.py")):
        log_event("ERROR", "backend", "ROLLBACK_SKIP", "No last-known-good snapshot available.")
        return False

    # Backup broken main.py for post-mortem analysis
    broken_dir = os.path.join(OPS_DIR, "broken_backups")
    os.makedirs(broken_dir, exist_ok=True)
    ts_tag = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    try:
        if os.path.exists(os.path.join(BACKEND_DIR, "main.py")):
            shutil.copy2(
                os.path.join(BACKEND_DIR, "main.py"),
                os.path.join(broken_dir, f"main_broken_{ts_tag}.py"),
            )
    except Exception:
        pass

    restored = 0
    for sub in TRACKED_SUBDIRS:
        src_dir = os.path.join(LKG_BACKEND_DIR, sub) if sub else LKG_BACKEND_DIR
        dst_dir = os.path.join(BACKEND_DIR, sub) if sub else BACKEND_DIR
        if not os.path.isdir(src_dir):
            continue
        os.makedirs(dst_dir, exist_ok=True)
        for fname in os.listdir(src_dir):
            if not fname.endswith(".py"):
                continue
            src_f = os.path.join(src_dir, fname)
            dst_f = os.path.join(dst_dir, fname)
            if os.path.isfile(src_f):
                shutil.copy2(src_f, dst_f)
                restored += 1

    log_event("WARN", "backend", "AUTO_ROLLBACK", f"Restored {restored} backend .py files from last-known-good snapshot.")
    return restored > 0


def wait_for_backend_healthy(max_wait_sec: int = 15) -> bool:
    deadline = time.time() + max_wait_sec
    while time.time() < deadline:
        ok, _, _ = http_check(BACKEND_HEALTH_URL, timeout=3.0)
        if ok:
            return True
        time.sleep(1.5)
    return False


def check_and_heal_backend():
    ok, code, info = http_check(BACKEND_HEALTH_URL, timeout=5.0)
    if ok:
        snapshot_last_known_good()
        return

    # Retry once after 2 seconds to avoid transient single-tick jitter
    time.sleep(2.0)
    ok2, code2, info2 = http_check(BACKEND_HEALTH_URL, timeout=5.0)
    if ok2:
        snapshot_last_known_good()
        return

    log_event("WARN", "backend", "HEALTH_FAIL", f"Backend health failed (code={code2}, err={info2}). Attempting restart...")
    run_cmd(["sudo", "systemctl", "restart", "stock-backend.service"])

    if wait_for_backend_healthy(15):
        log_event("INFO", "backend", "AUTO_RESTART_OK", "Backend recovered after automatic restart.")
        send_admin_alert_email(
            "백엔드 자동 재기동 복구 완료",
            f"시각: {now_kst_str()}\n원인: /api/health 응답 실패 ({info2})\n조치: stock-backend.service 자동 재기동 후 정상 복구 완료",
        )
        return

    # Still broken -> Check if syntax/import failure, then AUTO ROLLBACK!
    rc, _, py_err = run_cmd(
        [
            os.path.join(BACKEND_DIR, "venv", "bin", "python3"),
            "-m",
            "py_compile",
            os.path.join(BACKEND_DIR, "main.py"),
        ]
    )
    reason = f"py_compile failed: {py_err[:200]}" if rc != 0 else "service still unresponsive after restart"
    log_event("CRITICAL", "backend", "RESTART_FAILED", f"Restart did not restore backend ({reason}). Triggering AUTO-ROLLBACK...")

    if rollback_from_last_known_good():
        run_cmd(["sudo", "systemctl", "restart", "stock-backend.service"])
        if wait_for_backend_healthy(18):
            log_event("INFO", "backend", "AUTO_ROLLBACK_OK", "Backend fully restored via automatic last-known-good rollback!")
            send_admin_alert_email(
                "백엔드 장애 감지 → 직전 정상본 자동 롤백 복구 완료",
                f"시각: {now_kst_str()}\n원인: {reason}\n조치: 직전 정상 스냅샷(last_known_good)으로 자동 롤백 후 백엔드 정상 가동 확인",
            )
            return

    log_event("CRITICAL", "backend", "RECOVERY_EXHAUSTED", "Backend still unhealthy after restart and rollback!")
    send_admin_alert_email(
        "[긴급] 백엔드 자동복구 실패 - 수동 점검 필요",
        f"시각: {now_kst_str()}\n원인: {reason}\n재기동 및 롤백 이후에도 8000 포트 응답이 복구되지 않았습니다.",
    )


def check_and_heal_frontend_and_nginx():
    # Frontend check
    ok_fe, code_fe, err_fe = http_check(FRONTEND_URL, timeout=6.0)
    if not ok_fe:
        time.sleep(2.0)
        ok_fe2, code_fe2, err_fe2 = http_check(FRONTEND_URL, timeout=6.0)
        if not ok_fe2:
            log_event("WARN", "frontend", "HEALTH_FAIL", f"Frontend failed (code={code_fe2}, err={err_fe2}). Restarting...")
            run_cmd(["sudo", "systemctl", "restart", "stock-frontend.service"])
            time.sleep(5.0)
            ok_after, _, _ = http_check(FRONTEND_URL, timeout=6.0)
            if ok_after:
                log_event("INFO", "frontend", "AUTO_RESTART_OK", "Frontend recovered after automatic restart.")
            else:
                log_event("ERROR", "frontend", "RESTART_FAILED", "Frontend still unhealthy after restart.")

    # Nginx check
    rc_ng, out_ng, _ = run_cmd(["systemctl", "is-active", "nginx"])
    if rc_ng != 0 or out_ng != "active":
        log_event("WARN", "nginx", "INACTIVE", f"Nginx state={out_ng}. Restarting...")
        run_cmd(["sudo", "systemctl", "restart", "nginx"])
        rc_ng2, out_ng2, _ = run_cmd(["systemctl", "is-active", "nginx"])
        log_event("INFO" if rc_ng2 == 0 else "ERROR", "nginx", "AUTO_RESTART", f"Nginx post-restart state={out_ng2}")


def protect_disk_and_logs():
    # 1. Rotate backend_log.txt if > 50MB
    try:
        if os.path.exists(BACKEND_LOG) and os.path.getsize(BACKEND_LOG) > MAX_LOG_BYTES:
            prev_log = os.path.join(OPS_DIR, "backend_log.prev.txt")
            ensure_ops_dirs()
            # Keep last 2MB into prev_log and truncate active log in-place (preserves open fd)
            with open(BACKEND_LOG, "rb") as src:
                src.seek(max(0, os.path.getsize(BACKEND_LOG) - 2 * 1024 * 1024))
                tail_bytes = src.read()
            with open(prev_log, "wb") as dst:
                dst.write(tail_bytes)
            with open(BACKEND_LOG, "wb") as f:
                f.truncate(0)
            log_event("INFO", "disk", "LOG_ROTATE", "Truncated backend_log.txt (>50MB) and archived last 2MB.")
    except Exception as e:
        log_event("WARN", "disk", "LOG_ROTATE_WARN", str(e))

    # 2. Check root disk usage
    try:
        st = shutil.disk_usage("/")
        used_pct = (st.used / st.total) * 100.0 if st.total > 0 else 0.0
        if used_pct >= DISK_WARN_PCT:
            run_cmd(["sudo", "journalctl", "--vacuum-size=120M"])
            st_after = shutil.disk_usage("/")
            after_pct = (st_after.used / st_after.total) * 100.0 if st_after.total > 0 else 0.0
            log_event(
                "WARN",
                "disk",
                "DISK_CLEANUP",
                f"Root disk usage {used_pct:.1f}% >= {DISK_WARN_PCT}%. Vacuumed journal -> {after_pct:.1f}%.",
            )
    except Exception:
        pass


def main():
    # Prevent overlapping watchdog runs
    if os.path.exists(LOCK_FILE):
        try:
            age = time.time() - os.path.getmtime(LOCK_FILE)
            if age < 120:
                return
        except Exception:
            pass

    try:
        with open(LOCK_FILE, "w") as lf:
            lf.write(str(os.getpid()))

        ensure_ops_dirs()
        protect_disk_and_logs()
        check_and_heal_backend()
        check_and_heal_frontend_and_nginx()

        state = load_state()
        state["last_run_kst"] = now_kst_str()
        save_state(state)
    finally:
        try:
            if os.path.exists(LOCK_FILE):
                os.remove(LOCK_FILE)
        except Exception:
            pass


if __name__ == "__main__":
    main()
