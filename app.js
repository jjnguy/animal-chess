import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import {
  cleanGeo,
  buildPedestalGeometry,
  buildHeadgearGeometry,
  exportGeometriesToBinarySTL
} from './pieceGenerators.js';

const ROLES = ['pawn', 'rook', 'knight', 'bishop', 'queen', 'king'];
const MAX_PIECE_FOOTPRINT = 50;
const MAX_ROLE_ANIMAL_SCALE = 1.25;

const ROLE_INFO = {
  pawn: {
    label: 'Pawn',
    qty: 8,
    glyph: '♙',
    animalScale: 1.00,
    baseStyle: null,
    baseName: 'None',
    hatStyle: 'pawn_cap',
    hatName: 'Simple Beret / Acorn Cap'
  },
  rook: {
    label: 'Rook',
    qty: 2,
    glyph: '♖',
    animalScale: 1.16,
    baseStyle: 'fortress',
    baseName: 'Crenelated Castle Tower',
    hatStyle: 'rook_turret',
    hatName: 'Castle Battlement Crown'
  },
  knight: {
    label: 'Knight',
    qty: 2,
    glyph: '♘',
    animalScale: 1.16,
    baseStyle: 'shield',
    baseName: 'Heraldic Shield Pedestal',
    hatStyle: 'knight_helm',
    hatName: 'Chess Horse-Head Crest'
  },
  bishop: {
    label: 'Bishop',
    qty: 2,
    glyph: '♗',
    animalScale: 1.16,
    baseStyle: 'mitre',
    baseName: 'Mitre-Fluted Column',
    hatStyle: 'bishop_mitre',
    hatName: 'Slotted Bishop Mitre + Cross'
  },
  queen: {
    label: 'Queen',
    qty: 1,
    glyph: '♕',
    animalScale: 1.25,
    baseStyle: 'coronet',
    baseName: 'Two-Tier Pedestal',
    hatStyle: 'queen_tiara',
    hatName: '8-Pointed Coronet'
  },
  king: {
    label: 'King',
    qty: 1,
    glyph: '♔',
    animalScale: 1.25,
    baseStyle: 'royal',
    baseName: 'Two-Tier Pedestal',
    hatStyle: 'king_crown',
    hatName: 'Staunton Open Royal Crown'
  }
};

/**
 * Shared per-role pedestal configuration (shared across both sides/animals/colors).
 * Pawns never use a pedestal; Rook/Knight/Bishop use 38 mm bases and Queen/King use 46 mm two-tier bases
 * so pieces sit comfortably inside a standard 50 mm chess square with clean board clearance.
 */
function createDefaultSharedPedestals() {
  return {
    rook: {
      baseStyle: ROLE_INFO.rook.baseStyle,
      baseDiameter: 38,
      baseHeight: 9.0,
      baseEmblem: 'auto',
      animalSink: 0.6
    },
    knight: {
      baseStyle: ROLE_INFO.knight.baseStyle,
      baseDiameter: 38,
      baseHeight: 9.5,
      baseEmblem: 'auto',
      animalSink: 0.6
    },
    bishop: {
      baseStyle: ROLE_INFO.bishop.baseStyle,
      baseDiameter: 38,
      baseHeight: 11.0,
      baseEmblem: 'auto',
      animalSink: 0.6
    },
    queen: {
      baseStyle: ROLE_INFO.queen.baseStyle,
      baseDiameter: 46,
      baseHeight: 13.0,
      baseEmblem: 'auto',
      animalSink: 0.6
    },
    king: {
      baseStyle: ROLE_INFO.king.baseStyle,
      baseDiameter: 46,
      baseHeight: 15.0,
      baseEmblem: 'auto',
      animalSink: 0.6
    }
  };
}

/**
 * Per-team, per-role headgear placement recipes (in normalized 40 mm Pawn-animal coordinates).
 * Each role is locked to its own corresponding headgear style.
 * Pawn defaults to hatEnabled: false ("use those directly for the pawns"), while Rook..King always wear their role hat.
 */
function createDefaultRoleConfigs(teamKey) {
  const headPreset = teamKey === 'rabbit'
    ? { x: 0.0, y: 3.1, z: 24.4, rx: 8, ry: 0, rz: 0, hScale: 0.68 }
    : { x: 0.0, y: 5.4, z: 37.6, rx: 4, ry: 0, rz: 0, hScale: 0.80 };

  const makeRole = (roleKey) => ({
    hatEnabled: roleKey !== 'pawn',
    hatStyle: ROLE_INFO[roleKey].hatStyle,
    hatScale: headPreset.hScale,
    hatX: headPreset.x,
    hatY: headPreset.y,
    hatZ: headPreset.z,
    hatRx: headPreset.rx,
    hatRy: headPreset.ry,
    hatRz: headPreset.rz
  });

  return {
    pawn:   makeRole('pawn'),
    rook:   makeRole('rook'),
    knight: makeRole('knight'),
    bishop: makeRole('bishop'),
    queen:  makeRole('queen'),
    king:   makeRole('king')
  };
}

// Application State
const state = {
  activeTeam: 'rabbit',
  activeRole: 'pawn',
  viewMode: 'single', // 'single' | 'lineup' | 'both'
  normPawnHeight: 40, // mm target height for 1.00× pawn animal
  maxSafePawnHeight: 46,
  showGizmo: true,
  gizmoMode: 'translate',
  showChessboard: true,
  overhangCheck: false,
  wireframe: false,
  rightCollapsedDesktop: false,
  mobileOpenDrawer: null, // null | 'left' | 'right'
  pedestals: createDefaultSharedPedestals(),
  teams: {
    rabbit: {
      name: 'Rabbit',
      animalYaw: 0,
      rawGeo: null,
      nativeHeight: 90.77,
      nativeHorizSpan: 51.89,
      rotatedUnitBounds: null,
      roles: createDefaultRoleConfigs('rabbit')
    },
    squirrel: {
      name: 'Squirrel',
      animalYaw: 0,
      rawGeo: null,
      nativeHeight: 61.65,
      nativeHorizSpan: 53.49,
      rotatedUnitBounds: null,
      roles: createDefaultRoleConfigs('squirrel')
    }
  }
};

// Cache static headgear geometries so slider drags don't rebuild & GC them on every frame
const hatGeoByStyle = new Map();
const cachedHatGeos = new Set();
function getCachedHeadgearGeometry(style) {
  if (!style || style === 'none') return null;
  if (!hatGeoByStyle.has(style)) {
    const g = buildHeadgearGeometry(style);
    if (g) {
      g.computeBoundingBox();
      hatGeoByStyle.set(style, g);
      cachedHatGeos.add(g);
    }
  }
  return hatGeoByStyle.get(style) || null;
}

// Three.js Globals
let scene, camera, renderer, orbit, transformControl;
let rootGroup, boardGroup;
let activeHatMesh = null;
let activeAnimalTransform = null;
let suppressGizmoSync = false;

const stlLoader = new STLLoader();

// Materials for rich chess visualization
const materials = {
  rabbitAnimal: new THREE.MeshPhysicalMaterial({
    color: 0xf4efe6,
    roughness: 0.36,
    metalness: 0.04,
    clearcoat: 0.18
  }),
  rabbitBase: new THREE.MeshPhysicalMaterial({
    color: 0xe5dccb,
    roughness: 0.32,
    metalness: 0.08,
    clearcoat: 0.25
  }),
  rabbitHat: new THREE.MeshPhysicalMaterial({
    color: 0xd9a441,
    roughness: 0.26,
    metalness: 0.45,
    clearcoat: 0.3
  }),
  squirrelAnimal: new THREE.MeshPhysicalMaterial({
    color: 0x6e4730,
    roughness: 0.40,
    metalness: 0.06,
    clearcoat: 0.18
  }),
  squirrelBase: new THREE.MeshPhysicalMaterial({
    color: 0x422b1d,
    roughness: 0.34,
    metalness: 0.12,
    clearcoat: 0.25
  }),
  squirrelHat: new THREE.MeshPhysicalMaterial({
    color: 0xc9933b,
    roughness: 0.28,
    metalness: 0.50,
    clearcoat: 0.3
  }),
  fdmOverhang: new THREE.ShaderMaterial({
    uniforms: {},
    vertexShader: `
      varying vec3 vWorldNormal;
      varying float vWorldY;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldY = worldPos.y;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      varying vec3 vWorldNormal;
      varying float vWorldY;
      void main() {
        vec3 n = normalize(vWorldNormal);
        vec3 lightDir = normalize(vec3(0.45, 0.8, 0.55));
        float ndl = 0.42 + 0.58 * max(dot(n, lightDir), 0.0);
        bool onBuildPlate = vWorldY <= 0.15;
        vec3 baseCol = vec3(0.78, 0.84, 0.92) * ndl;
        if (!onBuildPlate && n.y < -0.73) {
          baseCol = mix(vec3(0.95, 0.20, 0.18), vec3(1.0, 0.35, 0.2), ndl);
        } else if (!onBuildPlate && n.y < -0.66) {
          baseCol = vec3(0.96, 0.65, 0.15) * (0.6 + 0.4 * ndl);
        }
        gl_FragColor = vec4(baseCol, 1.0);
      }
    `
  })
};

function showToast(msg, duration = 2400) {
  const el = document.getElementById('statusToast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), duration);
}

function base64ToArrayBuffer(b64) {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Converts a Z-up STL BufferGeometry into Three.js Y-up space,
 * resting flat on y = 0 and horizontally centered on its bottom footprint.
 */
function prepareAnimalGeometry(buffer) {
  const raw = stlLoader.parse(buffer);
  const geo = cleanGeo(raw);

  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox();

  const bb = geo.boundingBox;
  const minY = bb.min.y;
  const maxY = bb.max.y;
  const height = Math.max(1, maxY - minY);

  // Compute centroid of bottom 12% slice so the animal stands centered over the pedestal
  const pos = geo.attributes.position;
  const yThresh = minY + height * 0.12;
  let bMinX = Infinity, bMaxX = -Infinity, bMinZ = Infinity, bMaxZ = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y <= yThresh) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      if (x < bMinX) bMinX = x;
      if (x > bMaxX) bMaxX = x;
      if (z < bMinZ) bMinZ = z;
      if (z > bMaxZ) bMaxZ = z;
    }
  }

  const cx = Number.isFinite(bMinX) ? (bMinX + bMaxX) / 2 : (bb.min.x + bb.max.x) / 2;
  const cz = Number.isFinite(bMinZ) ? (bMinZ + bMaxZ) / 2 : (bb.min.z + bb.max.z) / 2;

  geo.translate(-cx, -minY, -cz);
  geo.computeBoundingBox();
  geo.computeVertexNormals();

  return { geo, nativeHeight: height };
}

/**
 * Precomputes exact yaw-rotated horizontal bounds for a team's rawGeo (cached on load & yaw change)
 * and updates the shared Pawn Height slider ceiling so BOTH teams stay 1:1 normalized without either
 * team's 1.25× King/Queen exceeding the 50 mm chess square footprint.
 */
function refreshTeamYawBoundsAndMaxHeight(teamKey) {
  const team = state.teams[teamKey];
  if (!team.rawGeo) return;

  const pos = team.rawGeo.attributes.position;
  const yawRad = THREE.MathUtils.degToRad(team.animalYaw);
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const rx = pos.getX(i);
    const ry = pos.getY(i);
    const rz = pos.getZ(i);
    const wx = rx * cosY + rz * sinY;
    const wz = -rx * sinY + rz * cosY;
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (ry < minY) minY = ry;
    if (ry > maxY) maxY = ry;
    if (wz < minZ) minZ = wz;
    if (wz > maxZ) maxZ = wz;
  }

  team.nativeHorizSpan = Math.max(1, maxX - minX, maxZ - minZ);
  team.rotatedUnitBounds = new THREE.Box3(
    new THREE.Vector3(minX / team.nativeHeight, minY / team.nativeHeight, minZ / team.nativeHeight),
    new THREE.Vector3(maxX / team.nativeHeight, maxY / team.nativeHeight, maxZ / team.nativeHeight)
  );

  // Compute maximum shared Pawn height where BOTH teams' 1.25× King/Queen stay <= 50 mm footprint
  let maxPawn = 95;
  for (const k of ['rabbit', 'squirrel']) {
    const t = state.teams[k];
    if (t.rawGeo && t.nativeHorizSpan > 0) {
      const teamMaxPawn = (MAX_PIECE_FOOTPRINT * t.nativeHeight) / (MAX_ROLE_ANIMAL_SCALE * t.nativeHorizSpan);
      maxPawn = Math.min(maxPawn, teamMaxPawn);
    }
  }
  state.maxSafePawnHeight = Math.max(20, Math.floor(maxPawn));
  if (state.normPawnHeight > state.maxSafePawnHeight) {
    state.normPawnHeight = state.maxSafePawnHeight;
  }
}

/**
 * Automatically finds a smart head anchor landing point on the animal mesh (in 40 mm Pawn space).
 */
function autoDetectHeadPlacement(teamKey, roleKey) {
  const team = state.teams[teamKey];
  if (!team.rawGeo) return;

  const normFactor = 40 / team.nativeHeight;
  const yawRad = THREE.MathUtils.degToRad(team.animalYaw);
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);

  const pos = team.rawGeo.attributes.position;
  const maxY = 40;

  let bestX = 0;
  let bestY = maxY * 0.85;
  let bestZ = 0;

  // Check if yaw is near 0° (within ±45°)
  const yawNearZero = Math.abs((((team.animalYaw % 360) + 540) % 360) - 180) < 45;

  if (teamKey === 'rabbit' && yawNearZero) {
    // Upright ears reach 100% height behind the brow; forehead sits right in front of ears at ~61% height
    const targetBandMin = maxY * 0.56;
    const targetBandMax = maxY * 0.66;
    let maxFrontZ = -Infinity;
    for (let i = 0; i < pos.count; i += 3) {
      const rx = pos.getX(i) * normFactor;
      const ry = pos.getY(i) * normFactor;
      const rz = pos.getZ(i) * normFactor;
      const wx = rx * cosY + rz * sinY;
      const wz = -rx * sinY + rz * cosY;
      if (ry >= targetBandMin && ry <= targetBandMax && Math.abs(wx) < maxY * 0.10 && wz > 0) {
        if (wz > maxFrontZ) maxFrontZ = wz;
      }
    }
    bestZ = Number.isFinite(maxFrontZ) ? maxFrontZ * 0.52 : 3.2;
    bestY = maxY * 0.61;
    team.roles[roleKey].hatRx = 8;
  } else {
    // General / Squirrel scan: inspect the front half (wz > 0) and find the highest cranial peak near midline
    let peakY = -Infinity;
    let peakZ = 0;
    for (let i = 0; i < pos.count; i += 2) {
      const rx = pos.getX(i) * normFactor;
      const ry = pos.getY(i) * normFactor;
      const rz = pos.getZ(i) * normFactor;
      const wx = rx * cosY + rz * sinY;
      const wz = -rx * sinY + rz * cosY;
      if (wz > maxY * 0.04 && Math.abs(wx) < maxY * 0.12) {
        if (ry > peakY) {
          peakY = ry;
          peakZ = wz;
        }
      }
    }
    if (Number.isFinite(peakY) && peakY > maxY * 0.4) {
      bestY = peakY - maxY * 0.035;
      bestZ = peakZ + maxY * 0.015;
    }
    team.roles[roleKey].hatRx = 4;
  }

  const cfg = team.roles[roleKey];
  cfg.hatX = Number(bestX.toFixed(1));
  cfg.hatY = Number(bestZ.toFixed(1));
  cfg.hatZ = Number(bestY.toFixed(1));
  clampHatConfigToFootprint(teamKey, roleKey);
}

/**
 * Clamps cfg.hatScale, cfg.hatX, and cfg.hatY directly in state so the combined piece footprint
 * stays within MAX_PIECE_FOOTPRINT (50 mm) and sliders + 3D gizmo never desync from the rendered mesh.
 */
function clampHatConfigToFootprint(teamKey, roleKey) {
  const team = state.teams[teamKey];
  if (!team.rawGeo || !team.rotatedUnitBounds) return;

  const cfg = team.roles[roleKey];
  const roleInfo = ROLE_INFO[roleKey];
  const hatEnabled = roleKey === 'pawn' ? cfg.hatEnabled : true;
  if (!hatEnabled) return;

  const hatRawGeo = getCachedHeadgearGeometry(roleInfo.hatStyle);
  if (!hatRawGeo) return;

  const roleAnimalHeight = state.normPawnHeight * roleInfo.animalScale;
  const animalFactor = roleAnimalHeight / 40;
  if (animalFactor <= 0) return;

  // Fixed bounds of pedestal + animal in world X/Z
  const ped = state.pedestals[roleKey];
  const pedRadius = ped ? ped.baseDiameter / 2 : 0;
  const fixedMinX = Math.min(-pedRadius, team.rotatedUnitBounds.min.x * roleAnimalHeight);
  const fixedMaxX = Math.max(pedRadius, team.rotatedUnitBounds.max.x * roleAnimalHeight);
  const fixedMinZ = Math.min(-pedRadius, team.rotatedUnitBounds.min.z * roleAnimalHeight);
  const fixedMaxZ = Math.max(pedRadius, team.rotatedUnitBounds.max.z * roleAnimalHeight);

  const hatEuler = new THREE.Euler(
    THREE.MathUtils.degToRad(cfg.hatRx),
    THREE.MathUtils.degToRad(cfg.hatRz),
    THREE.MathUtils.degToRad(cfg.hatRy),
    'YXZ'
  );
  const rotatedHatBounds = hatRawGeo.boundingBox.clone().applyMatrix4(
    new THREE.Matrix4().makeRotationFromEuler(hatEuler)
  );
  const hatSize = new THREE.Vector3();
  rotatedHatBounds.getSize(hatSize);
  const hatSpan = Math.max(hatSize.x, hatSize.z);

  let hatWorldScale = cfg.hatScale * animalFactor;
  if (hatSpan > 0 && hatWorldScale * hatSpan > MAX_PIECE_FOOTPRINT) {
    hatWorldScale = MAX_PIECE_FOOTPRINT / hatSpan;
    cfg.hatScale = Number((hatWorldScale / animalFactor).toFixed(2));
  }

  const extraX = Math.max(0, MAX_PIECE_FOOTPRINT - (fixedMaxX - fixedMinX)) / 2;
  const extraZ = Math.max(0, MAX_PIECE_FOOTPRINT - (fixedMaxZ - fixedMinZ)) / 2;
  const minWorldX = (fixedMinX - extraX) - rotatedHatBounds.min.x * hatWorldScale;
  const maxWorldX = (fixedMaxX + extraX) - rotatedHatBounds.max.x * hatWorldScale;
  const minWorldZ = (fixedMinZ - extraZ) - rotatedHatBounds.min.z * hatWorldScale;
  const maxWorldZ = (fixedMaxZ + extraZ) - rotatedHatBounds.max.z * hatWorldScale;

  const worldX = cfg.hatX * animalFactor;
  const worldZ = cfg.hatY * animalFactor;
  const clampedWorldX = minWorldX <= maxWorldX
    ? THREE.MathUtils.clamp(worldX, minWorldX, maxWorldX)
    : (minWorldX + maxWorldX) / 2;
  const clampedWorldZ = minWorldZ <= maxWorldZ
    ? THREE.MathUtils.clamp(worldZ, minWorldZ, maxWorldZ)
    : (minWorldZ + maxWorldZ) / 2;

  if (Math.abs(clampedWorldX - worldX) > 0.05) {
    cfg.hatX = Number((clampedWorldX / animalFactor).toFixed(1));
  }
  if (Math.abs(clampedWorldZ - worldZ) > 0.05) {
    cfg.hatY = Number((clampedWorldZ / animalFactor).toFixed(1));
  }
}

async function loadInitialSTLs() {
  for (const key of ['rabbit', 'squirrel']) {
    let buffer = null;
    if (window.BUILTIN_STLS && window.BUILTIN_STLS[key]) {
      buffer = base64ToArrayBuffer(window.BUILTIN_STLS[key]);
    } else {
      const file = key === 'rabbit' ? 'Rabbit.STL' : 'Squirrel.STL';
      const resp = await fetch(file);
      buffer = await resp.arrayBuffer();
    }
    const { geo, nativeHeight } = prepareAnimalGeometry(buffer);
    state.teams[key].rawGeo = geo;
    state.teams[key].nativeHeight = nativeHeight;
    refreshTeamYawBoundsAndMaxHeight(key);
  }

  for (const key of ['rabbit', 'squirrel']) {
    for (const r of ROLES) {
      autoDetectHeadPlacement(key, r);
    }
  }
}

function initScene() {
  const container = document.getElementById('canvasContainer');
  const w = container.clientWidth || 800;
  const h = container.clientHeight || 600;

  scene = new THREE.Scene();

  camera = new THREE.PerspectiveCamera(38, w / h, 0.5, 2500);
  camera.position.set(0, 68, 145);

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  container.appendChild(renderer.domElement);

  orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.07;
  orbit.target.set(0, 26, 0);

  // Studio 3-point lighting
  const hemi = new THREE.HemisphereLight(0xdde8ff, 0x262c3a, 0.85);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfff7eb, 2.1);
  keyLight.position.set(85, 150, 110);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 10;
  keyLight.shadow.camera.far = 450;
  const d = 180;
  keyLight.shadow.camera.left = -d;
  keyLight.shadow.camera.right = d;
  keyLight.shadow.camera.top = d;
  keyLight.shadow.camera.bottom = -d;
  keyLight.shadow.bias = -0.0005;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0x9ab8ff, 0.85);
  fillLight.position.set(-110, 80, -60);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xffe1a8, 0.7);
  rimLight.position.set(0, 90, -130);
  scene.add(rimLight);

  boardGroup = new THREE.Group();
  scene.add(boardGroup);
  buildReferenceBoard();

  rootGroup = new THREE.Group();
  scene.add(rootGroup);

  transformControl = new TransformControls(camera, renderer.domElement);
  transformControl.setSize(0.75);
  transformControl.addEventListener('dragging-changed', (e) => {
    orbit.enabled = !e.value;
  });
  transformControl.addEventListener('objectChange', () => {
    if (suppressGizmoSync || !activeHatMesh || !activeAnimalTransform) return;
    const cfg = getActiveConfig();
    const { animalBaseY, roleFactor } = activeAnimalTransform;

    cfg.hatX = Number((activeHatMesh.position.x / roleFactor).toFixed(1));
    cfg.hatY = Number((activeHatMesh.position.z / roleFactor).toFixed(1));
    cfg.hatZ = Number(((activeHatMesh.position.y - animalBaseY) / roleFactor).toFixed(1));

    cfg.hatRx = Math.round(THREE.MathUtils.radToDeg(activeHatMesh.rotation.x));
    cfg.hatRy = Math.round(THREE.MathUtils.radToDeg(activeHatMesh.rotation.z));
    cfg.hatRz = Math.round(THREE.MathUtils.radToDeg(activeHatMesh.rotation.y));

    clampHatConfigToFootprint(state.activeTeam, state.activeRole);
    suppressGizmoSync = true;
    activeHatMesh.position.x = cfg.hatX * roleFactor;
    activeHatMesh.position.z = cfg.hatY * roleFactor;
    suppressGizmoSync = false;

    syncRightPanelValuesOnly();
    updatePieceStats();
  });
  scene.add(transformControl);

  window.addEventListener('resize', onWindowResize);
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => onWindowResize());
    ro.observe(container);
  }
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key.toLowerCase() === 'w') setGizmoMode('translate');
    if (e.key.toLowerCase() === 'e') setGizmoMode('rotate');
  });

  animate();
}

function buildReferenceBoard() {
  boardGroup.clear();
  const sqSize = 50;
  const cols = 8;
  const rows = 4;
  const lightMat = new THREE.MeshStandardMaterial({ color: 0x2c3547, roughness: 0.75 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x181e29, roughness: 0.8 });

  const tileGeo = new THREE.BoxGeometry(sqSize, 2, sqSize);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const isLight = (r + c) % 2 === 0;
      const tile = new THREE.Mesh(tileGeo, isLight ? lightMat : darkMat);
      tile.position.set((c - (cols - 1) / 2) * sqSize, -1, (r - (rows - 1) / 2) * sqSize);
      tile.receiveShadow = true;
      boardGroup.add(tile);
    }
  }

  const ringGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(50, 0.4, 50));
  const ringMat = new THREE.LineBasicMaterial({ color: 0x6c8cff, transparent: true, opacity: 0.65 });
  const highlightSquare = new THREE.LineSegments(ringGeo, ringMat);
  highlightSquare.name = 'originSquareHighlight';
  highlightSquare.position.set(0, 0.2, 0);
  boardGroup.add(highlightSquare);
}

function onWindowResize() {
  const container = document.getElementById('canvasContainer');
  if (!container) return;
  const w = container.clientWidth;
  const h = container.clientHeight;
  if (w === 0 || h === 0) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}

function animate() {
  requestAnimationFrame(animate);
  orbit.update();
  renderer.render(scene, camera);
}

function getActiveConfig() {
  return state.teams[state.activeTeam].roles[state.activeRole];
}

function getActivePedestal() {
  return state.pedestals[state.activeRole] || null;
}

/**
 * Constructs a single chess piece (Group for viewport OR baked BufferGeometries for STL export).
 */
function assembleChessPiece(teamKey, roleKey, forExport = false) {
  const team = state.teams[teamKey];
  const cfg = team.roles[roleKey];
  const ped = state.pedestals[roleKey] || null;
  const roleInfo = ROLE_INFO[roleKey];
  if (!team.rawGeo) return null;

  clampHatConfigToFootprint(teamKey, roleKey);

  const baseEnabled = roleKey !== 'pawn' && Boolean(ped);
  const hatEnabled = roleKey === 'pawn' ? cfg.hatEnabled : true;

  // Fixed non-configurable role animal scale (Pawn 1.00×, Rook/Knight/Bishop 1.16×, Queen/King 1.25×)
  const roleAnimalHeight = state.normPawnHeight * roleInfo.animalScale;
  const totalAnimalScale = roleAnimalHeight / team.nativeHeight;
  const animalFactor = roleAnimalHeight / 40;
  const pedestalTopY = baseEnabled ? ped.baseHeight : 0;
  const animalBaseY = Math.max(0, pedestalTopY - (pedestalTopY > 0 ? ped.animalSink : 0));

  // 1. Shared Pedestal Base (locked to role's baseStyle)
  const baseGeo = baseEnabled
    ? buildPedestalGeometry({
        baseEnabled: true,
        baseStyle: roleInfo.baseStyle,
        baseDiameter: ped.baseDiameter,
        baseHeight: ped.baseHeight,
        baseEmblem: ped.baseEmblem
      })
    : null;

  // 2. Animal Mesh
  const animalGeo = team.rawGeo;
  const yawRad = THREE.MathUtils.degToRad(team.animalYaw);

  // 3. Headgear (locked to role's hatStyle, cached)
  const hatRawGeo = hatEnabled ? getCachedHeadgearGeometry(roleInfo.hatStyle) : null;
  const hatWorldScale = cfg.hatScale * animalFactor;
  const hatPosX = cfg.hatX * animalFactor;
  const hatPosZ = cfg.hatY * animalFactor;
  const hatPosY = animalBaseY + cfg.hatZ * animalFactor;

  const hatEuler = new THREE.Euler(
    THREE.MathUtils.degToRad(cfg.hatRx),
    THREE.MathUtils.degToRad(cfg.hatRz),
    THREE.MathUtils.degToRad(cfg.hatRy),
    'YXZ'
  );

  if (forExport) {
    const outGeos = [];
    if (baseGeo) {
      outGeos.push(baseGeo);
    }
    const bakedAnimal = animalGeo.clone();
    bakedAnimal.scale(totalAnimalScale, totalAnimalScale, totalAnimalScale);
    bakedAnimal.rotateY(yawRad);
    bakedAnimal.translate(0, animalBaseY, 0);
    outGeos.push(bakedAnimal);

    if (hatRawGeo) {
      const bakedHat = hatRawGeo.clone();
      const mat4 = new THREE.Matrix4();
      const q = new THREE.Quaternion().setFromEuler(hatEuler);
      mat4.compose(
        new THREE.Vector3(hatPosX, hatPosY, hatPosZ),
        q,
        new THREE.Vector3(hatWorldScale, hatWorldScale, hatWorldScale)
      );
      bakedHat.applyMatrix4(mat4);
      outGeos.push(bakedHat);
    }
    return outGeos;
  }

  // Build interactive Three.js Group for viewport rendering
  const group = new THREE.Group();
  const isRabbit = teamKey === 'rabbit';
  const matAnimal = state.overhangCheck ? materials.fdmOverhang : (isRabbit ? materials.rabbitAnimal : materials.squirrelAnimal);
  const matBase = state.overhangCheck ? materials.fdmOverhang : (isRabbit ? materials.rabbitBase : materials.squirrelBase);
  const matHat = state.overhangCheck ? materials.fdmOverhang : (isRabbit ? materials.rabbitHat : materials.squirrelHat);

  for (const m of [matAnimal, matBase, matHat]) {
    m.wireframe = state.wireframe;
  }

  if (baseGeo) {
    const baseMesh = new THREE.Mesh(baseGeo, matBase);
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    group.add(baseMesh);
  }

  const animalMesh = new THREE.Mesh(animalGeo, matAnimal);
  animalMesh.scale.setScalar(totalAnimalScale);
  animalMesh.rotation.y = yawRad;
  animalMesh.position.y = animalBaseY;
  animalMesh.castShadow = true;
  animalMesh.receiveShadow = true;
  group.add(animalMesh);

  let hatMesh = null;
  if (hatRawGeo) {
    hatMesh = new THREE.Mesh(hatRawGeo, matHat);
    hatMesh.scale.setScalar(hatWorldScale);
    hatMesh.rotation.copy(hatEuler);
    hatMesh.position.set(hatPosX, hatPosY, hatPosZ);
    hatMesh.castShadow = true;
    hatMesh.receiveShadow = true;
    group.add(hatMesh);
  }

  return {
    group,
    hatMesh,
    roleFactor: animalFactor,
    animalBaseY
  };
}

/**
 * Rebuilds the 3D viewport according to viewMode ('single' | 'lineup' | 'both').
 */
function rebuildViewport() {
  transformControl.detach();
  activeHatMesh = null;
  activeAnimalTransform = null;

  // Dispose only dynamically built pedestal meshes (preserve rawGeo & cached hat geometries)
  rootGroup.traverse((child) => {
    if (
      child.isMesh &&
      child.geometry !== state.teams.rabbit.rawGeo &&
      child.geometry !== state.teams.squirrel.rawGeo &&
      !cachedHatGeos.has(child.geometry)
    ) {
      child.geometry.dispose();
    }
  });
  rootGroup.clear();

  const originHighlight = boardGroup.getObjectByName('originSquareHighlight');
  if (originHighlight) {
    originHighlight.visible = state.viewMode === 'single';
  }
  boardGroup.visible = state.showChessboard;

  if (state.viewMode === 'single') {
    const built = assembleChessPiece(state.activeTeam, state.activeRole, false);
    if (built) {
      rootGroup.add(built.group);
      activeHatMesh = built.hatMesh;
      activeAnimalTransform = {
        roleFactor: built.roleFactor,
        animalBaseY: built.animalBaseY
      };
      if (activeHatMesh && state.showGizmo) {
        suppressGizmoSync = true;
        transformControl.setMode(state.gizmoMode);
        transformControl.attach(activeHatMesh);
        suppressGizmoSync = false;
      }
    }
  } else if (state.viewMode === 'lineup') {
    const spacing = 50;
    ROLES.forEach((role, idx) => {
      const built = assembleChessPiece(state.activeTeam, role, false);
      if (built) {
        built.group.position.set((idx - 2.5) * spacing, 0, -25);
        rootGroup.add(built.group);
      }
    });
  } else if (state.viewMode === 'both') {
    const spacing = 50;
    ROLES.forEach((role, idx) => {
      const rBuilt = assembleChessPiece('rabbit', role, false);
      if (rBuilt) {
        rBuilt.group.position.set((idx - 2.5) * spacing, 0, 25);
        rBuilt.group.rotation.y = Math.PI;
        rootGroup.add(rBuilt.group);
      }
      const sBuilt = assembleChessPiece('squirrel', role, false);
      if (sBuilt) {
        sBuilt.group.position.set((idx - 2.5) * spacing, 0, -25);
        rootGroup.add(sBuilt.group);
      }
    });
  }

  updatePieceStats();
}

function updatePieceStats() {
  const geos = assembleChessPiece(state.activeTeam, state.activeRole, true);
  if (!geos) return;

  const box = new THREE.Box3();
  let tris = 0;
  for (const g of geos) {
    g.computeBoundingBox();
    box.union(g.boundingBox);
    tris += g.attributes.position.count / 3;
    g.dispose();
  }

  const size = new THREE.Vector3();
  box.getSize(size);
  const footprint = Math.max(size.x, size.z);

  document.getElementById('statHeight').textContent = `${size.y.toFixed(1)} mm`;
  document.getElementById('statWidth').textContent = `${footprint.toFixed(1)} mm`;
  document.getElementById('statTris').textContent = tris.toLocaleString();
  document.getElementById('statQty').textContent = `${ROLE_INFO[state.activeRole].qty} pcs`;
}

function frameCameraForMode() {
  const container = document.getElementById('canvasContainer');
  const aspect = container && container.clientHeight > 0
    ? container.clientWidth / container.clientHeight
    : 1.4;
  const portraitPull = aspect < 1.0 ? Math.min(2.15, 1.0 / Math.max(0.46, aspect)) : 1.0;

  if (state.viewMode === 'single') {
    const dist = 138 * (aspect < 0.85 ? 1.18 : 1.0);
    camera.position.set(0, 68, dist);
    orbit.target.set(0, 28, 0);
  } else if (state.viewMode === 'lineup') {
    camera.position.set(0, 115 * Math.sqrt(portraitPull), 290 * portraitPull);
    orbit.target.set(0, 30, -25);
  } else {
    camera.position.set(175 * portraitPull, 145 * Math.sqrt(portraitPull), 250 * portraitPull);
    orbit.target.set(0, 28, 0);
  }
  orbit.update();
}

function setGizmoMode(mode) {
  state.gizmoMode = mode;
  document.getElementById('btnGizmoTranslate').classList.toggle('active', mode === 'translate');
  document.getElementById('btnGizmoRotate').classList.toggle('active', mode === 'rotate');
  if (transformControl) {
    transformControl.setMode(mode);
  }
}

/**
 * Syncs all UI inputs and labels with the current state.
 */
function syncUIFromState() {
  const team = state.teams[state.activeTeam];
  const cfg = getActiveConfig();
  const roleInfo = ROLE_INFO[state.activeRole];

  clampHatConfigToFootprint(state.activeTeam, state.activeRole);

  // Team buttons (sidebar + mobile floating quick bar)
  document.getElementById('teamBtn-rabbit').classList.toggle('active', state.activeTeam === 'rabbit');
  document.getElementById('teamBtn-squirrel').classList.toggle('active', state.activeTeam === 'squirrel');
  document.querySelectorAll('.mq-team-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.team === state.activeTeam);
  });
  document.getElementById('uploadTeamLabel').textContent = team.name;

  document.getElementById('inp-animalYaw').value = team.animalYaw;
  document.getElementById('val-animalYaw').textContent = `${team.animalYaw}°`;

  const inpNorm = document.getElementById('inp-normHeight');
  inpNorm.max = state.maxSafePawnHeight;
  inpNorm.value = state.normPawnHeight;
  document.getElementById('val-normHeight').textContent = `${state.normPawnHeight} mm`;
  document.getElementById('normHeightHint').textContent =
    `Normalizes both teams identically (max ${state.maxSafePawnHeight} mm so 1.25× King/Queen fits a 50 mm square).`;

  // Role buttons (sidebar + mobile floating quick bar)
  document.querySelectorAll('.role-btn, .mq-role-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.role === state.activeRole);
  });
  document.querySelectorAll('.active-role-label').forEach((el) => {
    el.textContent = roleInfo.label;
  });

  // Panel / Drawer state (desktop collapse + mobile bottom sheets)
  const workspaceEl = document.getElementById('workspaceEl');
  workspaceEl.classList.toggle('right-collapsed', state.rightCollapsedDesktop);
  const btnRightDesk = document.getElementById('btnToggleRightDesktop');
  if (btnRightDesk) {
    btnRightDesk.textContent = state.rightCollapsedDesktop ? '⚙️ Customize ◂' : '⚙️ Customize ▸';
  }
  document.getElementById('panelLeft').classList.toggle('mobile-open', state.mobileOpenDrawer === 'left');
  document.getElementById('panelRight').classList.toggle('mobile-open', state.mobileOpenDrawer === 'right');
  document.getElementById('btnMobileLeft').classList.toggle('active', state.mobileOpenDrawer === 'left');
  document.getElementById('btnMobileRight').classList.toggle('active', state.mobileOpenDrawer === 'right');
  document.getElementById('btnMobileRight').textContent = `⚙️ Customize ${roleInfo.label}`;

  // View buttons
  document.getElementById('btnViewSingle').classList.toggle('active', state.viewMode === 'single');
  document.getElementById('btnViewLineup').classList.toggle('active', state.viewMode === 'lineup');
  document.getElementById('btnViewBothTeams').classList.toggle('active', state.viewMode === 'both');

  // Right sidebar: fixed role animal scale, shared role-locked pedestal, and role-locked headgear
  const ped = getActivePedestal();
  const isPawn = state.activeRole === 'pawn';
  const hatEnabled = isPawn ? cfg.hatEnabled : true;
  const roleAnimalMm = (state.normPawnHeight * roleInfo.animalScale).toFixed(1);

  document.getElementById('lockedAnimalScale').textContent = `${roleInfo.animalScale.toFixed(2)}× (${roleAnimalMm} mm)`;

  document.getElementById('baseControlsBody').classList.toggle('hidden-control', isPawn);
  document.getElementById('lockedBaseName').textContent = isPawn ? 'None' : roleInfo.baseName;
  document.getElementById('lockedBaseDiameter').textContent = isPawn ? 'None' : `${ped.baseDiameter} mm`;
  document.getElementById('pawnBaseHint').classList.toggle('hidden-control', !isPawn);
  if (ped) {
    document.getElementById('selBaseEmblem').value = ped.baseEmblem;
  }

  document.getElementById('pawnHatToggleWrap').classList.toggle('hidden-control', !isPawn);
  document.getElementById('chkHatEnabled').checked = hatEnabled;
  document.getElementById('hatControlsBody').classList.toggle('disabled', !hatEnabled);
  document.getElementById('lockedHatName').textContent = roleInfo.hatName;

  syncRightPanelValuesOnly();
}

function syncRightPanelValuesOnly() {
  const cfg = getActiveConfig();
  const ped = getActivePedestal();
  const roleInfo = ROLE_INFO[state.activeRole];
  const roleAnimalMm = (state.normPawnHeight * roleInfo.animalScale).toFixed(1);

  document.getElementById('lockedAnimalScale').textContent = `${roleInfo.animalScale.toFixed(2)}× (${roleAnimalMm} mm)`;

  if (ped) {
    document.getElementById('inp-animalSink').value = ped.animalSink;
    document.getElementById('val-animalSink').textContent = `${ped.animalSink.toFixed(1)} mm`;

    document.getElementById('inp-baseHeight').value = ped.baseHeight;
    document.getElementById('val-baseHeight').textContent = `${ped.baseHeight} mm`;
  }

  document.getElementById('inp-hatScale').value = cfg.hatScale;
  document.getElementById('val-hatScale').textContent = `${cfg.hatScale.toFixed(2)}×`;

  document.getElementById('inp-hatX').value = cfg.hatX;
  document.getElementById('val-hatX').textContent = cfg.hatX.toFixed(1);

  document.getElementById('inp-hatY').value = cfg.hatY;
  document.getElementById('val-hatY').textContent = cfg.hatY.toFixed(1);

  document.getElementById('inp-hatZ').value = cfg.hatZ;
  document.getElementById('val-hatZ').textContent = cfg.hatZ.toFixed(1);

  document.getElementById('inp-hatRx').value = cfg.hatRx;
  document.getElementById('val-hatRx').textContent = `${cfg.hatRx}°`;

  document.getElementById('inp-hatRy').value = cfg.hatRy;
  document.getElementById('val-hatRy').textContent = `${cfg.hatRy}°`;

  document.getElementById('inp-hatRz').value = cfg.hatRz;
  document.getElementById('val-hatRz').textContent = `${cfg.hatRz}°`;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function generatePieceSTLBuffer(teamKey, roleKey) {
  const geos = assembleChessPiece(teamKey, roleKey, true);
  const stlBuf = exportGeometriesToBinarySTL(geos);
  geos.forEach((g) => g.dispose());
  return stlBuf;
}

async function exportTeamZip(teamKeys, zipName) {
  if (!window.JSZip) {
    showToast('JSZip library not loaded — exporting current STL instead.');
    return;
  }
  showToast('Generating binary STL meshes & packaging ZIP...', 4000);
  await new Promise((r) => setTimeout(r, 40));

  const zip = new window.JSZip();
  const manifestLines = [
    'ANIMAL CHESS SET — 3D PRINT MANIFEST',
    '====================================',
    `Normalized Pawn Animal Height (1.00x): ${state.normPawnHeight} mm`,
    'Role Animal Scaling: Pawn 1.00x | Rook, Knight, Bishop 1.16x | Queen, King 1.25x',
    ''
  ];

  for (const tKey of teamKeys) {
    const teamName = state.teams[tKey].name;
    const folder = zip.folder(`${teamName}_Team`);
    manifestLines.push(`--- ${teamName.toUpperCase()} TEAM (16 Pieces Total) ---`);

    ROLES.forEach((role, idx) => {
      const info = ROLE_INFO[role];
      const fileName = `${String(idx + 1).padStart(2, '0')}_${teamName}_${info.label}_x${info.qty}.stl`;
      const buf = generatePieceSTLBuffer(tKey, role);
      folder.file(fileName, buf);
      manifestLines.push(`  [Print x${info.qty}]  ${teamName}_Team/${fileName}`);
    });
    manifestLines.push('');
  }

  manifestLines.push('Slicer Tips:');
  manifestLines.push('- All STLs are exported in millimeters (mm) with Z-up orientation and flat bases on Z=0.');
  manifestLines.push('- Recommended layer height: 0.12mm - 0.16mm for crisp crown/pedestal details.');
  zip.file('PRINT_MANIFEST.txt', manifestLines.join('\n'));

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  triggerDownload(blob, zipName);
  showToast(`Downloaded ${zipName}!`);
}

function bindEvents() {
  // Credits Dialog (with backdrop-click-to-close)
  const creditsDialog = document.getElementById('creditsDialog');
  document.getElementById('btnCredits').addEventListener('click', () => {
    creditsDialog.showModal();
  });
  creditsDialog.addEventListener('click', (e) => {
    if (e.target === creditsDialog) {
      creditsDialog.close();
    }
  });

  // Team Switcher (left sidebar + mobile floating quick bar)
  document.querySelectorAll('.team-card, .mq-team-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTeam = btn.dataset.team;
      syncUIFromState();
      rebuildViewport();
    });
  });

  // Custom STL Upload
  document.getElementById('customStlInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    const { geo, nativeHeight } = prepareAnimalGeometry(buf);
    const team = state.teams[state.activeTeam];
    if (team.rawGeo) team.rawGeo.dispose();
    team.rawGeo = geo;
    team.nativeHeight = nativeHeight;
    team.name = file.name.replace(/\.stl$/i, '');
    refreshTeamYawBoundsAndMaxHeight(state.activeTeam);
    ROLES.forEach((r) => autoDetectHeadPlacement(state.activeTeam, r));
    syncUIFromState();
    rebuildViewport();
    showToast(`Loaded ${file.name} (${nativeHeight.toFixed(1)}mm native height)`);
    e.target.value = '';
  });

  // Reset Built-in STL
  document.getElementById('btnResetStl').addEventListener('click', async () => {
    const key = state.activeTeam;
    if (!window.BUILTIN_STLS || !window.BUILTIN_STLS[key]) return;
    const buf = base64ToArrayBuffer(window.BUILTIN_STLS[key]);
    const { geo, nativeHeight } = prepareAnimalGeometry(buf);
    if (state.teams[key].rawGeo) state.teams[key].rawGeo.dispose();
    state.teams[key].rawGeo = geo;
    state.teams[key].nativeHeight = nativeHeight;
    state.teams[key].name = key === 'rabbit' ? 'Rabbit' : 'Squirrel';
    state.teams[key].animalYaw = 0;
    refreshTeamYawBoundsAndMaxHeight(key);
    ROLES.forEach((r) => autoDetectHeadPlacement(key, r));
    syncUIFromState();
    rebuildViewport();
    showToast(`Restored original ${state.teams[key].name}.STL`);
  });

  // Animal Facing Yaw & Pawn Height Normalization
  document.getElementById('inp-animalYaw').addEventListener('input', (e) => {
    state.teams[state.activeTeam].animalYaw = Number(e.target.value);
    refreshTeamYawBoundsAndMaxHeight(state.activeTeam);
    syncUIFromState();
    rebuildViewport();
  });

  document.getElementById('inp-normHeight').addEventListener('input', (e) => {
    state.normPawnHeight = Math.min(state.maxSafePawnHeight, Number(e.target.value));
    syncUIFromState();
    rebuildViewport();
  });

  // Role Selector (left sidebar + mobile floating quick bar)
  document.querySelectorAll('.role-btn, .mq-role-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeRole = btn.dataset.role;
      syncUIFromState();
      rebuildViewport();
    });
  });

  // Desktop Collapsible Right Pane & Mobile Bottom-Sheet Drawers
  document.getElementById('btnToggleRightDesktop').addEventListener('click', () => {
    state.rightCollapsedDesktop = !state.rightCollapsedDesktop;
    syncUIFromState();
    onWindowResize();
  });

  document.getElementById('btnMobileLeft').addEventListener('click', () => {
    state.mobileOpenDrawer = state.mobileOpenDrawer === 'left' ? null : 'left';
    syncUIFromState();
  });

  document.getElementById('btnMobileRight').addEventListener('click', () => {
    state.mobileOpenDrawer = state.mobileOpenDrawer === 'right' ? null : 'right';
    syncUIFromState();
  });

  document.querySelectorAll('[data-close-sheet]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mobileOpenDrawer = null;
      syncUIFromState();
    });
  });

  document.getElementById('canvasContainer').addEventListener('pointerdown', () => {
    if (state.mobileOpenDrawer && window.innerWidth <= 960) {
      state.mobileOpenDrawer = null;
      syncUIFromState();
    }
  });

  // View Mode Switcher
  const setView = (mode) => {
    state.viewMode = mode;
    syncUIFromState();
    rebuildViewport();
    frameCameraForMode();
  };
  document.getElementById('btnViewSingle').addEventListener('click', () => setView('single'));
  document.getElementById('btnViewLineup').addEventListener('click', () => setView('lineup'));
  document.getElementById('btnViewBothTeams').addEventListener('click', () => setView('both'));

  // Viewport Toolbar
  document.getElementById('chkGizmo').addEventListener('change', (e) => {
    state.showGizmo = e.target.checked;
    rebuildViewport();
  });
  document.getElementById('btnGizmoTranslate').addEventListener('click', () => setGizmoMode('translate'));
  document.getElementById('btnGizmoRotate').addEventListener('click', () => setGizmoMode('rotate'));

  document.getElementById('chkChessboard').addEventListener('change', (e) => {
    state.showChessboard = e.target.checked;
    boardGroup.visible = state.showChessboard;
  });
  document.getElementById('chkOverhang').addEventListener('change', (e) => {
    state.overhangCheck = e.target.checked;
    rebuildViewport();
    if (state.overhangCheck) {
      showToast('FDM Overhang Mode: Red = needs support (>47°), Grey/Blue = prints support-free!');
    }
  });
  document.getElementById('chkWireframe').addEventListener('change', (e) => {
    state.wireframe = e.target.checked;
    rebuildViewport();
  });
  document.getElementById('btnResetCamera').addEventListener('click', frameCameraForMode);

  // Right Panel Controls
  document.getElementById('btnResetRole').addEventListener('click', () => {
    const freshRole = createDefaultRoleConfigs(state.activeTeam)[state.activeRole];
    state.teams[state.activeTeam].roles[state.activeRole] = freshRole;
    if (state.activeRole !== 'pawn') {
      state.pedestals[state.activeRole] = createDefaultSharedPedestals()[state.activeRole];
    }
    autoDetectHeadPlacement(state.activeTeam, state.activeRole);
    syncUIFromState();
    rebuildViewport();
    showToast(`Reset ${ROLE_INFO[state.activeRole].label} to defaults`);
  });

  const bindRoleSlider = (id, prop) => {
    document.getElementById(id).addEventListener('input', (e) => {
      getActiveConfig()[prop] = Number(e.target.value);
      clampHatConfigToFootprint(state.activeTeam, state.activeRole);
      syncRightPanelValuesOnly();
      rebuildViewport();
    });
  };

  const bindPedestalSlider = (id, prop) => {
    document.getElementById(id).addEventListener('input', (e) => {
      const ped = getActivePedestal();
      if (!ped) return;
      ped[prop] = Number(e.target.value);
      syncRightPanelValuesOnly();
      rebuildViewport();
    });
  };

  bindPedestalSlider('inp-animalSink', 'animalSink');
  bindPedestalSlider('inp-baseHeight', 'baseHeight');
  bindRoleSlider('inp-hatScale', 'hatScale');
  bindRoleSlider('inp-hatX', 'hatX');
  bindRoleSlider('inp-hatY', 'hatY');
  bindRoleSlider('inp-hatZ', 'hatZ');
  bindRoleSlider('inp-hatRx', 'hatRx');
  bindRoleSlider('inp-hatRy', 'hatRy');
  bindRoleSlider('inp-hatRz', 'hatRz');

  document.getElementById('selBaseEmblem').addEventListener('change', (e) => {
    const ped = getActivePedestal();
    if (!ped) return;
    ped.baseEmblem = e.target.value;
    rebuildViewport();
  });

  document.getElementById('chkHatEnabled').addEventListener('change', (e) => {
    if (state.activeRole !== 'pawn') return;
    getActiveConfig().hatEnabled = e.target.checked;
    syncUIFromState();
    rebuildViewport();
  });

  document.getElementById('btnAutoFitHat').addEventListener('click', () => {
    autoDetectHeadPlacement(state.activeTeam, state.activeRole);
    syncUIFromState();
    rebuildViewport();
    showToast('Snapped headgear to detected head crown');
  });

  document.getElementById('btnCopyHatToRoles').addEventListener('click', () => {
    const src = getActiveConfig();
    const rolesObj = state.teams[state.activeTeam].roles;
    for (const r of ROLES) {
      if (r === state.activeRole) continue;
      rolesObj[r].hatX = src.hatX;
      rolesObj[r].hatY = src.hatY;
      rolesObj[r].hatZ = src.hatZ;
      rolesObj[r].hatRx = src.hatRx;
      rolesObj[r].hatRy = src.hatRy;
      rolesObj[r].hatRz = src.hatRz;
      rolesObj[r].hatScale = src.hatScale;
      clampHatConfigToFootprint(state.activeTeam, r);
    }
    showToast(`Copied head position & tilt to all ${state.teams[state.activeTeam].name} pieces!`);
    rebuildViewport();
  });

  // Exports
  document.getElementById('btnExportCurrent').addEventListener('click', () => {
    const teamName = state.teams[state.activeTeam].name;
    const roleInfo = ROLE_INFO[state.activeRole];
    const buf = generatePieceSTLBuffer(state.activeTeam, state.activeRole);
    const filename = `${teamName}_${roleInfo.label}_x${roleInfo.qty}.stl`;
    triggerDownload(new Blob([buf], { type: 'application/octet-stream' }), filename);
    showToast(`Exported ${filename}`);
  });

  document.getElementById('btnExportTeam').addEventListener('click', () => {
    const teamName = state.teams[state.activeTeam].name;
    exportTeamZip([state.activeTeam], `${teamName}_Chess_Team_STLs.zip`);
  });

  document.getElementById('btnExportAll').addEventListener('click', () => {
    exportTeamZip(['rabbit', 'squirrel'], 'Rabbit_vs_Squirrel_Full_Chess_Set.zip');
  });
}

// Boot Application
(async function init() {
  try {
    initScene();
    bindEvents();
    showToast('Loading Rabbit.STL & Squirrel.STL...', 4000);
    await loadInitialSTLs();
    syncUIFromState();
    rebuildViewport();
    frameCameraForMode();
    showToast('Ready! Click any piece role or drag the 3D gizmo to customize.');
  } catch (err) {
    console.error(err);
    showToast(`Error initializing: ${err.message}`, 6000);
  }
})();
