"""From a clean ETUWebsite checkout after npm ci, run with Python + Playwright Chromium."""
import base64
import hmac
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import subprocess
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


class Backend(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        if urlsplit(self.path).path != "/rest/v1/game_reports":
            self.send_error(404)
            return
        row = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.reports.insert(0, dict(row, status="new", staff_note=None, player=None,
                                          received_at="2026-12-04T13:00:00Z"))
        self.send_response(201)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps([{"report_id": row["report_id"]}]).encode())

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/rest/v1/profiles":
            section = "profile"
            body = {"id": "00000000-0000-4000-8000-000000000001", "role": self.server.role, "status": "active"}
        elif url.path == "/rest/v1/game_crash_report":
            section, body = "analytics", self.server.analytics
        elif url.path == "/rest/v1/game_survey_summary":
            section, body = "survey", []
        elif url.path == "/rest/v1/game_reports":
            section = "crashes" if "kind" in parse_qs(url.query) else "reports"
            body = [] if section == "crashes" else self.server.reports
        else:
            self.send_error(404)
            return
        failed = self.server.failed_section == section
        self.send_response(503 if failed else 200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"code": "QA", "message": "fixture unavailable"} if failed else body).encode())


def cookie(secret, role="staff"):
    def enc(raw):
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()
    payload = enc(json.dumps(dict(userId="00000000-0000-4000-8000-000000000001",
                                  email="qa@example.invalid", role=role, csrfToken="a"*64)).encode())
    return payload + "." + enc(hmac.digest(secret.encode(), payload.encode(), "sha256"))


def main():
    root = Path(__file__).resolve().parents[1]
    if any(p.is_file() and p.name != ".env.example" for p in root.glob(".env*")):
        raise RuntimeError("Use a clean checkout without dotenv files")
    with ThreadingHTTPServer(("127.0.0.1", 0), Backend) as db, tempfile.TemporaryDirectory() as tmp:
        db.role = "staff"
        db.reports = []
        db.analytics = []
        db.failed_section = "survey"
        threading.Thread(target=db.serve_forever, daemon=True).start()
        backend = f"http://127.0.0.1:{db.server_port}"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        origin = f"http://127.0.0.1:{port}"
        secret = secrets.token_hex(32)
        env = dict(PATH=os.environ["PATH"], HOME=tmp, NEXT_TELEMETRY_DISABLED="1", SUPABASE_URL=backend,
                   NEXT_PUBLIC_SUPABASE_URL=backend, SUPABASE_SERVICE_ROLE_KEY="fixture",
                   NEXT_PUBLIC_SUPABASE_ANON_KEY="fixture", SESSION_SECRET=secret)
        proc = subprocess.Popen(["node", "node_modules/next/dist/bin/next", "dev", "-H", "127.0.0.1", "-p", str(port)],
                                cwd=root, env=env, start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(300):
                if proc.poll() is not None:
                    raise RuntimeError("Next exited during startup")
                try:
                    socket.create_connection(("127.0.0.1", port), .2).close()
                    break
                except OSError:
                    time.sleep(.1)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN") or None)
                context = browser.new_context(service_workers="block")
                context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin+"/") else r.abort())
                context.add_cookies([dict(name="etu_session", value=cookie(secret), url=origin)])
                page = context.new_page()
                page.goto(origin+"/admin/game-reports", wait_until="domcontentloaded", timeout=90000)
                expect(page.get_by_role("alert").filter(has_text="Failed to load reports")).to_be_visible(timeout=60000)
                expect(page.get_by_text("No bug reports yet.")).to_have_count(0)
                expect(page.get_by_role("button", name="Survey (0)")).to_have_count(0)
                for section in ("reports", "crashes", "survey"):
                    db.failed_section = section
                    response = context.request.get(origin+"/api/admin/game-reports")
                    assert response.status == 500 and "reports" not in response.json(), section
                db.failed_section = None
                page.get_by_role("button", name="Refresh").click()
                expect(page.get_by_text("No bug reports yet.")).to_be_visible()
                page.get_by_role("button", name="Survey (0)").click()
                expect(page.get_by_text("No survey answers yet.")).to_be_visible()
                def capture(name):
                    directory = os.getenv("ETU_SCREENSHOT_DIR")
                    if directory:
                        page.screenshot(path=str(Path(directory) / (name + ".png")), animations="disabled")

                db.role = "admin"
                context.add_cookies([dict(name="etu_session", value=cookie(secret, "admin"), url=origin)])
                reports = ["Tractor beam stopped collecting ore after docking.",
                           "Station activation prompt stayed open after pressing Escape."]
                for note in reports:
                    submitted = context.request.post(origin+"/api/game/report", data=dict(
                        report_id=str(uuid.uuid4()), schema=1, kind="problem", game_version="0.0016",
                        build="demo-review", platform="Windows", mode="survival", note=note,
                        state={"station":"Lumari sanctuary", "screen":"docking"}))
                    assert submitted.ok and submitted.json()["duplicate"] is False
                db.analytics = [dict(fingerprint="5b79afc312", error="RuntimeError",
                                     where="etu/render/station.py:210 draw", events=3, installs=2,
                                     versions=["0.0016"], last_seen="2026-12-04T13:00:00Z")]
                page.get_by_role("button", name="Refresh").click()
                page.get_by_role("button", name="Bug reports (2)").click()
                expect(page.get_by_text(reports[0], exact=True)).to_be_visible()
                capture("reports-inbox")
                page.get_by_text(reports[1], exact=True).click()
                expect(page.locator("aside")).to_contain_text("demo-review")
                capture("report-detail")
                page.get_by_role("button", name="×").click()
                page.get_by_role("button", name="Crashes", exact=True).click()
                group = page.get_by_role("row").filter(has_text="RuntimeError")
                assert group.get_by_role("cell").all_text_contents()[2:4] == ["3", "2"]
                capture("crash-analytics")
                db.failed_section = "analytics"
                page.get_by_role("button", name="Refresh").click()
                expect(page.get_by_text("Crash analytics could not be loaded.", exact=False)).to_be_visible()
                capture("analytics-unavailable")
                page.get_by_role("button", name="Bug reports (2)").click()
                expect(page.get_by_text(reports[1], exact=True)).to_be_visible()
                print("PASS posted reports visible to staff, crash analytics and independent analytics failure")
                print("PASS all three query failures, dashboard error display, refresh and genuine empty state")
                browser.close()
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid, signal.SIGTERM)
                proc.wait(timeout=20)
            db.shutdown()


if __name__ == "__main__":
    main()
