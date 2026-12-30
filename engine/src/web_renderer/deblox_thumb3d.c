/*
 * engine/src/web_renderer/deblox_thumb3d.c
 *
 * Pure-C11 Wavefront OBJ/MTL and modern Roblox assets-thumbnail-3d
 * camera/AABB manifest JSON parser.
 */
#include "deblox_thumb3d.h"

#include <ctype.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>

void dbx_thumb3d_init(dbx_thumb3d_mesh *mesh) {
	if (!mesh) {
		return;
	}
	memset(mesh, 0, sizeof(*mesh));
}

void dbx_thumb3d_free(dbx_thumb3d_mesh *mesh) {
	if (!mesh) {
		return;
	}
	free(mesh->vertices);
	free(mesh->texcoords);
	free(mesh->normals);
	free(mesh->faces);
	free(mesh->materials);
	memset(mesh, 0, sizeof(*mesh));
}

static int grow_array(void **ptr, size_t *cap, size_t needed, size_t elem_size) {
	if (needed <= *cap) {
		return 0;
	}
	size_t next_cap = (*cap == 0) ? 32 : *cap;
	while (next_cap < needed) {
		if (next_cap > SIZE_MAX / 2) {
			return -1;
		}
		next_cap *= 2;
	}
	if (next_cap > SIZE_MAX / elem_size) {
		return -1;
	}
	void *next = realloc(*ptr, next_cap * elem_size);
	if (!next) {
		return -1;
	}
	*ptr = next;
	*cap = next_cap;
	return 0;
}

static void copy_trimmed(char *dst, size_t dst_size, const char *src, size_t len) {
	if (!dst || dst_size == 0) {
		return;
	}
	while (len > 0 && isspace((unsigned char)src[0])) {
		src++;
		len--;
	}
	while (len > 0 && isspace((unsigned char)src[len - 1])) {
		len--;
	}
	if (len >= dst_size) {
		len = dst_size - 1;
	}
	if (len > 0) {
		memcpy(dst, src, len);
	}
	dst[len] = '\0';
}

static const char *skip_ws(const char *p, const char *end) {
	while (p < end && (*p == ' ' || *p == '\t' || *p == '\r')) {
		p++;
	}
	return p;
}

static int parse_float_token(const char **pp, const char *end, float *out) {
	const char *p = skip_ws(*pp, end);
	if (p >= end) {
		return -1;
	}
	char buf[64];
	size_t n = 0;
	while (p < end && !isspace((unsigned char)*p) && n + 1 < sizeof(buf)) {
		buf[n++] = *p++;
	}
	if (n == 0) {
		return -1;
	}
	buf[n] = '\0';
	char *parse_end = NULL;
	errno = 0;
	float v = strtof(buf, &parse_end);
	if (parse_end == buf || *parse_end != '\0' || errno == ERANGE) {
		return -1;
	}
	*out = v;
	*pp = p;
	return 0;
}

int32_t dbx_thumb3d_find_material(const dbx_thumb3d_mesh *mesh, const char *name) {
	if (!mesh || !name || name[0] == '\0') {
		return -1;
	}
	for (size_t i = 0; i < mesh->material_count; i++) {
		if (strcmp(mesh->materials[i].name, name) == 0) {
			return (int32_t)i;
		}
	}
	return -1;
}

static int32_t find_or_add_material(dbx_thumb3d_mesh *mesh, const char *name) {
	int32_t idx = dbx_thumb3d_find_material(mesh, name);
	if (idx >= 0) {
		return idx;
	}
	if (grow_array((void **)&mesh->materials, &mesh->material_cap, mesh->material_count + 1,
	               sizeof(*mesh->materials)) != 0) {
		return -1;
	}
	dbx_thumb3d_material *m = &mesh->materials[mesh->material_count];
	memset(m, 0, sizeof(*m));
	m->kd[0] = 0.8f;
	m->kd[1] = 0.8f;
	m->kd[2] = 0.8f;
	copy_trimmed(m->name, sizeof(m->name), name, strlen(name));
	return (int32_t)(mesh->material_count++);
}

int dbx_thumb3d_parse_mtl(dbx_thumb3d_mesh *mesh, const char *mtl, size_t len) {
	if (!mesh || (!mtl && len > 0)) {
		return -1;
	}
	const char *p = mtl;
	const char *end = mtl + len;
	int32_t cur_mat = -1;

	while (p < end) {
		const char *line_end = memchr(p, '\n', (size_t)(end - p));
		if (!line_end) {
			line_end = end;
		}
		const char *cur = skip_ws(p, line_end);
		if (cur < line_end && *cur != '#') {
			size_t rem = (size_t)(line_end - cur);
			if (rem > 7 && strncmp(cur, "newmtl", 6) == 0 && isspace((unsigned char)cur[6])) {
				char name[DBX_THUMB3D_NAME_MAX];
				copy_trimmed(name, sizeof(name), cur + 6, rem - 6);
				if (name[0] != '\0') {
					cur_mat = find_or_add_material(mesh, name);
					if (cur_mat < 0) {
						return -1;
					}
				}
			} else if (cur_mat >= 0 && rem > 3 && strncmp(cur, "Kd", 2) == 0 &&
			           isspace((unsigned char)cur[2])) {
				const char *np = cur + 2;
				float r = 0.0f, g = 0.0f, b = 0.0f;
				if (parse_float_token(&np, line_end, &r) == 0 &&
				    parse_float_token(&np, line_end, &g) == 0 &&
				    parse_float_token(&np, line_end, &b) == 0) {
					mesh->materials[cur_mat].kd[0] = r;
					mesh->materials[cur_mat].kd[1] = g;
					mesh->materials[cur_mat].kd[2] = b;
					mesh->materials[cur_mat].has_kd = 1;
				}
			} else if (cur_mat >= 0 && rem > 7 && strncmp(cur, "map_Kd", 6) == 0 &&
			           isspace((unsigned char)cur[6])) {
				const char *tp = skip_ws(cur + 6, line_end);
				/* Skip optional MTL texture flags such as -s, -o, -clamp if present. */
				while (tp < line_end && *tp == '-') {
					while (tp < line_end && !isspace((unsigned char)*tp)) {
						tp++;
					}
					tp = skip_ws(tp, line_end);
					while (tp < line_end &&
					       (isdigit((unsigned char)*tp) || *tp == '.' || *tp == '-' ||
					        strcmp(tp, "on") == 0)) {
						while (tp < line_end && !isspace((unsigned char)*tp)) {
							tp++;
						}
						tp = skip_ws(tp, line_end);
					}
				}
				if (tp < line_end) {
					copy_trimmed(mesh->materials[cur_mat].map_kd,
					             sizeof(mesh->materials[cur_mat].map_kd), tp,
					             (size_t)(line_end - tp));
					if (mesh->materials[cur_mat].map_kd[0] != '\0') {
						mesh->materials[cur_mat].has_map_kd = 1;
					}
				}
			}
		}
		p = (line_end < end) ? line_end + 1 : end;
	}
	return 0;
}

static int32_t resolve_obj_index(int64_t raw, size_t count) {
	if (raw == 0) {
		return -1;
	}
	int64_t idx = (raw > 0) ? (raw - 1) : ((int64_t)count + raw);
	if (idx < 0 || (size_t)idx >= count) {
		return -1;
	}
	return (int32_t)idx;
}

static int parse_face_corner(const char *tok, size_t tok_len, const dbx_thumb3d_mesh *mesh,
                             int32_t *out_v, int32_t *out_vt, int32_t *out_vn) {
	*out_v = -1;
	*out_vt = -1;
	*out_vn = -1;

	char buf[96];
	if (tok_len == 0 || tok_len >= sizeof(buf)) {
		return -1;
	}
	memcpy(buf, tok, tok_len);
	buf[tok_len] = '\0';

	char *s1 = strchr(buf, '/');
	char *s2 = s1 ? strchr(s1 + 1, '/') : NULL;
	if (s1) {
		*s1 = '\0';
	}
	if (s2) {
		*s2 = '\0';
	}

	if (buf[0] == '\0') {
		return -1;
	}
	char *endp = NULL;
	long long v_raw = strtoll(buf, &endp, 10);
	if (endp == buf || *endp != '\0') {
		return -1;
	}
	*out_v = resolve_obj_index((int64_t)v_raw, mesh->vertex_count);
	if (*out_v < 0) {
		return -1;
	}

	if (s1 && s1[1] != '\0') {
		long long vt_raw = strtoll(s1 + 1, &endp, 10);
		if (endp != s1 + 1 && *endp == '\0') {
			*out_vt = resolve_obj_index((int64_t)vt_raw, mesh->texcoord_count);
		}
	}
	if (s2 && s2[1] != '\0') {
		long long vn_raw = strtoll(s2 + 1, &endp, 10);
		if (endp != s2 + 1 && *endp == '\0') {
			*out_vn = resolve_obj_index((int64_t)vn_raw, mesh->normal_count);
		}
	}
	return 0;
}

int dbx_thumb3d_parse_obj(dbx_thumb3d_mesh *mesh, const char *obj, size_t len) {
	if (!mesh || (!obj && len > 0)) {
		return -1;
	}
	const char *p = obj;
	const char *end = obj + len;
	int32_t cur_mat = -1;

	while (p < end) {
		const char *line_end = memchr(p, '\n', (size_t)(end - p));
		if (!line_end) {
			line_end = end;
		}
		const char *cur = skip_ws(p, line_end);
		if (cur < line_end && *cur != '#') {
			size_t rem = (size_t)(line_end - cur);
			if (rem > 2 && cur[0] == 'v' && isspace((unsigned char)cur[1])) {
				const char *np = cur + 1;
				float x = 0.0f, y = 0.0f, z = 0.0f;
				if (parse_float_token(&np, line_end, &x) == 0 &&
				    parse_float_token(&np, line_end, &y) == 0 &&
				    parse_float_token(&np, line_end, &z) == 0) {
					if (grow_array((void **)&mesh->vertices, &mesh->vertex_cap,
					               mesh->vertex_count + 1, sizeof(*mesh->vertices)) != 0) {
						return -1;
					}
					dbx_thumb3d_vec3 v = {x, y, z};
					mesh->vertices[mesh->vertex_count++] = v;
				}
			} else if (rem > 3 && cur[0] == 'v' && cur[1] == 't' &&
			           isspace((unsigned char)cur[2])) {
				const char *np = cur + 2;
				float u = 0.0f, v = 0.0f;
				if (parse_float_token(&np, line_end, &u) == 0 &&
				    parse_float_token(&np, line_end, &v) == 0) {
					if (grow_array((void **)&mesh->texcoords, &mesh->texcoord_cap,
					               mesh->texcoord_count + 1,
					               sizeof(*mesh->texcoords)) != 0) {
						return -1;
					}
					dbx_thumb3d_vec2 uv = {u, v};
					mesh->texcoords[mesh->texcoord_count++] = uv;
				}
			} else if (rem > 3 && cur[0] == 'v' && cur[1] == 'n' &&
			           isspace((unsigned char)cur[2])) {
				const char *np = cur + 2;
				float x = 0.0f, y = 0.0f, z = 0.0f;
				if (parse_float_token(&np, line_end, &x) == 0 &&
				    parse_float_token(&np, line_end, &y) == 0 &&
				    parse_float_token(&np, line_end, &z) == 0) {
					if (grow_array((void **)&mesh->normals, &mesh->normal_cap,
					               mesh->normal_count + 1, sizeof(*mesh->normals)) != 0) {
						return -1;
					}
					dbx_thumb3d_vec3 n = {x, y, z};
					mesh->normals[mesh->normal_count++] = n;
				}
			} else if (rem > 7 && strncmp(cur, "usemtl", 6) == 0 &&
			           isspace((unsigned char)cur[6])) {
				char mat_name[DBX_THUMB3D_NAME_MAX];
				copy_trimmed(mat_name, sizeof(mat_name), cur + 6, rem - 6);
				if (mat_name[0] != '\0') {
					cur_mat = dbx_thumb3d_find_material(mesh, mat_name);
					if (cur_mat < 0) {
						cur_mat = find_or_add_material(mesh, mat_name);
						if (cur_mat < 0) {
							return -1;
						}
					}
				}
			} else if (rem > 2 && cur[0] == 'f' && isspace((unsigned char)cur[1])) {
				int32_t fv[32];
				int32_t fvt[32];
				int32_t fvn[32];
				size_t count = 0;
				const char *fp = cur + 1;
				while (fp < line_end && count < 32) {
					fp = skip_ws(fp, line_end);
					if (fp >= line_end) {
						break;
					}
					const char *tok_start = fp;
					while (fp < line_end && !isspace((unsigned char)*fp)) {
						fp++;
					}
					int32_t vi = -1, vti = -1, vni = -1;
					if (parse_face_corner(tok_start, (size_t)(fp - tok_start), mesh, &vi, &vti,
					                      &vni) == 0) {
						fv[count] = vi;
						fvt[count] = vti;
						fvn[count] = vni;
						count++;
					}
				}
				/* Fan-triangulate polygons with 3 or more vertices. */
				for (size_t i = 1; i + 1 < count; i++) {
					if (grow_array((void **)&mesh->faces, &mesh->face_cap, mesh->face_count + 1,
					               sizeof(*mesh->faces)) != 0) {
						return -1;
					}
					dbx_thumb3d_face f;
					f.v[0] = fv[0];
					f.v[1] = fv[i];
					f.v[2] = fv[i + 1];
					f.vt[0] = fvt[0];
					f.vt[1] = fvt[i];
					f.vt[2] = fvt[i + 1];
					f.vn[0] = fvn[0];
					f.vn[1] = fvn[i];
					f.vn[2] = fvn[i + 1];
					f.material_idx = cur_mat;
					mesh->faces[mesh->face_count++] = f;
				}
			}
		}
		p = (line_end < end) ? line_end + 1 : end;
	}
	return 0;
}

/* ---- Minimal pure-C11 JSON scanner for assets-thumbnail-3d manifest ---- */

static const char *json_skip_ws(const char *p, const char *end) {
	while (p < end && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n')) {
		p++;
	}
	return p;
}

static int json_parse_string(const char **pp, const char *end, char *out, size_t out_size) {
	const char *p = json_skip_ws(*pp, end);
	if (p >= end || *p != '"') {
		return -1;
	}
	p++;
	size_t n = 0;
	while (p < end && *p != '"') {
		char ch = *p++;
		if (ch == '\\' && p < end) {
			char esc = *p++;
			switch (esc) {
			case '"':
			case '\\':
			case '/':
				ch = esc;
				break;
			case 'n':
				ch = '\n';
				break;
			case 'r':
				ch = '\r';
				break;
			case 't':
				ch = '\t';
				break;
			default:
				ch = esc;
				break;
			}
		}
		if (out && n + 1 < out_size) {
			out[n++] = ch;
		}
	}
	if (p >= end || *p != '"') {
		return -1;
	}
	if (out && out_size > 0) {
		out[n] = '\0';
	}
	*pp = p + 1;
	return 0;
}

static int json_parse_float(const char **pp, const char *end, float *out) {
	const char *p = json_skip_ws(*pp, end);
	char buf[64];
	size_t n = 0;
	while (p < end &&
	       (isdigit((unsigned char)*p) || *p == '-' || *p == '+' || *p == '.' || *p == 'e' ||
	        *p == 'E') &&
	       n + 1 < sizeof(buf)) {
		buf[n++] = *p++;
	}
	if (n == 0) {
		return -1;
	}
	buf[n] = '\0';
	char *parse_end = NULL;
	errno = 0;
	float v = strtof(buf, &parse_end);
	if (parse_end == buf || *parse_end != '\0' || errno == ERANGE) {
		return -1;
	}
	*out = v;
	*pp = p;
	return 0;
}

static int json_skip_value(const char **pp, const char *end) {
	const char *p = json_skip_ws(*pp, end);
	if (p >= end) {
		return -1;
	}
	if (*p == '"') {
		return json_parse_string(pp, end, NULL, 0);
	}
	if (*p == '{' || *p == '[') {
		char open = *p++;
		char close = (open == '{') ? '}' : ']';
		int depth = 1;
		while (p < end && depth > 0) {
			if (*p == '"') {
				if (json_parse_string(&p, end, NULL, 0) != 0) {
					return -1;
				}
				continue;
			}
			if (*p == open) {
				depth++;
			} else if (*p == close) {
				depth--;
			}
			p++;
		}
		if (depth != 0) {
			return -1;
		}
		*pp = p;
		return 0;
	}
	while (p < end && *p != ',' && *p != '}' && *p != ']' && !isspace((unsigned char)*p)) {
		p++;
	}
	*pp = p;
	return 0;
}

static int json_parse_vec3_object(const char **pp, const char *end, dbx_thumb3d_vec3 *out) {
	const char *p = json_skip_ws(*pp, end);
	if (p >= end || *p != '{') {
		return -1;
	}
	p++;
	int got_x = 0, got_y = 0, got_z = 0;
	dbx_thumb3d_vec3 v = {0.0f, 0.0f, 0.0f};
	for (;;) {
		p = json_skip_ws(p, end);
		if (p >= end) {
			return -1;
		}
		if (*p == '}') {
			p++;
			break;
		}
		char key[32];
		if (json_parse_string(&p, end, key, sizeof(key)) != 0) {
			return -1;
		}
		p = json_skip_ws(p, end);
		if (p >= end || *p != ':') {
			return -1;
		}
		p++;
		if (strcmp(key, "x") == 0) {
			if (json_parse_float(&p, end, &v.x) != 0) {
				return -1;
			}
			got_x = 1;
		} else if (strcmp(key, "y") == 0) {
			if (json_parse_float(&p, end, &v.y) != 0) {
				return -1;
			}
			got_y = 1;
		} else if (strcmp(key, "z") == 0) {
			if (json_parse_float(&p, end, &v.z) != 0) {
				return -1;
			}
			got_z = 1;
		} else {
			if (json_skip_value(&p, end) != 0) {
				return -1;
			}
		}
		p = json_skip_ws(p, end);
		if (p < end && *p == ',') {
			p++;
		}
	}
	if (!(got_x && got_y && got_z)) {
		return -1;
	}
	*out = v;
	*pp = p;
	return 0;
}

static int json_parse_camera_object(const char **pp, const char *end, dbx_thumb3d_camera *cam) {
	const char *p = json_skip_ws(*pp, end);
	if (p >= end || *p != '{') {
		return -1;
	}
	p++;
	int got_pos = 0;
	for (;;) {
		p = json_skip_ws(p, end);
		if (p >= end) {
			return -1;
		}
		if (*p == '}') {
			p++;
			break;
		}
		char key[64];
		if (json_parse_string(&p, end, key, sizeof(key)) != 0) {
			return -1;
		}
		p = json_skip_ws(p, end);
		if (p >= end || *p != ':') {
			return -1;
		}
		p++;
		if (strcmp(key, "position") == 0) {
			if (json_parse_vec3_object(&p, end, &cam->position) != 0) {
				return -1;
			}
			got_pos = 1;
		} else if (strcmp(key, "direction") == 0) {
			if (json_parse_vec3_object(&p, end, &cam->direction) != 0) {
				return -1;
			}
		} else if (strcmp(key, "fov") == 0) {
			if (json_parse_float(&p, end, &cam->fov) != 0) {
				return -1;
			}
		} else {
			if (json_skip_value(&p, end) != 0) {
				return -1;
			}
		}
		p = json_skip_ws(p, end);
		if (p < end && *p == ',') {
			p++;
		}
	}
	cam->has_camera = got_pos;
	*pp = p;
	return 0;
}

static int json_parse_aabb_object(const char **pp, const char *end, dbx_thumb3d_aabb *aabb) {
	const char *p = json_skip_ws(*pp, end);
	if (p >= end || *p != '{') {
		return -1;
	}
	p++;
	int got_min = 0, got_max = 0;
	for (;;) {
		p = json_skip_ws(p, end);
		if (p >= end) {
			return -1;
		}
		if (*p == '}') {
			p++;
			break;
		}
		char key[64];
		if (json_parse_string(&p, end, key, sizeof(key)) != 0) {
			return -1;
		}
		p = json_skip_ws(p, end);
		if (p >= end || *p != ':') {
			return -1;
		}
		p++;
		if (strcmp(key, "min") == 0) {
			if (json_parse_vec3_object(&p, end, &aabb->min) != 0) {
				return -1;
			}
			got_min = 1;
		} else if (strcmp(key, "max") == 0) {
			if (json_parse_vec3_object(&p, end, &aabb->max) != 0) {
				return -1;
			}
			got_max = 1;
		} else {
			if (json_skip_value(&p, end) != 0) {
				return -1;
			}
		}
		p = json_skip_ws(p, end);
		if (p < end && *p == ',') {
			p++;
		}
	}
	aabb->has_aabb = (got_min && got_max);
	*pp = p;
	return 0;
}

int dbx_thumb3d_parse_meta_json(dbx_thumb3d_meta *meta, const char *json, size_t len) {
	if (!meta || !json || len == 0) {
		return -1;
	}
	memset(meta, 0, sizeof(*meta));
	const char *p = json;
	const char *end = json + len;
	p = json_skip_ws(p, end);
	if (p >= end || *p != '{') {
		return -1;
	}
	p++;
	for (;;) {
		p = json_skip_ws(p, end);
		if (p >= end) {
			return -1;
		}
		if (*p == '}') {
			p++;
			break;
		}
		char key[64];
		if (json_parse_string(&p, end, key, sizeof(key)) != 0) {
			return -1;
		}
		p = json_skip_ws(p, end);
		if (p >= end || *p != ':') {
			return -1;
		}
		p++;
		if (strcmp(key, "obj") == 0) {
			if (json_parse_string(&p, end, meta->obj_hash, sizeof(meta->obj_hash)) != 0) {
				return -1;
			}
		} else if (strcmp(key, "mtl") == 0) {
			if (json_parse_string(&p, end, meta->mtl_hash, sizeof(meta->mtl_hash)) != 0) {
				return -1;
			}
		} else if (strcmp(key, "textures") == 0) {
			p = json_skip_ws(p, end);
			if (p >= end || *p != '[') {
				return -1;
			}
			p++;
			for (;;) {
				p = json_skip_ws(p, end);
				if (p >= end) {
					return -1;
				}
				if (*p == ']') {
					p++;
					break;
				}
				if (meta->texture_count < DBX_THUMB3D_MAX_TEXTURES) {
					if (json_parse_string(&p, end, meta->textures[meta->texture_count],
					                      sizeof(meta->textures[0])) != 0) {
						return -1;
					}
					meta->texture_count++;
				} else {
					if (json_parse_string(&p, end, NULL, 0) != 0) {
						return -1;
					}
				}
				p = json_skip_ws(p, end);
				if (p < end && *p == ',') {
					p++;
				}
			}
		} else if (strcmp(key, "camera") == 0) {
			if (json_parse_camera_object(&p, end, &meta->camera) != 0) {
				return -1;
			}
		} else if (strcmp(key, "aabb") == 0) {
			if (json_parse_aabb_object(&p, end, &meta->aabb) != 0) {
				return -1;
			}
		} else {
			if (json_skip_value(&p, end) != 0) {
				return -1;
			}
		}
		p = json_skip_ws(p, end);
		if (p < end && *p == ',') {
			p++;
		}
	}
	return 0;
}
