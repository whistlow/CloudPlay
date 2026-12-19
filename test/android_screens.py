#!/usr/bin/env python3
# SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
"""Walks through the Android app on an emulator with a stand-in PS5 on this computer, and takes pictures.

The emulator sees this computer's 127.0.0.1 as 10.0.2.2, which plays the home network. 100.64.0.5 on lo
plays Tailscale: sudo ip addr add 100.64.0.5/32 dev lo
"""
import os, re, subprocess, sys, time
import xml.etree.ElementTree as ET

OUT = sys.argv[1]
APP = "com.whistlow.remoteplay5"
HERE = os.path.dirname(os.path.abspath(__file__))
os.makedirs(OUT, exist_ok=True)
bad = []


def adb(*a, **k):
    return subprocess.run(["adb", *a], capture_output=True, timeout=60, **k).stdout


def fake(ip, *a):
    return subprocess.Popen([sys.executable, os.path.join(HERE, "fake_ps5.py"), "--ip", ip, "--app", "NBA 2K17", *a])


def shot(name):
    open(os.path.join(OUT, name + ".png"), "wb").write(adb("exec-out", "screencap", "-p"))


def nodes():
    adb("shell", "uiautomator", "dump", "/sdcard/w.xml")
    try:
        return list(ET.fromstring(adb("exec-out", "cat", "/sdcard/w.xml")).iter("node"))
    except ET.ParseError:
        return []


def find(text, wait=20, exact=False):
    end = time.time() + wait
    while time.time() < end:
        for n in nodes():
            for t in (n.get("text") or "", n.get("content-desc") or ""):
                if t == text if exact else text in t:
                    return [int(v) for v in re.findall(r"\d+", n.get("bounds"))]
        time.sleep(0.5)
    return None


def see(text, wait=20):
    ok = find(text, wait) is not None
    print(("ok    " if ok else "FAIL  ") + "sees " + repr(text), flush=True)
    if not ok:
        bad.append(text)
        shot("fail-%d" % len(bad))
        print([n.get("text") for n in nodes() if n.get("text")], flush=True)
    return ok


def tap(text, wait=20):
    b = find(text, wait, exact=True)
    print(("ok    " if b else "FAIL  ") + "taps " + repr(text), flush=True)
    if not b:
        bad.append("tap " + text)
        shot("fail-%d" % len(bad))
        return
    adb("shell", "input", "tap", str((b[0] + b[2]) // 2), str((b[1] + b[3]) // 2))
    time.sleep(1.2)


def back():
    adb("shell", "input", "keyevent", "4")
    time.sleep(1)


away = fake("100.64.0.5")
home = fake("127.0.0.1")
time.sleep(1)
adb("shell", "settings", "put", "global", "window_animation_scale", "0")
adb("logcat", "-c")
adb("shell", "am", "start", "-W", "-n", APP + "/.MainActivity")
see("Add your PS5")
see("PS5-123", 30)
shot("01-find")
# Not by tapping it: the emulator also passes UDP, but not TCP, to this computer at 10.0.2.3.
tap("Or type its address")
adb("shell", "input", "text", "10.0.2.2")
adb("shell", "input", "keyevent", "111")  # puts the keyboard away
time.sleep(1)
tap("Use this address")
see("It doesn't use PSN")
shot("02-pair")
tap("Pair")
see("Ready, on your home network", 30)
see("Set up for 100.64.0.5")
shot("03-home")
tap("Play away from home")
see("Running at 100.64.0.5", 10)
tap("Test")
see("You're set", 15)
shot("04-away")
back()
tap("Settings")
see("Picture at home")
shot("05-settings")
back()
home.kill()  # leaves the house
see("Ready, away from home", 30)
shot("06-ready-away")
tap("Play")
b = find("Got it", 8, exact=True)  # Android explains full screen, once
if b:
    adb("shell", "input", "tap", str((b[0] + b[2]) // 2), str((b[1] + b[3]) // 2))
see("Another device is already streaming", 25)
shot("07-in-use")
away.kill()
away = fake("100.64.0.5", "--hang")
time.sleep(1)
tap("Reconnect")
time.sleep(3)
shot("08-connecting")
see("didn't start a stream", 30)  # this stand-in never answers
tap("Close")
see("Ready, away from home", 20)
tap("Play")
# Reading the screen waits for the spinner to stop, so this one goes by where the button is.
time.sleep(2)
back()
time.sleep(1)
shot("09-stream-bar")
adb("shell", "input", "tap", "2220", "938")  # Disconnect, at 2400x1080
see("Ready, away from home", 20)
away.kill()
see("Can't reach it", 40)
shot("10-lost")
log = adb("logcat", "-d").decode(errors="replace")
for word in ("FATAL EXCEPTION", "Fatal signal", "JNI DETECTED ERROR"):
    if word in log:
        bad.append(word)
        i = log.index(word)
        print(log[max(0, i - 500):i + 4000])
print("\nfailed: %s" % bad if bad else "\nall passed")
sys.exit(bool(bad))
