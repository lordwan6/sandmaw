"""Gövde halkası: dört sıra küçük, üst üste binen kabuk plakası ve altta kösele deri.
Gövde yarıçapı 1 (yarı genişlik 1.25, yarı yükseklik 0.8). Halkalar 0.8 aralıkla dizilir; her halka bir boğumdur.
v0.6: plaka boyu öncekinin üçte birinden küçük. Sıralar yarım plaka kaydırılır. Menteşe arkada (U=0), serbest dudak
BAŞA bakar (U=1) ve öndeki sıranın arkasını örter; öndeki sıranın dudağı boğum arasındaki kıvrımın üstüne uzanır.
Atlasın yarısı yarım halkadır: 4 sıra x 8 plaka. src/creature/plates.js aynı sayıları kullanır."""
import numpy as np
from .common import (Patch, ancient, assemble, curve, fbm, leather, lerp, normalize,
                     plate_uv, rim_offset, sstep)

MU, MV = 0.08, 0.10
ROWS, COLS = 4, 8
ROW_X = [-0.400, -0.200, 0.000, 0.200]  # menteşe
ROW_L = [0.215, 0.215, 0.215, 0.205]    # köşedeki boy; ortada TONGUE kadar uzar
TONGUE = 0.075
WIDTH = 0.235                    # sıra içindeki adım (yay uzunluğu)
OVER = 1.10                      # komşuya binme


def section(phi):
    """phi: 0 sırt, pi karın. Yassı oval kesit -> (y, z)"""
    s, c = np.sin(phi), np.cos(phi)
    y = 1.25 * np.sign(s) * np.abs(s) ** 0.88
    z = np.where(c > 0, 0.80 * np.abs(c) ** 0.92, -0.72 * np.abs(c) ** 0.70)
    return y, z


_phi = np.linspace(0, 2.2, 1600)
_y, _z = section(_phi)
_arc = np.concatenate([[0], np.cumsum(np.hypot(np.diff(_y), np.diff(_z)))])


def phi_at(arc):
    """Sırt çizgisinden yay uzunluğu -> açı"""
    return np.sign(arc) * np.interp(np.abs(arc), _arc, _phi)


def shell_point(x, phi, h):
    y, z = section(phi)
    e = 2e-3
    y0, z0 = section(phi - e)
    y1, z1 = section(phi + e)
    n = normalize(np.stack([z0 - z1, y1 - y0], 1))  # (dy, dz) dışa bakan
    n = np.where((n[:, :1] * y[:, None] + n[:, 1:] * z[:, None]) < 0, -n, n)
    return np.stack([x, y + n[:, 0] * h, z + n[:, 1] * h], 1)


def bump(v, c, w):
    return np.exp(-((v - c) / w) ** 2)


def swell(x, arc):
    """Boğum profili: kıvrımda çukur, ortada şiş. Sırtta daha düzdür: sürücünün önü açık kalır."""
    h = curve([-.44, -.26, -.05, .15, .32, .50], [-.150, -.055, .040, .066, .050, .022], x)
    return h * (1.0 - 0.35 * np.exp(-(arc / 0.55) ** 2))


def center(row, col):
    return (col + (0.5 if row % 2 == 0 else 0.0)) * WIDTH


def tile(row, col, x0, seed, k):
    sd = seed + row * 7.3 + col * 3.1
    ca, w = center(row, col), WIDTH * OVER
    jag = lambda v: 0.022 * fbm(np.stack([v * 3.5 + sd, 0 * v + sd * 1.7, 0 * v], -1), 3)
    shift = 0.012 * np.sin(sd * 5.1)
    tone = 0.10 * np.sin(sd * 9.7)

    def fn(U, V):
        ui, vi, t = plate_uv(U, V, MU, MV, (0, 1, 1, 1))
        down, inward = rim_offset(t, 0.040, 0.14)
        a = ui * (1 - 0.35 * inward)
        b = vi + (0.5 - vi) * 1.2 * inward
        ln = ROW_L[row] + shift + TONGUE * (1 - np.abs(2 * vi - 1) ** 2.2) + jag(vi)
        x = ROW_X[row] + ln * a
        # arkaya doğru hafif daralır: yelpaze biçimli kabuk
        arc = ca + (b - 0.5) * w * (0.88 + 0.12 * sstep(0.0, 0.7, ui))
        h = swell(x, arc) + lerp(-0.040, 0.045, ui ** 0.85) + 0.020 * np.sin(np.pi * vi) * (0.4 + 0.6 * ui)
        h = h + 0.012 * bump(vi, 0.5 + 0.06 * np.sin(sd), 0.10) * ui
        h = h + 0.009 * fbm(np.stack([ui * 1.3 + sd, vi * 1.3, 0 * ui], -1), 2)
        return shell_point(x, phi_at(arc), h - down)

    S = 2.8  # kabuk dokusu küçük plakaya göre sıklaşır

    def det(U, V, P, N):
        ui, vi, t = plate_uv(U, V, MU, MV, (0, 1, 1, 1))
        d = ancient(P * S, ui, vi, t, 0.28 * S, WIDTH * S, seed=sd, keel=0.7 * bump(vi, 0.5, 0.09) * sstep(0.35, 0.9, ui))
        d.disp = d.disp / S
        # büyüme yayları: menteşeden dudağa doğru genişleyen kabuk çizgileri
        rho = np.hypot(ui, (vi - 0.5) * 1.1) * 7.0 + 0.35 * fbm(P * 9.0 + sd, 2)
        saw = rho - np.floor(rho)
        fade = sstep(0.15, 0.45, ui) * (1 - t)
        d.disp = d.disp + (0.0046 * saw ** 2 - 0.0030 * sstep(0.12, 0.0, saw)) * fade
        d.tone = np.clip(d.tone + tone + (0.13 * (saw - 0.5) - 0.12 * sstep(0.14, 0.0, saw)) * fade, 0, 1)
        return d

    cw, ch = 0.492 / ROWS, 0.885 / COLS
    u0, v0 = x0 + row * cw, 0.110 + col * ch
    uv = (u0 + 0.012 * cw, v0 + 0.012 * ch, u0 + 0.988 * cw, v0 + 0.988 * ch)
    return Patch(f"kabuk{row}_{col}", fn, [0, .45, 1 - MU, 1 - MU / 2, 1], [0, MV / 2, MV, .185, .32, .5, .68, .815, 1 - MV, 1 - MV / 2, 1],
                 (int(250 * k), int(230 * k)), uv, det, mirror=not (col == 0 and row % 2 == 1),
                 lod_u=[0, 1 - MU, 1], lod_v=[MV, .5, 1 - MV])


HALVES = {"A": dict(x0=0.004, seed=1.0), "B": dict(x0=0.504, seed=52.0)}


def patches(k=1.0, half="A"):
    """Yarım halka: 32 plaka + deri. A ve B tohumlarının plakaları karıştırılıp 3 halka çeşidi olur."""
    H = HALVES[half]
    sd, x0, x1 = H["seed"], H["x0"], H["x0"] + 0.492

    def fold(x):
        """Boğum arası: derin oluk ve içinde üç yumuşak deri boğumu."""
        g = np.exp(-((x - 0.42) / 0.20) ** 2)
        return -0.085 - 0.090 * g + 0.022 * np.cos((x - 0.42) * 2 * np.pi / 0.135) * g

    def s_fn(U, V):
        x, phi = lerp(0.84, 0.0, U), lerp(0.0, np.pi, V)
        belly = sstep(1.5, 2.3, phi)
        top = fold(x) - 0.05 * sstep(0.64, 0.84, x) - 0.03 * sstep(0.12, 0.0, x)
        return shell_point(x, phi, lerp(top, 0.045 + 1.0 * fold(x) - 0.004 * x, belly))

    def s_det(U, V, P, N):
        d = leather(P, sd, 8.0)
        x = lerp(0.84, 0.0, U)
        g = np.exp(-((x - 0.42) / 0.20) ** 2)
        w = np.cos((x - 0.42 + 0.009 * fbm(P * 4.0 + sd, 3)) * 2 * np.pi / 0.0450)  # gerilme çizgileri
        d.disp = d.disp * 0.7 + 0.007 * w * g
        d.tone = np.clip(d.tone + 0.16 * g + 0.05 * w * g, 0, 1)  # gerilen deri soluktur
        return d

    out = [tile(r, c, x0, sd, k) for r in range(ROWS) for c in range(COLS)]
    out.append(Patch("deri" + half, s_fn, np.array([0, .16, .30, .38, .46, .54, .62, .74, 1.0]), 11, (int(260 * k), int(620 * k)),
                     (x0, 0.005, x1, 0.100), s_det, mirror=True, swap=True, lod_u=np.array([0, .30, .50, .70, 1.0]), lod_v=7))
    return out


VARIANTS = {"segment0": 11, "segment1": 23, "segment2": 37}  # plakaların A/B dağılımının tohumu


def mirrored(a):
    return dict(a, verts=a["verts"] * np.array([1, -1, 1]), faces=a["faces"][:, ::-1])


def variant(name, mode):
    src = {h: patches(0.1, h) for h in "AB"}
    rng = np.random.default_rng(VARIANTS[name])
    parts = []
    for i in range(len(src["A"])):
        for side in (1, -1):
            p = src["AB"[rng.integers(2)]][i]
            if side < 0 and not p.mirror:
                continue
            a = assemble([p], mode, mirror=False)
            parts.append(a if side > 0 else mirrored(a))
    off, V, F, T = 0, [], [], []
    for p in parts:
        V.append(p["verts"]); F.append(p["faces"] + off); T.append(p["uvs"]); off += len(p["verts"])
    return dict(verts=np.concatenate(V), faces=np.concatenate(F), uvs=np.concatenate(T), colors=None)
