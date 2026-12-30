#ifndef DEBLOX_THUMB3D_H
#define DEBLOX_THUMB3D_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define DBX_THUMB3D_HASH_MAX 128
#define DBX_THUMB3D_NAME_MAX 128
#define DBX_THUMB3D_MAX_TEXTURES 32

typedef struct dbx_thumb3d_vec3 {
	float x;
	float y;
	float z;
} dbx_thumb3d_vec3;

typedef struct dbx_thumb3d_vec2 {
	float u;
	float v;
} dbx_thumb3d_vec2;

typedef struct dbx_thumb3d_face {
	int32_t v[3];
	int32_t vt[3];
	int32_t vn[3];
	int32_t material_idx;
} dbx_thumb3d_face;

typedef struct dbx_thumb3d_material {
	char name[DBX_THUMB3D_NAME_MAX];
	float kd[3];
	int has_kd;
	char map_kd[DBX_THUMB3D_HASH_MAX];
	int has_map_kd;
} dbx_thumb3d_material;

typedef struct dbx_thumb3d_camera {
	dbx_thumb3d_vec3 position;
	dbx_thumb3d_vec3 direction;
	float fov;
	int has_camera;
} dbx_thumb3d_camera;

typedef struct dbx_thumb3d_aabb {
	dbx_thumb3d_vec3 min;
	dbx_thumb3d_vec3 max;
	int has_aabb;
} dbx_thumb3d_aabb;

typedef struct dbx_thumb3d_meta {
	char obj_hash[DBX_THUMB3D_HASH_MAX];
	char mtl_hash[DBX_THUMB3D_HASH_MAX];
	char textures[DBX_THUMB3D_MAX_TEXTURES][DBX_THUMB3D_HASH_MAX];
	size_t texture_count;
	dbx_thumb3d_camera camera;
	dbx_thumb3d_aabb aabb;
} dbx_thumb3d_meta;

typedef struct dbx_thumb3d_mesh {
	dbx_thumb3d_vec3 *vertices;
	size_t vertex_count;
	size_t vertex_cap;

	dbx_thumb3d_vec2 *texcoords;
	size_t texcoord_count;
	size_t texcoord_cap;

	dbx_thumb3d_vec3 *normals;
	size_t normal_count;
	size_t normal_cap;

	dbx_thumb3d_face *faces;
	size_t face_count;
	size_t face_cap;

	dbx_thumb3d_material *materials;
	size_t material_count;
	size_t material_cap;

	dbx_thumb3d_meta meta;
} dbx_thumb3d_mesh;

void dbx_thumb3d_init(dbx_thumb3d_mesh *mesh);
void dbx_thumb3d_free(dbx_thumb3d_mesh *mesh);

/*
 * Parse Wavefront MTL text (newmtl, Kd, map_Kd).
 * Returns 0 on success, -1 on invalid input or allocation failure.
 */
int dbx_thumb3d_parse_mtl(dbx_thumb3d_mesh *mesh, const char *mtl, size_t len);

/*
 * Parse Wavefront OBJ text (v, vt, vn, f, usemtl).
 * Call dbx_thumb3d_parse_mtl first if material indices should resolve to parsed MTLs.
 * Returns 0 on success, -1 on invalid input or allocation failure.
 */
int dbx_thumb3d_parse_obj(dbx_thumb3d_mesh *mesh, const char *obj, size_t len);

/*
 * Parse modern Roblox assets-thumbnail-3d / users/avatar-3d CDN manifest JSON:
 * { "obj": "...", "mtl": "...", "textures": [...],
 *   "camera": { "position": {x,y,z}, "direction": {x,y,z}, "fov": ... },
 *   "aabb": { "min": {x,y,z}, "max": {x,y,z} } }
 * Returns 0 on success, -1 on malformed input.
 */
int dbx_thumb3d_parse_meta_json(dbx_thumb3d_meta *meta, const char *json, size_t len);

/*
 * Look up a material index by name in mesh->materials. Returns -1 if not found.
 */
int32_t dbx_thumb3d_find_material(const dbx_thumb3d_mesh *mesh, const char *name);

#ifdef __cplusplus
}
#endif

#endif /* DEBLOX_THUMB3D_H */
