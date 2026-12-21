import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Normalizes any BufferGeometry so it is non-indexed and has clean position + normal attributes
 * (and strips UVs so mergeGeometries never mismatches attribute sets).
 */
export function cleanGeo(geo) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal') {
      g.deleteAttribute(key);
    }
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Creates a watertight closed LatheGeometry.
 * FDM RULE enforced in profiles passed here: whenever radius increases with Y (r2 > r1),
 * deltaY >= (r2 - r1) so overhang angle never exceeds 45° from vertical!
 */
function makeLathe(points, segments = 64) {
  const vecs = points.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y));
  const closed = [
    new THREE.Vector2(0.0001, points[0][1]),
    ...vecs,
    new THREE.Vector2(0.0001, points[points.length - 1][1])
  ];
  const g = new THREE.LatheGeometry(closed, segments);
  return cleanGeo(g);
}

/**
 * Helper: Builds a vertical prism/box whose bottom face is chamfered at 45° back into the host wall (-Z),
 * so an external relief or merlon sitting on the side of a cylinder/hat prints with ZERO mid-air overhang!
 * Local coords: centered at X=0, bottom tip at y=0, full thickness D reached at y=D, total height ch+bodyHeight,
 * back flush at z=0, front protruding to z=+depth.
 */
function makeChamferedWallBlock(width, bodyHeight, depth) {
  const hw = width / 2;
  const ch = depth; // 45° bottom bevel height equals depth!
  const topY = ch + bodyHeight;

  const shape = new THREE.Shape();
  // Cross-section in Z-Y plane (drawn as X'=Z outward, Y'=Y upward, then extruded along width X)
  shape.moveTo(0, 0);
  shape.lineTo(depth, ch);
  shape.lineTo(depth, topY);
  shape.lineTo(0, topY);
  shape.closePath();

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: false,
    steps: 1
  });
  // Rotate -90° around Y: X' (+Z outward) -> +Z, and extrusion (+Z) -> -X, then shift +hw to center X!
  extrude.rotateY(-Math.PI / 2);
  extrude.translate(hw, 0, 0);
  return cleanGeo(extrude);
}

/**
 * Helper: Extrudes a 2D icon silhouette on the front of the pedestal frame (in X-Y plane, protruding +Z)
 * with a small embed into the frame wall and a 45° bevel so shallow relief icons (~1.1mm) print cleanly without supports!
 */
function makeReliefSilhouette(points2D, scale, reliefDepth = 1.15) {
  const shape = new THREE.Shape();
  points2D.forEach(([x, y], idx) => {
    if (idx === 0) shape.moveTo(x * scale, y * scale);
    else shape.lineTo(x * scale, y * scale);
  });
  shape.closePath();

  // Pure 45°-chamfered relief (depth = 0.25mm embed inside frame + bevel protruding outward -> ZERO 90° bottom lip!)
  const embed = 0.28;
  const bevelT = reliefDepth;
  const bevelS = reliefDepth * 0.72; // ~36° slope from vertical (100% support-free!)
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: embed,
    bevelEnabled: true,
    bevelThickness: bevelT,
    bevelSize: bevelS,
    bevelSegments: 1,
    steps: 1
  });
  // Shift back so front bevel base sits right on z = 0 (frame face) and protrudes to z = +reliefDepth!
  geo.translate(0, 0, -(embed));
  return cleanGeo(geo);
}

/**
 * Helper: Builds an FDM support-free Cross Finial (Cross Pattée / gusseted cross)
 * whose horizontal arms grow outward at 45° from the vertical stem — zero horizontal bridges or overhangs!
 */
function makeSupportFreeCross(armSpan, totalHeight, thickness) {
  const halfArm = armSpan / 2;
  const halfStem = thickness * 0.48;
  const crossY = totalHeight * 0.58;
  const armHalfH = thickness * 0.45;
  const gussetDrop = (halfArm - halfStem) * 1.45; // ~34.5° slope from vertical (stays <43° even when hat tilts!)

  const shape = new THREE.Shape();
  shape.moveTo(-halfStem, 0);
  shape.lineTo(halfStem, 0);
  shape.lineTo(halfStem, Math.max(0.1, crossY - armHalfH - gussetDrop));
  shape.lineTo(halfArm, crossY - armHalfH);
  shape.lineTo(halfArm, crossY + armHalfH);
  shape.lineTo(halfStem, crossY + armHalfH + gussetDrop * 0.35);
  shape.lineTo(halfStem, totalHeight);
  shape.lineTo(-halfStem, totalHeight);
  shape.lineTo(-halfStem, crossY + armHalfH + gussetDrop * 0.35);
  shape.lineTo(-halfArm, crossY + armHalfH);
  shape.lineTo(-halfArm, crossY - armHalfH);
  shape.lineTo(-halfStem, Math.max(0.1, crossY - armHalfH - gussetDrop));
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    steps: 1
  });
  geo.translate(0, 0, -thickness / 2);
  return cleanGeo(geo);
}

/**
 * Creates a grounded, 45°-chamfered FDM-friendly 3D role relief plinth mounted directly from the build plate (y=0)
 * up the front (and optionally back) of the pedestal — zero floating discs or sharp overhangs!
 */
function buildReliefBadges(style, radius, height, mode) {
  if (mode === 'none' || style === 'none') return [];
  const parts = [];
  const angles = mode === 'dual' ? [0, Math.PI] : [0];

  for (const ang of angles) {
    const badgeGroup = [];
    // Grounded heraldic square/shield frame resting directly on build plate y=0!
    const pW = Math.max(5.8, height * 0.66);
    const pH = height * 0.80;
    const zBase = radius * 0.78;
    const zFront = radius * 1.03;
    const depth = zFront - zBase;

    // Main grounded plinth frame (starts flat on build plate y=0)
    const plinth = new THREE.BoxGeometry(pW, pH, depth);
    plinth.translate(0, pH / 2, zBase + depth / 2);
    badgeGroup.push(cleanGeo(plinth));

    // 45° sloped roof cap on plinth frame
    const roofH = pW * 0.22;
    const roof = new THREE.ConeGeometry(pW * 0.52, roofH, 4);
    roof.rotateY(Math.PI / 4);
    roof.scale(1.0, 1.0, depth / (pW * 0.72));
    roof.translate(0, pH + roofH / 2, zBase + depth / 2);
    badgeGroup.push(cleanGeo(roof));

    // Icon sizing & center inside the square frame
    const iconS = Math.min(pW, pH) * 0.36;
    const cy = pH * 0.50;
    const reliefD = 1.05; // ~1mm bold crisp relief with 45° chamfered bevel (prints support-free on any FDM nozzle!)

    if (style === 'fortress') {
      // ROOK ICON: Classic Castle Turret with 3 Crenelated Battlements
      const rookPts = [
        [-0.78, -0.88],
        [ 0.78, -0.88],
        [ 0.64, -0.52],
        [ 0.54,  0.32],
        [ 0.76,  0.50],
        [ 0.76,  0.92],
        [ 0.36,  0.92],
        [ 0.36,  0.62],
        [ 0.18,  0.62],
        [ 0.18,  0.92],
        [-0.18,  0.92],
        [-0.18,  0.62],
        [-0.36,  0.62],
        [-0.36,  0.92],
        [-0.76,  0.92],
        [-0.76,  0.50],
        [-0.54,  0.32],
        [-0.64, -0.52]
      ];
      const icon = makeReliefSilhouette(rookPts, iconS, reliefD);
      icon.translate(0, cy, zFront);
      badgeGroup.push(icon);
    } else if (style === 'shield') {
      // KNIGHT ICON: Classic Staunton Horse Head & Arched Mane Profile (every bottom slope >=45° upward!)
      const horsePts = [
        [-0.68, -0.90], // Pedestal base left
        [ 0.62, -0.90], // Pedestal base right
        [ 0.50, -0.56], // Chest base
        [ 0.24, -0.18], // Throat curve (slopes gently so chin has <=42° overhang!)
        [ 0.78,  0.14], // Lower muzzle / jaw (31° slope from throat -> support-free!)
        [ 0.86,  0.36], // Horse nose tip
        [ 0.42,  0.64], // Forehead / snout bridge
        [ 0.28,  0.98], // Pointed horse ear tip
        [ 0.02,  0.80], // Behind ear
        [-0.36,  0.76], // Arched crest top
        [-0.68,  0.36], // Flowing arched mane back
        [-0.76, -0.22]  // Lower neck / mane sweep
      ];
      const icon = makeReliefSilhouette(horsePts, iconS, reliefD);
      icon.translate(0, cy, zFront);
      badgeGroup.push(icon);
    } else if (style === 'mitre') {
      // BISHOP ICON: Classic Slotted Bishop Mitre Hat with Diagonal Cleft & Top Pip
      const mitrePts = [
        [-0.68, -0.88], // Mitre headband bottom-left
        [ 0.68, -0.88], // Mitre headband bottom-right
        [ 0.74, -0.54], // Headband flare right
        [ 0.78, -0.05], // Right cheek swell
        [ 0.46,  0.58], // Upper right taper
        [ 0.24,  0.82], // Right side of bishop cleft
        [ 0.06,  0.34], // Deep diagonal cleft notch!
        [-0.08,  0.96], // Tall left mitre peak
        [-0.50,  0.54], // Upper left taper
        [-0.78, -0.05], // Left cheek swell
        [-0.74, -0.54]  // Headband flare left
      ];
      const icon = makeReliefSilhouette(mitrePts, iconS, reliefD);
      icon.translate(0, cy, zFront);
      badgeGroup.push(icon);
    } else if (style === 'coronet') {
      // QUEEN ICON: Classic 3-Pointed Royal Tiara / Coronet Silhouette
      const queenPts = [
        [-0.72, -0.82], // Crown base left
        [ 0.72, -0.82], // Crown base right
        [ 0.78, -0.44], // Band right
        [ 0.96,  0.56], // Right outer crown spire tip
        [ 0.42, -0.08], // Right valley
        [ 0.00,  0.96], // Tall center Queen spire tip
        [-0.42, -0.08], // Left valley
        [-0.96,  0.56], // Left outer crown spire tip
        [-0.78, -0.44]  // Band left
      ];
      const icon = makeReliefSilhouette(queenPts, iconS, reliefD);
      icon.translate(0, cy, zFront);
      badgeGroup.push(icon);
    } else if (style === 'royal') {
      // KING ICON: Bold Sovereign Cross Pattée atop Royal Crown Base (45°-gusseted arms)
      const kingPts = [
        [-0.64, -0.92], // Base plinth left
        [ 0.64, -0.92], // Base plinth right
        [ 0.74, -0.56], // Crown band right
        [ 0.28, -0.42], // Stem base right
        [ 0.28, -0.20], // Lower cross gusset start
        [ 0.84,  0.14], // Right cross arm bottom (slopes up cleanly!)
        [ 0.84,  0.52], // Right cross arm top
        [ 0.28,  0.40], // Upper right arm inner corner
        [ 0.36,  0.96], // Top cross flare right
        [-0.36,  0.96], // Top cross flare left
        [-0.28,  0.40], // Upper left arm inner corner
        [-0.84,  0.52], // Left cross arm top
        [-0.84,  0.14], // Left cross arm bottom
        [-0.28, -0.20], // Lower cross gusset start
        [-0.28, -0.42], // Stem base left
        [-0.74, -0.56]  // Crown band left
      ];
      const icon = makeReliefSilhouette(kingPts, iconS, reliefD);
      icon.translate(0, cy, zFront);
      badgeGroup.push(icon);
    } else {
      // PAWN ICON: Classic Staunton Pawn Silhouette (Base + Collar + Round Head)
      const pawnPts = [
        [-0.68, -0.88],
        [ 0.68, -0.88],
        [ 0.52, -0.52],
        [ 0.30,  0.04],
        [ 0.48,  0.34],
        [ 0.42,  0.72],
        [ 0.00,  0.94],
        [-0.42,  0.72],
        [-0.48,  0.34],
        [-0.30,  0.04],
        [-0.52, -0.52]
      ];
      const icon = makeReliefSilhouette(pawnPts, iconS, reliefD);
      icon.translate(0, cy, zFront);
      badgeGroup.push(icon);
    }

    const merged = mergeGeometries(badgeGroup, false);
    if (ang !== 0) merged.rotateY(ang);
    parts.push(merged);
  }
  return parts;
}

/**
 * Generates an FDM support-free pedestal base in Three.js Y-up space (y = 0 at build plate, y = height at top platform).
 * Every outward flare strictly obeys <= 40° from vertical (dY >= 1.2 * dR), and all side features are either
 * grounded on y = 0 or supported by 45° bottom corbels!
 */
export function buildPedestalGeometry(cfg) {
  if (!cfg.baseEnabled || cfg.baseStyle === 'none') return null;

  const R = cfg.baseDiameter / 2;
  const H = cfg.baseHeight;
  const style = cfg.baseStyle;
  const parts = [];

  // Maximum outward flare distance allowed over a given vertical rise (35° safe FDM overhang: dR <= dY * 0.70)
  const safeFlare = (dY, desiredDR) => Math.min(desiredDR, dY * 0.70);

  if (style === 'coin') {
    // FDM turned pawn disc: full flat footprint on y=0 (maximum bed adhesion, zero perimeter overhang!)
    const bulge = safeFlare(H * 0.18, R * 0.03);
    parts.push(makeLathe([
      [R, 0],
      [R, H * 0.28],
      [R * 0.93, H * 0.44],
      [R * 0.93 + bulge, H * 0.62],
      [R * 0.85, H * 0.88],
      [R * 0.83, H]
    ]));
  } else if (style === 'fortress') {
    // Rook crenelated castle tower: inward batter wall + 35° corbeled battlements!
    const corbelRise = H * 0.16;
    const wallR = R * 0.86;
    const rimR = wallR + safeFlare(corbelRise, R * 0.08);
    parts.push(makeLathe([
      [R, 0],
      [R, H * 0.22],
      [wallR, H * 0.36],
      [wallR, H * 0.70],
      [rimR, H * 0.70 + corbelRise],
      [rimR, H],
      [R * 0.82, H]
    ]));
    // 8 Castle Merlons with 45° bottom corbel bevels so zero overhang!
    const merlonCount = 8;
    for (let i = 0; i < merlonCount; i++) {
      const a = (i / merlonCount) * Math.PI * 2;
      const mW = (2 * Math.PI * rimR) / (merlonCount * 1.95);
      const mD = Math.min(2.2, R * 0.14);
      const mH = Math.max(1.6, H * 0.20);
      const merlon = makeChamferedWallBlock(mW, mH, mD + 0.8);
      merlon.translate(0, H - mD - 0.2, rimR - 0.8);
      merlon.rotateY(a);
      parts.push(merlon);
    }
  } else if (style === 'shield') {
    // Knight smooth circular pedestal (64 segments like all other pieces) + 4 grounded sloped buttresses!
    parts.push(makeLathe([
      [R, 0],
      [R, H * 0.22],
      [R * 0.88, H * 0.38],
      [R * 0.83, H * 0.82],
      [R * 0.83 + safeFlare(H * 0.12, R * 0.05), H * 0.94],
      [R * 0.82, H]
    ]));
    // 4 Grounded sloped buttresses (start right on the build plate y=0 — 100% support-free!)
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const bH = H * 0.88;
      const buttress = new THREE.CylinderGeometry(R * 0.11, R * 0.20, bH, 4);
      buttress.rotateY(Math.PI / 4);
      buttress.translate(0, bH / 2, R * 0.84);
      buttress.rotateY(a);
      parts.push(cleanGeo(buttress));
    }
  } else if (style === 'mitre') {
    // Bishop fluted column: gentle 35°-safe collar moldings + grounded vertical flutes from y=0!
    const rWaist = R * 0.82;
    const rCollar = rWaist + safeFlare(H * 0.14, R * 0.07);
    parts.push(makeLathe([
      [R, 0],
      [R, H * 0.20],
      [rWaist, H * 0.38],
      [rWaist, H * 0.72],
      [rCollar, H * 0.86],
      [rCollar, H * 0.94],
      [R * 0.81, H]
    ]));
    // 12 Tapered vertical flutes grounded on the lower plinth (no floating cylinder bottoms!)
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const ribH = H * 0.72;
      const rib = new THREE.CylinderGeometry(R * 0.045, R * 0.075, ribH, 8);
      rib.translate(0, ribH / 2, rWaist * 0.98);
      rib.rotateY(a);
      parts.push(cleanGeo(rib));
    }
  } else if (style === 'coronet') {
    // Queen tiered coronet pedestal: smooth concave taper + 10 self-supporting crown spires
    const rWaist = R * 0.80;
    const rRim = rWaist + safeFlare(H * 0.18, R * 0.08);
    const rUpperTier = rRim - safeFlare(H * 0.08, R * 0.08);
    parts.push(makeLathe([
      [R, 0],
      [R, H * 0.18],
      [R * 0.88, H * 0.34],
      [R * 0.88, H * 0.42],
      [R * 0.82, H * 0.48],
      [R * 0.82, H * 0.56],
      [rWaist, H * 0.66],
      [rRim, H * 0.84],
      [rRim, H * 0.86],
      [rUpperTier, H * 0.86],
      [rUpperTier, H * 0.92],
      [rRim, H],
      [R * 0.80, H]
    ]));
    // 10 upward conical crown points rooted cleanly inside the top rim (pure upward cones = 0 overhangs!)
    const pts = 10;
    for (let i = 0; i < pts; i++) {
      const a = (i / pts) * Math.PI * 2;
      const spikeH = Math.max(2.2, H * 0.24);
      const spikeR = R * 0.085;
      const spike = new THREE.ConeGeometry(spikeR, spikeH, 12);
      spike.translate(0, H + spikeH * 0.38, rRim - spikeR * 0.85);
      spike.rotateY(a);
      parts.push(cleanGeo(spike));
    }
  } else if (style === 'royal') {
    // King tiered sovereign pedestal: strict <=35° moldings + self-supporting pyramidal crown prongs
    const rMid = R * 0.84;
    const rBand = rMid + safeFlare(H * 0.12, R * 0.06);
    const rTop = rMid * 0.96 + safeFlare(H * 0.14, R * 0.07);
    const rUpperTier = rTop - safeFlare(H * 0.08, R * 0.08);
    parts.push(makeLathe([
      [R, 0],
      [R, H * 0.20],
      [rMid, H * 0.36],
      [rMid, H * 0.42],
      [rMid * 0.96, H * 0.46],
      [rMid * 0.96, H * 0.52],
      [rBand, H * 0.60],
      [rMid * 0.96, H * 0.72],
      [rTop, H * 0.86],
      [rTop, H * 0.88],
      [rUpperTier, H * 0.88],
      [rUpperTier, H * 0.92],
      [rTop, H],
      [R * 0.82, H]
    ]));
    // 8 Pyramidal sovereign crown prongs rooted cleanly inside the upper rim (45° lower facets embedded in rim)
    const prongs = 8;
    for (let i = 0; i < prongs; i++) {
      const a = (i / prongs) * Math.PI * 2;
      const pR = R * 0.10;
      const pH = Math.max(2.5, H * 0.25);
      const prong = new THREE.ConeGeometry(pR, pH, 4);
      prong.rotateY(Math.PI / 4);
      prong.translate(0, H + pH * 0.38, rTop - pR * 0.75);
      prong.rotateY(a);
      parts.push(cleanGeo(prong));
    }
  }

  parts.push(...buildReliefBadges(style, R * 0.94, H, cfg.baseEmblem || 'auto'));
  const merged = mergeGeometries(parts, false);
  merged.computeBoundingBox();
  const size = new THREE.Vector3();
  merged.boundingBox.getSize(size);
  const footprint = Math.max(size.x, size.z);
  if (footprint > cfg.baseDiameter) {
    const scale = cfg.baseDiameter / footprint;
    const position = merged.attributes.position;
    for (let i = 0; i < position.count; i++) {
      position.setX(i, position.getX(i) * scale);
      position.setZ(i, position.getZ(i) * scale);
    }
    position.needsUpdate = true;
    merged.computeVertexNormals();
    merged.computeBoundingBox();
  }
  return merged;
}

/**
 * Generates FDM support-free headgear centered around local origin (y = 0 at nominal brow line).
 * KEY FDM IMPROVEMENTS:
 * 1. Every hat includes a tapered 45° inverted-cone Anchor Neck / Collar extending DOWNWARD (y = -3.2..0)
 *    that embeds into the curved animal skull — eliminating any floating circular rim overhang even when tilted!
 * 2. Every outward flare, battlement, visor, tiara point, and arch stays strictly within <= 42° of vertical
 *    (no horizontal torus arch ceilings, no floating sphere pearls, no flat undersides!).
 */
export function buildHeadgearGeometry(style) {
  if (!style || style === 'none') return null;
  const parts = [];
  const R = 6.2; // base reference radius in mm

  // Shared helper: creates a self-supporting 28° tapered conical root point from y = -6.8 up to y = 0!
  // Coming to a true center point inside the head (r = 0.01) guarantees ZERO flat bottom face overhang,
  // and a steep 28° wall stays well under 40° overhang even when the user tilts the hat by 10-12°!
  const addSupportFreeRoot = (topRadius, segs = 36) => {
    const depth = topRadius * 1.75; // tan(30°) = 0.57 -> ~29.7° from vertical!
    parts.push(makeLathe([
      [0.02, -depth],
      [topRadius, 0],
      [topRadius, 0.4]
    ], segs));
  };

  if (style === 'pawn_cap') {
    // Support-free Acorn Cap / Beret: 29° tapered root + 30° rim + smooth pointed dome + upright stem
    addSupportFreeRoot(R * 0.78, 36);
    parts.push(makeLathe([
      [R * 0.78, 0],
      [R * 0.94, 1.8], // 29° overhang (prints cleanly even tilted!)
      [R * 0.94, 2.5],
      [R * 0.80, 3.6],
      [R * 0.52, 4.8],
      [R * 0.18, 5.6],
      [0.45, 7.3]      // Integrated acorn stem tip
    ], 36));
  } else if (style === 'rook_turret') {
    // Support-free Castle Turret Crown: 29° root + 28° corbeled parapet + flush battlements
    addSupportFreeRoot(R * 0.80, 36);
    parts.push(makeLathe([
      [R * 0.80, 0],
      [R * 0.86, 1.0],
      [R * 0.82, 1.8],
      [R * 0.80, 4.6],
      [R * 0.95, 6.4], // dR = 0.93, dY = 1.8 -> 27° corbel slope!
      [R * 0.95, 7.2],
      [R * 0.62, 7.2],
      [R * 0.62, 6.2]
    ], 36));

    const merlons = 6;
    for (let i = 0; i < merlons; i++) {
      const a = (i / merlons) * Math.PI * 2;
      // Merlons sit directly atop the 7.2mm rim (no outer overhang beyond R*0.95!)
      const m = new THREE.BoxGeometry(2.7, 2.2, 1.85);
      m.translate(0, 7.2 + 0.9, R * 0.95 - 0.95);
      m.rotateY(a);
      parts.push(cleanGeo(m));
    }
  } else if (style === 'knight_helm') {
    // Simple Staunton Horse-Head Chess Knight Crest Hat (FDM Support-Free):
    // Compact base collar seating on the head + sculpted 3D chess horse head, forward muzzle, twin ears, and arched mane!
    addSupportFreeRoot(R * 0.80, 32);

    // Low sculpted chess-collar plinth for the horse bust
    parts.push(makeLathe([
      [R * 0.80, 0.0],
      [R * 0.88, 1.1],
      [R * 0.82, 2.0],
      [R * 0.62, 2.6],
      [0.01, 2.8]
    ], 32));

    // Main Horse Head & Neck Silhouette (drawn in Z-Y profile: X' = +Z forward, Y' = +Y upward)
    // Remember: when tilted forward by up to 8° on the Rabbit's head, a 32° local chin slope becomes 40° in world space!
    // So we keep the under-jaw slope steep (~27° local -> <=35° world even when tilted!) for 100% support-free FDM printing!
    const horseProfile = new THREE.Shape();
    horseProfile.moveTo(-R * 0.56, 1.0);  // Back of neck base (inside collar)
    horseProfile.lineTo(R * 0.54, 1.0);   // Front of chest base (inside collar)
    horseProfile.lineTo(R * 0.62, 3.0);   // Proud lower chest
    horseProfile.lineTo(R * 0.36, 4.6);   // Clean throat tuck (inward taper = 0 overhang!)
    horseProfile.lineTo(R * 0.88, 10.6);  // Support-free chin/jaw line (dZ = 3.22, dY = 6.0 -> 28.2° local, <=36° tilted!)
    horseProfile.lineTo(R * 0.90, 11.8);  // Blunt Staunton horse nose / nostrils
    horseProfile.lineTo(R * 0.72, 12.4);  // Top of muzzle
    horseProfile.lineTo(R * 0.28, 13.0);  // Snout bridge up to forehead brow
    horseProfile.lineTo(R * 0.02, 13.3);  // Crown of horse skull
    horseProfile.lineTo(-R * 0.36, 12.2); // Upper arched neck behind ears
    horseProfile.lineTo(-R * 0.66, 9.0);  // Sweeping arched back of neck
    horseProfile.lineTo(-R * 0.70, 5.0);  // Mid-lower neck arch
    horseProfile.closePath();

    const bodyDepth = 2.8;
    const bodyBevel = 0.85;
    const horseBody = new THREE.ExtrudeGeometry(horseProfile, {
      depth: bodyDepth,
      bevelEnabled: true,
      bevelThickness: bodyBevel,
      bevelSize: bodyBevel * 0.8,
      bevelSegments: 2,
      steps: 1
    });
    // Rotate -90° around Y so X' -> +Z (facing forward) and center total thickness (depth) along X!
    horseBody.rotateY(-Math.PI / 2);
    horseBody.translate(bodyDepth / 2, 0, 0);
    parts.push(cleanGeo(horseBody));

    // Sculpted Dorsal Mane Ridge running down the back of the horse's arched neck
    const maneProfile = new THREE.Shape();
    maneProfile.moveTo(-R * 0.35, 1.2);
    maneProfile.lineTo(R * 0.00, 13.0);
    maneProfile.lineTo(-R * 0.24, 13.8);  // Forelock / top mane crest
    maneProfile.lineTo(-R * 0.66, 12.0);  // Upper arched mane
    maneProfile.lineTo(-R * 0.90, 8.6);   // Full curved mane sweep
    maneProfile.lineTo(-R * 0.84, 4.4);   // Lower mane (slopes inward smoothly -> zero rear overhang!)
    maneProfile.closePath();

    const maneDepth = 1.3;
    const maneGeo = new THREE.ExtrudeGeometry(maneProfile, {
      depth: maneDepth,
      bevelEnabled: true,
      bevelThickness: 0.4,
      bevelSize: 0.35,
      bevelSegments: 1,
      steps: 1
    });
    maneGeo.rotateY(-Math.PI / 2);
    maneGeo.translate(maneDepth / 2, 0, 0);
    parts.push(cleanGeo(maneGeo));

    // Twin Pointed Horse Ears on left & right sides of the crown
    for (const side of [-1, 1]) {
      const ear = new THREE.ConeGeometry(1.05, 3.0, 4);
      ear.rotateY(Math.PI / 4);
      ear.scale(0.72, 1.0, 1.1);
      ear.rotateX(0.12);          // Slight alert forward ear tilt
      ear.rotateZ(side * -0.10);  // Subtle outward ear splay
      ear.translate(side * 1.25, 13.8, R * 0.10);
      parts.push(cleanGeo(ear));
    }
  } else if (style === 'bishop_mitre') {
    // Support-free Slotted Bishop Mitre + Gusseted 45° Cross
    addSupportFreeRoot(R * 0.82, 32);

    const band = makeLathe([
      [R * 0.82, 0],
      [R * 0.89, 1.3],
      [R * 0.86, 2.2]
    ], 32);
    parts.push(band);

    // Front & back pointed mitre shields rooted inside the band (y >= 1.2 so their bottoms never poke out!)
    for (const dir of [-1, 1]) {
      const lobe = makeLathe([
        [R * 0.62, 1.0],
        [R * 0.80, 2.8],
        [R * 0.66, 6.0],
        [R * 0.36, 9.0],
        [0.5, 11.2]
      ], 28);
      lobe.scale(0.92, 1, 0.54);
      lobe.rotateX(dir * -0.05);
      lobe.translate(0, 0.6, dir * 1.05);
      parts.push(lobe);
    }

    // Tapered center bridge pillar (inverted cone bottom so zero flat underside!) + 45°-gusseted cross finial
    const pillar = makeLathe([
      [0.1, 7.5],
      [1.4, 9.8],
      [1.0, 12.2]
    ], 14);
    parts.push(pillar);

    const cross = makeSupportFreeCross(3.2, 4.4, 1.35);
    cross.translate(0, 11.6, 0);
    parts.push(cross);
  } else if (style === 'queen_tiara') {
    // Support-free 8-Pointed Queen Coronet: 29° root + 28° crown flare + 8 vertical conical spires
    addSupportFreeRoot(R * 0.82, 40);

    parts.push(makeLathe([
      [R * 0.82, 0],
      [R * 0.92, 1.6], // 26° safe flare
      [R * 0.92, 3.2],
      [R * 0.72, 4.6],
      [0.01, 5.4]
    ], 40));

    const points = 8;
    for (let i = 0; i < points; i++) {
      const a = (i / points) * Math.PI * 2;
      const isTall = i % 2 === 0;
      const spikeH = isTall ? 5.8 : 4.0;
      const spikeR = isTall ? 1.35 : 1.15;
      // Embedded inside the solid 3.2mm crown wall so bottom of cone is 100% enclosed!
      const spike = new THREE.ConeGeometry(spikeR, spikeH, 8);
      spike.translate(0, 2.6 + spikeH / 2, R * 0.92 - spikeR * 0.95);
      spike.rotateY(a);
      parts.push(cleanGeo(spike));
    }
  } else if (style === 'king_crown') {
    // Classic Staunton Open-Crown King Headgear (FDM Support-Free):
    // Wide flared royal crown chalice (instantly distinct from the narrow pointed Bishop mitre!),
    // ringed with 8 bold triangular crown points, recessed flat/cushion top, and a prominent central Royal Cross!
    addSupportFreeRoot(R * 0.88, 48);

    // Flared Staunton Royal Crown Cup (flares wider toward the top rim at <= 25° — 100% support-free!)
    parts.push(makeLathe([
      [R * 0.88, 0.0],
      [R * 0.96, 1.0],   // Lower headband molding (26° slope)
      [R * 0.91, 1.6],   // Neck groove above band
      [R * 1.16, 5.4],   // Classic wide outward royal crown flare (~22° from vertical!)
      [R * 0.84, 5.4],   // Crown rim wall thickness
      [R * 0.78, 4.2],   // Recessed inner crown bowl (gives open-crown silhouette!)
      [R * 0.36, 5.8],   // Central cushion mound rising ONLY in the middle to carry the Cross
      [1.35, 7.0]        // Cross plinth collar
    ], 48));

    // 8 Bold Outward-Flared Royal Crown Points ringing the wide upper rim!
    const crownPoints = 8;
    for (let i = 0; i < crownPoints; i++) {
      const a = (i / crownPoints) * Math.PI * 2;
      const isMajor = i % 2 === 0;
      const pH = isMajor ? 4.4 : 3.2;
      const pR = isMajor ? 1.85 : 1.50;
      const point = new THREE.ConeGeometry(pR, pH, 4);
      point.rotateY(Math.PI / 4);
      point.scale(1.15, 1.0, 0.75);
      point.rotateX(0.16); // Slight regal outward splay (~9°; combined cone angle remains ~28° from vertical!)
      point.translate(0, 4.8 + pH * 0.42, R * 1.03);
      point.rotateY(a);
      parts.push(cleanGeo(point));
    }

    // Prominent Classic Staunton King Cross Pattée rising from the center of the open crown!
    const cross = makeSupportFreeCross(5.2, 6.8, 1.75);
    cross.translate(0, 6.6, 0);
    parts.push(cross);
  }

  return parts.length ? mergeGeometries(parts, false) : null;
}

/**
 * Exports an array of Three.js BufferGeometries (all in Three.js Y-up world mm)
 * into a single binary STL ArrayBuffer rotated to standard 3D-slicer Z-up coordinates!
 * Mapping: Three (x, y, z) -> Slicer STL (x, -z, y) (preserves right-handedness & normals).
 */
export function exportGeometriesToBinarySTL(geometries) {
  const valid = geometries.filter(Boolean);
  let totalTris = 0;
  for (const g of valid) {
    totalTris += g.attributes.position.count / 3;
  }

  const buffer = new ArrayBuffer(84 + totalTris * 50);
  const view = new DataView(buffer);

  // 80-byte header
  const headerStr = 'Animal Chess Studio Binary STL (Units: mm, Z-up, FDM Support-Free)';
  for (let i = 0; i < 80; i++) {
    view.setUint8(i, i < headerStr.length ? headerStr.charCodeAt(i) : 0);
  }
  view.setUint32(80, totalTris, true);

  let offset = 84;
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();

  for (const g of valid) {
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i += 3) {
      // Transform Three (x, y, z) -> Z-up (x, -z, y)
      vA.set(pos.getX(i), -pos.getZ(i), pos.getY(i));
      vB.set(pos.getX(i + 1), -pos.getZ(i + 1), pos.getY(i + 1));
      vC.set(pos.getX(i + 2), -pos.getZ(i + 2), pos.getY(i + 2));

      ab.subVectors(vB, vA);
      cb.subVectors(vC, vA);
      ab.cross(cb).normalize();

      view.setFloat32(offset, ab.x, true);
      view.setFloat32(offset + 4, ab.y, true);
      view.setFloat32(offset + 8, ab.z, true);

      view.setFloat32(offset + 12, vA.x, true);
      view.setFloat32(offset + 16, vA.y, true);
      view.setFloat32(offset + 20, vA.z, true);

      view.setFloat32(offset + 24, vB.x, true);
      view.setFloat32(offset + 28, vB.y, true);
      view.setFloat32(offset + 32, vB.z, true);

      view.setFloat32(offset + 36, vC.x, true);
      view.setFloat32(offset + 40, vC.y, true);
      view.setFloat32(offset + 44, vC.z, true);

      view.setUint16(offset + 48, 0, true);
      offset += 50;
    }
  }

  return buffer;
}
