/*
 * engine/src/web_renderer/deblox_html.c
 *
 * Pure-C11 standalone HTML5 tokenizer, DOM tree builder, CSS stylesheet
 * parser/cascade, block+flex box layout engine, and 2D draw-command list
 * emitter. Mirrors the architecture of KrunkNative's client/src/html/engine/
 * without WebKit, Chromium, or external parsing libraries.
 */
#include "deblox_html.h"

#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define DBX_ARENA_DEFAULT_SIZE 16384
#define DBX_DEFAULT_FONT_SIZE 16.0f
#define DBX_CHAR_WIDTH_RATIO 0.56f
#define DBX_LINE_HEIGHT_RATIO 1.35f

struct dbx_arena_chunk {
	struct dbx_arena_chunk *next;
	size_t cap;
	size_t used;
	unsigned char data[1];
};

static void *dbx_arena_alloc(dbx_document *doc, size_t size, size_t align) {
	if (!doc) {
		return NULL;
	}
	if (size == 0) {
		size = 1;
	}
	if (align == 0) {
		align = 1;
	}
	dbx_arena_chunk *c = doc->arena_head;
	if (c) {
		size_t mask = align - 1;
		size_t aligned = (c->used + mask) & ~mask;
		if (aligned <= c->cap && size <= c->cap - aligned) {
			void *ptr = c->data + aligned;
			c->used = aligned + size;
			return ptr;
		}
	}
	size_t need = size + align;
	size_t cap = DBX_ARENA_DEFAULT_SIZE;
	if (need > cap) {
		cap = need;
	}
	dbx_arena_chunk *nc = (dbx_arena_chunk *)malloc(sizeof(dbx_arena_chunk) + cap);
	if (!nc) {
		return NULL;
	}
	nc->next = doc->arena_head;
	nc->cap = cap;
	nc->used = 0;
	doc->arena_head = nc;

	size_t mask = align - 1;
	size_t aligned = (nc->used + mask) & ~mask;
	void *ptr = nc->data + aligned;
	nc->used = aligned + size;
	return ptr;
}

static char *dbx_arena_strndup(dbx_document *doc, const char *s, size_t n) {
	char *out = (char *)dbx_arena_alloc(doc, n + 1, 1);
	if (!out) {
		return NULL;
	}
	if (n > 0 && s) {
		memcpy(out, s, n);
	}
	out[n] = '\0';
	return out;
}

static char *dbx_arena_strndup_lower(dbx_document *doc, const char *s, size_t n) {
	char *out = (char *)dbx_arena_alloc(doc, n + 1, 1);
	if (!out) {
		return NULL;
	}
	for (size_t i = 0; i < n; i++) {
		out[i] = (char)tolower((unsigned char)s[i]);
	}
	out[n] = '\0';
	return out;
}

static int dbx_str_eq_ci(const char *a, const char *b) {
	if (!a || !b) {
		return 0;
	}
	while (*a && *b) {
		if (tolower((unsigned char)*a) != tolower((unsigned char)*b)) {
			return 0;
		}
		a++;
		b++;
	}
	return *a == '\0' && *b == '\0';
}

static int dbx_strn_eq_ci(const char *a, const char *b, size_t n) {
	for (size_t i = 0; i < n; i++) {
		if (a[i] == '\0' || b[i] == '\0') {
			return a[i] == b[i];
		}
		if (tolower((unsigned char)a[i]) != tolower((unsigned char)b[i])) {
			return 0;
		}
	}
	return 1;
}

static int dbx_is_space(unsigned char c) {
	return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f';
}

static void dbx_trim_slice(const char *s, size_t len, const char **out_s, size_t *out_len) {
	size_t a = 0;
	size_t b = len;
	while (a < b && dbx_is_space((unsigned char)s[a])) {
		a++;
	}
	while (b > a && dbx_is_space((unsigned char)s[b - 1])) {
		b--;
	}
	*out_s = s + a;
	*out_len = b - a;
}

static int dbx_is_void_tag(const char *tag) {
	static const char *const void_tags[] = {
	    "area",  "base", "br",    "col",   "embed",  "hr",    "img",
	    "input", "link", "meta",  "param", "source", "track", "wbr",
	    NULL,
	};
	for (size_t i = 0; void_tags[i]; i++) {
		if (strcmp(tag, void_tags[i]) == 0) {
			return 1;
		}
	}
	return 0;
}

static int dbx_is_raw_text_tag(const char *tag) {
	return strcmp(tag, "style") == 0 || strcmp(tag, "script") == 0;
}

static char *dbx_decode_entities(dbx_document *doc, const char *s, size_t len, int collapse_ws) {
	char *out = (char *)dbx_arena_alloc(doc, len + 1, 1);
	if (!out) {
		return NULL;
	}
	size_t j = 0;
	int prev_ws = 0;
	for (size_t i = 0; i < len;) {
		unsigned char ch = (unsigned char)s[i];
		if (ch == '&') {
			size_t semi = i + 1;
			while (semi < len && semi - i <= 12 && s[semi] != ';' && s[semi] != '&') {
				semi++;
			}
			if (semi < len && s[semi] == ';') {
				const char *ent = s + i + 1;
				size_t elen = semi - (i + 1);
				unsigned char decoded = 0;
				int matched = 1;
				if (elen == 3 && memcmp(ent, "amp", 3) == 0) {
					decoded = '&';
				} else if (elen == 2 && memcmp(ent, "lt", 2) == 0) {
					decoded = '<';
				} else if (elen == 2 && memcmp(ent, "gt", 2) == 0) {
					decoded = '>';
				} else if (elen == 4 && memcmp(ent, "quot", 4) == 0) {
					decoded = '"';
				} else if ((elen == 3 && memcmp(ent, "#39", 3) == 0) ||
				           (elen == 4 && memcmp(ent, "apos", 4) == 0)) {
					decoded = '\'';
				} else if (elen == 4 && memcmp(ent, "nbsp", 4) == 0) {
					decoded = ' ';
				} else if (elen >= 2 && ent[0] == '#') {
					unsigned long code = 0;
					size_t k = 1;
					int base = 10;
					if (ent[1] == 'x' || ent[1] == 'X') {
						base = 16;
						k = 2;
					}
					int ok = (k < elen);
					for (; k < elen; k++) {
						unsigned char d = (unsigned char)ent[k];
						if (base == 10 && d >= '0' && d <= '9') {
							code = code * 10 + (unsigned long)(d - '0');
						} else if (base == 16 && d >= '0' && d <= '9') {
							code = code * 16 + (unsigned long)(d - '0');
						} else if (base == 16 && d >= 'a' && d <= 'f') {
							code = code * 16 + (unsigned long)(d - 'a' + 10);
						} else if (base == 16 && d >= 'A' && d <= 'F') {
							code = code * 16 + (unsigned long)(d - 'A' + 10);
						} else {
							ok = 0;
							break;
						}
					}
					if (ok && code > 0 && code < 128) {
						decoded = (unsigned char)code;
					} else {
						matched = 0;
					}
				} else {
					matched = 0;
				}
				if (matched) {
					if (collapse_ws && dbx_is_space(decoded)) {
						if (!prev_ws) {
							out[j++] = ' ';
							prev_ws = 1;
						}
					} else {
						out[j++] = (char)decoded;
						prev_ws = 0;
					}
					i = semi + 1;
					continue;
				}
			}
		}
		if (collapse_ws && dbx_is_space(ch)) {
			if (!prev_ws) {
				out[j++] = ' ';
				prev_ws = 1;
			}
		} else {
			out[j++] = (char)ch;
			prev_ws = 0;
		}
		i++;
	}
	out[j] = '\0';
	return out;
}

static void dbx_style_init_defaults(dbx_style *st, const char *tag) {
	memset(st, 0, sizeof(*st));
	st->display = DBX_DISPLAY_BLOCK;
	st->flex_direction = DBX_FLEX_ROW;
	st->font_size = DBX_DEFAULT_FONT_SIZE;
	st->color.r = 240;
	st->color.g = 240;
	st->color.b = 245;
	st->color.a = 255;
	st->has_color = 1;
	if (tag) {
		if (strcmp(tag, "head") == 0 || strcmp(tag, "style") == 0 ||
		    strcmp(tag, "script") == 0 || strcmp(tag, "meta") == 0 ||
		    strcmp(tag, "link") == 0 || strcmp(tag, "title") == 0 ||
		    strcmp(tag, "noscript") == 0) {
			st->display = DBX_DISPLAY_NONE;
		} else if (strcmp(tag, "span") == 0 || strcmp(tag, "a") == 0 ||
		           strcmp(tag, "strong") == 0 || strcmp(tag, "em") == 0 ||
		           strcmp(tag, "b") == 0 || strcmp(tag, "i") == 0 ||
		           strcmp(tag, "code") == 0) {
			st->display = DBX_DISPLAY_INLINE;
		} else if (strcmp(tag, "h1") == 0) {
			st->font_size = 32.0f;
		} else if (strcmp(tag, "h2") == 0) {
			st->font_size = 24.0f;
		} else if (strcmp(tag, "h3") == 0) {
			st->font_size = 20.0f;
		}
	}
}

static dbx_node *dbx_node_new(dbx_document *doc, dbx_node_kind kind, const char *tag) {
	dbx_node *n = (dbx_node *)dbx_arena_alloc(doc, sizeof(dbx_node), sizeof(void *));
	if (!n) {
		return NULL;
	}
	memset(n, 0, sizeof(*n));
	n->kind = kind;
	if (tag) {
		n->tag = dbx_arena_strndup_lower(doc, tag, strlen(tag));
		if (!n->tag) {
			return NULL;
		}
	}
	dbx_style_init_defaults(&n->style, n->tag);
	doc->node_count++;
	if (kind == DBX_NODE_ELEMENT) {
		doc->element_count++;
	} else if (kind == DBX_NODE_TEXT) {
		doc->text_count++;
	}
	return n;
}

static void dbx_node_append_child(dbx_node *parent, dbx_node *child) {
	if (!parent || !child) {
		return;
	}
	child->parent = parent;
	child->next_sibling = NULL;
	if (!parent->first_child) {
		parent->first_child = child;
		parent->last_child = child;
	} else {
		parent->last_child->next_sibling = child;
		parent->last_child = child;
	}
}

static int dbx_node_add_attr(dbx_document *doc, dbx_node *node, const char *name, size_t nlen,
                             const char *val, size_t vlen) {
	if (node->attr_count == node->attr_cap) {
		size_t ncap = node->attr_cap == 0 ? 4 : node->attr_cap * 2;
		dbx_attr *na = (dbx_attr *)realloc(node->attrs, ncap * sizeof(dbx_attr));
		if (!na) {
			return -1;
		}
		node->attrs = na;
		node->attr_cap = ncap;
	}
	char *aname = dbx_arena_strndup_lower(doc, name, nlen);
	char *aval = dbx_decode_entities(doc, val, vlen, 0);
	if (!aname || !aval) {
		return -1;
	}
	node->attrs[node->attr_count].name = aname;
	node->attrs[node->attr_count].value = aval;
	node->attr_count++;

	if (strcmp(aname, "id") == 0) {
		node->id = aval;
	} else if (strcmp(aname, "class") == 0) {
		node->class_name = aval;
	} else if (strcmp(aname, "style") == 0) {
		node->inline_style = aval;
	} else if (strcmp(aname, "href") == 0) {
		node->href = aval;
	} else if (strcmp(aname, "src") == 0) {
		node->src = aval;
	}
	return 0;
}

static void dbx_free_node_attrs(dbx_node *node) {
	if (!node) {
		return;
	}
	free(node->attrs);
	node->attrs = NULL;
	node->attr_count = 0;
	node->attr_cap = 0;
	for (dbx_node *c = node->first_child; c; c = c->next_sibling) {
		dbx_free_node_attrs(c);
	}
}

dbx_document *dbx_doc_create(void) {
	dbx_document *doc = (dbx_document *)calloc(1, sizeof(dbx_document));
	if (!doc) {
		return NULL;
	}
	doc->root = dbx_node_new(doc, DBX_NODE_DOCUMENT, "#document");
	if (!doc->root) {
		free(doc);
		return NULL;
	}
	return doc;
}

void dbx_doc_destroy(dbx_document *doc) {
	if (!doc) {
		return;
	}
	if (doc->root) {
		dbx_free_node_attrs(doc->root);
	}
	for (size_t i = 0; i < doc->rule_count; i++) {
		free(doc->rules[i].decls);
	}
	free(doc->rules);
	free(doc->boxes);
	free(doc->cmds);

	dbx_arena_chunk *c = doc->arena_head;
	while (c) {
		dbx_arena_chunk *next = c->next;
		free(c);
		c = next;
	}
	free(doc);
}

static int dbx_is_tag_name_char(unsigned char c) {
	return isalnum(c) || c == '-' || c == '_' || c == ':';
}

static void dbx_emit_text_node(dbx_document *doc, dbx_node *parent, const char *s, size_t len) {
	if (len == 0 || !parent) {
		return;
	}
	const char *ts = NULL;
	size_t tlen = 0;
	dbx_trim_slice(s, len, &ts, &tlen);
	if (tlen == 0) {
		return;
	}
	dbx_node *tn = dbx_node_new(doc, DBX_NODE_TEXT, NULL);
	if (!tn) {
		return;
	}
	tn->text = dbx_decode_entities(doc, ts, tlen, 1);
	if (!tn->text || tn->text[0] == '\0') {
		return;
	}
	dbx_node_append_child(parent, tn);
}

int dbx_doc_parse_html(dbx_document *doc, const char *html, size_t len) {
	if (!doc || !doc->root || !html) {
		return -1;
	}
	dbx_node *cur = doc->root;
	size_t i = 0;
	size_t text_start = 0;

	while (i < len) {
		if (html[i] != '<') {
			i++;
			continue;
		}
		if (i > text_start) {
			dbx_emit_text_node(doc, cur, html + text_start, i - text_start);
		}
		/* Comment: <!-- ... --> */
		if (i + 4 <= len && memcmp(html + i, "<!--", 4) == 0) {
			size_t end = i + 4;
			while (end + 3 <= len && memcmp(html + end, "-->", 3) != 0) {
				end++;
			}
			i = (end + 3 <= len) ? end + 3 : len;
			text_start = i;
			continue;
		}
		/* Doctype or declaration: <!...> */
		if (i + 1 < len && (html[i + 1] == '!' || html[i + 1] == '?')) {
			size_t end = i + 2;
			while (end < len && html[end] != '>') {
				end++;
			}
			i = (end < len) ? end + 1 : len;
			text_start = i;
			continue;
		}
		/* Closing tag: </tag> */
		if (i + 1 < len && html[i + 1] == '/') {
			size_t t0 = i + 2;
			while (t0 < len && dbx_is_space((unsigned char)html[t0])) {
				t0++;
			}
			size_t t1 = t0;
			while (t1 < len && dbx_is_tag_name_char((unsigned char)html[t1])) {
				t1++;
			}
			size_t end = t1;
			while (end < len && html[end] != '>') {
				end++;
			}
			if (t1 > t0) {
				char *ctag = dbx_arena_strndup_lower(doc, html + t0, t1 - t0);
				if (ctag) {
					dbx_node *walk = cur;
					while (walk && walk != doc->root) {
						if (walk->tag && strcmp(walk->tag, ctag) == 0) {
							cur = walk->parent ? walk->parent : doc->root;
							break;
						}
						walk = walk->parent;
					}
				}
			}
			i = (end < len) ? end + 1 : len;
			text_start = i;
			continue;
		}
		/* Opening tag: <tag ...> */
		if (i + 1 < len && isalpha((unsigned char)html[i + 1])) {
			size_t t0 = i + 1;
			size_t t1 = t0;
			while (t1 < len && dbx_is_tag_name_char((unsigned char)html[t1])) {
				t1++;
			}
			char *tag = dbx_arena_strndup_lower(doc, html + t0, t1 - t0);
			if (!tag) {
				return -1;
			}
			dbx_node *el = dbx_node_new(doc, DBX_NODE_ELEMENT, tag);
			if (!el) {
				return -1;
			}
			size_t pos = t1;
			int self_closing = 0;
			while (pos < len) {
				while (pos < len && dbx_is_space((unsigned char)html[pos])) {
					pos++;
				}
				if (pos >= len) {
					break;
				}
				if (html[pos] == '>') {
					pos++;
					break;
				}
				if (html[pos] == '/' && pos + 1 < len && html[pos + 1] == '>') {
					self_closing = 1;
					pos += 2;
					break;
				}
				size_t a0 = pos;
				while (pos < len && !dbx_is_space((unsigned char)html[pos]) &&
				       html[pos] != '=' && html[pos] != '>' && html[pos] != '/') {
					pos++;
				}
				size_t alen = pos - a0;
				while (pos < len && dbx_is_space((unsigned char)html[pos])) {
					pos++;
				}
				size_t v0 = pos;
				size_t vlen = 0;
				if (pos < len && html[pos] == '=') {
					pos++;
					while (pos < len && dbx_is_space((unsigned char)html[pos])) {
						pos++;
					}
					if (pos < len && (html[pos] == '"' || html[pos] == '\'')) {
						char q = html[pos++];
						v0 = pos;
						while (pos < len && html[pos] != q) {
							pos++;
						}
						vlen = pos - v0;
						if (pos < len) {
							pos++;
						}
					} else {
						v0 = pos;
						while (pos < len && !dbx_is_space((unsigned char)html[pos]) &&
						       html[pos] != '>') {
							pos++;
						}
						vlen = pos - v0;
					}
				}
				if (alen > 0) {
					if (dbx_node_add_attr(doc, el, html + a0, alen, html + v0, vlen) != 0) {
						return -1;
					}
				} else if (pos < len && html[pos] != '>') {
					pos++;
				}
			}

			dbx_node_append_child(cur, el);
			i = pos;
			text_start = i;

			if (!self_closing && dbx_is_raw_text_tag(tag)) {
				/* Scan until matching </style> or </script> */
				size_t raw_start = i;
				size_t tag_len = strlen(tag);
				size_t close_pos = len;
				size_t after_pos = len;
				for (size_t k = i; k + 2 + tag_len < len; k++) {
					if (html[k] == '<' && html[k + 1] == '/' &&
					    dbx_strn_eq_ci(html + k + 2, tag, tag_len)) {
						size_t after = k + 2 + tag_len;
						while (after < len && dbx_is_space((unsigned char)html[after])) {
							after++;
						}
						if (after < len && html[after] == '>') {
							close_pos = k;
							after_pos = after + 1;
							break;
						}
					}
				}
				size_t raw_len = close_pos - raw_start;
				if (strcmp(tag, "style") == 0 && raw_len > 0) {
					dbx_doc_parse_css(doc, html + raw_start, raw_len);
				}
				i = after_pos;
				text_start = i;
			} else if (!self_closing && !dbx_is_void_tag(tag)) {
				cur = el;
			}
			continue;
		}
		/* Stray '<' */
		i++;
	}

	if (len > text_start) {
		dbx_emit_text_node(doc, cur, html + text_start, len - text_start);
	}
	return 0;
}

static int dbx_hex_val(char c) {
	if (c >= '0' && c <= '9') {
		return c - '0';
	}
	if (c >= 'a' && c <= 'f') {
		return c - 'a' + 10;
	}
	if (c >= 'A' && c <= 'F') {
		return c - 'A' + 10;
	}
	return -1;
}

int dbx_color_parse(const char *s, dbx_color *out) {
	if (!s || !out) {
		return 0;
	}
	const char *ts = NULL;
	size_t len = 0;
	dbx_trim_slice(s, strlen(s), &ts, &len);
	if (len == 0) {
		return 0;
	}
	char buf[128];
	if (len >= sizeof(buf)) {
		return 0;
	}
	for (size_t i = 0; i < len; i++) {
		buf[i] = (char)tolower((unsigned char)ts[i]);
	}
	buf[len] = '\0';

	if (buf[0] == '#') {
		if (len == 4) {
			int r = dbx_hex_val(buf[1]);
			int g = dbx_hex_val(buf[2]);
			int b = dbx_hex_val(buf[3]);
			if (r < 0 || g < 0 || b < 0) {
				return 0;
			}
			out->r = (uint8_t)(r * 17);
			out->g = (uint8_t)(g * 17);
			out->b = (uint8_t)(b * 17);
			out->a = 255;
			return 1;
		}
		if (len == 7 || len == 9) {
			int r1 = dbx_hex_val(buf[1]), r2 = dbx_hex_val(buf[2]);
			int g1 = dbx_hex_val(buf[3]), g2 = dbx_hex_val(buf[4]);
			int b1 = dbx_hex_val(buf[5]), b2 = dbx_hex_val(buf[6]);
			if (r1 < 0 || r2 < 0 || g1 < 0 || g2 < 0 || b1 < 0 || b2 < 0) {
				return 0;
			}
			out->r = (uint8_t)(r1 * 16 + r2);
			out->g = (uint8_t)(g1 * 16 + g2);
			out->b = (uint8_t)(b1 * 16 + b2);
			if (len == 9) {
				int a1 = dbx_hex_val(buf[7]), a2 = dbx_hex_val(buf[8]);
				if (a1 < 0 || a2 < 0) {
					return 0;
				}
				out->a = (uint8_t)(a1 * 16 + a2);
			} else {
				out->a = 255;
			}
			return 1;
		}
		return 0;
	}

	if (strncmp(buf, "rgb(", 4) == 0 || strncmp(buf, "rgba(", 5) == 0) {
		const char *p = strchr(buf, '(');
		if (!p) {
			return 0;
		}
		int r = 0, g = 0, b = 0;
		float a = 1.0f;
		int n = sscanf(p + 1, " %d , %d , %d , %f", &r, &g, &b, &a);
		if (n < 3) {
			return 0;
		}
		if (r < 0) r = 0;
		if (r > 255) r = 255;
		if (g < 0) g = 0;
		if (g > 255) g = 255;
		if (b < 0) b = 0;
		if (b > 255) b = 255;
		if (a < 0.0f) a = 0.0f;
		if (a > 1.0f) a = 1.0f;
		out->r = (uint8_t)r;
		out->g = (uint8_t)g;
		out->b = (uint8_t)b;
		out->a = (uint8_t)(a * 255.0f + 0.5f);
		return 1;
	}

	static const struct {
		const char *name;
		uint8_t r, g, b, a;
	} named[] = {
	    {"black", 0, 0, 0, 255},
	    {"white", 255, 255, 255, 255},
	    {"red", 255, 0, 0, 255},
	    {"green", 0, 128, 0, 255},
	    {"blue", 0, 0, 255, 255},
	    {"yellow", 255, 255, 0, 255},
	    {"cyan", 0, 255, 255, 255},
	    {"magenta", 255, 0, 255, 255},
	    {"gray", 128, 128, 128, 255},
	    {"grey", 128, 128, 128, 255},
	    {"orange", 255, 165, 0, 255},
	    {"purple", 128, 0, 128, 255},
	    {"transparent", 0, 0, 0, 0},
	    {NULL, 0, 0, 0, 0},
	};
	for (size_t i = 0; named[i].name; i++) {
		if (strcmp(buf, named[i].name) == 0) {
			out->r = named[i].r;
			out->g = named[i].g;
			out->b = named[i].b;
			out->a = named[i].a;
			return 1;
		}
	}
	return 0;
}

static int dbx_parse_px(const char *val, float *out) {
	if (!val || !out) {
		return 0;
	}
	while (dbx_is_space((unsigned char)*val)) {
		val++;
	}
	char *end = NULL;
	double v = strtod(val, &end);
	if (end == val) {
		return 0;
	}
	if (strncmp(end, "rem", 3) == 0 || strncmp(end, "em", 2) == 0) {
		v *= DBX_DEFAULT_FONT_SIZE;
	}
	*out = (float)v;
	return 1;
}

static void dbx_parse_box_edges(const char *val, float *top, float *right, float *bottom, float *left) {
	float v[4] = {0, 0, 0, 0};
	int count = 0;
	const char *p = val;
	while (*p && count < 4) {
		while (*p && dbx_is_space((unsigned char)*p)) {
			p++;
		}
		if (!*p) {
			break;
		}
		char *end = NULL;
		double num = strtod(p, &end);
		if (end == p) {
			break;
		}
		if (strncmp(end, "rem", 3) == 0) {
			num *= DBX_DEFAULT_FONT_SIZE;
			end += 3;
		} else if (strncmp(end, "em", 2) == 0) {
			num *= DBX_DEFAULT_FONT_SIZE;
			end += 2;
		} else if (strncmp(end, "px", 2) == 0) {
			end += 2;
		}
		v[count++] = (float)num;
		p = end;
	}
	if (count == 1) {
		*top = *right = *bottom = *left = v[0];
	} else if (count == 2) {
		*top = *bottom = v[0];
		*right = *left = v[1];
	} else if (count == 3) {
		*top = v[0];
		*right = *left = v[1];
		*bottom = v[2];
	} else if (count == 4) {
		*top = v[0];
		*right = v[1];
		*bottom = v[2];
		*left = v[3];
	}
}

static void dbx_apply_decl(dbx_style *st, const char *prop, const char *val) {
	if (!st || !prop || !val) {
		return;
	}
	if (dbx_str_eq_ci(prop, "display")) {
		if (dbx_str_eq_ci(val, "none")) {
			st->display = DBX_DISPLAY_NONE;
		} else if (dbx_str_eq_ci(val, "flex")) {
			st->display = DBX_DISPLAY_FLEX;
		} else if (dbx_str_eq_ci(val, "inline") || dbx_str_eq_ci(val, "inline-block")) {
			st->display = DBX_DISPLAY_INLINE;
		} else if (dbx_str_eq_ci(val, "block") || dbx_str_eq_ci(val, "grid")) {
			st->display = DBX_DISPLAY_BLOCK;
		}
	} else if (dbx_str_eq_ci(prop, "flex-direction")) {
		if (dbx_str_eq_ci(val, "column") || dbx_str_eq_ci(val, "column-reverse")) {
			st->flex_direction = DBX_FLEX_COLUMN;
		} else {
			st->flex_direction = DBX_FLEX_ROW;
		}
	} else if (dbx_str_eq_ci(prop, "gap")) {
		float g = 0.0f;
		if (dbx_parse_px(val, &g) && g >= 0.0f) {
			st->gap = g;
		}
	} else if (dbx_str_eq_ci(prop, "width")) {
		if (!dbx_str_eq_ci(val, "auto") && strchr(val, '%') == NULL) {
			float w = 0.0f;
			if (dbx_parse_px(val, &w) && w >= 0.0f) {
				st->width = w;
				st->has_width = 1;
			}
		}
	} else if (dbx_str_eq_ci(prop, "height")) {
		if (!dbx_str_eq_ci(val, "auto") && strchr(val, '%') == NULL) {
			float h = 0.0f;
			if (dbx_parse_px(val, &h) && h >= 0.0f) {
				st->height = h;
				st->has_height = 1;
			}
		}
	} else if (dbx_str_eq_ci(prop, "padding")) {
		dbx_parse_box_edges(val, &st->padding_top, &st->padding_right, &st->padding_bottom,
		                    &st->padding_left);
	} else if (dbx_str_eq_ci(prop, "padding-top")) {
		dbx_parse_px(val, &st->padding_top);
	} else if (dbx_str_eq_ci(prop, "padding-right")) {
		dbx_parse_px(val, &st->padding_right);
	} else if (dbx_str_eq_ci(prop, "padding-bottom")) {
		dbx_parse_px(val, &st->padding_bottom);
	} else if (dbx_str_eq_ci(prop, "padding-left")) {
		dbx_parse_px(val, &st->padding_left);
	} else if (dbx_str_eq_ci(prop, "margin")) {
		dbx_parse_box_edges(val, &st->margin_top, &st->margin_right, &st->margin_bottom,
		                    &st->margin_left);
	} else if (dbx_str_eq_ci(prop, "margin-top")) {
		dbx_parse_px(val, &st->margin_top);
	} else if (dbx_str_eq_ci(prop, "margin-right")) {
		dbx_parse_px(val, &st->margin_right);
	} else if (dbx_str_eq_ci(prop, "margin-bottom")) {
		dbx_parse_px(val, &st->margin_bottom);
	} else if (dbx_str_eq_ci(prop, "margin-left")) {
		dbx_parse_px(val, &st->margin_left);
	} else if (dbx_str_eq_ci(prop, "border")) {
		/* Parse e.g. "1px solid #334455" */
		float bw = 0.0f;
		if (dbx_parse_px(val, &bw) && bw > 0.0f) {
			st->border_width = bw;
			st->has_border = 1;
			const char *p = val;
			while (*p) {
				while (*p && dbx_is_space((unsigned char)*p)) {
					p++;
				}
				const char *tok = p;
				while (*p && !dbx_is_space((unsigned char)*p)) {
					p++;
				}
				size_t tlen = (size_t)(p - tok);
				if (tlen > 0 && tlen < 64) {
					char cbuf[64];
					memcpy(cbuf, tok, tlen);
					cbuf[tlen] = '\0';
					dbx_color c;
					if (dbx_color_parse(cbuf, &c)) {
						st->border_color = c;
					}
				}
			}
		} else if (dbx_str_eq_ci(val, "none") || dbx_str_eq_ci(val, "0")) {
			st->border_width = 0.0f;
			st->has_border = 0;
		}
	} else if (dbx_str_eq_ci(prop, "background") || dbx_str_eq_ci(prop, "background-color")) {
		dbx_color c;
		if (dbx_color_parse(val, &c)) {
			st->background = c;
			st->has_background = 1;
		}
	} else if (dbx_str_eq_ci(prop, "color")) {
		dbx_color c;
		if (dbx_color_parse(val, &c)) {
			st->color = c;
			st->has_color = 1;
		}
	} else if (dbx_str_eq_ci(prop, "font-size")) {
		float fs = 0.0f;
		if (dbx_parse_px(val, &fs) && fs > 0.0f) {
			st->font_size = fs;
		}
	}
}

static int dbx_rule_add_decl(dbx_document *doc, dbx_css_rule *rule, const char *prop, size_t plen,
                             const char *val, size_t vlen) {
	if (rule->decl_count == rule->decl_cap) {
		size_t ncap = rule->decl_cap == 0 ? 4 : rule->decl_cap * 2;
		dbx_css_decl *nd = (dbx_css_decl *)realloc(rule->decls, ncap * sizeof(dbx_css_decl));
		if (!nd) {
			return -1;
		}
		rule->decls = nd;
		rule->decl_cap = ncap;
	}
	char *p = dbx_arena_strndup_lower(doc, prop, plen);
	char *v = dbx_arena_strndup(doc, val, vlen);
	if (!p || !v) {
		return -1;
	}
	rule->decls[rule->decl_count].prop = p;
	rule->decls[rule->decl_count].value = v;
	rule->decl_count++;
	return 0;
}

static void dbx_parse_decl_list(dbx_document *doc, const char *body, size_t body_len,
                                dbx_css_rule *rule, dbx_style *inline_target) {
	size_t i = 0;
	while (i < body_len) {
		size_t semi = i;
		while (semi < body_len && body[semi] != ';') {
			semi++;
		}
		const char *decl = NULL;
		size_t dlen = 0;
		dbx_trim_slice(body + i, semi - i, &decl, &dlen);
		if (dlen > 0) {
			const char *colon = (const char *)memchr(decl, ':', dlen);
			if (colon) {
				const char *p = NULL;
				size_t plen = 0;
				const char *v = NULL;
				size_t vlen = 0;
				dbx_trim_slice(decl, (size_t)(colon - decl), &p, &plen);
				dbx_trim_slice(colon + 1, dlen - (size_t)(colon - decl) - 1, &v, &vlen);
				if (plen > 0 && vlen > 0) {
					if (rule) {
						dbx_rule_add_decl(doc, rule, p, plen, v, vlen);
					} else if (inline_target) {
						char *pstr = dbx_arena_strndup_lower(doc, p, plen);
						char *vstr = dbx_arena_strndup(doc, v, vlen);
						if (pstr && vstr) {
							dbx_apply_decl(inline_target, pstr, vstr);
						}
					}
				}
			}
		}
		i = semi + 1;
	}
}

static int dbx_add_css_rule(dbx_document *doc, const char *sel, size_t slen, const char *body,
                            size_t body_len) {
	const char *ts = NULL;
	size_t tlen = 0;
	dbx_trim_slice(sel, slen, &ts, &tlen);
	if (tlen == 0) {
		return 0;
	}
	if (doc->rule_count == doc->rule_cap) {
		size_t ncap = doc->rule_cap == 0 ? 16 : doc->rule_cap * 2;
		dbx_css_rule *nr = (dbx_css_rule *)realloc(doc->rules, ncap * sizeof(dbx_css_rule));
		if (!nr) {
			return -1;
		}
		doc->rules = nr;
		doc->rule_cap = ncap;
	}
	dbx_css_rule *r = &doc->rules[doc->rule_count];
	memset(r, 0, sizeof(*r));
	r->selector = dbx_arena_strndup(doc, ts, tlen);
	if (!r->selector) {
		return -1;
	}
	if (ts[0] == '#') {
		r->kind = DBX_SEL_ID;
		r->target = dbx_arena_strndup(doc, ts + 1, tlen - 1);
		r->specificity = 100;
	} else if (ts[0] == '.') {
		r->kind = DBX_SEL_CLASS;
		r->target = dbx_arena_strndup(doc, ts + 1, tlen - 1);
		r->specificity = 10;
	} else if (tlen == 1 && ts[0] == '*') {
		r->kind = DBX_SEL_UNIVERSAL;
		r->target = dbx_arena_strndup(doc, "*", 1);
		r->specificity = 0;
	} else {
		r->kind = DBX_SEL_TAG;
		r->target = dbx_arena_strndup_lower(doc, ts, tlen);
		r->specificity = 1;
	}
	if (!r->target) {
		return -1;
	}
	r->order = doc->rule_count;
	dbx_parse_decl_list(doc, body, body_len, r, NULL);
	doc->rule_count++;
	return 0;
}

int dbx_doc_parse_css(dbx_document *doc, const char *css, size_t len) {
	if (!doc || !css) {
		return -1;
	}
	size_t i = 0;
	while (i < len) {
		/* Skip whitespace and comments */
		while (i < len) {
			if (dbx_is_space((unsigned char)css[i])) {
				i++;
			} else if (i + 1 < len && css[i] == '/' && css[i + 1] == '*') {
				i += 2;
				while (i + 1 < len && !(css[i] == '*' && css[i + 1] == '/')) {
					i++;
				}
				i = (i + 1 < len) ? i + 2 : len;
			} else {
				break;
			}
		}
		if (i >= len) {
			break;
		}
		/* Skip at-rules (@media, @keyframes, etc.) */
		if (css[i] == '@') {
			while (i < len && css[i] != '{' && css[i] != ';') {
				i++;
			}
			if (i < len && css[i] == '{') {
				int depth = 1;
				i++;
				while (i < len && depth > 0) {
					if (css[i] == '{') {
						depth++;
					} else if (css[i] == '}') {
						depth--;
					}
					i++;
				}
			} else if (i < len) {
				i++;
			}
			continue;
		}
		size_t sel_start = i;
		while (i < len && css[i] != '{') {
			i++;
		}
		if (i >= len) {
			break;
		}
		size_t sel_len = i - sel_start;
		i++; /* skip '{' */
		size_t body_start = i;
		int depth = 1;
		while (i < len && depth > 0) {
			if (css[i] == '{') {
				depth++;
			} else if (css[i] == '}') {
				depth--;
				if (depth == 0) {
					break;
				}
			}
			i++;
		}
		size_t body_len = i - body_start;
		if (i < len && css[i] == '}') {
			i++;
		}

		/* Split comma-separated selectors */
		size_t s0 = 0;
		for (size_t k = 0; k <= sel_len; k++) {
			if (k == sel_len || css[sel_start + k] == ',') {
				if (dbx_add_css_rule(doc, css + sel_start + s0, k - s0, css + body_start,
				                     body_len) != 0) {
					return -1;
				}
				s0 = k + 1;
			}
		}
	}
	return 0;
}

static int dbx_node_has_class(const dbx_node *n, const char *cls) {
	if (!n->class_name || !cls || !*cls) {
		return 0;
	}
	size_t clen = strlen(cls);
	const char *p = n->class_name;
	while (*p) {
		while (*p && dbx_is_space((unsigned char)*p)) {
			p++;
		}
		const char *tok = p;
		while (*p && !dbx_is_space((unsigned char)*p)) {
			p++;
		}
		if ((size_t)(p - tok) == clen && memcmp(tok, cls, clen) == 0) {
			return 1;
		}
	}
	return 0;
}

static int dbx_rule_matches(const dbx_css_rule *r, const dbx_node *n) {
	if (n->kind != DBX_NODE_ELEMENT || !r->target) {
		return 0;
	}
	switch (r->kind) {
	case DBX_SEL_UNIVERSAL:
		return 1;
	case DBX_SEL_TAG:
		return n->tag && strcmp(n->tag, r->target) == 0;
	case DBX_SEL_CLASS:
		return dbx_node_has_class(n, r->target);
	case DBX_SEL_ID:
		return n->id && strcmp(n->id, r->target) == 0;
	}
	return 0;
}

static void dbx_compute_node_styles(dbx_document *doc, dbx_node *n, const dbx_style *parent_style) {
	if (!n) {
		return;
	}
	if (n->kind == DBX_NODE_ELEMENT) {
		dbx_style_init_defaults(&n->style, n->tag);
		if (parent_style) {
			n->style.color = parent_style->color;
			n->style.has_color = parent_style->has_color;
			if (!n->tag || (strcmp(n->tag, "h1") != 0 && strcmp(n->tag, "h2") != 0 &&
			                strcmp(n->tag, "h3") != 0)) {
				n->style.font_size = parent_style->font_size;
			}
		}
		/* Apply matching rules in ascending (specificity, order) */
		int best_spec[4] = {0, 1, 10, 100};
		for (int pass = 0; pass < 4; pass++) {
			for (size_t i = 0; i < doc->rule_count; i++) {
				const dbx_css_rule *r = &doc->rules[i];
				if (r->specificity != best_spec[pass]) {
					continue;
				}
				if (!dbx_rule_matches(r, n)) {
					continue;
				}
				for (size_t d = 0; d < r->decl_count; d++) {
					dbx_apply_decl(&n->style, r->decls[d].prop, r->decls[d].value);
				}
			}
		}
		/* Inline style always wins */
		if (n->inline_style && n->inline_style[0] != '\0') {
			dbx_parse_decl_list(doc, n->inline_style, strlen(n->inline_style), NULL, &n->style);
		}
	} else if (n->kind == DBX_NODE_TEXT && parent_style) {
		n->style = *parent_style;
	}

	for (dbx_node *c = n->first_child; c; c = c->next_sibling) {
		dbx_compute_node_styles(doc, c, &n->style);
	}
}

int dbx_doc_compute_styles(dbx_document *doc) {
	if (!doc || !doc->root) {
		return -1;
	}
	dbx_compute_node_styles(doc, doc->root, NULL);
	return 0;
}

static int dbx_add_box(dbx_document *doc, const dbx_node *node, int parent_idx) {
	if (doc->box_count == doc->box_cap) {
		size_t ncap = doc->box_cap == 0 ? 32 : doc->box_cap * 2;
		dbx_layout_box *nb = (dbx_layout_box *)realloc(doc->boxes, ncap * sizeof(dbx_layout_box));
		if (!nb) {
			return -1;
		}
		doc->boxes = nb;
		doc->box_cap = ncap;
	}
	int idx = (int)doc->box_count++;
	dbx_layout_box *b = &doc->boxes[idx];
	memset(b, 0, sizeof(*b));
	b->node = node;
	b->parent_idx = parent_idx;
	b->first_child_idx = -1;
	b->next_sibling_idx = -1;
	if (parent_idx >= 0) {
		dbx_layout_box *p = &doc->boxes[parent_idx];
		if (p->first_child_idx < 0) {
			p->first_child_idx = idx;
		} else {
			int sib = p->first_child_idx;
			while (doc->boxes[sib].next_sibling_idx >= 0) {
				sib = doc->boxes[sib].next_sibling_idx;
			}
			doc->boxes[sib].next_sibling_idx = idx;
		}
	}
	return idx;
}

static int dbx_layout_node(dbx_document *doc, const dbx_node *n, int parent_idx, float avail_x,
                           float avail_y, float avail_w) {
	if (!n) {
		return -1;
	}
	if (n->kind == DBX_NODE_ELEMENT && n->style.display == DBX_DISPLAY_NONE) {
		return -1;
	}

	const dbx_style *st = &n->style;
	if (n->kind == DBX_NODE_TEXT) {
		int idx = dbx_add_box(doc, n, parent_idx);
		if (idx < 0) {
			return -1;
		}
		size_t tlen = n->text ? strlen(n->text) : 0;
		float fs = st->font_size > 0.0f ? st->font_size : DBX_DEFAULT_FONT_SIZE;
		float cw = fs * DBX_CHAR_WIDTH_RATIO;
		float line_h = fs * DBX_LINE_HEIGHT_RATIO;
		float est_w = (float)tlen * cw;
		float lines = 1.0f;
		if (avail_w > 0.0f && est_w > avail_w) {
			lines = ceilf(est_w / avail_w);
			est_w = avail_w;
		}
		dbx_layout_box *b = &doc->boxes[idx];
		b->x = avail_x;
		b->y = avail_y;
		b->w = est_w;
		b->h = lines * line_h;
		b->content_x = b->x;
		b->content_y = b->y;
		b->content_w = b->w;
		b->content_h = b->h;
		return idx;
	}

	int idx = dbx_add_box(doc, n, parent_idx);
	if (idx < 0) {
		return -1;
	}

	float ml = st->margin_left;
	float mr = st->margin_right;
	float mt = st->margin_top;
	float mb = st->margin_bottom;
	float pl = st->padding_left;
	float pr = st->padding_right;
	float pt = st->padding_top;
	float pb = st->padding_bottom;
	float bw = st->has_border ? st->border_width : 0.0f;

	float x = avail_x + ml;
	float y = avail_y + mt;
	float outer_w = st->has_width ? st->width : (avail_w - ml - mr);
	if (outer_w < 0.0f) {
		outer_w = 0.0f;
	}
	float content_x = x + bw + pl;
	float content_y = y + bw + pt;
	float content_w = outer_w - 2.0f * bw - pl - pr;
	if (content_w < 0.0f) {
		content_w = 0.0f;
	}

	doc->boxes[idx].x = x;
	doc->boxes[idx].y = y;
	doc->boxes[idx].w = outer_w;
	doc->boxes[idx].content_x = content_x;
	doc->boxes[idx].content_y = content_y;
	doc->boxes[idx].content_w = content_w;

	int is_flex_row = (st->display == DBX_DISPLAY_FLEX && st->flex_direction == DBX_FLEX_ROW);
	int is_flex_col = (st->display == DBX_DISPLAY_FLEX && st->flex_direction == DBX_FLEX_COLUMN);
	float gap = (st->display == DBX_DISPLAY_FLEX) ? st->gap : 0.0f;

	float cur_y = content_y;
	float max_child_h = 0.0f;

	if (is_flex_row) {
		/* Count visible children to distribute width when children omit explicit width */
		size_t vis = 0;
		for (const dbx_node *c = n->first_child; c; c = c->next_sibling) {
			if (c->kind == DBX_NODE_ELEMENT && c->style.display == DBX_DISPLAY_NONE) {
				continue;
			}
			vis++;
		}
		float total_gap = (vis > 1) ? gap * (float)(vis - 1) : 0.0f;
		float share_w = (vis > 0) ? (content_w - total_gap) / (float)vis : content_w;
		if (share_w < 0.0f) {
			share_w = 0.0f;
		}
		float cur_x = content_x;
		size_t placed = 0;
		for (const dbx_node *c = n->first_child; c; c = c->next_sibling) {
			if (c->kind == DBX_NODE_ELEMENT && c->style.display == DBX_DISPLAY_NONE) {
				continue;
			}
			float slot_w = (c->kind == DBX_NODE_ELEMENT && c->style.has_width)
			                   ? c->style.width + c->style.margin_left + c->style.margin_right
			                   : share_w;
			int cidx = dbx_layout_node(doc, c, idx, cur_x, content_y, slot_w);
			if (cidx >= 0) {
				dbx_layout_box *cb = &doc->boxes[cidx];
				float ch_total = cb->h + c->style.margin_top + c->style.margin_bottom;
				if (ch_total > max_child_h) {
					max_child_h = ch_total;
				}
				cur_x += cb->w + c->style.margin_left + c->style.margin_right;
				placed++;
				if (placed < vis) {
					cur_x += gap;
				}
			}
		}
		cur_y = content_y + max_child_h;
	} else {
		int first = 1;
		for (const dbx_node *c = n->first_child; c; c = c->next_sibling) {
			if (c->kind == DBX_NODE_ELEMENT && c->style.display == DBX_DISPLAY_NONE) {
				continue;
			}
			if (!first && is_flex_col) {
				cur_y += gap;
			}
			first = 0;
			int cidx = dbx_layout_node(doc, c, idx, content_x, cur_y, content_w);
			if (cidx >= 0) {
				dbx_layout_box *cb = &doc->boxes[cidx];
				cur_y += cb->h + c->style.margin_top + c->style.margin_bottom;
			}
		}
	}

	float content_h = cur_y - content_y;
	if (content_h < 0.0f) {
		content_h = 0.0f;
	}
	float outer_h = st->has_height ? st->height : (content_h + 2.0f * bw + pt + pb);
	doc->boxes[idx].content_h = content_h;
	doc->boxes[idx].h = outer_h;
	(void)mb;
	return idx;
}

int dbx_doc_layout(dbx_document *doc, float viewport_w, float viewport_h) {
	if (!doc || !doc->root) {
		return -1;
	}
	doc->box_count = 0;
	doc->viewport_w = viewport_w;
	doc->viewport_h = viewport_h;
	int root_idx = dbx_layout_node(doc, doc->root, -1, 0.0f, 0.0f, viewport_w);
	if (root_idx < 0) {
		return -1;
	}
	if (doc->boxes[root_idx].h < viewport_h) {
		doc->boxes[root_idx].h = viewport_h;
	}
	return 0;
}

static int dbx_push_cmd(dbx_document *doc, dbx_draw_cmd cmd) {
	if (doc->cmd_count == doc->cmd_cap) {
		size_t ncap = doc->cmd_cap == 0 ? 64 : doc->cmd_cap * 2;
		dbx_draw_cmd *nc = (dbx_draw_cmd *)realloc(doc->cmds, ncap * sizeof(dbx_draw_cmd));
		if (!nc) {
			return -1;
		}
		doc->cmds = nc;
		doc->cmd_cap = ncap;
	}
	doc->cmds[doc->cmd_count++] = cmd;
	return 0;
}

static int dbx_emit_box(dbx_document *doc, int box_idx) {
	if (box_idx < 0 || (size_t)box_idx >= doc->box_count) {
		return 0;
	}
	const dbx_layout_box *b = &doc->boxes[box_idx];
	const dbx_node *n = b->node;
	const dbx_style *st = &n->style;

	if (n->kind == DBX_NODE_DOCUMENT) {
		dbx_draw_cmd clip;
		memset(&clip, 0, sizeof(clip));
		clip.kind = DBX_DRAW_CLIP;
		clip.x = 0.0f;
		clip.y = 0.0f;
		clip.w = doc->viewport_w;
		clip.h = doc->viewport_h;
		clip.node = n;
		if (dbx_push_cmd(doc, clip) != 0) {
			return -1;
		}
	} else if (n->kind == DBX_NODE_ELEMENT) {
		if (st->has_background && st->background.a > 0) {
			dbx_draw_cmd rect;
			memset(&rect, 0, sizeof(rect));
			rect.kind = DBX_DRAW_RECT;
			rect.x = b->x;
			rect.y = b->y;
			rect.w = b->w;
			rect.h = b->h;
			rect.color = st->background;
			rect.node = n;
			if (dbx_push_cmd(doc, rect) != 0) {
				return -1;
			}
		}
		if (st->has_border && st->border_width > 0.0f) {
			dbx_draw_cmd brd;
			memset(&brd, 0, sizeof(brd));
			brd.kind = DBX_DRAW_BORDER;
			brd.x = b->x;
			brd.y = b->y;
			brd.w = b->w;
			brd.h = b->h;
			brd.color = st->border_color;
			brd.stroke_width = st->border_width;
			brd.node = n;
			if (dbx_push_cmd(doc, brd) != 0) {
				return -1;
			}
		}
		if (n->tag && strcmp(n->tag, "img") == 0) {
			dbx_draw_cmd img;
			memset(&img, 0, sizeof(img));
			img.kind = DBX_DRAW_IMAGE;
			img.x = b->x;
			img.y = b->y;
			img.w = b->w;
			img.h = b->h;
			img.text = n->src ? n->src : "";
			img.node = n;
			if (dbx_push_cmd(doc, img) != 0) {
				return -1;
			}
		}
	} else if (n->kind == DBX_NODE_TEXT && n->text && n->text[0] != '\0') {
		dbx_draw_cmd txt;
		memset(&txt, 0, sizeof(txt));
		txt.kind = DBX_DRAW_TEXT;
		txt.x = b->x;
		txt.y = b->y;
		txt.w = b->w;
		txt.h = b->h;
		txt.color = st->color;
		txt.font_size = st->font_size;
		txt.text = n->text;
		txt.node = n;
		if (dbx_push_cmd(doc, txt) != 0) {
			return -1;
		}
	}

	int child = b->first_child_idx;
	while (child >= 0) {
		if (dbx_emit_box(doc, child) != 0) {
			return -1;
		}
		child = doc->boxes[child].next_sibling_idx;
	}
	return 0;
}

int dbx_doc_emit_draw_list(dbx_document *doc) {
	if (!doc) {
		return -1;
	}
	doc->cmd_count = 0;
	if (doc->box_count == 0) {
		return 0;
	}
	return dbx_emit_box(doc, 0);
}

int dbx_doc_pipeline(dbx_document *doc, const char *html, size_t len, float viewport_w,
                     float viewport_h) {
	if (dbx_doc_parse_html(doc, html, len) != 0) {
		return -1;
	}
	if (dbx_doc_compute_styles(doc) != 0) {
		return -1;
	}
	if (dbx_doc_layout(doc, viewport_w, viewport_h) != 0) {
		return -1;
	}
	if (dbx_doc_emit_draw_list(doc) != 0) {
		return -1;
	}
	return 0;
}

const char *dbx_draw_cmd_kind_name(dbx_draw_cmd_kind kind) {
	switch (kind) {
	case DBX_DRAW_RECT:
		return "RECT";
	case DBX_DRAW_BORDER:
		return "BORDER";
	case DBX_DRAW_TEXT:
		return "TEXT";
	case DBX_DRAW_IMAGE:
		return "IMAGE";
	case DBX_DRAW_CLIP:
		return "CLIP";
	}
	return "UNKNOWN";
}

static const dbx_node *dbx_find_by_id_rec(const dbx_node *n, const char *id) {
	if (!n) {
		return NULL;
	}
	if (n->kind == DBX_NODE_ELEMENT && n->id && strcmp(n->id, id) == 0) {
		return n;
	}
	for (const dbx_node *c = n->first_child; c; c = c->next_sibling) {
		const dbx_node *found = dbx_find_by_id_rec(c, id);
		if (found) {
			return found;
		}
	}
	return NULL;
}

const dbx_node *dbx_doc_find_by_id(const dbx_document *doc, const char *id) {
	if (!doc || !doc->root || !id) {
		return NULL;
	}
	return dbx_find_by_id_rec(doc->root, id);
}

const dbx_layout_box *dbx_doc_find_box_for_node(const dbx_document *doc, const dbx_node *node) {
	if (!doc || !node) {
		return NULL;
	}
	for (size_t i = 0; i < doc->box_count; i++) {
		if (doc->boxes[i].node == node) {
			return &doc->boxes[i];
		}
	}
	return NULL;
}
