"""Sandmaw modellerini üretir. Kullanım:
  blender -b --factory-startup --python blender/build_creature.py -- --part segment --clay
Seçenekler: --part segment|head|fins|join|soften|assemble|all, --clay (fırınlamadan hızlı önizleme)"""
import argparse
import math
import os
import sys
import time

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from kk import common as K
from kk import fins, head, segment
import numpy as np


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.preferences.addon_enable(module="cycles")


def clay_material():
    """Yüksek modelin köşe renklerini (mask, surf) doğrudan gösterir."""
    m = bpy.data.materials.new("clay")
    m.use_nodes = True
    N, L = m.node_tree.nodes, m.node_tree.links
    b = N["Principled BSDF"]
    a = N.new("ShaderNodeVertexColor"); a.layer_name = "mask"
    s = N.new("ShaderNodeVertexColor"); s.layer_name = "surf"
    sm = N.new("ShaderNodeSeparateColor"); L.new(a.outputs[0], sm.inputs[0])
    ss = N.new("ShaderNodeSeparateColor"); L.new(s.outputs[0], ss.inputs[0])
    col = K.hexrgb(K.SKIN0["shell"])
    prev = None
    for i, key in enumerate(("trim", "belly")):
        x = N.new("ShaderNodeMix"); x.data_type = "RGBA"
        L.new(sm.outputs[i], x.inputs[0])
        if prev is None:
            x.inputs[6].default_value = col
        else:
            L.new(prev, x.inputs[6])
        x.inputs[7].default_value = K.hexrgb(K.SKIN0[key])
        prev = x.outputs[2]
    k = N.new("ShaderNodeMath"); k.operation = "MULTIPLY"; k.inputs[1].default_value = 2.0
    L.new(ss.outputs[0], k.inputs[0])
    v = N.new("ShaderNodeVectorMath"); v.operation = "SCALE"
    L.new(prev, v.inputs[0]); L.new(k.outputs[0], v.inputs[3])
    L.new(v.outputs[0], b.inputs["Base Color"])
    L.new(ss.outputs[1], b.inputs["Roughness"])
    b.inputs["Emission Color"].default_value = K.hexrgb(K.SKIN0["glow"])
    g = N.new("ShaderNodeMath"); g.operation = "MULTIPLY"; g.inputs[1].default_value = 5.0
    L.new(sm.outputs[2], g.inputs[0]); L.new(g.outputs[0], b.inputs["Emission Strength"])
    return m


def chain_copies(src, n, yaw_deg, step=0.8):
    """Halkayı kıvrılan bir omurga boyunca kopyalar (dönüşte boşluk kalıyor mu diye)."""
    x, y, h = 0.0, 0.0, 0.0
    for i in range(n):
        o = src if i == 0 else bpy.data.objects.new(f"{src.name}_{i}", src.data)
        if i:
            bpy.context.scene.collection.objects.link(o)
        o.location = (x, y, 0)
        o.rotation_euler = (0, 0, h)
        a = math.radians(yaw_deg(i))
        x -= step * math.cos(h + a / 2); y -= step * math.sin(h + a / 2); h += a


def bake_part(prefix, ps, neighbours, size=1024, alone=False, extrusion=0.06, ray=0.16, groups=False):
    """Yamaları ayrık konumda normal/maske, birleşik konumda AO için fırınlar (yalnız tek yan).
    alone: parçalar oyunda birbirine değmiyorsa AO da ayrık konumda alınır."""
    gap = 12.0
    lo_d, hi_d = (K.assemble(ps, m, mirror=False, explode=gap) for m in ("lo", "hi"))
    lo = K.make_object(prefix + "_lo", lo_d)
    hi = K.make_object(prefix + "_hi", hi_d, weld=None)
    lo.location.y = hi.location.y = 200
    pair = (None, None)
    if not alone:
        names = sorted({p.group for p in ps})
        shift = np.array([gap * i - (gap * names.index(p.group) if groups else 0) for i, p in enumerate(ps)])
        near = lambda d: dict(d, verts=d["verts"] - np.array([0, 0, 1.0]) * shift[d["part"]][:, None])
        pair = (K.make_object(prefix + "_lo0", near(lo_d)), K.make_object(prefix + "_hi0", near(hi_d), weld=None))
    K.bake_set(prefix, lo, hi, *pair, size=size, extrusion=extrusion, ray=ray, neighbours=neighbours, ao_samples=32)


def part_segment(args, halves="AB"):
    t0 = time.time()
    if args.clay:
        hi = K.make_object("segment_hi", K.assemble(segment.patches(0.7, "A"), "hi"), weld=None)
        hi.data.materials.append(clay_material())
        chain_copies(hi, 7, lambda i: 0 if i < 3 else 14)
        K.studio((0.4, -3.4, 2.3), (-1.7, 0.0, 0.35), lens=38, samples=20, sand_z=-0.05)
        K.render("segment_clay")
    for h in halves if not args.clay else "":
        reset()
        nb = K.make_object("nb", K.assemble(segment.patches(0.22, h), "hi"), weld=None)
        nb2 = bpy.data.objects.new("nb2", nb.data); bpy.context.scene.collection.objects.link(nb2)
        nb.location.x, nb2.location.x = 0.8, -0.8
        # sırt çizgisinin öbür yanı: ortadaki plakaların gölgesi iki yanda eşit olsun
        nb3 = K.make_object("nb3", segment.mirrored(K.assemble([p for p in segment.patches(0.22, h) if p.mirror], "hi", mirror=False)), weld=None)
        bake_part("segment" + h, segment.patches(1.0, h), [nb, nb2, nb3], size=2048)
    print(f"[sure] segment {time.time() - t0:.1f} s")


def part_join(args):
    """A ve B yarılarını tek 2048 atlasta birleştirir."""
    n = 2048
    for kind in ("normal", "orm", "mask"):
        px = {}
        for h in "AB":
            a = np.empty(n * n * 4, np.float32); K.load_tex(f"segment{h}_{kind}").pixels.foreach_get(a); px[h] = a.reshape(n, n, 4)
        px["A"][:, n // 2:] = px["B"][:, n // 2:]
        K.save_tex(f"segment_{kind}", px["A"])


def part_soften(args):
    """Kırık plaka kenarları: ince kıvrımda fırınlama ışını yer yer arka yüze çarpar ve siyah lekeler bırakır.
    Kıvrım bölgesinde normal düzleştirilir, AO ve aşınma yumuşatılır. Ham dokular değişmez, *_s yazılır."""
    def blur(a, n):
        for ax in (0, 1):
            c = np.cumsum(np.concatenate([np.repeat(a.take([0], ax), n + 1, ax), a, np.repeat(a.take([-1], ax), n, ax)], ax), ax)
            a = (c.take(range(2 * n + 1, c.shape[ax]), ax) - c.take(range(0, c.shape[ax] - 2 * n - 1), ax)) / (2 * n + 1)
        return a
    plates = {"segment": ([p for h in "AB" for p in segment.patches(0.1, h) if not p.name.startswith("deri")], segment.MU, segment.MV),
              "head": ([p for p in head.patches(0.1) if p.name in ("koc", "kas", "yan", "yanak", "sakak", "gerdan") or (p.name.startswith("pul") and not head.SHARED(p.name))], head.MU, head.MV)}
    for prefix, (ps, mu, mv) in plates.items():
        px = {}
        for k in ("normal", "orm", "mask"):
            im = K.load_tex(f"{prefix}_{k}"); n = im.size[0]
            a = np.empty(n * n * 4, np.float32); im.pixels.foreach_get(a); px[k] = a.reshape(n, n, 4)
        for p in ps:
            x0, y0, x1, y1 = (int(round(v * n)) for v in p.uv)
            m = 6; ys, xs = np.arange(y0 - m, y1 + m), np.arange(x0 - m, x1 + m)  # taşma payı da işlenir
            U, V = np.meshgrid(np.clip((xs + .5 - x0) / (x1 - x0), 0, 1), np.clip((ys + .5 - y0) / (y1 - y0), 0, 1))
            _, _, t = K.plate_uv(U, V, mu, mv, (0, 1, 1, 1) if prefix == "segment" else (1, 1, 1, 1))
            w = K.sstep(0.0, 0.30, t)[..., None]
            sl = np.s_[max(0, y0 - m):y1 + m, max(0, x0 - m):x1 + m]
            w = w[max(0, m - y0):, max(0, m - x0):][:px["orm"][sl].shape[0], :px["orm"][sl].shape[1]]
            N, O, M = px["normal"][sl], px["orm"][sl], px["mask"][sl]
            # Arka yüze çarpan ışınlar (ters normal, sıfır AO): geçerli komşulardan doldurulur
            ok = (blur((N[..., 2:3] < 0.56).astype(np.float64), 2) < 0.02).astype(np.float64)
            for A in (N, O, M):
                src = A[..., :3].astype(np.float64)
                near, far = blur(ok, 7), blur(ok, 26)
                fill = np.where(near > 0.05, blur(src * ok, 7) / np.maximum(near, 1e-6), blur(src * ok, 26) / np.maximum(far, 1e-6))
                A[..., :3] = np.where(ok > 0.5, src, np.where(far > 1e-3, fill, src))
            N[..., :3] = N[..., :3] * (1 - .8 * w) + np.array([.5, .5, 1.0]) * .8 * w
            soft = blur(np.maximum(O[..., :3], [0.62, 0.0, 0.36]), 11)
            soft = soft * [0.5, 0.6, 0.5] + np.array([0.38, 0.32, 0.27])  # kırık yüzey: orta ton, düşük kontrast
            O[..., :3] = O[..., :3] * (1 - w) + soft * w
            M[..., :1] = M[..., :1] * (1 - w) + (0.30 + 0.25 * blur(M[..., :1], 11)) * w
        for k, a in px.items():
            K.save_tex(f"{prefix}_{k}_s", a)
    print("[yumusatma] tamam")


def part_detail(args):
    """Yakın plan için döşenebilir ayrıntı: RG = eğim, B = oyuk/ton. FFT ile üretildiği için dikişsizdir."""
    n = 512
    rng = np.random.default_rng(11)
    fx, fy = np.meshgrid(np.fft.fftfreq(n) * n, np.fft.fftfreq(n) * n, indexing="ij")

    def noise(f0, f1, slope, sx=1.0, sy=1.0):
        f = np.hypot(fx * sx, fy * sy)
        a = np.where((f >= f0) & (f <= f1), 1 / np.maximum(f, 1) ** slope, 0)
        z = np.real(np.fft.ifft2(np.fft.fft2(rng.normal(size=(n, n))) * a))
        return z / z.std()
    h = 0.55 * noise(3, 120, 1.1) + 0.45 * noise(4, 200, 0.9, 3.5, 0.6)
    pores = np.clip(noise(20, 70, 0.0) - 1.25, 0, None)
    fiss = np.exp(-(noise(3, 26, 1.0, 1.6, 0.7) / 0.055) ** 2)
    h = h - 1.5 * pores - 1.1 * fiss * np.clip(noise(2, 6, 0.5) + 0.4, 0, 1)
    gx, gy = np.roll(h, -1, 1) - np.roll(h, 1, 1), np.roll(h, -1, 0) - np.roll(h, 1, 0)
    s = 0.42 / np.percentile(np.hypot(gx, gy), 97)
    out = np.ones((n, n, 4), np.float32)
    out[..., 0] = np.clip(0.5 - gx * s, 0, 1); out[..., 1] = np.clip(0.5 - gy * s, 0, 1)
    out[..., 2] = np.clip(0.5 + 0.16 * h, 0, 1)
    K.save_tex("detail", out)


def part_human(args):
    """İnsan ölçeğinde, döşenebilir kabuk yüzeyi (4 m = 1 kare): dallanan çatlaklar, kopuk katmanlar, çakıl, çizik.
    RG = eğim, B = ton (çatlak < 0.25, çakıl > 0.78). Sürücünün çevresinde 3 m'den bakınca dayanmalı."""
    n = 1024
    rng = np.random.default_rng(29)
    y, x = np.meshgrid((np.arange(n) + .5) / n, (np.arange(n) + .5) / n, indexing="ij")
    fx, fy = np.meshgrid(np.fft.fftfreq(n) * n, np.fft.fftfreq(n) * n, indexing="ij")

    def noise(f0, f1, slope, sx=1.0, sy=1.0):
        f = np.hypot(fx * sx, fy * sy)
        a = np.where((f >= f0) & (f <= f1), 1 / np.maximum(f, 1) ** slope, 0)
        z = np.real(np.fft.ifft2(np.fft.fft2(rng.normal(size=(n, n))) * a))
        return z / z.std()

    def cells(k, warp, jitter=0.9):
        """k x k periyodik hücre: F1, F2, hücre tohumu"""
        pt = 0.5 + (rng.random((k, k, 2)) - .5) * jitter; sd = rng.random((k, k))
        u, v = x * k + warp[0], y * k + warp[1]
        i, j = np.floor(u).astype(int), np.floor(v).astype(int)
        d1 = np.full((n, n), 9.0); d2 = d1.copy(); s = np.zeros((n, n))
        for a in (-1, 0, 1):
            for b in (-1, 0, 1):
                ii, jj = (i + a) % k, (j + b) % k
                d = np.hypot(i + a + pt[jj, ii, 0] - u, j + b + pt[jj, ii, 1] - v)
                near = d < d1
                d2 = np.where(near, d1, np.minimum(d2, d)); s = np.where(near, sd[jj, ii], s); d1 = np.where(near, d, d1)
        return d1, d2, s
    W = lambda a: (a * noise(6, 160, 1.0), a * noise(6, 160, 1.0))
    lump = noise(1, 12, 1.4); grain = noise(40, 400, 0.5); streak = noise(3, 260, 0.9, 5.0, 0.55)
    a1, a2, s1 = cells(5, W(0.050)); b1, b2, s2 = cells(13, W(0.085))
    big = K.sstep(0.060, 0.012, a2 - a1); fine = K.sstep(0.075, 0.015, b2 - b1) * K.sstep(-0.3, 0.7, noise(1, 6, 0.8))
    step = (s1 - .5) * 0.9 + (s2 - .5) * 0.28 * K.sstep(-0.3, 0.7, noise(1, 6, 0.8))  # hücreler farklı yükseklikte kırılmış
    c1, _, s3 = cells(30, W(0.05)); rad = 0.10 + 0.30 * s3 ** 3
    pick = (s3 > 0.52) & (noise(1, 7, 0.6) > 0.15)
    c1 = c1 * (1 + 0.22 * noise(25, 120, 0.8)); rad = np.minimum(rad, 0.34)
    peb = np.clip(1 - (c1 / rad) ** 2, 0, 1) ** 0.4 * pick * (0.85 + 0.08 * noise(60, 300, 0.4))
    e1, _, s4 = cells(75, W(0.0)); grit = np.clip(1 - (e1 / 0.30) ** 2, 0, 1) ** 0.5 * (s4 > 0.55) * K.sstep(-0.4, 0.8, noise(1, 8, 0.6))
    h = 0.9 * lump + 0.30 * streak + 0.10 * grain + 1.5 * step - 3.2 * big - 1.4 * fine
    h = np.maximum(h, h * 0.4 + 3.4 * peb * rad / 0.3) + 0.55 * grit
    gx, gy = np.roll(h, -1, 1) - np.roll(h, 1, 1), np.roll(h, -1, 0) - np.roll(h, 1, 0)
    s = 0.46 / np.percentile(np.hypot(gx, gy), 98)
    out = np.ones((n, n, 4), np.float32)
    out[..., 0] = np.clip(0.5 - gx * s, 0, 1); out[..., 1] = np.clip(0.5 - gy * s, 0, 1)
    tone = 0.50 + 0.06 * lump + 0.055 * streak + 0.03 * grain + 0.10 * (s1 - .5) + 0.08 * (s2 - .5)
    tone = np.clip(tone, 0.30, 0.72) * (1 - 0.72 * np.maximum(big, 0.7 * fine))
    out[..., 2] = np.where(peb > 0.05, 0.80 + 0.18 * s3, np.where(grit > 0.3, np.maximum(tone, 0.60), tone))
    K.save_tex("human", out)


def head_groups(ps, mode, fit=False):
    """Baş, tek ağız perdesi ve dört öğütücü halka: ayrı nesneler. Hepsi baş çerçevesinde modellenir."""
    obs = {}
    for name, group in [("head", "body"), ("perde", "perde")] + [(f"halka{j}", f"halka{j}") for j in range(len(head.RINGS))]:
        sel = [p for p in ps if p.group == group]
        data = K.assemble(sel, mode)
        if fit:
            inner = np.array([p.name in ("bogaz", "kor") or name != "head" for p in sel])[data["part"]]
            data["verts"] = np.where(inner[:, None], head.fit(data["verts"], True), head.fit(data["verts"]))
        obs[name] = K.make_object(name, data)
    return obs


def iris_copies(o, jaw):
    """Önizleme için yedi perdeyi açıklığa göre yerleştirir (oyunda bunu gölgelendirici yapar)."""
    from mathutils import Matrix, Vector
    p, m = Vector(head.PIVOT), Vector((0, 0, head.Z0))
    rx = lambda a, c: Matrix.Translation(c) @ Matrix.Rotation(a, 4, "X") @ Matrix.Translation(-c)
    for i in range(head.BLADES):
        q = o if i == 0 else bpy.data.objects.new(f"perde_{i}", o.data)
        if i:
            bpy.context.scene.collection.objects.link(q)
        k = 1 - 0.30 * jaw
        own = Matrix.Translation(p + (p - Vector((p.x, 0, head.Z0))) * 0.05 * jaw + Vector((-0.20 * jaw, 0, 0))) @ Matrix.Rotation(-math.radians(60) * jaw, 4, "X") @ Matrix.Diagonal((1, k, k, 1)) @ Matrix.Translation(-p)
        q.matrix_world = rx(i * head.STEP, m) @ own


def part_head(args):
    t0 = time.time()
    ps = head.patches(0.6 if args.clay else 0.8)
    if args.clay:
        mat = clay_material()
        hi = head_groups(ps, "hi")
        for o in hi.values():
            o.data.materials.append(mat)
        seg = K.make_object("segment_hi", K.assemble(segment.patches(0.3), "hi"))
        seg.data.materials.append(mat)
        chain_copies(seg, 6, lambda i: 4)
        for o in bpy.data.objects:
            if o.name.startswith("segment_hi"):
                o.location.x -= 0.8
        iris_copies(hi["perde"], 0.0)
        K.studio((6.0, -3.0, 1.6), (0.2, 0.0, 0.10), lens=48, samples=20, sand_z=0.02)
        K.render("head_clay_34")
        for o in [o for o in bpy.data.objects if o.name.startswith("perde_")]:
            bpy.data.objects.remove(o)
        iris_copies(hi["perde"], 1.0)
        K.studio((6.2, -0.9, 0.9), (0.4, 0.0, 0.17), lens=60, samples=20, sand_z=0.02)
        K.render("head_clay_open")
    else:
        for k, o in head_groups(ps, "lo").items():
            print("[tri]", k, K.tri_count(o)); bpy.data.objects.remove(o)
        bake_part("head", [p for p in ps if not head.SHARED(p.name)], [], size=2048, groups=True)
    print(f"[sure] head {time.time() - t0:.1f} s")


def part_fins(args):
    ps = fins.patches(0.6 if args.clay else 1.0)
    lo = K.make_object("fins_lo", K.assemble(ps, "lo"))
    print(f"[tri] fins {K.tri_count(lo)}")
    lo.hide_render = True
    if args.clay:
        hi = K.make_object("fins_hi", K.assemble(ps, "hi")); hi.data.materials.append(clay_material())
        K.studio((2.2, -7.5, 4.6), (0.6, -0.4, 0.0), lens=42, samples=24)
        K.render("fins_clay")
    else:
        bake_part("fins", ps, [], alone=True)


def empty(name, loc, parent):
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.empty_display_size = 0.15
    e.location, e.parent = loc, parent
    return e


def build_game_meshes():
    """Oyun ağlarını kurar; malzemeler sonradan atanır. Döner: ad -> (nesne, malzeme anahtarı)"""
    out = {}
    for name in segment.VARIANTS:  # üç halka çeşidi: aynı atlas, farklı sırt/yan eşleşmesi
        out[name] = (K.make_object(name, segment.variant(name, "lo")), "segment")
        out[name + "_lod"] = (K.make_object(name + "_lod", segment.variant(name, "lod")), "segment")
    hg = head_groups(head.patches(), "lo", fit=True)
    for k, o in hg.items():
        out[k] = (o, "head")
        if k != "head":
            o.parent = hg["head"]
    mouth, pivot = head.fit(np.array([(0, 0, head.Z0), tuple(head.PIVOT)]), True)
    empty("agiz", tuple(mouth), hg["head"])
    empty("mentese", tuple(pivot), hg["head"])
    fp = fins.patches()
    for name, group in (("paddle", "body"), ("tail", "tail")):
        out[name] = (K.make_object(name, K.assemble([p for p in fp if p.group == group], "lo")), "fins")
    q = 0.5  # yakın plan ayrıntı dokusunu taşıyan küçük kart; oyunda çizilmez
    out["ayrinti"] = (K.make_object("ayrinti", dict(verts=np.array([(-q, -q, 0), (q, -q, 0), (q, q, 0), (-q, q, 0)]), faces=np.array([(0, 1, 2, 3)]),
                                                    uvs=np.array([(0, 0), (1, 0), (1, 1), (0, 1.0)]), colors=None)), "ayrinti")
    out["insan"] = (K.make_object("insan", dict(verts=np.array([(-q, -q, 0), (q, -q, 0), (q, q, 0), (-q, q, 0)]) + 1.5, faces=np.array([(0, 1, 2, 3)]),
                                                uvs=np.array([(0, 0), (1, 0), (1, 1), (0, 1.0)]), colors=None)), "insan")
    return out


def part_assemble(args):
    g = build_game_meshes()
    for k, (o, _) in g.items():
        print(f"[tri] {k} {K.tri_count(o)}")
    ex = {p: K.export_material(p, p, "" if p == "fins" else "_s") for p in ("segment", "head", "fins")}
    def card(name, tex):
        m = bpy.data.materials.new(name); m.use_nodes = True
        t = m.node_tree.nodes.new("ShaderNodeTexImage"); t.image = K.load_tex(tex)
        m.node_tree.links.new(t.outputs[0], m.node_tree.nodes["Principled BSDF"].inputs["Base Color"])
        return m
    ex["ayrinti"], ex["insan"] = card("ayrinti", "detail"), card("insan", "human")
    for o, key in g.values():
        o.data.materials.clear(); o.data.materials.append(ex[key])
    K.export_glb(args.out, [o for o, _ in g.values() if o.parent is None])

    if args.fast:
        return
    # .blend sahnesi: oyun ağlarıyla kurulmuş örnek yaratık
    show = {p: K.shell_material(p + "_gosterim", p) for p in ("segment", "head", "fins")}
    show["ayrinti"], show["insan"] = ex["ayrinti"], ex["insan"]
    for o, key in g.values():
        o.data.materials.clear(); o.data.materials.append(show[key])
    link = bpy.context.scene.collection.objects.link

    def inst(name, loc, rot=(0, 0, 0), scale=(1, 1, 1)):
        o = bpy.data.objects.new(name + "_ornek", g[name][0].data)
        link(o); o.location, o.rotation_euler, o.scale = loc, rot, scale
    n, x, y, h = 24, -0.8, 0.0, 0.0
    for i in range(n):
        s = 1.0 if i < n - 2 else (0.69, 0.32)[i - n + 2]
        inst(f"segment{(0, 1, 2, 1, 0, 2)[i % 6]}", (x, y, 0), (0, 0, h), (1, s, s))
        if i > 5:
            if i % 2 == 0:
                for q in (1, -1):
                    inst("paddle", (x - q * math.sin(h) * 1.08 * s, y + q * math.cos(h) * 1.08 * s, -0.12), (q * -0.1, 0.2 * math.sin(i), h), (s, q * s, s))
        a = 0.17 * math.sin(i * 0.42)
        x -= 0.8 * math.cos(h); y -= 0.8 * math.sin(h); h += a
    inst("tail", (x + 0.5 * math.cos(h), y + 0.5 * math.sin(h), 0), (0, 0, h), (.8, .8, .8))
    iris_copies(g["perde"][0], 0.0)
    for i, k in enumerate(("segment0", "segment1", "segment2", "segment0_lod", "segment1_lod", "segment2_lod", "paddle", "tail", "ayrinti", "insan")):
        g[k][0].location = (i * 3.0 - 6, 9, 0.3)
    K.studio((6.2, -5.4, 2.5), (-1.6, 0.0, 0.1), lens=42, samples=40)
    K.render("assembled_34")
    K.studio((-9.5, -7.5, 5.5), (-3.5, 1.0, 0.0), lens=40, samples=32)
    K.render("assembled_back")
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(K.HERE, "sandmaw.blend"), compress=True)
    print("[blend] sandmaw.blend")


# Sürücü ayrı üretilir: blender/build_rider.py
PARTS = {"segment": part_segment, "segA": lambda a: part_segment(a, "A"), "segB": lambda a: part_segment(a, "B"), "join": part_join, "detail": part_detail, "human": part_human, "head": part_head, "soften": part_soften, "fins": part_fins, "assemble": part_assemble}
ALL = ["segment", "join", "detail", "human", "head", "soften", "fins", "assemble"]

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--part", default="all")
    ap.add_argument("--clay", action="store_true")
    ap.add_argument("--out", default="creature.glb")
    ap.add_argument("--fast", action="store_true", help="yalnız GLB; önizleme ve .blend yazılmaz")
    args = ap.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    for name in (ALL if args.part == "all" else [args.part]):
        reset()
        PARTS[name](args)
