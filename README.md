# RemotePlay5

Play your own jailbroken PS5 on an Android phone or an iPhone, at home and away from home. No PSN account and no
Sony sign-in.

- Finds the PS5 on your home network and pairs with it. The PIN comes from the PS5 by itself.
- Away from home it reaches the PS5 over [Tailscale](https://tailscale.com), or over any address you give it, and
  switches between the two ways on its own.
- Separate picture quality for home and away.
- On-screen controls, and controllers with rumble, motion and DualSense trigger effects.
- Fills both screens of an iPhone Duo.

## What you need

- A jailbroken PS5 with Remote Play enabled, and a user whose account is activated (offline activation will do).
- The [ps5-tailscale](https://github.com/neokuze/ps5-tailscale) payload on it, for the PIN and for playing away from
  home. In Payload Manager: Settings, Manage Sources, Add Source,
  `https://raw.githubusercontent.com/neokuze/ps5-tailscale/main/payloads.json`
- For playing away from home: the Tailscale app on the phone, logged in to the same account, and a PS5 that is on.
  It cannot be woken from outside, and the payload has to be loaded again after every restart.

`RemotePlay5.apk` installs as it is. `RemotePlay5.ipa` is not signed: use a signing service or a sideloading tool.

## Where things are

| | |
| --- | --- |
| `lib/` | The streaming library, in C. `lib/src/rp5_link.c` is new: finding, pairing, home or away |
| `android/` | The Android app. Its own screens are in `com.whistlow.remoteplay5` |
| `ios/` | The iPhone app. `project.yml` makes the Xcode project |
| `test/` | A stand-in PS5, and tests that use it |
| `.github/workflows/remoteplay5.yml` | Builds and tries both apps |

The Android signing key, `android/app/sideload.p12`, is public like everything else here. It is there so that a new
build installs over the old one, and says nothing about who made an APK.

## Credits and license

RemotePlay5 is a changed version of [Pylux](https://github.com/ForWard-Technologies-LLC/Pylux) 2.11.4 (commit
`ca87a49`), changed from December 2026 on. Cloud streaming, PSN, purchases and the desktop apps were taken out, and
the screens and everything about reaching a PS5 without PSN are new. Pylux is based on
[chiaki-ng](https://github.com/streetpea/chiaki-ng), and that on [Chiaki](https://git.sr.ht/~thestr4ng3r/chiaki) by
Florian Märkl. How a jailbroken PS5 makes a PIN and joins Tailscale is the work of
[ps5-tailscale](https://github.com/neokuze/ps5-tailscale) and the projects it credits.

GNU Affero General Public License, version 3 only, with an exception for OpenSSL: see `LICENSES/` and `COPYING`.

Not made or endorsed by Sony Interactive Entertainment. PlayStation and PS5 are its trademarks.
