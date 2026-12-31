"""Sandmaw başı: gövdeden akan kör, yuvarlak, zırhlı koçbaşı; gözü yoktur. Ucunda burgulu ağız:
yedi kalın kabuk perde kamera diyaframı gibi döner; kapalıyken sarmal kabuk gibi okunur. İçeride eş merkezli
küt taş öğütücü halkalar ve derinde kor. Kıskaç, çene, kıl ve ince diş YOKTUR. Özgün tasarım.
Baş düğümü (0,0,0); ağız ucu ~+1.60, taç arkası ~-1.25."""
import numpy as np
from .common import (Patch, Detail, ancient, curve, fbm, leather, lerp, normalize, plate_samples,
                     plate_uv, rim_offset, sstep)
from .segment import bump

# Ense daralır: ilk gövde boğumunun dudağı onun üstüne biner
XS = [-1.25, -0.80, -0.42, -0.08, 0.40, 0.85, 1.15, 1.35, 1.46]
W = [1.06, 1.08, 1.13, 1.25, 1.27, 1.13, 0.96, 0.80, 0.68]
ZT = [0.64, 0.66, 0.71, 0.90, 1.03, 1.06, 1.03, 0.97, 0.89]
ZC = [0.02, 0.04, 0.08, 0.12, 0.17, 0.23, 0.28, 0.29, 0.29]
ZB = [-0.52, -0.54, -0.56, -0.60, -0.59, -0.52, -0.45, -0.38, -0.30]
MU, MV = 0.07, 0.08

# Ağız
Z0 = 0.29        # merkez yüksekliği: kum çizgisinin hemen üstü
BLADES = 7
STEP = 2 * np.pi / BLADES
R = 0.60         # perdenin dış yarıçapı
TWIST, OVER = 1.35, 1.34
PIVOT_R, PIVOT_B = 0.545, 0.10
LIP = 0.50       # açık ağzın yarıçapı
RINGS = [(0.495, 0.395, 15, 1.12), (0.380, 0.280, 12, 1.00), (0.265, 0.168, 8, 0.88), (0.155, 0.075, 5, 0.76)]  # dış, iç, blok, x


def skull_raw(x, phi):
    s, c = np.sin(phi), np.cos(phi)
    k = sstep(0.2, 1.3, x)  # gövdenin ovalinden ağzın dairesine
    zc = curve(XS, ZC, x)
    y = curve(XS, W, x) * np.sign(s) * np.abs(s) ** lerp(0.90, 1.0, k)
    up = (curve(XS, ZT, x) - zc) * np.abs(c) ** lerp(0.95, 1.0, k)
    dn = (zc - curve(XS, ZB, x)) * np.abs(c) ** lerp(0.72, 1.0, k)
    return np.stack([x, y, np.where(c > 0, zc + up, zc - dn)], 1)


def skull(x, phi, h):
    e = 3e-3
    p = skull_raw(x, phi)
    n = normalize(np.cross(skull_raw(x, phi + e) - skull_raw(x, phi - e),
                           skull_raw(x + e, phi) - skull_raw(x - e, phi)))
    ref = p - np.stack([x - 0.35, 0 * x, curve(XS, ZC, x)], 1)
    n = np.where(np.sum(n * ref, 1, keepdims=True) < 0, -n, n)
    return p + n * np.asarray(h)[:, None]


def plate(phi0, phi1, xf, xr, height, thick=0.08, tuck=0.16):
    """phi0/phi1: u'ya bağlı fonksiyon; xf/xr: v'ye bağlı fonksiyon"""
    def fn(U, V):
        ui, vi, t = plate_uv(U, V, MU, MV)
        down, inw = rim_offset(t, thick, tuck)
        a = ui + (0.5 - ui) * 1.2 * inw
        b = vi + (0.5 - vi) * 1.2 * inw
        x = lerp(xf(vi), xr(vi), a)
        return skull(x, lerp(phi0(a), phi1(a), b), height(ui, vi) - down)
    return fn


def kdet(lu, lv, seed, keel=None, **kw):
    def det(U, V, P, N):
        ui, vi, t = plate_uv(U, V, MU, MV)
        return ancient(P, ui, vi, t, lu, lv, seed=seed, keel=None if keel is None else keel(ui, vi), **kw)
    return det


def scute_det(seed, S=2.8):
    """Küçük taç plakası: gövdedekiler gibi menteşeden dudağa genişleyen büyüme yayları."""
    def det(U, V, P, N):
        ui, vi, t = plate_uv(U, V, MU, MV)
        d = ancient(P * S, ui, vi, t, 0.30 * S, 0.24 * S, seed=seed, keel=0.7 * bump(vi, 0.5, 0.09) * sstep(0.35, 0.9, ui))
        rho = np.hypot(ui, (vi - 0.5) * 1.1) * 7.0 + 0.35 * fbm(P * 9.0 + seed, 2)
        saw, fade = rho - np.floor(rho), sstep(0.15, 0.45, ui) * (1 - t)
        d.disp = d.disp / S + (0.0046 * saw ** 2 - 0.0030 * sstep(0.12, 0.0, saw)) * fade
        d.tone = np.clip(d.tone + (0.13 * (saw - 0.5) - 0.12 * sstep(0.14, 0.0, saw)) * fade, 0, 1)
        return d
    return det


def polar(x, rho, phi):
    return np.stack([x, rho * np.cos(phi), Z0 + rho * np.sin(phi)], 1)


def turn(fn, a):
    """Yüzeyi ağız ekseni çevresinde döndürür."""
    c, s = np.cos(a), np.sin(a)
    def g(U, V):
        p = fn(U, V); y, z = p[:, 1], p[:, 2] - Z0
        return np.stack([p[:, 0], c * y - s * z, Z0 + s * y + c * z], 1)
    return g


# ------------------------------------------------------------------ burgulu ağız
BU, BV = 0.05, 0.09
twist = lambda rho: TWIST * (1 - rho / R)
PIVOT = polar(np.array([1.38]), np.array([PIVOT_R]), np.array([twist(PIVOT_R) + PIVOT_B * STEP * OVER]))[0]


def blade(U, V):
    """Tek perde, kapalı konumda. U: kenardan (0) merkeze (1), V: üstte binen ön kenardan alttaki arka kenara."""
    ui, vi, t = plate_uv(U, V, BU, BV)
    down, inw = rim_offset(t, 0.075, 0.10)
    a, b = ui + (0.5 - ui) * inw, vi + (0.5 - vi) * 1.4 * inw
    rho = R * np.clip(1 - a, 0.012, 1)
    phi = twist(rho) + b * STEP * OVER
    calm = sstep(0.02, 0.30, rho)
    h = lerp(0.085, -0.055, vi ** 0.85) * calm + 0.055 * np.sin(np.pi * np.clip(vi * 1.15, 0, 1)) * calm
    h = h + 0.030 * bump(vi, 0.10, 0.07) * calm + 0.05 * (1 - calm)
    x = 1.36 + 0.215 * (1 - (rho / R) ** 2) + h - down
    return polar(x, rho, phi)


def blade_det(U, V, P, N):
    ui, vi, t = plate_uv(U, V, BU, BV)
    d = ancient(P, ui, vi, t, 0.9, 0.55, seed=61.0, keel=bump(vi, 0.07, 0.07), amp=0.55, scars=[(.35, .40, .3, .3, 3, .012)])
    q = ui * 13 + 0.9 * fbm(P * 3.0, 3) + 1.2 * vi  # sarmal boyunca büyüme halkaları
    saw = q - np.floor(q)
    d.disp = d.disp + 0.013 * saw ** 2.4 * (1 - t) - 0.010 * sstep(0.10, 0.0, saw) * (1 - t)
    d.tone = d.tone + 0.14 * (saw - 0.5) - 0.24 * sstep(0.62, 0.95, vi) - 0.10 * sstep(0.5, 1.0, ui)
    d.trim = np.clip(d.trim + 0.30 * sstep(0.55, 1.0, saw) * sstep(0.7, 0.2, vi), 0, 1)
    return d


def collar(U, V):
    """Ağzı çevreleyen yedi iri boğumdan biri; ön kenarı içe kıvrılıp perdelerin yuvasını örter."""
    ui, vi, t = plate_uv(U, V, 0.08, 0.06, (1, 1, 0, 1))
    down, inw = rim_offset(t, 0.07, 0.10)
    b = ui + (0.5 - ui) * inw
    s = 1 - vi  # 0 arka (dışta) .. 1 ağzın içi
    T = [0, .25, .45, .62, .78, .90, 1.0]
    x = curve(T, [1.10, 1.30, 1.44, 1.515, 1.50, 1.43, 1.33], s)
    rho = curve(T, [0.86, 0.83, 0.755, 0.655, 0.555, 0.505, 0.515], s)
    knob = np.sin(np.pi * np.clip(ui, 0, 1)) ** 0.6
    h = (0.055 * knob + lerp(0.045, -0.03, ui)) * sstep(1.0, 0.72, s) - down
    # dışa bakan yön: profil eğrisinin normali
    e = 0.01
    dx = curve(T, [1.10, 1.30, 1.44, 1.515, 1.50, 1.43, 1.33], np.clip(s + e, 0, 1)) - curve(T, [1.10, 1.30, 1.44, 1.515, 1.50, 1.43, 1.33], np.clip(s - e, 0, 1))
    dr = curve(T, [0.86, 0.83, 0.755, 0.655, 0.555, 0.505, 0.515], np.clip(s + e, 0, 1)) - curve(T, [0.86, 0.83, 0.755, 0.655, 0.555, 0.505, 0.515], np.clip(s - e, 0, 1))
    l = np.maximum(np.hypot(dx, dr), 1e-6)
    x, rho = x - dr / l * h, rho + dx / l * h
    return polar(x, rho, b * STEP * 1.30 - 0.42 * s)


def collar_det(U, V, P, N):
    ui, vi, t = plate_uv(U, V, 0.08, 0.06, (1, 1, 0, 1))
    return ancient(P, vi, ui, t, 0.9, 0.7, seed=71.0, amp=0.75, keel=bump(ui, 0.5, 0.16) * bump(vi, 0.42, 0.16), knobs=[(.5, .20, .02)])


def block(ring, k, wob=0.0):
    """Küt taş öğütücü blok: aşınmış, oluklu üst yüz."""
    ro, ri, n, x0 = RINGS[ring]
    d = 2 * np.pi / n
    def fn(U, V):
        ui, vi, t = plate_uv(U, V, 0.16, 0.16)
        rho = lerp(ri, ro, vi * 0.94 + 0.03)
        phi = (k + lerp(0.045, 0.955, ui)) * d
        crown = 0.034 * (np.sin(np.pi * ui) * np.sin(np.pi * vi)) ** 0.5 - 0.012 * bump(vi, 0.5, 0.10)
        grow = 1 + 0.02 * t
        x = x0 + 0.055 * (rho - ri) / (ro - ri) + crown + wob - 0.17 * sstep(0.05, 1.0, t)
        return polar(x, rho * grow, phi)
    return fn


def block_det(U, V, P, N):
    ui, vi, t = plate_uv(U, V, 0.16, 0.16)  # yan yüzler alttaki kordan hafif aydınlanır; şiddeti derinlikle oyunda ayarlanır
    n = fbm(P * 16, 4); pit = sstep(0.12, 0.42, fbm(P * 26 + 9, 3))
    groove = bump(vi, 0.5, 0.09) * (1 - t)
    return Detail(disp=0.010 * n - 0.014 * pit * (1 - t), trim=0.35 + 0.3 * sstep(0.2, 0.0, t) * (1 - groove), belly=0.45,
                  glow=0.55 * sstep(0.35, 1.0, t), rough=0.66 - 0.20 * (1 - t) * (1 - pit) + 0.1 * n, tone=0.40 + 0.22 * n - 0.20 * groove - 0.18 * pit - 0.12 * t)


def throat(U, V):
    """Dudaktan kora inen, boğumlu boğaz."""
    x = lerp(1.42, 0.36, U)
    rho = curve([0.36, 0.62, 0.90, 1.15, 1.30, 1.42], [0.20, 0.36, 0.50, 0.60, 0.62, 0.54], x) + 0.020 * np.sin(U * 34) * sstep(0.1, 0.25, U)
    return polar(x, rho, 2 * np.pi * V)


def throat_det(U, V, P, N):
    a = leather(P, seed=9.0, scale=10.0)
    vein = sstep(0.05, 0.0, np.abs(fbm(P * 4.5 + 3, 3))) * sstep(0.35, 0.75, U)
    return Detail(disp=a.disp, belly=0.55, glow=np.clip(0.75 * sstep(0.62, 1.0, U) + 0.5 * vein, 0, 1), rough=0.5, tone=a.tone * lerp(0.75, 0.40, U))


def ember(U, V):
    rho = 0.24 * U
    return polar(0.42 - 0.10 * (1 - U ** 2) + 0.02 * np.sin(5 * 2 * np.pi * V) * U, rho, 2 * np.pi * V)


def ember_det(U, V, P, N):
    n = fbm(P * 13, 4)
    return Detail(disp=0.03 * n, trim=0.4, glow=np.clip(0.80 + 0.6 * n, 0.25, 1), rough=0.8, tone=0.25)


def patches(k=1.0):
    hi = lambda a, b: (int(a * k), int(b * k))
    ln = plate_samples
    c = lambda v: (lambda u: v + 0 * u)
    jag = lambda v, s, a: a * fbm(np.stack([v * 5.0 + s, 0 * v + s * 1.7, 0 * v], -1), 3)

    # Bütün plakalarda U=0 arkadaki menteşe, U=1 ağza bakan serbest dudak. Tac koçun, ilk boğum da tacın üstüne biner
    pr = lambda ui, a, b, c: curve([0, .30, .70, 1], [a, lerp(a, b, .75), b, c], ui)
    bk = lambda ui, vi: bump(vi, 0.5, 0.060) + 0.75 * (bump(vi, 0.20, 0.055) + bump(vi, 0.80, 0.055)) * sstep(1.0, 0.6, ui)
    boss = plate(c(-0.92), c(0.92), c(0.12), lambda v: 1.02 + 0.05 * np.sin(np.pi * v) + jag(v, 2., .05),
                 lambda ui, vi: pr(ui, -.05, .075, .085) + 0.050 * bk(ui, vi) * sstep(0, .3, ui), 0.09)
    wk = lambda ui, vi: bump(vi, 0.55, 0.20)
    brow = plate(lambda u: 0.80 + 0.03 * u, c(1.10), c(0.02), lambda v: 1.02 + 0.08 * bump(v, .5, .3) + jag(v, 5., .05),
                 lambda ui, vi: pr(ui, -.03, .070, .070) + 0.045 * wk(ui, vi), 0.09)
    hk = lambda ui, vi: bump(vi, lerp(0.35, 0.60, ui), 0.16)
    side = plate(c(1.03), c(1.57), c(0.04), lambda v: 0.94 + 0.12 * bump(v, .5, .3) + jag(v, 9., .07),
                 lambda ui, vi: pr(ui, -.045, .052, .062) + 0.040 * hk(ui, vi) * ui, 0.09)
    cheek = plate(c(1.50), c(2.18), c(0.02), lambda v: 0.98 + 0.10 * bump(v, .5, .28) + jag(v, 11., .07),
                  lambda ui, vi: pr(ui, -.05, .070, .080) + 0.050 * hk(ui, vi) * ui)
    temple = plate(c(0.80), c(1.62), c(-0.50), lambda v: 0.16 + 0.20 * bump(v, .5, .30) + jag(v, 15., .10),
                   lambda ui, vi: pr(ui, -.05, .080, .095) + 0.050 * hk(ui, vi) * ui)
    gular = plate(c(1.54), c(2.30), c(-0.50), lambda v: 0.14 + 0.18 * bump(v, .45, .30) + jag(v, 19., .10),
                  lambda ui, vi: pr(ui, -.05, .070, .080) + 0.045 * hk(ui, vi) * ui)

    def skin(U, V):
        x, phi = lerp(1.40, -1.20, U), lerp(0.0, np.pi, V)
        return skull(x, phi, -0.05 - 0.03 * sstep(-0.6, -1.2, x))

    out = [
        Patch("koc", boss, ln(11, MU), ln(21, MV), hi(480, 560), (.01, .62, .30, .99), kdet(1.3, 1.9, 21., bk, scars=[(.45, .30, .5, .5, 3, .016), (.6, .72, -.9, .3, 2, .013)]), out=(0.2, 0, 0)),
        Patch("kas", brow, ln(13, MU), ln(7, MV), hi(520, 200), (.01, .49, .40, .61), kdet(1.4, 0.5, 27., wk), mirror=True),
        Patch("yan", side, ln(12, MU), ln(8, MV), hi(480, 300), (.74, .01, .99, .20), kdet(1.2, 0.7, 31., hk), mirror=True),
        Patch("yanak", cheek, ln(10, MU), ln(8, MV), hi(480, 240), (.01, .36, .40, .48), kdet(1.3, 0.8, 29., hk, scars=[(.5, .5, .2, .3, 2, .013)]), mirror=True),
        Patch("sakak", temple, ln(9, MU), ln(9, MV), hi(440, 300), (.01, .23, .40, .35), kdet(1.1, 1.0, 33., hk), mirror=True),
        Patch("gerdan", gular, ln(8, MU), ln(7, MV), hi(400, 280), (.41, .21, .70, .35), kdet(1.0, 0.9, 35., hk), mirror=True),
        Patch("bas_deri", skin, 18, 17, hi(420, 460), (.01, .01, .40, .22), lambda U, V, P, N: leather(P, 3.0, 9.0), mirror=True),
        Patch("bogaz", throat, 13, 25, hi(300, 460), (.71, .22, .99, .41), throat_det, flip=None, out=lambda P: 2 * P - np.stack([P[:, 0], 0 * P[:, 0], 0 * P[:, 0] + Z0], 1)),
        Patch("kor", ember, 5, 13, hi(120, 200), (.42, .01, .55, .14), ember_det, out=(-1, 0, 0)),
    ]
    # Taç: gövdedekilerle aynı boyda, üç kaydırılmış sıra küçük plaka. Dokuz ayrı doku karosu sırayla kullanılır
    for r, (x0, base) in enumerate(((-0.50, .000), (-0.28, .030), (-0.06, .048))):
        count = 9 if r % 2 else 8
        for i in range(count):
            q, pc = i % 3, (i - (count - 1) / 2) * 0.205
            sd = 80. + r * 7 + q * 3
            fn = plate(c(pc - .114), c(pc + .114), c(x0), lambda v, x0=x0, sd=sd: x0 + .27 + .075 * (1 - np.abs(2 * v - 1) ** 2.2) + jag(v, sd, .02),
                       lambda ui, vi, base=base: base + lerp(-.045, .045, ui ** .85) + .020 * np.sin(np.pi * vi), 0.045, 0.14)
            out.append(Patch(f"pul{r}_{i}", fn, ln(3, MU), ln(4, MV), hi(290, 250), (.31 + q * .0967 + .002, .62 + r * .1233 + .002, .31 + (q + 1) * .0967 - .002, .62 + (r + 1) * .1233 - .002), scute_det(sd)))
    for i in range(BLADES):  # yedi boğum aynı atlas alanını paylaşır; yalnız ilki fırınlanır
        out.append(Patch(f"yaka{i}", turn(collar, i * STEP + 0.2), plate_samples(6, .08), plate_samples(9, .06, (0, 1)), hi(340, 400), (.41, .36, .70, .61), collar_det, out=(0.9, 0, Z0)))
    out.append(Patch("perde", blade, ln(11, BU), ln(7, BV), hi(620, 420), (.61, .62, .99, .99), blade_det, out=(0.6, 0, Z0), group="perde"))
    rng = np.random.default_rng(5)
    for j, (_, _, n, _) in enumerate(RINGS):
        for b in range(n):
            out.append(Patch(f"blok{j}_{b}", block(j, b, rng.uniform(-.018, .018)), [0, .16, .5, .84, 1], [0, .16, .5, .84, 1], hi(200, 160), (.71, .42, .99, .61), block_det, out=(0.3, 0, Z0), group=f"halka{j}"))
    return out


# v0.8: baş gövdeden kalın değildir. Fırınlanan biçim aynı kalır; oyun ağı kurulurken tepesi gövde halkasının
# tepesine (0.90) indirilir, ağız kendi içinde eşit oranda küçülür ve yuvarlak kalır.
FLOOR, M = -0.55, 0.82  # sıkıştırmanın taban çizgisi, ağzın ölçeği
FX = [-0.60, -0.40, -0.20, 0.00, 0.20, 0.40, 0.60, 0.80, 1.05]
FZ = [1.0, 1.0, 0.94, 0.89, 0.868, 0.848, 0.838, 0.83, M]
FY = [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.98, 0.93, M]


def fit(v, mouth=False):
    """mouth: ağız takımı (perde, taş halkalar, boğaz, kor); her derinlikte aynı oran"""
    v = np.array(v, dtype=float)
    kz = M if mouth else np.interp(v[:, 0], FX, FZ)
    ky = M if mouth else np.interp(v[:, 0], FX, FY)
    v[:, 1] *= ky
    v[:, 2] = FLOOR + (v[:, 2] - FLOOR) * kz
    return v


SHARED = lambda n: (n.startswith("yaka") and n != "yaka0") or (n.startswith("blok") and n != "blok0_0") or (n.startswith("pul") and int(n[5:]) > 2)
