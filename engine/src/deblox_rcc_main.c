/*
 * engine/src/deblox_rcc_main.c - Standalone Deblox RCC CLI and health server.
 *
 * Links the real Deblox engine static library (Luau VM + Roblox API surface,
 * deterministic 3D physics, RCC place XML loader, AOI grid, and character motion).
 */
#include "luau_roblox_api.h"
#include "luau_vm.h"
#include "physics.h"
#include "rcc_motion.h"
#include "rcc_place_xml.h"
#include "rcc_rooms.h"
#include "rcc_rooms_aoi.h"

#include <errno.h>
#include <math.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
#include <winsock2.h>
#include <ws2tcpip.h>
typedef SOCKET rcc_sock_t;
#define RCC_INVALID_SOCK INVALID_SOCKET
#define rcc_close_sock(s) closesocket(s)
#elif defined(__EMSCRIPTEN__)
#define RCC_NO_SOCKET_SERVER 1
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
typedef int rcc_sock_t;
#define RCC_INVALID_SOCK (-1)
#define rcc_close_sock(s) close(s)
#endif

#define DEBLOX_RCC_VERSION "0.1.0"
#define DEBLOX_DEFAULT_BACKEND_MODE "serverless"
#define DEBLOX_DEFAULT_WISP_RELAY "https://anura.pro/"
#define DEBLOX_DEFAULT_PORT 8080

#ifndef DEBLOX_TARGET_NAME
#define DEBLOX_TARGET_NAME "unknown"
#endif

/*
 * Standalone hw_rcc_place_free() matching engine/apps/rcc_rooms.c so rcc_place_xml.c
 * links without pulling in the full holyWisp HTTP/WebSocket room module.
 */
void hw_rcc_place_free(hw_rcc_place *p) {
	if (!p) {
		return;
	}
	for (size_t i = 0; i < p->class_count; i++) {
		free(p->classes[i].name);
	}
	for (size_t i = 0; i < p->instance_count; i++) {
		for (size_t k = 0; k < p->instances[i].prop_count; k++) {
			free(p->instances[i].props[k].name);
			free(p->instances[i].props[k].raw);
		}
		free(p->instances[i].props);
	}
	for (size_t i = 0; i < p->shared_string_count; i++) {
		free(p->shared_strings[i]);
	}
	free(p->shared_strings);
	free(p->shared_string_lens);
	free(p->classes);
	free(p->instances);
	memset(p, 0, sizeof(*p));
}

typedef struct deblox_rcc_opts {
	int show_version;
	int show_help;
	int self_test;
	int port;
	const char *backend_mode;
	const char *wisp_relay;
	const char *backend_url;
} deblox_rcc_opts;

static volatile sig_atomic_t g_stop_requested = 0;

static void on_signal(int sig) {
	(void)sig;
	g_stop_requested = 1;
}

static void print_usage(FILE *out) {
	fprintf(out,
	        "Usage: deblox-rcc [options]\n"
	        "  --version                      Print version, target, and default backend mode\n"
	        "  --backend-mode=serverless|custom  Backend mode (default: %s)\n"
	        "  --wisp-relay=<url>             Wisp relay URL (default: %s)\n"
	        "  --backend-url=<url>            Optional custom backend URL (e.g. https://roblox.in.net)\n"
	        "  --port=<n>                     HTTP health listener port (default: %d)\n"
	        "  --self-test                    Run real engine subsystem checks and exit\n"
	        "  --help                         Show this help text\n",
	        DEBLOX_DEFAULT_BACKEND_MODE, DEBLOX_DEFAULT_WISP_RELAY, DEBLOX_DEFAULT_PORT);
}

static int parse_args(int argc, char **argv, deblox_rcc_opts *opts) {
	memset(opts, 0, sizeof(*opts));
	opts->port = DEBLOX_DEFAULT_PORT;
	opts->backend_mode = DEBLOX_DEFAULT_BACKEND_MODE;
	opts->wisp_relay = DEBLOX_DEFAULT_WISP_RELAY;
	opts->backend_url = "";

	for (int i = 1; i < argc; i++) {
		const char *arg = argv[i];
		if (strcmp(arg, "--version") == 0) {
			opts->show_version = 1;
		} else if (strcmp(arg, "--help") == 0 || strcmp(arg, "-h") == 0) {
			opts->show_help = 1;
		} else if (strcmp(arg, "--self-test") == 0) {
			opts->self_test = 1;
		} else if (strncmp(arg, "--backend-mode=", 15) == 0) {
			const char *mode = arg + 15;
			if (strcmp(mode, "serverless") != 0 && strcmp(mode, "custom") != 0) {
				fprintf(stderr, "error: invalid --backend-mode=%s (expected serverless or custom)\n", mode);
				return -1;
			}
			opts->backend_mode = mode;
		} else if (strncmp(arg, "--wisp-relay=", 13) == 0) {
			opts->wisp_relay = arg + 13;
		} else if (strncmp(arg, "--backend-url=", 14) == 0) {
			opts->backend_url = arg + 14;
		} else if (strncmp(arg, "--port=", 7) == 0) {
			char *end = NULL;
			long p = strtol(arg + 7, &end, 10);
			if (!end || *end != '\0' || p < 1 || p > 65535) {
				fprintf(stderr, "error: invalid --port=%s (expected 1..65535)\n", arg + 7);
				return -1;
			}
			opts->port = (int)p;
		} else {
			fprintf(stderr, "error: unknown option: %s\n", arg);
			return -1;
		}
	}
	return 0;
}

typedef struct print_capture {
	char buf[256];
	size_t len;
} print_capture;

static void capture_print(void *ctx, int is_warn, const char *msg) {
	print_capture *cap = (print_capture *)ctx;
	(void)is_warn;
	if (!cap || !msg) {
		return;
	}
	size_t n = strlen(msg);
	if (cap->len + n + 1 >= sizeof(cap->buf)) {
		return;
	}
	if (cap->len > 0) {
		cap->buf[cap->len++] = '\n';
	}
	memcpy(cap->buf + cap->len, msg, n);
	cap->len += n;
	cap->buf[cap->len] = '\0';
}

static int test_luau_vm(void) {
	print_capture cap;
	memset(&cap, 0, sizeof(cap));

	hw_luau_config cfg;
	memset(&cfg, 0, sizeof(cfg));
	cfg.step_budget = 100000u;
	cfg.mem_limit = 4u * 1024u * 1024u;
	cfg.rng_seed = 42u;
	cfg.print_cb = capture_print;
	cfg.print_ctx = &cap;

	hw_luau_vm *vm = hw_luau_vm_new(&cfg);
	if (!vm) {
		printf("FAIL luau_vm: hw_luau_vm_new returned NULL\n");
		return 1;
	}

	if (hw_luau_roblox_register(vm) != 0) {
		printf("FAIL luau_vm: hw_luau_roblox_register failed\n");
		hw_luau_vm_free(vm);
		return 1;
	}

	const char *script =
		"local p = Instance.new('Part')\n"
		"p.Name = 'SelfTestPart'\n"
		"p.Parent = workspace\n"
		"local sum = 0\n"
		"for i = 1, 10 do sum = sum + i end\n"
		"print(p.Name .. ':' .. tostring(sum))\n";

	hw_luau_err rc = hw_luau_vm_exec(vm, script, strlen(script));
	if (rc != HW_LUAU_OK) {
		printf("FAIL luau_vm: exec error %d (%s)\n", (int)rc, hw_luau_vm_last_error(vm));
		hw_luau_vm_free(vm);
		return 1;
	}

	if (strcmp(cap.buf, "SelfTestPart:55") != 0) {
		printf("FAIL luau_vm: unexpected output '%s'\n", cap.buf);
		hw_luau_vm_free(vm);
		return 1;
	}

	hw_luau_val ws = hw_luau_roblox_workspace(vm);
	hw_luau_val found = hw_luau_roblox_find_child(ws, "SelfTestPart");
	if (found.type != HW_LUAU_TABLE) {
		printf("FAIL luau_vm: SelfTestPart not found in workspace\n");
		hw_luau_vm_free(vm);
		return 1;
	}

	hw_luau_vm_free(vm);
	printf("PASS luau_vm (%s, output=%s)\n",
#if defined(DEBLOX_LUAU_UPSTREAM) && DEBLOX_LUAU_UPSTREAM
	       "upstream-luau",
#else
	       "pure-c-luau",
#endif
	       cap.buf);
	return 0;
}

static int test_physics_world(void) {
	hw_physics_config cfg;
	hw_physics_config_roblox(&cfg);
	cfg.max_bodies = 64u;

	hw_physics_world world;
	memset(&world, 0, sizeof(world));
	if (hw_physics_world_init(&world, &cfg) != 0) {
		printf("FAIL physics: hw_physics_world_init failed\n");
		return 1;
	}

	hw_physics_body_desc floor_desc;
	hw_physics_body_desc_default(&floor_desc);
	floor_desc.type = HW_PHYSICS_BODY_STATIC;
	floor_desc.shape = HW_PHYSICS_SHAPE_AABB;
	floor_desc.pos = (hw_vec3){0.0f, -1.0f, 0.0f};
	floor_desc.half_extents = (hw_vec3){50.0f, 1.0f, 50.0f};
	uint32_t floor_id = HW_PHYSICS_BODY_NONE;
	if (hw_physics_world_add_body(&world, &floor_desc, &floor_id) != 0) {
		printf("FAIL physics: failed to add floor body\n");
		hw_physics_world_free(&world);
		return 1;
	}

	hw_physics_body_desc box_desc;
	hw_physics_body_desc_default(&box_desc);
	box_desc.type = HW_PHYSICS_BODY_DYNAMIC;
	box_desc.shape = HW_PHYSICS_SHAPE_AABB;
	box_desc.pos = (hw_vec3){0.0f, 20.0f, 0.0f};
	box_desc.half_extents = (hw_vec3){1.0f, 1.0f, 1.0f};
	box_desc.mass = 2.0f;
	uint32_t box_id = HW_PHYSICS_BODY_NONE;
	if (hw_physics_world_add_body(&world, &box_desc, &box_id) != 0) {
		printf("FAIL physics: failed to add dynamic body\n");
		hw_physics_world_free(&world);
		return 1;
	}

	for (uint64_t tick = 1; tick <= 60; tick++) {
		if (hw_physics_world_step(&world, tick) != 0) {
			printf("FAIL physics: step failed at tick %llu\n", (unsigned long long)tick);
			hw_physics_world_free(&world);
			return 1;
		}
	}

	hw_vec3 out_pos = {0};
	if (hw_physics_body_get_state(&world, box_id, &out_pos, NULL, NULL) != 0) {
		printf("FAIL physics: failed to read body state\n");
		hw_physics_world_free(&world);
		return 1;
	}

	if (!(out_pos.y < 19.0f && out_pos.y >= 0.0f)) {
		printf("FAIL physics: unexpected body y=%.3f after 60 ticks\n", out_pos.y);
		hw_physics_world_free(&world);
		return 1;
	}

	hw_physics_world_free(&world);
	printf("PASS physics (60 ticks, body_y=%.3f)\n", out_pos.y);
	return 0;
}

static int test_rcc_place_xml(void) {
	static const char sample_xml[] =
		"<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
		"<roblox version=\"4\">\n"
		"  <Item class=\"Workspace\" referent=\"RBX0\">\n"
		"    <Properties>\n"
		"      <string name=\"Name\">Workspace</string>\n"
		"    </Properties>\n"
		"    <Item class=\"Part\" referent=\"RBX1\">\n"
		"      <Properties>\n"
		"        <string name=\"Name\">Baseplate</string>\n"
		"      </Properties>\n"
		"    </Item>\n"
		"  </Item>\n"
		"</roblox>\n";

	size_t xml_len = sizeof(sample_xml) - 1;
	if (!hw_rcc_place_is_xml((const uint8_t *)sample_xml, xml_len)) {
		printf("FAIL rcc_place_xml: hw_rcc_place_is_xml returned 0\n");
		return 1;
	}

	hw_rcc_place place;
	memset(&place, 0, sizeof(place));
	char err[256];
	memset(err, 0, sizeof(err));
	if (hw_rcc_place_load_xml_mem((const uint8_t *)sample_xml, xml_len, &place, err, sizeof(err)) != 0) {
		printf("FAIL rcc_place_xml: parse failed: %s\n", err);
		hw_rcc_place_free(&place);
		return 1;
	}

	if (place.class_count < 2 || place.instance_count < 2) {
		printf("FAIL rcc_place_xml: expected >=2 classes/instances, got %zu/%zu\n",
		       place.class_count, place.instance_count);
		hw_rcc_place_free(&place);
		return 1;
	}

	size_t classes = place.class_count;
	size_t instances = place.instance_count;
	hw_rcc_place_free(&place);
	printf("PASS rcc_place_xml (classes=%zu, instances=%zu)\n", classes, instances);
	return 0;
}

static int test_rcc_aoi_and_motion(void) {
	hw_rcc_aoi_config acfg;
	hw_rcc_aoi_config_default(&acfg);
	acfg.max_players = 16u;

	hw_rcc_aoi aoi;
	memset(&aoi, 0, sizeof(aoi));
	if (hw_rcc_aoi_init(&aoi, &acfg) != 0) {
		printf("FAIL rcc_aoi: hw_rcc_aoi_init failed\n");
		return 1;
	}
	if (hw_rcc_aoi_player_move(&aoi, 0u, 1001u, 10.0f, 5.0f, -8.0f, 0u, 0u, NULL) != 0) {
		printf("FAIL rcc_aoi: hw_rcc_aoi_player_move failed\n");
		hw_rcc_aoi_free(&aoi);
		return 1;
	}
	uint32_t cell = hw_rcc_aoi_cell_for_pos(&aoi, 10.0f, -8.0f);
	hw_rcc_aoi_snapshot snap;
	memset(&snap, 0, sizeof(snap));
	if (hw_rcc_aoi_pack_cell(&aoi, cell, 1u, &snap) != 1 || snap.entry_count != 1u) {
		printf("FAIL rcc_aoi: unexpected pack result\n");
		hw_rcc_aoi_free(&aoi);
		return 1;
	}
	hw_rcc_aoi_free(&aoi);

	hw_rcc_char_phys ch;
	const float spawn[3] = {0.0f, 5.0f, 0.0f};
	hw_rcc_char_init(&ch, spawn, 0.0f);
	const float up[3] = {0.0f, 1.0f, 0.0f};
	hw_rcc_char_set_ground(&ch, 1, 5.0f, up);
	hw_rcc_char_step(&ch, 1.0f / 60.0f, 0.0f, -1.0f, 0, 0.0f, 0.0f);
	if (!isfinite(ch.pos[2]) || ch.pos[2] >= 0.0f) {
		printf("FAIL rcc_motion: unexpected z=%.4f after step\n", ch.pos[2]);
		return 1;
	}

	printf("PASS rcc_aoi_motion (snap_entries=%u, char_z=%.4f)\n", (unsigned)snap.entry_count, ch.pos[2]);
	return 0;
}

static int run_self_test(void) {
	int failures = 0;
	failures += test_luau_vm();
	failures += test_physics_world();
	failures += test_rcc_place_xml();
	failures += test_rcc_aoi_and_motion();
	if (failures != 0) {
		printf("SELF-TEST FAILED (%d subsystem(s) failed)\n", failures);
		return 1;
	}
	printf("SELF-TEST PASSED\n");
	return 0;
}

#ifndef RCC_NO_SOCKET_SERVER
static int run_health_server(const deblox_rcc_opts *opts) {
#if defined(_WIN32)
	WSADATA wsa;
	if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
		fprintf(stderr, "error: WSAStartup failed\n");
		return 1;
	}
#endif
	rcc_sock_t srv = socket(AF_INET, SOCK_STREAM, 0);
	if (srv == RCC_INVALID_SOCK) {
		fprintf(stderr, "error: socket() failed: %s\n", strerror(errno));
		return 1;
	}

	int reuse = 1;
	setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, (const char *)&reuse, sizeof(reuse));

	struct sockaddr_in addr;
	memset(&addr, 0, sizeof(addr));
	addr.sin_family = AF_INET;
	addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	addr.sin_port = htons((uint16_t)opts->port);

	if (bind(srv, (struct sockaddr *)&addr, sizeof(addr)) != 0) {
		fprintf(stderr, "error: bind(127.0.0.1:%d) failed: %s\n", opts->port, strerror(errno));
		rcc_close_sock(srv);
		return 1;
	}
	if (listen(srv, 16) != 0) {
		fprintf(stderr, "error: listen() failed: %s\n", strerror(errno));
		rcc_close_sock(srv);
		return 1;
	}

	signal(SIGINT, on_signal);
	signal(SIGTERM, on_signal);

	printf("deblox-rcc listening on http://127.0.0.1:%d/health\n", opts->port);
	fflush(stdout);

	char req[1024];
	char body[256];
	char resp[512];

	while (!g_stop_requested) {
		struct sockaddr_in cli_addr;
		socklen_t cli_len = sizeof(cli_addr);
		rcc_sock_t cli = accept(srv, (struct sockaddr *)&cli_addr, &cli_len);
		if (cli == RCC_INVALID_SOCK) {
			if (errno == EINTR && g_stop_requested) {
				break;
			}
			continue;
		}
		int n = (int)recv(cli, req, sizeof(req) - 1, 0);
		if (n > 0) {
			req[n] = '\0';
			if (strncmp(req, "GET /health ", 12) == 0 || strncmp(req, "GET /health\r", 12) == 0) {
				int blen = snprintf(body, sizeof(body),
				                    "{\"status\":\"ok\",\"engine\":\"deblox-rcc\",\"version\":\"%s\","
				                    "\"target\":\"%s\",\"backend_mode\":\"%s\"}\n",
				                    DEBLOX_RCC_VERSION, DEBLOX_TARGET_NAME, opts->backend_mode);
				int rlen = snprintf(resp, sizeof(resp),
				                    "HTTP/1.1 200 OK\r\n"
				                    "Content-Type: application/json\r\n"
				                    "Content-Length: %d\r\n"
				                    "Connection: close\r\n\r\n%s",
				                    blen, body);
				(void)send(cli, resp, (size_t)rlen, 0);
			} else {
				static const char not_found[] =
					"HTTP/1.1 404 Not Found\r\n"
					"Content-Type: text/plain\r\n"
					"Content-Length: 10\r\n"
					"Connection: close\r\n\r\nNot Found\n";
				(void)send(cli, not_found, sizeof(not_found) - 1, 0);
			}
		}
		rcc_close_sock(cli);
	}

	rcc_close_sock(srv);
#if defined(_WIN32)
	WSACleanup();
#endif
	printf("deblox-rcc stopped cleanly\n");
	return 0;
}
#endif

int main(int argc, char **argv) {
	deblox_rcc_opts opts;
	if (parse_args(argc, argv, &opts) != 0) {
		print_usage(stderr);
		return 1;
	}
	if (opts.show_help) {
		print_usage(stdout);
		return 0;
	}
	if (opts.show_version) {
		printf("deblox-rcc %s (target=%s, default-backend-mode=%s)\n",
		       DEBLOX_RCC_VERSION, DEBLOX_TARGET_NAME, DEBLOX_DEFAULT_BACKEND_MODE);
		return 0;
	}
	if (opts.self_test) {
		return run_self_test();
	}

	printf("deblox-rcc %s configuration:\n", DEBLOX_RCC_VERSION);
	printf("  target:       %s\n", DEBLOX_TARGET_NAME);
	printf("  backend-mode: %s\n", opts.backend_mode);
	printf("  wisp-relay:   %s\n", opts.wisp_relay);
	printf("  backend-url:  %s\n", opts.backend_url[0] ? opts.backend_url : "(none)");
	printf("  port:         %d\n", opts.port);

#ifdef RCC_NO_SOCKET_SERVER
	printf("  listener:     unavailable on wasm32 target\n");
	return 0;
#else
	return run_health_server(&opts);
#endif
}
