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
const ROLE_INFO = {
  pawn:   { label: 'Pawn',   qty: 8, glyph: '♙' },
  rook:   { label: 'Rook',   qty: 2, glyph: '♖' },
  knight: { label: 'Knight', qty: 2, glyph: '♘' },
  bishop: { label: 'Bishop', qty: 2, glyph: '♗' },
  queen:  { label: 'Queen',  qty: 1, glyph: '♕' },
  king:   { label: 'King',   qty: 1, glyph: '♔' }
};

/**
 * Default per-role recipes so out-of-the-box every piece has a distinct Staunton height tier,
 * themed pedestal base, and role headgear!
 * Notice Pawn defaults to raw animal (baseEnabled: false, hatEnabled: false) per user prompt
 * ("use those directly for the pawns"), while still letting the user toggle Pawn base/hat on with one click!
 */
function createDefaultRoleConfigs(teamKey) {
  // Tailored head anchor coordinates derived from scanning Rabbit.STL & Squirrel.STL
  // Coordinates are in normalized pawn-height (40mm) animal space before animalScale!
  // FDM-friendly upright tilt (<=10° on Rabbit, <=4° on Squirrel) so combined overhang stays <45°!
  const headPreset = teamKey === 'rabbit'
    ? { x: 0.0, y: 3.1, z: 24.4, rx: 8, ry: 0, rz: 0, hScale: 0.68 }
    : { x: 0.0, y: 5.4, z: 37.6, rx: 4, ry: 0, rz: 0, hScale: 0.80 };

  const makeRole = (overrides) => ({
    animalScale: 1.0,
    animalSink: 0.6,
    baseEnabled: true,
    baseStyle: 'coin',
    baseDiameter: 30,
    baseHeight: 7,
    baseEmblem: 'auto',
    hatEnabled: true,
    hatStyle: 'pawn_cap',
    hatScale: headPreset.hScale,
    hatX: headPreset.x,
    hatY: headPreset.y,
    hatZ: headPreset.z,
    hatRx: headPreset.rx,
    hatRy: headPreset.ry,
    hatRz: headPreset.rz,
    ...overrides
  });

  return {
    pawn: makeRole({
      animalScale: 1.00,
      baseEnabled: false, // Direct animal STL for pawns by default!
      baseStyle: 'coin',
      baseDiameter: 28,
      baseHeight: 5.5,
      hatEnabled: false,
      hatStyle: 'pawn_cap'
    }),
    rook: makeRole({
      animalScale: 1.05,
      baseEnabled: true,
      baseStyle: 'fortress',
      baseDiameter: 32,
      baseHeight: 9.0,
      hatEnabled: true,
      hatStyle: 'rook_turret'
    }),
    knight: makeRole({
      animalScale: 1.08,
      baseEnabled: true,
      baseStyle: 'shield',
      baseDiameter: 32,
      baseHeight: 9.5,
      hatEnabled: true,
      hatStyle: 'knight_helm'
    }),
    bishop: makeRole({
      animalScale: 1.12,
      baseEnabled: true,
      baseStyle: 'mitre',
      baseDiameter: 33,
      baseHeight: 11.0,
      hatEnabled: true,
      hatStyle: 'bishop_mitre'
    }),
    queen: makeRole({
      animalScale: 1.20,
      baseEnabled: true,
      baseStyle: 'coronet',
      baseDiameter: 36,
      baseHeight: 13.0,
      hatEnabled: true,
      hatStyle: 'queen_tiara'
    }),
    king: makeRole({
      animalScale: 1.26,
      baseEnabled: true,
      baseStyle: 'royal',
      baseDiameter: 38,
      baseHeight: 15.0,
      hatEnabled: true,
      hatStyle: 'king_crown'
    })
  };
}

// Application State
const state = {
  activeTeam: 'rabbit',
  activeRole: 'pawn',
  viewMode: 'single', // 'single' | 'lineup' | 'both'
  normPawnHeight: 40, // mm target height for 1.0x pawn animal
  showGizmo: true,
  gizmoMode: 'translate',
  showChessboard: true,
  overhangCheck: false,
  wireframe: false,
  teams: {
    rabbit: {
      name: 'Rabbit',
      // Rabbit & Squirrel STLs face -Y in Z-up -> after Z-up to Y-up (-90 deg X), -Y becomes +Z (facing camera)!
      animalYaw: 0,
      rawGeo: null,       // Centered at bottom (y=0), unscaled native mm
      nativeHeight: 90.77,
      roles: createDefaultRoleConfigs('rabbit')
    },
    squirrel: {
      name: 'Squirrel',
      animalYaw: 0,
      rawGeo: null,
      nativeHeight: 61.65,
      roles: createDefaultRoleConfigs('squirrel')
    }
  }
};

// Three.js Globals
let scene, camera, renderer, orbit, transformControl;
let rootGroup, boardGroup;
let activeHatMesh = null;       // Reference to currently editable hat mesh in 'single' mode
let activeAnimalTransform = null; // Stores scale/offset for mapping gizmo world coords <-> config coords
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
        // Ignore build-plate bottom contact (y <= 0.15mm)
        bool onBuildPlate = vWorldY <= 0.15;
        // n.y < -0.7071 means > 45 deg overhang from vertical!
        vec3 baseCol = vec3(0.78, 0.84, 0.92) * ndl;
        if (!onBuildPlate && n.y < -0.73) {
          // Severe overhang (>47 deg) -> bright slicer red
          baseCol = mix(vec3(0.95, 0.20, 0.18), vec3(1.0, 0.35, 0.2), ndl);
        } else if (!onBuildPlate && n.y < -0.66) {
          // Borderline ~42-47 deg -> warm amber warning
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

/**
 * Decodes base64 string into ArrayBuffer for offline/file:// preloaded STLs.
 */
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
 * resting flat on y = 0 and horizontally centered on its bottom footprint!
 */
function prepareAnimalGeometry(buffer) {
  const raw = stlLoader.parse(buffer);
  const geo = cleanGeo(raw);

  // Rotate Z-up STL into Three.js Y-up (-90° around X: x' = x, y' = z, z' = -y)
  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox();

  const bb = geo.boundingBox;
  const minY = bb.min.y;
  const maxY = bb.max.y;
  const height = Math.max(1, maxY - minY);

  // Compute centroid of bottom 12% slice so the animal stands centered over the pedestal!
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
 * Automatically finds a smart head anchor landing point on the animal mesh!
 * Distinguishes Rabbit (tall vertical ears -> places hat neatly at base of ears / forehead)
 * and Squirrel (curled tail vs head -> places hat on cranial crown).
 */
function autoDetectHeadPlacement(teamKey, roleKey) {
  const team = state.teams[teamKey];
  if (!team.rawGeo) return;

  const normFactor = state.normPawnHeight / team.nativeHeight;
  const yawRad = THREE.MathUtils.degToRad(team.animalYaw);
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);

  const pos = team.rawGeo.attributes.position;
  // Transform sample vertices into normalized pawn space (height = state.normPawnHeight) with team yaw
  // Find highest vertex near X=0 across front vs back Z
  let maxY = 0;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) * normFactor;
    if (y > maxY) maxY = y;
  }

  // Bucket along Z (front-to-back in Three space, where +Z is front toward camera)
  let bestX = 0;
  let bestY = maxY * 0.85;
  let bestZ = 0;

  if (teamKey === 'rabbit' && Math.abs((((team.animalYaw % 360) + 540) % 360) - 180) < 45) {
    // Wait: yaw ~ 0° means ((0 % 360) + 540) % 360 = 180 -> diff from 180 is 0 (< 45)!
    // For Rabbit (yaw ~ 0°): upright ears reach 100% height at Z ~ -3mm; forehead skull sits right in front of ears at ~62% height!
    const targetBandMin = maxY * 0.56;
    const targetBandMax = maxY * 0.66;
    let maxFrontZ = -Infinity;
    let sumX = 0, cnt = 0;
    for (let i = 0; i < pos.count; i += 3) {
      const rx = pos.getX(i) * normFactor;
      const ry = pos.getY(i) * normFactor;
      const rz = pos.getZ(i) * normFactor;
      const wx = rx * cosY + rz * sinY;
      const wz = -rx * sinY + rz * cosY;
      if (ry >= targetBandMin && ry <= targetBandMax && Math.abs(wx) < maxY * 0.10 && wz > 0) {
        if (wz > maxFrontZ) maxFrontZ = wz;
        sumX += wx;
        cnt++;
      }
    }
    bestX = 0;
    bestZ = Number.isFinite(maxFrontZ) ? maxFrontZ * 0.52 : 3.2;
    bestY = maxY * 0.61;
    team.roles[roleKey].hatRx = 8; // Keep tilt <= 8° so combined hat overhang stays strictly < 45° for FDM!
  } else {
    // General / Squirrel scan: look at the front half (wz > 0) and find the highest crown peak near midline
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
      bestX = 0; // Keep centered on head midline!
      bestY = peakY - maxY * 0.035;
      bestZ = peakZ + maxY * 0.015;
    }
    team.roles[roleKey].hatRx = 4; // Keep tilt <= 4° for support-free FDM printing
  }

  const cfg = team.roles[roleKey];
  cfg.hatX = Number(bestX.toFixed(1));
  cfg.hatY = Number(bestZ.toFixed(1)); // UI "Fwd/Back Y" maps to +Z forward
  cfg.hatZ = Number(bestY.toFixed(1)); // UI "Height Z" maps to +Y vertical
}

/**
 * Loads both preloaded Rabbit & Squirrel STLs (works via file:// or http://).
 */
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

    // Run smart head detection across all 6 roles for clean initial headgear placement
    for (const r of ROLES) {
      autoDetectHeadPlacement(key, r);
    }
  }
}

/**
 * Builds the Three.js scene, studio lighting, chessboard reference grid, and transform gizmo.
 */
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

  // Reference Chessboard Floor
  boardGroup = new THREE.Group();
  scene.add(boardGroup);
  buildReferenceBoard();

  // Pieces Root
  rootGroup = new THREE.Group();
  scene.add(rootGroup);

  // Interactive 3D Gizmo for moving/tilting headgear directly in viewport!
  transformControl = new TransformControls(camera, renderer.domElement);
  transformControl.setSize(0.75);
  transformControl.addEventListener('dragging-changed', (e) => {
    orbit.enabled = !e.value;
  });
  transformControl.addEventListener('objectChange', () => {
    if (suppressGizmoSync || !activeHatMesh || !activeAnimalTransform) return;
    const cfg = getActiveConfig();
    const { animalBaseY, roleFactor } = activeAnimalTransform;

    // Convert world mesh position back into role-normalized coordinates
    cfg.hatX = Number((activeHatMesh.position.x / roleFactor).toFixed(1));
    cfg.hatY = Number((activeHatMesh.position.z / roleFactor).toFixed(1));
    cfg.hatZ = Number(((activeHatMesh.position.y - animalBaseY) / roleFactor).toFixed(1));

    cfg.hatRx = Math.round(THREE.MathUtils.radToDeg(activeHatMesh.rotation.x));
    cfg.hatRy = Math.round(THREE.MathUtils.radToDeg(activeHatMesh.rotation.z));
    cfg.hatRz = Math.round(THREE.MathUtils.radToDeg(activeHatMesh.rotation.y));

    syncRightPanelValuesOnly();
    updatePieceStats();
  });
  scene.add(transformControl);

  window.addEventListener('resize', onWindowResize);
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key.toLowerCase() === 'w') setGizmoMode('translate');
    if (e.key.toLowerCase() === 'e') setGizmoMode('rotate');
  });

  animate();
}

function buildReferenceBoard() {
  boardGroup.clear();
  const sqSize = 50; // tournament 50mm chess square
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

  // Highlighted 50x50mm target square ring at origin (for Single Piece mode)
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

/**
 * Constructs a single chess piece (Group for viewport OR baked BufferGeometries for STL export).
 */
function assembleChessPiece(teamKey, roleKey, forExport = false) {
  const team = state.teams[teamKey];
  const cfg = team.roles[roleKey];
  if (!team.rawGeo) return null;

  const pawnScale = state.normPawnHeight / team.nativeHeight;
  const totalAnimalScale = pawnScale * cfg.animalScale;
  const pedestalTopY = (cfg.baseEnabled && cfg.baseStyle !== 'none') ? cfg.baseHeight : 0;
  const animalBaseY = Math.max(0, pedestalTopY - (pedestalTopY > 0 ? cfg.animalSink : 0));

  // 1. Pedestal Base
  const baseGeo = buildPedestalGeometry(cfg);

  // 2. Animal Mesh
  let animalGeo = team.rawGeo;
  const yawRad = THREE.MathUtils.degToRad(team.animalYaw);

  // 3. Headgear
  const hatRawGeo = cfg.hatEnabled ? buildHeadgearGeometry(cfg.hatStyle) : null;
  const hatWorldScale = cfg.hatScale * cfg.animalScale * (state.normPawnHeight / 40);
  const hatPosX = cfg.hatX * cfg.animalScale * (state.normPawnHeight / 40);
  const hatPosZ = cfg.hatY * cfg.animalScale * (state.normPawnHeight / 40);
  const hatPosY = animalBaseY + cfg.hatZ * cfg.animalScale * (state.normPawnHeight / 40);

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
    roleFactor: cfg.animalScale * (state.normPawnHeight / 40),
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

  // Dispose generated base/hat geometries from previous render (keep rawGeo intact!)
  rootGroup.traverse((child) => {
    if (child.isMesh && child.geometry !== state.teams.rabbit.rawGeo && child.geometry !== state.teams.squirrel.rawGeo) {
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
    // 6-piece lineup of active team spaced at 50mm chess squares
    const spacing = 50;
    ROLES.forEach((role, idx) => {
      const built = assembleChessPiece(state.activeTeam, role, false);
      if (built) {
        built.group.position.set((idx - 2.5) * spacing, 0, -25);
        rootGroup.add(built.group);
      }
    });
  } else if (state.viewMode === 'both') {
    // All 12 unique pieces facing off across two ranks!
    const spacing = 50;
    ROLES.forEach((role, idx) => {
      const rBuilt = assembleChessPiece('rabbit', role, false);
      if (rBuilt) {
        rBuilt.group.position.set((idx - 2.5) * spacing, 0, 25);
        rBuilt.group.rotation.y = Math.PI; // Face toward opponent rank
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
  if (state.viewMode === 'single') {
    camera.position.set(0, 68, 138);
    orbit.target.set(0, 28, 0);
  } else if (state.viewMode === 'lineup') {
    camera.position.set(0, 115, 290);
    orbit.target.set(0, 30, -25);
  } else {
    camera.position.set(175, 145, 250);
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

  // Team buttons
  document.getElementById('teamBtn-rabbit').classList.toggle('active', state.activeTeam === 'rabbit');
  document.getElementById('teamBtn-squirrel').classList.toggle('active', state.activeTeam === 'squirrel');
  document.getElementById('uploadTeamLabel').textContent = team.name;

  document.getElementById('inp-animalYaw').value = team.animalYaw;
  document.getElementById('val-animalYaw').textContent = `${team.animalYaw}°`;

  document.getElementById('inp-normHeight').value = state.normPawnHeight;
  document.getElementById('val-normHeight').textContent = `${state.normPawnHeight} mm`;

  // Role buttons
  document.querySelectorAll('.role-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.role === state.activeRole);
  });
  document.querySelectorAll('.active-role-label').forEach((el) => {
    el.textContent = ROLE_INFO[state.activeRole].label;
  });

  // View buttons
  document.getElementById('btnViewSingle').classList.toggle('active', state.viewMode === 'single');
  document.getElementById('btnViewLineup').classList.toggle('active', state.viewMode === 'lineup');
  document.getElementById('btnViewBothTeams').classList.toggle('active', state.viewMode === 'both');

  // Right sidebar
  document.getElementById('chkBaseEnabled').checked = cfg.baseEnabled;
  document.getElementById('baseControlsBody').classList.toggle('disabled', !cfg.baseEnabled);
  document.getElementById('selBaseStyle').value = cfg.baseStyle;
  document.getElementById('selBaseEmblem').value = cfg.baseEmblem;

  document.getElementById('chkHatEnabled').checked = cfg.hatEnabled;
  document.getElementById('hatControlsBody').classList.toggle('disabled', !cfg.hatEnabled);
  document.getElementById('selHatStyle').value = cfg.hatStyle;

  syncRightPanelValuesOnly();
}

function syncRightPanelValuesOnly() {
  const cfg = getActiveConfig();

  document.getElementById('inp-animalScale').value = cfg.animalScale;
  document.getElementById('val-animalScale').textContent = `${cfg.animalScale.toFixed(2)}×`;

  document.getElementById('inp-animalSink').value = cfg.animalSink;
  document.getElementById('val-animalSink').textContent = `${cfg.animalSink.toFixed(1)} mm`;

  document.getElementById('inp-baseDiameter').value = cfg.baseDiameter;
  document.getElementById('val-baseDiameter').textContent = `${cfg.baseDiameter} mm`;

  document.getElementById('inp-baseHeight').value = cfg.baseHeight;
  document.getElementById('val-baseHeight').textContent = `${cfg.baseHeight} mm`;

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

/**
 * Triggers a browser download for a Blob or ArrayBuffer.
 */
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
  // Let UI paint toast before heavy geometry loop
  await new Promise((r) => setTimeout(r, 40));

  const zip = new window.JSZip();
  const manifestLines = [
    'ANIMAL CHESS SET — 3D PRINT MANIFEST',
    '====================================',
    `Normalized Pawn Animal Height: ${state.normPawnHeight} mm`,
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
  // Team Switcher
  document.querySelectorAll('.team-card').forEach((btn) => {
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
    ROLES.forEach((r) => autoDetectHeadPlacement(key, r));
    syncUIFromState();
    rebuildViewport();
    showToast(`Restored original ${state.teams[key].name}.STL`);
  });

  // Animal Facing Yaw & Pawn Height Normalization
  document.getElementById('inp-animalYaw').addEventListener('input', (e) => {
    state.teams[state.activeTeam].animalYaw = Number(e.target.value);
    syncUIFromState();
    rebuildViewport();
  });

  document.getElementById('inp-normHeight').addEventListener('input', (e) => {
    const prev = state.normPawnHeight;
    const next = Number(e.target.value);
    const ratio = next / prev;
    state.normPawnHeight = next;
    // Scale head anchor Z/Y proportionally
    for (const tKey of ['rabbit', 'squirrel']) {
      for (const r of ROLES) {
        const c = state.teams[tKey].roles[r];
        c.hatX = Number((c.hatX * ratio).toFixed(1));
        c.hatY = Number((c.hatY * ratio).toFixed(1));
        c.hatZ = Number((c.hatZ * ratio).toFixed(1));
      }
    }
    syncUIFromState();
    rebuildViewport();
  });

  // Role Selector
  document.querySelectorAll('.role-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeRole = btn.dataset.role;
      syncUIFromState();
      rebuildViewport();
    });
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
    const fresh = createDefaultRoleConfigs(state.activeTeam)[state.activeRole];
    state.teams[state.activeTeam].roles[state.activeRole] = fresh;
    autoDetectHeadPlacement(state.activeTeam, state.activeRole);
    syncUIFromState();
    rebuildViewport();
    showToast(`Reset ${ROLE_INFO[state.activeRole].label} to defaults`);
  });

  const bindCfgSlider = (id, prop) => {
    document.getElementById(id).addEventListener('input', (e) => {
      getActiveConfig()[prop] = Number(e.target.value);
      syncRightPanelValuesOnly();
      rebuildViewport();
    });
  };

  bindCfgSlider('inp-animalScale', 'animalScale');
  bindCfgSlider('inp-animalSink', 'animalSink');
  bindCfgSlider('inp-baseDiameter', 'baseDiameter');
  bindCfgSlider('inp-baseHeight', 'baseHeight');
  bindCfgSlider('inp-hatScale', 'hatScale');
  bindCfgSlider('inp-hatX', 'hatX');
  bindCfgSlider('inp-hatY', 'hatY');
  bindCfgSlider('inp-hatZ', 'hatZ');
  bindCfgSlider('inp-hatRx', 'hatRx');
  bindCfgSlider('inp-hatRy', 'hatRy');
  bindCfgSlider('inp-hatRz', 'hatRz');

  document.getElementById('chkBaseEnabled').addEventListener('change', (e) => {
    const cfg = getActiveConfig();
    cfg.baseEnabled = e.target.checked;
    if (cfg.baseEnabled && cfg.baseStyle === 'none') {
      cfg.baseStyle = 'coin';
    }
    syncUIFromState();
    rebuildViewport();
  });

  document.getElementById('selBaseStyle').addEventListener('change', (e) => {
    const cfg = getActiveConfig();
    cfg.baseStyle = e.target.value;
    if (cfg.baseStyle === 'none') cfg.baseEnabled = false;
    syncUIFromState();
    rebuildViewport();
  });

  document.getElementById('selBaseEmblem').addEventListener('change', (e) => {
    getActiveConfig().baseEmblem = e.target.value;
    rebuildViewport();
  });

  document.getElementById('btnApplyBaseAll').addEventListener('click', () => {
    const otherTeam = state.activeTeam === 'rabbit' ? 'squirrel' : 'rabbit';
    for (const r of ROLES) {
      const src = state.teams[state.activeTeam].roles[r];
      const dst = state.teams[otherTeam].roles[r];
      dst.baseEnabled = src.baseEnabled;
      dst.baseStyle = src.baseStyle;
      dst.baseDiameter = src.baseDiameter;
      dst.baseHeight = src.baseHeight;
      dst.baseEmblem = src.baseEmblem;
      dst.animalScale = src.animalScale;
      dst.animalSink = src.animalSink;
    }
    showToast(`Synced pedestal base styles & heights from ${state.teams[state.activeTeam].name} to ${state.teams[otherTeam].name}!`);
    rebuildViewport();
  });

  document.getElementById('chkHatEnabled').addEventListener('change', (e) => {
    const cfg = getActiveConfig();
    cfg.hatEnabled = e.target.checked;
    if (cfg.hatEnabled && cfg.hatStyle === 'none') {
      cfg.hatStyle = 'pawn_cap';
    }
    syncUIFromState();
    rebuildViewport();
  });

  document.getElementById('selHatStyle').addEventListener('change', (e) => {
    const cfg = getActiveConfig();
    cfg.hatStyle = e.target.value;
    if (cfg.hatStyle === 'none') cfg.hatEnabled = false;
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
