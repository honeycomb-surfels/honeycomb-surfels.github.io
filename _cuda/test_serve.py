"""Standard-library checks for the private launcher. No GPU or trainer required."""
import http.client
from pathlib import Path
from threading import Lock, Thread
from http.server import ThreadingHTTPServer
import unittest

from serve import Studio, valid_size
from train import CAPTURES


class LauncherTests(unittest.TestCase):
    def setUp(self):
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), Studio)
        self.http.address = "127.0.0.1:" + str(self.http.server_port)
        self.http.gpu = Lock()
        self.http.hexels = Path()
        self.http.gpu.acquire()  # no request can start a trainer
        thread = Thread(target=self.http.serve_forever, kwargs={"poll_interval": 0.01})
        thread.start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.http.shutdown)

    def request(self, path, body=None, **overrides):
        headers = {"Origin": "http://" + self.http.address,
                   "Content-Type": "application/octet-stream", "X-Hexel-Fit": "64,64,128,1"}
        headers.update(overrides)
        connection = http.client.HTTPConnection(self.http.address, timeout=2)
        try:
            connection.request("GET" if body is None else "POST", path, body, headers)
            reply = connection.getresponse()
            return reply.status, reply.read()
        finally:
            connection.close()

    def test_only_local_studio(self):
        status, page = self.request("/studio/")
        self.assertEqual(status, 200)
        self.assertIn(b'name="local-cuda"', page)
        self.assertEqual(self.request("/studio/worker.js?v=3")[0], 200)
        for p in ("/_cuda/train.py", "/studio/../README.md", "/.git/config"):
            self.assertEqual(self.request(p)[0], 404)
        self.assertEqual(self.request("/studio/", Host="untrusted.example")[0], 403)

    def test_admission(self):
        body = bytes(64*64*4)
        self.assertEqual(self.request("/fit", body, Origin="https://example.org")[0], 403)
        self.assertEqual(self.request("/fit", body, **{"Content-Type": "text/plain"})[0], 403)
        self.assertEqual(self.request("/fit", body, **{"X-Hexel-Fit": "64,64,99999,1"})[0], 400)
        self.assertEqual(self.request("/fit", body[:-1])[0], 400)
        self.assertEqual(self.request("/fit", body)[0], 409)
        self.assertTrue(valid_size(2048, 2048, 10000))
        self.assertFalse(valid_size(2048, 2049, 10000))
        self.assertEqual(len(CAPTURES), 39)


if __name__ == "__main__":
    unittest.main()
