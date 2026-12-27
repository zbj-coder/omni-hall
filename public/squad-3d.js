/* Squad Ops 3D 渲染层：Three.js 场景、CC0 枪械模型、瞄具、第三人称/ADS 镜头。
   战斗规则仍由 squad-ops.js 负责，本文件只同步状态并把鼠标投影到地面。 */
(function () {
  'use strict';

  const MODEL_BASE = '/assets/squad-ops/models/';
  const modelCache = new Map();
  const sightCache = new Map();

  let renderer, scene, camera, raycaster, groundPlane;
  let mapGroup = null;
  let tracerGroup = null;
  let currentMapIndex = -1;
  let currentOptions = null;
  let adsValue = 0;
  let recoil = 0;
  let inspectValue = 0;
  let shakeValue = 0;
  let viewPitch = 0;
  const views = new Map();
  const tmpV1 = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  const tmpV3 = new THREE.Vector3();
  const PITCH_LIMIT = 1.18;

  window.addEventListener('keydown', (event) => {
    const tag = document.activeElement?.tagName;
    if (event.code === 'KeyF' && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') {
      inspectValue = 1;
    }
  });

  function modelUrl(name) {
    return `${MODEL_BASE}${encodeURIComponent(name)}.glb`;
  }

  function loadGLB(url, cache, attempts = 2) {
    if (cache.has(url)) return cache.get(url);
    const loadOnce = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`模型加载超时: ${url}`)), 12000);
      new THREE.GLTFLoader().load(
        url,
        (gltf) => { clearTimeout(timer); resolve(gltf.scene); },
        undefined,
        (err) => { clearTimeout(timer); reject(err); }
      );
    });
    const promise = (async () => {
      let lastError;
      for (let i = 0; i < attempts; i++) {
        try {
          return await loadOnce();
        } catch (error) {
          lastError = error;
          if (i < attempts - 1) await new Promise(r => setTimeout(r, 450 * (i + 1)));
        }
      }
      throw lastError;
    })();
    cache.set(url, promise);
    promise.catch(() => { if (cache.get(url) === promise) cache.delete(url); });
    return promise;
  }

  const performanceState = {
    frameEma: 16.7,
    lastQualityCheck: 0,
    pixelRatio: Math.min(window.devicePixelRatio || 1, 1.75),
    lowQuality: false
  };

  function updateAdaptiveQuality(dt) {
    if (!renderer) return;
    const ms = Math.min(100, dt * 1000);
    performanceState.frameEma = performanceState.frameEma * .94 + ms * .06;
    const now = performance.now();
    if (now - performanceState.lastQualityCheck < 2200) return;
    performanceState.lastQualityCheck = now;
    const maxRatio = Math.min(window.devicePixelRatio || 1, performanceState.lowQuality ? 1.15 : 1.75);
    let next = performanceState.pixelRatio;
    if (performanceState.frameEma > 27 && performanceState.pixelRatio > .85) {
      performanceState.lowQuality = true;
      next = Math.max(.85, performanceState.pixelRatio * .82);
    } else if (performanceState.frameEma < 18 && performanceState.pixelRatio < maxRatio) {
      next = Math.min(maxRatio, performanceState.pixelRatio * 1.06);
    }
    if (Math.abs(next - performanceState.pixelRatio) > .03) {
      performanceState.pixelRatio = next;
      renderer.setPixelRatio(next);
    }
  }

  function prepareWeaponModel(source, targetLength) {
    const root = new THREE.Group();
    const model = source.clone(true);
    root.add(model);

    let box = new THREE.Box3().setFromObject(model);
    let size = box.getSize(new THREE.Vector3());
    if (size.x > size.z * 1.15) model.rotation.y = Math.PI / 2;

    box = new THREE.Box3().setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());
    model.position.x -= center.x;
    model.position.y -= center.y;
    model.position.z -= center.z;

    box = new THREE.Box3().setFromObject(root);
    size = box.getSize(new THREE.Vector3());
    const longAxis = Math.max(size.x, size.z, 0.001);
    const scale = targetLength / longAxis;
    root.scale.setScalar(scale);

    box = new THREE.Box3().setFromObject(root);
    size = box.getSize(new THREE.Vector3());
    root.userData.scaledSize = size;
    return root;
  }

  function prepareSight(source, targetLength) {
    const sight = prepareWeaponModel(source, targetLength);
    sight.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = false;
        obj.renderOrder = 2;
      }
    });
    return sight;
  }

  function makeKnife() {
    const g = new THREE.Group();
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0xdde8ff, metalness: .85, roughness: .22, emissive: 0x183044, emissiveIntensity: .35 });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0x17131c, roughness: .75 });
    const blade = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.1, 18), bladeMat);
    blade.position.z = 11;
    const edge = new THREE.Mesh(new THREE.BoxGeometry(.35, 1.25, 18.4), new THREE.MeshBasicMaterial({ color: 0x9ff4ff }));
    edge.position.set(1.05, .05, 11);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.4, 8), handleMat);
    handle.position.z = -2.5;
    g.add(blade, edge, handle);
    return g;
  }

  function teamColor(entity, skinColor) {
    if (entity.isPlayer) return new THREE.Color(skinColor || '#55d7ff');
    if (entity.team === 'blue') return new THREE.Color(0x55ffb0);
    if (entity.team === 'red') return new THREE.Color(0xff5d7a);
    return new THREE.Color(0xffd166);
  }

  function makeHealthBar() {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 20;
    const ctx = canvas.getContext('2d');
    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(34, 5.3, 1);
    sprite.position.y = 40;
    sprite.renderOrder = 20;
    return { sprite, canvas, ctx, texture, drawn: -1 };
  }

  function drawHealthBar(bar, hp, color) {
    const value = Math.max(0, Math.round(hp));
    if (bar.drawn === value) return;
    bar.drawn = value;
    const ctx = bar.ctx;
    ctx.clearRect(0, 0, 128, 20);
    ctx.fillStyle = 'rgba(2,6,16,.82)';
    ctx.fillRect(4, 4, 120, 12);
    ctx.strokeStyle = 'rgba(255,255,255,.28)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, 120, 12);
    const pct = Math.max(0, Math.min(1, hp / 100));
    ctx.fillStyle = color;
    ctx.fillRect(7, 7, 114 * pct, 6);
    bar.texture.needsUpdate = true;
  }

  function createUnitView(entity, options) {
    const color = teamColor(entity, options.skinColor);
    const group = new THREE.Group();

    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(17, 28),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: .34, depthWrite: false })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = .12;

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(16.5, 18.4, 32),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .82, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = .22;

    const bodyMat = new THREE.MeshStandardMaterial({
      color: entity.isPlayer ? 0x17243d : color.clone().multiplyScalar(.42),
      roughness: .58,
      metalness: .18,
      emissive: color,
      emissiveIntensity: .08
    });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 10.5, 21, 12), bodyMat);
    body.position.y = 14;

    const headMat = new THREE.MeshStandardMaterial({ color: 0xd9e7ff, roughness: .45, metalness: .08 });
    const head = new THREE.Mesh(new THREE.SphereGeometry(6.2, 14, 10), headMat);
    head.position.y = 28.5;

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(8.2, 2.1, 2.2),
      new THREE.MeshBasicMaterial({ color })
    );
    visor.position.set(0, 29, 5.1);

    const weaponAnchor = new THREE.Group();
    weaponAnchor.position.set(2.5, 17.2, 5.5);

    const muzzle = new THREE.Mesh(
      new THREE.SphereGeometry(3.2, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffe69a, transparent: true, opacity: .95 })
    );
    muzzle.position.set(0, 0, 24);
    muzzle.visible = false;

    const fpsAnchor = new THREE.Group();
    fpsAnchor.scale.setScalar(.02);
    fpsAnchor.visible = false;
    const fpsMuzzle = new THREE.Mesh(
      new THREE.SphereGeometry(3.2, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffe69a, transparent: true, opacity: .95, depthTest: false })
    );
    fpsMuzzle.position.set(0, 0, 24);
    fpsMuzzle.visible = false;
    fpsAnchor.add(fpsMuzzle);
    camera.add(fpsAnchor);

    const bar = makeHealthBar();
    drawHealthBar(bar, entity.hp, `#${color.getHexString()}`);

    group.add(shadow, ring, body, head, visor, weaponAnchor, muzzle, bar.sprite);
    scene.add(group);

    const view = {
      isPlayer: !!entity.isPlayer,
      group, ring, bodyMat, headMat, visor, weaponAnchor, muzzle, bar,
      fpsAnchor, fpsMuzzle,
      weaponKey: '', weaponLength: 34, modelToken: 0, aimY: -.075
    };
    attachWeapon(view, entity, options);
    return view;
  }

  function attachWeapon(view, entity, options) {
    const key = options.knifeMode ? '__knife__' : (entity.weapon.model || entity.weapon.id);
    if (view.weaponKey === key) return;
    view.weaponKey = key;
    view.modelToken++;
    const token = view.modelToken;
    const anchor = view.isPlayer ? view.fpsAnchor : view.weaponAnchor;
    const muzzle = view.isPlayer ? view.fpsMuzzle : view.muzzle;
    anchor.clear();
    if (view.isPlayer) anchor.add(muzzle);

    if (key === '__knife__') {
      const knife = makeKnife();
      knife.scale.setScalar(1.25);
      anchor.add(knife);
      view.weaponLength = 24;
      muzzle.position.z = 20;
      return;
    }

    const targetLength = entity.weapon.id === 'sniper' ? 50
      : entity.weapon.id === 'cannon' ? 46
      : ['lmg', 'dmr', 'rifle', 'carbine', 'shotgun'].includes(entity.weapon.id) ? 40
      : 30;
    view.weaponLength = targetLength;
    muzzle.position.z = targetLength * .56;

    loadGLB(modelUrl(key), modelCache).then((source) => {
      if (token !== view.modelToken) return;
      const weapon = prepareWeaponModel(source, targetLength);
      weapon.traverse((obj) => {
        // 第一人称模型挂在相机节点上，包围盒随相机运动，关闭视锥剔除可避免闪现/消失。
        obj.frustumCulled = false;
        if (obj.isMesh) {
          obj.castShadow = false;
          obj.receiveShadow = false;
          if (obj.material) {
            obj.material = obj.material.clone();
            if (obj.material.emissive) {
              obj.material.emissive.setHex(entity.isPlayer ? 0x0b3a4a : 0x22070d);
              obj.material.emissiveIntensity = .18;
            }
          }
        }
      });
      anchor.add(weapon);

      const sightName = entity.weapon.sight;
      if (sightName && sightName !== 'none') {
        loadGLB(modelUrl(`sight-${sightName}`), sightCache).then((sightSource) => {
          if (token !== view.modelToken || !weapon.parent) return;
          const sight = prepareSight(sightSource, sightName === 'scope' || sightName === 'precision' ? 10 : 7.5);
          const rootScale = weapon.scale.x || 1;
          const h = weapon.userData.scaledSize?.y || 4;
          const mountY = h / 2 + 1.1;
          sight.position.set(0, mountY / rootScale, (sightName === 'precision' ? -1 : 0) / rootScale);
          weapon.add(sight);
          if (view.isPlayer) view.aimY = -mountY * .02;
        }).catch(() => {});
      }
    }).catch(() => {
      if (token !== view.modelToken) return;
      const fallback = new THREE.Mesh(
        new THREE.BoxGeometry(3.2, 4.2, targetLength),
        new THREE.MeshStandardMaterial({ color: 0x111827, roughness: .5, metalness: .55 })
      );
      anchor.add(fallback);
    });
  }

  function buildMap(blocks, W, H) {
    if (mapGroup) {
      scene.remove(mapGroup);
      mapGroup.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
          else o.material.dispose();
        }
      });
    }
    mapGroup = new THREE.Group();

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      new THREE.MeshStandardMaterial({ color: 0x0a1122, roughness: .92, metalness: .05 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(W / 2, 0, H / 2);
    mapGroup.add(ground);

    const grid = new THREE.GridHelper(Math.max(W, H), 62, 0x31507d, 0x1b2945);
    grid.position.set(W / 2, .08, H / 2);
    grid.material.transparent = true;
    grid.material.opacity = .34;
    mapGroup.add(grid);

    const addBox = (x, z, w, d, h, color) => {
      const cx = x + w / 2;
      const cz = z + d / 2;
      const wallMat = new THREE.MeshStandardMaterial({ color, roughness: .68, metalness: .2, emissive: color, emissiveIntensity: .08 });
      const trimMat = new THREE.MeshStandardMaterial({ color: 0x0d1729, roughness: .58, metalness: .42, emissive: 0x17345c, emissiveIntensity: .22 });
      const panelMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(.72), roughness: .78, metalness: .16 });
      const glowMat = new THREE.MeshBasicMaterial({ color: 0x55d7ff, transparent: true, opacity: .42 });

      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
      mesh.position.set(cx, h / 2, cz);
      mapGroup.add(mesh);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry),
        new THREE.LineBasicMaterial({ color: 0x7db4ff, transparent: true, opacity: .34 })
      );
      edges.position.copy(mesh.position);
      mapGroup.add(edges);

      const base = new THREE.Mesh(new THREE.BoxGeometry(w + 2.4, 4.2, d + 2.4), trimMat);
      base.position.set(cx, 2.1, cz);
      mapGroup.add(base);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 2.8, 2.2, d + 2.8), trimMat);
      cap.position.set(cx, h + 1.1, cz);
      mapGroup.add(cap);

      const topGlow = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, .55, d + 1.2), glowMat);
      topGlow.position.set(cx, h + 2.45, cz);
      mapGroup.add(topGlow);

      const horizontalY = Math.max(7, h * .62);
      if (w >= d) {
        for (const side of [-1, 1]) {
          const strip = new THREE.Mesh(new THREE.BoxGeometry(Math.max(8, w - 8), .62, .42), glowMat);
          strip.position.set(cx, horizontalY, cz + side * (d / 2 + .24));
          mapGroup.add(strip);

          const panelCount = Math.max(1, Math.min(10, Math.floor(w / 96)));
          const panelW = Math.min(62, Math.max(24, w / panelCount - 18));
          for (let i = 0; i < panelCount; i++) {
            const px = cx - w / 2 + (i + .5) * (w / panelCount);
            const panel = new THREE.Mesh(new THREE.BoxGeometry(panelW, h * .34, .34), panelMat);
            panel.position.set(px, h * .34, cz + side * (d / 2 + .18));
            mapGroup.add(panel);
          }
        }
      } else {
        for (const side of [-1, 1]) {
          const strip = new THREE.Mesh(new THREE.BoxGeometry(.42, .62, Math.max(8, d - 8)), glowMat);
          strip.position.set(cx + side * (w / 2 + .24), horizontalY, cz);
          mapGroup.add(strip);

          const panelCount = Math.max(1, Math.min(10, Math.floor(d / 96)));
          const panelD = Math.min(62, Math.max(24, d / panelCount - 18));
          for (let i = 0; i < panelCount; i++) {
            const pz = cz - d / 2 + (i + .5) * (d / panelCount);
            const panel = new THREE.Mesh(new THREE.BoxGeometry(.34, h * .34, panelD), panelMat);
            panel.position.set(cx + side * (w / 2 + .18), h * .34, pz);
            mapGroup.add(panel);
          }
        }
      }

      // 立柱、高窗和腰线：让碰撞盒保持简单，但立面有可辨识的建筑结构。
      const postGeo = new THREE.BoxGeometry(3.4, h + 3.2, 3.4);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const post = new THREE.Mesh(postGeo, trimMat);
          post.position.set(cx + sx * w / 2, (h + 3.2) / 2, cz + sz * d / 2);
          mapGroup.add(post);
        }
      }
      const longSide = w >= d;
      const span = longSide ? w : d;
      const windowCount = Math.max(2, Math.min(14, Math.floor(span / 115)));
      const windowMat = new THREE.MeshStandardMaterial({
        color: 0x8eeaff, emissive: 0x28b9e8, emissiveIntensity: .85,
        roughness: .18, metalness: .12, transparent: true, opacity: .72
      });
      for (let i = 0; i < windowCount; i++) {
        const along = -span / 2 + (i + .5) * span / windowCount;
        for (const side of [-1, 1]) {
          const win = new THREE.Mesh(
            longSide ? new THREE.BoxGeometry(Math.min(44, span / windowCount * .42), 3.1, .5)
                     : new THREE.BoxGeometry(.5, 3.1, Math.min(44, span / windowCount * .42)),
            windowMat
          );
          if (longSide) win.position.set(cx + along, h * .82, cz + side * (d / 2 + .31));
          else win.position.set(cx + side * (w / 2 + .31), h * .82, cz + along);
          mapGroup.add(win);
        }
      }
      const belt = new THREE.Mesh(
        longSide ? new THREE.BoxGeometry(w + 1.2, 1.1, d + 1.2) : new THREE.BoxGeometry(w + 1.2, 1.1, d + 1.2),
        trimMat
      );
      belt.position.set(cx, h * .48, cz);
      mapGroup.add(belt);
    };

    addBox(0, -8, W, 16, 24, 0x17223a);
    addBox(0, H - 8, W, 16, 24, 0x17223a);
    addBox(-8, 0, 16, H, 24, 0x17223a);
    addBox(W - 8, 0, 16, H, 24, 0x17223a);

    (blocks || []).forEach((r, i) => addBox(r[0], r[1], r[2], r[3], 24 + (i % 3) * 5, i % 2 ? 0x1b2945 : 0x202c49));

    scene.add(mapGroup);
    currentMapIndex = blocks ? blocks.length : 0;
  }

  function init(canvas, options) {
    currentOptions = options;
    if (!renderer) {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: window.devicePixelRatio < 2, alpha: false, powerPreference: 'high-performance' });
      renderer.setPixelRatio(performanceState.pixelRatio);
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;

      scene = new THREE.Scene();
      scene.background = new THREE.Color(0x070c18);
      scene.fog = new THREE.Fog(0x070c18, 620, 1250);

      camera = new THREE.PerspectiveCamera(70, 1000 / 620, .05, 1800);
      camera.position.set(500, 25, 310);
      camera.lookAt(500, 12, 200);
      scene.add(camera);

      const hemi = new THREE.HemisphereLight(0xb9d8ff, 0x111018, 1.15);
      scene.add(hemi);
      const sun = new THREE.DirectionalLight(0xffffff, 1.25);
      sun.position.set(-180, 260, 160);
      scene.add(sun);
      const cyan = new THREE.PointLight(0x36d8ff, .8, 520);
      cyan.position.set(500, 90, 310);
      scene.add(cyan);

      raycaster = new THREE.Raycaster();
      groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      tracerGroup = new THREE.Group();
      scene.add(tracerGroup);
    }
    resize(canvas);
  }

  function resize(canvas) {
    if (!renderer || !canvas) return;
    const w = canvas.clientWidth || 1000;
    const h = canvas.clientHeight || 620;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function clearViews() {
    for (const [, v] of views) {
      scene.remove(v.group);
      if (v.fpsAnchor && camera) camera.remove(v.fpsAnchor);
      v.bar.texture.dispose();
      v.group.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
    }
    views.clear();
    if (tracerGroup) {
      while (tracerGroup.children.length) {
        const line = tracerGroup.children.pop();
        line.geometry.dispose();
        line.material.dispose();
      }
    }
  }

  function syncTracers(game, visible = true) {
    tracerGroup.visible = visible;
    while (tracerGroup.children.length > (game.tracers?.length || 0)) {
      const line = tracerGroup.children.pop();
      tracerGroup.remove(line);
      line.geometry.dispose();
      line.material.dispose();
    }
    if (!visible) return;
    const list = game.tracers || [];
    for (let i = 0; i < list.length; i++) {
      const tr = list[i];
      let line = tracerGroup.children[i];
      if (!line) {
        const positions = new Float32Array(6);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const mat = new THREE.LineBasicMaterial({
          color: new THREE.Color(tr.color), transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false
        });
        line = new THREE.Line(geo, mat);
        line.frustumCulled = false;
        tracerGroup.add(line);
      }
      const position = line.geometry.attributes.position;
      const arr = position.array;
      arr[0] = tr.x1; arr[1] = Number.isFinite(tr.h1) ? tr.h1 : 17; arr[2] = tr.y1;
      arr[3] = tr.x2; arr[4] = Number.isFinite(tr.h2) ? tr.h2 : 13; arr[5] = tr.y2;
      position.needsUpdate = true;
      line.material.color.set(tr.color);
      line.material.opacity = Math.max(0, Math.min(1, tr.life / .09));
    }
  }

  function updateCamera(player, dt, adsTarget, baseFov = 70) {
    adsValue += ((adsTarget ? 1 : 0) - adsValue) * Math.min(1, dt * 13);
    const forwardX = Math.cos(player.angle);
    const forwardZ = Math.sin(player.angle);
    const eyeY = player.respawn > 0 ? 42 : 25;
    tmpV1.set(player.x, eyeY, player.y);
    camera.position.lerp(tmpV1, 1 - Math.pow(.0001, dt));
    const pitch = THREE.MathUtils.clamp(player.pitch || 0, -PITCH_LIMIT, PITCH_LIMIT);
    viewPitch = pitch;
    if (shakeValue > .001) {
      camera.position.x += (Math.random() - .5) * shakeValue * 2.2;
      camera.position.y += (Math.random() - .5) * shakeValue * 1.5;
      camera.position.z += (Math.random() - .5) * shakeValue * 2.2;
      shakeValue = Math.max(0, shakeValue - dt * 1.8);
    }
    const lookDistance = 140;
    const horizontalDistance = Math.cos(pitch) * lookDistance;
    tmpV2.set(
      camera.position.x + forwardX * horizontalDistance,
      camera.position.y + Math.sin(pitch) * lookDistance + adsValue * 1.2,
      camera.position.z + forwardZ * horizontalDistance
    );
    camera.lookAt(tmpV2);
    const targetFov = baseFov - adsValue * 24;
    camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 11);
    camera.updateProjectionMatrix();
  }

  function updateFpsRig(view, player, dt) {
    if (!view.fpsAnchor) return;
    inspectValue = Math.max(0, inspectValue - dt / 2.8);
    const inspectPhase = Math.sin((1 - inspectValue) * Math.PI);
    const reloadPhase = player.reload > 0 ? Math.min(1, player.reload / Math.max(.1, player.weapon.reload)) : 0;
    const reloadDip = Math.sin(reloadPhase * Math.PI);

    const hip = tmpV1.set(.34, -.27, -.76);
    const aimed = tmpV2.set(0, view.aimY ?? -.075, -.64);
    tmpV3.lerpVectors(hip, aimed, adsValue);
    tmpV3.x -= inspectPhase * .24;
    tmpV3.y += inspectPhase * .10 - reloadDip * .13;
    tmpV3.z += inspectPhase * .08;
    view.fpsAnchor.position.copy(tmpV3);

    if (player.muzzle > 0) recoil = 1;
    const kick = recoil * (1 - adsValue * .35);
    view.fpsAnchor.rotation.set(
      -.03 + reloadDip * .42 + inspectPhase * .18 + kick * .075,
      Math.PI + inspectPhase * 1.15,
      -reloadDip * .34 + inspectPhase * .22
    );
    view.fpsMuzzle.visible = player.muzzle > 0;
    if (player.muzzle > 0) view.fpsMuzzle.scale.setScalar(.75 + Math.random() * .7);
  }

  function render(game, options) {
    if (!renderer || !game || !options) return;
    const { canvas, dt = .016, ads = false, skinColor = '#55d7ff', fov = 70, showTracers = true, mapBlocks, W = 1000, H = 620 } = options;
    updateAdaptiveQuality(dt);
    resize(canvas);

    if (currentMapIndex === -1 || currentMapIndex !== options.mapIndex) {
      buildMap(mapBlocks, W, H);
      clearViews();
      currentMapIndex = options.mapIndex;
    }

    const player = game.entities[0];
    if (player) updateCamera(player, dt, ads && player.respawn <= 0, fov);
    recoil = Math.max(recoil - dt * 8.5, 0);

    const activeIds = new Set();
    for (const e of game.entities) {
      activeIds.add(e.id);
      let view = views.get(e.id);
      if (!view) {
        view = createUnitView(e, { skinColor, knifeMode: !!game.mode.knife });
        views.set(e.id, view);
      }
      const visible = e.respawn <= 0 && e.hp > 0;
      attachWeapon(view, e, { knifeMode: !!game.mode.knife });

      if (e.isPlayer) {
        view.group.visible = false;
        view.fpsAnchor.visible = visible;
        if (visible) updateFpsRig(view, e, dt);
        continue;
      }

      view.group.visible = visible;
      if (!visible) continue;

      view.group.position.set(e.x, 0, e.y);
      view.group.rotation.y = Math.atan2(Math.cos(e.angle), Math.sin(e.angle));
      const c = teamColor(e, skinColor);
      view.ring.material.color.copy(c);
      view.bodyMat.emissive.copy(c);
      view.bodyMat.emissiveIntensity = e.hitFlash > 0 ? .85 : .08;
      view.visor.material.color.copy(c);
      drawHealthBar(view.bar, e.hp, `#${c.getHexString()}`);

      if (e.muzzle > 0) {
        view.weaponAnchor.position.z = 5.5 - recoil * 2.4;
        view.weaponAnchor.rotation.x = recoil * .08;
      } else {
        view.weaponAnchor.position.z = 5.5;
        view.weaponAnchor.rotation.x = 0;
      }
      view.muzzle.visible = e.muzzle > 0;
      if (e.muzzle > 0) {
        const s = .7 + Math.random() * .7;
        view.muzzle.scale.setScalar(s);
      }
    }

    for (const [id, view] of views) {
      if (!activeIds.has(id)) {
        scene.remove(view.group);
        if (camera && view.fpsAnchor) camera.remove(view.fpsAnchor);
        view.bar.texture.dispose();
        views.delete(id);
      }
    }

    syncTracers(game, showTracers);
    renderer.render(scene, camera);
  }

  function getMuzzleWorld() {
    if (!camera) return null;
    const view = views.get(0);
    const muzzle = view?.fpsMuzzle;
    if (!muzzle) return null;
    camera.updateMatrixWorld(true);
    muzzle.updateWorldMatrix(true, false);
    const world = new THREE.Vector3();
    muzzle.getWorldPosition(world);
    return { x: world.x, y: world.y, z: world.z };
  }

  function pointerToWorld(clientX, clientY, canvas) {
    if (!renderer || !camera || !groundPlane) return null;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    const hit = new THREE.Vector3();
    const result = raycaster.ray.intersectPlane(groundPlane, hit);
    if (!result) return null;
    return { x: hit.x, y: hit.z };
  }

  function stop() {
    clearViews();
    currentMapIndex = -1;
    adsValue = 0;
    recoil = 0;
    inspectValue = 0;
    shakeValue = 0;
  }

  window.Squad3D = {
    start(canvas, options) {
      init(canvas, options);
      currentMapIndex = -1;
      clearViews();
    },
    render,
    pointerToWorld,
    getMuzzleWorld,
    stop,
    adsFactor() {
      return adsValue > .35 ? .42 + adsValue * .18 : 1;
    },
    adsValue() {
      return adsValue;
    },
    getViewState() {
      return { pitch: viewPitch, ads: adsValue };
    },
    addShake(amount = .2) {
      shakeValue = Math.min(.7, shakeValue + amount);
    },
    performanceStats() {
      return {
        frameMs: Number(performanceState.frameEma.toFixed(1)),
        pixelRatio: Number(performanceState.pixelRatio.toFixed(2)),
        lowQuality: performanceState.lowQuality,
        cachedModels: modelCache.size + sightCache.size
      };
    }
  };
})();
