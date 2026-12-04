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
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


class Backend(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/rest/v1/profiles":
            section = "profile"
            body = {"id": "00000000-0000-4000-8000-000000000001", "role": "staff", "status": "active"}
        elif url.path == "/rest/v1/game_survey_summary":
            section, body = "survey", []
        elif url.path == "/rest/v1/game_reports":
            section = "crashes" if "kind" in parse_qs(url.query) else "reports"
            body = []
        else:
            self.send_error(404)
            return
        failed = self.server.failed_section == section
        self.send_response(503 if failed else 200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"code": "QA", "message": "fixture unavailable"} if failed else body).encode())


def cookie(secret):
    def enc(raw):
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()
    payload = enc(json.dumps(dict(userId="00000000-0000-4000-8000-000000000001",
                                  email="qa@example.invalid", role="staff", csrfToken="a"*64)).encode())
    return payload + "." + enc(hmac.digest(secret.encode(), payload.encode(), "sha256"))


def main():
    root = Path(__file__).resolve().parents[1]
    if any(p.is_file() and p.name != ".env.example" for p in root.glob(".env*")):
        raise RuntimeError("Use a clean checkout without dotenv files")
    with ThreadingHTTPServer(("127.0.0.1", 0), Backend) as db, tempfile.TemporaryDirectory() as tmp:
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
                print("PASS all three query failures, dashboard error display, refresh and genuine empty state")
                browser.close()
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid, signal.SIGTERM)
                proc.wait(timeout=20)
            db.shutdown()


if __name__ == "__main__":
    main()
