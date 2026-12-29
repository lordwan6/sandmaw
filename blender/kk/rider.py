"""Sürücü "Çapacı" v0.6 (1.8 m, 7,5 baş). Bütün giysi parçaları tek dinlenme duruşunda modellenir ve
yumuşak ağırlıklarla kemiklere bağlanır; parçalar eklemlerde kopmaz. Özgün giysi: bedene oturan çivit dokuma
ceket, kemik rengi keten pantolon (deri oturak ve iç bacak), dolgulu dizlik, deri kaval kemiği siperi, küçük
omuz örtüsü, zincirin yükünü taşıyan deri koşum, alet kemeri, yassı matara, kolluk, eldiven, çizme, sarılmış
başörtüsü ve gözlük. Hortum, burun tıkacı, nervürlü ya da su geri kazanan giysi YOKTUR.
Eksenler: ileri +X, sol +Y, yukarı +Z, taban z = 0. Doku: albedo (karekök kodlu), normal, ORM (AO, pürüz, metal)."""
import numpy as np
from .common import Patch, Detail, curve, fbm, hexrgb, lerp, normalize, perlin, sstep, worley

C = {k: np.array(hexrgb(v)[:3]) for k, v in dict(
    indigo=0x4A5C92, navy=0x3A4872, bone=0xC9B790, ochre=0xC0801F, leather=0x5A3620, dark=0x2C2019, tan=0x94612F, bronze=0xB07C3C,
    cream=0xCDB88F, skin=0x8A5638, glass=0x11100E, rope=0x76603C, iron=0x5A5048, dust=0xB98A58).items()}
TAU = 2 * np.pi

# ------------------------------------------------------------------ iskelet (src/creature/rider-rig.js ile aynı)
BONES = ["pelvis", "spine", "chest", "neck", "head", "clavL", "clavR", "uarmL", "uarmR", "farmL", "farmR", "handL", "handR",
         "thighL", "thighR", "shinL", "shinR", "footL", "footR",
         "backL", "backR", "backL2", "backR2", "sideL", "sideR", "sideL2", "sideR2"]
BI = {n: i for i, n in enumerate(BONES)}
SHO = np.array([0.0, 0.180, 1.445]); ARM = normalize(np.array([0.30, 0.62, -0.72])); L1, L2 = 0.285, 0.265
_p = np.array([-0.70, 0.20, -0.45]); POLE = normalize(_p - ARM * (_p @ ARM)); ELB = np.cross(ARM, POLE)
PRO = 0.85  # el içe dönük
WRI = SHO + ARM * (L1 + L2)
GRIP = -POLE * np.cos(PRO) - ELB * np.sin(PRO); PALM = -ELB * np.cos(PRO) + POLE * np.sin(PRO)
HIP_Z, KNEE_Z, ANK_Z, LEG_Y = 0.945, 0.505, 0.085, 0.10
HEAD0, HS = np.array([0.018, 0.0, 1.560]), 0.84


def weights(scheme, P):
    """-> (n, kemik) ağırlıkları. Sol/sağ, y işaretinden bulunur."""
    n = len(P); W = np.zeros((n, len(BONES)))
    x, y, z = P.T; left = y >= 0; ya = np.abs(y); Pm = np.stack([x, ya, z], 1)

    def put(name, w):
        w = np.broadcast_to(w, n)
        if name in BI: W[:, BI[name]] += w
        else:
            a, b = (name + "L", name + "R") if not name.endswith("2") else (name[:-1] + "L2", name[:-1] + "R2")
            W[:, BI[a]] += w * left; W[:, BI[b]] += w * ~left

    def torso(k=1.0, arms=0.0):
        a = sstep(1.02, 1.14, z); b = sstep(1.16, 1.32, z); c = sstep(1.47, 1.54, z) * (1 - sstep(.08, .13, ya))
        cl = 0.75 * sstep(.07, .17, ya) * sstep(1.33, 1.43, z)
        t = (Pm - SHO) @ ARM
        u = arms * sstep(-0.05, 0.10, t) * sstep(1.18, 1.36, z) if np.ndim(arms) or arms else 0 * z
        r = k * (1 - u)
        put("uarm", k * u); put("clav", r * cl * b); r = r * (1 - cl * b)
        put("neck", r * c); r = r * (1 - c)
        put("chest", r * b); put("spine", r * a * (1 - b)); put("pelvis", r * (1 - a) * (1 - b))

    if scheme in BI: W[:, BI[scheme]] = 1
    elif scheme in ("hand", "foot", "shin", "farm"): put(scheme, 1.0)
    elif scheme == "torso": torso()
    elif scheme == "mantle": torso(1.0, 0.72)
    elif scheme == "head_neck":
        h = sstep(1.55, 1.64, z); put("head", h); torso(1 - h)
    elif scheme == "arm":
        t = (Pm - SHO) @ ARM
        s = sstep(-0.09, 0.05, t); e = sstep(L1 - .055, L1 + .055, t); h = sstep(L1 + L2 - .05, L1 + L2 + .02, t)
        put("clav", 1 - s); put("uarm", s * (1 - e)); put("farm", e * (1 - h)); put("hand", h)
    elif scheme == "leg":
        a = sstep(HIP_Z + .07, HIP_Z - .09, z); b = sstep(KNEE_Z + .065, KNEE_Z - .065, z); c = sstep(ANK_Z + .075, ANK_Z - .005, z)
        put("pelvis", 1 - a); put("thigh", a * (1 - b)); put("shin", b * (1 - c)); put("foot", c)
    elif scheme == "hips":  # iki bacağın birleştiği parça: orta hat leğende kalır
        a = sstep(HIP_Z + .05, HIP_Z - .11, z) * sstep(.015, .085, ya); put("pelvis", 1 - a); put("thigh", a)
    elif scheme == "knee":  # dizlik kavalla döner, üst kenarı biraz uylukta kalır
        b = .45 + .55 * sstep(KNEE_Z + .07, KNEE_Z - .02, z); put("thigh", 1 - b); put("shin", b)
    else: raise KeyError(scheme)
    return W


def top3(W):
    """En ağır üç kemik: (paket numara, w1, w2); w0 = 1 - w1 - w2."""
    i = np.argsort(-W, 1)[:, :3]; w = np.take_along_axis(W, i, 1); w /= w.sum(1, keepdims=True)
    return np.stack([i[:, 0] + 32.0 * i[:, 1] + 1024.0 * i[:, 2], w[:, 1], w[:, 2]], 1)


# ------------------------------------------------------------------ yüzey üreticileri
def loft(z, rx, ry, cx=0.0, cy=0.0, arc=(0.0, TAU), sq=1.0, fn=None):
    """U: z boyunca, V: çevre açısı (0 = ön, +pi/2 = sol)."""
    z = np.asarray(z, float); k = np.linspace(0, 1, len(z))
    g = lambda q, U: curve(k, np.broadcast_to(np.asarray(q, float), len(z)), U)

    def f(U, V):
        A = lerp(arc[0], arc[1], V); ca, sa = np.cos(A), np.sin(A)
        p = np.stack([g(cx, U) + g(rx, U) * np.sign(ca) * np.abs(ca) ** sq, g(cy, U) + g(ry, U) * np.sign(sa) * np.abs(sa) ** sq, g(z, U)], 1)
        return fn(p, U, A) if fn else p
    return f


def tube(path, ra, rb=None, up=(0, 0, 1.0), fn=None, sq=1.0):
    """Yol boyunca kesit. U: yol, V: çevre. ra: up yönünde, rb: yan yarıçap."""
    path = np.asarray(path, float); k = np.linspace(0, 1, len(path)); rb = ra if rb is None else rb
    g = lambda q, U: curve(k, np.broadcast_to(np.asarray(q, float), len(path)), U)
    pos = lambda U: np.stack([g(path[:, i], U) for i in range(3)], 1)

    def f(U, V):
        T = normalize(pos(np.clip(U + 2e-3, 0, 1)) - pos(np.clip(U - 2e-3, 0, 1)))
        u = np.broadcast_to(np.asarray(up, float), T.shape); A = normalize(u - T * np.sum(u * T, 1, keepdims=True)); B = np.cross(T, A)
        a = V * TAU; c, s = np.cos(a), np.sin(a)
        c, s = np.sign(c) * np.abs(c) ** sq, np.sign(s) * np.abs(s) ** sq
        m = 1.0 if fn is None else fn(U, a)[:, None]
        return pos(U) + A * (g(ra, U) * c)[:, None] * m + B * (g(rb, U) * s)[:, None] * m
    return f


def ball(c, r, rot=None, sq=1.0, fn=None):
    r = np.broadcast_to(np.asarray(r, float), 3); M = np.eye(3) if rot is None else np.asarray(rot, float)

    def f(U, V):
        t = lerp(0.02, np.pi - 0.02, U); a = V * TAU; e = lambda q: np.sign(q) * np.abs(q) ** sq
        p = np.stack([r[0] * e(np.sin(t)) * e(np.cos(a)), r[1] * e(np.sin(t)) * e(np.sin(a)), -r[2] * e(np.cos(t))], 1)
        if fn: p = fn(p, U, a)
        return np.asarray(c, float) + p @ M
    return f


def ring(c, axis, R, r, squash=1.0, R2=None):
    ax = normalize(np.asarray(axis, float)); a = normalize(np.cross(ax, [0.01, 0.02, 1.0] if abs(ax[2]) < 0.9 else [1.0, 0, 0])); b = np.cross(ax, a)
    R2 = R if R2 is None else R2

    def f(U, V):
        cu, su = np.cos(U * TAU)[:, None], np.sin(U * TAU)[:, None]
        d = normalize(cu * a / R + su * b / R2)
        return np.asarray(c, float) + cu * a * R + su * b * R2 + d * (r * np.cos(V * TAU))[:, None] + ax * (r * squash * np.sin(V * TAU))[:, None]
    return f


# ------------------------------------------------------------------ malzemeler
def out(col, disp=0.0, rough=0.85, metal=0.0):
    c = np.sqrt(np.clip(col, 0, 1))
    return Detail(disp=disp, trim=c[..., 0], belly=c[..., 1], glow=c[..., 2], rough=rough, tone=metal)


def ridge(p, o=3):
    return 1 - 2.2 * np.abs(fbm(p, o))


def cloth(col, Lu, Lv, seed=0.0, amp=0.006, hang=1.0, freq=5.0, dirt=0.5, hem=0.0, col2=None, border=None, seams=(), folds=None):
    """Yıpranmış dokuma. hang: 1 asılı uzun kıvrım, 0 buruşuk. folds: (u merkezi, genişlik, kuvvet) sıkışma kıvrımları."""
    def f(U, V, P, N):
        a, b = U * Lu, V * Lv
        w = 0.4 * fbm(np.stack([a * 6, b * 6, 0 * a + seed + 9], -1), 2)
        drape = ridge(np.stack([b * freq * 1.7 + w, a * freq * (1.4 - 1.05 * hang) + w, 0 * a + seed], -1))
        crumple = ridge(np.stack([b * 13 + w, a * 11, 0 * a + seed + 5], -1), 4)
        fine = fbm(np.stack([b * 42, a * 42, 0 * a + seed + 2], -1), 3)
        disp = amp * drape * (0.55 + 0.6 * U) + 0.0026 * crumple + 0.0008 * fine
        for u0, wd, k in folds or ():  # kemer altı, dirsek, diz: enine sıkışan kumaş
            g = np.exp(-((U - u0) / wd) ** 2)
            disp = disp + k * g * ridge(np.stack([b * 5 + w * 2, a * 30 + 2.2 * np.sin(b * 16 + seed), 0 * a + seed + 21], -1), 2)
        weave = np.sin(a * 1500) * np.sin(b * 1500)
        fade = fbm(P * 7 + seed, 3)
        c = np.broadcast_to(col, (len(U), 3)) * (1 + 0.16 * drape + 0.13 * crumple + 0.12 * fine + 0.05 * weave)[:, None]
        if col2 is not None: c = lerp(c, col2 * (1 + 0.2 * fine[:, None]), sstep(-0.05, 0.30, fade)[:, None] * 0.6)
        c = lerp(c, c * 1.45 + 0.02, (sstep(0.35, 0.85, drape) * 0.45)[:, None])  # sırtlarda güneşten solma
        if border is not None:
            bc, wd = border; d = (1 - U) * Lu
            m = sstep(wd, wd - .004, d); line = sstep(.003, .0012, np.abs(d - wd)) + sstep(.003, .0012, np.abs(d - wd * .45))
            c = lerp(c, bc * (0.9 + 0.25 * fine[:, None]), (0.75 * m)[:, None]); c = c * (1 - 0.35 * np.clip(line, 0, 1))[:, None]; disp = disp + .0018 * m
        for axis, at in seams:  # dikiş: çukur çizgi, iki yanında iplik
            d = (U - at) * Lu if axis == "u" else (V - at) * Lv; s = b if axis == "u" else a
            e = np.exp(-(d / .0035) ** 2); st = np.exp(-((np.abs(d) - .008) / .0018) ** 2) * (np.sin(s * 520) > -.2)
            disp = disp - .003 * e + .001 * st; c = c * (1 - .35 * e)[:, None]; c = lerp(c, C["cream"] * .7, (.55 * st)[:, None])
        if hem:  # saçaklı, kirli etek ucu
            c = lerp(c, C["dust"] * (0.8 + .3 * fine[:, None]), (hem * sstep(.55, 1., U + .12 * fade))[:, None])
        c = lerp(c, C["dust"], np.clip(dirt * (0.10 + 0.55 * fbm(P * 11 + 3 + seed, 4) + 0.20 * sstep(.1, -.6, drape)), 0, .6)[:, None])
        return out(c, disp, 0.93 - 0.05 * drape)
    return f


def bandage(col, turns, seed=0.0, tilt=0.25, h=0.0045, alt=None, dirt=0.35):
    def f(U, V, P, N):
        s = U * turns + tilt * np.sin(V * TAU + seed) + 0.12 * fbm(P * 14 + seed, 2) + V
        i = np.floor(s); t = s - i
        cr = fbm(P * np.array([60, 60, 26]) + i[:, None], 3); pl = ridge(np.stack([V * 9 + i * 3.1, t * 1.2, 0 * t + seed], -1), 2)
        c = np.broadcast_to(col, (len(U), 3)) * (0.80 + 0.30 * np.sin(i * 9.7 + seed) ** 2)[:, None]
        if alt is not None: c = lerp(c, alt, (np.sin(i * 4.1 + seed) > 0.55).astype(float)[:, None] * .8)
        c = c * (1 + 0.20 * cr + .10 * pl - 0.45 * sstep(0.16, 0.0, t))[:, None]
        c = lerp(c, C["dust"], np.clip(dirt * (0.35 + fbm(P * 11 + 3, 3)), 0, 0.7)[:, None])
        return out(c, h * (t ** 0.35) * sstep(1.0, 0.94, t) + 0.0016 * cr + .0014 * pl, 0.93)
    return f


def hide(col=C["leather"], Lu=0.2, Lv=0.6, seed=0.0, edge="v", studs=0, dirt=.25):
    """Eskimiş deri. edge: dikişli kenarların ekseni (u, v ya da boş)."""
    def f(U, V, P, N):
        n = fbm(P * 16 + seed, 4); f1, f2, _ = worley(P * 110 + seed)
        cr = sstep(0.05, 0.0, np.abs(perlin(P * 24 + seed))) * 0.6; wr = ridge(P * 34 + seed, 2)
        disp, metal, rim, st = 0.0012 * n + 0.0007 * sstep(0, 0.3, f2 - f1) - 0.0012 * cr + .0010 * wr, 0 * U, 0 * U, 0 * U
        if edge:
            q, L, o = (U, Lu, V * Lv) if edge == "u" else (V, Lv, U * Lu); e = np.minimum(q, 1 - q) * L
            rim = sstep(0.009, 0.002, e); st = sstep(0.0022, 0.0008, np.abs(e - 0.010)) * (np.sin(o * 620) > -0.2)
        c = np.broadcast_to(col, (len(U), 3)) * (1 + 0.40 * n + 0.55 * rim - 0.30 * cr + .22 * wr)[:, None]
        c = lerp(c, C["cream"] * 0.7, (0.7 * st)[:, None]); disp = disp + .0010 * st
        if studs:
            k = U * studs; d = np.hypot((k - np.floor(k) - 0.5) * Lu / studs, (V - 0.25) * Lv)
            b = np.sqrt(np.clip(1 - (d / 0.008) ** 2, 0, 1)); metal = sstep(0, .2, b); c = lerp(c, C["bronze"], metal[:, None]); disp = disp + .004 * b
        c = lerp(c, C["dust"], np.clip(dirt * (.25 + fbm(P * 12 + seed + 7, 3) + .5 * cr), 0, .6)[:, None])
        return out(c, disp, 0.60 + 0.18 * n - 0.10 * rim - .2 * metal, metal)
    return f


def metal_d(col=C["bronze"], seed=0.0, engrave=0.0, links=0):
    def f(U, V, P, N):
        n = fbm(P * 26 + seed, 4); dent = worley(P * 38 + seed)[0]
        line = sstep(0.16, 0.0, np.abs(np.sin(P[:, 2] * 150 + 3.5 * np.sin(P[:, 1] * 30)))) * engrave
        pat = sstep(-0.05, 0.35, fbm(P * 13 + seed + 9, 3))
        c = lerp(np.broadcast_to(col, (len(U), 3)), col * np.array([.35, .30, .28]) + .01, (0.5 * pat + 0.35 * line)[:, None]) * (1 + 0.4 * n)[:, None]
        lk = np.abs(np.sin(U * np.pi * links)) if links else 0 * U
        return out(c * (1 - .6 * (links > 0) * (1 - lk) ** 2)[:, None], -0.0014 * sstep(0.5, 0.1, dent) - 0.0016 * line + .004 * lk ** .5 * (links > 0), 0.36 + 0.35 * pat + 0.1 * n, 0.92 * (1 - 0.5 * pat))
    return f


def quilt(col, Lu, Lv, cell=.045, seed=0.0, h=.004, dirt=.35):
    """Baklava dikişli dolgulu kumaş."""
    def f(U, V, P, N):
        a, b = U * Lu / cell, V * Lv / cell; n = fbm(P * 42 + seed, 3); g = fbm(P * 9 + seed, 3)
        q = np.minimum(np.abs(np.sin(np.pi * (a + b) + .15 * g)), np.abs(np.sin(np.pi * (a - b) + .15 * g)))
        k = np.sqrt(np.clip(q, 0, 1)); st = sstep(.16, .05, q)
        c = np.broadcast_to(col, (len(U), 3)) * (.80 + .28 * k + .16 * n - .30 * st)[:, None]
        c = lerp(c, C["dust"], np.clip(dirt * (.25 + g + .5 * (1 - k)), 0, .5)[:, None])
        return out(c, h * k + .0008 * n, .92)
    return f


def panels(base, *items):
    """Kumaşın üstüne dikilmiş parçalar. items: (işaretli uzaklık fonksiyonu (m, içeride artı), kaplama, kalınlık)."""
    def f(U, V, P, N):
        d = base(U, V, P, N); c = np.stack([d.trim, d.belly, d.glow], 1) ** 2; h = d.disp + 0 * U; r = d.rough + 0 * U; m = d.tone + 0 * U
        for sd, det, th in items:
            q = sd(U, V, P); k = sstep(-.0012, .0012, q); e = det(U, V, P, N); s = (U + V) * 1.3 + P[:, 2] * .6
            st = np.exp(-((q - .008) / .0016) ** 2) * (np.sin(s * 700) > -.2); gap = np.exp(-(q / .0025) ** 2)
            c2 = np.stack([e.trim, e.belly, e.glow], 1) ** 2; c = lerp(c, c2, k[:, None])
            c = lerp(c, C["cream"] * .8, (.6 * st)[:, None]) * (1 - .45 * gap)[:, None]
            h = lerp(h, e.disp + th, k) - .0015 * gap + .0008 * st; r = lerp(r, e.rough + 0 * U, k); m = lerp(m, e.tone + 0 * U, k)
        return out(c, h, r, m)
    return f


def rope_d(turns):
    def f(U, V, P, N):
        k = np.abs(np.sin(U * np.pi * turns + V * TAU)) ** .6
        return out(np.broadcast_to(C["rope"], (len(U), 3)) * (0.45 + 0.6 * k + 0.2 * fbm(P * 70, 2))[:, None], 0.0022 * k, 0.95)
    return f


def skin_d(U, V, P, N):
    n = fbm(P * 40, 3)
    return out(np.broadcast_to(C["skin"], (len(U), 3)) * (0.92 + 0.22 * n)[:, None], 0.0005 * n, 0.62)


def glass_d(U, V, P, N):
    return out(np.broadcast_to(C["glass"], (len(U), 3)), 0.0, 0.10, 0.0)


# ------------------------------------------------------------------ gövde ölçüleri
CZ = np.array([.985, 1.04, 1.10, 1.18, 1.27, 1.35, 1.405, 1.445, 1.480, 1.515, 1.545])
CX = np.array([.114, .119, .121, .131, .142, .141, .131, .115, .096, .076, .064])
CY = np.array([.140, .146, .147, .164, .186, .197, .196, .180, .146, .098, .070])
MZ = np.array([1.555, 1.530, 1.500, 1.465, 1.425, 1.385, 1.350])  # omuz örtüsü
MX = np.array([.072, .094, .118, .138, .151, .158, .161])
MY = np.array([.076, .114, .178, .230, .256, .265, .264])
LZ = np.array([.345, .40, .46, .505, .56, .64, .74, .84, .90, .95, 1.00])  # pantolon paçası
LX = np.array([.046, .052, .062, .062, .067, .076, .087, .098, .102, .100, .090])
LY = np.array([.045, .050, .059, .058, .063, .070, .078, .085, .084, .078, .066])
LC = np.array([-.010, -.012, -.006, .004, .004, .003, .002, -.002, -.006, -.008, -.008])


def coat_wave(A, U, k, seed):
    """Etek kıvrımları: belde toplanır, aşağı açılır; keskin sırt, geniş çukur."""
    w = np.cos(A * k + 1.3 * np.sin(A * 2 + seed) + seed) + .45 * np.cos(A * k * 1.9 + seed * 2.3 + U)
    return np.sign(w) * np.abs(w) ** .8


def mantle_fn(p, U, A):
    back = .5 - .5 * np.cos(A)
    s = 1 + .022 * coat_wave(A, U, 6, 2.1) * sstep(.35, 1, U)
    q = p * np.stack([s, s, 0 * s + 1], 1)
    q[:, 2] -= U ** 3 * (.095 * back ** 2 + .008 * np.sin(A * 3 + 1.1) + .014 * np.sin(A + .5)) - .02 * U ** 2 * (1 - back)
    return q


def skin_at(A, z, lift=.0):
    """Giysinin en dış yüzeyi: koşumun oturduğu yer."""
    A, z = np.asarray(A, float), np.asarray(z, float)
    cx, cy = curve(CZ, CX, z), curve(CZ, CY, z)
    mx, my = curve(MZ[::-1], MX[::-1], z), curve(MZ[::-1], MY[::-1], z)
    back = .5 - .5 * np.cos(A); e = 1.352 - .095 * back ** 2; m = sstep(e - .022, e + .012, z)
    rx, ry = lerp(cx, mx, m) + lift, lerp(cy, my, m) + lift
    s = 1 + m * .015 * coat_wave(A, .8, 6, 2.1)
    return np.stack([rx * np.cos(A) * s, ry * np.sin(A) * s, z], -1)


def strap(path, wide, thick=.0045, lift=.006):
    """(açı, z) yolu boyunca giysiye oturan kayış."""
    path = np.asarray(path, float); k = np.linspace(0, 1, len(path))
    at = lambda U: skin_at(curve(k, path[:, 0], U), curve(k, path[:, 1], U), lift)

    def f(U, V):
        c = at(U); T = normalize(at(np.clip(U + .01, 0, 1)) - at(np.clip(U - .01, 0, 1)))
        n = normalize(c * np.array([1 / .15 ** 2, 1 / .21 ** 2, 0]) + np.stack([0 * U, 0 * U, 9 * sstep(1.40, 1.52, c[:, 2])], 1))
        n = normalize(n - T * np.sum(n * T, 1, keepdims=True)); b = np.cross(n, T)
        a = V * TAU; q = lambda t: np.sign(t) * np.abs(t) ** .45
        return c + b * (wide * q(np.cos(a)))[:, None] + n * (thick * q(np.sin(a)))[:, None]
    return f


def edge(U, V, a=.10, b=.10):
    """Kabuğun kenarları yüzeye iner: 0 kenarda, 1 içeride."""
    q = lambda t, w: np.sqrt(np.clip(1 - (1 - np.clip(np.minimum(t, 1 - t) / w, 0, 1)) ** 2, 0, 1))
    return q(U, a) * q(V, b)


def leg_at(A, z, lift):
    rx, ry = curve(LZ, LX, z) + lift, curve(LZ, LY, z) + lift
    return np.stack([curve(LZ, LC, z) + rx * np.cos(A), LEG_Y + ry * np.sin(A), z], -1)


def leg_shell(z0, z1, half, lift, mid=0.0, bump=None, a=.10, b=.10, taper=0.0):
    """Bacağın önüne oturan dolgulu siper."""
    def f(U, V):
        z = lerp(z0, z1, U); A = mid + (2 * V - 1) * half * (1 - taper * U); k = edge(U, V, a, b)
        return leg_at(A, z, -.004 + (lift + (bump(U, A) if bump else 0)) * k)
    return f


def body_shell(z0, z1, half, lift, mid=np.pi, a=.10, b=.10, wide=None):
    def f(U, V):
        k = edge(U, V, a, b); w = half * (wide(U) if wide else 1)
        return skin_at(mid + (2 * V - 1) * w, lerp(z0, z1, U), -.004 + lift * k)
    return f


# ------------------------------------------------------------------ baş
def H(fn):
    return lambda U, V: HEAD0 + HS * fn(U, V)


LENS_C, LENS_N = np.array([0.104, 0.041, 0.138]), normalize(np.array([1.0, 0.34, 0.02]))


def lens(U, V):
    e1 = normalize(np.cross(LENS_N, [0, 0, 1.0])); e2 = np.cross(LENS_N, e1); r = 0.029 * U
    return LENS_C + LENS_N * (0.012 + 0.010 * (1 - U ** 2))[:, None] + (r * np.cos(V * TAU))[:, None] * e1 + (r * np.sin(V * TAU))[:, None] * e2


def face(p, U, a):
    n = .016 * np.exp(-((p[:, 2] + .060) / .02) ** 2 - (p[:, 1] / .03) ** 2) + .012 * np.exp(-((p[:, 2] + .030) / .010) ** 2 - (p[:, 1] / .025) ** 2)
    return p + np.stack([n * (p[:, 0] > 0), 0 * n, 0 * n], 1)


def wrap_fn(p, U, A):
    """Başörtüsü: yüzün önünde geriye çekilir, başın biçimini izler, kat kat dolanır."""
    f = sstep(.35, .85, np.cos(A)) * sstep(.200, .160, p[:, 2])
    k = 1 + .022 * np.sin(p[:, 2] * 75 + 2.2 * np.sin(A) + .9 * np.cos(A * 2)) * sstep(0, .15, U) * sstep(1, .85, U)
    q = p * np.stack([k, k, 0 * k + 1], 1)
    q[:, 0] -= .055 * f
    return q


def veil_fn(p, U, A):
    """Ağzı ve burnu örten bez: burunda sırt yapar, çenede toplanır."""
    n = .013 * np.exp(-(p[:, 1] / .026) ** 2) * np.exp(-((p[:, 2] - .062) / .040) ** 2)
    w = .0035 * np.sin(p[:, 2] * 120 + 5 * np.abs(np.sin(A))) * sstep(0, .25, U)
    g = 1.05 - .20 * sstep(1.25, 1.75, np.abs(A))  # yanlar başörtüsünün altına girer
    q = p * np.stack([g, g, 0 * g + 1], 1); q[:, 0] += n + w * np.cos(A); q[:, 1] += w * np.sin(A); q[:, 2] += .016 * sstep(.4, 1.3, np.abs(A)) * (1 - U) - .006 * np.exp(-(A / .5) ** 2) * (1 - U)
    return q


def link(c, d, side, a=.040, b=.0235, r=.0076):
    """Zincir baklası: d boyunca uzun oval halka."""
    d = normalize(np.asarray(d, float)); s = normalize(np.asarray(side, float) - d * (np.asarray(side, float) @ d)); n = np.cross(d, s)

    def f(U, V):
        t = U * TAU; x, y = np.cos(t), np.sin(t); L = a - b
        q = np.outer(b * x, s) + np.outer(b * y + L * np.sign(y) * np.minimum(1, np.abs(y) * 4), d); e = np.outer(x, s) + np.outer(y, d)
        return np.asarray(c, float) + q + e * (r * np.cos(V * TAU))[:, None] + n * (r * np.sin(V * TAU))[:, None]
    return f


# ------------------------------------------------------------------ el ve ayak
def hp(d, g, n):
    return WRI + ARM * d + GRIP * g + PALM * n


def palm_fn(U, V):
    a = V * TAU; d = lerp(-.012, .092, U)
    w = curve([-.012, .02, .055, .08, .092], [.026, .034, .042, .043, .030], d); t = curve([-.012, .02, .055, .08, .092], [.021, .020, .018, .016, .008], d)
    c, s = np.cos(a), np.sin(a); c, s = np.sign(c) * np.abs(c) ** .7, np.sign(s) * np.abs(s) ** .7
    return WRI + ARM * d[:, None] + GRIP * (w * c)[:, None] + PALM * (t * s - .002)[:, None]


def finger(g, k=1.0):
    pts = [(.070, -.004), (.094, -.003), (.112, .012), (.113, .034), (.098, .050), (.080, .050), (.070, .040)]
    r = np.array([.0095, .0118, .0112, .0106, .0100, .0094, .004]) * (0.55 + .45 * k)
    kn = lambda U, a: 1 + .10 * np.cos(U * TAU * 3)
    return tube([hp(d * (0.35 + .65 * k) + .070 * .65 * (1 - k), g, n * k) for d, n in pts], r, up=GRIP, fn=kn)


def boot(U, V):
    """Tabanı düz iş çizmesi; bilek (0, .10, .085)."""
    x = lerp(-0.092, 0.208, U)
    w = curve([-0.092, -0.06, 0.02, 0.12, 0.18, 0.208], [0.034, 0.048, 0.046, 0.057, 0.054, 0.040], x)
    top = curve([-0.092, -0.06, 0.02, 0.08, 0.16, 0.208], [0.012, 0.042, 0.052, 0.016, -0.006, -0.018], x)
    c, s = np.cos(V * TAU), np.sin(V * TAU)
    y = w * np.sign(c) * np.abs(c) ** 0.75; z = np.where(s > 0, -0.050 + (top + 0.050) * np.abs(s) ** 0.75, -0.050 - 0.035 * np.abs(s) ** 0.3)
    y = y * (1 + 0.13 * sstep(-0.058, -0.066, z)); e = np.sqrt(np.clip(np.minimum(U, 1 - U) / .07, 0, 1) * (2 - np.clip(np.minimum(U, 1 - U) / .07, 0, 1)))
    y, z = y * e, -.060 + (z + .060) * e
    return np.stack([x, y + LEG_Y, z + ANK_Z], 1)


def boot_d(U, V, P, N):
    d = hide(C["leather"] * 1.2, .3, .3, 3.0, edge="")(U, V, P, N)
    sole = sstep(.024, .020, P[:, 2]); toe = sstep(.115, .122, P[:, 0]); seam = np.exp(-((P[:, 0] - .115) / .003) ** 2)
    c = np.stack([d.trim, d.belly, d.glow], 1) ** 2 * (1 - 0.55 * sole - .18 * toe - .3 * seam)[:, None]
    cre = np.exp(-((P[:, 0] - .09) / .03) ** 2) * np.sin(P[:, 0] * 420) * (1 - sole)
    c = lerp(c, C["dust"], np.clip(0.65 * sstep(0.10, 0.01, P[:, 2]) + 0.4 * fbm(P * 20, 3), 0, 0.75)[:, None])
    return out(c, d.disp + 0.004 * sole + .0018 * toe - .002 * seam + .0016 * cre, 0.8)


def specs():
    S = []

    def add(name, scheme, fn, nu, nv, size, det, w=1.0, mirror=False, o=None, flip=None, lod=None):
        S.append(dict(name=name, group=scheme, fn=fn, nu=nu, nv=nv, size=size, det=det, w=w, mirror=mirror, out=o, flip=flip, lod=lod))
    axis = lambda cx, cy: (lambda p: np.stack([0 * p[:, 0] + cx, 0 * p[:, 1] + cy, p[:, 2]], 1))
    armo = lambda p: SHO + ((p - SHO) @ ARM)[:, None] * ARM
    leg = axis(0, LEG_Y)

    # --- bacak
    cu = lambda col, seed: cloth(col, .66, .50, seed, amp=.0035, hang=.5, dirt=.40, folds=((.62, .09, .005), (.93, .05, .004), (.13, .06, .004)))
    seat = lambda U, V, P: -(P[:, 0] + .45 * (np.abs(P[:, 1]) - .10)) - .022 - .10 * sstep(.86, .56, P[:, 2]) + .25 * np.minimum(0, 1.03 - P[:, 2])
    lth = lambda seed, k=1.0: hide(C["leather"] * k, .3, .3, seed, edge="")
    add("pantolon", "leg", loft(LZ[::-1], LX[::-1], LY[::-1], cx=LC[::-1], cy=LEG_Y), 25, 19, (.66, .50), panels(cu(C["bone"], 13.), (seat, lth(21., 1.15), .0015)), 1.1, True, leg, lod=(11, 8))

    def hip_fn(p, U, A):
        b = sstep(.1, -.7, np.cos(A)); g = np.exp(-((p[:, 2] - .915) / .055) ** 2)
        q = p.copy(); q[:, 0] -= b * g * (.026 * np.exp(-((np.abs(p[:, 1]) - .078) / .055) ** 2) - .008 * np.exp(-(p[:, 1] / .018) ** 2))
        return q
    add("kalca", "hips", loft([1.075, 1.03, .985, .94, .90, .865, .838, .825], [.120, .128, .133, .134, .126, .108, .075, .020], [.147, .160, .172, .177, .172, .150, .100, .024], cx=[0, 0, -.003, -.006, -.008, -.006, 0, 0], fn=hip_fn), 15, 33, (.34, 1.05),
        panels(cloth(C["bone"], .34, 1.05, 14., amp=.003, hang=.4, dirt=.4, seams=(("v", .02),)), (seat, lth(22., 1.15), .0015)), 1.0, False, axis(0, 0), lod=(5, 10))
    # dizlik: iki dikişli yastık; kaval kemiği siperi: deri, ortada ince kemik rengi şerit
    knee_b = lambda U, A: .010 * np.exp(-((U - .45) / .28) ** 2) * np.cos(np.clip(A, -1.5, 1.5)) - .005 * np.exp(-((U - .74) / .05) ** 2)
    add("dizlik", "knee", leg_shell(.590, .425, 1.25, .019, bump=knee_b, a=.16, b=.16), 13, 13, (.17, .19), panels(hide(C["tan"], .17, .19, 31., edge=""), (lambda U, V, P: .020 - np.abs(U - .40) * .165 + .012 * np.cos((V - .5) * 3), quilt(C["ochre"], .17, .19, .030, 3.), .002)), 1.5, True, leg, lod=(4, 5))
    for i, z in enumerate((.605, .432)):
        r0 = np.array([curve(LZ, LC, np.array([z]))[0], LEG_Y, z])
        add(f"diz_kayis{i}", "leg", ring(r0, (0, 0, 1), curve(LZ, LY, np.array([z]))[0] + .003, .0032, 3.6, R2=curve(LZ, LX, np.array([z]))[0] + .003), 17, 6, (.40, .04), hide(C["leather"], .4, .04, 4. + i, edge=""), 1., True, flip=False)
    add("dolak", "leg", loft([.415, .35, .28, .20, .13], [.061, .065, .061, .050, .046], [.059, .062, .058, .047, .044], cy=LEG_Y, cx=[-.010, -.012, -.010, -.004, 0]), 11, 14, (.30, .36), bandage(C["indigo"], 7, 7., dirt=.40, h=.005, alt=C["navy"]), 1.1, True, leg, lod=(5, 7))
    def shin_fn(U, V):
        z = lerp(.418, .165, U); A = (2 * V - 1) * 1.30; k = edge(U, V, .08, .12); t = np.clip((.418 - z) / .28, 0, 1)
        r = curve([0, .25, .5, .8, 1.], [.060, .066, .064, .055, .053], t) + .010 * k + .005 * np.exp(-(A / .22) ** 2) * k
        return np.stack([-.010 + .008 * t + r * np.cos(A), LEG_Y + r * .96 * np.sin(A), z], 1)
    add("kaval_siper", "shin", shin_fn, 13, 15, (.26, .19), panels(hide(C["leather"] * 1.1, .26, .19, 32., edge="v"), (lambda U, V, P: .017 * (1 - .4 * U) - np.abs(V - .5) * .19 + .6 * np.minimum(0, .5 - np.abs(U - .5) - .10), hide(C["tan"], .26, .19, 33., edge=""), .003)), 1.3, True, leg, lod=(3, 5))
    add("cizme", "foot", boot, 16, 16, (.32, .36), boot_d, 1.1, True, (.05, LEG_Y, .045), lod=(6, 7))
    add("konc", "leg", loft([.236, .243, .235, .19, .13, .075], [.050, .060, .063, .060, .059, .058], [.048, .058, .060, .057, .053, .050], cy=LEG_Y, cx=[-.004, -.004, -.004, -.002, .004, .006]), 9, 15, (.17, .38), hide(C["leather"] * .95, .17, .38, 9., edge="u"), 1.1, True, leg, lod=(3, 7))
    for i, (z, tl) in enumerate(((.165, .10), (.100, .55))):
        add(f"cizme_kayis{i}", "foot" if i else "leg", ring((.004 + .014 * i, LEG_Y, z), (tl, 0, 1), .060, .0050, 2.2, R2=.064 - .001 * i), 19, 7, (.36, .05), hide(C["tan"] * .8, .36, .05, 4., edge=""), 1., True, flip=False)
    # --- ceket: çapraz kapanan ön, deri yan parçalar, baklava dikişli sırt
    def torso_fn(p, U, A):
        k = 1 + .02 * np.exp(-((p[:, 2] - 1.15) / .03) ** 2) * (1 + .8 * np.cos(A * 9 + 2 * np.sin(A * 2)))
        q = p * np.stack([k, k, 0 * k + 1], 1); b = sstep(0, -.8, np.cos(A))
        q[:, 0] += b * (.010 * np.exp(-(p[:, 1] / .022) ** 2) * sstep(1.0, 1.1, p[:, 2]) - .008 * np.exp(-((np.abs(p[:, 1]) - .085) / .05) ** 2 - ((p[:, 2] - 1.36) / .07) ** 2))
        return q
    ang = lambda P: np.arctan2(P[:, 1] / .19, P[:, 0] / .14)
    side = lambda U, V, P: .034 + .030 * sstep(1.25, 1.02, P[:, 2]) - .165 * np.abs(np.abs(ang(P)) - 1.62)
    back = lambda U, V, P: np.minimum(.105 + .25 * (P[:, 2] - 1.2) - np.abs(P[:, 1]), 9 * (P[:, 0] < 0) - 1)
    flap = lambda P: np.where(P[:, 0] > 0, (P[:, 1] - .02) + .42 * (P[:, 2] - 1.22), 1.)
    add("ceket", "torso", loft(CZ, CX, CY, sq=.92, fn=torso_fn), 22, 33, (.58, 1.10),
        panels(cloth(C["indigo"], .58, 1.10, 5., amp=.004, hang=.5, dirt=.22, col2=C["navy"], folds=((.26, .08, .004),)), (back, quilt(C["ochre"] * .85, .58, 1.10, .050, 6., .005, .25), .002), (side, lth(23.), .002),
               (lambda U, V, P: .013 - np.abs(flap(P)), hide(C["bone"], .3, .3, 24., edge=""), .004)), 1.1, False, axis(0, 0), lod=(6, 10))
    for i, z in enumerate((1.32, 1.235, 1.15)):  # kemik kopçalar
        a = np.arcsin(np.clip((.02 - .42 * (z - 1.22)) / .185, -1, 1)); c = skin_at(a, z, .010)
        add(f"kopca{i}", "torso", ball(c, (.0065, .024, .0075), np.array([[np.cos(a), np.sin(a), 0], [-np.sin(a), np.cos(a), 0], [0, 0, 1]])), 6, 8, (.05, .04), hide(C["bone"], .05, .04, 40. + i, edge=""), .8, o=c)
    add("omuz_ortusu", "mantle", loft(MZ, MX, MY, sq=.95, cx=-.004, fn=mantle_fn), 15, 37, (.30, 1.40),
        cloth(C["bone"], .30, 1.40, 15., amp=.0045, hang=.7, dirt=.35, hem=.25, col2=C["bone"] * .75, border=(C["ochre"] * .8, .030), seams=(("v", .25), ("v", .75))), 1.2, False, axis(0, 0), lod=(5, 12))
    # --- koşum: zincirin yükü omuzlardan sırt yastığına, oradan kemere iner
    hz = 1.255
    add("sirt_yastigi", "torso", body_shell(1.315, 1.105, .50, .016, a=.12, b=.14, wide=lambda U: 1.05 - .30 * U + .35 * sstep(.6, 1., U)), 13, 19, (.22, .20), panels(hide(C["leather"] * 1.1, .22, .20, 34., edge="v"), (lambda U, V, P: .062 - .02 * U - np.abs(V - .5) * .2 + np.minimum(0, .09 - np.abs(U - .5) * .22), quilt(C["tan"], .22, .20, .036, 9., .004, .3), .003)), 1.4, False, axis(0, 0), lod=(3, 5))
    add("kosum_ust", "torso", strap([(np.pi - .10, hz + .02), (2.72, 1.345), (2.20, 1.460), (1.75, 1.512), (1.10, 1.480), (.76, 1.40), (.60, 1.27), (.62, 1.09)], .0200, .0055, .008), 25, 7, (.72, .09), hide(C["leather"], .72, .09, 2., studs=11), 1.3, True, flip=True)
    add("kosum_alt", "torso", strap([(np.pi - .12, hz - .02), (2.85, 1.20), (2.55, 1.13), (2.30, 1.06)], .0170, .005, .015), 10, 7, (.26, .08), hide(C["leather"], .26, .08, 3., studs=4), 1.3, True, flip=True)
    add("kosum_yan", "torso", strap([(2.62, 1.27), (2.2, 1.255), (1.65, 1.250), (1.10, 1.262), (.62, 1.275), (.10, 1.280)], .0150, .0045, .008), 18, 7, (.50, .07), hide(C["leather"] * .9, .50, .07, 6.), 1.2, True, flip=True)
    add("halka", "torso", ring(skin_at(np.pi, hz, .024), (1, 0, .10), .031, .0068), 19, 8, (.20, .05), metal_d(seed=2.), 1.6, flip=False)
    add("gogus_halka", "torso", ring(skin_at(0, 1.280, .016), (1, 0, -.05), .024, .0055), 15, 7, (.15, .04), metal_d(seed=8.), 1.4, flip=False)
    # --- kemer
    bz = 1.045
    add("kusak", "torso", loft([1.055, 1.062, 1.095, 1.122, 1.128], [.122, .134, .135, .133, .118], [.149, .162, .163, .160, .144]), 7, 27, (.09, 1.0), bandage(C["ochre"], 3.2, 3., tilt=.3, h=.006, dirt=.25), 1., False, axis(0, 0), lod=(3, 10))
    add("kemer", "torso", loft([1.012, 1.015, 1.068, 1.071], [.130, .143, .142, .128], [.160, .175, .172, .157]), 5, 33, (.075, 1.03), hide(C["leather"] * .9, .075, 1.03, 1., edge="u", studs=0), 1.2, False, axis(0, 0), lod=(3, 10))
    add("toka", "torso", ring((.148, 0, bz - .003), (1, 0, 0), .036, .0065, R2=.027), 17, 7, (.20, .05), metal_d(seed=1.), 1.4, flip=False)
    pou = lambda p, U, a: p * np.stack([1 + .10 * np.cos(np.pi * (p[:, 2] / .06)) * .5, 1 + 0 * U, 1 + 0 * U], 1)
    rot = lambda a: np.array([[np.cos(a), np.sin(a), 0], [-np.sin(a), np.cos(a), 0], [0, 0, 1]])
    for i, (a, s, col) in enumerate(((1.95, .92, C["leather"] * 1.25), (-1.25, .95, C["tan"] * .8), (.80, .72, C["leather"] * 1.1))):
        c = np.array([.160 * np.cos(a), .192 * np.sin(a), .990])
        add(f"canta{i}", "pelvis", ball(c, (.026 * s, .044 * s, .054 * s), rot(a), sq=.45, fn=pou), 10, 14, (.18, .26), hide(col, .18, .26, 5. + i, edge=""), .9, o=c, lod=(4, 6) if i < 2 else None)
        add(f"kapak{i}", "pelvis", ball(c + [0, 0, .022 * s], (.030 * s, .048 * s, .036 * s), rot(a), sq=.45), 7, 14, (.13, .27), hide(col * .75, .13, .27, 7. + i, edge="u"), .9, o=c)
    # yassı matara: deri kılıf, dokuma bant, bronz kapak (hortumsuz, kemere asılı)
    ma = 2.62; mc = np.array([.176 * np.cos(ma), .205 * np.sin(ma), .945]); mr = rot(ma)
    add("matara", "pelvis", ball(mc, (.027, .068, .078), mr, sq=.80), 13, 17, (.24, .34), panels(hide(C["tan"], .24, .34, 35., edge=""), (lambda U, V, P: .017 - np.abs((P - mc) @ mr[1]), cloth(C["indigo"] * 1.2, .24, .34, 36., amp=.001, dirt=.2), .003)), 1.3, o=mc, lod=(5, 7))
    add("matara_kapak", "pelvis", loft([mc[2] + .070, mc[2] + .074, mc[2] + .094, mc[2] + .096], [.014, .0155, .0145, .004], [.014, .0155, .0145, .004], cx=mc[0], cy=mc[1]), 6, 11, (.05, .09), metal_d(seed=11.), 1., o=(mc[0], mc[1], mc[2] + .08))
    rcx = np.array([.168 * np.cos(-2.35), .198 * np.sin(-2.35), .945]); rn = normalize(np.array([np.cos(-2.35), np.sin(-2.35), .12]))
    for i in range(2):
        add(f"kangal{i}", "pelvis", ring(rcx + rn * (.004 + .011 * i) + np.array([0, 0, -.008 * (i == 1)]), rn + np.array([0, .1 * (i - 1), .06 * i]), .050 - .004 * i, .0115, R2=.066 - .003 * i), 21, 7, (.38, .075), rope_d(15), .8, flip=False)
    # sağ uylukta yassı alet kılıfı
    uc = np.array([.004, -(LEG_Y + .083), .735])
    add("uyluk_kilif", "thighR", ball(uc, (.040, .017, .072), sq=.42), 11, 15, (.20, .20), panels(hide(C["leather"] * 1.2, .2, .2, 37., edge=""), (lambda U, V, P: P[:, 2] - .755, hide(C["tan"] * .9, .2, .2, 38., edge=""), .004)), 1., o=uc, lod=(4, 5))
    for i, z in enumerate((.735,)):
        add(f"uyluk_kayis{i}", "thighR", ring((.002, -LEG_Y, z), (0, 0, 1), curve(LZ, LY, np.array([z]))[0] + .004, .0032, 3.2, R2=curve(LZ, LX, np.array([z]))[0] + .004), 21, 6, (.50, .035), hide(C["leather"], .5, .035, 15. + i, edge=""), .9, flip=False)
    k0 = np.array([-.01, .200, 1.0])
    add("kazma_sap", "sideL", tube([k0 + [.0, 0, .05], k0 + [-.010, .004, -.05], k0 + [-.022, .009, -.14], k0 + [-.032, .012, -.225]], [.010, .0115, .0105, .012]), 7, 8, (.28, .08), hide(C["tan"] * .7, .28, .08, 11., edge=""), 1., flip=None, o=lambda p: np.stack([curve([.775, 1.05], [-.042, -.01], p[:, 2]), curve([.775, 1.05], [.212, .200], p[:, 2]), p[:, 2]], 1))
    add("kazma_bas", "sideL", tube([k0 + [.080, 0, .012], k0 + [.045, .002, .036], k0 + [0, .003, .045], k0 + [-.045, .004, .040], k0 + [-.066, .004, .034]], [.003, .010, .015, .014, .012], [.003, .009, .013, .013, .013], sq=.6), 11, 9, (.17, .09), metal_d(C["iron"], 4.), 1.1, o=k0 + [.0, 0, .035])
    # --- kol
    ap = [SHO + ARM * t for t in (-.07, -.02, .06, .15, .235, L1, .335, .39, .430, .435)]
    slv = lambda U, a: 1 + .028 * np.sin(U * 66 + 2.2 * np.sin(a)) * np.exp(-((U - .66) / .13) ** 2)
    elb = lambda U, V, P: np.minimum(.048 - np.hypot((U - .70) * .50, (V - .5) * .36), .2)
    band = lambda U, V, P: .011 - np.abs(U - .47) * .50
    add("yen", "arm", tube(ap, [.044, .060, .063, .058, .054, .053, .051, .049, .046, .038], [.044, .058, .060, .055, .051, .051, .049, .047, .045, .037], up=-POLE, fn=slv), 24, 16, (.50, .36),
        panels(cloth(C["indigo"], .50, .36, 9., amp=.004, hang=.35, dirt=.22, col2=C["navy"], folds=((.68, .12, .005),), seams=(("v", .25),)), (elb, lth(25., 1.1), .003), (band, cloth(C["ochre"], .5, .36, 26., amp=.001, dirt=.2), .002)), 1.1, True, armo, lod=(6, 7))
    add("kol_sargi", "arm", tube([SHO + ARM * t for t in (.352, .356, .385, .410)], [.044, .054, .053, .046], [.043, .052, .051, .044], up=-POLE), 6, 14, (.07, .32), bandage(C["bone"], 2.2, 3., h=.004), 1.1, True, armo)
    add("kolluk", "arm", tube([SHO + ARM * t for t in (.383, .386, .43, .50, .548, .572, .574)], [.044, .054, .051, .044, .0415, .046, .036], [.042, .051, .048, .0415, .039, .043, .034], up=-POLE), 12, 16, (.20, .31),
        panels(hide(C["leather"] * 1.05, .20, .31, 5., edge="u"), (lambda U, V, P: .034 * (1 - .25 * U) - np.abs(V - .5) * .31 + .5 * np.minimum(0, .40 - np.abs(U - .5)) * .4, hide(C["tan"], .2, .31, 27., edge=""), .004)), 1.3, True, armo, lod=(3, 7))
    for i, t in enumerate((.425, .515)):
        add(f"kolluk_kayis{i}", "arm", ring(SHO + ARM * t, ARM, .0535 - .009 * i, .0032, 2.6), 17, 6, (.32, .035), hide(C["dark"] * 1.4, .32, .035, 16. + i, edge=""), .9, True, flip=False)
    glove = C["tan"] * 1.1
    add("avuc", "hand", palm_fn, 9, 14, (.13, .20), hide(glove, .13, .20, 6., edge=""), 1.2, True, hp(.04, 0, 0), lod=(4, 7))
    for i, (g, k) in enumerate(((.031, .96), (.0105, 1.), (-.0105, .97), (-.030, .86))):
        add(f"parmak{i}", "hand", finger(g, k), 12, 7, (.12, .065), hide(glove, .12, .065, 6. + i, edge=""), 1.2, True, flip=None, o=None, lod=(4, 4) if i in (0, 2) else None)
    add("bas_parmak", "hand", tube([hp(.018, .026, .004), hp(.040, .044, .016), hp(.066, .046, .034), hp(.088, .034, .054), hp(.098, .016, .062)], [.012, .0145, .0130, .0115, .005], up=ARM), 9, 7, (.12, .08), hide(glove, .12, .08, 12., edge=""), 1.2, True)
    # yumruğun içinden geçen zincir: iki yandan da görünür
    for i, g in enumerate((-.128, -.072, .068)):
        add(f"bakla{i}", "hand", link(hp(.090 - .10 * max(0, -g - .08), g, .022 + .10 * max(0, -g - .08)), GRIP, PALM + ARM * (1.2 if i % 2 else -.8)), 17, 6, (.21, .05), metal_d(C["iron"] * np.array([1.05, .74, .52]), 6. + i), 1.1, True, flip=False, lod=(6, 3) if i else None)
    # --- baş ve boyun
    hx = lambda *p: HEAD0 + HS * np.array(p)
    add("yuz", "head", H(ball((.018, 0, .095), (.090, .074, .110), fn=face)), 15, 17, (.26, .42), skin_d, .8, o=hx(.018, 0, .095), lod=(5, 7))
    add("basortu", "head", H(loft([-.050, .00, .06, .11, .16, .210, .252, .278, .286], [.098, .100, .110, .119, .121, .113, .086, .044, .004], [.098, .094, .095, .101, .103, .097, .075, .038, .004], cx=[-.028, -.028, -.026, -.024, -.020, -.018, -.018, -.020, -.020], fn=wrap_fn)), 22, 27, (.34, .62),
        bandage(C["bone"], 6.5, 2., tilt=.8, h=.007, alt=C["bone"] * .72, dirt=.22), 1.35, o=hx(-.02, 0, .12), lod=(7, 9))
    for i, (z, tl, sd, R, q, col) in enumerate(((.176, .34, .12, .101, .0165, C["bone"]), (.206, -.30, -.16, .096, .0170, C["bone"] * 1.1), (.196, .06, .22, .110, .0085, C["ochre"]))):
        add(f"dolama{i}", "head", H(ring((-.018, 0, z), (tl, sd, 1), R, q, 1.75, R2=R * 1.15)), 29, 8, (.62, .10), cloth(col, .62, .10, 30. + i, amp=.004, hang=0., freq=8., dirt=.22), 1.1, flip=False, lod=(9, 4) if i else None)
    add("dugum", "head", H(ball((-.146, .004, .142), (.020, .030, .025), sq=.85)), 9, 12, (.10, .2), cloth(C["ochre"], .1, .2, 8., amp=.004, dirt=.2), o=hx(-.146, .004, .142))
    add("pece", "head", H(loft([.106, .085, .05, .01, -.03, -.065], [.096, .099, .101, .092, .078, .074], [.086, .091, .091, .083, .075, .074], cx=[.010, .012, .012, .008, .002, -.002], arc=(-1.75, 1.75), fn=veil_fn)), 17, 23, (.17, .32), cloth(C["indigo"] * 1.15, .17, .32, 33., amp=.003, hang=0., dirt=.25), 1.3, o=lambda p: hx(0, 0, .03), lod=(4, 6))
    add("boyunluk", "head_neck", loft([1.490, 1.500, 1.522, 1.545, 1.563, 1.580, 1.590, 1.592], [.080, .100, .108, .097, .098, .092, .081, .066], [.092, .114, .120, .103, .102, .094, .081, .066], cx=[-.004, -.004, -.004, -.004, -.002, 0, 0, 0], fn=lambda p, U, A: p * np.stack([1 + .03 * np.sin(A * 4 + 9 * U), 1 + .03 * np.sin(A * 4 + 9 * U), 0 * U + 1], 1) + np.stack([0 * U, 0 * U, .010 * np.cos(A + 2.6)], 1)), 17, 27, (.20, .70),
        cloth(C["navy"] * 1.15, .20, .70, 6., amp=.005, hang=0., freq=6., dirt=.25), 1.1, False, axis(0, 0), lod=(5, 8))
    add("gozluk_kayis", "head", H(ring((-.020, 0, .140), (-.06, 0, 1), .1090, .0042, 3.0, R2=.1270)), 29, 6, (.60, .04), hide(C["leather"], .6, .04, 41., edge=""), 1.1, flip=False)
    add("gozluk_yuva", "head", H(tube([LENS_C + LENS_N * t for t in (-.030, -.012, .006, .010)], [.040, .038, .0345, .030])), 6, 17, (.04, .20), hide(C["leather"] * .9, .04, .2, 42., edge=""), 1.4, True, flip=None, lod=(2, 6))
    add("gozluk_kopru", "head", H(tube([(.106, .020, .142), (.113, 0, .146), (.106, -.020, .142)], [.007, .006, .007])), 5, 7, (.04, .04), hide(C["leather"], .04, .04, 43., edge=""), 1.)
    add("cam", "head", H(lens), 4, 15, (.03, .16), glass_d, 1.2, True, o=hx(0, .03, .138))
    add("cerceve", "head", H(ring(LENS_C + LENS_N * .010, LENS_N, .0315, .0055)), 19, 7, (.17, .04), metal_d(C["bronze"], 5.), 1.4, True, flip=False)
    return S


def pack(items, pad=0.005):
    """Basit raf yerleştirmesi: her yamaya gerçek boyuna orantılı atlas alanı verir."""
    def attempt(s):
        order = sorted(range(len(items)), key=lambda i: -min(items[i]["size"]) * items[i]["w"])
        x = y = h = 0.0; rects = {}
        for i in order:
            a, b = (v * items[i]["w"] * s for v in items[i]["size"]); swap = a > b
            w, t = (a, b) if swap else (b, a)
            if w > 1 - 2 * pad: return None
            if x + w + pad > 1: x, y, h = 0.0, y + h + pad, 0.0
            if y + t + pad > 1: return None
            rects[i] = ((x + pad, y + pad, x + w, y + t), not swap); x += w + pad; h = max(h, t)
        return rects
    lo, hi = 0.01, 3.0
    for _ in range(40):
        m = (lo + hi) / 2
        lo, hi = (m, hi) if attempt(m) else (lo, m)
    return attempt(lo)


def patches(k=1.0):
    items = specs(); rects = pack(items); out_ = []
    for i, d in enumerate(items):
        rect, swap = rects[i]; px = 2048 * k
        lu = (rect[3] - rect[1]) if swap else (rect[2] - rect[0]); lv = (rect[2] - rect[0]) if swap else (rect[3] - rect[1])
        o, flip = d["out"], d["flip"]
        if o is None and flip is None: flip = True  # tube() ve strap(): dış yüz bu yönde
        p = Patch(d["name"], d["fn"], d["nu"], d["nv"], (int(np.clip(lu * px, 24, 1100)), int(np.clip(lv * px, 24, 1100))), rect, d["det"],
                  out=o if o is not None else (0, 0, 0), mirror=d["mirror"], group=d["group"], swap=swap, flip=flip,
                  lod_u=d["lod"] and d["lod"][0], lod_v=d["lod"] and d["lod"][1])
        p.in_lod = d["lod"] is not None
        out_.append(p)
    return out_
