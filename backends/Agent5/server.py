"""
Minimal dev/test web server for Agent 5 -- Improvement 5 (testing interface).

Deliberately built on the standard library only (http.server), matching this
project's existing philosophy of staying dependency-light (agent5.py itself
only reaches for anthropic/mistralai lazily, inside the branch that needs
them). No new framework was added just to draw a page.

What it exposes:
    GET  /                -> the test console (static/index.html)
    GET  /api/status       -> which provider/mode Agent 5 is running in
    POST /api/message      -> {"user_text", "profile", "output_modality"}
                               -> Agent5Output dict (same schema as agent.handle())
    POST /api/reset        -> clears the server-side conversation history

This keeps a single Agent5() instance for the whole process, exactly like
cli.py does for a terminal session -- fine for local development and demos,
not a multi-user production server (see README notes).

Run with:
    python server.py            # http://127.0.0.1:8000
    python server.py --port 9000
"""

import argparse
import json
import logging
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from agent5 import Agent5

logger = logging.getLogger("agent5.server")

STATIC_DIR = Path(__file__).parent / "static"

# One shared agent/session for the whole dev server process -- mirrors
# Agent5.history's own "fine for testing, not a production session store"
# framing in capability_registry.py / DESIGN.md.
agent = Agent5()


class Agent5RequestHandler(BaseHTTPRequestHandler):
    server_version = "Agent5TestUI/2.0"

    # Quiet down the default per-request access log line; keep real errors.
    def log_message(self, format, *args):  # noqa: A002 - matches base signature
        logger.info("%s - %s", self.address_string(), format % args)

    # -- helpers ------------------------------------------------------

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, path: Path, content_type: str) -> None:
        if not path.is_file():
            self._send_json(404, {"error": f"not found: {path.name}"})
            return
        body = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", 0))
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    # -- routes ---------------------------------------------------------

    def do_GET(self):  # noqa: N802 - required name by BaseHTTPRequestHandler
        if self.path == "/" or self.path == "/index.html":
            self._send_file(STATIC_DIR / "index.html", "text/html; charset=utf-8")
        elif self.path == "/api/status":
            self._send_json(200, {
                "provider": agent.provider,
                "use_llm": agent.use_llm,
                "mode": agent.provider if agent.use_llm else "offline stub",
                "history_length": len(agent.history),
            })
        elif self.path == "/api/history":
            self._send_json(200, {"history": agent.history})
        else:
            self._send_json(404, {"error": f"no such route: {self.path}"})

    def do_POST(self):  # noqa: N802
        if self.path == "/api/message":
            try:
                body = self._read_json_body()
                user_text = (body.get("user_text") or "").strip()
                if not user_text:
                    self._send_json(400, {"error": "user_text is required"})
                    return
                profile = body.get("profile") or {}
                output_modality = body.get("output_modality") or "text"
                result = agent.handle(user_text, profile=profile, output_modality=output_modality)
                self._send_json(200, {"result": result, "history_length": len(agent.history)})
            except json.JSONDecodeError:
                self._send_json(400, {"error": "invalid JSON body"})
            except Exception as exc:  # noqa: BLE001 - last-resort safety net for the dev server
                logger.exception("Unhandled error in /api/message")
                self._send_json(500, {"error": str(exc)})
        elif self.path == "/api/reset":
            agent.reset()
            self._send_json(200, {"ok": True})
        else:
            self._send_json(404, {"error": f"no such route: {self.path}"})


def main():
    parser = argparse.ArgumentParser(description="Run the Agent 5 test web UI.")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    mode = agent.provider if agent.use_llm else "offline stub (no API key set)"
    print(f"Agent 5 test server -- {mode} mode.")
    print(f"Open http://{args.host}:{args.port}/ in your browser.\n")

    httpd = ThreadingHTTPServer((args.host, args.port), Agent5RequestHandler)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
