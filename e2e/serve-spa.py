#!/usr/bin/env python3
"""Minimal SPA static server: serves a directory and falls back to index.html for unknown paths.

Usage: python3 e2e/serve-spa.py <port> <directory>
"""
import http.server
import os
import sys

port = int(sys.argv[1]) if len(sys.argv) > 1 else 3337
directory = sys.argv[2] if len(sys.argv) > 2 else "."


class SPAHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=directory, **kwargs)

    def do_GET(self):
        translated = self.translate_path(self.path)
        if os.path.isfile(translated) or (
            os.path.isdir(translated)
            and os.path.isfile(os.path.join(translated, "index.html"))
        ):
            super().do_GET()
        else:
            # SPA fallback: unknown routes serve index.html so the app handles routing.
            self.path = "/index.html"
            super().do_GET()

    def log_message(self, _fmt, *_args):
        pass  # suppress access logs in test output


if __name__ == "__main__":
    with http.server.HTTPServer(("", port), SPAHandler) as httpd:
        httpd.serve_forever()
