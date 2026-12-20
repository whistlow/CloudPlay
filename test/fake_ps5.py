#!/usr/bin/env python3
# SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
"""A stand-in PS5 for testing RemotePlay5 without a console.

Answers console search (UDP 9302), pairs like a console does (UDP/TCP 9295, with the real
pairing crypto) and serves the parts of the Tailscale payload's page the apps use (TCP 8090).
It does not stream: a session request is refused with "in use".

Needs: pip install cryptography
"""
import argparse, base64, hashlib, hmac, json, os, re, socket, socketserver, struct, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms
try:
    from cryptography.hazmat.decrepit.ciphers.modes import CFB
except ImportError:
    from cryptography.hazmat.primitives.ciphers.modes import CFB

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = open(os.path.join(HERE, "..", "lib", "src", "rpcrypt.c")).read()


def table(name, func):
    """A key table, read from the library's source so that it is not copied here."""
    body = SRC[SRC.index(func + "("):]
    m = re.search(r"static const uint8_t " + name + r"\[[^\]]*\] = \{([^}]*)\}", body)
    return bytes(int(x, 16) for x in re.findall(r"0x[0-9a-fA-F]+", m.group(1)))


KEYS_0 = table("ps5_keys_0", "chiaki_rpcrypt_init_regist")
KEYS_1 = table("ps5_keys_1", "chiaki_rpcrypt_aeropause")
HMAC_KEY = bytes(int(x, 16) for x in re.findall(
    r"0x[0-9a-f]+", re.search(r"hmac_key_ps5\[HMAC_KEY_SIZE\] = \{([^}]*)\}", SRC).group(1)))


class Console:
    def __init__(self, a):
        self.a = a
        self.lock = threading.Lock()
        self.pin = a.pin
        self.account = a.account
        self.pairing = {"state": "idle"}
        self.ts_state = a.ts
        self.paired = 0

    def search(self, packet):
        if packet.startswith(b"WAKEUP") and b"user-credential:%d\n" % 0x1a2b3c4d in packet:
            self.a.state = "ready"
        return self.discovery() if packet.startswith(b"SRCH") else None

    def discovery(self):
        ready = self.a.state == "ready"
        return ("HTTP/1.1 %s\nhost-id:%s\nhost-type:PS5\nhost-name:%s\nhost-request-port:997\n"
                "device-discovery-protocol-version:00030010\nsystem-version:13420004\n%s" % (
                    "200 Ok" if ready else "620 Server Standby", self.a.mac, self.a.name,
                    "running-app-name:%s\nrunning-app-titleid:PPSA01234\n" % self.a.app if ready and self.a.app else ""
                )).encode()

    def regist(self, body):
        """The answer to a pairing request: (status, headers, body)."""
        refuse = lambda reason: (403, {"RP-Application-Reason": "%08x" % reason}, b"")
        aero = body[0x191:0x199] + body[0xc7:0xcf]
        off0, off1 = body[0x18D] & 0x1F, body[0] >> 3
        amb = bytes((((aero[i] - 0xd3 - i) & 0xff) ^ KEYS_1[i * 0x20 + off1]) for i in range(16))
        bright = bytearray(KEYS_0[i * 0x20 + off0] for i in range(16))
        for i, b in enumerate(struct.pack(">I", int(self.pin.replace(" ", "")))):
            bright[12 + i] ^= b
        iv = hmac.new(HMAC_KEY, amb + bytes(8), hashlib.sha256).digest()[:16]
        crypt = lambda: Cipher(algorithms.AES(bytes(bright)), CFB(iv))
        inner = crypt().decryptor().update(body[0x1e0:])
        fields = dict(l.split(": ", 1) for l in inner.decode("latin1").split("\r\n") if ": " in l)
        if "Client-Type" not in fields:
            self.fail("wrong PIN")
            return refuse(0x80108b09)
        if fields.get("Np-AccountId") != self.account:
            self.fail("the client used another account id")
            return refuse(0x80108b02)
        if self.a.refuse:
            return refuse(int(self.a.refuse, 16))
        answer = ("AP-Ssid: \r\nAP-Bssid: 000000000000\r\nAP-Key: \r\nAP-Name: PS5\r\n"
                  "PS5-Mac: %s\r\nPS5-RegistKey: %s\r\nPS5-Nickname: %s\r\nRP-KeyType: 2\r\nRP-Key: %s\r\n" % (
                      self.a.mac, b"1a2b3c4d".hex(), self.a.name, bytes(range(16)).hex())).encode()
        self.paired += 1
        if self.pairing["state"] == "waiting":
            self.pairing = {"state": "paired", "accountId": self.account}
        return 200, {}, crypt().encryptor().update(answer)

    def fail(self, msg):
        if self.pairing["state"] == "waiting":
            self.pairing = {"state": "failed", "error": msg}

    def start_pairing(self):
        if self.a.pair_error:
            self.pairing = {"state": "failed", "error": self.a.pair_error}
            return
        self.pairing = {"state": "starting"}

        def later():
            time.sleep(0.6)
            if self.pairing["state"] == "starting":
                p = self.pin if self.a.page_pin is None else self.a.page_pin
                self.pairing = {"state": "waiting", "pin": p[:4] + " " + p[4:], "accountId": self.account}
        threading.Thread(target=later, daemon=True).start()

    def status(self):
        s = {"version": "1.0.0", "state": self.ts_state, "hostname": "ps5", "ips": [], "peers": [],
             "padding": "x" * 5000}
        if self.ts_state == "Running":
            s["ips"] = [self.a.tailnet_ip, "fd7a:115c:a1e0::1"] if not self.a.ip6_first else ["fd7a:115c:a1e0::1", self.a.tailnet_ip]
            s["dnsName"] = "ps5.tail1234.ts.net"
        elif self.ts_state == "NeedsLogin":
            s["authURL"] = "https://login.tailscale.com/a/0123456789ab"
        return s


def udp(ip, port, f):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind((ip, port))

    def run():
        while True:
            data, who = s.recvfrom(2048)
            r = f(data)
            if r:
                s.sendto(r, who)
    threading.Thread(target=run, daemon=True).start()


def session_server(ip, c):
    """By hand: the pairing request repeats " HTTP/1.1" on a line of its own, which HTTP libraries refuse."""
    class H(socketserver.BaseRequestHandler):
        def handle(self):
            data = b""
            while b"\r\n\r\n" not in data:
                more = self.request.recv(4096)
                if not more:
                    return  # just someone looking whether the port is open
                data += more
            head, body = data.split(b"\r\n\r\n", 1)
            m = re.search(rb"content-length: *(\d+)", head, re.I)
            while m and len(body) < int(m.group(1)):
                body += self.request.recv(4096)
            if c.a.hang and head.startswith(b"GET"):
                return time.sleep(3600)  # keeps the app on its connecting screen
            if head.startswith(b"POST") and b"/rgst" in head.split(b"\r\n")[0]:
                time.sleep(c.a.slow)
                c.a.drop -= 1
                if c.a.drop >= 0:
                    return
                st, hd, out = c.regist(body)
            else:  # a stream: not something a stand-in can do
                c.a.in_use -= 1
                code = "80108b10" if c.a.in_use >= 0 else c.a.refuse_stream
                st, hd, out = 403, {"RP-Application-Reason": code}, b""
            lines = ["HTTP/1.1 %d %s" % (st, "OK" if st == 200 else "Forbidden"), "Content-Length: %d" % len(out)]
            lines += ["%s: %s" % kv for kv in hd.items()]
            self.request.sendall("\r\n".join(lines).encode() + b"\r\n\r\n" + out)

    class S(socketserver.ThreadingTCPServer):
        allow_reuse_address = True
        daemon_threads = True
    return S((ip, 9295), H)


def page_server(ip, c):
    class H(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        def log_message(self, *a): pass

        def do_GET(self):
            if c.a.locked:
                return self.answer(401, {})
            if self.path.startswith("/api/status"):
                return self.answer(200, c.status())
            if self.path == "/api/rp/status":
                return self.answer(200, c.pairing)
            self.answer(404, {})

        def do_POST(self):
            if c.a.locked:
                return self.answer(401, {})
            if not self.headers.get("X-PS5-Tailscale"):
                return self.answer(403, {})
            if self.path == "/api/rp/pair" and not c.a.old_page:
                c.start_pairing()
                return self.answer(200, c.pairing)
            if self.path == "/api/rp/cancel":
                c.pairing = {"state": "idle"}
                return self.answer(200, c.pairing)
            self.answer(404, {})

        def answer(self, st, o):
            out = json.dumps(o).encode()
            self.send_response(st)
            self.send_header("Content-Type", "application/json")
            if self.request_version == "HTTP/1.1":  # like Go does for long answers
                self.send_header("Transfer-Encoding", "chunked")
                self.end_headers()
                self.wfile.write(b"%x\r\n%s\r\n0\r\n\r\n" % (len(out), out))
            else:
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(out)
                self.close_connection = True
    return ThreadingHTTPServer((ip, 8090), H)


def start(args):
    c = Console(args)
    if not args.no_search:
        udp(args.ip, 9302, c.search)
    if not args.no_session:
        udp(args.ip, 9295, lambda d: b"RES3" if d.startswith(b"SRC3") else None)
        threading.Thread(target=session_server(args.ip, c).serve_forever, daemon=True).start()
    if args.ts != "none":
        threading.Thread(target=page_server(args.ip, c).serve_forever, daemon=True).start()
    return c


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--ip", default="0.0.0.0")
    p.add_argument("--name", default="PS5-123")
    p.add_argument("--mac", default="aabbccddeeff")
    p.add_argument("--app", default="")
    p.add_argument("--state", choices=["ready", "standby"], default="ready")
    p.add_argument("--pin", default="01234567")
    p.add_argument("--page-pin", default=None, help="a different PIN shown on the page, to make pairing fail")
    p.add_argument("--account", default=base64.b64encode(struct.pack("<Q", 0x1a2b3c4d5e6f7a8b)).decode())
    p.add_argument("--refuse", default="", help="refuse pairing with this hex reason")
    p.add_argument("--pair-error", default="", help="error the page gives instead of a PIN")
    p.add_argument("--ts", default="Running", help="state of the Tailscale payload, or none")
    p.add_argument("--tailnet-ip", default="100.64.0.5")
    p.add_argument("--ip6-first", action="store_true")
    p.add_argument("--locked", action="store_true")
    p.add_argument("--old-page", action="store_true")
    p.add_argument("--slow", type=float, default=0, help="seconds to think about a pairing request")
    p.add_argument("--drop", type=int, default=0, help="leave this many pairing requests without an answer")
    p.add_argument("--refuse-stream", default="80108b10", help="refuse a stream with this hex reason")
    p.add_argument("--in-use", type=int, default=0, help="say in use this many times first")
    p.add_argument("--hang", action="store_true", help="never answer a session request")
    p.add_argument("--no-search", action="store_true")
    p.add_argument("--no-session", action="store_true")
    return p


if __name__ == "__main__":
    start(parser().parse_args())
    print("stand-in PS5 running", flush=True)
    while True:
        time.sleep(3600)
