// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL

#include <chiaki/rp5_link.h>
#include <chiaki/base64.h>
#include <chiaki/discovery.h>
#include <chiaki/regist.h>
#include <chiaki/session.h>
#include <chiaki/thread.h>
#include <chiaki/time.h>

// Per-component headers: the umbrella one has no json-c/ prefix in the mobile builds.
#include <json-c/json_object.h>
#include <json-c/json_tokener.h>

#include <ctype.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef _WIN32

#include <arpa/inet.h>
#include <fcntl.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netdb.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#define SESSION_PORT 9295
#define TAILSCALE_PAGE_PORT 8090
#define TAILSCALE_HEADER "X-PS5-Tailscale: 1\r\n"

#define SEARCH_INTERVAL_MS 350
#define HTTP_MAX (4 * 1024 * 1024)

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0 // Apple has SO_NOSIGPIPE instead, see open_socket()
#endif

static char *json_finish(struct json_object *o)
{
	const char *s = json_object_to_json_string_ext(o, JSON_C_TO_STRING_PLAIN);
	char *r = s ? strdup(s) : NULL;
	json_object_put(o);
	return r;
}

static void json_str(struct json_object *o, const char *key, const char *v)
{
	json_object_object_add(o, key, json_object_new_string(v ? v : ""));
}

CHIAKI_EXPORT void rp5_string_free(char *s)
{
	free(s);
}

CHIAKI_EXPORT const char *rp5_quit_text(int reason)
{
	switch((ChiakiQuitReason)reason)
	{
		case CHIAKI_QUIT_REASON_NONE:
		case CHIAKI_QUIT_REASON_STOPPED:
			return "The stream stopped.";
		case CHIAKI_QUIT_REASON_SESSION_REQUEST_CONNECTION_REFUSED:
			return "Your PS5 refused the connection. It may still be starting up.";
		case CHIAKI_QUIT_REASON_SESSION_REQUEST_RP_IN_USE:
			return "Another device is already streaming from your PS5, or the PS5 hasn't closed the last session yet.";
		case CHIAKI_QUIT_REASON_SESSION_REQUEST_RP_CRASH:
			return "Remote Play crashed on your PS5. Wait a moment, then try again.";
		case CHIAKI_QUIT_REASON_SESSION_REQUEST_RP_VERSION_MISMATCH:
			return "Your PS5 wants another version of Remote Play than this app speaks.";
		case CHIAKI_QUIT_REASON_SESSION_REQUEST_UNKNOWN:
			return "Your PS5 didn't start a stream.";
		case CHIAKI_QUIT_REASON_CTRL_UNKNOWN:
		case CHIAKI_QUIT_REASON_CTRL_CONNECT_FAILED:
		case CHIAKI_QUIT_REASON_CTRL_CONNECTION_REFUSED:
			return "The connection to your PS5 broke.";
		case CHIAKI_QUIT_REASON_STREAM_CONNECTION_UNKNOWN:
			return "The picture couldn't get through. Away from home, that can be a Wi-Fi that blocks UDP: try cellular instead.";
		case CHIAKI_QUIT_REASON_STREAM_CONNECTION_REMOTE_DISCONNECTED:
			return "Your PS5 ended the stream.";
		case CHIAKI_QUIT_REASON_STREAM_CONNECTION_REMOTE_SHUTDOWN:
			return "Your PS5 went into rest mode or was turned off.";
		default:
			return "The stream stopped.";
	}
}

static bool present(const char *s)
{
	return s && *s;
}

static int open_socket(int type)
{
	int fd = socket(AF_INET, type, 0);
	if(fd < 0)
		return -1;
	int flags = fcntl(fd, F_GETFL, 0);
	if(flags < 0 || fcntl(fd, F_SETFL, flags | O_NONBLOCK) < 0)
	{
		close(fd);
		return -1;
	}
#ifdef SO_NOSIGPIPE
	int on = 1;
	setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof(on));
#endif
	return fd;
}

/** IPv4 only, like Remote Play itself. Can block while a name is looked up. */
static bool resolve(const char *host, uint16_t port, struct sockaddr_in *out)
{
	struct addrinfo hints = { 0 };
	struct addrinfo *res = NULL;
	hints.ai_family = AF_INET;
	hints.ai_socktype = SOCK_STREAM;
	if(getaddrinfo(host, NULL, &hints, &res) != 0 || !res)
		return false;
	memcpy(out, res->ai_addr, sizeof(*out));
	out->sin_port = htons(port);
	freeaddrinfo(res);
	return true;
}

// ---------------------------------------------------------------------------
// Discovery answers
// ---------------------------------------------------------------------------

typedef struct found_t
{
	struct sockaddr_in addr;
	ChiakiDiscoveryHostState state;
	char name[64];
	char id[32];
	char type[16];
	char version[16];
	char app[128];
} Found;

static size_t search_packet(char *buf, size_t size)
{
	ChiakiDiscoveryPacket p = { 0 };
	p.cmd = CHIAKI_DISCOVERY_CMD_SRCH;
	p.protocol_version = CHIAKI_DISCOVERY_PROTOCOL_VERSION_PS5;
	int n = chiaki_discovery_packet_fmt(buf, size, &p);
	return n > 0 && (size_t)n < size ? (size_t)n + 1 : 0;
}

static void copy_field(char *out, size_t size, const char *v)
{
	while(*v == ' ')
		v++;
	size_t n = strcspn(v, "\r\n");
	if(n >= size)
		n = size - 1;
	memcpy(out, v, n);
	out[n] = 0;
}

static bool parse_answer(char *buf, Found *f)
{
	int code = 0;
	if(sscanf(buf, "HTTP/1.1 %d", &code) != 1)
		return false;
	f->state = code == 200 ? CHIAKI_DISCOVERY_HOST_STATE_READY
			: code == 620 ? CHIAKI_DISCOVERY_HOST_STATE_STANDBY
			: CHIAKI_DISCOVERY_HOST_STATE_UNKNOWN;
	for(char *line = strchr(buf, '\n'); line; line = strchr(line, '\n'))
	{
		line++;
#define FIELD(key, member) \
		if(!strncasecmp(line, key ":", sizeof(key))) \
		{ \
			copy_field(f->member, sizeof(f->member), line + sizeof(key)); \
			continue; \
		}
		FIELD("host-name", name)
		FIELD("host-id", id)
		FIELD("host-type", type)
		FIELD("system-version", version)
		FIELD("running-app-name", app)
#undef FIELD
	}
	return true;
}

static bool same_id(const char *want, const char *got)
{
	char a[13], b[13];
	const char *src[2] = { want, got };
	char *dst[2] = { a, b };
	for(int i = 0; i < 2; i++)
	{
		size_t n = 0;
		for(const char *c = src[i]; *c && n < 12; c++)
			if(isxdigit((unsigned char)*c))
				dst[i][n++] = (char)tolower((unsigned char)*c);
		dst[i][n] = 0;
	}
	return !strcmp(a, b);
}

static struct json_object *found_json(const Found *f)
{
	struct json_object *o = json_object_new_object();
	char ip[INET_ADDRSTRLEN] = "";
	inet_ntop(AF_INET, &f->addr.sin_addr, ip, sizeof(ip));
	json_str(o, "host", ip);
	json_str(o, "state", chiaki_discovery_host_state_string(f->state));
	json_str(o, "name", f->name);
	json_str(o, "id", f->id);
	json_str(o, "app", f->app);
	json_str(o, "version", f->version);
	json_object_object_add(o, "ps5", json_object_new_boolean(!strcasecmp(f->type, "PS5")));
	return o;
}

// ---------------------------------------------------------------------------
// Home or away
// ---------------------------------------------------------------------------

#define KNOCK_AFTER_MS 800

typedef struct route_t
{
	const char *name;
	const char *host;
	bool usable;
	struct sockaddr_in search;
	int udp; // one each: some NATs mix up the answers of two hosts to the same socket
	int tcp;
	bool knocked;
	bool tcp_open;
	bool answered;
	Found found;
	uint64_t rtt;
} Route;

static void route_open(Route *r)
{
	if(!present(r->host) || !resolve(r->host, CHIAKI_DISCOVERY_PORT_PS5, &r->search))
		return;
	r->udp = open_socket(SOCK_DGRAM);
	if(r->udp < 0)
		return;
	r->usable = true;
	r->found.addr = r->search;
}

/**
 * The search service is not always relayed or forwarded. A console that takes a
 * connection on the Remote Play port can be played on all the same. Only tried when a
 * search went unanswered, to leave that port alone otherwise.
 */
static void route_knock(Route *r)
{
	r->knocked = true;
	struct sockaddr_in a = r->search;
	a.sin_port = htons(SESSION_PORT);
	r->tcp = open_socket(SOCK_STREAM);
	if(r->tcp < 0)
		return;
	if(connect(r->tcp, (struct sockaddr *)&a, sizeof(a)) == 0)
		r->tcp_open = true;
	else if(errno != EINPROGRESS)
	{
		close(r->tcp);
		r->tcp = -1;
	}
}

static char *route_json(const Route *r)
{
	struct json_object *o = found_json(&r->found);
	json_object_object_add(o, "ok", json_object_new_boolean(true));
	json_str(o, "route", r->name);
	// The address as the user gave it: a name keeps working when the address behind it changes.
	json_str(o, "host", r->host);
	if(r->answered)
		json_object_object_add(o, "rtt", json_object_new_int64((int64_t)r->rtt));
	return json_finish(o);
}

CHIAKI_EXPORT char *rp5_find(const char *home, const char *away, const char *host_id, int timeout_ms)
{
	Route routes[2] = { 0 };
	Route *const h = &routes[0], *const a = &routes[1];
	char *result = NULL;
	char packet[128];
	size_t packet_size = search_packet(packet, sizeof(packet));
	h->name = "home";
	h->host = home;
	a->name = "away";
	a->host = away;
	h->tcp = a->tcp = h->udp = a->udp = -1;
	route_open(h);
	route_open(a);

	uint64_t start = chiaki_time_now_monotonic_ms();
	uint64_t end = start + (timeout_ms > 0 ? (uint64_t)timeout_ms : 3000);
	uint64_t next_search = start;
	uint64_t away_at = 0; // when the away address first answered
	while(h->usable || a->usable)
	{
		uint64_t now = chiaki_time_now_monotonic_ms();
		if(h->answered)
			break;
		// Away answered: home gets a moment to answer too, since it is the better route.
		if(a->answered && (!h->usable || now >= away_at + 300))
			break;
		if(now >= end)
			break;
		if(now >= next_search)
		{
			for(int i = 0; i < 2; i++)
				if(routes[i].usable && !routes[i].answered)
					sendto(routes[i].udp, packet, packet_size, 0, (struct sockaddr *)&routes[i].search, sizeof(routes[i].search));
			next_search = now + SEARCH_INTERVAL_MS;
		}

		for(int i = 0; i < 2; i++)
			if(now >= start + KNOCK_AFTER_MS && routes[i].usable && !routes[i].answered && !routes[i].knocked)
				route_knock(&routes[i]);

		struct pollfd fds[4];
		int n = 0;
		for(int i = 0; i < 2; i++)
			if(routes[i].tcp >= 0 && !routes[i].tcp_open)
				fds[n++] = (struct pollfd){ .fd = routes[i].tcp, .events = POLLOUT };
		const int connecting = n;
		for(int i = 0; i < 2; i++)
			if(routes[i].usable && !routes[i].answered)
				fds[n++] = (struct pollfd){ .fd = routes[i].udp, .events = POLLIN };
		int wait = (int)((next_search < end ? next_search : end) - now);
		if(wait > 50)
			wait = 50;
		poll(fds, (nfds_t)n, wait < 1 ? 1 : wait);

		for(int i = 0; i < connecting; i++)
		{
			if(!fds[i].revents)
				continue;
			Route *r = fds[i].fd == h->tcp ? h : a;
			int err = 0;
			socklen_t len = sizeof(err);
			if(getsockopt(r->tcp, SOL_SOCKET, SO_ERROR, &err, &len) == 0 && !err)
				r->tcp_open = true;
			else
			{
				close(r->tcp);
				r->tcp = -1;
			}
		}

		for(int i = 0; i < 2; i++)
		{
			Route *r = &routes[i];
			char buf[1024];
			struct sockaddr_in from = { 0 };
			socklen_t len = sizeof(from);
			ssize_t got;
			while(r->usable && !r->answered
					&& (got = recvfrom(r->udp, buf, sizeof(buf) - 1, 0, (struct sockaddr *)&from, &len)) >= 0)
			{
				buf[got] = 0;
				Found f = { 0 };
				f.addr = from;
				if(r->search.sin_addr.s_addr != from.sin_addr.s_addr || !parse_answer(buf, &f))
					continue;
				if(present(host_id) && f.id[0] && !same_id(host_id, f.id))
				{
					r->usable = false; // some other console
					continue;
				}
				r->found = f;
				r->answered = true;
				r->rtt = chiaki_time_now_monotonic_ms() - start;
				if(r == a)
					away_at = start + r->rtt;
			}
		}
	}

	Route *best = NULL;
	if(h->usable && h->answered)
		best = h;
	else if(a->usable && a->answered)
		best = a;
	else if(a->usable && a->tcp_open && !(h->usable && h->tcp_open))
		best = a;
	else if(h->usable && h->tcp_open)
		best = h;
	if(best)
		result = route_json(best);

	for(int i = 0; i < 2; i++)
	{
		if(routes[i].udp >= 0)
			close(routes[i].udp);
		if(routes[i].tcp >= 0)
			close(routes[i].tcp);
	}
	if(!result)
	{
		struct json_object *o = json_object_new_object();
		json_object_object_add(o, "ok", json_object_new_boolean(false));
		result = json_finish(o);
	}
	return result;
}

CHIAKI_EXPORT void rp5_wake(const char *host, const char *regist_key)
{
	// The key is eight bytes of text, and the text is a hex number. That number is what a console listens for.
	char text[CHIAKI_SESSION_AUTH_SIZE + 1] = { 0 };
	for(size_t i = 0; i < CHIAKI_SESSION_AUTH_SIZE && regist_key[i * 2] && regist_key[i * 2 + 1]; i++)
	{
		unsigned int b;
		if(sscanf(regist_key + i * 2, "%2x", &b) != 1)
			return;
		text[i] = (char)b;
	}
	char *end;
	uint64_t credential = strtoull(text, &end, 16);
	if(!*text || *end || !present(host))
		return;
	ChiakiLog log;
	chiaki_log_init(&log, 0, NULL, NULL);
	chiaki_discovery_wakeup(&log, NULL, host, credential, true);
}

#define SCAN_MAX 16

static bool is_private(uint32_t ip)
{
	return (ip >> 24) == 10 || (ip >> 20) == 0xac1 || (ip >> 16) == 0xc0a8;
}

static void scan_send(int udp, const char *packet, size_t packet_size)
{
	struct sockaddr_in to = { 0 };
	to.sin_family = AF_INET;
	to.sin_port = htons(CHIAKI_DISCOVERY_PORT_PS5);
	to.sin_addr.s_addr = INADDR_BROADCAST;
	sendto(udp, packet, packet_size, 0, (struct sockaddr *)&to, sizeof(to));

	struct ifaddrs *ifs = NULL;
	if(getifaddrs(&ifs) != 0)
		return;
	for(struct ifaddrs *i = ifs; i; i = i->ifa_next)
	{
		if(!i->ifa_addr || !i->ifa_netmask || i->ifa_addr->sa_family != AF_INET)
			continue;
		// No broadcast means a VPN or a mobile connection: there is no local network behind it.
		if(!(i->ifa_flags & IFF_UP) || (i->ifa_flags & IFF_LOOPBACK) || !(i->ifa_flags & IFF_BROADCAST))
			continue;
		uint32_t ip = ntohl(((struct sockaddr_in *)i->ifa_addr)->sin_addr.s_addr);
		uint32_t mask = ntohl(((struct sockaddr_in *)i->ifa_netmask)->sin_addr.s_addr);
		if(!is_private(ip))
			continue;
		to.sin_addr.s_addr = htonl(ip | ~mask);
		sendto(udp, packet, packet_size, 0, (struct sockaddr *)&to, sizeof(to));
		if(mask < 0xffffff00)
			mask = 0xffffff00; // only this device's own /24 of a bigger network
		uint32_t count = 0;
		for(uint32_t host = (ip & mask) + 1; host < (ip | ~mask); host++)
		{
			if(host == ip)
				continue;
			to.sin_addr.s_addr = htonl(host);
			sendto(udp, packet, packet_size, 0, (struct sockaddr *)&to, sizeof(to));
			if(++count % 32 == 0)
				usleep(3000); // a burst of 254 would overrun the queue for unresolved addresses
		}
	}
	freeifaddrs(ifs);
}

CHIAKI_EXPORT char *rp5_scan(int timeout_ms)
{
	struct json_object *list = json_object_new_array();
	Found seen[SCAN_MAX];
	size_t seen_count = 0;
	char packet[128];
	size_t packet_size = search_packet(packet, sizeof(packet));
	int udp = open_socket(SOCK_DGRAM);
	if(udp < 0)
		return json_finish(list);
	int on = 1;
	setsockopt(udp, SOL_SOCKET, SO_BROADCAST, &on, sizeof(on));

	uint64_t start = chiaki_time_now_monotonic_ms();
	uint64_t end = start + (timeout_ms > 0 ? (uint64_t)timeout_ms : 2500);
	uint64_t next_send = start;
	for(;;)
	{
		uint64_t now = chiaki_time_now_monotonic_ms();
		if(now >= end)
			break;
		if(now >= next_send)
		{
			scan_send(udp, packet, packet_size);
			next_send = chiaki_time_now_monotonic_ms() + 900;
		}
		struct pollfd fd = { .fd = udp, .events = POLLIN };
		poll(&fd, 1, 50);
		for(;;)
		{
			char buf[1024];
			Found f = { 0 };
			socklen_t len = sizeof(f.addr);
			ssize_t got = recvfrom(udp, buf, sizeof(buf) - 1, 0, (struct sockaddr *)&f.addr, &len);
			if(got < 0)
				break;
			buf[got] = 0;
			if(!parse_answer(buf, &f))
				continue;
			bool known = false;
			// A console with both a cable and Wi-Fi has two addresses. One is enough.
			for(size_t i = 0; i < seen_count; i++)
				known |= seen[i].addr.sin_addr.s_addr == f.addr.sin_addr.s_addr
					|| (f.id[0] && same_id(seen[i].id, f.id));
			if(known || seen_count >= SCAN_MAX)
				continue;
			seen[seen_count++] = f;
			json_object_array_add(list, found_json(&f));
		}
	}
	close(udp);
	return json_finish(list);
}

// ---------------------------------------------------------------------------
// The Tailscale payload's page
// ---------------------------------------------------------------------------

static bool wait_fd(int fd, short events, uint64_t end)
{
	for(;;)
	{
		uint64_t now = chiaki_time_now_monotonic_ms();
		if(now >= end)
			return false;
		struct pollfd p = { .fd = fd, .events = events };
		int r = poll(&p, 1, (int)(end - now));
		if(r > 0)
			return true;
		if(r < 0 && errno != EINTR)
			return false;
	}
}

/**
 * A plain HTTP/1.0 request, so that the answer is never chunked and ends with the connection.
 * @return the HTTP status, or 0 if there was no usable answer. *body is to be freed.
 */
static int http(const char *host, const char *method, const char *path, int timeout_ms, char **body)
{
	int status = 0;
	char *buf = NULL;
	size_t len = 0, cap = 0;
	struct sockaddr_in addr;
	uint64_t end = chiaki_time_now_monotonic_ms() + (uint64_t)timeout_ms;
	if(body)
		*body = NULL;
	if(!present(host) || !resolve(host, TAILSCALE_PAGE_PORT, &addr))
		return 0;
	int fd = open_socket(SOCK_STREAM);
	if(fd < 0)
		return 0;
	if(connect(fd, (struct sockaddr *)&addr, sizeof(addr)) != 0)
	{
		int err = 0;
		socklen_t el = sizeof(err);
		if(errno != EINPROGRESS || !wait_fd(fd, POLLOUT, end)
				|| getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &el) != 0 || err)
			goto done;
	}

	char req[512];
	int n = snprintf(req, sizeof(req), "%s %s HTTP/1.0\r\nHost: %s:%d\r\n" TAILSCALE_HEADER
			"Content-Length: 0\r\nConnection: close\r\n\r\n", method, path, host, TAILSCALE_PAGE_PORT);
	if(n < 0 || (size_t)n >= sizeof(req))
		goto done;
	for(int off = 0; off < n;)
	{
		ssize_t w = send(fd, req + off, (size_t)(n - off), MSG_NOSIGNAL);
		if(w > 0)
			off += (int)w;
		else if((errno != EAGAIN && errno != EINTR) || !wait_fd(fd, POLLOUT, end))
			goto done;
	}

	for(;;)
	{
		if(cap - len < 4096)
		{
			if(cap >= HTTP_MAX)
				goto done;
			size_t grown = cap ? cap * 2 : 16384;
			char *b = realloc(buf, grown);
			if(!b)
				goto done;
			buf = b;
			cap = grown;
		}
		ssize_t r = recv(fd, buf + len, cap - len - 1, 0);
		if(r > 0)
		{
			len += (size_t)r;
			continue;
		}
		if(r == 0)
			break;
		if((errno != EAGAIN && errno != EINTR) || !wait_fd(fd, POLLIN, end))
			goto done;
	}
	if(!buf)
		goto done;
	buf[len] = 0;
	char *split = strstr(buf, "\r\n\r\n");
	if(!split || sscanf(buf, "HTTP/%*d.%*d %d", &status) != 1)
	{
		status = 0;
		goto done;
	}
	if(body)
		*body = strdup(split + 4);

done:
	close(fd);
	free(buf);
	return status;
}

static const char *get_str(struct json_object *o, const char *key)
{
	struct json_object *v = NULL;
	if(!o || !json_object_object_get_ex(o, key, &v) || !json_object_is_type(v, json_type_string))
		return "";
	return json_object_get_string(v);
}

CHIAKI_EXPORT char *rp5_away_status(const char *host, int timeout_ms)
{
	struct json_object *o = json_object_new_object();
	char *body = NULL;
	int status = http(host, "GET", "/api/status", timeout_ms > 0 ? timeout_ms : 3000, &body);
	struct json_object *in = status == 200 && body ? json_tokener_parse(body) : NULL;
	if(in && !json_object_is_type(in, json_type_object))
	{
		json_object_put(in);
		in = NULL;
	}
	// Something else may be listening on the port: the state is in every answer of the real one.
	bool ok = in && present(get_str(in, "state"));
	json_object_object_add(o, "ok", json_object_new_boolean(ok || status == 401));
	if(ok)
	{
		json_str(o, "state", get_str(in, "state"));
		json_str(o, "name", get_str(in, "dnsName"));
		json_str(o, "login", get_str(in, "authURL"));
		json_str(o, "version", get_str(in, "version"));
		const char *ip = "";
		struct json_object *ips = NULL;
		if(json_object_object_get_ex(in, "ips", &ips) && json_object_is_type(ips, json_type_array))
			for(size_t i = 0; i < json_object_array_length(ips); i++)
			{
				const char *s = json_object_get_string(json_object_array_get_idx(ips, i));
				struct in_addr a;
				if(s && inet_pton(AF_INET, s, &a) == 1)
				{
					ip = s;
					break;
				}
			}
		json_str(o, "ip", ip);
	}
	else if(status == 401)
		json_object_object_add(o, "locked", json_object_new_boolean(true));
	if(in)
		json_object_put(in);
	free(body);
	return json_finish(o);
}

// ---------------------------------------------------------------------------
// Account IDs
// ---------------------------------------------------------------------------

/**
 * The account ID is a 64 bit number. Remote Play wants it as base64 of its little endian bytes,
 * activation tools show it as 16 hex digits, and PSN itself as a decimal number.
 */
static bool account_bytes(const char *s, uint8_t out[CHIAKI_PSN_ACCOUNT_ID_SIZE])
{
	char t[64];
	size_t n = 0;
	for(; s && *s; s++)
	{
		if(isspace((unsigned char)*s))
			continue;
		if(n >= sizeof(t) - 1)
			return false;
		t[n++] = *s;
	}
	t[n] = 0;
	if(!n)
		return false;

	bool prefixed = n > 2 && t[0] == '0' && (t[1] == 'x' || t[1] == 'X');
	const char *digits = prefixed ? t + 2 : t;
	size_t count = strlen(digits);
	bool hex = strspn(digits, "0123456789abcdefABCDEF") == count;
	bool dec = strspn(digits, "0123456789") == count;
	uint64_t v;
	errno = 0;
	if(hex && (prefixed ? count <= 16 : count == 16))
		v = strtoull(digits, NULL, 16);
	else if(dec && count > 16 && count <= 20)
		v = strtoull(digits, NULL, 10);
	else
	{
		uint8_t raw[16];
		size_t raw_size = sizeof(raw);
		if(n != 12 || t[11] != '='
				|| chiaki_base64_decode(t, n, raw, &raw_size) != CHIAKI_ERR_SUCCESS
				|| raw_size != CHIAKI_PSN_ACCOUNT_ID_SIZE)
			return false;
		memcpy(out, raw, CHIAKI_PSN_ACCOUNT_ID_SIZE);
		return true;
	}
	if(errno || !v)
		return false;
	for(int i = 0; i < CHIAKI_PSN_ACCOUNT_ID_SIZE; i++)
		out[i] = (uint8_t)(v >> (8 * i));
	return true;
}

CHIAKI_EXPORT char *rp5_account_base64(const char *account)
{
	uint8_t raw[CHIAKI_PSN_ACCOUNT_ID_SIZE];
	char b64[CHIAKI_PSN_ACCOUNT_ID_SIZE * 2];
	if(!account_bytes(account, raw)
			|| chiaki_base64_encode(raw, sizeof(raw), b64, sizeof(b64)) != CHIAKI_ERR_SUCCESS)
		return strdup("");
	return strdup(b64);
}

// ---------------------------------------------------------------------------
// Pairing
// ---------------------------------------------------------------------------

struct rp5_pair_t
{
	char *host;
	char *pin;
	char *account;
	bool asked_console; // the PIN came from the console's page, not the user

	ChiakiThread thread;
	ChiakiMutex mutex;
	ChiakiCond cond;
	bool stop;

	const char *step;
	const char *error;
	char detail[256];
	ChiakiRegisteredHost result;

	bool regist_over;
	bool regist_ok;
	ChiakiLog log;
	char last_error[200];
	uint32_t reason;
};

static void pair_set(Rp5Pair *p, const char *step, const char *error, const char *detail)
{
	chiaki_mutex_lock(&p->mutex);
	p->step = step;
	p->error = error;
	snprintf(p->detail, sizeof(p->detail), "%s", detail ? detail : "");
	chiaki_mutex_unlock(&p->mutex);
}

/** @return false if the pairing was stopped */
static bool pair_sleep(Rp5Pair *p, uint64_t ms)
{
	chiaki_mutex_lock(&p->mutex);
	if(!p->stop)
		chiaki_cond_timedwait(&p->cond, &p->mutex, ms);
	bool go = !p->stop;
	chiaki_mutex_unlock(&p->mutex);
	return go;
}

static void pair_log(ChiakiLogLevel level, const char *msg, void *user)
{
	Rp5Pair *p = user;
	const char *hex = strstr(msg, "0x8");
	chiaki_mutex_lock(&p->mutex);
	// "eventually failed" only sums up the message before it.
	if(level == CHIAKI_LOG_ERROR && !strstr(msg, "eventually failed"))
		snprintf(p->last_error, sizeof(p->last_error), "%s", msg);
	if(hex && strstr(msg, "eason"))
		p->reason = (uint32_t)strtoul(hex, NULL, 16);
	chiaki_mutex_unlock(&p->mutex);
}

static void pair_regist_cb(ChiakiRegistEvent *event, void *user)
{
	Rp5Pair *p = user;
	chiaki_mutex_lock(&p->mutex);
	p->regist_over = true;
	if(event->type == CHIAKI_REGIST_EVENT_TYPE_FINISHED_SUCCESS && event->registered_host)
	{
		p->regist_ok = true;
		p->result = *event->registered_host;
	}
	chiaki_cond_signal(&p->cond);
	chiaki_mutex_unlock(&p->mutex);
}

/** The console page's own words about a failed pairing, as one of our codes. */
static const char *console_error(const char *msg)
{
	if(strstr(msg, "PSN-activated") || strstr(msg, "activated account"))
		return "not-activated";
	if(strstr(msg, "too many paired"))
		return "device-limit";
	if(strstr(msg, "another account"))
		return "account";
	if(strstr(msg, "wrong PIN") || strstr(msg, "expired"))
		return "pin";
	if(strstr(msg, "ELF loader"))
		return "no-loader";
	return NULL;
}

/** Have the Tailscale payload make a PIN. */
static bool pair_ask_console(Rp5Pair *p)
{
	char *body = NULL;
	int status = http(p->host, "POST", "/api/rp/pair", 8000, &body);
	const char *path = "/api/rp/status";
	for(int tries = 0;; tries++)
	{
		if(status != 200)
		{
			pair_set(p, "failed", status == 401 ? "page-locked" : status == 404 ? "page-old" : "no-page", NULL);
			free(body);
			return false;
		}
		p->asked_console = true;
		struct json_object *o = body ? json_tokener_parse(body) : NULL;
		free(body);
		body = NULL;
		const char *state = get_str(o, "state");
		if(!strcmp(state, "failed"))
		{
			const char *msg = get_str(o, "error");
			const char *code = console_error(msg);
			pair_set(p, "failed", code ? code : "console", msg);
			json_object_put(o);
			return false;
		}
		if(!strcmp(state, "waiting") && present(get_str(o, "pin")))
		{
			free(p->pin);
			free(p->account);
			p->pin = strdup(get_str(o, "pin"));
			p->account = strdup(get_str(o, "accountId"));
			json_object_put(o);
			return p->pin && p->account;
		}
		if(o)
			json_object_put(o);
		if(tries >= 60)
		{
			pair_set(p, "failed", "console-timeout", NULL);
			return false;
		}
		if(!pair_sleep(p, 500))
			return false;
		status = http(p->host, "GET", path, 5000, &body);
	}
}

static void *pair_thread(void *user)
{
	Rp5Pair *p = user;
	if(!present(p->pin) && !present(p->account) && !pair_ask_console(p))
		goto done;

	uint32_t pin = 0;
	int digits = 0;
	for(const char *c = p->pin ? p->pin : ""; *c; c++)
		if(isdigit((unsigned char)*c))
		{
			pin = pin * 10 + (uint32_t)(*c - '0');
			digits++;
		}
	if(digits != 8)
	{
		pair_set(p, "failed", "pin-format", NULL);
		goto done;
	}
	ChiakiRegistInfo info = { 0 };
	if(!account_bytes(p->account, info.psn_account_id))
	{
		pair_set(p, "failed", "account-format", NULL);
		goto done;
	}
	info.target = CHIAKI_TARGET_PS5_1;
	info.host = p->host;
	info.pin = pin;

	pair_set(p, "register", NULL, NULL);
	bool over;
	// An attempt that the console did not refuse, but that got lost on the way, does not use up the PIN.
	for(int attempt = 0;; attempt++)
	{
		ChiakiRegist regist;
		p->regist_over = false;
		if(chiaki_regist_start(&regist, &p->log, &info, pair_regist_cb, p) != CHIAKI_ERR_SUCCESS)
		{
			pair_set(p, "failed", "unknown", "could not start");
			goto done;
		}
		chiaki_mutex_lock(&p->mutex);
		while(!p->regist_over && !p->stop)
			chiaki_cond_wait(&p->cond, &p->mutex);
		over = p->regist_over;
		chiaki_mutex_unlock(&p->mutex);
		if(!over)
			chiaki_regist_stop(&regist);
		chiaki_regist_fini(&regist);
		if(!over || p->regist_ok || p->reason || attempt || !pair_sleep(p, 1000))
			break;
	}

	if(p->regist_ok)
	{
		// Let the console finish with the PIN before the page is told to drop it.
		if(p->asked_console)
			for(int i = 0; i < 6; i++)
			{
				char *body = NULL;
				int status = http(p->host, "GET", "/api/rp/status", 2000, &body);
				bool waiting = status == 200 && body && strstr(body, "\"waiting\"");
				free(body);
				if(!waiting || !pair_sleep(p, 500))
					break;
			}
		pair_set(p, "done", NULL, NULL);
		goto done;
	}
	if(!over)
		goto done;

	const char *code = NULL;
	char detail[200];
	chiaki_mutex_lock(&p->mutex);
	snprintf(detail, sizeof(detail), "%s", p->last_error);
	uint32_t reason = p->reason;
	chiaki_mutex_unlock(&p->mutex);
	if(p->asked_console)
	{
		// The console knows better than we do why it refused.
		char *body = NULL;
		if(http(p->host, "GET", "/api/rp/status", 3000, &body) == 200 && body)
		{
			struct json_object *o = json_tokener_parse(body);
			if(!strcmp(get_str(o, "state"), "failed"))
				code = console_error(get_str(o, "error"));
			if(o)
				json_object_put(o);
		}
		free(body);
	}
	if(!code)
		code = reason == CHIAKI_RP_APPLICATION_REASON_INVALID_PSN_ID ? "account"
			: reason == CHIAKI_RP_APPLICATION_REASON_REGIST_FAILED ? "pin"
			: strstr(detail, "search") || strstr(detail, "response") || strstr(detail, "connect") ? "no-answer"
			: "refused";
	if(reason)
		snprintf(detail, sizeof(detail), "0x%08x", reason);
	pair_set(p, "failed", code, detail);

done:
	if(p->asked_console && strcmp(p->step, "done"))
		http(p->host, "POST", "/api/rp/cancel", 2000, NULL);
	return NULL;
}

CHIAKI_EXPORT Rp5Pair *rp5_pair_start(const char *host, const char *pin, const char *account)
{
	Rp5Pair *p = calloc(1, sizeof(*p));
	if(!p)
		return NULL;
	p->host = strdup(host ? host : "");
	p->pin = strdup(pin ? pin : "");
	p->account = strdup(account ? account : "");
	p->step = present(pin) || present(account) ? "register" : "pin";
	chiaki_log_init(&p->log, CHIAKI_LOG_MASK_QUIET, pair_log, p);
	chiaki_mutex_init(&p->mutex, false);
	chiaki_cond_init(&p->cond);
	if(!p->host || !p->pin || !p->account
			|| chiaki_thread_create(&p->thread, pair_thread, p) != CHIAKI_ERR_SUCCESS)
	{
		chiaki_cond_fini(&p->cond);
		chiaki_mutex_fini(&p->mutex);
		free(p->host);
		free(p->pin);
		free(p->account);
		free(p);
		return NULL;
	}
	return p;
}

static void json_hex(struct json_object *o, const char *key, const void *data, size_t size)
{
	char hex[65];
	for(size_t i = 0; i < size && i < 32; i++)
		snprintf(hex + i * 2, 3, "%02x", ((const uint8_t *)data)[i]);
	json_str(o, key, hex);
}

CHIAKI_EXPORT char *rp5_pair_poll(Rp5Pair *p)
{
	struct json_object *o = json_object_new_object();
	chiaki_mutex_lock(&p->mutex);
	json_str(o, "step", p->step);
	if(p->error)
	{
		json_str(o, "error", p->error);
		json_str(o, "detail", p->detail);
	}
	if(!strcmp(p->step, "done"))
	{
		const ChiakiRegisteredHost *h = &p->result;
		char name[sizeof(h->server_nickname) + 1] = { 0 };
		memcpy(name, h->server_nickname, sizeof(h->server_nickname));
		json_object_object_add(o, "target", json_object_new_int((int)h->target));
		json_hex(o, "mac", h->server_mac, sizeof(h->server_mac));
		json_str(o, "name", name);
		json_hex(o, "regist_key", h->rp_regist_key, sizeof(h->rp_regist_key));
		json_object_object_add(o, "key_type", json_object_new_int64(h->rp_key_type));
		json_hex(o, "rp_key", h->rp_key, sizeof(h->rp_key));
	}
	chiaki_mutex_unlock(&p->mutex);
	return json_finish(o);
}

CHIAKI_EXPORT void rp5_pair_free(Rp5Pair *p)
{
	if(!p)
		return;
	chiaki_mutex_lock(&p->mutex);
	p->stop = true;
	chiaki_cond_signal(&p->cond);
	chiaki_mutex_unlock(&p->mutex);
	chiaki_thread_join(&p->thread, NULL);
	chiaki_cond_fini(&p->cond);
	chiaki_mutex_fini(&p->mutex);
	free(p->host);
	free(p->pin);
	free(p->account);
	free(p);
}

#endif // !_WIN32
