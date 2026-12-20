// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
// Command line front for lib/src/rp5_link.c, used by test_link.py.
#include <chiaki/common.h>
#include <chiaki/rp5_link.h>
#include <chiaki/session.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static int out(char *s)
{
	printf("%s\n", s);
	fflush(stdout);
	rp5_string_free(s);
	return 0;
}

static void session_event(ChiakiEvent *event, void *user)
{
	(void)user;
	if(event->type == CHIAKI_EVENT_QUIT)
		printf("%s|%s\n", rp5_quit_text(event->quit.reason), event->quit.reason_str ? event->quit.reason_str : "");
}

static int play(const char *host)
{
	ChiakiLog log;
	chiaki_log_init(&log, 0, NULL, NULL);
	ChiakiConnectInfo info = { 0 };
	info.ps5 = true;
	info.host = host;
	memcpy(info.regist_key, "1a2b3c4d", 8);
	chiaki_connect_video_profile_preset(&info.video_profile, CHIAKI_VIDEO_RESOLUTION_PRESET_720p, CHIAKI_VIDEO_FPS_PRESET_60);
	ChiakiSession *s = malloc(sizeof(*s));
	if(chiaki_session_init(s, &info, &log) != CHIAKI_ERR_SUCCESS)
		return 3;
	chiaki_session_set_event_cb(s, session_event, NULL);
	chiaki_session_start(s);
	chiaki_session_join(s);
	chiaki_session_fini(s);
	free(s);
	return 0;
}

int main(int argc, char **argv)
{
	if(chiaki_lib_init() != CHIAKI_ERR_SUCCESS || argc < 2)
		return 2;
	const char *a[4] = { 0 };
	for(int i = 2; i < argc && i < 6; i++)
		a[i - 2] = argv[i];
	if(!strcmp(argv[1], "find"))
		return out(rp5_find(a[0], a[1], a[2], a[3] ? atoi(a[3]) : 1500));
	if(!strcmp(argv[1], "scan"))
		return out(rp5_scan(a[0] ? atoi(a[0]) : 1500));
	if(!strcmp(argv[1], "status"))
		return out(rp5_away_status(a[0], 1500));
	if(!strcmp(argv[1], "wake"))
	{
		rp5_wake(a[0], a[1]);
		return out(rp5_find(a[0], "", "", 1500));
	}
	if(!strcmp(argv[1], "play"))
		return play(a[0]);
	if(!strcmp(argv[1], "account"))
		return out(rp5_account_base64(a[0]));
	if(!strcmp(argv[1], "pair"))
	{
		Rp5Pair *p = rp5_pair_start(a[0], a[1], a[2]);
		int stop_after = a[3] ? atoi(a[3]) : 0; // ms, to test stopping halfway
		for(int ms = 0;; ms += 50)
		{
			char *s = rp5_pair_poll(p);
			bool over = strstr(s, "\"done\"") || strstr(s, "\"failed\"");
			if(over || (stop_after && ms >= stop_after))
			{
				out(s);
				break;
			}
			rp5_string_free(s);
			usleep(50000);
		}
		rp5_pair_free(p);
		return 0;
	}
	return 2;
}
