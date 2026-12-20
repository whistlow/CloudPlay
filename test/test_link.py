#!/usr/bin/env python3
# SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
"""Tests of finding, pairing and home/away switching against the stand-in PS5 (Linux only)."""
import json, subprocess, sys, time
import fake_ps5

CLI = sys.argv[1]
failed = []
n = [10]


def ps5(*args, ip=None):
    if ip is None:
        n[0] += 1
        ip = "127.0.1.%d" % n[0]
    fake_ps5.start(fake_ps5.parser().parse_args(["--ip", ip, *args]))
    time.sleep(0.05)
    return ip


def run(*args):
    t = time.time()
    r = subprocess.run([CLI, *args], capture_output=True, text=True, timeout=90)
    if r.returncode or r.stderr:
        print(r.stderr[-3000:])
        failed.append("crash or memory error: " + " ".join(args))
    try:
        return json.loads(r.stdout), time.time() - t
    except ValueError:
        return r.stdout.strip(), time.time() - t


def check(name, ok, got):
    print(("ok    " if ok else "FAIL  ") + name + ("" if ok else "   got %r" % (got,)))
    if not ok:
        failed.append(name)


GONE = "127.0.9.9"
MAC = "aabbccddeeff"
KEY = "1a2b3c4d5e6f7a8b"

# Finding it
home, away = ps5("--app", "NBA 2K17"), ps5()
r, t = run("find", home, away, MAC)
check("home is used when both answer", r["ok"] and r["route"] == "home" and r["host"] == home and r["app"] == "NBA 2K17", r)
check("home is found quickly", t < 0.5, t)
r, t = run("find", GONE, away, MAC)
check("away is used when home is silent", r["ok"] and r["route"] == "away" and r["host"] == away, r)
check("away is found quickly", t < 0.9, t)
r, t = run("find", "", away, MAC)
check("away works without a home address", r["ok"] and r["route"] == "away", r)
r, t = run("find", home, "", "AA:BB:CC:DD:EE:FF")
check("home works without an away address, MAC in another form", r["ok"] and r["route"] == "home", r)
other = ps5("--mac", "112233445566")
r, t = run("find", other, away, MAC)
check("another PS5 at the home address is not mistaken for ours", r["ok"] and r["route"] == "away", r)
r, t = run("find", other, "", MAC)
check("another PS5 alone is not accepted", not r["ok"], r)
quiet = ps5("--no-search")
r, t = run("find", GONE, quiet, MAC)
check("away is used when only the Remote Play port answers", r["ok"] and r["route"] == "away" and r["state"] == "unknown", r)
r, t = run("find", GONE, "127.0.9.8", MAC)
check("nothing found", r == {"ok": False}, r)
check("gives up on time", 1.4 < t < 2.2, t)
r, t = run("find", "no such name", "localhost.invalid", MAC)
check("unknown names", r == {"ok": False}, r)
r, t = run("find", ps5("--state", "standby"), "", MAC)
check("rest mode is reported", r["ok"] and r["state"] == "standby", r)
key = b"1a2b3c4d".hex() + "00" * 8
r, t = run("wake", ps5("--state", "standby"), key)
check("waking it", r["state"] == "ready", r)
r, t = run("wake", ps5("--state", "standby"), b"1a2b3c4e".hex() + "00" * 8)
check("the wrong key does not wake it", r["state"] == "standby", r)
for bad in ("", "zz", "1", "00" * 16, "31" * 40):
    r, t = run("wake", ps5("--state", "standby"), bad)
    check("bad wake key %r" % bad[:8], r["state"] == "standby", r)

# Tailscale page
r, t = run("status", home)
check("Tailscale running", r["ok"] and r["state"] == "Running" and r["ip"] == "100.64.0.5" and r["name"] == "ps5.tail1234.ts.net", r)
r, t = run("status", ps5("--ip6-first"))
check("the IPv4 address is picked", r["ip"] == "100.64.0.5", r)
r, t = run("status", ps5("--ts", "NeedsLogin"))
check("Tailscale login link", r["ok"] and r["login"].startswith("https://login.tailscale.com/") and r["ip"] == "", r)
r, t = run("status", ps5("--locked"))
check("page with a password", r == {"ok": True, "locked": True}, r)
r, t = run("status", ps5("--ts", "none"))
check("Tailscale not running", r == {"ok": False}, r)

# Account IDs
b64 = fake_ps5.parser().get_default("account")
for form in (KEY, KEY.upper(), "0x" + KEY, b64, " " + b64 + "\n", str(int(KEY, 16)), "1a2b3c4d 5e6f7a8b"):
    r, t = run("account", form)
    check("account ID as %r" % form, r == b64, r)
for bad in ("", "0", "hello", "0x", "0000000000000000", "1a2b3c4d5e6f7a8", "99999999999999999999", "AAAA", "x" * 100):
    r, t = run("account", bad)
    check("bad account ID %r" % bad[:20], r == "", r)

# Pairing
GOOD = {"step": "done", "target": 1000100, "mac": MAC, "name": "PS5-123",
        "regist_key": b"1a2b3c4d".hex() + "00" * 8, "key_type": 2, "rp_key": bytes(range(16)).hex()}
r, t = run("pair", ps5(), "", "")
check("pairing with a PIN from the console", r == GOOD, r)
check("pairing is quick", t < 4, t)
r, t = run("pair", ps5("--ts", "none"), "0123 4567", KEY)
check("pairing with a typed PIN and a hex account ID", r == GOOD, r)
r, t = run("pair", ps5("--slow", "5"))
check("pairing with a slow console", r == GOOD, r)
r, t = run("pair", ps5("--drop", "1"))
check("pairing again by itself when an answer gets lost", r == GOOD, r)


def pair_fails(name, code, ip, pin="", account="", detail=None):
    r, t = run("pair", ip, pin, account)
    check(name, r.get("step") == "failed" and r.get("error") == code and detail in (None, r.get("detail")), r)


pair_fails("wrong typed PIN", "pin", ps5("--ts", "none"), "76543210", KEY)
pair_fails("wrong typed account", "account", ps5("--ts", "none"), "01234567", "1111111111111112")
pair_fails("wrong PIN from the page", "pin", ps5("--page-pin", "99999999"))
pair_fails("PIN too short", "pin-format", home, "1234", KEY)
pair_fails("bad account", "account-format", home, "01234567", "nope")
pair_fails("no account activated", "not-activated", ps5("--pair-error", "no signed-in user with a PSN-activated account"))
pair_fails("too many devices", "device-limit", ps5("--pair-error", "too many paired devices; remove one in Settings > System > Remote Play"))
pair_fails("no ELF loader", "no-loader", ps5("--pair-error", "no ELF loader to run the pairing helper: refused"))
pair_fails("some other console error", "console", ps5("--pair-error", "sceRemoteplayInitialize failed: 0x80FC0001"))
pair_fails("page with a password", "page-locked", ps5("--locked"))
pair_fails("page too old to pair", "page-old", ps5("--old-page"))
pair_fails("no page at all", "no-page", ps5("--ts", "none"))
pair_fails("Remote Play not answering", "no-answer", ps5("--no-session", "--ts", "none"), "01234567", KEY)
pair_fails("answers keep getting lost", "no-answer", ps5("--drop", "9"))
pair_fails("refused for another reason", "refused", ps5("--refuse", "80108b11"), detail="0x80108b11")
for ms in ("50", "300", "900"):
    r, t = run("pair", ps5("--no-session"), "", "", ms)
    check("stopping a pairing after %s ms" % ms, t < 4, (r, t))

# Why a stream didn't start
for name, want, args in (("switch off for this user", "Remote Play is off for this PS5 user", ["--refuse-stream", "80108b12"]),
                         ("pairing gone", "pair again", ["--refuse-stream", "80108b09"]),
                         ("another user", "isn't the one you paired with", ["--refuse-stream", "80108b02"]),
                         ("code we don't know", "It refused with code 80108b7f (HTTP 403)", ["--refuse-stream", "80108b7f"]),
                         ("in use", "Another device is already streaming", []),
                         ("silent", "gave no answer", ["--hang"])):
    r, t = run("play", ps5(*args))
    check("stream refused: " + name, want in str(r), r)
r, t = run("play", ps5("--in-use", "3", "--refuse-stream", "80108b7f"))
check("keeps trying while the last session closes", "80108b7f" in str(r) and 4 < t < 9, (r, t))
r, t = run("play", "127.0.9.9")
check("stream refused: nobody there", "refused the connection" in str(r), r)

print("\n%d failed" % len(failed) if failed else "\nall passed")
sys.exit(bool(failed))
