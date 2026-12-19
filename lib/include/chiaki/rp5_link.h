// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
//
// RemotePlay5: finding, pairing with and reaching one PS5, at home or away.
//
// Everything here works without PSN. Functions that return char * return JSON
// that the caller frees with rp5_string_free(). The blocking ones must not be
// called on a UI thread.

#ifndef CHIAKI_RP5_LINK_H
#define CHIAKI_RP5_LINK_H

#include "common.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * Work out how to reach the console right now: on the home network, or at its
 * away address (a Tailscale address or name, or any other address the user set up).
 *
 * @param home    address on the home network, may be NULL or ""
 * @param away    address used away from home, may be NULL or ""
 * @param host_id the console's MAC as 12 hex digits, may be NULL or "". An answer from
 *                another console is ignored, so a PS5 with the same address on some
 *                other network is never mistaken for this one.
 * @return {"ok":true,"route":"home|away","host":"...","state":"ready|standby|unknown",
 *          "name":"...","id":"...","app":"...","rtt":12} or {"ok":false}
 */
CHIAKI_EXPORT char *rp5_find(const char *home, const char *away, const char *host_id, int timeout_ms);

/**
 * Ask a console in rest mode to wake up. Ask again until it is ready.
 * @param regist_key "regist_key" from pairing, as hex
 */
CHIAKI_EXPORT void rp5_wake(const char *host, const char *regist_key);

/**
 * Look for consoles on the networks this device is directly connected to.
 * Asks every address one by one as well as by broadcast, because iOS only lets
 * apps with a special entitlement broadcast.
 *
 * @return [{"host":"...","state":"...","name":"...","id":"...","ps5":true,"version":"..."}]
 */
CHIAKI_EXPORT char *rp5_scan(int timeout_ms);

/**
 * Ask the Tailscale payload on the console (ps5-tailscale, port 8090) how it is doing.
 *
 * @return {"ok":true,"state":"Running|NeedsLogin|...","ip":"100.x.y.z","name":"...",
 *          "login":"https://...","version":"..."}, {"ok":true,"locked":true} if its page
 *         has a password, or {"ok":false} if it is not running
 */
CHIAKI_EXPORT char *rp5_away_status(const char *host, int timeout_ms);

typedef struct rp5_pair_t Rp5Pair;

/**
 * Pair with a console. With pin and account set, uses those. With both empty, asks the
 * Tailscale payload on the console for a PIN and the account ID first.
 *
 * @param account base64, or the 16 hex digits that activation tools show, or decimal
 * @return handle to pass to rp5_pair_poll() and rp5_pair_free(), NULL only if out of memory
 */
CHIAKI_EXPORT Rp5Pair *rp5_pair_start(const char *host, const char *pin, const char *account);

/**
 * @return {"step":"pin|register|done|failed"}, plus "error" (a code, see rp5_link.c) and
 *         "detail" when failed, or when done:
 *         "target":1000100,"mac":"12 hex","name":"...","regist_key":"32 hex",
 *         "key_type":2,"rp_key":"32 hex"
 */
CHIAKI_EXPORT char *rp5_pair_poll(Rp5Pair *pair);

/** Stops the pairing if it is still running. May take a moment. */
CHIAKI_EXPORT void rp5_pair_free(Rp5Pair *pair);

/**
 * Turn an account ID in any of the accepted forms into base64.
 * @return "" if it is not a valid account ID
 */
CHIAKI_EXPORT char *rp5_account_base64(const char *account);

/** Why a stream ended, in words for the user. Not to be freed. @param reason ChiakiQuitReason */
CHIAKI_EXPORT const char *rp5_quit_text(int reason);

CHIAKI_EXPORT void rp5_string_free(char *s);

#ifdef __cplusplus
}
#endif

#endif // CHIAKI_RP5_LINK_H
