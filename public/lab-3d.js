/* 万象实验室：CC0 GLB 器材观察器 + 程序化几何体兜底。 */
(function () {
  'use strict';
  if (window.QiluLab3D) return;

  const ASSET_BASE = '/assets/lab/';
  const MODEL_RULES = [
    { file: 'beaker-set.glb', test: n => /烧杯/.test(n) },
    { file: 'flask-set.glb', test: n => /锥形瓶|圆底烧瓶|平底烧瓶|蒸馏烧瓶|烧瓶/.test(n) },
    { file: 'cylinder-set.glb', test: n => /量筒|量杯/.test(n) },
    { file: 'test-tube-rack.glb', test: n => /试管/.test(n) },
    { file: 'pipette-stand.glb', test: n => /移液管|滴管|滴定管/.test(n) },
    { file: 'analytical-balance.glb', test: n => /天平/.test(n) },
    { file: 'ph-meter.glb', test: n => /pH|PH|酸度计/.test(n) },
    { file: 'hotplate-stirrer.glb', test: n => /搅拌|加热板|电炉/.test(n) },
    { file: 'water-bath.glb', test: n => /水浴/.test(n) }
  ];

  const GUIDES = [
    [/烧杯/, '烧杯用于盛放、混合和粗略量取液体；加热时通常垫石棉网，液体量不宜超过烧杯容积的约三分之一。'],
    [/锥形瓶/, '锥形瓶适合振荡混合和滴定承接；瓶底较大、瓶口较窄，振荡时液体不易溅出。'],
    [/圆底烧瓶|蒸馏烧瓶/, '烧瓶常用于加热反应或蒸馏；加热需垫石棉网或使用水浴/电热套，不能直接骤冷。'],
    [/量筒/, '量筒只能用于粗略量取液体体积，不能加热，也不能作为反应容器或配制溶液的容器。'],
    [/滴定管/, '滴定管用于准确放出一定体积液体；使用前需检漏、润洗并排气泡，读数时视线与凹液面最低处相平。'],
    [/移液管|滴管/, '移液管用于准确移取液体；胶头滴管应竖直悬空，不能伸入容器内壁或倒置，防止污染试剂。'],
    [/漏斗/, '过滤时滤纸边缘低于漏斗边缘，液面低于滤纸边缘；漏斗下端紧靠承接烧杯内壁以加快引流。'],
    [/酒精灯|酒精喷灯/, '酒精灯用外焰加热；禁止向燃着的灯内添加酒精、禁止用一只酒精灯引燃另一只，熄灭时用灯帽盖灭。'],
    [/三脚架|石棉网|泥三角/, '加热支撑组件应放稳；烧杯垫石棉网使受热均匀，坩埚可放在泥三角上直接加热。'],
    [/试管/, '试管可用于少量试剂反应；加热液体时液体不超过容积约三分之一，管口不能对着人。'],
    [/集气瓶|毛玻璃片/, '集气瓶用于收集或暂存气体；毛玻璃片磨砂面应朝向瓶口，收集后根据气体密度正放或倒放。'],
    [/导管|橡胶管|橡胶塞/, '连接气体装置前检查气密性；导管伸入反应容器不宜过长，橡胶塞以旋转方式塞紧。'],
    [/天平/, '托盘天平使用前先调平，称量物放在左盘、砝码放在右盘；干燥固体可放在称量纸上，易潮解或腐蚀性药品应放在玻璃器皿中。'],
    [/pH计/, 'pH 计使用前用标准缓冲液校准；测量后用蒸馏水冲洗电极并轻轻吸干，不能擦拭敏感玻璃球泡。'],
    [/温度计/, '温度计不能当搅拌棒使用；测量液体温度时玻璃泡应浸没在液体中，避免接触容器壁或底部。']
  ];

  function guideFor(name, category) {
    const hit = GUIDES.find(([re]) => re.test(name));
    if (hit) return hit[1];
    const fallback = {
      '反应容器': '反应容器用于盛放和混合试剂；加入试剂前确认容器清洁，加热时注意受热均匀和管口朝向。',
      '计量移液': '计量器材读数前放平，视线与液体凹液面最低处相平；不能把计量器材当作反应或加热容器。',
      '分离过滤': '分离操作前先确认器材连接稳定；过滤遵循“一贴、二低、三靠”，蒸发时用玻璃棒持续搅拌。',
      '加热夹持': '加热装置应先固定稳固，再调整高度；取放高温器具使用坩埚钳或试管夹，避免烫伤。',
      '气体密封': '气体制备与收集装置连接后先检查气密性；导管、塞子和集气瓶应按气流方向连接。',
      '称量检测': '测量仪器使用前检查零点或校准状态；读数稳定后记录，避免用手直接接触精密测量部位。'
    };
    return fallback[category] || '该器材可摆放到实验台进行观察和布局；当前简化沙盒只对主烧杯中的部分反应、加热和搅拌过程进行模拟。';
  }

  function modelFor(name) {
    const rule = MODEL_RULES.find(r => r.test(name));
    return rule ? ASSET_BASE + rule.file : null;
  }

  function injectStyle() {
    if (document.getElementById('lab3dStyle')) return;
    const style = document.createElement('style');
    style.id = 'lab3dStyle';
    style.textContent = `
      .lab3d-modal{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:20px;background:rgba(2,7,16,.78);backdrop-filter:blur(10px)}
      .lab3d-modal.hidden{display:none}
      .lab3d-card{width:min(920px,96vw);height:min(680px,92vh);display:grid;grid-template-columns:minmax(0,1.55fr) 300px;overflow:hidden;border:1px solid rgba(110,220,255,.28);border-radius:26px;background:linear-gradient(145deg,#142039,#080d1a);box-shadow:0 30px 110px rgba(0,0,0,.55)}
      .lab3d-stage{position:relative;min-height:320px;background:radial-gradient(circle at 50% 35%,rgba(85,215,255,.13),transparent 48%),#08111f}
      .lab3d-stage canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab}
      .lab3d-stage canvas:active{cursor:grabbing}
      .lab3d-badge{position:absolute;left:16px;top:14px;padding:6px 10px;border:1px solid rgba(120,230,255,.25);border-radius:999px;background:rgba(3,10,22,.62);color:#bff4ff;font:900 11px inherit;pointer-events:none}
      .lab3d-side{display:flex;flex-direction:column;gap:13px;padding:22px;overflow:auto;border-left:1px solid rgba(143,168,255,.16)}
      .lab3d-kicker{color:#67e8f9;font:900 10px/1.2 Orbitron,monospace;letter-spacing:.22em}
      .lab3d-title{margin:0;font-size:24px;color:#f3fbff}
      .lab3d-cat{color:#8ea6c3;font-size:12px;font-weight:900}
      .lab3d-guide{margin:0;padding:13px;border:1px solid rgba(143,168,255,.16);border-radius:15px;background:rgba(255,255,255,.05);color:#c9d9e8;font-size:13px;line-height:1.75}
      .lab3d-source{color:#7186a5;font-size:10px;line-height:1.6}
      .lab3d-actions{display:grid;gap:9px;margin-top:auto}
      .lab3d-btn{border:1px solid rgba(120,230,255,.3);background:rgba(85,215,255,.1);color:#dffaff;border-radius:14px;padding:12px 14px;font:950 13px inherit;cursor:pointer}
      .lab3d-btn.primary{border:0;background:linear-gradient(100deg,#0891b2,#7c3aed);color:white}
      .lab3d-btn.secondary{border-color:rgba(255,209,102,.3);background:rgba(255,209,102,.1);color:#ffe3a3}
      .lab3d-x{position:absolute;right:14px;top:12px;width:36px;height:36px;border:1px solid rgba(255,255,255,.16);border-radius:12px;background:rgba(0,0,0,.35);color:#fff;font-size:22px;cursor:pointer;z-index:2}
      .app3d-btn{position:absolute;right:4px;top:4px;z-index:2;border:1px solid rgba(120,230,255,.32);background:rgba(4,14,28,.78);color:#9eefff;border-radius:999px;padding:2px 6px;font:950 8px/1.2 inherit;cursor:pointer}
      .app-card3d{position:relative;display:flex;min-width:0}
      .app-card3d .apparatus-tool{width:100%}
      @media(max-width:760px){.lab3d-card{grid-template-columns:1fr;grid-template-rows:minmax(280px,46vh) 1fr}.lab3d-side{border-left:0;border-top:1px solid rgba(143,168,255,.16)}}
    `;
    document.head.appendChild(style);
  }

  function disposeObject(root) {
    root.traverse(obj => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach(mat => {
          for (const key in mat) {
            const value = mat[key];
            if (value && value.isTexture) value.dispose();
          }
          mat.dispose();
        });
      }
    });
  }

  function makeMaterial(color, opts = {}) {
    return new THREE.MeshStandardMaterial({
      color,
      roughness: opts.roughness ?? .38,
      metalness: opts.metalness ?? .08,
      transparent: opts.transparent ?? false,
      opacity: opts.opacity ?? 1,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissiveIntensity ?? 0
    });
  }

  function buildProcedural(kind, name) {
    const g = new THREE.Group();
    const glass = makeMaterial(0xbfefff, { roughness: .08, metalness: 0, transparent: true, opacity: .34 });
    const liquid = makeMaterial(0x35c8ff, { roughness: .2, transparent: true, opacity: .62, emissive: 0x0b6ea8, emissiveIntensity: .25 });
    const metal = makeMaterial(0x9fb2c8, { roughness: .28, metalness: .72 });
    const dark = makeMaterial(0x263247, { roughness: .55, metalness: .35 });
    const flame = makeMaterial(0x55d7ff, { emissive: 0x35c8ff, emissiveIntensity: 1.8, transparent: true, opacity: .9 });

    const add = (mesh, x = 0, y = 0, z = 0) => { mesh.position.set(x, y, z); g.add(mesh); return mesh; };
    const cyl = (rt, rb, h, mat, seg = 32, open = false) => new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), mat);
    const box = (w, h, d, mat) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);

    if (/烧杯/.test(name)) {
      add(cyl(.72, .62, 1.45, glass, 40, true), 0, .78);
      add(cyl(.61, .56, .55, liquid, 40), 0, .34);
      const rim = add(new THREE.Mesh(new THREE.TorusGeometry(.72, .025, 8, 40), glass), 0, 1.5);
      rim.rotation.x = Math.PI / 2;
    } else if (/烧瓶|锥形瓶/.test(name)) {
      add(cyl(.2, .62, 1.05, glass, 40, true), 0, .58);
      add(cyl(.18, .18, .72, glass, 32, true), 0, 1.42);
      add(cyl(.52, .56, .42, liquid, 40), 0, .3);
    } else if (/试管/.test(name)) {
      for (let i = -1; i <= 1; i++) {
        add(cyl(.11, .11, 1.25, glass, 24, true), i * .32, .82);
        const bottom = add(new THREE.Mesh(new THREE.SphereGeometry(.11, 20, 12), glass), i * .32, .2);
        bottom.scale.y = .7;
        add(cyl(.09, .09, .34, liquid, 20), i * .32, .36);
      }
      add(box(1.25, .12, .34, dark), 0, .12);
    } else if (/量筒|滴定管|移液管|滴管/.test(name) || ['measure', 'burette', 'pipette', 'dropper'].includes(kind)) {
      add(cyl(.11, .14, 1.75, glass, 28, true), 0, .98);
      add(cyl(.13, .13, .5, liquid, 24), 0, .42);
      add(cyl(.34, .4, .12, dark), 0, .06);
      for (let i = 0; i < 6; i++) add(box(.22, .018, .018, metal), .08, .45 + i * .2);
    } else if (/酒精灯/.test(name) || kind === 'heat') {
      add(cyl(.38, .48, .55, glass, 32), 0, .3);
      add(cyl(.16, .2, .18, metal), 0, .66);
      add(cyl(.05, .05, .18, dark), 0, .82);
      const f = add(new THREE.Mesh(new THREE.ConeGeometry(.18, .48, 24), flame), 0, 1.12);
      f.userData.flame = true;
    } else if (/天平/.test(name) || kind === 'balance') {
      add(box(1.25, .16, .55, dark), 0, .08);
      add(cyl(.055, .055, 1.25, metal), 0, .76);
      add(box(1.55, .08, .08, metal), 0, 1.38);
      for (const x of [-.62, .62]) {
        add(cyl(.3, .3, .05, metal), x, 1.05);
        add(cyl(.015, .015, .32, metal), x, 1.22);
      }
    } else if (/漏斗/.test(name) || kind === 'funnel' || kind === 'sepfunnel') {
      add(cyl(.12, .58, .62, glass, 36, true), 0, 1.35);
      add(cyl(.07, .09, .72, glass, 24, true), 0, .72);
      add(cyl(.5, .5, .08, liquid, 32), 0, 1.12);
    } else if (/铁架台|三脚架|支架/.test(name) || ['stand', 'tripod'].includes(kind)) {
      add(box(1.25, .1, .62, dark), 0, .05);
      add(cyl(.045, .045, 1.8, metal), -.42, .95);
      add(box(.85, .06, .06, metal), -.03, 1.55);
      const ring = add(new THREE.Mesh(new THREE.TorusGeometry(.34, .035, 10, 36), metal), .34, 1.32);
      ring.rotation.x = Math.PI / 2;
    } else {
      add(cyl(.34, .42, 1.1, glass, 32, true), 0, .62);
      add(cyl(.32, .36, .38, liquid, 32), 0, .28);
      add(box(.9, .1, .38, dark), 0, .05);
    }

    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return g;
  }

  function normalize(root) {
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    root.scale.setScalar(2.75 / maxDim);
    root.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(root);
    const center2 = box2.getCenter(new THREE.Vector3());
    root.position.x -= center2.x;
    root.position.z -= center2.z;
    root.position.y -= box2.min.y;
    return center;
  }

  async function ensureThree() {
    if (window.THREE && window.THREE.GLTFLoader) return;
    function load(src) {
      return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = resolve;
        s.onerror = () => reject(new Error('3D 运行库加载失败'));
        document.head.appendChild(s);
      });
    }
    if (!window.THREE) await load('/vendor/three.min.js');
    if (!window.THREE.GLTFLoader) await load('/vendor/GLTFLoader.js');
  }

  async function open(options = {}) {
    injectStyle();
    document.querySelector('.lab3d-modal')?.remove();
    await ensureThree();

    const name = options.name || '实验器材';
    const category = options.category || '';
    const kind = options.kind || '';
    const glb = modelFor(name);
    let disposed = false;
    let raf = 0;
    let mixer = null;
    let modelRoot = null;

    const modal = document.createElement('div');
    modal.className = 'lab3d-modal';
    modal.innerHTML = `
      <div class="lab3d-card" role="dialog" aria-modal="true" aria-label="${name} 3D 观察">
        <div class="lab3d-stage">
          <button class="lab3d-x" type="button" aria-label="关闭">×</button>
          <span class="lab3d-badge">${glb ? 'CC0 模型 · 拖动旋转 / 滚轮缩放' : '程序化示意 · 拖动旋转'}</span>
          <canvas></canvas>
        </div>
        <aside class="lab3d-side">
          <div class="lab3d-kicker">APPARATUS 3D VIEW</div>
          <h2 class="lab3d-title">${name}</h2>
          <div class="lab3d-cat">${category}${glb ? ' · 可商用 CC0 模型' : ' · 基础几何示意'}</div>
          <p class="lab3d-guide">${guideFor(name, category)}</p>
          <div class="lab3d-actions">
            ${options.pourLabel ? `<button class="lab3d-btn secondary" type="button" data-pour>${options.pourLabel}</button>` : ''}
            ${options.actionLabel ? `<button class="lab3d-btn secondary" type="button" data-action>${options.actionLabel}</button>` : ''}
            <button class="lab3d-btn primary" type="button" data-place>放到实验台</button>
            <button class="lab3d-btn" type="button" data-close>返回器材架</button>
          </div>
          <p class="lab3d-source">${glb ? '模型来源：3DAssets.dev Science Laboratory and Cleanroom，CC0 1.0；许可以及来源说明见 /assets/lab/CREDITS.md。' : '未匹配到已下载的 CC0 单件模型；此视图为程序化几何体，不代表精确工程尺寸。'}</p>
        </aside>
      </div>`;
    document.body.appendChild(modal);

    const canvas = modal.querySelector('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, .05, 100);
    camera.position.set(3.4, 2.4, 4.2);
    camera.lookAt(0, 1.15, 0);

    scene.add(new THREE.HemisphereLight(0xdff7ff, 0x182033, 1.65));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3.5, 6, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    scene.add(key);
    const rim = new THREE.PointLight(0x55d7ff, 1.4, 8);
    rim.position.set(-3, 2.2, -2.5);
    scene.add(rim);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(3.2, 64),
      new THREE.MeshStandardMaterial({ color: 0x0b1728, roughness: .82, metalness: .12, transparent: true, opacity: .82 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const pivot = new THREE.Group();
    scene.add(pivot);

    let targetRotX = .12;
    let targetRotY = -.45;
    let rotX = targetRotX;
    let rotY = targetRotY;
    let zoom = 1;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let lastInteraction = performance.now();
    let pourUntil = 0;

    const onDown = e => {
      dragging = true; lastX = e.clientX; lastY = e.clientY; lastInteraction = performance.now();
      canvas.setPointerCapture?.(e.pointerId);
    };
    const onMove = e => {
      if (!dragging) return;
      targetRotY += (e.clientX - lastX) * .01;
      targetRotX = Math.max(-.7, Math.min(.7, targetRotX + (e.clientY - lastY) * .008));
      lastX = e.clientX; lastY = e.clientY; lastInteraction = performance.now();
    };
    const onUp = () => { dragging = false; lastInteraction = performance.now(); };
    const onWheel = e => {
      e.preventDefault();
      zoom = Math.max(.68, Math.min(1.55, zoom + e.deltaY * .001));
      lastInteraction = performance.now();
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas.parentElement);
    resize();

    function setModel(obj) {
      if (modelRoot) { pivot.remove(modelRoot); disposeObject(modelRoot); }
      modelRoot = obj;
      normalize(obj);
      pivot.add(obj);
    }

    if (glb) {
      const loader = new THREE.GLTFLoader();
      loader.load(glb, (gltf) => {
        if (disposed) { disposeObject(gltf.scene); return; }
        setModel(gltf.scene);
        if (gltf.animations && gltf.animations.length) {
          mixer = new THREE.AnimationMixer(gltf.scene);
          mixer.clipAction(gltf.animations[0]).play();
        }
      }, undefined, () => {
        if (!disposed) setModel(buildProcedural(kind, name));
      });
    } else {
      setModel(buildProcedural(kind, name));
    }

    const clock = new THREE.Clock();
    function tick() {
      if (disposed) return;
      raf = requestAnimationFrame(tick);
      const dt = Math.min(.05, clock.getDelta());
      if (!dragging && performance.now() - lastInteraction > 1800) targetRotY += dt * .22;
      rotX += (targetRotX - rotX) * .12;
      rotY += (targetRotY - rotY) * .12;
      pivot.rotation.x = rotX;
      pivot.rotation.y = rotY;
      pivot.scale.setScalar(zoom);
      if (modelRoot) {
        const now = performance.now();
        if (pourUntil > now) {
          const progress = 1 - (pourUntil - now) / 900;
          modelRoot.rotation.z = -Math.sin(Math.max(0, Math.min(1, progress)) * Math.PI) * .82;
        } else if (Math.abs(modelRoot.rotation.z) > .001) {
          modelRoot.rotation.z *= .82;
        } else {
          modelRoot.rotation.z = 0;
        }
      }
      mixer?.update(dt);
      pivot.traverse(o => {
        if (o.userData && o.userData.flame) {
          const s = 1 + Math.sin(performance.now() * .012) * .08;
          o.scale.set(1 / s, s, 1 / s);
        }
      });
      renderer.render(scene, camera);
    }
    tick();

    function close() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      if (modelRoot) disposeObject(modelRoot);
      disposeObject(scene);
      renderer.dispose();
      modal.remove();
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);

    modal.querySelector('[data-close]').addEventListener('click', close);
    modal.querySelector('.lab3d-x').addEventListener('click', close);
    modal.addEventListener('pointerdown', e => { if (e.target === modal) close(); });
    modal.querySelector('[data-place]').addEventListener('click', () => {
      options.onPlace?.();
      close();
    });
    modal.querySelector('[data-pour]')?.addEventListener('click', () => {
      pourUntil = performance.now() + 900;
      options.onPour?.();
    });
    modal.querySelector('[data-action]')?.addEventListener('click', () => {
      options.onAction?.();
      close();
    });
  }

  function closeExisting() {
    document.querySelector('.lab3d-modal')?.remove();
  }

  window.QiluLab3D = { open, close: closeExisting };
})();
