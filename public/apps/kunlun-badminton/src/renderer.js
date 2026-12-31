import { PHYSICS, getFlightRate } from '../shared/physics.js';
import * as THREE from '../vendor/three.module.js';
import { buildCourtScene, buildShuttleMesh, COURT_DIMENSIONS } from './court_mesh.js';
import { buildPlayerMesh } from './player_mesh.js';
import { createVfxSystem } from './vfx.js';
import { getCharacterById } from './profile.js';

// Approximate 5600 K after broadcast white balance. The reflection capture and
// the live spots share the same four banks on the two sideline gantries.
const MATCH_WHITE = 0xfff7ed;
const BANK_INTENSITY = 150;
const BURST_DURATION = 0.55;
const HIT_STOP_MS = 45;
const CAMERA_MODES = ['behind', 'broadcast', 'low', 'sideline'];
const CAMERA_TRANSITION = 0.45;
const LIGHT_BANKS = [
  [-5, 9.85, -4.65], [5, 9.85, -4.65],
  [-5, 9.85, 4.65], [5, 9.85, 4.65],
];

// Vertical FOV in degrees, position and target in court metres.
function cameraProfile(mode, aspect) {
  const portrait = aspect < 0.85;
  const squareBoost = Math.max(0, 1.35 - aspect) * 7.5;
  // These two views are width-limited. Keep the same horizontal coverage on tablets.
  const portraitFov = degrees => THREE.MathUtils.radToDeg(2 * Math.atan(
    Math.tan(THREE.MathUtils.degToRad(degrees / 2)) * (390 / 844) / aspect
  ));
  const shot = (fov, x, y, z, tx, ty, tz) => ({
    fov,
    position: new THREE.Vector3(x, y, z),
    lookAt: new THREE.Vector3(tx, ty, tz),
  });

  switch (mode) {
    case 'broadcast':
      return portrait
        ? shot(42.5, 0, 13.1, 20.8, 0, 0.1, 1.45)
        : shot(31.5 + squareBoost, 0, 11.8, 18.8, 0, 1.17, 1.1);
    case 'low':
      return portrait
        ? shot(portraitFov(95), 0.85, 2.55, 13.1, -0.65, 1.45, 0.2)
        : shot(54 + squareBoost, 0.85, 2.35, 11.5, -0.95, 1.56, 0.3);
    case 'sideline':
      return portrait
        ? shot(portraitFov(91), 16.6, 9.8, 0.85, 0, 0.75, 0.05)
        : shot(46 + squareBoost, 12.4, 6.65, 1.55, 0.1, 1.25, 0.1);
    default: {
      // Preserve the original touch zone and continuous portrait adjustment.
      if (!portrait) return shot(46 + squareBoost, 0, 7.6, 14.2, 0, 0.65, 0.1);
      const t = Math.max(0, (aspect - 0.47) / 0.38);
      const extra = THREE.MathUtils.clamp((0.47 - aspect) * 44, 0, 8);
      return shot(51 + extra - t * 4.5, 0, 11.4 - t * 1.5, 17.3 - t * 1.7,
        0, -0.1 + t * 0.35, 0.9 - t * 0.4);
    }
  }
}

// Bake only the light boxes and venue bounce planes, so animated court elements never enter the reflection map.
function createArenaEnvironment(renderer, themeId = 'open') {
  const isNeon = themeId === 'neon';
  const isCampus = themeId === 'campus';

  const arena = new THREE.Scene();
  arena.background = new THREE.Color(isNeon ? 0x0a0f1c : isCampus ? 0x28211b : 0x101929);
  const box = new THREE.BoxGeometry();

  const overheadColor = isNeon ? 0xf0f6ff : isCampus ? 0xfff0d4 : MATCH_WHITE;
  const overheadGain = isNeon ? 7.8 : isCampus ? 5.2 : 9.0;
  const overhead = new THREE.MeshBasicMaterial({
    color: new THREE.Color(overheadColor).multiplyScalar(overheadGain),
    toneMapped: false,
  });
  const sidelineLeft = new THREE.MeshBasicMaterial({
    color: isNeon
      ? new THREE.Color(0.14, 0.44, 0.54)
      : isCampus
        ? new THREE.Color(0.18, 0.24, 0.20)
        : new THREE.Color(0.32, 0.46, 0.64),
  });
  const sidelineRight = new THREE.MeshBasicMaterial({
    color: isNeon
      ? new THREE.Color(0.46, 0.16, 0.34)
      : isCampus
        ? new THREE.Color(0.18, 0.24, 0.20)
        : new THREE.Color(0.32, 0.46, 0.64),
  });
  const floor = new THREE.MeshBasicMaterial({
    color: isNeon ? 0x0e222a : isCampus ? 0x7c5534 : 0x164835,
  });
  const clerestory = isCampus
    ? new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xffe9c2).multiplyScalar(2.2),
        toneMapped: false,
      })
    : null;

  function addBox(material, x, y, z, width, height, depth) {
    const panel = new THREE.Mesh(box, material);
    panel.position.set(x, y, z);
    panel.scale.set(width, height, depth);
    arena.add(panel);
  }

  let generator;
  try {
    // Some headless contexts expose WebGL 2 without renderable half-float textures.
    const extensions = renderer.extensions;
    if (!extensions.has('EXT_color_buffer_float') && !extensions.has('EXT_color_buffer_half_float')) {
      return null;
    }

    // Split strips resolve on glossy racket frames and blend on matte PVC / satin maple.
    for (const [x, y, z] of LIGHT_BANKS) {
      addBox(overhead, x - 0.32, y, z, 0.48, 0.1, 4.4);
      addBox(overhead, x + 0.32, y, z, 0.48, 0.1, 4.4);
    }
    addBox(sidelineLeft, -6.45, 0.65, 0, 0.1, 0.48, 18.8);
    addBox(sidelineRight, 6.45, 0.65, 0, 0.1, 0.48, 18.8);
    if (clerestory) {
      // Soft afternoon daylight clerestory windows on upper-left and far gym walls
      addBox(clerestory, -12.8, 8.4, -1.0, 0.1, 2.2, 16.0);
      addBox(clerestory, 0, 8.6, -15.0, 18.0, 2.2, 0.1);
    }
    addBox(floor, 0, -1.5, 0, 8.56, 0.1, 16.46);
    generator = new THREE.PMREMGenerator(renderer);
    return generator.fromScene(arena);
  } catch (error) {
    // A failed cube capture can leave a face bound instead of the canvas.
    renderer.setRenderTarget(null);
    console.warn('Arena reflections unavailable, using direct lighting.', error);
    return null;
  } finally {
    generator?.dispose();
    box.dispose();
    overhead.dispose();
    sidelineLeft.dispose();
    sidelineRight.dispose();
    floor.dispose();
    clerestory?.dispose();
  }
}

function createShadowDotTexture() {
  if (typeof document === 'undefined' || !document.createElement) {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(4, 12, 20, 0.62)');
  grad.addColorStop(0.55, 'rgba(4, 12, 20, 0.24)');
  grad.addColorStop(1, 'rgba(4, 12, 20, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function createLandingFillTexture() {
  if (typeof document === 'undefined' || !document.createElement) {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
  grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.16)');
  grad.addColorStop(0.85, 'rgba(255, 255, 255, 0.35)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Create the complete Three.js badminton renderer with portrait-first adaptive camera and hit VFX.
 */
export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(
    Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2)
  );
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  // Since r186 the soft disk filter is part of PCFShadowMap (vendored r188).
  renderer.shadowMap.type = Number(THREE.REVISION) >= 186
    ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.fog = new THREE.FogExp2();

  const pmremCache = {};
  let pmremSupported = true;
  function getArenaEnvironment(themeId) {
    if (!pmremSupported) return null;
    if (pmremCache[themeId] !== undefined) return pmremCache[themeId];
    const target = createArenaEnvironment(renderer, themeId);
    if (!target) {
      pmremSupported = false;
      return null;
    }
    pmremCache[themeId] = target;
    return target;
  }
  scene.environment = getArenaEnvironment('open')?.texture ?? null;

  // Camera
  const camera = new THREE.PerspectiveCamera(51, 390 / 844, 0.1, 120);
  scene.userData.camera = camera; // Orient VFX ribbons and flashes in every camera mode.

  const hemiLight = new THREE.HemisphereLight();
  hemiLight.position.set(0, 14, 0);
  // One shadow pass for the entire rig. Keeping -Z up in light space aligns
  // the long axis of the map with the sidelines, even with an angled key.
  const mainLight = new THREE.DirectionalLight();
  mainLight.castShadow = true;
  const shadow = mainLight.shadow;
  shadow.mapSize.set(2048, 2048);
  shadow.camera.up.set(0, 0, -1);
  Object.assign(shadow.camera, { left: -6, right: 6, bottom: -9, top: 9, near: 5, far: 28 });
  shadow.camera.updateProjectionMatrix();
  shadow.bias = -0.00012;
  shadow.normalBias = 0.006;
  shadow.radius = 2.2;
  scene.add(hemiLight, mainLight);

  const matchLights = new THREE.Group();
  const bankSpots = [];
  for (const [x, y, z] of LIGHT_BANKS) {
    // Overlap the feathered edges at the net and taper off before the stands.
    const spot = new THREE.SpotLight(MATCH_WHITE, BANK_INTENSITY, 19, 0.59, 0.54, 2);
    spot.position.set(x, y, z);
    spot.target.position.set(Math.sign(x) * 1.25, 0, Math.sign(z) * 4.1);
    matchLights.add(spot, spot.target);
    bankSpots.push(spot);
  }
  scene.add(matchLights);

  const rimLight = new THREE.DirectionalLight();
  const courtFill = new THREE.PointLight(0xffffff, 1, 24, 1.6);
  courtFill.position.set(0, 8.8, 0);
  scene.add(rimLight, courtFill);

  // 1. Court, Net & Arena
  const courtScene = buildCourtScene(THREE);
  scene.add(courtScene.group);
  const audience = courtScene.group.getObjectByName('StadiumAudience');

  // Theme lighting presets synchronized with courtScene.setTheme(themeId)
  // All three venues share v1.6 realistic BWF broadcast PBR lighting discipline:
  // neutral match key + feathered overhead banks + tailored PMREM so 7.5-head athletes'
  // skin tones, jerseys, and grounded shadows stay natural and sculptural without glare.
  const THEME_LIGHTING = {
    open: {
      background: 0x050914,
      fogColor: 0x070d18,
      fogDensity: 0.0155,
      hemiSky: 0xdceaff,
      hemiGround: 0x425850,
      hemiIntensity: 0.36,
      mainColor: MATCH_WHITE,
      mainIntensity: 1.6,
      mainPos: [4, 12, 6.5],
      bankColor: MATCH_WHITE,
      bankIntensity: BANK_INTENSITY,
      rimColor: 0xdce8f8,
      rimIntensity: 0.14,
      rimPos: [-6.5, 9.0, -9.0],
      fillColor: 0xffffff,
      fillIntensity: 0,
      audienceScalar: 0.16,
      envIntensity: 0.42,
      exposurePmrem: 1.1,
      exposureDirect: 1.15,
    },
    neon: {
      background: 0x04070e,
      fogColor: 0x060a14,
      fogDensity: 0.015,
      hemiSky: 0xc8dcf2,
      hemiGround: 0x26293a,
      hemiIntensity: 0.3,
      mainColor: 0xf7faff,
      mainIntensity: 1.48,
      mainPos: [4.2, 12.5, 6.2],
      bankColor: 0xf0f6ff,
      bankIntensity: 142,
      rimColor: 0x8cd8eb,
      rimIntensity: 0.34,
      rimPos: [-7.5, 7.8, -9.2],
      fillColor: 0xffffff,
      fillIntensity: 0,
      audienceScalar: 0.14,
      envIntensity: 0.4,
      exposurePmrem: 1.08,
      exposureDirect: 1.14,
    },
    campus: {
      background: 0x18130f,
      fogColor: 0x1f1914,
      fogDensity: 0.0082,
      hemiSky: 0xfff3de,
      hemiGround: 0x6e4e32,
      hemiIntensity: 0.5,
      mainColor: 0xfff0d4,
      mainIntensity: 1.42,
      mainPos: [-5.2, 13.5, 5.8],
      bankColor: 0xfff2dc,
      bankIntensity: 112,
      rimColor: 0xffe8c4,
      rimIntensity: 0.22,
      rimPos: [7.5, 9.5, -8.5],
      fillColor: 0xffffff,
      fillIntensity: 0,
      audienceScalar: 0.36,
      envIntensity: 0.36,
      exposurePmrem: 1.0,
      exposureDirect: 1.06,
    },
  };

  let baseKeyIntensity = 1.6;
  let baseBankIntensity = BANK_INTENSITY;
  function setTheme(themeId) {
    const activeTheme = courtScene.setTheme?.(themeId) || 'open';
    const preset = THEME_LIGHTING[activeTheme] || THEME_LIGHTING.open;

    if (scene.background?.isColor) {
      scene.background.setHex(preset.background);
    } else {
      scene.background = new THREE.Color(preset.background);
    }

    if (scene.fog) {
      scene.fog.color.setHex(preset.fogColor);
      if ('density' in scene.fog) {
        scene.fog.density = preset.fogDensity;
      }
    }

    hemiLight.color.setHex(preset.hemiSky);
    hemiLight.groundColor.setHex(preset.hemiGround);
    hemiLight.intensity = preset.hemiIntensity * 1.13;

    mainLight.color.setHex(preset.mainColor);
    baseKeyIntensity = mainLight.intensity = preset.mainIntensity * 0.96;
    mainLight.position.fromArray(preset.mainPos);

    baseBankIntensity = preset.bankIntensity ?? BANK_INTENSITY;
    matchLights.visible = baseBankIntensity > 0;
    for (const spot of bankSpots) {
      spot.color.setHex(preset.bankColor ?? MATCH_WHITE);
      spot.intensity = baseBankIntensity;
    }

    const rimInt = preset.rimIntensity || 0;
    rimLight.visible = rimInt > 0;
    if (rimLight.visible) {
      rimLight.color.setHex(preset.rimColor ?? 0xffffff);
      rimLight.intensity = rimInt * 1.24;
      if (preset.rimPos) rimLight.position.fromArray(preset.rimPos);
    }

    const fillInt = preset.fillIntensity || 0;
    courtFill.visible = fillInt > 0;
    if (courtFill.visible) {
      courtFill.color.setHex(preset.fillColor ?? 0xffffff);
      courtFill.intensity = fillInt;
    }

    // Attenuate the white base of the instanced crowd per venue so the court & shuttle stay primary.
    const audienceScalar = preset.audienceScalar ?? 0.16;
    audience?.traverse((obj) => {
      if (obj.isInstancedMesh) obj.material.color.setScalar(audienceScalar);
    });

    const envTarget = getArenaEnvironment(activeTheme);
    scene.environment = envTarget?.texture ?? null;
    scene.environmentIntensity = preset.envIntensity;
    renderer.toneMappingExposure = envTarget ? preset.exposurePmrem : preset.exposureDirect;

    return activeTheme;
  }

  function getTheme() {
    return courtScene.getTheme?.() || 'open';
  }

  setTheme('open');

  // 2. Players
  let doubles = false;
  function createSlot(side, partner = false) {
    const near = side === 'near';
    const config = {
      side, primaryColor: near ? 0x0ea5e9 : 0xe11d48, accentColor: 0xf8fafc,
      handedness: 'right', characterId: null, number: partner ? (near ? '8' : '10') : undefined,
    };
    const mesh = buildPlayerMesh(THREE, config);
    mesh.group.position.set(partner ? (near ? 1.5 : -1.5) : 0, 0, near ? 4.8 : -4.8);
    mesh.group.visible = !partner;
    scene.add(mesh.group);
    return { mesh, config, body: mesh.group.getObjectByName('Pelvis'),
      remaining: 0, dir: new THREE.Vector3(), footwork: null };
  }
  const players = {
    near: createSlot('near'), far: createSlot('far'),
    nearPartner: createSlot('near', true), farPartner: createSlot('far', true),
  };
  const slots = new Map(Object.entries(players));
  slots.set('near_1', players.near).set('near_2', players.nearPartner);
  slots.set('far_1', players.far).set('far_2', players.farPartner);

  function disposeObjectResources(root) {
    if (!root) return;
    const resources = new Set();
    root.traverse((obj) => {
      if (obj.isInstancedMesh) resources.add(obj);
      if (obj.shadow) resources.add(obj.shadow);
      if (obj.geometry) resources.add(obj.geometry);
      if (!obj.material) return;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const material of materials) {
        if (!material || resources.has(material)) continue;
        resources.add(material);
        for (const value of Object.values(material)) {
          if (value?.isTexture) resources.add(value);
        }
      }
    });
    for (const resource of resources) resource.dispose();
  }

  function resolveColorHex(value, fallback) {
    if (value == null) return fallback;
    try {
      return new THREE.Color(value).getHex();
    } catch {
      return fallback;
    }
  }

  function setPlayerColors(side, primaryColor, accentColor) {
    const slot = slots.get(side) ?? players.near;
    const current = slot.config;
    let { characterId, handedness } = current;
    let rawPrimary = primaryColor;
    let rawAccent = accentColor;
    if (primaryColor && typeof primaryColor === 'object' && !primaryColor.isColor) {
      const character = primaryColor.characterId ? getCharacterById(primaryColor.characterId) : null;
      characterId = primaryColor.characterId ?? characterId;
      handedness = primaryColor.handedness ?? character?.handedness ?? handedness;
      rawPrimary = primaryColor.primaryColor ?? primaryColor.primary ?? character?.primaryColor;
      rawAccent = primaryColor.accentColor ?? primaryColor.accent ?? accentColor ?? character?.accentColor;
    }
    // Equipment-only changes preserve the animated rig, trail and footwork.
    if (primaryColor?.racket !== undefined) {
      current.racket = primaryColor.racket;
      slot.mesh.applyRacketVisual(current.racket);
    }
    const nextPrimary = resolveColorHex(rawPrimary, current.primaryColor);
    const nextAccent = resolveColorHex(rawAccent, current.accentColor);
    if (nextPrimary === current.primaryColor && nextAccent === current.accentColor &&
        characterId === current.characterId && handedness === current.handedness) return;

    const config = { ...current, primaryColor: nextPrimary, accentColor: nextAccent, characterId, handedness };
    const rebuilt = buildPlayerMesh(THREE, config);
    const old = slot.mesh.group;
    rebuilt.group.position.copy(old.position);
    rebuilt.group.visible = old.visible;
    scene.remove(old);
    disposeObjectResources(old);
    scene.add(rebuilt.group);
    slot.mesh = rebuilt;
    slot.body = rebuilt.group.getObjectByName('Pelvis');
    slot.config = config;
    slot.remaining = 0;
  }

  function applyRacketVisual(side, racket) {
    if (slots.has(side)) setPlayerColors(side, { racket });
  }

  function setPlayersConfig(config = {}) {
    for (const [key, options] of Object.entries(config)) {
      if (options && slots.has(key)) setPlayerColors(key, options);
    }
  }

  // 3. Shuttlecock + Ground Shadow
  const shuttleMesh = buildShuttleMesh(THREE);
  const body = shuttleMesh.group.getObjectByName('SpinningBody');
  const vanes = body.getObjectByName('Feathers');
  const shafts = body.getObjectByName('Quills');
  const tilt = new THREE.Matrix4();
  const vaneMatrix = new THREE.Matrix4();
  const cleanFeather = vanes.material.color.clone();
  let wasFrayed = false;

  function updateFeathers(shuttle) {
    // 与物理层的 0–100 耐久度和呲毛阈值一致。
    const d = shuttle.durability;
    const remaining = Number.isFinite(d) ? d / 100 : 1;
    const frayed = shuttle.frayed ?? remaining <= 0.35;
    if (!frayed && !wasFrayed) return;
    wasFrayed = frayed;
    const wear = frayed ? 0.65 + 0.35 * THREE.MathUtils.clamp(1 - remaining, 0, 1) : 0;
    vanes.material.color.copy(cleanFeather).multiplyScalar(1 - 0.12 * wear);
    vanes.material.opacity = 0.94 - 0.11 * wear;
    const flutter = shuttle.inFlight ? wear : 0;
    body.rotation.x = flutter * 0.063 * Math.sin(elapsedTime * 23);
    body.rotation.y = flutter * 0.048 * Math.cos(elapsedTime * 17);
    for (let i = 0; i < vanes.count; i++) {
      const angle = -wear * (0.16 + 0.075 * Math.sin(i * 8.3))
        + flutter * 0.035 * Math.sin(elapsedTime * 111 + i * 2.4);
      // 绕末道绑线旋转，羽片和羽轴共用同一变换。
      tilt.makeRotationY(angle);
      const x = 0.0105 + 0.019 * 0.34;
      const z = -0.011;
      const sin = Math.sin(angle), delta = 1 - Math.cos(angle);
      tilt.setPosition(x * delta - z * sin, 0, z * delta + x * sin);
      vaneMatrix.makeRotationZ(i * 2 * Math.PI / vanes.count).multiply(tilt);
      vanes.setMatrixAt(i, vaneMatrix);
      shafts.setMatrixAt(i, vaneMatrix);
    }
    vanes.instanceMatrix.needsUpdate = shafts.instanceMatrix.needsUpdate = true;
  }

  shuttleMesh.group.position.set(0, 1.2, 4.5);
  scene.add(shuttleMesh.group);

  const shadowDotTex = createShadowDotTexture();
  const shuttleShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.55, 0.55),
    new THREE.MeshBasicMaterial({
      map: shadowDotTex,
      color: 0x000000,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    })
  );
  shuttleShadow.rotation.x = -Math.PI / 2;
  shuttleShadow.position.y = 0.01;
  scene.add(shuttleShadow);

  // 4. The VFX system owns all flight trails and impact effects.
  const vfx = createVfxSystem(THREE, scene);
  let wasInFlight = false;
  let wasServing = false;
  let lastHitTime;

  // 5. Real-Time Ground Landing Prediction Ring (high-contrast cyan/amber reticle, distinct from green stamina ring)
  const landingGroup = new THREE.Group();
  landingGroup.visible = false;
  landingGroup.position.y = 0.019;
  landingGroup.renderOrder = 4;

  const landingFillTex = createLandingFillTexture();
  const landingFillMat = new THREE.MeshBasicMaterial({
    map: landingFillTex,
    color: 0x06b6d4,
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const landingFillDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(1.12, 1.12),
    landingFillMat
  );
  landingFillDisc.rotation.x = -Math.PI / 2;
  landingGroup.add(landingFillDisc);

  // Dark contrast halo beneath outer ring so cyan/amber outlines pop on bright court lines and green floor.
  const landingBackdropMat = new THREE.MeshBasicMaterial({
    color: 0x030b14,
    transparent: true,
    opacity: 0.62,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const landingBackdropRing = new THREE.Mesh(
    new THREE.RingGeometry(0.415, 0.585, 44),
    landingBackdropMat
  );
  landingBackdropRing.rotation.x = -Math.PI / 2;
  landingBackdropRing.position.y = -0.001;
  landingGroup.add(landingBackdropRing);

  // Only the fill glows. Keep the outlines legible against bright court reflections.
  const landingOuterMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.96,
    side: THREE.DoubleSide,
    toneMapped: false,
    depthWrite: false,
  });
  const landingOuterRing = new THREE.Mesh(
    new THREE.RingGeometry(0.45, 0.545, 44),
    landingOuterMat
  );
  landingOuterRing.rotation.x = -Math.PI / 2;
  landingGroup.add(landingOuterRing);
  const positionRing = new THREE.Mesh(new THREE.RingGeometry(0.77, 0.86, 56), landingOuterMat.clone());
  positionRing.rotation.x = -Math.PI / 2;
  landingGroup.add(positionRing);

  const sweetGold = new THREE.Color(0xffda48);
  const landingInnerMat = new THREE.MeshBasicMaterial({
    color: 0x67e8f9,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    toneMapped: false,
    depthWrite: false,
  });
  const landingInnerRing = new THREE.Mesh(
    new THREE.RingGeometry(0.24, 0.315, 36),
    landingInnerMat
  );
  landingInnerRing.rotation.x = -Math.PI / 2;
  landingInnerRing.position.y = 0.002;
  landingGroup.add(landingInnerRing);

  // 4 rotating timing bracket ticks (highlight during perfect/parry windows)
  const tickGroup = new THREE.Group();
  tickGroup.position.y = 0.004;
  const tickMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0,
    toneMapped: false,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  for (let i = 0; i < 4; i++) {
    const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.06), tickMat);
    const angle = (i * Math.PI) / 2;
    tick.position.set(Math.cos(angle) * 0.63, 0, Math.sin(angle) * 0.63);
    tick.rotation.x = -Math.PI / 2;
    tick.rotation.z = -angle;
    tickGroup.add(tick);
  }
  landingGroup.add(tickGroup);
  scene.add(landingGroup);

  // Match state is mutated in place. Compare the displayed values, not the object.
  let lastNearScore;
  let lastFarScore;
  let lastRallyCount;

  // Camera layout & smooth tracking state
  const camState = {
    width: 390,
    height: 844,
    aspect: 390 / 844,
    mode: 'portrait',
    courtLift: 0,
    cameraMode: 'behind',
    fov: 51,
    zoomDegrees: 0,
    targetZoomDegrees: 0,
    pulseZoom: 0,
    pulsePeak: 0,
    pulseElapsed: 0,
    pulseDuration: 0.36,
    basePos: new THREE.Vector3(),
    baseLookAt: new THREE.Vector3(),
    currentPos: new THREE.Vector3(),
    currentLookAt: new THREE.Vector3(),
    trackX: 0,
  };

  // Screen shake state
  const shakeState = {
    intensity: 0,
    duration: 0.22,
    elapsed: 0,
  };

  let elapsedTime = 0;
  const burstFocus = new THREE.Vector3();
  let burstAge = BURST_DURATION;
  let push = 0;
  let captureHit = false;
  let holdUntil = 0;
  let holdRemaining = 0;

  // 真实时间驱动运镜和灯光，局部慢动作只影响动作与粒子，不改变联机物理时钟。
  function updateBurst(dt) {
    if (burstAge >= BURST_DURATION) return dt;
    burstAge = Math.min(BURST_DURATION, burstAge + dt);
    const smooth = THREE.MathUtils.smoothstep;
    push = smooth(burstAge, 0, 0.17) * (1 - smooth(burstAge, 0.17, BURST_DURATION));
    const flash = smooth(burstAge, 0, 0.032) * (1 - smooth(burstAge, 0.032, 0.21));
    mainLight.intensity = baseKeyIntensity * (1 + 0.76 * flash);
    for (const spot of bankSpots) spot.intensity = baseBankIntensity * (1 + 1.1 * flash);
    const air = smooth(burstAge, 0.085, 0.145) * (1 - smooth(burstAge, 0.29, 0.40));
    return dt * (1 - 0.7 * air);
  }

  // Cinematic broadcast close-up camera state for slow-motion highlight replays
  const replayCam = {
    active: false,
    sideSign: 1,
    hitterSign: 1,
    shotType: 'smash',
    elapsed: 0,
    lastProgress: 0,
    highlightRef: null,
    lastReplay: null,
    exitElapsed: CAMERA_TRANSITION,
    exitDuration: CAMERA_TRANSITION,
    hitPos: new THREE.Vector3(0, 1.8, 2.2),
    pos: new THREE.Vector3(5.2, 1.75, 2.6),
    lookAt: new THREE.Vector3(0, 1.5, 0),
    targetPos: new THREE.Vector3(),
    targetLookAt: new THREE.Vector3(),
    shuttleTmp: new THREE.Vector3(),
    fov: 34,
  };

  function resolveReplayHitPos(replay, frameState, out) {
    const raw = replay?.highlight?.hitPos || replay?.hitPos || frameState?.shuttle?.pos;
    const side = replay?.highlight?.side || replay?.side;
    const fallbackZ = side === 'far' ? -2.2 : 2.2;
    const x = Number.isFinite(Number(raw?.x)) ? THREE.MathUtils.clamp(Number(raw.x), -3.5, 3.5) : 0;
    const y = Number.isFinite(Number(raw?.y)) ? THREE.MathUtils.clamp(Number(raw.y), 0.45, 3.8) : 1.8;
    const z = Number.isFinite(Number(raw?.z)) ? THREE.MathUtils.clamp(Number(raw.z), -6.6, 6.6) : fallbackZ;
    return out.set(x, y, z);
  }

  function resolveReplayProgress(replay) {
    if (Number.isFinite(Number(replay?.progress))) {
      return THREE.MathUtils.clamp(Number(replay.progress), 0, 1);
    }
    const elapsed = Number(replay?.elapsed);
    const duration = Number(replay?.duration);
    if (Number.isFinite(elapsed) && Number.isFinite(duration) && duration > 0) {
      return THREE.MathUtils.clamp(elapsed / duration, 0, 1);
    }
    return THREE.MathUtils.clamp(replayCam.elapsed / 2.2, 0, 1);
  }

  function initReplayClip(replay, frameState, resetPose) {
    resolveReplayHitPos(replay, frameState, replayCam.hitPos);
    const side = replay?.highlight?.side || replay?.side || (replayCam.hitPos.z < 0 ? 'far' : 'near');
    replayCam.hitterSign = side === 'far' ? -1 : 1;
    // Choose the opposite sideline when off-center for safe viewing distance, or the open forehand side near center.
    replayCam.sideSign = Math.abs(replayCam.hitPos.x) > 0.45
      ? (replayCam.hitPos.x > 0 ? -1 : 1)
      : (side === 'far' ? -1 : 1);
    replayCam.shotType = String(replay?.highlight?.shotType || replay?.highlight?.reason || 'smash').toLowerCase();
    replayCam.highlightRef = replay?.highlight || null;
    replayCam.elapsed = 0;
    replayCam.lastProgress = resolveReplayProgress(replay);
    if (resetPose) {
      replayCam.pos.copy(camera.position);
      replayCam.lookAt.copy(camState.currentLookAt);
      replayCam.fov = camera.fov;
    }
  }

  function clampSafeReplayPos(pos, sideSign) {
    // Never clip floor (keep at least 1.4m above court surface).
    if (pos.y < 1.4) pos.y = 1.4;
    // Never clip net (|x| <= 3.05, z = 0, y <= 1.55) or umpire/service chairs (x = ±3.84, z = 0).
    if (Math.abs(pos.z) < 0.9 && Math.abs(pos.x) < 4.7) {
      if (pos.y < 2.15) {
        pos.x = sideSign * Math.max(4.75, Math.abs(pos.x));
      }
    }
    // Keep longitudinal bounds inside the arena bowl.
    pos.z = THREE.MathUtils.clamp(pos.z, -7.8, 7.8);
  }

  function beginReplay(replay, frameState) {
    replayCam.active = true;
    replayCam.lastReplay = replay;
    replayCam.exitElapsed = replayCam.exitDuration;
    transition = null;
    holdRemaining = 0;
    captureHit = false;
    initReplayClip(replay, frameState, true);
  }

  function endReplay() {
    if (!replayCam.active) return;
    replayCam.active = false;
    replayCam.lastReplay = null;
    replayCam.highlightRef = null;
    camState.basePos.copy(replayCam.pos);
    camState.baseLookAt.copy(replayCam.lookAt);
    camState.fov = replayCam.fov;
    camState.trackX = 0;
    camState.zoomDegrees = 0;
    camState.pulseZoom = 0;
    replayCam.exitElapsed = 0;
    replayCam.exitDuration = CAMERA_TRANSITION;
    transition = {
      elapsed: 0,
      position: replayCam.pos.clone(),
      lookAt: replayCam.lookAt.clone(),
      fov: replayCam.fov,
      target: matchCameraProfile(),
    };
  }

  // Keep the unshaken pose separate so rapid cuts never bake in a hit or zoom.
  let transition = null;
  function getCameraMode() {
    return camState.cameraMode;
  }

  function matchCameraProfile() {
    const profile = cameraProfile(camState.cameraMode, camState.aspect);
    // Dolly along the viewing axis, preserving the portrait touch target.
    if (doubles) profile.position.lerp(profile.lookAt, -0.12);
    return profile;
  }

  function setMatchFormat(format) {
    const next = format === 'doubles';
    if (next !== doubles) {
      doubles = next;
      for (const slot of [players.nearPartner, players.farPartner]) {
        slot.mesh.group.visible = doubles;
        slot.remaining = 0;
        slot.footwork = null;
      }
      courtScene.setMatchFormat?.(format);
      applyCameraProfile(camState.width, camState.height);
    }
    return doubles ? 'doubles' : 'singles';
  }

  function setCameraMode(mode) {
    const next = CAMERA_MODES.includes(mode) ? mode : 'behind';
    if (next !== camState.cameraMode) {
      camState.cameraMode = next;
      if (!replayCam.active) {
        transition = {
          elapsed: 0,
          position: camState.basePos.clone(),
          lookAt: camState.baseLookAt.clone(),
          fov: camState.fov,
          target: matchCameraProfile(),
        };
      }
    }
    return next;
  }

  function cycleCameraMode() {
    const index = CAMERA_MODES.indexOf(camState.cameraMode);
    return setCameraMode(CAMERA_MODES[(index + 1) % CAMERA_MODES.length]);
  }

  function advanceCamera(dt) {
    if (!transition) return;
    transition.elapsed += dt;
    if (transition.elapsed === 0) return;
    const t = Math.min(1, transition.elapsed / CAMERA_TRANSITION);
    const ease = 1 - Math.pow(1 - t, 3);
    const { position, lookAt, fov, target } = transition;
    const to = target.position;
    // Orbit around the court along the shortest angular arc instead of cutting across a baseline corner or net.
    const fromAngle = Math.atan2(position.x, position.z);
    let deltaAngle = Math.atan2(to.x, to.z) - fromAngle;
    if (deltaAngle > Math.PI) deltaAngle -= Math.PI * 2;
    else if (deltaAngle < -Math.PI) deltaAngle += Math.PI * 2;
    const angle = fromAngle + deltaAngle * ease;
    const radius = THREE.MathUtils.lerp(Math.hypot(position.x, position.z), Math.hypot(to.x, to.z), ease);
    camState.basePos.set(radius * Math.sin(angle), THREE.MathUtils.lerp(position.y, to.y, ease),
      radius * Math.cos(angle));
    camState.baseLookAt.lerpVectors(lookAt, target.lookAt, ease);
    camState.fov = THREE.MathUtils.lerp(fov, target.fov, ease);
    if (t === 1) {
      camState.basePos.copy(to);
      transition = null;
    }
  }

  // Measure both screen axes at each vertex's own depth, after follow, push and roll.
  const { HALF_DOUBLES_WIDTH, HALF_LENGTH, NET_HEIGHT_POST } = COURT_DIMENSIONS;
  const courtBounds = new THREE.Box3(
    new THREE.Vector3(-HALF_DOUBLES_WIDTH - 0.03, 0, -HALF_LENGTH - 0.03),
    new THREE.Vector3(HALF_DOUBLES_WIDTH + 0.03, 0, HALF_LENGTH + 0.03)
  );
  const netBounds = new THREE.Box3(
    new THREE.Vector3(-HALF_DOUBLES_WIDTH - 0.25, 0, -0.18),
    new THREE.Vector3(HALF_DOUBLES_WIDTH + 0.25, NET_HEIGHT_POST + 0.05, 0.18)
  );
  const subjectBounds = new THREE.Box3();
  const corner = new THREE.Vector3();
  function requiredTan({ min, max }) {
    let limit = 0;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z)
        .applyMatrix4(camera.matrixWorldInverse);
      // Keep the upper HUD and lower touch controls outside the playable frame.
      // The shifted center is at 40% height. Allow 28.5% above and 25% below.
      const vertical = camState.courtLift ? (corner.y > 0 ? 0.57 : 0.5) : 1;
      const extent = Math.max(Math.abs(corner.x) / camState.aspect, Math.abs(corner.y) / vertical);
      limit = Math.max(limit, extent / -corner.z);
    }
    return limit;
  }

  function playerTan({ mesh: player, body = player.group }) {
    // The pelvis subtree contains the entire animated body and racket, without VFX.
    body.updateWorldMatrix(true, false);
    subjectBounds.setFromObject(body);
    const { x, z } = player.group.position;
    subjectBounds.expandByPoint(corner.set(x, 2.25, z));
    return requiredTan(subjectBounds);
  }

  function updateLens() {
    camera.updateMatrixWorld();
    let fov;
    if (replayCam.active) {
      // Telephoto broadcast close-up during replay: bypass full-court wide-angle expansion.
      fov = THREE.MathUtils.clamp(replayCam.fov, 24, 58);
    } else {
      let minTan = Math.max(requiredTan(courtBounds), requiredTan(netBounds),
        playerTan(players.near), playerTan(players.far));
      if (doubles) minTan = Math.max(minTan, playerTan(players.nearPartner), playerTan(players.farPartner));
      if (shuttleMesh.group.visible) {
        const pos = shuttleMesh.group.position;
        subjectBounds.set(pos, pos).expandByScalar(0.12);
        minTan = Math.max(minTan, requiredTan(subjectBounds));
      }
      const zoom = Math.max(camState.zoomDegrees, push * 3.2) + camState.pulseZoom;
      const normalFov = Math.max(camState.fov - zoom, THREE.MathUtils.radToDeg(2 * Math.atan(minTan / 0.975)));
      if (replayCam.exitElapsed < replayCam.exitDuration) {
        const exitT = THREE.MathUtils.smoothstep(replayCam.exitElapsed / replayCam.exitDuration, 0, 1);
        fov = THREE.MathUtils.lerp(camState.fov, normalFov, exitT);
      } else {
        fov = normalFov;
      }
    }
    // On the way to the portrait side view, clear the pillars at x = ±13.7 m.
    const near = Math.max(0.1, (Math.abs(camera.position.x) - 12) * 1.25);
    if (camera.fov !== fov || camera.aspect !== camState.aspect || camera.near !== near) {
      camera.near = near;
      camera.fov = fov;
      camera.aspect = camState.aspect;
      camera.updateProjectionMatrix();
    }
  }

  function applyCameraProfile(w, h) {
    camState.width = w;
    camState.height = h;
    camState.aspect = w / h;
    camState.mode = camState.aspect < 0.85 ? 'portrait' : 'landscape';
    camState.courtLift = w < h ? 0.10 * h : 0;
    if (camState.courtLift) camera.setViewOffset(w, h, 0, camState.courtLift, w, h);
    else camera.clearViewOffset();
    if (camState.mode === 'portrait') camState.trackX = 0;
    const profile = matchCameraProfile();
    if (transition) {
      transition.target = profile;
      advanceCamera(0);
    } else {
      camState.basePos.copy(profile.position);
      camState.baseLookAt.copy(profile.lookAt);
      camState.fov = profile.fov;
    }
    updateCamera({}, 0);
  }

  function resize(width, height) {
    const w = Math.max(1, Math.round(width || canvas.clientWidth || 390));
    const h = Math.max(1, Math.round(height || canvas.clientHeight || 844));
    renderer.setPixelRatio(
      Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2)
    );
    renderer.setSize(w, h, false);
    applyCameraProfile(w, h);
  }

  // 与球员动画共用动作时钟，鱼跃在伸展末端触地，跳杀在抛物线终点落地。
  const stepDir = new THREE.Vector3();
  const racketPos = new THREE.Vector3();
  function updateSlot(slot, player, dt) {
    const { mesh } = slot;
    // Pass the full simulation state without copying or mutating it.
    mesh.update(dt, player ?? null);
    const step = player?.footworkState;
    if (step !== slot.footwork) {
      slot.footwork = step;
      if (step === 'lunge' || step === 'split' || step === 'jump_back') {
        stepDir.set(player.footworkDirX || player.vx || 0, 0, player.footworkDirZ || player.vz || 0);
        vfx.spawnFootworkDust?.(mesh.group.position, stepDir, step);
      }
    }
    if (slot.remaining <= 0) return;
    slot.remaining -= dt;
    if (slot.remaining > 0) return;
    if (!slot.dir.lengthSq()) slot.dir.set(player?.vx || 0, 0, player?.vz || 0);
    vfx.spawnDiveDust(mesh.group.position, slot.dir);
  }

  function updatePlayers(near, far, dt, extraPlayers = null) {
    updateSlot(players.near, near, dt);
    updateSlot(players.far, far, dt);
    if (!doubles) return;
    updateSlot(players.nearPartner, extraPlayers?.nearPartner ?? extraPlayers?.near_2, dt);
    updateSlot(players.farPartner, extraPlayers?.farPartner ?? extraPlayers?.far_2, dt);
  }

  function triggerSwing(sideOrSlot, shotType, strokeHand = 'forehand', quality = 'good', poseHint) {
    triggerPlayerSwing(sideOrSlot, shotType, quality, poseHint, strokeHand);
  }

  function triggerPlayerSwing(side, shotType = 'clear', quality = 'good', poseHint, strokeHand = 'forehand') {
    const slot = slots.get(side) ?? players.near;
    const player = slot.mesh;
    if (!player.group.visible) return;
    const isBurst = quality === 'burst' || shotType === 'burst';
    const animShot = isBurst || shotType === 'jump_smash' ? 'smash' : shotType;
    const animQuality = isBurst ? 'perfect' : quality;
    const animPose = poseHint ?? (isBurst ? 'jump_smash' : shotType === 'dive_save' ? 'dive_save' : undefined);
    player.triggerSwing(animShot, animQuality, animPose, strokeHand);
    if (shotType === 'feint') {
      const head = player.group.getObjectByName('RacketHead') ?? player.group;
      vfx.spawnFeintVFX?.(head.getWorldPosition(racketPos), strokeHand);
    }
    const dive = animPose === 'dive_save' || animQuality === 'parry';
    const jump = animPose === 'jump_smash' || animShot === 'smash' || animQuality === 'perfect';
    slot.remaining = dive ? 0.65 * 0.38 : jump && animPose !== 'net_kill' ? 0.64 * 0.75 : 0;
    slot.dir.set(0, 0, 0);
  }

  function triggerAudienceCheer(intensity = 1) {
    courtScene.triggerAudienceCheer?.(intensity);
  }

  function setSlowMoFactor(factor = 1) {
    camState.targetZoomDegrees = factor < 0.8 ? 3.5 : 0;
  }

  function triggerCameraPulse(peakDegrees = 4.8, duration = 0.38) {
    const peak = Math.max(0.5, Math.min(8, Number(peakDegrees) || 4.8));
    camState.pulsePeak = Math.max(camState.pulsePeak * 0.65, peak);
    camState.pulseDuration = Math.max(0.14, Number(duration) || 0.38);
    camState.pulseElapsed = 0;
  }

  function triggerShake(intensity = 0.18, duration = 0.22) {
    const clamped = Math.max(0.02, Math.min(1.5, Number(intensity) || 0.18));
    if (clamped >= shakeState.intensity * 0.6) {
      shakeState.intensity = clamped;
      shakeState.duration = Math.max(0.08, Number(duration) || 0.22);
      shakeState.elapsed = 0;
    }
  }

  function triggerNetShake(intensity = 0.6) {
    courtScene.triggerNetShake(intensity);
    triggerShake(Math.min(0.14, (Number(intensity) || 0.5) * 0.12), 0.16);
  }

  function triggerNetKillEffect(pos, dir) {
    if (disposed || !pos) return;
    vfx.spawnNetKillSlash(pos, dir);
    triggerShake(0.13, 0.12);
  }

  function triggerDiveDust(pos, dir) {
    if (disposed || !pos) return;
    const slot = pos.z < 0 ? players.far : players.near;
    if (slot.remaining > 0) {
      // main 在挥拍时提前通知，保留方向，触地时再读取脚下的实际位置。
      if (dir) slot.dir.set(dir.x || 0, 0, dir.z || 0);
    } else {
      vfx.spawnDiveDust(pos, dir);
    }
  }

  function triggerBurstActivation(side, pos) {
    if (disposed || !pos) return;
    if (burstAge === 0 && burstFocus.distanceToSquared(pos) < 0.01) return;
    burstFocus.set(Number(pos.x) || 0, Number(pos.y) || 1.8, Number(pos.z) || 0);
    burstAge = 0;
    captureHit = false;
    holdRemaining = 0;
    vfx.spawnBurstActivation(pos, side);
    triggerShake(0.34, 0.22);
    triggerAudienceCheer(1.35);
  }

  function triggerHitEffect(pos, shotType = 'clear', quality = 'good') {
    if (disposed || !pos) return;
    const isBurst = quality === 'burst' || shotType === 'burst';
    const isPerfect = quality === 'perfect' || quality >= 0.95;
    if (isBurst) {
      triggerBurstActivation(pos.z < 0 ? 'far' : 'near', pos);
    } else if (quality === 'parry' || quality >= 1.15) {
      triggerShake(0.32, 0.26);
    } else if (shotType === 'smash' || shotType === 'jump_smash' || quality === 'smash' || isPerfect) {
      captureHit = true;
      triggerShake(isPerfect ? 0.24 : 0.16, 0.18);
    }
    vfx.resetTrail();
    vfx.spawnHitBurst(pos, shotType, isBurst ? 'burst' : quality);
  }

  function triggerSmashImpact(pos, quality = 'good') {
    if (!pos) return;
    const isBurst = quality === 'burst';
    vfx.spawnShockwave(pos, quality);
    if (isBurst) {
      triggerShake(1.4, 0.42);
      triggerCameraPulse(6.0, 0.46);
    } else {
      triggerShake(0.9, 0.3);
    }
  }

  function updateLandingIndicator(shuttle, landing, hitWindow, gameSpeed) {
    if (!shuttle || !shuttle.inFlight || !landing || !Number.isFinite(landing.x) || !Number.isFinite(landing.z)) {
      landingGroup.visible = false;
      return;
    }

    landingGroup.visible = true;
    const grade = hitWindow?.positioningGrade;
    positionRing.visible = !!grade;
    if (grade) positionRing.material.color.setHex(grade === 'good' ? 0x13ff96 : grade === 'mid' ? 0xffbf24 : 0xff354e);
    landingGroup.position.set(landing.x, 0.019, landing.z);

    const timeLeft = Math.max(0, Number(landing.time) / getFlightRate(gameSpeed) || 0);
    const isParry = Boolean(hitWindow && hitWindow.isParryWindow);
    const isPerfect = Boolean(hitWindow && hitWindow.isPerfectWindow);
    const canHit = Boolean(hitWindow && hitWindow.canHit);
    const isOut = landing.inBounds === false;

    let outerScale = 1.0;
    if (isParry) {
      outerScale = (1 + Math.sin(elapsedTime * 22) * 0.13) * 1.12;
      landingBackdropMat.color.setHex(0x050816);
      landingBackdropMat.opacity = 0.78;
      landingOuterMat.color.setHex(0x00f5ff);
      landingOuterMat.opacity = 1.0;
      landingInnerMat.color.setHex(0xe879f9);
      landingInnerMat.opacity = 0.96;
      landingFillMat.color.setHex(0x22d3ee);
      landingFillMat.opacity = 0.54;
      tickMat.color.setHex(0x67e8f9);
      tickMat.opacity = 0.98;
      tickGroup.rotation.y = elapsedTime * 5.2;
    } else if (isPerfect) {
      outerScale = (1 + Math.sin(elapsedTime * 16) * 0.12) * 1.08;
      landingBackdropMat.color.setHex(0x140a02);
      landingBackdropMat.opacity = 0.76;
      landingOuterMat.color.setHex(0xfbbf24);
      landingOuterMat.opacity = 1.0;
      landingInnerMat.color.setHex(0xfef3c7);
      landingInnerMat.opacity = 0.96;
      landingFillMat.color.setHex(0xf59e0b);
      landingFillMat.opacity = 0.5;
      tickMat.color.setHex(0xfde047);
      tickMat.opacity = 0.96;
      tickGroup.rotation.y = -elapsedTime * 3.4;
    } else if (canHit) {
      outerScale = 1 + Math.sin(elapsedTime * 10) * 0.06;
      landingBackdropMat.color.setHex(0x03101c);
      landingBackdropMat.opacity = 0.72;
      landingOuterMat.color.setHex(0x38bdf8);
      landingOuterMat.opacity = 0.98;
      landingInnerMat.color.setHex(0xe0f2fe);
      landingInnerMat.opacity = 0.92;
      landingFillMat.color.setHex(0x0ea5e9);
      landingFillMat.opacity = 0.36;
      tickMat.opacity = 0.76;
      tickMat.color.setHex(0x7dd3fc);
      tickGroup.rotation.y = elapsedTime * 1.6;
    } else if (isOut) {
      outerScale = 0.96;
      landingBackdropMat.color.setHex(0x160408);
      landingBackdropMat.opacity = 0.55;
      landingOuterMat.color.setHex(0xf43f5e);
      landingOuterMat.opacity = 0.78;
      landingInnerMat.color.setHex(0xfda4af);
      landingInnerMat.opacity = 0.65;
      landingFillMat.color.setHex(0xe11d48);
      landingFillMat.opacity = 0.24;
      tickMat.opacity = 0;
    } else {
      // High-contrast electric cyan/amber reticle that stays clearly distinct from green court & emerald foot stamina ring.
      landingBackdropMat.color.setHex(0x030c16);
      landingBackdropMat.opacity = 0.64;
      landingOuterMat.color.setHex(0x22d3ee);
      landingOuterMat.opacity = 0.94;
      landingInnerMat.color.setHex(0xfcd34d);
      landingInnerMat.opacity = 0.86;
      landingFillMat.color.setHex(0x06b6d4);
      landingFillMat.opacity = 0.26;
      tickMat.color.setHex(0x67e8f9);
      tickMat.opacity = 0.42;
      tickGroup.rotation.y = elapsedTime * 0.8;
    }

    landingOuterRing.scale.setScalar(outerScale);
    landingBackdropRing.scale.setScalar(outerScale);

    const height = Math.max(0, Number(shuttle.pos?.y) || 0);
    const converge = 0.32 + 1.06 * height / (height + 2) + 0.16 * Math.min(1, timeLeft);
    landingInnerRing.scale.setScalar(converge);
    if (isPerfect || isParry || hitWindow?.timingGrade === 'sweetspot') {
      const pulse = 0.5 + 0.5 * Math.sin(elapsedTime * 32);
      landingInnerMat.color.setHex(0x39ffeb).lerp(sweetGold, pulse);
      landingInnerMat.opacity = 0.84 + pulse * 0.16;
      landingFillMat.opacity = 0.46 + pulse * 0.22;
    }
  }

  function updateReplayCamera(frameState, dt) {
    const replay = frameState.replay || replayCam.lastReplay;
    const slowScale = Number(replay?.slowScale);
    const camDt = dt > 0 && Number.isFinite(slowScale) && slowScale > 0.05 && slowScale < 0.99
      ? THREE.MathUtils.clamp(dt / slowScale, dt, 0.05)
      : dt;
    replayCam.elapsed += camDt;
    const progress = resolveReplayProgress(replay);
    replayCam.lastProgress = progress;

    if (replay?.highlight?.hitPos || replay?.hitPos) {
      resolveReplayHitPos(replay, frameState, replayCam.hitPos);
    }

    const smoothP = progress * progress * (3 - 2 * progress);
    const glide = 0.35 * progress + 0.65 * smoothP;
    const portrait = camState.mode === 'portrait';
    const shot = replayCam.shotType;

    // Sideline safe zone: |x| in [4.85, 5.95] clears net posts (±3.05), umpire chairs (±3.84), and barriers (±6.45).
    const baseLateral = portrait ? 5.55 : 5.1;
    const radialArc = Math.sin(glide * Math.PI) * 0.35;
    const targetX = replayCam.sideSign * THREE.MathUtils.clamp(baseLateral + radialArc, 4.85, 5.95);

    // Low broadcast close-up height in [1.42, 2.08] m with a gentle jib rise.
    let minH = 1.5;
    let maxH = 1.98;
    if (shot === 'dive_save' || shot === 'parry') {
      minH = 1.44;
      maxH = 1.72;
    } else if (shot === 'net_kill') {
      minH = 1.66;
      maxH = 1.96;
    } else if (shot === 'blade_burst') {
      minH = 1.48;
      maxH = 2.06;
    }
    const targetY = THREE.MathUtils.clamp(THREE.MathUtils.lerp(minH, maxH, glide), 1.42, 2.08);

    // Slow lateral dolly track along the sideline following the shot's travel across the court.
    const zStart = THREE.MathUtils.clamp(replayCam.hitPos.z + replayCam.hitterSign * 2.1, -6.5, 6.5);
    const zEnd = THREE.MathUtils.clamp(replayCam.hitPos.z - replayCam.hitterSign * 2.4, -6.5, 6.5);
    const targetZ = THREE.MathUtils.lerp(zStart, zEnd, glide);
    replayCam.targetPos.set(targetX, targetY, targetZ);

    // LookAt smoothly interpolates between hit point and live shuttlecock position.
    replayCam.targetLookAt.set(
      replayCam.hitPos.x,
      THREE.MathUtils.clamp(replayCam.hitPos.y, 0.75, 2.6),
      replayCam.hitPos.z
    );
    const ball = frameState.shuttle?.pos;
    if (ball && Number.isFinite(Number(ball.x)) && Number.isFinite(Number(ball.z))) {
      replayCam.shuttleTmp.set(
        THREE.MathUtils.clamp(Number(ball.x), -4.2, 4.2),
        THREE.MathUtils.clamp(Number(ball.y) || 1.2, 0.45, 3.8),
        THREE.MathUtils.clamp(Number(ball.z), -7.2, 7.2)
      );
      const shuttleWeight = 0.52 + 0.26 * glide;
      replayCam.targetLookAt.lerp(replayCam.shuttleTmp, shuttleWeight);
    }
    if (replayCam.targetLookAt.y < 0.55) replayCam.targetLookAt.y = 0.55;

    // Slightly narrow FOV for broadcast telephoto feel, with subtle drama peak mid-clip.
    const dramaZoom = Math.sin(progress * Math.PI) * 2.0;
    const targetFov = portrait
      ? 42 + THREE.MathUtils.clamp((0.5 - camState.aspect) * 14, 0, 5) - dramaZoom
      : 32 + Math.max(0, 1.35 - camState.aspect) * 4.5 - dramaZoom;

    const posAlpha = camDt > 0 ? 1 - Math.exp(-camDt * 6.5) : 0;
    const lookAlpha = camDt > 0 ? 1 - Math.exp(-camDt * 8.5) : 0;
    const fovAlpha = camDt > 0 ? 1 - Math.exp(-camDt * 6.0) : 0;
    replayCam.pos.lerp(replayCam.targetPos, posAlpha);
    clampSafeReplayPos(replayCam.pos, replayCam.sideSign);
    replayCam.lookAt.lerp(replayCam.targetLookAt, lookAlpha);
    replayCam.fov = THREE.MathUtils.lerp(replayCam.fov, targetFov, fovAlpha);

    camState.currentPos.copy(replayCam.pos);
    camState.currentLookAt.copy(replayCam.lookAt);
    camera.position.copy(replayCam.pos);
    camera.lookAt(replayCam.lookAt);
    updateLens();
  }

  function updateCamera(frameState, dt) {
    if (replayCam.active) {
      updateReplayCamera(frameState, dt);
      return;
    }

    if (replayCam.exitElapsed < replayCam.exitDuration) {
      replayCam.exitElapsed = Math.min(replayCam.exitDuration, replayCam.exitElapsed + dt);
    }

    // Ease the lens offset and burst impact pulse separately so resizing preserves zoom.
    const delta = camState.targetZoomDegrees - camState.zoomDegrees;
    if (delta !== 0) {
      const response = delta > 0 ? 16 : 10;
      const alpha = Math.abs(delta) < 0.001 ? 1 : 1 - Math.exp(-dt * response);
      camState.zoomDegrees += delta * alpha;
    }
    if (camState.pulsePeak > 0.001) {
      camState.pulseElapsed += dt;
      const p = camState.pulseElapsed / camState.pulseDuration;
      if (p >= 1) {
        camState.pulsePeak = 0;
        camState.pulseZoom = 0;
      } else {
        const attack = 0.18;
        const env = p < attack
          ? p / attack
          : Math.pow(1 - (p - attack) / (1 - attack), 2.1);
        const modeScale = camState.mode === 'portrait' ? 0.62 : 1;
        camState.pulseZoom = camState.pulsePeak * env * modeScale;
      }
    }

    // Horizontal screen direction rotates from +X behind the player to -Z at the net.
    const { basePos, baseLookAt, currentPos, currentLookAt } = camState;
    const yaw = Math.atan2(basePos.x - baseLookAt.x, basePos.z - baseLookAt.z);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const portrait = camState.mode === 'portrait';
    let targetTrack = 0;
    if (!portrait) {
      const ball = frameState.shuttle?.pos;
      const player = frameState.nearPlayer;
      const x = (Number(ball?.x) || 0) * 0.24 + (Number(player?.x) || 0) * 0.14;
      const z = (Number(ball?.z) || 0) * 0.12 + (Number(player?.z) || 0) * 0.05;
      targetTrack = THREE.MathUtils.clamp(x * rightX + z * rightZ, -1.15, 1.15);
    }
    camState.trackX += (targetTrack - camState.trackX) * (1 - Math.exp(-dt * 4.5));
    const dx = rightX * camState.trackX;
    const dz = rightZ * camState.trackX;
    currentPos.set(basePos.x + dx, basePos.y, basePos.z + dz);
    currentLookAt.set(baseLookAt.x + dx * 0.42, baseLookAt.y, baseLookAt.z + dz * 0.42);

    if (push > 0) {
      // 从基础机位逐帧重建，不累积位移。竖屏减少横移，四角仍由 updateLens 保护。
      camState.currentPos.lerp(burstFocus, push * (portrait ? 0.055 : 0.105));
      camState.currentLookAt.lerp(burstFocus, push * (portrait ? 0.06 : 0.16));
    }

    // Apply screen shake offset if active
    let rollJitter = 0;
    if (shakeState.intensity > 0.002) {
      shakeState.elapsed += dt;
      const progress = shakeState.elapsed / shakeState.duration;
      if (progress >= 1) {
        shakeState.intensity = 0;
      } else {
        const decay = (1 - progress) * (1 - progress);
        const intensity = burstAge < BURST_DURATION ? Math.min(0.34, shakeState.intensity) : shakeState.intensity;
        const strength = intensity * decay;
        const t = elapsedTime * 58;
        // At full zoom the portrait sidelines have only a few pixels to spare.
        // Pitch the view for impact and keep translation and roll small.
        const amp = portrait ? strength * 0.06 : strength * Math.min(1, basePos.y / 6);
        if (portrait) {
          camState.currentLookAt.y += Math.cos(t * 1.47) * strength * 0.5;
        }
        const shift = Math.sin(t * 1.13) * amp;
        const pan = Math.sin(t * 1.13 + 0.5) * amp * 0.45;
        currentPos.x += rightX * shift;
        currentPos.z += rightZ * shift;
        currentPos.y += Math.cos(t * 1.47) * amp * 0.82;
        currentLookAt.x += rightX * pan;
        currentLookAt.z += rightZ * pan;
        rollJitter = Math.sin(t * 1.7) * amp * 0.04;
      }
    }

    camera.position.copy(camState.currentPos);
    camera.lookAt(camState.currentLookAt);
    if (rollJitter !== 0) {
      camera.rotation.z += rollJitter;
    }
    updateLens();
  }

  function render(frameState = {}) {
    if (disposed) return;
    const rawDt = Number(frameState.dt);
    const dt = Number.isFinite(rawDt) ? THREE.MathUtils.clamp(rawDt, 0, 0.05) : 1 / 60;
    const replay = frameState.replay;
    const replayActive = Boolean(replay && replay.active);
    vfx.setReplayMode?.(replayActive);

    if (replayActive) {
      if (!replayCam.active) {
        beginReplay(replay, frameState);
      } else {
        replayCam.lastReplay = replay;
        const nextProgress = resolveReplayProgress(replay);
        if (
          (replay.highlight && replay.highlight !== replayCam.highlightRef) ||
          (nextProgress < 0.12 && replayCam.lastProgress > 0.5)
        ) {
          initReplayClip(replay, frameState, false);
        }
      }
    } else if (replayCam.active) {
      endReplay();
    }

    if (!replayCam.active) {
      advanceCamera(Number.isFinite(rawDt) ? Math.max(0, rawDt) : dt);
      // 先呈现击球帧。若外层已暂停绘制，实际经过的时间也计入这 45ms。
      if (captureHit) {
        captureHit = false;
        holdUntil = performance.now() + HIT_STOP_MS;
        holdRemaining = HIT_STOP_MS;
      } else if (holdRemaining > 0) {
        holdRemaining -= dt * 1000;
        if (holdRemaining > 0 && performance.now() < holdUntil) return;
        holdRemaining = 0;
      }
    }
    elapsedTime += dt;
    const actionDt = updateBurst(dt);

    const { nearPlayer, farPlayer, shuttle, landing, hitWindow, matchState } = frameState;

    const near = matchState?.score?.near ?? 0;
    const far = matchState?.score?.far ?? 0;
    const rallyCount = matchState?.rallyCount ?? 0;
    if (near !== lastNearScore || far !== lastFarScore || rallyCount !== lastRallyCount) {
      courtScene.setScoreboard?.(near, far, rallyCount);
      lastNearScore = near;
      lastFarScore = far;
      lastRallyCount = rallyCount;
    }
    courtScene.update(actionDt);

    // Update players
    const extra = frameState.extraPlayers ?? frameState;
    updatePlayers(nearPlayer, farPlayer, actionDt, extra);

    // Update shuttlecock & its ground shadow
    if (shuttle && shuttle.pos) {
      shuttleMesh.group.visible = true;
      shuttleMesh.update(shuttle);
      updateFeathers(shuttle);

      const sy = Math.max(0, Number(shuttle.pos.y) || 0);
      shuttleShadow.visible = true;
      shuttleShadow.position.set(
        Number(shuttle.pos.x) || 0,
        0.01,
        Number(shuttle.pos.z) || 0
      );
      const shadowScale = Math.max(0.45, 1.15 - sy * 0.11);
      shuttleShadow.scale.set(shadowScale, shadowScale, 1);
      shuttleShadow.material.opacity = Math.max(0.14, 0.52 - sy * 0.065);
    } else {
      shuttleMesh.group.visible = false;
      shuttleShadow.visible = false;
    }

    updateCamera(frameState, dt);

    const inFlight = Boolean(shuttle?.inFlight);
    const serving = matchState?.phase === 'serve';
    // A remote serve can arrive between frames without a visible idle phase.
    const newServe = inFlight && wasInFlight && shuttle.shotType === 'serve' &&
      shuttle.hitTime !== lastHitTime;
    if ((wasInFlight && !inFlight) || (serving && !wasServing) || newServe) {
      vfx.resetTrail();
    }
    wasInFlight = inFlight;
    wasServing = serving;
    lastHitTime = shuttle?.hitTime;
    vfx.updatePlayerAura(nearPlayer, farPlayer, dt);
    vfx.update(actionDt, shuttle, hitWindow);
    updateLandingIndicator(shuttle, landing, hitWindow, matchState?.gameSpeed);

    renderer.render(scene, camera);
  }

  // Reusable vector for zero-allocation 3D-to-CSS head projection
  const headProjectVec = new THREE.Vector3();

  function projectPlayerHead(side) {
    const width = Math.max(1, Number(canvas?.clientWidth) || camState.width || 390);
    const height = Math.max(1, Number(canvas?.clientHeight) || camState.height || 844);
    const playerMesh = slots.get(side)?.mesh;

    if (!playerMesh?.group.visible) {
      return { x: width * 0.5, y: height * 0.5, visible: false };
    }

    camera.updateMatrixWorld();
    const pos = playerMesh.group.position;
    headProjectVec.set(Number(pos.x) || 0, 2.25, Number(pos.z) || 0);
    headProjectVec.project(camera);

    const x = (headProjectVec.x * 0.5 + 0.5) * width;
    const y = (-headProjectVec.y * 0.5 + 0.5) * height;
    const visible =
      headProjectVec.z >= -1 &&
      headProjectVec.z <= 1 &&
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      x >= 0 &&
      x <= width &&
      y >= 0 &&
      y <= height;

    return { x, y, visible };
  }

  function getCameraInfo() {
    return {
      mode: camState.mode,
      cameraMode: camState.cameraMode,
      replaying: replayCam.active,
      aspect: camState.aspect,
      fov: camera.fov,
      width: camState.width,
      height: camState.height,
      position: {
        x: camera.position.x,
        y: camera.position.y,
        z: camera.position.z,
      },
      lookAt: {
        x: camState.currentLookAt.x,
        y: camState.currentLookAt.y,
        z: camState.currentLookAt.z,
      },
    };
  }

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    vfx.dispose();
    courtScene.dispose?.();
    scene.environment = null;
    for (const target of Object.values(pmremCache)) {
      target?.dispose();
    }
    // Court fixtures and player parts share geometry, materials and textures.
    const resources = new Set();
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) resources.add(obj);
      if (obj.shadow) resources.add(obj.shadow);
      if (obj.geometry) resources.add(obj.geometry);
      if (!obj.material) return;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const material of materials) {
        if (!material || resources.has(material)) continue;
        resources.add(material);
        for (const value of Object.values(material)) {
          if (value?.isTexture) resources.add(value);
        }
      }
    });
    for (const resource of resources) resource.dispose();
    renderer.dispose();
  }

  // Initial responsive sizing
  const initW =
    (canvas && (canvas.clientWidth || canvas.width)) ||
    (typeof window !== 'undefined' ? window.innerWidth : 390) ||
    390;
  const initH =
    (canvas && (canvas.clientHeight || canvas.height)) ||
    (typeof window !== 'undefined' ? window.innerHeight : 844) ||
    844;
  resize(initW, initH);

  return {
    resize,
    render,
    setPlayerColors,
    setPlayersConfig,
    applyRacketVisual,
    setMatchFormat,
    updatePlayers,
    triggerSwing,
    spawnFeintVFX: vfx.spawnFeintVFX,
    setTheme,
    getTheme,
    projectPlayerHead,
    triggerPlayerSwing,
    triggerHitEffect,
    triggerNetKillEffect,
    triggerDiveDust,
    triggerBurstActivation,
    triggerSmashImpact,
    triggerAudienceCheer,
    setSlowMoFactor,
    triggerNetShake,
    showOutMarker: vfx.showOutMarker,
    spawnNetCordVFX(pos) {
      if (!pos) return;
      courtScene.triggerNetShake(0.32, pos.x);
      vfx.spawnNetCordVFX(pos);
    },
    triggerShake,
    setCameraMode,
    getCameraMode,
    cycleCameraMode,
    getCameraInfo,
    dispose,
  };
}
