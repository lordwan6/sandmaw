// Kamera: sürücünün arkasında takip; C basılıyken bütün yaratığı gösteren uzak açı; menüde yörünge.
import * as THREE from 'three';
import { settings } from './settings.js';

const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const ease = (t) => t * t * (3 - 2 * t);

// Ölçek hissi: kamera insan boyundaki sürücüye yakın durur, yaratıkla birlikte büyümez
const NEAR = { back: 8.2, backR: 0.16, up: 3.6, upR: 0.2, ahead: 82, fov: 70 };
const FAR = { side: 0.62, elevation: 0.56, min: 320, max: 1150, fov: 46 };

export function createChaseCamera({ camera, heightAt }) {
  const anchor = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const nearPos = new THREE.Vector3();
  const nearLook = new THREE.Vector3();
  const wantLook = new THREE.Vector3();
  const farPos = new THREE.Vector3();
  const farLook = new THREE.Vector3();
  const wantFar = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const look = new THREE.Vector3();
  let yaw = 0;
  let farYaw = 0;
  let farDist = 200;
  let anchorY = 0;
  let radius = 6;
  let rush = 0; // 0..1 hızlanma
  let far = 0; // 0 yakın .. 1 uzak
  let shake = 0;
  let dip = 0;
  let dipSpeed = 0;
  let clock = 0;
  let ready = false;

  function clearTerrain(p, margin) {
    const ground = heightAt(p.x, p.z) + margin;
    if (p.y < ground) p.y = ground;
  }
  function follow(angle, target, rate, dt) {
    const d = target - angle;
    return angle + Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-rate * dt));
  }

  function chase(dt, creature, view, wantsFar) {
    clock += dt;
    const { spine, nodeCount } = creature;
    if (!view.getRiderPose(creature.id, anchor, quat)) {
      const n = Math.min(nodeCount - 1, 5) * 3;
      anchor.set(spine[n], spine[n + 1] + creature.radius * 0.8, spine[n + 2]);
    }
    // Dalışta sürücü kumun altında: kamera yüzeyde, kabartının üstünde kalır
    // Pay yalnız derinde büyür; sürücü kumdan çıkarken kamera hemen ona iner
    const ground = heightAt(anchor.x, anchor.z);
    const deep = THREE.MathUtils.clamp((ground - anchor.y) / (creature.radius * 0.8), 0, 1);
    const surfaceY = Math.max(anchor.y, ground + 1.2 + creature.radius * 0.4 * deep);

    // Eyer başın gerisinde: başın yönü ile eyerden başa giden doğrultu harmanlanır
    const toHead = Math.atan2(creature.z - anchor.z, creature.x - anchor.x);
    const diff = Math.atan2(Math.sin(creature.heading - toHead), Math.cos(creature.heading - toHead));
    const wantYaw = toHead + diff * 0.45;
    if (!ready) {
      yaw = wantYaw;
      farYaw = wantYaw;
      anchorY = surfaceY;
      radius = creature.radius;
      far = 0;
    }
    yaw = follow(yaw, wantYaw, 4.2, dt);
    farYaw = follow(farYaw, wantYaw, 0.9, dt);
    anchorY = damp(anchorY, surfaceY, 6, dt);
    radius = damp(radius, creature.radius, 1.5, dt);

    // Yakın açı
    const fx = Math.cos(yaw);
    const fz = Math.sin(yaw);
    rush = ready ? damp(rush, creature.boosting ? 1 : 0, 2.2, dt) : 0;
    const back = NEAR.back + NEAR.backR * radius + rush * 2.2;
    nearPos.set(anchor.x - fx * back, anchorY + NEAR.up + NEAR.upR * radius, anchor.z - fz * back);
    clearTerrain(nearPos, 3);
    const lx = anchor.x + fx * NEAR.ahead;
    const lz = anchor.z + fz * NEAR.ahead;
    wantLook.set(lx, anchorY * 0.55 + (heightAt(lx, lz) + 3) * 0.45, lz);
    if (ready) nearLook.lerp(wantLook, 1 - Math.exp(-9 * dt));
    else nearLook.copy(wantLook);

    // Uzak açı: gövdenin orta noktasına, yandan ve yukarıdan
    const mid = Math.floor((nodeCount - 1) * 0.42) * 3;
    wantFar.set(spine[mid], heightAt(spine[mid], spine[mid + 2]) + radius * 0.4, spine[mid + 2]);
    const wantDist = THREE.MathUtils.clamp(creature.length * 0.82 + 45, FAR.min, FAR.max);
    if (ready && far > 0.001) {
      farLook.lerp(wantFar, 1 - Math.exp(-5 * dt));
      farDist = damp(farDist, wantDist, 2, dt);
    } else {
      farLook.copy(wantFar);
      farDist = wantDist;
      farYaw = wantYaw;
    }
    const a = farYaw + Math.PI + FAR.side;
    const flat = Math.cos(FAR.elevation) * farDist;
    farPos.set(
      farLook.x + Math.cos(a) * flat,
      farLook.y + Math.sin(FAR.elevation) * farDist,
      farLook.z + Math.sin(a) * flat,
    );
    clearTerrain(farPos, 12);

    far = THREE.MathUtils.clamp(far + (wantsFar ? dt : -dt) / 0.55, 0, 1);
    const k = ease(far);
    pos.lerpVectors(nearPos, farPos, k);
    look.lerpVectors(nearLook, farLook, k);
    clearTerrain(pos, 3);
    ready = true;

    // Ağır sarsıntı: düşük frekans, uzun sönüm. Darbede kamera çöker, yay gibi geri gelir.
    shake = Math.max(0, shake - dt * 0.62);
    dipSpeed += (-dip * 55 - dipSpeed * 6.5) * dt;
    dip += dipSpeed * dt;
    const close = 1 - k * 0.85;
    const drop = dip * close * settings.shake;
    const strain = creature.strain ?? 0;
    const tremor = creature.airborne
      ? 0
      : 0.03 * (creature.speed / 40) * Math.sqrt(radius / 9) + strain * 0.06 + rush * 0.035;
    const s = (shake * shake * 1.25 + tremor) * close * settings.shake;
    camera.position.set(
      pos.x + (Math.sin(clock * 21) + 0.5 * Math.sin(clock * 37 + 2)) * s * 0.5,
      pos.y + (Math.sin(clock * 26 + 1.3) + 0.5 * Math.sin(clock * 43)) * s * 0.8 + drop,
      pos.z + (Math.cos(clock * 23) + 0.5 * Math.sin(clock * 39 + 4)) * s * 0.5,
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(look);
    const sway = Math.sin(clock * 0.8) * 0.01 + strain * Math.sin(clock * 2.4) * 0.028;
    camera.rotateZ((sway - creature.turn * 0.05 + shake * shake * Math.sin(clock * 17) * 0.03 * settings.shake) * close);

    const fast = THREE.MathUtils.clamp((creature.speed - 32) / 18, 0, 1) + rush * 0.7;
    setFov(damp(camera.fov, THREE.MathUtils.lerp(NEAR.fov + fast * 9, FAR.fov, k), 6, dt));
  }

  // Menüde ve ölüm ekranında bir noktanın çevresinde ağır ağır döner
  function orbit(dt, x, y, z, distance = 95, height = 30) {
    clock += dt;
    const a = clock * 0.06 + 0.8;
    wantLook.set(x, y + 4, z);
    nearPos.set(x + Math.cos(a) * distance, y + height, z + Math.sin(a) * distance);
    clearTerrain(nearPos, 8);
    if (!ready) {
      pos.copy(nearPos);
      look.copy(wantLook);
    } else {
      pos.lerp(nearPos, 1 - Math.exp(-1.6 * dt));
      look.lerp(wantLook, 1 - Math.exp(-2.4 * dt));
      clearTerrain(pos, 5);
    }
    ready = true;
    far = 0;
    shake = Math.max(0, shake - dt * 1.2);
    const s = shake * shake * 1.3 * settings.shake;
    camera.position.set(
      pos.x + Math.sin(clock * 47) * s * 0.5,
      pos.y + Math.sin(clock * 61 + 1.3) * s,
      pos.z + Math.cos(clock * 53) * s * 0.5,
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(look);
    setFov(damp(camera.fov, 50, 2, dt));
  }

  function setFov(fov) {
    if (Math.abs(camera.fov - fov) < 0.01) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  return {
    chase,
    orbit,
    addShake: (v) => {
      shake = Math.min(1, shake + v);
    },
    // Yere çakılma: v 0..1
    addImpact: (v) => {
      shake = Math.min(1, shake + v);
      dipSpeed -= v * 13;
    },
    cut: () => {
      ready = false;
      shake = 0;
    },
  };
}
