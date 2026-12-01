import type { AvatarConfig } from "../../frontend/lib/avatar/config";

type Point3 = [number, number, number];
type Color3 = [number, number, number];
export type AvatarMeshGroup =
  | "body"
  | "head"
  | "hair"
  | "face"
  | "eyes"
  | "mouth"
  | "accessory"
  | "armL"
  | "armR"
  | "legL"
  | "legR";

export type AvatarMesh = {
  group: AvatarMeshGroup;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint16Array;
};

type Bucket = {
  group: AvatarMeshGroup;
  positions: number[];
  colors: number[];
  indices: number[];
};

type Profile = [number, number, number];

export type AvatarModel = {
  meshes: AvatarMesh[];
  pivots: {
    head: Point3;
    mouth: Point3;
    armL: Point3;
    armR: Point3;
    legL: Point3;
    legR: Point3;
  };
  stats: { triangles: number; vertices: number; drawCalls: number };
};

function bucket(group: AvatarMeshGroup): Bucket {
  return { group, positions: [], colors: [], indices: [] };
}

function hexToRgb(hex: string): Color3 {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function shade(color: Color3, factor: number): Color3 {
  return [
    Math.min(1, color[0] * factor),
    Math.min(1, color[1] * factor),
    Math.min(1, color[2] * factor),
  ];
}

function paint(
  target: Bucket,
  color: Color3,
  draw: (positions: number[], indices: number[]) => void,
) {
  const positions: number[] = [];
  const indices: number[] = [];
  draw(positions, indices);
  const base = target.positions.length / 3;
  target.positions.push(...positions);
  for (let index = 0; index < positions.length; index += 3) {
    target.colors.push(color[0], color[1], color[2]);
  }
  for (const index of indices) target.indices.push(base + index);
}

function addEllipsoid(
  positions: number[],
  indices: number[],
  center: Point3,
  radii: Point3,
  segments = 32,
  rings = 20,
  jawTaper = 0,
) {
  const base = positions.length / 3;
  const stride = segments + 1;
  for (let ring = 0; ring <= rings; ring += 1) {
    const phi = (ring / rings) * Math.PI;
    const y = Math.cos(phi);
    const radius = Math.sin(phi);
    const taper = jawTaper > 0 && y < 0
      ? 1 - jawTaper * Math.min(1, -y)
      : 1;
    for (let segment = 0; segment <= segments; segment += 1) {
      const theta = (segment / segments) * Math.PI * 2;
      positions.push(
        center[0] + Math.cos(theta) * radius * radii[0] * taper,
        center[1] + y * radii[1],
        center[2] + Math.sin(theta) * radius * radii[2],
      );
    }
  }
  for (let ring = 0; ring < rings; ring += 1) {
    for (let segment = 0; segment < segments; segment += 1) {
      const a = base + ring * stride + segment;
      const b = a + stride;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
}

function catmull(a: number, b: number, c: number, d: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    2 * b +
    (-a + c) * t +
    (2 * a - 5 * b + 4 * c - d) * t2 +
    (-a + 3 * b - 3 * c + d) * t3
  );
}

function addLoft(
  positions: number[],
  indices: number[],
  profile: Profile[],
  centerX: number,
  centerZ: number,
  segments = 32,
) {
  const rows = Math.max(24, profile.length * 10);
  const stride = segments + 1;
  const base = positions.length / 3;
  const first = profile[0]!;
  const last = profile[profile.length - 1]!;
  for (let row = 0; row <= rows; row += 1) {
    const y = first[0] + ((last[0] - first[0]) * row) / rows;
    let segment = 0;
    while (segment < profile.length - 2 && profile[segment + 1]![0] < y) segment += 1;
    const p0 = profile[Math.max(0, segment - 1)]!;
    const p1 = profile[segment]!;
    const p2 = profile[segment + 1]!;
    const p3 = profile[Math.min(profile.length - 1, segment + 2)]!;
    const t = Math.max(0, Math.min(1, (y - p1[0]) / Math.max(0.0001, p2[0] - p1[0])));
    const rx = Math.max(0.002, catmull(p0[1], p1[1], p2[1], p3[1], t));
    const rz = Math.max(0.002, catmull(p0[2], p1[2], p2[2], p3[2], t));
    for (let side = 0; side <= segments; side += 1) {
      const theta = (side / segments) * Math.PI * 2;
      positions.push(centerX + Math.cos(theta) * rx, y, centerZ + Math.sin(theta) * rz);
    }
  }
  for (let row = 0; row < rows; row += 1) {
    for (let side = 0; side < segments; side += 1) {
      const a = base + row * stride + side;
      const b = a + stride;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
}

function addTube(
  positions: number[],
  indices: number[],
  points: Point3[],
  radius: number,
  segments = 8,
) {
  if (points.length < 2) return;
  const sampled: Point3[] = [];
  const subdivisions = 5;
  for (let index = 0; index < points.length - 1; index += 1) {
    const p0 = points[Math.max(0, index - 1)]!;
    const p1 = points[index]!;
    const p2 = points[index + 1]!;
    const p3 = points[Math.min(points.length - 1, index + 2)]!;
    for (let step = 0; step < subdivisions; step += 1) {
      const t = step / subdivisions;
      sampled.push([
        catmull(p0[0], p1[0], p2[0], p3[0], t),
        catmull(p0[1], p1[1], p2[1], p3[1], t),
        catmull(p0[2], p1[2], p2[2], p3[2], t),
      ]);
    }
  }
  sampled.push(points[points.length - 1]!);
  const base = positions.length / 3;
  for (let index = 0; index < sampled.length; index += 1) {
    const current = sampled[index]!;
    const previous = sampled[Math.max(0, index - 1)]!;
    const next = sampled[Math.min(sampled.length - 1, index + 1)]!;
    let tx = next[0] - previous[0];
    let ty = next[1] - previous[1];
    let tz = next[2] - previous[2];
    const length = Math.max(0.0001, Math.hypot(tx, ty, tz));
    tx /= length;
    ty /= length;
    tz /= length;
    const ref: Point3 = Math.abs(ty) > 0.9 ? [0, 0, 1] : [0, 1, 0];
    let nx = ty * ref[2] - tz * ref[1];
    let ny = tz * ref[0] - tx * ref[2];
    let nz = tx * ref[1] - ty * ref[0];
    const nLength = Math.max(0.0001, Math.hypot(nx, ny, nz));
    nx /= nLength;
    ny /= nLength;
    nz /= nLength;
    const bx = ty * nz - tz * ny;
    const by = tz * nx - tx * nz;
    const bz = tx * ny - ty * nx;
    for (let side = 0; side <= segments; side += 1) {
      const angle = (side / segments) * Math.PI * 2;
      const c = Math.cos(angle) * radius;
      const s = Math.sin(angle) * radius;
      positions.push(
        current[0] + nx * c + bx * s,
        current[1] + ny * c + by * s,
        current[2] + nz * c + bz * s,
      );
    }
  }
  const stride = segments + 1;
  for (let row = 0; row < sampled.length - 1; row += 1) {
    for (let side = 0; side < segments; side += 1) {
      const a = base + row * stride + side;
      const b = a + stride;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
}

function finishBucket(source: Bucket): AvatarMesh | null {
  if (source.indices.length === 0) return null;
  const normals = new Float32Array(source.positions.length);
  for (let index = 0; index < source.indices.length; index += 3) {
    const ia = source.indices[index]! * 3;
    const ib = source.indices[index + 1]! * 3;
    const ic = source.indices[index + 2]! * 3;
    const ax = source.positions[ia]!;
    const ay = source.positions[ia + 1]!;
    const az = source.positions[ia + 2]!;
    const abx = source.positions[ib]! - ax;
    const aby = source.positions[ib + 1]! - ay;
    const abz = source.positions[ib + 2]! - az;
    const acx = source.positions[ic]! - ax;
    const acy = source.positions[ic + 1]! - ay;
    const acz = source.positions[ic + 2]! - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const vertex of [ia, ib, ic]) {
      normals[vertex] += nx;
      normals[vertex + 1] += ny;
      normals[vertex + 2] += nz;
    }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const length = Math.max(0.0001, Math.hypot(normals[index]!, normals[index + 1]!, normals[index + 2]!));
    normals[index] = normals[index]! / length;
    normals[index + 1] = normals[index + 1]! / length;
    normals[index + 2] = normals[index + 2]! / length;
  }
  return {
    group: source.group,
    positions: Float32Array.from(source.positions),
    normals,
    colors: Float32Array.from(source.colors),
    indices: Uint16Array.from(source.indices),
  };
}

export function buildMobileAvatar(config: AvatarConfig): AvatarModel {
  const groups = new Map<AvatarMeshGroup, Bucket>();
  const get = (name: AvatarMeshGroup) => {
    let value = groups.get(name);
    if (!value) {
      value = bucket(name);
      groups.set(name, value);
    }
    return value;
  };
  const skin = hexToRgb(config.skin);
  const hair = hexToRgb(config.hairColor);
  const iris = hexToRgb(config.eyeColor);
  const top = hexToRgb(config.top);
  const accent = hexToRgb(config.accent);
  const headRx = config.head === "square" ? 0.19 : config.head === "oval" ? 0.16 : 0.18;
  const headRy = config.head === "oval" ? 0.25 : config.head === "square" ? 0.22 : 0.23;
  const headRz = config.head === "square" ? 0.17 : 0.18;
  const torsoWidth = config.body === "slim" ? 0.34 : config.body === "broad" ? 0.48 : 0.4;
  const shoulderX = torsoWidth / 2 + 0.045;
  const dress = config.outfit === "dress";
  const darkFabric = shade(top, 0.58);
  const lightFabric = shade(top, 1.16);

  paint(get("body"), skin, (positions, indices) => {
    addLoft(positions, indices, [[1.27, 0.075, 0.07], [1.36, 0.075, 0.07], [1.43, 0.09, 0.08]], 0, 0);
  });
  paint(get("body"), top, (positions, indices) => {
    addLoft(
      positions,
      indices,
      dress
        ? [[0.56, 0.28, 0.17], [0.72, 0.24, 0.14], [0.95, torsoWidth * 0.46, 0.12], [1.22, torsoWidth * 0.46, 0.12], [1.36, 0.11, 0.09]]
        : [[0.84, torsoWidth * 0.38, 0.105], [0.98, torsoWidth * 0.45, 0.12], [1.18, torsoWidth * 0.5, 0.125], [1.32, torsoWidth * 0.55, 0.13], [1.38, 0.12, 0.095]],
      0,
      0,
    );
  });
  if (config.outfit === "hoodie") {
    paint(get("body"), shade(top, 0.78), (positions, indices) => {
      addEllipsoid(positions, indices, [0, 1.36, -0.075], [0.15, 0.14, 0.11], 32, 18);
    });
    paint(get("body"), accent, (positions, indices) => {
      addTube(positions, indices, [[-0.035, 1.29, 0.126], [-0.025, 1.18, 0.136], [-0.03, 1.05, 0.125]], 0.006);
      addTube(positions, indices, [[0.035, 1.29, 0.126], [0.025, 1.18, 0.136], [0.03, 1.05, 0.125]], 0.006);
    });
  }
  if (config.outfit === "collar") {
    paint(get("body"), accent, (positions, indices) => {
      addTube(positions, indices, [[-0.09, 1.36, 0.05], [-0.055, 1.31, 0.115], [0, 1.27, 0.132], [0.055, 1.31, 0.115], [0.09, 1.36, 0.05]], 0.014);
    });
  }
  paint(get("body"), lightFabric, (positions, indices) => {
    addTube(positions, indices, [[-torsoWidth * 0.36, 1.18, 0.096], [0, 1.17, 0.126], [torsoWidth * 0.36, 1.18, 0.096]], 0.004);
  });

  const legColor = dress ? skin : darkFabric;
  for (const [side, group] of [[-1, "legL"], [1, "legR"]] as const) {
    const centerX = side * 0.085;
    paint(get(group), legColor, (positions, indices) => {
      addLoft(positions, indices, [[0.14, 0.045, 0.05], [0.29, 0.052, 0.06], [0.52, 0.06, 0.065], [0.79, 0.07, 0.075], [0.88, 0.075, 0.075]], centerX, 0);
    });
    paint(get(group), dress ? shade(skin, 0.96) : shade(darkFabric, 0.85), (positions, indices) => {
      addEllipsoid(positions, indices, [centerX, 0.115, 0.025], [0.075, 0.055, 0.12], 28, 16);
    });
  }

  for (const [side, group] of [[-1, "armL"], [1, "armR"]] as const) {
    const centerX = side * shoulderX;
    paint(get(group), top, (positions, indices) => {
      addLoft(positions, indices, [[1.08, 0.035, 0.04], [1.16, 0.05, 0.055], [1.29, 0.065, 0.07], [1.36, 0.07, 0.075]], centerX, 0);
    });
    paint(get(group), skin, (positions, indices) => {
      addLoft(positions, indices, [[0.86, 0.035, 0.04], [0.96, 0.04, 0.045], [1.08, 0.045, 0.05], [1.13, 0.05, 0.055]], centerX, 0);
      addEllipsoid(positions, indices, [centerX, 0.83, 0.005], [0.047, 0.065, 0.045], 24, 16);
    });
  }

  const headCenter: Point3 = [0, 1.52, 0];
  paint(get("head"), skin, (positions, indices) => {
    addEllipsoid(positions, indices, headCenter, [headRx, headRy, headRz], 52, 36, config.head === "square" ? 0.08 : 0.18);
  });
  paint(get("head"), shade(skin, 0.95), (positions, indices) => {
    for (const side of [-1, 1]) {
      addEllipsoid(positions, indices, [side * (headRx - 0.005), 1.49, 0], [0.045, 0.075, 0.035], 28, 18);
      addEllipsoid(positions, indices, [side * (headRx + 0.001), 1.49, 0.022], [0.022, 0.046, 0.012], 20, 14);
    }
  });

  const eyeWidth = config.eyes === "wide" ? 0.052 : config.eyes === "almond" ? 0.044 : 0.047;
  const eyeHeight = config.eyes === "wide" ? 0.034 : config.eyes === "almond" ? 0.023 : 0.03;
  for (const side of [-1, 1]) {
    const x = side * 0.071;
    const eyeY = config.brows === "arched" ? 1.57 : 1.56;
    paint(get("face"), shade(skin, 0.84), (positions, indices) => {
      addEllipsoid(positions, indices, [x, eyeY, 0.145], [eyeWidth + 0.01, eyeHeight + 0.012, 0.018], 28, 18);
    });
    paint(get("eyes"), [0.985, 0.98, 0.96], (positions, indices) => {
      addEllipsoid(positions, indices, [x, eyeY, 0.148], [eyeWidth, eyeHeight, 0.026], 32, 20);
    });
    paint(get("eyes"), iris, (positions, indices) => {
      addEllipsoid(positions, indices, [x, eyeY, 0.171], [eyeWidth * 0.48, eyeHeight * 0.72, 0.012], 28, 18);
    });
    paint(get("eyes"), [0.055, 0.045, 0.04], (positions, indices) => {
      addEllipsoid(positions, indices, [x, eyeY, 0.181], [eyeWidth * 0.22, eyeHeight * 0.38, 0.008], 24, 16);
    });
    paint(get("eyes"), [1, 1, 0.98], (positions, indices) => {
      addEllipsoid(positions, indices, [x - 0.009, eyeY + 0.012, 0.188], [0.007, 0.007, 0.004], 16, 10);
    });
    const browY = eyeY + (config.brows === "arched" ? 0.067 : 0.056);
    paint(get("face"), shade(hexToRgb(config.hairColor), config.brows === "soft" ? 0.85 : 0.72), (positions, indices) => {
      addTube(
        positions,
        indices,
        side < 0
          ? [[-0.115, browY, 0.15], [-0.073, browY + 0.012, 0.174], [-0.035, browY + 0.004, 0.16]]
          : [[0.035, browY + 0.004, 0.16], [0.073, browY + 0.012, 0.174], [0.115, browY, 0.15]],
        config.brows === "thick" ? 0.012 : 0.007,
        10,
      );
    });
    paint(get("face"), shade(skin, 0.91), (positions, indices) => {
      addTube(
        positions,
        indices,
        side < 0
          ? [[-0.118, eyeY + 0.01, 0.15], [-0.071, eyeY + eyeHeight + 0.006, 0.17], [-0.025, eyeY + 0.01, 0.16]]
          : [[0.025, eyeY + 0.01, 0.16], [0.071, eyeY + eyeHeight + 0.006, 0.17], [0.118, eyeY + 0.01, 0.15]],
        0.004,
      );
    });
    paint(get("face"), shade(skin, 0.72), (positions, indices) => {
      addEllipsoid(positions, indices, [side * 0.025, 1.424, 0.189], [0.014, 0.01, 0.009], 16, 10);
    });
  }
  paint(get("face"), shade(skin, 0.88), (positions, indices) => {
    addEllipsoid(positions, indices, [0, 1.47, 0.17], [0.027, 0.085, 0.035], 28, 18);
    addEllipsoid(positions, indices, [0, 1.414, 0.194], [0.04, 0.028, 0.035], 28, 18);
  });

  paint(get("mouth"), [0.22, 0.045, 0.055], (positions, indices) => {
    addEllipsoid(positions, indices, [0, 1.355, 0.183], [0.061, 0.016, 0.012], 32, 18);
  });
  paint(get("mouth"), [0.96, 0.91, 0.84], (positions, indices) => {
    addEllipsoid(positions, indices, [0, 1.359, 0.195], [0.045, 0.006, 0.004], 28, 14);
  });
  paint(get("mouth"), [0.59, 0.18, 0.22], (positions, indices) => {
    addEllipsoid(positions, indices, [0, 1.344, 0.191], [0.028, 0.005, 0.004], 24, 12);
  });
  paint(get("mouth"), shade(skin, 1.12), (positions, indices) => {
    const smile = config.mouth === "smile" || config.mouth === "grin";
    addTube(
      positions,
      indices,
      [[-0.068, 1.36, 0.18], [-0.035, 1.35 + (smile ? -0.004 : 0), 0.197], [0, 1.349, 0.2], [0.035, 1.35 + (smile ? -0.004 : 0), 0.197], [0.068, 1.36, 0.18]],
      0.008,
      10,
    );
  });

  if (config.hair !== "bald") {
    paint(get("hair"), hair, (positions, indices) => {
      addEllipsoid(positions, indices, [0, 1.67, -0.015], [headRx * 1.08, 0.115, headRz * 1.06], 44, 26);
    });
    if (config.hair === "short" || config.hair === "bob" || config.hair === "long") {
      paint(get("hair"), shade(hair, 1.16), (positions, indices) => {
        for (let strand = -2; strand <= 2; strand += 1) {
          const x = strand * 0.04;
          addTube(
            positions,
            indices,
            [[x, 1.675, 0.13], [x * 0.82, 1.72, 0.1], [x * 0.42, 1.775, 0.015], [x * 0.75, 1.75, -0.09]],
            0.0024,
            6,
          );
        }
      });
    }
    if (config.hair === "bob" || config.hair === "long") {
      const length = config.hair === "long" ? 0.42 : 0.22;
      paint(get("hair"), shade(hair, 0.92), (positions, indices) => {
        for (const side of [-1, 1]) {
          addLoft(
            positions,
            indices,
            [[1.47 - length, 0.035, 0.055], [1.53 - length * 0.45, 0.055, 0.09], [1.65, 0.055, 0.095], [1.72, 0.03, 0.065]],
            side * headRx * 0.72,
            -0.005,
          );
        }
      });
    }
    if (config.hair === "bun") {
      paint(get("hair"), hair, (positions, indices) => {
        addEllipsoid(positions, indices, [0, 1.77, -0.13], [0.09, 0.09, 0.085], 28, 18);
      });
    }
    if (config.hair === "curly") {
      paint(get("hair"), shade(hair, 1.05), (positions, indices) => {
        for (let index = 0; index < 17; index += 1) {
          const angle = (index / 17) * Math.PI * 2;
          addEllipsoid(
            positions,
            indices,
            [Math.cos(angle) * headRx * 0.84, 1.66 + Math.sin(index * 2.3) * 0.018, Math.sin(angle) * headRz * 0.75],
            [0.047, 0.05, 0.046],
            20,
            14,
          );
        }
      });
    }
    if (config.hair === "mohawk") {
      paint(get("hair"), hair, (positions, indices) => {
        addLoft(positions, indices, [[1.66, 0.025, 0.035], [1.72, 0.038, 0.045], [1.81, 0.025, 0.03]], 0, 0);
      });
    }
  }

  if (config.facialHair === "mustache" || config.facialHair === "beard") {
    paint(get("face"), hair, (positions, indices) => {
      addEllipsoid(positions, indices, [0, 1.391, 0.176], [0.056, 0.021, 0.02], 28, 16);
    });
  }
  if (config.facialHair === "beard" || config.facialHair === "stubble") {
    paint(get("face"), shade(hair, config.facialHair === "stubble" ? 1.15 : 0.96), (positions, indices) => {
      addEllipsoid(
        positions,
        indices,
        [0, 1.316, 0.12],
        config.facialHair === "beard" ? [0.13, 0.075, 0.09] : [0.1, 0.045, 0.06],
        32,
        20,
      );
    });
  }

  if (config.glasses !== "none") {
    paint(get("accessory"), [0.09, 0.1, 0.13], (positions, indices) => {
      const width = config.glasses === "rect" ? 0.052 : 0.048;
      const height = config.glasses === "sun" ? 0.035 : 0.03;
      for (const side of [-1, 1]) {
        const points: Point3[] = [];
        for (let step = 0; step <= 16; step += 1) {
          const angle = (step / 16) * Math.PI * 2;
          points.push([
            side * 0.071 + Math.cos(angle) * width,
            1.56 + Math.sin(angle) * height,
            0.189,
          ]);
        }
        addTube(positions, indices, points, 0.0045, 8);
      }
      addTube(positions, indices, [[-0.024, 1.56, 0.189], [0, 1.568, 0.195], [0.024, 1.56, 0.189]], 0.004);
      addTube(positions, indices, [[-0.116, 1.56, 0.14], [-0.15, 1.55, 0.04]], 0.004);
      addTube(positions, indices, [[0.116, 1.56, 0.14], [0.15, 1.55, 0.04]], 0.004);
    });
  }
  if (config.accessory === "cap") {
    paint(get("accessory"), accent, (positions, indices) => {
      addEllipsoid(positions, indices, [0, 1.69, -0.015], [headRx * 1.12, 0.055, headRz * 1.08], 40, 22);
      addEllipsoid(positions, indices, [0, 1.665, 0.105], [0.13, 0.018, 0.09], 32, 18);
    });
  }
  if (config.accessory === "headphones") {
    paint(get("accessory"), [0.12, 0.13, 0.17], (positions, indices) => {
      addTube(positions, indices, [[-0.19, 1.58, 0], [-0.16, 1.72, -0.02], [0, 1.77, -0.03], [0.16, 1.72, -0.02], [0.19, 1.58, 0]], 0.012);
      addEllipsoid(positions, indices, [-0.188, 1.51, 0], [0.034, 0.064, 0.041], 24, 16);
      addEllipsoid(positions, indices, [0.188, 1.51, 0], [0.034, 0.064, 0.041], 24, 16);
    });
  }
  if (config.accessory === "earrings") {
    paint(get("accessory"), accent, (positions, indices) => {
      addEllipsoid(positions, indices, [-headRx - 0.025, 1.43, 0.01], [0.013, 0.024, 0.014], 18, 12);
      addEllipsoid(positions, indices, [headRx + 0.025, 1.43, 0.01], [0.013, 0.024, 0.014], 18, 12);
    });
  }

  const meshes = [...groups.values()].map(finishBucket).filter((mesh): mesh is AvatarMesh => Boolean(mesh));
  const triangles = meshes.reduce((sum, mesh) => sum + mesh.indices.length / 3, 0);
  const vertices = meshes.reduce((sum, mesh) => sum + mesh.positions.length / 3, 0);
  return {
    meshes,
    pivots: {
      head: [0, 1.52, 0],
      mouth: [0, 1.355, 0.183],
      armL: [-shoulderX, 1.32, 0],
      armR: [shoulderX, 1.32, 0],
      legL: [-0.085, 0.83, 0],
      legR: [0.085, 0.83, 0],
    },
    stats: { triangles, vertices, drawCalls: meshes.length },
  };
}
