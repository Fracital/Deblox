#ifndef DEBLOX_HTML_H
#define DEBLOX_HTML_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct dbx_color {
	uint8_t r;
	uint8_t g;
	uint8_t b;
	uint8_t a;
} dbx_color;

typedef enum dbx_display {
	DBX_DISPLAY_BLOCK = 0,
	DBX_DISPLAY_FLEX = 1,
	DBX_DISPLAY_INLINE = 2,
	DBX_DISPLAY_NONE = 3
} dbx_display;

typedef enum dbx_flex_dir {
	DBX_FLEX_ROW = 0,
	DBX_FLEX_COLUMN = 1
} dbx_flex_dir;

typedef enum dbx_node_kind {
	DBX_NODE_DOCUMENT = 0,
	DBX_NODE_ELEMENT = 1,
	DBX_NODE_TEXT = 2
} dbx_node_kind;

typedef struct dbx_style {
	dbx_display display;
	dbx_flex_dir flex_direction;
	float gap;
	float width;
	int has_width;
	float height;
	int has_height;
	float padding_top;
	float padding_right;
	float padding_bottom;
	float padding_left;
	float margin_top;
	float margin_right;
	float margin_bottom;
	float margin_left;
	float border_width;
	dbx_color border_color;
	int has_border;
	dbx_color background;
	int has_background;
	dbx_color color;
	int has_color;
	float font_size;
} dbx_style;

typedef struct dbx_attr {
	char *name;
	char *value;
} dbx_attr;

typedef struct dbx_node {
	dbx_node_kind kind;
	char *tag;
	char *text;
	char *id;
	char *class_name;
	char *inline_style;
	char *href;
	char *src;
	dbx_attr *attrs;
	size_t attr_count;
	size_t attr_cap;
	struct dbx_node *parent;
	struct dbx_node *first_child;
	struct dbx_node *last_child;
	struct dbx_node *next_sibling;
	dbx_style style;
} dbx_node;

typedef enum dbx_selector_kind {
	DBX_SEL_UNIVERSAL = 0,
	DBX_SEL_TAG = 1,
	DBX_SEL_CLASS = 2,
	DBX_SEL_ID = 3
} dbx_selector_kind;

typedef struct dbx_css_decl {
	char *prop;
	char *value;
} dbx_css_decl;

typedef struct dbx_css_rule {
	char *selector;
	dbx_selector_kind kind;
	char *target;
	int specificity;
	size_t order;
	dbx_css_decl *decls;
	size_t decl_count;
	size_t decl_cap;
} dbx_css_rule;

typedef struct dbx_layout_box {
	const dbx_node *node;
	float x;
	float y;
	float w;
	float h;
	float content_x;
	float content_y;
	float content_w;
	float content_h;
	int parent_idx;
	int first_child_idx;
	int next_sibling_idx;
} dbx_layout_box;

typedef enum dbx_draw_cmd_kind {
	DBX_DRAW_RECT = 0,
	DBX_DRAW_BORDER = 1,
	DBX_DRAW_TEXT = 2,
	DBX_DRAW_IMAGE = 3,
	DBX_DRAW_CLIP = 4
} dbx_draw_cmd_kind;

typedef struct dbx_draw_cmd {
	dbx_draw_cmd_kind kind;
	float x;
	float y;
	float w;
	float h;
	dbx_color color;
	float stroke_width;
	float font_size;
	const char *text;
	const dbx_node *node;
} dbx_draw_cmd;

typedef struct dbx_arena_chunk dbx_arena_chunk;

typedef struct dbx_document {
	dbx_arena_chunk *arena_head;
	dbx_node *root;
	size_t node_count;
	size_t element_count;
	size_t text_count;
	dbx_css_rule *rules;
	size_t rule_count;
	size_t rule_cap;
	dbx_layout_box *boxes;
	size_t box_count;
	size_t box_cap;
	dbx_draw_cmd *cmds;
	size_t cmd_count;
	size_t cmd_cap;
	float viewport_w;
	float viewport_h;
} dbx_document;

dbx_document *dbx_doc_create(void);
void dbx_doc_destroy(dbx_document *doc);

int dbx_doc_parse_html(dbx_document *doc, const char *html, size_t len);
int dbx_doc_parse_css(dbx_document *doc, const char *css, size_t len);
int dbx_doc_compute_styles(dbx_document *doc);
int dbx_doc_layout(dbx_document *doc, float viewport_w, float viewport_h);
int dbx_doc_emit_draw_list(dbx_document *doc);
int dbx_doc_pipeline(dbx_document *doc, const char *html, size_t len, float viewport_w, float viewport_h);

const char *dbx_draw_cmd_kind_name(dbx_draw_cmd_kind kind);
int dbx_color_parse(const char *s, dbx_color *out);
const dbx_node *dbx_doc_find_by_id(const dbx_document *doc, const char *id);
const dbx_layout_box *dbx_doc_find_box_for_node(const dbx_document *doc, const dbx_node *node);

#ifdef __cplusplus
}
#endif

#endif /* DEBLOX_HTML_H */
