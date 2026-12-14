// Coordinates are in the same portrait-space units as the figure and camera.
// The two silhouettes leave a gap around the face and an opening for the moon.
export function addSakura(THREE, scene) {
  const { Vector3: V, Color, Quaternion, Matrix4, MathUtils: M } = THREE;
  let seed = 0x5fa164;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const between = (a, b) => M.lerp(a, b, random());
  const tau = 2 * Math.PI;
  const front = new V(0, 0, 1);
  const light = new V(0.63, 0.75, 0.2).normalize();
  const group = new THREE.Group();
  group.name = 'Sakura';
  scene.add(group);

  // Bake moonlit facets into the vertices to keep the painterly colours stable
  // through camera moves. Only the breeze depends on the current sample time.
  const clock = { value: 0 };
  const material = new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide, vertexColors: true, toneMapped: false,
  });
  material.onBeforeCompile = shader => {
    shader.uniforms.sakuraTime = clock;
    // Deform in grove space, after instancing but before the camera transform.
    // The stem and the blossom at its tip sample the same displacement field.
    const project = THREE.ShaderChunk.project_vertex.replace('mvPosition = modelViewMatrix', `
      vec3 p = mvPosition.xyz;
      float sweep = sakuraTime * 2.1 - p.x * 0.006 + p.z * 0.003;
      float flex = smoothstep(-320.0, 445.0, p.y);
      float flutter = sin(1.8 * sweep + p.y * 0.019);
      mvPosition.xyz += flex * vec3(6.2 * sin(sweep) + 1.2 * flutter,
                                    3.7 * cos(sweep) + 1.6 * flutter,
                                    2.8 * sin(sweep + p.y * 0.012));
      mvPosition = modelViewMatrix`);
    shader.vertexShader = 'uniform float sakuraTime;\n' +
      shader.vertexShader.replace('#include <project_vertex>', project);
  };

  function surface() {
    const positions = [], colours = [], indices = [];
    return {
      indices,
      point(p, c) {
        positions.push(p.x, p.y, p.z);
        colours.push(c.r, c.g, c.b);
        return positions.length / 3 - 1;
      },
      finish() {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
        g.setIndex(indices);
        g.computeBoundingSphere();
        return g;
      },
    };
  }

  // Curled, cleft petals with a deep rose throat and ivory tips. A simplified
  // corolla is used for the smaller blooms behind the front boughs.
  function flower(detailed) {
    const g = surface();
    for (let j = 0; j < 5; j++) {
      const a = j * tau / 5, ux = Math.sin(a), uy = Math.cos(a);
      const petal = (x, y, z, hex) => g.point(
        new V(x * uy + y * ux, y * uy - x * ux, z + 0.044 * Math.sin(j)), new Color(hex));
      const base = petal(0, 0, 0, 0xf2448d);
      const middle = petal(0, 0.54, 0.06, 0xffd4ef);
      const ring = [
        petal(-0.31, 0.42, 0.13, 0xed87bf), petal(-0.43, 0.74, 0.23, 0xffcdea),
        petal(-0.26, 0.98, 0.31, 0xfff7ff), petal(-0.115, 1, 0.29, 0xffffff),
        petal(0, 0.84, 0.23, 0xffdfed), petal(0.09, 1, 0.28, 0xfffbf2),
        petal(0.28, 0.966, 0.32, 0xffffff), petal(0.43, 0.73, 0.26, 0xffe5f8),
        petal(0.3, 0.43, 0.15, 0xffa8cf),
      ];
      const outline = detailed ? ring : [ring[1], ring[2], ring[4], ring[6], ring[7]];
      outline.push(base);
      for (let i = 0; i < outline.length; i++)
        g.indices.push(middle, outline[i], outline[(i + 1) % outline.length]);
      if (detailed) {
        const x = 0.08 * Math.cos(j), y = 0.29 + 0.05 * Math.sin(j * 3);
        g.indices.push(petal(-0.031, 0, 0.07, 0xff8597), petal(0.031, 0, 0.07, 0xff8597),
          petal(x, y, 0.25, 0xfff2ac));
        g.indices.push(petal(x - 0.055, y - 0.028, 0.25, 0xffbf5b),
          petal(x, y + 0.061, 0.26, 0xffffcf), petal(x + 0.061, y - 0.034, 0.25, 0xffe294));
      }
    }
    return g.finish();
  }

  const tree = surface();
  const blooms = [[], []];
  const dark = new Color(0x161733), violet = new Color(0x483766), rim = new Color(0xe4acde);
  // Sweep a fluted cross section along each tapered bough. Parallel transport
  // avoids a twist where a branch changes from rising to drooping.
  function bough(nodes) {
    const path = new THREE.CatmullRomCurve3(nodes.map(([x, y, z]) => new V(x, y, z)));
    const radius = nodes[0][3];
    const n = radius > 40 ? 20 : radius > 8 ? 9 : 5;
    const steps = (nodes.length - 1) * (radius > 12 ? 5 : 2);
    const furrows = Array.from({ length: n }, () => between(0.82, 1.1));
    let axis = front.clone(), last = 0;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, k = t * (nodes.length - 1), segment = Math.min(nodes.length - 2, Math.floor(k));
      const p = path.getPoint(t), along = path.getTangent(t);
      const width = M.lerp(nodes[segment][3], nodes[segment + 1][3], k - segment);
      axis.addScaledVector(along, -axis.dot(along)).normalize();
      const side = new V().crossVectors(axis, along);
      let first;
      for (let j = 0; j < n; j++) {
        const a = tau * j / n + 0.25 * Math.sin(t * 4.8);
        const normal = axis.clone().multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a));
        const r = width * (furrows[j] + 0.046 * Math.sin(t * 22 + j));
        const incidence = Math.max(0, normal.dot(light));
        const grazing = (1 - Math.abs(normal.z)) ** 3 * Math.max(0, normal.y + normal.x * 0.65);
        const tint = dark.clone().lerp(violet, incidence)
          .lerp(rim, 0.65 * Math.pow(incidence, 5) + 0.35 * grazing).multiplyScalar(furrows[j] ** 3);
        const index = tree.point(p.clone().addScaledVector(normal, r), tint);
        if (j === 0) first = index;
        if (i > 0) {
          const next = (j + 1) % n;
          tree.indices.push(last + j, first + j, last + next, last + next, first + j, first + next);
        }
      }
      last = first;
    }
    return path;
  }

  function bud(origin, tip) {
    const stem = tip.clone().sub(origin).normalize();
    const side = new V().crossVectors(stem, front).normalize().multiplyScalar(between(2, 4));
    const back = new V().crossVectors(stem, side);
    const base = tree.point(origin, new Color(0x79366a));
    const end = tree.point(tip, new Color(0xffc6da));
    const p = origin.clone().lerp(tip, 0.68);
    const ring = [side, back, side.clone().negate(), back.clone().negate()].map((v, i) =>
      tree.point(p.clone().add(v), new Color(i < 2 ? 0xda699c : 0xa84485)));
    for (let i = 0; i < 4; i++) {
      const a = ring[i], b = ring[(i + 1) % 4];
      tree.indices.push(base, a, b, end, b, a);
    }
  }

  // Short tapered pedicels support the outer flowers even in profile.
  const calyx = new Color(0x8d4c78), twig = new Color(0x45264f);
  function pedicel(origin, end) {
    const side = new V().subVectors(end, origin).cross(front).normalize();
    const a = tree.point(origin.clone().addScaledVector(side, -0.85), twig);
    const b = tree.point(origin.clone().addScaledVector(side, 0.85), twig);
    const c = tree.point(end.clone().addScaledVector(side, -0.46), calyx);
    const d = tree.point(end.clone().addScaledVector(side, 0.46), calyx);
    tree.indices.push(a, b, c, c, b, d);
  }

  // A spray has a dim violet underside and brighter flowers facing the sky.
  function spray(centre, size, far) {
    const count = Math.round(between(8, 17));
    const scale = between(0.79, 1.18) * size;
    const phase = random() * tau;
    const value = between(-0.18, 0.15) + (far ? -0.2 : 0);
    for (let j = 0; j < count; j++) {
      const angle = j * 2.39996 + phase, r = Math.sqrt((j + 0.5) / count);
      const offset = new V(1.23 * Math.cos(angle) * r, 0.87 * Math.sin(angle) * r, between(-0.55, 0.78));
      const pos = centre.clone().addScaledVector(offset, 34 * scale);
      pedicel(centre, pos);
      const radius = between(10, 21) * scale;
      const exposure = M.clamp(value + 0.4 + offset.y * 0.43 + offset.z * 0.21 + between(-0.27, 0.29), 0, 1);
      const colour = new Color(0x6e64ab).lerp(new Color(0xefbeee), Math.min(1, exposure * 1.55))
        .lerp(new Color(0xfffaef), Math.max(0, (exposure - 0.63) / 0.37));
      const normal = offset.clone().add(new V(between(-0.45, 0.45), between(-0.4, 0.4), 1)).normalize();
      const orientation = new Quaternion().setFromUnitVectors(front, normal)
        .multiply(new Quaternion().setFromAxisAngle(front, random() * tau));
      const transform = new Matrix4().compose(pos, orientation, new V(radius, radius, radius));
      blooms[Number(!far && radius > 13)].push({ transform, colour });
    }
    for (let j = 0; j < 3; j++) {
      const direction = new V(between(-1, 1), between(-1, 1), random()).normalize();
      const p = centre.clone().addScaledVector(direction, 23 * scale);
      pedicel(centre, p);
      bud(p, p.clone().addScaledVector(direction, 17 * scale));
    }
  }

  function flowering(nodes, scale = 1, far = false) {
    const path = bough(nodes);
    const count = Math.ceil(path.getLength() / (43 * scale));
    for (let i = 1; i <= count; i++) {
      const t = i / count;
      const stem = path.getPointAt(t);
      const spread = scale * between(31, 91) * (1 - 0.54 * t);
      const d = new V(between(-0.6, 0.75), (i % 2 ? -1 : 1) * between(0.53, 1.2), between(-1, 1));
      d.addScaledVector(path.getTangentAt(t), 0.7).multiplyScalar(spread);
      const joint = stem.clone().addScaledVector(d, 0.46);
      joint.y += 9 * scale;
      const tip = stem.clone().add(d);
      tip.y = Math.min(tip.y, 584 - 49 * scale);
      joint.y = Math.min(joint.y, 584 - 42 * scale);
      if (!far) tip.x = Math.min(tip.x, -250 - 57 * scale);
      bough([[...stem, 3.1 * scale], [...joint, 2.1 * scale], [...tip, 0.6 * scale]]);
      if (i % 3 !== 0) spray(joint, scale * 0.85, far);
      spray(tip, scale, far);
    }
  }

  bough([[-1050,-485,-245,129],[-1006,-345,-225,105],[-1010,-209,-247,92],
    [-943,-75,-223,76],[-906,72,-248,59],[-832,154,-228,47],[-784,282,-212,37],
    [-710,329,-219,27],[-616,354,-240,19],[-510,421,-241,6]]);
  flowering([[-896,86,-242,39],[-1001,194,-289,27],[-1026,325,-308,21],
    [-972,441,-321,11],[-840,522,-356,1]], 1.21);
  flowering([[-786,271,-217,25],[-820,378,-181,17],[-741,451,-213,12],
    [-697,505,-200,8],[-513,529,-225,1]], 1.21);
  flowering([[-680,339,-230,21],[-587,369,-247,14],[-507,423,-232,10],
    [-420,405,-252,6],[-353,375,-237,4],[-295,367,-236,0.8]], 0.84);
  flowering([[-586,370,-245,12],[-528,456,-283,8],[-407,516,-300,6],
    [-313,507,-282,1]], 1.1);
  flowering([[-841,147,-232,26],[-735,196,-154,19],[-631,191,-109,11],
    [-532,246,-138,7],[-449,216,-121,1]], 1.04);
  flowering([[-748,193,-158,12],[-697,120,-100,8],[-593,72,-97,5],
    [-552,13,-75,1]], 0.94);
  flowering([[-968,-119,-233,37],[-928,-18,-98,24],[-832,9,9,15],
    [-746,85,77,7],[-647,67,116,1]], 1.23);
  flowering([[-839,8,4,12],[-778,-64,53,8],[-714,-91,98,5],[-686,-186,107,1]], 1.34);

  flowering([[1510,55,-581,47],[1414,188,-559,28],[1302,258,-527,20],
    [1242,393,-548,12],[1116,453,-546,8],[1005,442,-551,1]], 1.24, true);
  flowering([[1281,314,-537,14],[1124,421,-587,9],[1007,509,-567,6],
    [855,516,-546,1]], 1.07, true);
  flowering([[1390,204,-551,16],[1282,179,-517,10],[1221,121,-519,5],
    [1156,99,-506,1]], 1.14, true);

  // A few exposed tips interrupt the rounded canopy with longer, fine strokes.
  function pendant(nodes) {
    const path = bough(nodes);
    for (const t of [0.35, 0.57, 0.82, 1]) {
      const p = path.getPointAt(t);
      const q = p.clone().add(new V(between(-28, 33), between(-29, -7), between(0, 21)));
      bough([[...p, 1.45], [...q, 0.4]]);
      if (t === 0.57 || t === 1) spray(q, between(0.46, 0.69), p.z < -400);
      else bud(q, q.clone().add(new V(6, -12, 3)));
    }
  }
  pendant([[-534,244,-138,5],[-493,197,-88,4],[-416,180,-68,2.6],[-398,130,-42,0.65]]);
  pendant([[-727,181,-137,6],[-635,137,-122,4],[-547,130,-101,2],[-510,83,-86,0.65]]);
  pendant([[-746,83,77,6],[-691,5,95,4],[-620,-35,116,2.4],[-594,-114,112,0.8]]);
  pendant([[-714,-92,99,4.8],[-688,-168,87,3.1],[-611,-227,105,1.8],[-615,-266,105,0.65]]);
  pendant([[1305,254,-531,5],[1200,267,-478,3.8],[1153,225,-466,2],[1117,193,-458,0.62]]);

  const wood = new THREE.Mesh(tree.finish(), material);
  wood.geometry.boundingSphere.radius += 10;
  wood.name = 'Indigo bark and rosebuds';
  group.add(wood);
  for (const [level, instances] of blooms.entries()) {
    const flowers = new THREE.InstancedMesh(flower(level === 1), material, instances.length);
    flowers.name = level ? 'Cupped cherry blossoms' : 'Distant cherry blossoms';
    instances.forEach(({ transform, colour }, index) => {
      flowers.setMatrixAt(index, transform);
      flowers.setColorAt(index, colour);
    });
    flowers.computeBoundingSphere();
    flowers.boundingSphere.radius += 10;
    group.add(flowers);
  }
  return seconds => { clock.value = seconds; };
}
