"""Serve the Studio and its optional private, single-GPU research mode."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import mimetypes
from pathlib import Path
from shutil import which
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Lock
from urllib.parse import urlsplit

SITE = Path(__file__).resolve().parents[1]
TRAINER = Path(__file__).with_name("train.py")
ASSETS = {"/static/images/logo.svg", "/static/images/favicon.svg", "/LICENSE"}


def valid_size(w: int, h: int, n: int) -> bool:
    return (64 <= min(w, h) and max(w, h) <= 4096 and w*h <= 4194304
            and 32 <= n <= min(16000, w*h//4))


class Studio(BaseHTTPRequestHandler):
    def local(self) -> bool:
        return self.headers.get("Host") == self.server.address

    def do_GET(self) -> None:
        if not self.local():
            return self.send_error(403)
        path = urlsplit(self.path).path
        if path in ("/", "/studio"):
            self.send_response(302)
            self.send_header("Location", "/studio/")
            self.end_headers()
            return
        if path == "/studio/":
            path = "/studio/index.html"
        source = (SITE / path.lstrip("/")).resolve()
        if path not in ASSETS and SITE / "studio" not in source.parents:
            return self.send_error(404)
        if not source.is_file():
            return self.send_error(404)
        data = source.read_bytes()
        if source == SITE / "studio/index.html":
            data = data.replace(b"<head>", b'<head><meta name="local-cuda" content="1">', 1)
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(path)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'; connect-src 'self' blob:")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self) -> None:
        if (not self.local() or self.headers.get("Origin") != "http://" + self.server.address
                or self.headers.get("Content-Type") != "application/octet-stream"
                or self.path != "/fit" or self.headers.get("Transfer-Encoding")):
            return self.send_error(403)
        try:
            w, h, n, rich = map(int, self.headers.get("X-Hexel-Fit", "").split(","))
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.send_error(400)
        if not valid_size(w, h, n) or size != 4*w*h or rich not in (0, 1):
            return self.send_error(400)
        if not self.server.gpu.acquire(blocking=False):
            return self.send_error(409)
        try:
            self.connection.settimeout(30)
            with TemporaryDirectory(prefix="hexel-fit-") as folder:
                data = self.rfile.read(size)
                if len(data) != size:
                    return self.send_error(400)
                (Path(folder) / "pixels").write_bytes(data)
                self.send_response(200)
                self.send_header("Content-Type", "application/x-ndjson")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.stream(folder, w, h, n, rich)
        except (ConnectionError, TimeoutError):
            pass
        finally:
            self.server.gpu.release()

    def stream(self, folder: str, w: int, h: int, n: int, rich: int) -> None:
        args = [sys.executable, "-B", str(TRAINER.resolve()), folder, *map(str, (w, h, n, rich))]
        with subprocess.Popen(args, cwd=self.server.hexels, stdout=subprocess.PIPE) as child:
            try:
                for line in child.stdout:
                    self.wfile.write(line)
                if child.wait():
                    self.wfile.write(b'{"error":"CUDA fitting failed. Check the GPU terminal."}\n')
            finally:
                if child.poll() is None:
                    child.kill()


def serve(hexels: Path, port: int) -> None:
    with ThreadingHTTPServer(("127.0.0.1", port), Studio) as server:
        server.hexels = hexels.resolve()
        server.address = "127.0.0.1:" + str(server.server_port)
        server.gpu = Lock()
        print("Open http://" + server.address + "/studio/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hexels", type=Path, required=True)
    parser.add_argument("--port", type=int, default=8970)
    args = parser.parse_args()
    if not (args.hexels / "scripts/fit_image.py").is_file():
        parser.error("--hexels must point to the research code checkout")
    if not (args.hexels / "image-gs/cfgs/default.yaml").is_file():
        parser.error("Install the Image-GS baseline in the research checkout first")
    if not which("ninja"):
        parser.error("Put ninja on PATH so the trainer can build the pruning extension")
    serve(args.hexels, args.port)
