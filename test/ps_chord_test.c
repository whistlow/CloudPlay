// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
// OPTIONS + SHARE as the PS button: what the console gets to see.
#include <chiaki/feedbacksender.h>
#include <stdio.h>
#define O CHIAKI_CONTROLLER_BUTTON_OPTIONS
#define S CHIAKI_CONTROLLER_BUTTON_SHARE
#define P CHIAKI_CONTROLLER_BUTTON_PS
static int bad;
typedef struct { int from, to; uint32_t b; } Press;
/** Total ms each button was seen, in 10 ms steps. */
static void run(const char *name, const Press *p, int n, int o, int s, int ps, int presses)
{
	ChiakiPsChord c = { .enabled = true, .hold_ms = 2000 };
	int to = 0, ts = 0, tp = 0, edges = 0; uint32_t prev = 0;
	for(int t = 0; t < 4000; t += 10)
	{
		ChiakiControllerState st; chiaki_controller_state_set_idle(&st);
		for(int i = 0; i < n; i++) if(t >= p[i].from && t < p[i].to) st.buttons |= p[i].b;
		chiaki_ps_chord_apply(&c, &st, 1000 + t);
		to += st.buttons & O ? 10 : 0; ts += st.buttons & S ? 10 : 0; tp += st.buttons & P ? 10 : 0;
		edges += __builtin_popcountll(st.buttons & ~(uint64_t)prev); prev = st.buttons;
	}
	int ok = to == o && ts == s && tp == ps && edges == presses && !chiaki_ps_chord_busy(&c);
	printf("%s %s (options %d, share %d, ps %d, presses %d)\n", ok ? "ok   " : "FAIL ", name, to, ts, tp, edges);
	bad += !ok;
}
#define RUN(name, o, s, ps, e, ...) { Press p[] = { __VA_ARGS__ }; run(name, p, sizeof(p)/sizeof(*p), o, s, ps, e); }
int main(void)
{
	RUN("quick tap of both", 0, 0, 150, 1, {0, 60, O | S})
	RUN("both, one 50 ms late, let go one after the other", 0, 0, 200, 1, {0, 250, S}, {50, 400, O})
	RUN("both held long", 0, 0, 1500, 1, {0, 1500, O | S})
	RUN("options alone", 220, 0, 0, 1, {0, 300, O})
	RUN("share, a very short tap", 0, 60, 0, 1, {0, 40, S})
	RUN("share, then options later", 60, 60, 0, 2, {0, 40, S}, {500, 530, O})
	RUN("two taps of both", 0, 0, 300, 2, {0, 60, O | S}, {500, 560, O | S})
	return bad;
}
