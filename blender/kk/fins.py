"""Palet yüzgeç, kuyruk yelpazesi. Sırtta yüzgeç, diken ya da kristal YOKTUR (v0.5)."""
import numpy as np
from .common import Patch, Detail, curve, fbm, keratin, leather, lerp, sstep


def blade(root, yaw, length, chord, thick, sweep=0.0, droop=0.0, curl=0.0):
    """Kapalı mercek kesitli kanat. yaw: kökten uca yön (0 = -X geri, 90 = +Y yana)."""
    a = np.radians(yaw)
    d = np.array([-np.cos(a), np.sin(a), 0.0])          # açıklık yönü
    e = np.array([np.sin(a), np.cos(a), 0.0])           # ön kenar yönü

    def fn(U, V):
        psi = 2 * np.pi * V
        ch, th = chord(U), thick(U)
        lead = np.cos(psi)
        back = -sweep * U ** 1.7
        z = th * np.sin(psi) * (0.35 + 0.65 * np.sqrt(np.clip(1 - lead ** 2, 0, 1))) + droop * U ** 2 + curl * (lead * ch) ** 2
        return (np.asarray(root, float) + d * (U * length)[:, None] + e * (lead * ch + back)[:, None]
                + np.stack([0 * U, 0 * U, z], 1))
    return fn


def fin_detail(seed, rays=4, armour=0.45):
    """Ön kenarı boynuz, arkası kösele zar ve ışınsal kemikler."""
    def det(U, V, P, N):
        lead = np.cos(2 * np.pi * V)
        horn = sstep(armour - 0.12, armour + 0.12, lead + 0.10 * fbm(P * 5 + seed, 2) + 0.35 * (1 - U) - 0.1)
        k = keratin(P, 0.15 + 0.7 * U, 0.5 + 0 * V, 0 * U, 1.6, 1.0, seed=seed, chips=0.0)
        l = leather(P, seed=seed, scale=21.0, amp=0.16)
        r = 0.5 + 0.5 * np.cos((lead + 0.10 * U) * np.pi * rays)
        tip = sstep(0.86, 1.0, U + 0.05 * fbm(P * 9, 2))
        return Detail(disp=lerp(l.disp + 0.030 * r ** 4 * (1 - U * 0.6), k.disp + 0.018 * horn, horn),
                      trim=np.clip(horn * k.trim + 0.5 * tip, 0, 1), belly=(1 - horn) * 0.85,
                      rough=lerp(l.rough, k.rough, horn), tone=lerp((0.30 + 0.4 * (l.tone - 0.4)) * (0.65 + 0.6 * r), k.tone, horn))
    return det


def patches(k=1.0):
    hi = lambda a, b: (int(a * k), int(b * k))
    cp = lambda U: curve([0, .25, .6, .88, 1], [.17, .27, .25, .15, .015], U)
    ct = lambda s: (lambda U: s * curve([0, .3, .7, .93, 1], [.13, .25, .33, .22, .02], U))
    th = lambda s: (lambda U: s * curve([0, .3, 1], [.085, .06, .010], U))
    lu = np.array([0, .12, .28, .46, .64, .80, .92, 1.0])
    return [
        Patch("palet", blade((0, 0, 0), 62, 0.95, cp, th(1.0), sweep=0.20, droop=-0.16), lu, 11, hi(420, 420), (.01, .67, .49, .99), fin_detail(31.)),
        Patch("telson", blade((0, 0, 0), 0, 1.75, ct(1.0), th(1.3), curl=0.25), lu, 11, hi(480, 460), (.51, .67, .99, .99), fin_detail(33., 6, 0.80), group="tail"),
        Patch("yelpaze1", blade((.06, .10, -.01), 27, 1.65, ct(0.95), th(1.1), sweep=0.10, droop=.05), lu, 11, hi(480, 460), (.01, .34, .49, .66), fin_detail(35.), group="tail", mirror=True),
        Patch("yelpaze2", blade((.14, .16, -.03), 55, 1.35, ct(0.85), th(1.0), sweep=0.22, droop=.08), lu, 11, hi(480, 420), (.51, .34, .99, .66), fin_detail(37.), group="tail", mirror=True),
    ]
