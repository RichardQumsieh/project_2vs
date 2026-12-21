/**
 * Low-draw-call cozy rooms for the live Ambient Stay stage.
 * Shared Lambert materials, instanced particles, no per-frame allocations.
 */
import * as THREE from "three";
import type { RoomId } from "./music-model";

export type RoomHandle = {
  group: THREE.Group;
  lights: { key: THREE.PointLight; fill: THREE.HemisphereLight };
  update: (time: number, energy: number, pulse: boolean) => void;
  dispose: () => void;
};

const lambert = (color: number, extras?: THREE.MeshLambertMaterialParameters) =>
  new THREE.MeshLambertMaterial({ color, ...extras });

function box(w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  return mesh;
}

function particles(count: number, color: number, size: number, spread: [number, number, number], origin: [number, number, number]) {
  const geo = new THREE.SphereGeometry(size, 5, 5);
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const dummy = new THREE.Object3D();
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    seeds[i] = i * 0.137;
    dummy.position.set(
      origin[0] + (Math.sin(i * 12.1) * 0.5) * spread[0],
      origin[1] + ((i % 17) / 17) * spread[1],
      origin[2] + (Math.cos(i * 7.7) * 0.5) * spread[2],
    );
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  return { mesh, dummy, seeds, count, origin, spread };
}

function drift(pack: ReturnType<typeof particles>, time: number, speed: number, energy: number) {
  for (let i = 0; i < pack.count; i++) {
    const s = pack.seeds[i]!;
    pack.dummy.position.set(
      pack.origin[0] + Math.sin(s * 9 + time * 0.3) * pack.spread[0] * 0.5,
      pack.origin[1] + ((s * 3 + time * speed) % 1) * pack.spread[1],
      pack.origin[2] + Math.cos(s * 5 + time * 0.2) * pack.spread[2] * 0.5,
    );
    const scale = 0.7 + energy * 0.6;
    pack.dummy.scale.setScalar(scale);
    pack.dummy.updateMatrix();
    pack.mesh.setMatrixAt(i, pack.dummy.matrix);
  }
  pack.mesh.instanceMatrix.needsUpdate = true;
}

function shell(floorColor: number, wallColor: number) {
  const group = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.CircleGeometry(5.4, 24), lambert(floorColor));
  floor.rotation.x = -Math.PI / 2;
  group.add(floor);
  const wall = lambert(wallColor);
  group.add(box(8.4, 3.4, 0.12, wall, 0, 1.7, -3.4));
  group.add(box(0.12, 3.4, 6.8, wall, -4.1, 1.7, 0));
  group.add(box(0.12, 3.4, 6.8, wall, 4.1, 1.7, 0));
  return group;
}

export function buildRoom(id: RoomId): RoomHandle {
  const group = new THREE.Group();
  const fill = new THREE.HemisphereLight(0xffe6c8, 0x2a2118, 0.55);
  const key = new THREE.PointLight(0xffb066, 1.4, 9, 2);
  key.position.set(0.2, 1.6, -1.4);
  group.add(fill, key);
  const extras: THREE.Object3D[] = [];
  const movers: Array<(time: number, energy: number, pulse: boolean) => void> = [];

  if (id === "fireplace") {
    group.add(shell(0x4a3426, 0x3b2a22));
    const stone = lambert(0x6b5a4e);
    const wood = lambert(0x6a4328);
    const cloth = lambert(0x7a3d3a);
    group.add(box(1.8, 1.5, 0.5, stone, 0, 0.75, -3.05));
    group.add(box(2.1, 0.12, 0.42, wood, 0, 1.52, -2.95));
    const fire = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.55, 7), new THREE.MeshBasicMaterial({ color: 0xff8a2a }));
    fire.position.set(0, 0.42, -2.85);
    group.add(fire);
    group.add(box(0.9, 0.18, 0.9, cloth, 1.5, 0.28, -0.4));
    group.add(box(0.9, 0.7, 0.18, cloth, 1.5, 0.62, -0.82));
    group.add(box(1.6, 0.04, 1.2, lambert(0x8a3a32), 0.2, 0.02, 0.3));
    group.add(box(0.08, 1.8, 1.4, lambert(0x8eb4d4, { transparent: true, opacity: 0.35 }), -3.95, 1.6, -0.6));
    group.add(box(0.7, 1.6, 0.28, wood, 3.4, 0.8, -2.6));
    const lamp = new THREE.PointLight(0xffd7a1, 0.7, 4, 2);
    lamp.position.set(2.4, 1.5, -1.2);
    group.add(lamp);
    const embers = particles(28, 0xff9a3c, 0.035, [0.7, 0.9, 0.3], [0, 0.3, -2.85]);
    const weather = particles(36, 0xdde7f2, 0.025, [0.2, 1.8, 1.2], [-3.7, 0.4, -0.6]);
    group.add(embers.mesh, weather.mesh);
    extras.push(embers.mesh, weather.mesh, fire);
    movers.push((time, energy, pulse) => {
      const flicker = 1.15 + Math.sin(time * 11) * 0.18 + Math.sin(time * 23) * 0.08 + (pulse ? energy * 0.45 : 0);
      key.intensity = flicker;
      fire.scale.setScalar(0.9 + Math.sin(time * 9) * 0.08 + (pulse ? energy * 0.2 : 0));
      drift(embers, time, 0.35, pulse ? energy : 0.2);
      drift(weather, time, 0.55, 0.15);
    });
  } else if (id === "loft") {
    group.add(shell(0x2b3038, 0x242830));
    const glass = lambert(0x6f8fb8, { transparent: true, opacity: 0.28 });
    group.add(box(3.4, 2.4, 0.06, glass, 0, 1.6, -3.28));
    const city = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.1), new THREE.MeshBasicMaterial({ color: 0x1b2744 }));
    city.position.set(0, 1.55, -3.36);
    group.add(city);
    const bokeh = particles(22, 0xffd27a, 0.05, [2.6, 1.4, 0.1], [0, 0.9, -3.3]);
    group.add(bokeh.mesh);
    const wood = lambert(0x5a3b28);
    group.add(box(1.4, 0.08, 0.7, wood, 1.8, 0.78, -1.4));
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 16), lambert(0x1a1a1a));
    disc.position.set(1.8, 0.84, -1.4);
    group.add(disc);
    group.add(box(0.28, 0.42, 0.22, lambert(0x22262c), 2.5, 1.05, -1.5));
    group.add(box(0.28, 0.42, 0.22, lambert(0x22262c), 1.1, 1.05, -1.5));
    const plant = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), lambert(0x2f6b45));
    plant.position.set(-2.2, 0.7, -1.8);
    group.add(plant);
    const lamp = new THREE.PointLight(0xffc98a, 0.9, 5, 2);
    lamp.position.set(1.6, 1.4, -1.1);
    group.add(lamp);
    key.color.set(0x9bb7ff);
    key.intensity = 0.55;
    key.position.set(0, 2.2, -2.4);
    const rain = particles(48, 0xb9d4ee, 0.018, [3.0, 2.2, 0.2], [0, 0.4, -3.15]);
    group.add(rain.mesh);
    extras.push(bokeh.mesh, rain.mesh, disc);
    movers.push((time, energy, pulse) => {
      disc.rotation.y = time * 0.7;
      drift(rain, time, 0.9, 0.1);
      drift(bokeh, time * 0.2, 0.05, pulse ? energy : 0.2);
      lamp.intensity = 0.85 + (pulse ? energy * 0.35 : 0);
    });
  } else if (id === "lounge") {
    group.add(shell(0x3a2a22, 0x33241c));
    const wood = lambert(0x6b442c);
    group.add(box(2.6, 0.12, 0.7, wood, 0, 0.95, -2.2));
    group.add(box(2.6, 0.9, 0.18, wood, 0, 0.45, -2.5));
    group.add(box(1.3, 0.42, 0.7, lambert(0x5a3030), -1.6, 0.28, 0.2));
    group.add(box(1.3, 0.42, 0.7, lambert(0x5a3030), 1.6, 0.28, 0.2));
    const pendant = new THREE.PointLight(0xffd19a, 1.1, 6, 2);
    pendant.position.set(0, 2.5, -0.4);
    group.add(pendant);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffe1b0 }));
    bulb.position.set(0, 2.35, -0.4);
    group.add(bulb);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.1, 10), lambert(0xf2efe8));
    cup.position.set(0.3, 1.06, -2.15);
    group.add(cup);
    const steam = particles(16, 0xf4efe6, 0.03, [0.16, 0.4, 0.16], [0.3, 1.12, -2.15]);
    const bokeh = particles(18, 0xffc978, 0.045, [3.2, 1.6, 2.2], [0, 1.1, -0.4]);
    group.add(steam.mesh, bokeh.mesh);
    key.intensity = 0.7;
    extras.push(steam.mesh, bokeh.mesh);
    movers.push((time, energy, pulse) => {
      pendant.intensity = 1.0 + Math.sin(time * 1.4) * 0.06 + (pulse ? energy * 0.4 : 0);
      drift(steam, time, 0.25, 0.2);
      drift(bokeh, time, 0.08, pulse ? energy : 0.25);
    });
  } else {
    const sky = new THREE.Mesh(new THREE.SphereGeometry(8, 16, 12), new THREE.MeshBasicMaterial({ color: 0x070b18, side: THREE.BackSide }));
    group.add(sky);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(4.6, 20), lambert(0x1b2230));
    floor.rotation.x = -Math.PI / 2;
    group.add(floor);
    group.add(box(4.8, 0.7, 0.12, lambert(0x2a3140), 0, 0.35, -2.6));
    const moon = new THREE.Mesh(new THREE.SphereGeometry(0.38, 12, 12), new THREE.MeshBasicMaterial({ color: 0xf4f0d8 }));
    moon.position.set(-2.2, 3.1, -3.4);
    group.add(moon);
    const lantern = new THREE.PointLight(0xffd7a0, 1.0, 5, 2);
    lantern.position.set(1.1, 1.1, -0.6);
    group.add(lantern);
    const lanternBody = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.18, 8), lambert(0xc9a36a));
    lanternBody.position.set(1.1, 0.9, -0.6);
    group.add(lanternBody);
    const stars = particles(40, 0xf4f7ff, 0.03, [6, 3.2, 6], [0, 1.6, 0]);
    const flies = particles(20, 0xd6ff9a, 0.028, [2.4, 1.4, 2.4], [0, 0.6, 0]);
    group.add(stars.mesh, flies.mesh);
    fill.color.set(0x8aa0d8);
    fill.groundColor.set(0x0c1018);
    key.color.set(0xc9d6ff);
    key.intensity = 0.45;
    extras.push(stars.mesh, flies.mesh, sky);
    movers.push((time, energy, pulse) => {
      lantern.intensity = 0.9 + Math.sin(time * 2.2) * 0.08 + (pulse ? energy * 0.4 : 0);
      drift(flies, time, 0.12, pulse ? energy : 0.2);
      moon.position.y = 3.1 + Math.sin(time * 0.15) * 0.04;
    });
  }

  return {
    group,
    lights: { key, fill },
    update: (time, energy, pulse) => { for (const move of movers) move(time, energy, pulse); },
    dispose: () => {
      group.traverse((object) => {
        if (!(object instanceof THREE.Mesh) && !(object instanceof THREE.InstancedMesh)) return;
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) material.dispose();
      });
    },
  };
}
