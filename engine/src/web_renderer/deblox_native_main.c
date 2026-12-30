/*
 * engine/src/web_renderer/deblox_native_main.c
 *
 * Standalone pure-C11 Deblox native web renderer CLI.
 * Zero WebKit, Chromium, or Electron dependencies.
 */
#include "deblox_html.h"
#include "deblox_thumb3d.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define DEBLOX_NATIVE_VERSION "0.1.0"
#define DEBLOX_DEFAULT_WIDTH 1280
#define DEBLOX_DEFAULT_HEIGHT 720
#define DEBLOX_DEFAULT_WISP_RELAY "https://anura.pro/"
#define DEBLOX_DEFAULT_BACKEND_MODE "serverless"

#ifndef DEBLOX_TARGET_NAME
#define DEBLOX_TARGET_NAME "unknown"
#endif

typedef struct dbx_native_opts {
	int show_version;
	int show_help;
	int self_test;
	const char *render_html;
	int width;
	int height;
	const char *wisp_relay;
	const char *backend_mode;
} dbx_native_opts;

static void print_usage(FILE *out) {
	fprintf(out,
	        "Usage: deblox-native [options]\n"
	        "  --version                         Print version, target, and renderer info\n"
	        "  --self-test                       Run HTML/CSS/layout/draw-list self-tests\n"
	        "  --render-html <path>              Parse, layout, and emit draw list summary\n"
	        "  --width <n>                       Viewport width (default: %d)\n"
	        "  --height <n>                      Viewport height (default: %d)\n"
	        "  --wisp-relay <url>                Wisp relay URL (default: %s)\n"
	        "  --backend-mode=serverless|custom  Backend mode (default: %s)\n"
	        "  --help                            Show this help text\n",
	        DEBLOX_DEFAULT_WIDTH, DEBLOX_DEFAULT_HEIGHT, DEBLOX_DEFAULT_WISP_RELAY,
	        DEBLOX_DEFAULT_BACKEND_MODE);
}

static int parse_args(int argc, char **argv, dbx_native_opts *opts) {
	memset(opts, 0, sizeof(*opts));
	opts->width = DEBLOX_DEFAULT_WIDTH;
	opts->height = DEBLOX_DEFAULT_HEIGHT;
	opts->wisp_relay = DEBLOX_DEFAULT_WISP_RELAY;
	opts->backend_mode = DEBLOX_DEFAULT_BACKEND_MODE;

	for (int i = 1; i < argc; i++) {
		const char *arg = argv[i];
		if (strcmp(arg, "--version") == 0) {
			opts->show_version = 1;
		} else if (strcmp(arg, "--help") == 0 || strcmp(arg, "-h") == 0) {
			opts->show_help = 1;
		} else if (strcmp(arg, "--self-test") == 0) {
			opts->self_test = 1;
		} else if (strcmp(arg, "--render-html") == 0 && i + 1 < argc) {
			opts->render_html = argv[++i];
		} else if (strncmp(arg, "--render-html=", 14) == 0) {
			opts->render_html = arg + 14;
		} else if (strcmp(arg, "--width") == 0 && i + 1 < argc) {
			opts->width = atoi(argv[++i]);
		} else if (strncmp(arg, "--width=", 8) == 0) {
			opts->width = atoi(arg + 8);
		} else if (strcmp(arg, "--height") == 0 && i + 1 < argc) {
			opts->height = atoi(argv[++i]);
		} else if (strncmp(arg, "--height=", 9) == 0) {
			opts->height = atoi(arg + 9);
		} else if (strcmp(arg, "--wisp-relay") == 0 && i + 1 < argc) {
			opts->wisp_relay = argv[++i];
		} else if (strncmp(arg, "--wisp-relay=", 13) == 0) {
			opts->wisp_relay = arg + 13;
		} else if (strncmp(arg, "--backend-mode=", 15) == 0) {
			opts->backend_mode = arg + 15;
		} else {
			fprintf(stderr, "error: unknown argument: %s\n", arg);
			return -1;
		}
	}

	if (strcmp(opts->backend_mode, "serverless") != 0 &&
	    strcmp(opts->backend_mode, "custom") != 0) {
		fprintf(stderr, "error: invalid --backend-mode: %s\n", opts->backend_mode);
		return -1;
	}
	if (opts->width <= 0 || opts->height <= 0) {
		fprintf(stderr, "error: viewport dimensions must be positive\n");
		return -1;
	}
	return 0;
}

static char *read_file_all(const char *path, size_t *out_len) {
	FILE *fp = fopen(path, "rb");
	if (!fp) {
		return NULL;
	}
	if (fseek(fp, 0, SEEK_END) != 0) {
		fclose(fp);
		return NULL;
	}
	long fsz = ftell(fp);
	if (fsz < 0) {
		fclose(fp);
		return NULL;
	}
	if (fseek(fp, 0, SEEK_SET) != 0) {
		fclose(fp);
		return NULL;
	}
	size_t n = (size_t)fsz;
	char *buf = (char *)malloc(n + 1);
	if (!buf) {
		fclose(fp);
		return NULL;
	}
	size_t got = fread(buf, 1, n, fp);
	fclose(fp);
	if (got != n) {
		free(buf);
		return NULL;
	}
	buf[n] = '\0';
	if (out_len) {
		*out_len = n;
	}
	return buf;
}

static int run_self_test(float vw, float vh) {
	static const char sample_html[] =
	    "<!DOCTYPE html>"
	    "<html><head><title>Deblox &amp; Native</title>"
	    "<style>"
	    "body { background: #0f172a; color: #f8fafc; margin: 0; padding: 0; font-size: 16px; }"
	    "#hdr { display: flex; flex-direction: row; gap: 16px; height: 64px; padding: 12px; "
	    "background: #1e293b; border: 1px solid #334155; }"
	    ".grid { display: flex; flex-direction: row; gap: 20px; padding: 20px; }"
	    ".card { background: rgb(30, 41, 59); border: 2px solid #3b82f6; padding: 16px; "
	    "height: 180px; }"
	    ".btn { background: #2563eb; color: white; padding: 10px 16px; width: 160px; "
	    "height: 40px; }"
	    ".hidden { display: none; }"
	    "</style></head>"
	    "<body>"
	    "<header id=\"hdr\">"
	    "  <nav class=\"nav-item\">Home</nav>"
	    "  <nav class=\"nav-item\">Discover</nav>"
	    "  <a class=\"btn\" href=\"/play\" style=\"background: #16a34a;\">Play &gt; Now</a>"
	    "</header>"
	    "<!-- comment node ignored -->"
	    "<section class=\"grid\" id=\"cards\">"
	    "  <div class=\"card\" id=\"c1\"><img src=\"/thumb1.png\" /><h3>Obby &quot;1&quot;</h3></div>"
	    "  <div class=\"card\" id=\"c2\"><p>Tycoon &lt;2&gt; &#39;Beta&#39;</p></div>"
	    "  <div class=\"card hidden\" id=\"c3\">Should not lay out</div>"
	    "</section>"
	    "</body></html>";

	dbx_document *doc = dbx_doc_create();
	if (!doc) {
		fprintf(stderr, "FAIL alloc\n");
		return 1;
	}

	if (dbx_doc_parse_html(doc, sample_html, sizeof(sample_html) - 1) != 0) {
		fprintf(stderr, "FAIL html_dom: parse error\n");
		dbx_doc_destroy(doc);
		return 1;
	}

	const dbx_node *hdr = dbx_doc_find_by_id(doc, "hdr");
	const dbx_node *c1 = dbx_doc_find_by_id(doc, "c1");
	const dbx_node *c2 = dbx_doc_find_by_id(doc, "c2");
	const dbx_node *c3 = dbx_doc_find_by_id(doc, "c3");
	if (!hdr || !c1 || !c2 || !c3 || doc->element_count < 10 || doc->text_count < 4) {
		fprintf(stderr, "FAIL html_dom: missing expected nodes\n");
		dbx_doc_destroy(doc);
		return 1;
	}
	printf("PASS html_dom nodes=%zu elements=%zu texts=%zu\n", doc->node_count,
	       doc->element_count, doc->text_count);

	if (dbx_doc_compute_styles(doc) != 0 || doc->rule_count < 5) {
		fprintf(stderr, "FAIL css_cascade: rule_count=%zu\n", doc->rule_count);
		dbx_doc_destroy(doc);
		return 1;
	}
	if (hdr->style.display != DBX_DISPLAY_FLEX || !hdr->style.has_background ||
	    hdr->style.background.r != 0x1e || hdr->style.background.g != 0x29 ||
	    hdr->style.background.b != 0x3b) {
		fprintf(stderr, "FAIL css_cascade: #hdr style mismatch\n");
		dbx_doc_destroy(doc);
		return 1;
	}
	if (c3->style.display != DBX_DISPLAY_NONE) {
		fprintf(stderr, "FAIL css_cascade: .hidden not none\n");
		dbx_doc_destroy(doc);
		return 1;
	}
	printf("PASS css_cascade rules=%zu hdr_bg=#%02x%02x%02x\n", doc->rule_count,
	       hdr->style.background.r, hdr->style.background.g, hdr->style.background.b);

	if (dbx_doc_layout(doc, vw, vh) != 0 || doc->box_count < 8) {
		fprintf(stderr, "FAIL box_layout: box_count=%zu\n", doc->box_count);
		dbx_doc_destroy(doc);
		return 1;
	}
	const dbx_layout_box *hdr_box = dbx_doc_find_box_for_node(doc, hdr);
	const dbx_layout_box *c1_box = dbx_doc_find_box_for_node(doc, c1);
	const dbx_layout_box *c2_box = dbx_doc_find_box_for_node(doc, c2);
	const dbx_layout_box *c3_box = dbx_doc_find_box_for_node(doc, c3);
	if (!hdr_box || !c1_box || !c2_box || c3_box != NULL) {
		fprintf(stderr, "FAIL box_layout: unexpected box presence\n");
		dbx_doc_destroy(doc);
		return 1;
	}
	if (fabsf(hdr_box->h - 64.0f) > 0.5f || fabsf(hdr_box->w - vw) > 0.5f) {
		fprintf(stderr, "FAIL box_layout: hdr_box=(%.1f,%.1f %.1fx%.1f)\n", hdr_box->x,
		        hdr_box->y, hdr_box->w, hdr_box->h);
		dbx_doc_destroy(doc);
		return 1;
	}
	if (fabsf(c1_box->y - 84.0f) > 0.5f || c2_box->x <= c1_box->x + c1_box->w) {
		fprintf(stderr, "FAIL box_layout: flex cards c1=(%.1f,%.1f %.1fx%.1f) c2=(%.1f,%.1f)\n",
		        c1_box->x, c1_box->y, c1_box->w, c1_box->h, c2_box->x, c2_box->y);
		dbx_doc_destroy(doc);
		return 1;
	}
	printf("PASS box_layout boxes=%zu hdr=(%.0f,%.0f %.0fx%.0f) c1=(%.0f,%.0f %.0fx%.0f)\n",
	       doc->box_count, hdr_box->x, hdr_box->y, hdr_box->w, hdr_box->h, c1_box->x, c1_box->y,
	       c1_box->w, c1_box->h);

	if (dbx_doc_emit_draw_list(doc) != 0 || doc->cmd_count == 0) {
		fprintf(stderr, "FAIL draw_list: empty\n");
		dbx_doc_destroy(doc);
		return 1;
	}
	size_t rects = 0, borders = 0, texts = 0, images = 0, clips = 0;
	for (size_t i = 0; i < doc->cmd_count; i++) {
		switch (doc->cmds[i].kind) {
		case DBX_DRAW_RECT:
			rects++;
			break;
		case DBX_DRAW_BORDER:
			borders++;
			break;
		case DBX_DRAW_TEXT:
			texts++;
			break;
		case DBX_DRAW_IMAGE:
			images++;
			break;
		case DBX_DRAW_CLIP:
			clips++;
			break;
		}
	}
	if (rects < 3 || borders < 2 || texts < 4 || images < 1 || clips < 1) {
		fprintf(stderr,
		        "FAIL draw_list: rect=%zu border=%zu text=%zu image=%zu clip=%zu\n", rects,
		        borders, texts, images, clips);
		dbx_doc_destroy(doc);
		return 1;
	}
	printf("PASS draw_list cmds=%zu rect=%zu border=%zu text=%zu image=%zu clip=%zu\n",
	       doc->cmd_count, rects, borders, texts, images, clips);

	dbx_doc_destroy(doc);

	static const char sample_meta_json[] =
	    "{"
	    "\"camera\":{\"position\":{\"x\":1.5,\"y\":2.0,\"z\":-4.0},"
	    "\"direction\":{\"x\":-0.3,\"y\":-0.2,\"z\":0.9},\"fov\":70.0},"
	    "\"aabb\":{\"min\":{\"x\":-1.0,\"y\":0.0,\"z\":-1.0},"
	    "\"max\":{\"x\":1.0,\"y\":2.0,\"z\":1.0}},"
	    "\"mtl\":\"deadbeef01\","
	    "\"obj\":\"deadbeef02\","
	    "\"textures\":[\"deadbeef03\"]"
	    "}";
	static const char sample_mtl[] =
	    "newmtl CrownMat\n"
	    "Kd 0.95 0.78 0.22\n"
	    "map_Kd deadbeef03\n";
	static const char sample_obj[] =
	    "mtllib Crown.mtl\n"
	    "v -1.0 0.0 0.0\n"
	    "v 1.0 0.0 0.0\n"
	    "v 1.0 2.0 0.0\n"
	    "v -1.0 2.0 0.0\n"
	    "vt 0.0 0.0\n"
	    "vt 1.0 0.0\n"
	    "vt 1.0 1.0\n"
	    "vt 0.0 1.0\n"
	    "vn 0.0 0.0 1.0\n"
	    "usemtl CrownMat\n"
	    "f 1/1/1 2/2/1 3/3/1 4/4/1\n";

	dbx_thumb3d_mesh mesh;
	dbx_thumb3d_init(&mesh);
	if (dbx_thumb3d_parse_meta_json(&mesh.meta, sample_meta_json, sizeof(sample_meta_json) - 1) !=
	    0) {
		fprintf(stderr, "FAIL thumb3d: meta json parse error\n");
		dbx_thumb3d_free(&mesh);
		return 1;
	}
	if (dbx_thumb3d_parse_mtl(&mesh, sample_mtl, sizeof(sample_mtl) - 1) != 0) {
		fprintf(stderr, "FAIL thumb3d: mtl parse error\n");
		dbx_thumb3d_free(&mesh);
		return 1;
	}
	if (dbx_thumb3d_parse_obj(&mesh, sample_obj, sizeof(sample_obj) - 1) != 0) {
		fprintf(stderr, "FAIL thumb3d: obj parse error\n");
		dbx_thumb3d_free(&mesh);
		return 1;
	}
	if (mesh.vertex_count != 4 || mesh.texcoord_count != 4 || mesh.normal_count != 1 ||
	    mesh.face_count != 2 || mesh.material_count != 1 || mesh.meta.texture_count != 1) {
		fprintf(stderr,
		        "FAIL thumb3d: v=%zu vt=%zu vn=%zu f=%zu mat=%zu tex=%zu\n",
		        mesh.vertex_count, mesh.texcoord_count, mesh.normal_count, mesh.face_count,
		        mesh.material_count, mesh.meta.texture_count);
		dbx_thumb3d_free(&mesh);
		return 1;
	}
	if (!mesh.meta.camera.has_camera || !mesh.meta.aabb.has_aabb ||
	    fabsf(mesh.meta.camera.fov - 70.0f) > 0.01f ||
	    fabsf(mesh.meta.aabb.max.y - 2.0f) > 0.01f ||
	    strcmp(mesh.meta.obj_hash, "deadbeef02") != 0 ||
	    strcmp(mesh.materials[0].name, "CrownMat") != 0 ||
	    strcmp(mesh.materials[0].map_kd, "deadbeef03") != 0 ||
	    mesh.faces[0].material_idx != 0) {
		fprintf(stderr, "FAIL thumb3d: metadata or material mismatch\n");
		dbx_thumb3d_free(&mesh);
		return 1;
	}
	printf("PASS thumb3d v=%zu vt=%zu vn=%zu f=%zu mat=%zu tex=%zu fov=%.1f\n",
	       mesh.vertex_count, mesh.texcoord_count, mesh.normal_count, mesh.face_count,
	       mesh.material_count, mesh.meta.texture_count, mesh.meta.camera.fov);
	dbx_thumb3d_free(&mesh);
	return 0;
}

static int run_render_html(const char *path, float vw, float vh) {
	size_t len = 0;
	char *html = read_file_all(path, &len);
	if (!html) {
		fprintf(stderr, "error: failed to read %s\n", path);
		return 1;
	}
	dbx_document *doc = dbx_doc_create();
	if (!doc) {
		free(html);
		fprintf(stderr, "error: out of memory\n");
		return 1;
	}
	int rc = dbx_doc_pipeline(doc, html, len, vw, vh);
	free(html);
	if (rc != 0) {
		dbx_doc_destroy(doc);
		fprintf(stderr, "error: render pipeline failed for %s\n", path);
		return 1;
	}

	size_t rects = 0, borders = 0, texts = 0, images = 0, clips = 0;
	for (size_t i = 0; i < doc->cmd_count; i++) {
		switch (doc->cmds[i].kind) {
		case DBX_DRAW_RECT:
			rects++;
			break;
		case DBX_DRAW_BORDER:
			borders++;
			break;
		case DBX_DRAW_TEXT:
			texts++;
			break;
		case DBX_DRAW_IMAGE:
			images++;
			break;
		case DBX_DRAW_CLIP:
			clips++;
			break;
		}
	}

	printf("{\n"
	       "  \"file\": \"%s\",\n"
	       "  \"viewport\": {\"width\": %.0f, \"height\": %.0f},\n"
	       "  \"dom\": {\"nodes\": %zu, \"elements\": %zu, \"texts\": %zu},\n"
	       "  \"css\": {\"rules\": %zu},\n"
	       "  \"layout\": {\"boxes\": %zu},\n"
	       "  \"draw_list\": {\"commands\": %zu, \"rect\": %zu, \"border\": %zu, "
	       "\"text\": %zu, \"image\": %zu, \"clip\": %zu}\n"
	       "}\n",
	       path, vw, vh, doc->node_count, doc->element_count, doc->text_count, doc->rule_count,
	       doc->box_count, doc->cmd_count, rects, borders, texts, images, clips);

	dbx_doc_destroy(doc);
	return 0;
}

int main(int argc, char **argv) {
	dbx_native_opts opts;
	if (parse_args(argc, argv, &opts) != 0) {
		print_usage(stderr);
		return 2;
	}
	if (opts.show_help) {
		print_usage(stdout);
		return 0;
	}
	if (opts.show_version) {
		printf("deblox-native %s (target=%s renderer=pure-c11 backend=%s wisp=%s)\n",
		       DEBLOX_NATIVE_VERSION, DEBLOX_TARGET_NAME, opts.backend_mode, opts.wisp_relay);
		return 0;
	}
	if (opts.self_test) {
		return run_self_test((float)opts.width, (float)opts.height);
	}
	if (opts.render_html) {
		return run_render_html(opts.render_html, (float)opts.width, (float)opts.height);
	}
	print_usage(stdout);
	return 0;
}
