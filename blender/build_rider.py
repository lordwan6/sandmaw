"""Sürücüyü üretir: blender -b --factory-startup --python blender/build_rider.py -- [--bake] [--size 2048] [--noglb]
Çıktı: blender/textures/rider_*.png, public/models/rider.glb (r_body, r_lod), önizleme rider_front/back.png"""
import os
import sys
import time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
from kk import common as K, rider as R

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
size = int(args[args.index("--size") + 1]) if "--size" in args else 2048
t0 = time.time()
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.preferences.addon_enable(module="cycles")


def soft_normals(d):
    """Köşe normalleri: aynı yamada çakışan köşeler (dikişler) ortak normal alır."""
    v, f = d["verts"], d["faces"]
    n = np.cross(v[f[:, 2]] - v[f[:, 0]], v[f[:, 3]] - v[f[:, 1]])
    mir = (np.arange(len(v)) if "copy" not in d else d["copy"])
    key = np.concatenate([np.round(v / 2e-5), d["part"][:, None]], 1).astype(np.int64)
    _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.ravel()
    acc = np.zeros((inv.max() + 1, 3))
    for k in range(4): np.add.at(acc, inv[f[:, k]], n)
    return K.normalize(acc)[inv]


def mesh(name, d, skin=None):
    o = K.make_object(name, dict(d, colors=None), weld=None)
    o.data.normals_split_custom_set_from_vertices([tuple(x) for x in soft_normals(d)])
    if skin is not None:
        a = o.data.attributes.new("_SKN", "FLOAT_VECTOR", "POINT"); a.data.foreach_set("vector", skin.astype(np.float32).ravel())
    return o


def skinned(name, ps, mode):
    d = K.assemble(ps, mode)
    W = np.zeros((len(d["verts"]), len(R.BONES)))
    for i, p in enumerate(ps):
        m = d["part"] == i; W[m] = R.weights(p.group, d["verts"][m])
    assert np.allclose(W.sum(1), 1, atol=1e-6), [p.name for i, p in enumerate(ps) if not np.allclose(W[d["part"] == i].sum(1), 1, atol=1e-6)]
    return mesh(name, d, R.top3(W))


if "--bake" in args:
    ps = R.patches(0.85 * size / 2048); gap = 12.0
    lo_d, hi_d = (K.assemble(ps, m, mirror=False, explode=gap) for m in ("lo", "hi"))
    lo, hi = mesh("rider_lo", lo_d), K.make_object("rider_hi", hi_d, weld=None)
    lo.location.y = hi.location.y = 200
    near = lambda d: dict(d, verts=d["verts"] - np.array([0, 0, 1.0]) * (gap * d["part"])[:, None])
    lo0, hi0 = mesh("rider_lo0", near(lo_d)), K.make_object("rider_hi0", near(hi_d), weld=None)
    print(f"[sure] yuksek model {time.time() - t0:.1f} s", len(hi_d["verts"]))
    K.bake_set("rider", lo, hi, lo0, hi0, size=size, extrusion=0.022, ray=0.055, ao_samples=48, margin=6)
    # AO: üst üste binen katlarda ışın öteki kata çarpar; koyuluk yumuşatılır ve tabanı yükseltilir
    im = bpy.data.images["rider_orm"]; a = np.empty(size * size * 4, np.float32); im.pixels.foreach_get(a); a = a.reshape(size, size, 4); q = a[..., 0]
    for ax in (0, 1): q = sum(np.roll(q, k, ax) for k in range(-3, 4)) / 7
    a[..., 0] = 0.42 + 0.58 * q; im.pixels.foreach_set(a.ravel()); im.save()
    for o in (lo, hi, lo0, hi0): bpy.data.objects.remove(o)
    print(f"[sure] firin {time.time() - t0:.1f} s")

ps = R.patches(0.1)
body = skinned("r_body", ps, "lo"); lod = skinned("r_lod", [p for p in ps if p.in_lod], "lod")
print("[tri] surucu", K.tri_count(body), "uzak", K.tri_count(lod), "kose", len(body.data.vertices))
if "--noglb" not in args:
    mat = K.export_material("rider", "rider")
    for o in (body, lod): o.data.materials.clear(); o.data.materials.append(mat)
    K.select_only(lod, body)
    path = os.path.join(K.MODEL_DIR, "rider.glb")
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_apply=False, export_image_format="WEBP", export_image_quality=86,
                              export_tangents=False, export_animations=False, export_skins=False, export_attributes=True, export_vertex_color="NONE", export_all_vertex_colors=False, export_cameras=False, export_lights=False)
    print(f"[glb] {os.path.getsize(path) / 1024:.0f} KB")

lod.location.y = -1.3
m = bpy.data.materials.new("goster"); m.use_nodes = True
N, L = m.node_tree.nodes, m.node_tree.links; b = N["Principled BSDF"]
if os.path.exists(os.path.join(K.TEX_DIR, "rider_mask.png")) and "--clay" not in args:
    t = {k: N.new("ShaderNodeTexImage") for k in ("mask", "orm", "normal")}
    for k, n in t.items(): n.image = K.load_tex("rider_" + k)
    sq = N.new("ShaderNodeVectorMath"); sq.operation = "MULTIPLY"; L.new(t["mask"].outputs[0], sq.inputs[0]); L.new(t["mask"].outputs[0], sq.inputs[1])
    s = N.new("ShaderNodeSeparateColor"); L.new(t["orm"].outputs[0], s.inputs[0])
    ao = N.new("ShaderNodeVectorMath"); ao.operation = "SCALE"; L.new(sq.outputs[0], ao.inputs[0]); L.new(s.outputs[0], ao.inputs[3])
    L.new(ao.outputs[0], b.inputs["Base Color"]); L.new(s.outputs[1], b.inputs["Roughness"]); L.new(s.outputs[2], b.inputs["Metallic"])
    nm = N.new("ShaderNodeNormalMap"); L.new(t["normal"].outputs[0], nm.inputs["Color"]); L.new(nm.outputs[0], b.inputs["Normal"])
for o in (body, lod): o.data.materials.clear(); o.data.materials.append(m)
for name, loc in (("rider_back", (-2.9, 1.5, 1.7)), ("rider_front", (2.9, 1.3, 1.5))):
    K.studio(loc, (0, -.35, .92), lens=48, size=(800, 760), sand_z=0.0, samples=24)
    K.render(name)
print(f"[sure] toplam {time.time() - t0:.1f} s")
