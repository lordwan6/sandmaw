"""Sandmaw Blender hattı: ortak araçlar.

Temel fikir: her parça bir ya da daha çok "Patch"ten (u,v -> xyz yüzey) oluşur. Aynı fonksiyon
seyrek örneklenince oyun modeli, sık örneklenip yer değiştirme (displacement) eklenince
yüksek çözünürlüklü model olur. İkisi aynı UV'yi paylaşır; ayrıntı normal/AO/maske
dokularına fırınlanır. Dışarıdan hiçbir model ya da doku kullanılmaz.

Blender eksenleri: ileri +X, sol +Y, yukarı +Z. glTF dışa aktarımında ileri +X, yukarı +Y olur.
"""
import math
import os
import bpy
import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.dirname(HERE)
TEX_DIR = os.path.join(HERE, "textures")
PREVIEW_DIR = os.path.join(HERE, "preview")
MODEL_DIR = os.path.join(ROOT, "public", "models")
for _d in (TEX_DIR, PREVIEW_DIR, MODEL_DIR):
    os.makedirs(_d, exist_ok=True)


# ------------------------------------------------------------------ matematik
def lerp(a, b, t):
    return a + (b - a) * t


def sstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def curve(xs, ys, x):
    """Yumuşak (Catmull-Rom / PCHIP benzeri) 1B eğri."""
    xs = np.asarray(xs, float)
    ys = np.asarray(ys, float)
    x = np.clip(np.asarray(x, float), xs[0], xs[-1])
    m = np.gradient(ys, xs)
    d = np.diff(ys) / np.diff(xs)
    for i in range(1, len(xs) - 1):
        if d[i - 1] * d[i] <= 0:
            m[i] = 0
        else:
            m[i] = 2 * d[i - 1] * d[i] / (d[i - 1] + d[i])
    m[0], m[-1] = d[0], d[-1]
    i = np.clip(np.searchsorted(xs, x, side="right") - 1, 0, len(xs) - 2)
    h = xs[i + 1] - xs[i]
    t = (x - xs[i]) / h
    t2, t3 = t * t, t * t * t
    return ((2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i]
            + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1])


def normalize(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


# ------------------------------------------------------------------ gürültü
_rng = np.random.default_rng(7341)
_perm = np.concatenate([_rng.permutation(256)] * 3).astype(np.int64)
_grad = normalize(_rng.normal(size=(256, 3)))
_cell = _rng.random((256, 3))


def _hash3(i, j, k):
    return _perm[_perm[_perm[i & 255] + (j & 255)] + (k & 255)]


def perlin(p):
    """p: (...,3) -> (...) yaklaşık [-1,1]"""
    p = np.asarray(p, float)
    f0 = np.floor(p).astype(np.int64)
    f = p - f0
    w = f * f * f * (f * (f * 6 - 15) + 10)
    out = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                g = _grad[_hash3(f0[..., 0] + dx, f0[..., 1] + dy, f0[..., 2] + dz)]
                d = f - np.array([dx, dy, dz])
                wt = ((w[..., 0] if dx else 1 - w[..., 0])
                      * (w[..., 1] if dy else 1 - w[..., 1])
                      * (w[..., 2] if dz else 1 - w[..., 2]))
                out = out + wt * np.sum(g * d, axis=-1)
    return out * 1.55


def fbm(p, octaves=4, gain=0.5, lac=2.03):
    p = np.asarray(p, float)
    a, s, n = 1.0, 0.0, 0.0
    for _ in range(octaves):
        s = s + a * perlin(p)
        n += a
        a *= gain
        p = p * lac + 17.3
    return s / n


def ridged(p, octaves=4, gain=0.5, lac=2.1):
    p = np.asarray(p, float)
    a, s, n = 1.0, 0.0, 0.0
    for _ in range(octaves):
        s = s + a * (1 - np.abs(perlin(p)) * 1.6)
        n += a
        a *= gain
        p = p * lac + 9.1
    return s / n


def worley(p):
    """F1, F2 ve hücre kimliği (0..1)"""
    p = np.asarray(p, float)
    f0 = np.floor(p).astype(np.int64)
    f = p - f0
    d1 = np.full(p.shape[:-1], 9.0)
    d2 = np.full(p.shape[:-1], 9.0)
    idc = np.zeros(p.shape[:-1])
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                h = _hash3(f0[..., 0] + dx, f0[..., 1] + dy, f0[..., 2] + dz)
                q = _cell[h] + np.array([dx, dy, dz]) - f
                d = np.sqrt(np.sum(q * q, axis=-1))
                near = d < d1
                d2 = np.where(near, d1, np.minimum(d2, d))
                idc = np.where(near, h / 255.0, idc)
                d1 = np.where(near, d, d1)
    return d1, d2, idc


# ------------------------------------------------------------------ Patch
class Detail:
    """Yüksek modelin yüzey ayrıntısı. Alanlar skaler ya da dizi olabilir."""

    def __init__(self, disp=0.0, trim=0.0, belly=0.0, glow=0.0, rough=0.6, tone=0.5):
        self.disp, self.trim, self.belly, self.glow = disp, trim, belly, glow
        self.rough, self.tone = rough, tone


class Patch:
    """
    fn(U, V) -> (n,3) konumlar (U,V: düz diziler, 0..1)
    detail(U, V, P, N) -> Detail
    lo_u, lo_v: oyun modelinin örnek noktaları (liste) ya da adet
    hi: (nu, nv) yüksek model çözünürlüğü
    uv: atlas dikdörtgeni (x0, y0, x1, y1); u -> x, v -> y
    out: yüzeyin dışını belirleyen iç referans noktası ya da fonksiyonu
    mirror: True ise oyun modelinde -Y tarafına aynalanır (aynı UV ile)
    """

    def __init__(self, name, fn, lo_u, lo_v, hi, uv, detail=None, out=(0, 0, 0),
                 mirror=False, group="body", lod_u=None, lod_v=None, swap=False, flip=None):
        self.name, self.fn, self.detail = name, fn, detail
        self.lo_u = np.linspace(0, 1, lo_u) if isinstance(lo_u, int) else np.asarray(lo_u, float)
        self.lo_v = np.linspace(0, 1, lo_v) if isinstance(lo_v, int) else np.asarray(lo_v, float)
        self.hi, self.uv, self.out = hi, uv, out
        self.mirror, self.group, self.swap, self.flip = mirror, group, swap, flip
        self.lod_u, self.lod_v = lod_u, lod_v

    def _grid(self, us, vs):
        U, V = np.meshgrid(us, vs, indexing="ij")
        return U.ravel(), V.ravel()

    def normals(self, U, V, e=1e-3):
        u0, u1 = np.clip(U - e, 0, 1), np.clip(U + e, 0, 1)
        v0, v1 = np.clip(V - e, 0, 1), np.clip(V + e, 0, 1)
        du = self.fn(u1, V) - self.fn(u0, V)
        dv = self.fn(U, v1) - self.fn(U, v0)
        return normalize(np.cross(du, dv))

    def _sign(self):
        if self.flip is not None:
            return -1.0 if self.flip else 1.0
        g = np.linspace(0.2, 0.8, 7)
        U, V = self._grid(g, g)
        P, N = self.fn(U, V), self.normals(U, V)
        c = self.out(P) if callable(self.out) else np.asarray(self.out, float)
        return 1.0 if np.sum(np.sum(N * (P - c), axis=1)) >= 0 else -1.0

    def build(self, mode):
        """mode: 'lo' | 'lod' | 'hi' -> dict(verts, faces, uvs, colors)"""
        if mode == "hi":
            us, vs = np.linspace(0, 1, self.hi[0]), np.linspace(0, 1, self.hi[1])
        elif mode == "lod":
            us = self.lod_u if self.lod_u is not None else self.lo_u
            vs = self.lod_v if self.lod_v is not None else self.lo_v
            us = np.linspace(0, 1, us) if isinstance(us, int) else np.asarray(us, float)
            vs = np.linspace(0, 1, vs) if isinstance(vs, int) else np.asarray(vs, float)
        else:
            us, vs = self.lo_u, self.lo_v
        U, V = self._grid(us, vs)
        P = self.fn(U, V)
        sgn = self._sign()
        colors = None
        if mode == "hi":
            N = self.normals(U, V) * sgn
            d = self.detail(U, V, P, N) if self.detail else Detail()
            P = P + N * np.broadcast_to(np.asarray(d.disp, float), U.shape)[:, None]
            f = lambda a: np.clip(np.broadcast_to(np.asarray(a, float), U.shape), 0, 1)
            colors = {
                "mask": np.stack([f(d.trim), f(d.belly), f(d.glow)], 1),
                "surf": np.stack([f(d.tone), f(d.rough), f(d.tone)], 1),
            }
        nu, nv = len(us), len(vs)
        i, j = np.meshgrid(np.arange(nu - 1), np.arange(nv - 1), indexing="ij")
        a = (i * nv + j).ravel()
        quads = np.stack([a, a + nv, a + nv + 1, a + 1], 1)
        if sgn < 0:
            quads = quads[:, ::-1]
        x0, y0, x1, y1 = self.uv
        if self.swap:
            uvs = np.stack([lerp(x0, x1, V), lerp(y0, y1, U)], 1)
        else:
            uvs = np.stack([lerp(x0, x1, U), lerp(y0, y1, V)], 1)
        return dict(verts=P, faces=quads, uvs=uvs, colors=colors)


def assemble(patches, mode, mirror=True, explode=0.0):
    """explode: her yamayı ayrı yere taşır; fırınlamada üst üste binen plakalar birbirine karışmaz."""
    V, F, T, C, off, I = [], [], [], {"mask": [], "surf": []}, 0, []
    for pi, p in enumerate(patches):
        b = p.build(mode)
        b["verts"] = b["verts"] + np.array([0, 0, explode * pi])
        V.append(b["verts"]); F.append(b["faces"] + off); T.append(b["uvs"])
        if b["colors"]:
            for k in C:
                C[k].append(b["colors"][k])
        off += len(b["verts"]); I.append(np.full(len(b["verts"]), pi))
        if mirror and p.mirror:
            V.append(b["verts"] * np.array([1, -1, 1])); F.append(b["faces"][:, ::-1] + off)
            T.append(b["uvs"])
            if b["colors"]:
                for k in C:
                    C[k].append(b["colors"][k])
            off += len(b["verts"]); I.append(np.full(len(b["verts"]), pi))
    return dict(part=np.concatenate(I), verts=np.concatenate(V), faces=np.concatenate(F), uvs=np.concatenate(T),
                colors={k: np.concatenate(v) for k, v in C.items()} if C["mask"] else None)


def make_object(name, data, collection=None, weld=1e-5, smooth_angle=None):
    """numpy verisinden Blender nesnesi. Dejenere yüzler atılır, çakışan köşeler kaynatılır."""
    verts, faces, uvs = data["verts"], data["faces"], data["uvs"]
    me = bpy.data.meshes.new(name)
    vi = np.arange(len(verts))
    if weld:
        # aynı konum ve aynı UV -> tek köşe (dikişlerde UV farklı kalır)
        key = np.round(np.concatenate([verts / weld, uvs / 1e-5], 1)).astype(np.int64)
        _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        vi = inv.ravel()
        verts, uvs_v = verts[first], uvs[first]
        cols = {k: c[first] for k, c in data["colors"].items()} if data.get("colors") else None
    else:
        uvs_v, cols = uvs, data.get("colors")
    f = vi[faces]
    polys = []
    if len(f) > 60000:
        ok = (f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 3]) & (f[:, 3] != f[:, 0])
        f = f[ok]
        me.vertices.add(len(verts)); me.vertices.foreach_set("co", verts.ravel())
        me.loops.add(len(f) * 4); me.loops.foreach_set("vertex_index", f.ravel().astype(np.int32))
        me.polygons.add(len(f)); me.polygons.foreach_set("loop_start", np.arange(0, len(f) * 4, 4, dtype=np.int32))
        me.update(calc_edges=True)
    else:
        for q in f:
            r = [int(q[0])]
            for x in q[1:]:
                if int(x) not in r:
                    r.append(int(x))
            if len(r) >= 3:
                a = verts[r[0]]
                area = sum(np.linalg.norm(np.cross(verts[r[i]] - a, verts[r[i + 1]] - a)) for i in range(1, len(r) - 1))
                if area > 1e-8:
                    polys.append(r)
        me.from_pydata([tuple(map(float, v)) for v in verts], [], polys)
    li = np.empty(len(me.loops), dtype=np.int32)
    me.loops.foreach_get("vertex_index", li)
    uvl = me.uv_layers.new(name="UVMap")
    uvl.data.foreach_set("uv", uvs_v[li].astype(np.float32).ravel())
    if cols:
        for k, c in cols.items():
            at = me.color_attributes.new(name=k, type="FLOAT_COLOR", domain="POINT")
            at.data.foreach_set("color", np.concatenate([c, np.ones((len(c), 1))], 1).astype(np.float32).ravel())
    me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), dtype=bool))
    me.validate()
    me.update()
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    if smooth_angle is not None:
        select_only(ob)
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(smooth_angle))
    return ob


def tri_count(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def select_only(*obs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[-1]


# ------------------------------------------------------------------ plaka yardımcısı
def plate_uv(U, V, mu=0.07, mv=0.07, sides=(1, 1, 1, 1)):
    """Kenar payını ayırır. Döner: iç u, iç v, kenar derinliği t (0 üst yüzey .. 1 alt kıvrım).
    sides: (ön, arka, v0, v1) kenarlarında pay var mı"""
    a0, a1 = mu * sides[0], 1 - mu * sides[1]
    b0, b1 = mv * sides[2], 1 - mv * sides[3]
    ui = np.clip((U - a0) / (a1 - a0), 0, 1)
    vi = np.clip((V - b0) / (b1 - b0), 0, 1)
    t = np.zeros_like(U)
    if sides[0]:
        t = np.maximum(t, (a0 - U) / mu)
    if sides[1]:
        t = np.maximum(t, (U - a1) / mu)
    if sides[2]:
        t = np.maximum(t, (b0 - V) / mv)
    if sides[3]:
        t = np.maximum(t, (V - b1) / mv)
    return ui, vi, np.clip(t, 0, 1)


def plate_samples(n, m=0.07, sides=(1, 1), rim=2):
    """Düşük model için pay çizgilerini tam yakalayan örnek noktaları."""
    a0, a1 = m * sides[0], 1 - m * sides[1]
    s = list(np.linspace(a0, a1, n))
    r = [k / rim for k in range(rim)]
    if sides[0]:
        s = [m * x for x in r] + s
    if sides[1]:
        s = s + [1 - m * x for x in reversed(r)]
    return np.array(sorted(set(np.round(s, 6))))


def rim_offset(t, thick, tuck):
    """t -> (aşağı inme, içeri girme): önce kalınlık kadar aşağı, sonra altta içeri."""
    down = thick * sstep(0, 0.5, t) ** 0.7
    inward = tuck * np.clip((t - 0.5) / 0.5, 0, 1)
    return down, inward


# ------------------------------------------------------------------ keratin / deri ayrıntıları
def keratin(P, ui, vi, t, lu, lv, seed=0.0, edge_wear=1.0, rings=15.0, keel=None, amp=1.0,
            chips=1.0, worn=(0.06, 0.012)):
    """Boynuzsu plaka: büyüme halkaları, uzunlamasına çizikler, çukurlar, aşınmış kenar."""
    q = P + seed * 3.17
    warp = fbm(q * 2.3, 3)
    # kenara uzaklık (gerçek birimde): arka ve yan kenarlar
    d_edge = np.minimum((1 - ui) * lu, np.minimum(vi, 1 - vi) * lv)
    d_all = np.minimum(d_edge, ui * lu)
    ph = d_edge * rings * (1 + 0.35 * fbm(q * 1.3 + 90, 2)) + warp * 2.6
    saw = ph - np.floor(ph)
    ring_fade = np.exp(-d_edge * 3.2) * (0.55 + 0.45 * sstep(-0.3, 0.4, fbm(q * 3.1 + 5, 2)))
    ring = (saw ** 2.2) * ring_fade
    streak = fbm(q * np.array([3.0, 24, 24]), 4)
    grain = fbm(q * np.array([20, 46, 46]), 3)
    f1, f2, _ = worley(q * 13)
    pits = sstep(0.34, 0.12, f1) * sstep(0.05, 0.35, fbm(q * 2.1 + 40, 2))
    crack_n = np.abs(perlin(q * np.array([2.6, 7, 7]) + 31))
    crack = sstep(0.016, 0.0, crack_n) * sstep(0.05, 0.3, fbm(q * 1.7 + 77, 2))
    lump = fbm(q * 3.0 + 11, 3)
    gouge = sstep(0.05, 0.0, np.abs(perlin(q * np.array([0.9, 5.5, 5.5]) + 63))) * sstep(0.1, 0.35, fbm(q * 2.7 + 13, 2))
    disp = amp * (0.0085 * ring + 0.0110 * streak + 0.0035 * grain - 0.014 * pits
                  - 0.009 * crack - 0.010 * gouge + 0.020 * lump)
    # aşınma: kenar ve sırt çizgisi
    w0, w1 = worn[0] + 0.05, worn[1]
    edge = sstep(w0, w1, d_edge + 0.045 * fbm(q * 7, 3))
    wear = edge * edge_wear * (0.35 + 0.65 * sstep(-0.25, 0.3, fbm(q * 4.2 + 50, 3)))
    if keel is not None:
        wear = np.maximum(wear, keel * sstep(-0.25, 0.35, fbm(q * 5 + 3, 3) + 0.15))
    chip = sstep(0.12, 0.34, fbm(q * 6.0 + 21, 3)) * sstep(0.10, 0.0, d_edge) * chips
    disp = disp - 0.028 * chip * amp
    wear = np.clip(wear + 0.35 * gouge, 0, 1)
    tone = 0.5 + 0.16 * streak + 0.20 * lump + 0.07 * (saw - 0.5) * ring_fade * 2 - 0.30 * crack \
        - 0.18 * pits + 0.10 * grain
    # plakanın öne giren kısmı daha koyu
    tone = tone - 0.14 * sstep(0.30, 0.0, ui)
    rough = 0.52 - 0.16 * wear + 0.10 * streak + 0.18 * pits + 0.10 * lump + 0.2 * crack
    inside = sstep(0.5, 0.75, t)
    return Detail(disp=disp * (1 - 0.7 * t), trim=wear * (1 - inside), rough=rough + 0.2 * inside,
                  tone=tone - 0.12 * inside)


def leather(P, seed=0.0, scale=9.0, fold=None, amp=1.0):
    """Kösele deri: hücresel pullar + kıvrımlar."""
    q = P + seed
    f1, f2, cid = worley(q * scale + 0.35 * fbm(q * 6, 2)[..., None])
    cell = sstep(0.0, 0.28, f2 - f1)
    f1b, f2b, _ = worley(q * scale * 2.7)
    cell2 = sstep(0.0, 0.30, f2b - f1b)
    n = fbm(q * 4, 4)
    wr = ridged(q * np.array([7, 2.2, 2.2]), 3)
    disp = amp * (0.020 * cell + 0.007 * cell2 + 0.022 * n - 0.018 * sstep(0.55, 0.95, wr))
    tone = 0.27 + 0.15 * cell + 0.22 * n + 0.10 * (cid - 0.5) - 0.12 * sstep(0.55, 0.95, wr)
    if fold is not None:
        disp = disp + fold
    return Detail(disp=disp, belly=1.0, rough=0.78 - 0.10 * cell, tone=tone)


def ancient(P, ui, vi, t, lu, lv, seed=0.0, keel=None, scars=(), knobs=None, amp=1.0):
    """Çok ölçekli yaşlı kabuk: derin çatlaklar, katman katman kopmuş kenarlar, pençe izleri,
    ikincil küçük pullar, rüzgârla parlamış sırtlar, çukurlar. Birim = gövde yarıçapı (6-16 m)."""
    q = P + seed * 3.17
    warp = fbm(q * 2.3, 3)
    d_edge = np.minimum((1 - ui) * lu, np.minimum(vi, 1 - vi) * lv)
    lump = fbm(q * 2.4 + 11, 4)
    streak = fbm(q * np.array([3.5, 30, 30]), 4)
    grain = fbm(q * np.array([42, 75, 75]), 3)
    # büyüme halkaları yalnız yer yer görünür
    ph = d_edge * 13 * (1 + 0.4 * fbm(q * 1.3 + 90, 2)) + warp * 2.8
    saw = ph - np.floor(ph)
    ring = saw ** 2.2 * np.exp(-d_edge * 2.6) * sstep(-0.1, 0.45, fbm(q * 2.7 + 5, 2))
    # ana çatlaklar + ince dallar
    bend = 0.22 * np.stack([warp, fbm(q * 2.3 + 40, 3), warp * 0], -1)
    # hücre sınırları: gürültü eş yükselti çizgileri gibi kapalı halka değil, gerçek kırık gibi dallanır
    e1, e2, _ = worley((q + bend * 1.3) * np.array([1.05, 1.7, 1.7]) + 31)
    m1 = sstep(0.0, 0.26, fbm(q * 0.9 + 77, 2))
    wide = 0.030 + 0.045 * m1
    crack = sstep(wide, 0.006, e2 - e1) * m1
    lip = sstep(wide * 3.2, wide, e2 - e1) * m1 * (1 - crack)
    g1, g2, _ = worley((q + bend) * np.array([3.4, 5.2, 5.2]) + 13)
    fine = sstep(0.060, 0.0, g2 - g1) * sstep(0.02, 0.32, fbm(q * 1.9 + 57, 2)) * (0.4 + 0.6 * m1)
    # katman katman kopmuş kenar
    broken = sstep(-0.05, 0.22, fbm(q * 1.5 + 33, 2))  # kopma yalnız bazı kenarlarda
    lvl = d_edge + 0.24 * fbm(q * 3.4 + 21, 5) + 0.10 * (1 - broken)
    flake = 0.018 * sstep(0.016, 0.0, lvl - 0.070) + 0.018 * sstep(0.012, 0.0, lvl - 0.020)
    raw = sstep(0.016, 0.0, lvl - 0.070)
    f1, _, _ = worley(q * 10)
    pits = sstep(0.36, 0.10, f1) * sstep(0.0, 0.3, fbm(q * 2.1 + 44, 2))
    f3, _, _ = worley(q * 34)
    pock = sstep(0.38, 0.10, f3) * sstep(-0.05, 0.25, fbm(q * 4.7 + 8, 2))
    disp = (0.034 * lump + 0.0095 * streak + 0.0030 * grain + 0.006 * ring - 0.040 * crack + 0.005 * lip
            - 0.011 * fine - flake - 0.017 * pits - 0.005 * pock)
    scar = np.zeros_like(ui)
    for (u0, v0, ang, length, n, w) in scars:
        x, y = (ui - u0) * lu, (vi - v0) * lv
        a, b = x * np.cos(ang) + y * np.sin(ang), -x * np.sin(ang) + y * np.cos(ang)
        for j in range(n):
            c = b - (j - (n - 1) / 2) * w * 3.6 - 0.05 * np.sin(a * 6 + j) - 0.02 * warp
            fade = sstep(length, length * 0.55, np.abs(a + j * 0.05))
            g = np.exp(-(c / w) ** 2) * fade
            disp = disp - 0.030 * g + 0.012 * np.exp(-((np.abs(c) - w * 1.9) / (w * 0.7)) ** 2) * fade
            scar = np.maximum(scar, g)
    kn = np.zeros_like(ui)
    if knobs is not None:  # ikincil küçük pullar: (v konumu, aralık, boy)
        for vk, sp, h in knobs:
            s = ui * lu / sp
            i = np.floor(s)
            size = 0.55 + 0.45 * np.sin(i * 12.99 + seed * 7) ** 2
            r = np.hypot((s - i - 0.5) * sp * 1.1, (vi - vk) * lv * 1.25) / (sp * 0.46 * size)
            r = r * (1 + 0.45 * fbm(q * 9 + 3, 2))
            b = np.clip(1 - r ** 2, 0, 1) ** 0.75 * (0.80 + 0.5 * fbm(q * 14, 2)) * (np.sin(i * 5.3 + seed) > -0.75) * sstep(0.03, 0.12, ui) * sstep(1.0, 0.9, ui)
            kn = np.maximum(kn, b)
            disp = disp + 1.35 * h * size * b - 0.004 * np.exp(-((r - 1.10) / 0.22) ** 2)
    edge = sstep(0.085, 0.015, d_edge + 0.05 * fbm(q * 7, 3)) * (0.25 + 0.75 * sstep(-0.2, 0.35, fbm(q * 4.2 + 50, 3)))
    wear = np.maximum(0.65 * edge, 0.45 * raw)
    if keel is not None:
        wear = np.maximum(wear, keel * sstep(-0.15, 0.40, fbm(q * 5 + 3, 3) + 0.10))
    wear = np.clip(np.maximum(wear, 0.6 * scar) + 0.18 * lip + 0.12 * kn, 0, 1)
    polish = sstep(0.0, 0.35, lump) * (1 - crack)
    tone = (0.47 + 0.17 * streak + 0.24 * lump + 0.09 * grain - 0.38 * crack - 0.20 * fine - 0.17 * pits
            - 0.10 * pock + 0.12 * raw - 0.12 * sstep(0.28, 0.0, ui) + 0.06 * kn)
    rough = 0.62 - 0.20 * polish - 0.10 * wear + 0.10 * streak + 0.18 * pits + 0.25 * crack + 0.10 * raw
    inside = sstep(0.5, 0.75, t)
    return Detail(disp=amp * disp * (1 - 0.7 * t), trim=wear * (1 - inside), rough=rough + 0.2 * inside, tone=tone - 0.12 * inside)


# ------------------------------------------------------------------ fırınlama
def _emit_material(attr):
    m = bpy.data.materials.new("bake_" + attr)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    e = nt.nodes.new("ShaderNodeEmission")
    a = nt.nodes.new("ShaderNodeVertexColor")
    a.layer_name = attr
    nt.links.new(a.outputs["Color"], e.inputs["Color"])
    nt.links.new(e.outputs[0], o.inputs[0])
    return m


def use_gpu(scene):
    scene.render.engine = "CYCLES"
    p = bpy.context.preferences.addons["cycles"].preferences
    p.compute_device_type = "OPTIX"
    p.refresh_devices()
    for d in p.devices:
        d.use = d.type == "OPTIX"
    scene.cycles.device = "GPU"


def bake_set(prefix, lo, hi, lo_ao=None, hi_ao=None, size=1024, extrusion=0.12, ray=0.3, ao_samples=48, neighbours=(), margin=10):
    """normal, AO, maske ve yüzey dokularını fırınlar; PNG olarak blender/textures/ altına yazar."""
    sc = bpy.context.scene
    use_gpu(sc)
    sc.render.bake.use_selected_to_active = True
    sc.render.bake.cage_extrusion = extrusion
    sc.render.bake.max_ray_distance = ray
    sc.render.bake.margin = margin
    sc.render.bake.margin_type = "EXTEND"
    sc.world = sc.world or bpy.data.worlds.new("w")
    sc.world.light_settings.distance = 0.9

    m = bpy.data.materials.new("bake_target")
    m.use_nodes = True
    node = m.node_tree.nodes.new("ShaderNodeTexImage")
    m.node_tree.nodes.active = node
    lo_ao, hi_ao = lo_ao or lo, hi_ao or hi
    for o in (lo, lo_ao):
        o.data.materials.clear()
        o.data.materials.append(m)
    plain = bpy.data.materials.new("plain")
    mats = {"mask": _emit_material("mask"), "surf": _emit_material("surf")}
    out = {}

    def run(kind, bake_type, samples, hi_mat, is_color=False):
        img = bpy.data.images.new(f"{prefix}_{kind}", size, size, alpha=False, float_buffer=False)
        img.colorspace_settings.name = "Non-Color"
        node.image = img
        L, H = (lo_ao, hi_ao) if bake_type == "AO" else (lo, hi)
        for o in {hi, hi_ao}:
            o.hide_render = o is not H
        H.data.materials.clear()
        H.data.materials.append(hi_mat)
        for n in neighbours:
            n.hide_render = bake_type != "AO"
        sc.cycles.samples = samples
        select_only(H, L)
        bpy.ops.object.bake(type=bake_type)
        img.filepath_raw = os.path.join(TEX_DIR, f"{prefix}_{kind}.png")
        img.file_format = "PNG"
        img.save()
        out[kind] = img

    # Maskeler doğrusal kalsın diye görünüm dönüşümü fırınlamayı etkilemez (EMIT ham yazar)
    run("normal", "NORMAL", 4, plain)
    run("ao", "AO", ao_samples, plain)
    run("mask", "EMIT", 2, mats["mask"])
    run("surf", "EMIT", 2, mats["surf"])

    # R = AO, G = pürüz, B = ton
    n = size * size * 4
    ao = np.empty(n, np.float32); out["ao"].pixels.foreach_get(ao)
    sf = np.empty(n, np.float32); out["surf"].pixels.foreach_get(sf)
    ao = ao.reshape(-1, 4); sf = sf.reshape(-1, 4)
    orm = np.ones_like(ao)
    orm[:, 0] = ao[:, 0]; orm[:, 1] = sf[:, 1]; orm[:, 2] = sf[:, 0]
    img = bpy.data.images.new(f"{prefix}_orm", size, size, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(orm.ravel())
    img.filepath_raw = os.path.join(TEX_DIR, f"{prefix}_orm.png")
    img.file_format = "PNG"
    img.save()
    for k in ("ao", "surf"):
        os.remove(os.path.join(TEX_DIR, f"{prefix}_{k}.png"))
    for nb in neighbours:
        nb.hide_render = False
    print(f"[bake] {prefix} tamam")


# ------------------------------------------------------------------ malzemeler
def load_tex(name):
    path = os.path.join(TEX_DIR, name + ".png")
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = "Non-Color"
    return img


def save_tex(name, rgba):
    h, w = rgba.shape[:2]
    img = bpy.data.images.new(name + "_out", w, h, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(rgba.astype(np.float32).ravel())
    img.filepath_raw = os.path.join(TEX_DIR, name + ".png")
    img.file_format = "PNG"
    img.save()


def hexrgb(h):
    c = np.array([(h >> 16) & 255, (h >> 8) & 255, h & 255]) / 255.0
    return tuple(np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)) + (1.0,)


SKIN0 = dict(shell=0x2F4A52, trim=0x7D6A4A, belly=0xB9A384, glow=0xFFA53A)


def shell_material(name, prefix, skin=SKIN0, glow_strength=6.0):
    """.blend içinde görünen (oyundakine benzer) malzeme: maske dokusu renkleri karıştırır."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    b = N["Principled BSDF"]
    t_m = N.new("ShaderNodeTexImage"); t_m.image = load_tex(prefix + "_mask")
    t_o = N.new("ShaderNodeTexImage"); t_o.image = load_tex(prefix + "_orm")
    t_n = N.new("ShaderNodeTexImage"); t_n.image = load_tex(prefix + "_normal")
    sm = N.new("ShaderNodeSeparateColor"); L.new(t_m.outputs[0], sm.inputs[0])
    so = N.new("ShaderNodeSeparateColor"); L.new(t_o.outputs[0], so.inputs[0])

    def mix(a, bcol, fac):
        x = N.new("ShaderNodeMix"); x.data_type = "RGBA"
        L.new(fac, x.inputs[0])
        if isinstance(a, tuple): x.inputs[6].default_value = a
        else: L.new(a, x.inputs[6])
        if isinstance(bcol, tuple): x.inputs[7].default_value = bcol
        else: L.new(bcol, x.inputs[7])
        return x.outputs[2]

    c = mix(hexrgb(skin["shell"]), hexrgb(skin["trim"]), sm.outputs[0])
    c = mix(c, hexrgb(skin["belly"]), sm.outputs[1])
    # ton * 2 * AO
    mul = N.new("ShaderNodeMath"); mul.operation = "MULTIPLY"
    L.new(so.outputs[2], mul.inputs[0]); L.new(so.outputs[0], mul.inputs[1])
    mul2 = N.new("ShaderNodeMath"); mul2.operation = "MULTIPLY"; mul2.inputs[1].default_value = 2.0
    L.new(mul.outputs[0], mul2.inputs[0])
    vm = N.new("ShaderNodeVectorMath"); vm.operation = "SCALE"
    L.new(c, vm.inputs[0]); L.new(mul2.outputs[0], vm.inputs[3])
    L.new(vm.outputs[0], b.inputs["Base Color"])
    L.new(so.outputs[1], b.inputs["Roughness"])
    nm = N.new("ShaderNodeNormalMap"); L.new(t_n.outputs[0], nm.inputs["Color"])
    L.new(nm.outputs[0], b.inputs["Normal"])
    b.inputs["Emission Color"].default_value = hexrgb(skin["glow"])
    es = N.new("ShaderNodeMath"); es.operation = "MULTIPLY"; es.inputs[1].default_value = glow_strength
    L.new(sm.outputs[2], es.inputs[0]); L.new(es.outputs[0], b.inputs["Emission Strength"])
    return m


def export_material(name, prefix, suffix=""):
    """glTF için: baseColor = maske (R vurgu, G karın, B ışıma), ORM = AO / pürüz / ton, normal."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    N, L = m.node_tree.nodes, m.node_tree.links
    b = N["Principled BSDF"]
    t_m = N.new("ShaderNodeTexImage"); t_m.image = load_tex(prefix + "_mask" + suffix)
    t_o = N.new("ShaderNodeTexImage"); t_o.image = load_tex(prefix + "_orm" + suffix)
    t_n = N.new("ShaderNodeTexImage"); t_n.image = load_tex(prefix + "_normal" + suffix)
    L.new(t_m.outputs[0], b.inputs["Base Color"])
    so = N.new("ShaderNodeSeparateColor"); L.new(t_o.outputs[0], so.inputs[0])
    L.new(so.outputs[1], b.inputs["Roughness"]); L.new(so.outputs[2], b.inputs["Metallic"])
    nm = N.new("ShaderNodeNormalMap"); L.new(t_n.outputs[0], nm.inputs["Color"])
    L.new(nm.outputs[0], b.inputs["Normal"])
    return m


def flat_material(name, color, rough=0.6, metal=0.0, emit=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = color if len(color) == 4 else (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = b.inputs["Base Color"].default_value
        b.inputs["Emission Strength"].default_value = emit
    return m


def export_glb(filename, objects):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
        for c in o.children_recursive:
            c.select_set(True)
    path = os.path.join(MODEL_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_yup=True,
        export_apply=True, export_image_format="WEBP", export_image_quality=88,
        export_tangents=False, export_animations=False, export_skins=False,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False,
        export_extras=True, export_cameras=False, export_lights=False)
    print(f"[glb] {filename} {os.path.getsize(path) / 1024:.0f} KB")


# ------------------------------------------------------------------ önizleme
def studio(cam_loc, cam_at, lens=50, size=(1100, 700), sand=True, sand_z=-0.3, sun_az=2.35, sun_el=0.42,
           samples=32, engine="CYCLES"):
    sc = bpy.context.scene
    if engine == "CYCLES":
        use_gpu(sc)
        sc.cycles.samples = samples
        sc.cycles.use_denoising = True
    else:
        sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x, sc.render.resolution_y = size
    sc.view_settings.view_transform = "AgX"
    w = sc.world or bpy.data.worlds.new("w")
    sc.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes.get("Background") or w.node_tree.nodes.new("ShaderNodeBackground")
    bg.inputs[0].default_value = (0.42, 0.55, 0.62, 1)
    bg.inputs[1].default_value = 0.55
    if "KK_Sun" not in bpy.data.objects:
        l = bpy.data.lights.new("KK_Sun", "SUN"); l.energy = 4.2; l.angle = 0.02; l.color = (1, 0.80, 0.58)
        o = bpy.data.objects.new("KK_Sun", l); sc.collection.objects.link(o)
    s = bpy.data.objects["KK_Sun"]
    from mathutils import Vector
    # oyundaki azimut: x=cos, z=sin; Blender y = -z
    d = Vector((math.cos(sun_az) * math.cos(sun_el), -math.sin(sun_az) * math.cos(sun_el), math.sin(sun_el)))
    s.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
    if sand and "KK_Sand" not in bpy.data.objects:
        me = bpy.data.meshes.new("KK_Sand")
        k = 60
        me.from_pydata([(-k, -k, 0), (k, -k, 0), (k, k, 0), (-k, k, 0)], [], [(0, 1, 2, 3)])
        o = bpy.data.objects.new("KK_Sand", me); sc.collection.objects.link(o)
        me.materials.append(flat_material("KK_Sand", hexrgb(0xC98F55), 0.95))
    if "KK_Sand" in bpy.data.objects:
        bpy.data.objects["KK_Sand"].location.z = sand_z
        bpy.data.objects["KK_Sand"].hide_render = not sand
    if "KK_Cam" not in bpy.data.objects:
        c = bpy.data.cameras.new("KK_Cam")
        o = bpy.data.objects.new("KK_Cam", c); sc.collection.objects.link(o)
    cam = bpy.data.objects["KK_Cam"]
    cam.data.lens = lens
    cam.location = cam_loc
    cam.rotation_euler = (Vector(cam_at) - Vector(cam_loc)).to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam


def render(name):
    sc = bpy.context.scene
    sc.render.filepath = os.path.join(PREVIEW_DIR, name + ".png")
    sc.render.image_settings.file_format = "PNG"
    bpy.ops.render.render(write_still=True)
    print("[render]", name)
