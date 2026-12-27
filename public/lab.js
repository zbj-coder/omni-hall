/* 万象实验室：程序化化学简化模型 + Canvas 2D 物理沙盒。 */
(function () {
  'use strict';
  if (window.__omniLab) return;
  window.__omniLab = true;

  // 抖音号：90639962947。网页端先进入用户搜索结果；若拿到 sec_uid 可替换为 /user/ 主页。
  const DOUYIN_URL = window.QILU_DOUYIN_URL || 'https://www.douyin.com/search/90639962947?type=user';
  const SAVE_KEY = 'lab-progress';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

  const BASIC_REAGENTS = [
    { id: 'water', name: '清水', formula: 'H₂O', color: '#62d8ff', desc: '常用溶剂。' },
    { id: 'salt', name: '食盐', formula: 'NaCl', color: '#e9f6ff', solid: true, desc: '氯化钠，可观察溶解。' },
    { id: 'sugar', name: '蔗糖', formula: 'C₁₂H₂₂O₁₁', color: '#f7fbff', solid: true, desc: '常见糖类，可溶于水。' },
    { id: 'vinegar', name: '白醋', formula: 'CH₃COOH', color: '#f4e6b8', desc: '含醋酸，呈弱酸性。' },
    { id: 'soda', name: '小苏打', formula: 'NaHCO₃', color: '#ffffff', solid: true, desc: '碳酸氢钠，遇酸产生 CO₂。' },
    { id: 'na2co3', name: '纯碱', formula: 'Na₂CO₃', color: '#f4f8ff', solid: true, desc: '碳酸钠，溶液呈碱性。' },
    { id: 'oil', name: '食用油', formula: '油脂', color: '#f6c453', desc: '与水不互溶，密度较小。' },
    { id: 'ethanol', name: '酒精', formula: 'C₂H₅OH', color: '#c8f7ff', desc: '易燃，教学模拟中远离明火。' },
    { id: 'limewater', name: '澄清石灰水', formula: 'Ca(OH)₂', color: '#dff7ff', desc: '遇 CO₂ 变浑浊。' },
    { id: 'iodine', name: '碘水', formula: 'I₂', color: '#b7791f', desc: '遇淀粉显蓝黑色。' },
    { id: 'starch', name: '淀粉', formula: '(C₆H₁₀O₅)n', color: '#f5f0dc', solid: true, desc: '常见多糖。' },
    { id: 'bakingpowder', name: '发酵粉', formula: '复配', color: '#fff4d6', solid: true, desc: '常含碳酸氢钠和酸性成分。' }
  ];
  const ADV_REAGENTS = [
    { id: 'hcl', name: '稀盐酸', formula: 'HCl', color: '#b9f4ff', adv: true, desc: '强酸，可与活泼金属、碳酸盐反应。' },
    { id: 'h2so4', name: '稀硫酸', formula: 'H₂SO₄', color: '#b9e8ff', adv: true, desc: '强酸，可与活泼金属反应制氢。' },
    { id: 'naoh', name: '氢氧化钠', formula: 'NaOH', color: '#c6b8ff', adv: true, desc: '强碱，与酸中和放热。' },
    { id: 'koh', name: '氢氧化钾', formula: 'KOH', color: '#d6c6ff', adv: true, desc: '强碱。' },
    { id: 'caoh2', name: '氢氧化钙', formula: 'Ca(OH)₂', color: '#e8f4f8', adv: true, solid: true, desc: '石灰水溶质。' },
    { id: 'caco3', name: '大理石/石灰石', formula: 'CaCO₃', color: '#cfd8dc', solid: true, adv: true, desc: '遇盐酸产生 CO₂。' },
    { id: 'cao', name: '生石灰', formula: 'CaO', color: '#e8e2d2', solid: true, adv: true, desc: '遇水放热生成熟石灰。' },
    { id: 'indicator', name: '石蕊试剂', formula: 'pH', color: '#9b7cff', adv: true, desc: '酸红碱蓝。' },
    { id: 'phenolphthalein', name: '酚酞', formula: 'C₂₀H₁₄O₄', color: '#f4d7ff', adv: true, desc: '遇碱性溶液变红。' },
    { id: 'mg', name: '镁条', formula: 'Mg', color: '#d8e2ea', solid: true, adv: true, desc: '活泼金属，与酸产生 H₂。' },
    { id: 'zn', name: '锌粒', formula: 'Zn', color: '#b8c4cc', solid: true, adv: true, desc: '实验室制氢常用金属。' },
    { id: 'fe', name: '铁钉/铁粉', formula: 'Fe', color: '#8d99a6', solid: true, adv: true, desc: '可与酸、铜盐发生反应。' },
    { id: 'cu', name: '铜片', formula: 'Cu', color: '#d9824b', solid: true, adv: true, desc: '紫红色金属。' },
    { id: 'al', name: '铝片', formula: 'Al', color: '#dce5ea', solid: true, adv: true, desc: '表面常有致密氧化膜。' },
    { id: 'cuso4', name: '硫酸铜溶液', formula: 'CuSO₄', color: '#39a7ff', adv: true, desc: '蓝色铜盐溶液。' },
    { id: 'cuso4s', name: '硫酸铜晶体', formula: 'CuSO₄·5H₂O', color: '#4f8cff', solid: true, adv: true, desc: '蓝色胆矾，加热可失水变白。' },
    { id: 'agno3', name: '硝酸银', formula: 'AgNO₃', color: '#e8f2ff', adv: true, desc: '遇氯离子生成白色 AgCl 沉淀。' },
    { id: 'bacl2', name: '氯化钡', formula: 'BaCl₂', color: '#eef7ff', adv: true, desc: '检验硫酸根，生成 BaSO₄。' },
    { id: 'nh4cl', name: '氯化铵', formula: 'NH₄Cl', color: '#f2f7ff', solid: true, adv: true, desc: '铵盐，与碱共热产生氨气。' },
    { id: 'kno3', name: '硝酸钾', formula: 'KNO₃', color: '#f5fbff', solid: true, adv: true, desc: '常见钾盐、硝酸盐。' },
    { id: 'mno2', name: '二氧化锰', formula: 'MnO₂', color: '#3a3a3a', solid: true, adv: true, desc: '过氧化氢分解催化剂。' },
    { id: 'h2o2', name: '过氧化氢', formula: 'H₂O₂', color: '#d9fbff', adv: true, desc: '在 MnO₂ 催化下产生 O₂。' },
    { id: 'kmno4', name: '高锰酸钾', formula: 'KMnO₄', color: '#7b2cbf', solid: true, adv: true, desc: '紫黑色固体，可制氧/氧化反应。' },
    { id: 'kclo3', name: '氯酸钾', formula: 'KClO₃', color: '#f6fbff', solid: true, adv: true, desc: '制氧反应物，需严格实验条件。' },
    { id: 'glucose', name: '葡萄糖', formula: 'C₆H₁₂O₆', color: '#fff8df', solid: true, adv: true, desc: '还原性糖。' },
    { id: 'na', name: '钠（模拟）', formula: 'Na', color: '#cfd6dd', solid: true, adv: true, desc: '高危活泼金属，仅作教学图标，不模拟真实操作。' },
    { id: 'gas-o2', name: '氧气集气瓶', formula: 'O₂', color: '#bdefff', gas: true, adv: true, desc: '助燃气体。' },
    { id: 'gas-h2', name: '氢气集气瓶', formula: 'H₂', color: '#e7fbff', gas: true, adv: true, desc: '可燃气体，点燃需验纯。' },
    { id: 'gas-co2', name: '二氧化碳集气瓶', formula: 'CO₂', color: '#d8e4ea', gas: true, adv: true, desc: '不燃烧，可使石灰水变浑浊。' },
    { id: 'gas-nh3', name: '氨气集气瓶', formula: 'NH₃', color: '#e9ffd8', gas: true, adv: true, desc: '有刺激性气味，水溶液呈碱性。' }
  ];
  const ALL_REAGENTS = [...BASIC_REAGENTS, ...ADV_REAGENTS];

  // 化学式资料库：由常见教学离子按电荷平衡生成。
  // 这里不伪造反应规则；catalog 条目只提供名称/化学式/分类查询。
  const CATALOG_CATIONS = [
    { token: 'Na', name: '钠', charge: 1 }, { token: 'K', name: '钾', charge: 1 },
    { token: 'NH4', name: '铵', charge: 1, poly: true }, { token: 'Ag', name: '银', charge: 1 },
    { token: 'Mg', name: '镁', charge: 2 }, { token: 'Ca', name: '钙', charge: 2 },
    { token: 'Ba', name: '钡', charge: 2 }, { token: 'Zn', name: '锌', charge: 2 },
    { token: 'Fe', name: '亚铁', charge: 2 }, { token: 'Cu', name: '铜', charge: 2 },
    { token: 'Pb', name: '铅', charge: 2 }, { token: 'Mn', name: '锰', charge: 2 },
    { token: 'Hg', name: '汞', charge: 2 }, { token: 'Sn', name: '亚锡', charge: 2 },
    { token: 'Ni', name: '镍', charge: 2 }, { token: 'Co', name: '钴', charge: 2 },
    { token: 'Sr', name: '锶', charge: 2 }, { token: 'Al', name: '铝', charge: 3 },
    { token: 'Fe', name: '铁', charge: 3 }, { token: 'Cr', name: '铬', charge: 3 }
  ];
  const CATALOG_ANIONS = [
    { token: 'Cl', root: '氯', charge: 1, mode: 'binary' },
    { token: 'Br', root: '溴', charge: 1, mode: 'binary' },
    { token: 'I', root: '碘', charge: 1, mode: 'binary' },
    { token: 'F', root: '氟', charge: 1, mode: 'binary' },
    { token: 'S', root: '硫', charge: 2, mode: 'binary' },
    { token: 'O', root: '氧', charge: 2, mode: 'binary' },
    { token: 'OH', root: '氢氧', charge: 1, mode: 'hydroxide', poly: true, group: '氢氧化物' },
    { token: 'NO3', root: '硝酸', charge: 1, poly: true },
    { token: 'NO2', root: '亚硝酸', charge: 1, poly: true },
    { token: 'ClO3', root: '氯酸', charge: 1, poly: true },
    { token: 'ClO', root: '次氯酸', charge: 1, poly: true },
    { token: 'MnO4', root: '高锰酸', charge: 1, poly: true },
    { token: 'HCO3', root: '碳酸氢', charge: 1, poly: true, before: true },
    { token: 'H2PO4', root: '磷酸二氢', charge: 1, poly: true, before: true },
    { token: 'HSO4', root: '硫酸氢', charge: 1, poly: true, before: true },
    { token: 'CH3COO', root: '醋酸', charge: 1, poly: true },
    { token: 'SO4', root: '硫酸', charge: 2, poly: true },
    { token: 'SO3', root: '亚硫酸', charge: 2, poly: true },
    { token: 'CO3', root: '碳酸', charge: 2, poly: true },
    { token: 'HPO4', root: '磷酸氢', charge: 2, poly: true, before: true },
    { token: 'CrO4', root: '铬酸', charge: 2, poly: true },
    { token: 'Cr2O7', root: '重铬酸', charge: 2, poly: true },
    { token: 'S2O3', root: '硫代硫酸', charge: 2, poly: true },
    { token: 'C2O4', root: '草酸', charge: 2, poly: true },
    { token: 'PO4', root: '磷酸', charge: 3, poly: true }
  ];
  const subscriptDigits = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉' };
  const toSubscript = (n) => String(n).split('').map(d => subscriptDigits[d] || d).join('');
  const gcd = (a, b) => b ? gcd(b, a % b) : a;
  function ionPart(token, count, poly) {
    if (count <= 1) return token;
    return `${poly ? `(${token})` : token}${toSubscript(count)}`;
  }
  function catalogFormula(c, a) {
    const lcm = (c.charge * a.charge) / gcd(c.charge, a.charge);
    const cn = lcm / c.charge;
    const an = lcm / a.charge;
    return `${ionPart(c.token, cn, c.poly)}${ionPart(a.token, an, a.poly)}`;
  }
  function catalogName(c, a) {
    if (a.mode === 'binary') return `${a.root}化${c.name}`;
    if (a.mode === 'hydroxide') return `${a.root}化${c.name}`;
    return `${a.root}${c.name}`;
  }
  const CHEM_CATALOG = CATALOG_CATIONS.flatMap(c => CATALOG_ANIONS.map(a => {
    const group = a.group || (a.mode === 'binary' ? (a.token === 'O' ? '氧化物' : '盐') : (a.root.includes('酸') ? '盐' : '化合物'));
    return {
      id: `catalog-${c.token}-${a.token}-${c.charge}-${a.charge}`,
      name: catalogName(c, a),
      formula: catalogFormula(c, a),
      category: group,
      desc: `${group}资料卡：由 ${c.name}离子（${c.charge > 0 ? '+' : ''}${c.charge}）与${a.root}根/离子（${a.charge}−）按电荷平衡生成。当前未配置可观察反应规则。`,
      catalog: true
    };
  }));
  const catalogFilter = { q: '', shown: 60 };

  const APPARATUS = [
    ['试管', '反应容器', 'tube'], ['烧杯', '反应容器', 'beaker'], ['锥形瓶', '反应容器', 'flask'],
    ['圆底烧瓶', '反应容器', 'flask'], ['平底烧瓶', '反应容器', 'flask'], ['蒸馏烧瓶', '反应容器', 'distill'],
    ['量筒', '计量移液', 'measure'], ['容量瓶', '计量移液', 'volumetric'], ['滴定管', '计量移液', 'burette'],
    ['移液管', '计量移液', 'pipette'], ['胶头滴管', '计量移液', 'dropper'], ['注射器', '计量移液', 'syringe'],
    ['漏斗', '分离过滤', 'funnel'], ['长颈漏斗', '分离过滤', 'funnel'], ['分液漏斗', '分离过滤', 'sepfunnel'],
    ['玻璃棒', '分离过滤', 'rod'], ['滤纸', '分离过滤', 'filter'], ['蒸发皿', '分离过滤', 'dish'],
    ['表面皿', '分离过滤', 'watchglass'], ['燃烧匙', '分离过滤', 'spoon'], ['水槽', '分离过滤', 'trough'],
    ['酒精灯', '加热夹持', 'heat'], ['酒精喷灯', '加热夹持', 'heat'], ['三脚架', '加热夹持', 'tripod'],
    ['石棉网', '加热夹持', 'gauze'], ['泥三角', '加热夹持', 'triangle'], ['坩埚', '加热夹持', 'crucible'],
    ['坩埚钳', '加热夹持', 'tongs'], ['试管夹', '加热夹持', 'clamp'], ['铁架台', '加热夹持', 'stand'],
    ['铁圈', '加热夹持', 'stand'], ['铁夹', '加热夹持', 'clamp'],
    ['集气瓶', '气体密封', 'gasjar'], ['毛玻璃片', '气体密封', 'plate'], ['导管', '气体密封', 'tube'],
    ['橡胶管', '气体密封', 'hose'], ['橡胶塞', '气体密封', 'stopper'], ['双孔塞', '气体密封', 'stopper'],
    ['气囊', '气体密封', 'bag'], ['干燥管', '气体密封', 'drying'], ['U形管', '气体密封', 'utube'],
    ['冷凝管', '气体密封', 'condenser'], ['尾接管', '气体密封', 'adapter'],
    ['托盘天平', '称量检测', 'balance'], ['砝码盒', '称量检测', 'weights'], ['温度计', '称量检测', 'thermometer'],
    ['pH计', '称量检测', 'meter'], ['镊子', '称量检测', 'tweezers'], ['药匙', '称量检测', 'spoon'], ['研钵', '称量检测', 'mortar']
  ].map(([name, category, kind]) => ({ name, category, kind }));

  function apparatusSVG(kind) {
    const common = 'fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"';
    const shapes = {
      tube: '<path d="M13 5h12M15 5v22a5 5 0 0 0 10 0V5"/><path d="M15 20c3 2 7 2 10 0"/>',
      beaker: '<path d="M9 7h18l-2 22H11Z"/><path d="M12 15h12M13 21h10"/>',
      flask: '<path d="M16 5h6v9l7 14a3 3 0 0 1-3 4H8a3 3 0 0 1-3-4l8-14Z"/><path d="M11 24h16"/>',
      distill: '<path d="M15 5h7v10l6 12a3 3 0 0 1-3 4H9a3 3 0 0 1-3-4l9-12Z"/><path d="M22 9h8l4 5"/>',
      measure: '<path d="M13 5h12l-2 24H15Z"/><path d="M17 11h6M17 16h5M17 21h6"/>',
      volumetric: '<path d="M16 4h6v12l6 13a3 3 0 0 1-3 4H9a3 3 0 0 1-3-4l10-13Z"/><path d="M14 17h10"/>',
      burette: '<path d="M16 4h6v23l-3 5-3-5Z"/><path d="M15 10h8M15 15h8M19 32v4"/>',
      pipette: '<path d="M18 4h4v19l-2 7-2-7Z"/><path d="M17 4h6"/>',
      dropper: '<path d="M17 4h6v8l-3 5-3-5Z"/><path d="M20 17v9M18 29c1-2 3-2 4 0"/>',
      syringe: '<path d="M8 17h20v8H8Z"/><path d="M28 21h5M8 21H4M13 17v8M18 17v8M23 17v8"/>',
      funnel: '<path d="M8 6h24L21 18v11l-4 3V18Z"/>',
      sepfunnel: '<path d="M12 5h16l-4 10v5l5 9H9l5-9v-5Z"/><path d="M17 29h6M20 5v-2"/>',
      rod: '<path d="M9 29 28 7"/><circle cx="28" cy="7" r="2"/>',
      filter: '<path d="M8 8h24L20 22Z"/><path d="M14 24h12M16 28h8"/>',
      dish: '<path d="M7 19c3 7 23 7 26 0Z"/><path d="M9 19c5-3 17-3 22 0"/>',
      watchglass: '<ellipse cx="20" cy="20" rx="14" ry="5"/><path d="M8 20c4 3 20 3 24 0"/>',
      spoon: '<path d="M9 29 24 14"/><ellipse cx="27" cy="11" rx="5" ry="3" transform="rotate(-35 27 11)"/>',
      trough: '<path d="M6 14h28l-3 15H9Z"/><path d="M10 20h20"/>',
      heat: '<path d="M13 29h14M15 29l2-10h6l2 10"/><path d="M20 17c-5-4 1-8 0-12 5 5 7 8 0 12Z"/>',
      tripod: '<path d="M9 12h22M12 12 8 31M28 12l4 19M20 12v19"/>',
      gauze: '<rect x="8" y="13" width="24" height="12"/><path d="M8 17h24M8 21h24M14 13v12M20 13v12M26 13v12"/>',
      triangle: '<path d="M20 7 33 29H7Z"/>',
      crucible: '<path d="M11 15h18l-3 12h-12Z"/><path d="M10 15h20"/>',
      tongs: '<path d="M8 29 25 8M12 31 29 10M24 8l5-3M28 11l4-2"/>',
      clamp: '<path d="M10 29 24 10M22 8l7 5M20 12l7 5"/>',
      stand: '<path d="M12 30h18M15 30V6M15 12h14M25 12v6"/>',
      gasjar: '<path d="M12 8h16v22H12Z"/><path d="M11 8h18M15 14h10"/>',
      plate: '<rect x="8" y="17" width="24" height="7" rx="1"/>',
      hose: '<path d="M7 12c8 0 7 16 15 16s8-12 12-12"/>',
      stopper: '<path d="M13 10h14l3 18H10Z"/><path d="M16 15h8"/>',
      bag: '<path d="M13 12c0-5 14-5 14 0 5 4 5 17-7 18S8 20 13 12Z"/><path d="M17 30h6M20 7v5"/>',
      drying: '<path d="M8 17h7l3-5h4l3 5h7v7h-7l-3 5h-4l-3-5H8Z"/>',
      utube: '<path d="M12 7v17a8 8 0 0 0 16 0V7M12 7h5M23 7h5"/>',
      condenser: '<path d="M7 17h26M10 13h20v8H10Z"/><path d="M14 13V8M26 21v5"/>',
      adapter: '<path d="M8 12h14l8 8-4 4-8-8H8Z"/>',
      balance: '<path d="M7 29h26M11 29V17M29 29V17M8 17h24M12 17l-5 8h10ZM28 17l-5 8h10Z"/>',
      weights: '<rect x="8" y="14" width="24" height="15" rx="2"/><path d="M13 14v-3h14v3M15 21h10"/>',
      thermometer: '<path d="M18 6a3 3 0 0 1 6 0v17a6 6 0 1 1-6 0Z"/><path d="M21 12v13"/>',
      meter: '<rect x="8" y="8" width="24" height="18" rx="3"/><path d="M13 20l4-4 4 3 5-6M17 30h8"/>',
      tweezers: '<path d="M10 30 25 7M14 31 29 9"/>',
      mortar: '<path d="M8 18h24c-2 8-6 11-12 11S10 26 8 18Z"/><path d="M23 17l7-9"/>'
    };
    return `<svg viewBox="0 0 40 40" ${common}>${shapes[kind] || shapes.beaker}</svg>`;
  }

  const apparatusFilter = { q: '', category: '全部' };

  const defaultState = () => ({ xp: 0, unlocked: false, done: {}, spawned: 0, gravityTouched: false });
  let state = defaultState();
  let saveTimer = 0;

  function persist() {
    if (window.QiluLabSim) state = QiluLabSim.migrateProgress(state);
    state.labStateVersion = window.QiluLabSim?.SCHEMA_VERSION || 2;
    try { localStorage.setItem('qilu-save:lab-progress', JSON.stringify({ data: state, version: 2, updatedAt: new Date().toISOString() })); } catch (_) {}
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => window.QiluCloudSave?.save(SAVE_KEY, state, 2), 450);
  }
  async function load() {
    let local = null;
    try { local = JSON.parse(localStorage.getItem('qilu-save:lab-progress') || 'null')?.data; } catch (_) {}
    const cloud = window.QiluCloudSave ? await window.QiluCloudSave.load(SAVE_KEY, null) : null;
    state = Object.assign(defaultState(), local || {}, cloud || {});
    state.done = Object.assign({}, local?.done, cloud?.done);
    if (window.QiluLabSim) state = QiluLabSim.migrateProgress(state);
    persist();
  }

  function toast(text) {
    const el = $('#labToast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 1900);
  }
  function gainXP(key, amount, text) {
    if (state.done[key]) return;
    state.done[key] = true;
    state.xp += amount;
    persist();
    renderMissions();
    $('#labXP').textContent = state.xp;
    toast(`${text} +${amount} 实验积分`);
  }

  /* ---------------- 化学 ---------------- */
  const Sim = window.QiluLabSim || null;
  const chem = {
    doses: {}, temp: 24, heating: false, bubbles: 0, color: null, logCount: 0, gasProduct: ''
  };
  let vessel = Sim ? Sim.createVessel({ id: 'source', label: '气体发生瓶', capacityMl: 500 }) : null;
  let pipeNetwork = null;
  let receiverVessel = null;
  let gasPipeEdgeId = '';
  let liquidPipeEdgeId = '';
  function updateVesselPanel() {
    if (!Sim || !vessel) return;
    const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    const dissolved = Object.values(vessel.species).reduce((a, b) => a + Math.max(0, b), 0);
    set('#vesselVolume', `液体 ${vessel.liquidMl.toFixed(0)} mL`);
    set('#vesselAmount', `溶质/固体 ${(dissolved + vessel.solidMmol).toFixed(1)} mmol`);
    set('#vesselGas', `气体 ${vessel.gasMl.toFixed(0)} mL · 气囊 ${vessel.bagGasMl.toFixed(0)} mL`);
    set('#vesselPh', `pH ${vessel.ph}${vessel.bagConnected ? ' · 导管已连' : ''}`);
    const btn = $('#connectBagBtn');
    if (btn) {
      btn.classList.toggle('on', !!vessel.bagConnected);
      btn.textContent = vessel.bagConnected ? '断开气囊' : '连接气囊';
    }
  }
  function setPipeStatus(text) {
    const el = $('#pipeStatus');
    if (el) el.textContent = text;
  }

  function ensurePipeNetwork(kind) {
    if (!Sim || !vessel) return null;
    if (!pipeNetwork) {
      pipeNetwork = Sim.createNetwork({ id: 'lab-bench-network' });
      Sim.addNode(pipeNetwork, vessel, 'source');
    } else {
      pipeNetwork.nodes.source = vessel;
    }
    if (!receiverVessel) {
      receiverVessel = Sim.createVessel({ id: 'receiver', label: '收集/检验瓶', capacityMl: 500 });
      Sim.addDose(receiverVessel, 'limewater', 2);
      Sim.addNode(pipeNetwork, receiverVessel, 'receiver');
    }
    if (kind === 'gas' && !gasPipeEdgeId) {
      const edge = Sim.connectPipe(pipeNetwork, 'source', 'receiver', 'gas');
      gasPipeEdgeId = edge.edge?.id || '';
    }
    if (kind === 'fluid' && !liquidPipeEdgeId) {
      const edge = Sim.connectPipe(pipeNetwork, 'source', 'receiver', 'fluid');
      liquidPipeEdgeId = edge.edge?.id || '';
    }
    return pipeNetwork;
  }

  function pipeGasToReceiver() {
    if (!Sim || !vessel) return;
    runQuantReaction();
    const net = ensurePipeNetwork('gas');
    if (!net) return;
    const before = Sim.networkTotals(net);
    const moved = Sim.transferGas(net, 'source', 'receiver');
    if (!moved.ok) {
      setPipeStatus(moved.error || '气体转移失败');
      return toast(moved.error || '没有可转移气体');
    }
    const precipBefore = Number(receiverVessel.precipitateMmol) || 0;
    Sim.react(receiverVessel);
    const after = Sim.networkTotals(net);
    const gasDelta = Math.abs(Sim.conservationDelta(before, after).gasMl);
    const precip = Math.max(0, (Number(receiverVessel.precipitateMmol) || 0) - precipBefore);
    addLog(`导管转移 ${moved.volumeMl.toFixed(1)} mL 气体；气体总量守恒误差 ${gasDelta.toFixed(3)} mL。${precip > 0 ? '收集瓶中石灰水变浑浊。' : ''}`, precip > 0 ? 'good' : '');
    if (precip > 0) {
      chem.bubbles = Math.max(chem.bubbles, 14);
      spawnBubbles?.(18);
      gainXP('chem-pipe-co2', 160, '完成导管集气与检验');
    }
    setPipeStatus(`气路已连接：转移 ${moved.volumeMl.toFixed(1)} mL，收集瓶气体 ${receiverVessel.gasMl.toFixed(0)} mL，沉淀 ${receiverVessel.precipitateMmol.toFixed(2)} mmol。`);
    updateVesselPanel();
  }

  function pipeLiquidToReceiver() {
    if (!Sim || !vessel) return;
    const net = ensurePipeNetwork('fluid');
    if (!net) return;
    const before = Sim.networkTotals(net);
    const moved = Sim.transferLiquid(net, 'source', 'receiver', { fraction: 0.5 });
    if (!moved.ok) {
      setPipeStatus(moved.error || '液体转移失败');
      return toast(moved.error || '没有可转移液体');
    }
    const after = Sim.networkTotals(net);
    const delta = Sim.conservationDelta(before, after);
    addLog(`液路转移 ${moved.volumeMl.toFixed(1)} mL；体积变化 ${delta.liquidMl.toFixed(3)} mL，溶质按比例同步转移。`, 'good');
    setPipeStatus(`液路已连接：转移 ${moved.volumeMl.toFixed(1)} mL，源瓶 ${vessel.liquidMl.toFixed(0)} mL，收集瓶 ${receiverVessel.liquidMl.toFixed(0)} mL。`);
    updateVesselPanel();
  }

  function runQuantReaction() {
    if (!Sim || !vessel) return;
    const result = Sim.react(vessel, { heat: chem.heating, catalyst: dose('mno2') > 0 });
    (result.fired || []).forEach(evt => {
      addLog(`${evt.equation} — ${evt.observation}`, evt.category === '沉淀' || evt.category === '气体检验' ? 'good' : 'warn');
      if (/CO₂|O₂|H₂|NH₃/.test(evt.equation)) {
        chem.bubbles = Math.max(chem.bubbles, 12);
        spawnBubbles?.(18);
      }
      if (evt.temp) chem.temp = clamp(chem.temp + evt.temp, 5, 95);
    });
    if (!result.fired.length) toast('当前配比/条件未触发已收录反应');
    updateVesselPanel();
    persist();
  }
  function dose(id) { return chem.doses[id] || 0; }
  function addReagent(r) {
    if (r.adv && !state.unlocked) return openUnlock();
    if (totalDoses() >= 10) return toast('烧杯最多模拟 10 份试剂，请先清空');
    chem.doses[r.id] = dose(r.id) + 1;
    if (!chem.color) chem.color = r.color;
    else chem.color = mixColor(chem.color, r.color, r.solid ? .18 : .42);
    const packText = r.gas ? '由集气气囊导入' : r.solid ? '打开固体试剂瓶盖后用药匙加入' : '打开试剂瓶塞后沿杯壁倒入';
    addLog(`${packText}：${r.name}（${r.formula}）。${r.desc || ''}`, '');
    if (Sim && vessel) {
      Sim.addDose(vessel, r.id);
      updateVesselPanel();
    }
    playPourAnimation(r);
    renderBeaker();
    react();
  }
  function totalDoses() { return Object.values(chem.doses).reduce((a, b) => a + b, 0); }
  function mixColor(a, b, t) {
    const pa = hexRgb(a), pb = hexRgb(b);
    const c = pa.map((v, i) => Math.round(v * (1 - t) + pb[i] * t));
    return `rgb(${c.join(',')})`;
  }
  function hexRgb(h) {
    const s = h.replace('#', '');
    return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16));
  }
  function addLog(text, type = '') {
    const box = $('#reactionLog');
    if (chem.logCount === 0) box.innerHTML = '';
    chem.logCount++;
    const p = document.createElement('div');
    p.className = `log-item ${type}`;
    p.textContent = text;
    box.prepend(p);
    while (box.children.length > 8) box.lastElementChild.remove();
  }
  function consume(pairs) {
    for (const [id, n] of pairs) chem.doses[id] = Math.max(0, dose(id) - n);
  }
  function react(force = false) {
    const has = (...ids) => ids.every(id => dose(id) > 0);
    if (has('vinegar', 'soda')) {
      consume([['vinegar', 1], ['soda', 1]]);
      chem.bubbles = Math.max(chem.bubbles, 9);
      chem.gasProduct = 'CO₂';
      chem.temp = clamp(chem.temp - 1.2, 5, 90);
      addLog('醋酸与碳酸氢钠反应，产生二氧化碳气泡：CH₃COOH + NaHCO₃ → CH₃COONa + H₂O + CO₂↑', 'good');
      gainXP('chem-gas', 80, '完成气泡反应实验');
      spawnBubbles(18);
    }
    if (has('hcl', 'naoh')) {
      consume([['hcl', 1], ['naoh', 1]]);
      chem.temp = clamp(chem.temp + 9, 20, 95);
      chem.color = mixColor(chem.color || '#b9f4ff', '#c6b8ff', .5);
      addLog('强酸强碱发生中和反应并放热：HCl + NaOH → NaCl + H₂O。', 'warn');
      gainXP('chem-neutral', 140, '完成中和反应实验');
    }
    if (has('hcl', 'mg')) {
      consume([['hcl', 1], ['mg', 1]]);
      chem.bubbles = Math.max(chem.bubbles, 12);
      chem.gasProduct = 'H₂';
      chem.temp = clamp(chem.temp + 5, 20, 95);
      addLog('镁与稀盐酸反应产生氢气并放热：Mg + 2HCl → MgCl₂ + H₂↑。', 'warn');
      gainXP('chem-hydrogen', 140, '完成金属与酸实验');
      spawnBubbles(24);
    }
    if (has('cuso4', 'mg')) {
      consume([['cuso4', 1], ['mg', 1]]);
      chem.color = 'rgba(120,210,255,.55)';
      addLog('镁置换铜：蓝色铜离子溶液逐渐变浅，固体表面出现铜。Mg + CuSO₄ → MgSO₄ + Cu。', 'good');
      gainXP('chem-displace', 160, '完成置换反应实验');
    }
    if (has('hcl', 'caco3')) {
      consume([['hcl', 1], ['caco3', 1]]);
      chem.bubbles = Math.max(chem.bubbles, 10);
      chem.gasProduct = 'CO₂';
      addLog('大理石与稀盐酸制取 CO₂：CaCO₃ + 2HCl → CaCl₂ + H₂O + CO₂↑。', 'good');
      gainXP('chem-co2-lab', 120, '完成实验室制二氧化碳');
      spawnBubbles(20);
    }
    if (has('h2so4', 'zn')) {
      consume([['h2so4', 1], ['zn', 1]]);
      chem.bubbles = Math.max(chem.bubbles, 11);
      chem.gasProduct = 'H₂';
      addLog('锌与稀硫酸反应产生氢气：Zn + H₂SO₄ → ZnSO₄ + H₂↑。', 'warn');
      gainXP('chem-hydrogen-zn', 130, '完成锌与酸制氢');
      spawnBubbles(22);
    }
    if (has('h2o2', 'mno2')) {
      consume([['h2o2', 1]]);
      chem.bubbles = Math.max(chem.bubbles, 16);
      chem.gasProduct = 'O₂';
      addLog('二氧化锰催化过氧化氢分解：2H₂O₂ —MnO₂→ 2H₂O + O₂↑；MnO₂ 作为催化剂不被消耗。', 'good');
      gainXP('chem-oxygen', 150, '完成催化制氧模拟');
      spawnBubbles(28);
    }
    if (has('limewater', 'gas-co2')) {
      consume([['gas-co2', 1]]);
      chem.color = 'rgba(235,245,240,.72)';
      addLog('二氧化碳使澄清石灰水变浑浊：CO₂ + Ca(OH)₂ → CaCO₃↓ + H₂O。', 'good');
      gainXP('chem-limewater', 90, '完成二氧化碳检验');
    }
    if (has('starch', 'iodine')) {
      chem.color = 'rgba(35,45,95,.82)';
      addLog('淀粉遇碘显蓝黑色，可用于淀粉检验。', 'good');
      gainXP('chem-starch', 80, '完成淀粉检验');
    }
    if (has('water', 'cao')) {
      consume([['cao', 1]]);
      chem.temp = clamp(chem.temp + 12, 20, 96);
      chem.color = 'rgba(235,245,245,.65)';
      addLog('生石灰遇水放热并生成熟石灰：CaO + H₂O → Ca(OH)₂。', 'warn');
      gainXP('chem-cao', 110, '观察生石灰放热');
    }
    if (dose('phenolphthalein') && (dose('naoh') || dose('koh') || dose('caoh2') || dose('na2co3'))) {
      chem.color = 'rgba(255,92,170,.62)';
      addLog('酚酞遇碱性溶液变为红色。', 'good');
      gainXP('chem-phenolphthalein', 90, '完成酸碱指示剂实验');
    }
    if (has('water', 'salt') && force) {
      addLog('搅拌后食盐扩散溶解，形成无色透明溶液（简化模拟）。', 'good');
      gainXP('chem-dissolve', 60, '完成溶解实验');
    }
    if (dose('indicator')) updateIndicatorColor();
    renderBeaker();
  }
  function updateIndicatorColor() {
    let target = '#9b7cff';
    if (dose('hcl') || (dose('vinegar') && !dose('soda'))) target = '#ff657a';
    else if (dose('naoh') || (dose('soda') && !dose('vinegar'))) target = '#58e6a2';
    chem.color = mixColor(chem.color || target, target, .72);
  }
  function spawnBubbles(n) {
    const layer = $('#bubbleLayer');
    for (let i = 0; i < n; i++) {
      const b = document.createElement('i');
      b.className = 'bubble';
      b.style.left = `${12 + Math.random() * 76}%`;
      b.style.animationDelay = `${Math.random() * .5}s`;
      b.style.width = b.style.height = `${5 + Math.random() * 9}px`;
      layer.appendChild(b);
      setTimeout(() => b.remove(), 2100);
    }
  }
  function dispensePackage(sourceEl) {
    if (!sourceEl) return;
    sourceEl.classList.remove('dispensing');
    void sourceEl.offsetWidth;
    sourceEl.classList.add('dispensing');
    clearTimeout(sourceEl._dispenseTimer);
    sourceEl._dispenseTimer = setTimeout(() => sourceEl.classList.remove('dispensing'), 780);
  }

  function playPourAnimation(reagent) {
    const stream = $('#pourStream');
    if (!stream) return;
    stream.style.background = reagent?.gas
      ? 'linear-gradient(180deg,rgba(220,245,255,.1),rgba(220,245,255,.55))'
      : `linear-gradient(180deg,${reagent?.color || '#9fe8ff'}22,${reagent?.color || '#9fe8ff'}aa)`;
    stream.classList.remove('pour');
    void stream.offsetWidth;
    stream.classList.add('pour');
    clearTimeout(stream._timer);
    stream._timer = setTimeout(() => stream.classList.remove('pour'), 720);
  }

  function renderBeaker() {
    const total = totalDoses();
    $('#liquid').style.height = `${Math.min(78, total * 8)}%`;
    $('#liquid').classList.toggle('has-liquid', total > 0);
    $('#liquid').style.background = chem.color
      ? `linear-gradient(180deg,${chem.color}aa,${chem.color}77)`
      : 'transparent';
    $('#chemTemp').textContent = `${chem.temp.toFixed(1)}°C`;
    $('#chemState').textContent = total ? Object.keys(chem.doses).filter(k => dose(k)).map(k => reagentName(k)).join(' + ') : '等待试剂';
    $('#chemBubbles').textContent = chem.bubbles > 0 ? '产生气体' : '无明显气体';
    $('#beakerLabel').textContent = total ? `${total} 份模拟试剂` : '空烧杯';
    $('#burner').classList.toggle('on', chem.heating);
    const gasBag = $('#gasBag');
    if (gasBag) {
      const gases = Object.keys(chem.doses).filter(id => dose(id) > 0 && ALL_REAGENTS.find(r => r.id === id)?.gas).map(reagentName);
      if (chem.gasProduct) gases.unshift(`${chem.gasProduct}（反应生成）`);
      gasBag.classList.toggle('show', gases.length > 0);
      const label = $('#gasBagLabel');
      if (label) label.textContent = gases.join(' / ') || '气体';
    }
  }
  function reagentName(id) {
    return ALL_REAGENTS.find(r => r.id === id)?.name || id;
  }
  function emptyBeaker() {
    chem.doses = {}; chem.temp = 24; chem.heating = false; chem.bubbles = 0; chem.color = null; chem.logCount = 0; chem.gasProduct = '';
    if (Sim) {
      vessel = Sim.createVessel({ id: 'source', label: '气体发生瓶', capacityMl: 500 });
      pipeNetwork = null;
      receiverVessel = null;
      gasPipeEdgeId = '';
      liquidPipeEdgeId = '';
      setPipeStatus('管路：已清空。可连接气囊、导管收集瓶或建立液路。');
      updateVesselPanel();
      const report = $('#simReport');
      if (report) { report.textContent = ''; report.classList.add('hidden'); }
    }
    $('#reactionLog').innerHTML = '<p class="muted">烧杯已清空。反应模型不保留真实危化品状态。</p>';
    $('#bubbleLayer').innerHTML = '';
    renderBeaker();
  }

  const PRESETS = {
    'acid-gas': {
      title: '酸碱反应与 CO₂ 检验',
      reagents: ['vinegar', 'soda'],
      stir: true,
      goal: '观察气泡、温度变化；若有澄清石灰水可再加入，验证 CO₂ 使石灰水变浑浊。'
    },
    dissolve: {
      title: '溶解与搅拌',
      reagents: ['water', 'salt'],
      stir: true,
      goal: '对比搅拌前后扩散速度，理解溶剂、溶质和溶解过程。'
    },
    density: {
      title: '水油不相溶与密度分层',
      reagents: ['water', 'oil'],
      stir: true,
      goal: '停止搅拌后观察分层：油密度较小，通常位于上层。'
    },
    starch: {
      title: '淀粉的碘检验',
      reagents: ['water', 'starch', 'iodine'],
      stir: true,
      goal: '观察蓝黑色特征反应；这是检验淀粉的常用教学方法。'
    }
  };

  function loadPreset(id) {
    const preset = PRESETS[id];
    if (!preset) return;
    const locked = preset.reagents.some(rid => ALL_REAGENTS.find(r => r.id === rid)?.adv && !state.unlocked);
    if (locked) return openUnlock();
    document.querySelector('.lab-tabs [data-tab="chem"]')?.click();
    emptyBeaker();
    addLog(`<b>教案：${preset.title}</b>`, 'good');
    preset.reagents.forEach((rid, i) => {
      const reagent = ALL_REAGENTS.find(r => r.id === rid);
      if (reagent) setTimeout(() => addReagent(reagent), i * 180);
    });
    setTimeout(() => {
      if (preset.stir) react(true);
      addLog(`实验目标：${preset.goal}`, '');
      toast(`已载入：${preset.title}`);
    }, preset.reagents.length * 180 + 80);
  }

  /* ---------------- 物理 ---------------- */
  const canvas = $('#physCanvas');
  const ctx = canvas.getContext('2d');
  const phys = { bodies: [], segments: [], pendulums: [], tool: 'ball', gravity: 9.8, bounce: .55, paused: false, drag: null, rampStart: null, spawned: 0, selected: null, vectors: true, trails: false };
  let W = 800, H = 620;

  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    W = rect.width; H = rect.height;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function addBody(x, y, type = phys.tool) {
    if (type === 'ramp' || type === 'erase' || type === 'burst' || type === 'pendulum') return;
    const r = type === 'box' ? 22 : 16 + Math.random() * 12;
    phys.bodies.push({ type, x, y, vx: (Math.random() - .5) * 30, vy: 0, r, w: r * 1.8, h: r * 1.8, angle: 0, mass: type === 'box' ? 1.8 : 1, trail: [], hue: 185 + Math.random() * 90 });
    phys.spawned++;
    state.spawned = Math.max(state.spawned, phys.spawned);
    persist();
    if (state.spawned >= 5) gainXP('phys-spawn', 70, '完成五次物体生成');
  }
  function addPendulum(x, y) {
    phys.pendulums.push({ ax: x, ay: clamp(y, 60, H * .45), len: 120 + Math.random() * 50, x, y: y + 140, vx: 0, vy: 0, r: 18 });
    gainXP('phys-pendulum', 150, '解锁并放置摆锤');
  }
  function burst(x, y) {
    for (const b of phys.bodies) {
      const dx = b.x - x, dy = b.y - y, d = Math.hypot(dx, dy) || 1;
      if (d < 220) {
        const f = (1 - d / 220) * 520;
        b.vx += dx / d * f; b.vy += dy / d * f - 80;
      }
    }
    gainXP('phys-burst', 130, '使用爆炸冲量');
  }
  function physicsStep(dt) {
    if (phys.paused) return;
    const g = phys.gravity * 22;
    for (const b of phys.bodies) {
      if (phys.drag?.body === b) continue;
      b.vy += g * dt;
      b.vx *= .998;
      b.x += b.vx * dt; b.y += b.vy * dt;
      const radius = b.type === 'box' ? Math.max(b.w, b.h) * .42 : b.r;
      if (b.x < radius) { b.x = radius; b.vx = Math.abs(b.vx) * phys.bounce; }
      if (b.x > W - radius) { b.x = W - radius; b.vx = -Math.abs(b.vx) * phys.bounce; }
      if (b.y > H - radius) {
        b.y = H - radius; b.vy = -Math.abs(b.vy) * phys.bounce; b.vx *= .94;
        if (Math.abs(b.vy) < 18) b.vy = 0;
      }
      for (const s of phys.segments) collideSegment(b, s);
      b.trail = b.trail || [];
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 42) b.trail.shift();
    }
    collidePairs();
    for (const p of phys.pendulums) {
      p.vy += g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      let dx = p.x - p.ax, dy = p.y - p.ay, d = Math.hypot(dx, dy) || 1;
      const nx = dx / d, ny = dy / d;
      p.x = p.ax + nx * p.len; p.y = p.ay + ny * p.len;
      const radialV = p.vx * nx + p.vy * ny;
      p.vx -= radialV * nx; p.vy -= radialV * ny;
      p.vx *= .999; p.vy *= .999;
      if (p.y > H - p.r) { p.y = H - p.r; p.vy *= -.4; }
    }
  }
  function collideSegment(b, s) {
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    const len2 = dx * dx + dy * dy || 1;
    const t = clamp(((b.x - s.x1) * dx + (b.y - s.y1) * dy) / len2, 0, 1);
    const cx = s.x1 + t * dx, cy = s.y1 + t * dy;
    let nx = b.x - cx, ny = b.y - cy;
    let d = Math.hypot(nx, ny);
    const r = b.type === 'box' ? Math.min(b.w, b.h) * .42 : b.r;
    if (d < r) {
      if (d < .001) { nx = -dy; ny = dx; d = Math.hypot(nx, ny) || 1; }
      nx /= d; ny /= d;
      b.x += nx * (r - d); b.y += ny * (r - d);
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        b.vx -= (1 + phys.bounce) * vn * nx;
        b.vy -= (1 + phys.bounce) * vn * ny;
        b.vx *= .985;
      }
    }
  }
  function collidePairs() {
    for (let i = 0; i < phys.bodies.length; i++) {
      for (let j = i + 1; j < phys.bodies.length; j++) {
        const a = phys.bodies[i], b = phys.bodies[j];
        const ra = a.type === 'box' ? a.w * .42 : a.r, rb = b.type === 'box' ? b.w * .42 : b.r;
        let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        const min = ra + rb;
        if (d > 0 && d < min) {
          const nx = dx / d, ny = dy / d, overlap = min - d;
          a.x -= nx * overlap / 2; a.y -= ny * overlap / 2;
          b.x += nx * overlap / 2; b.y += ny * overlap / 2;
          const rvx = b.vx - a.vx, rvy = b.vy - a.vy, vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const imp = -(1 + phys.bounce) * vn / 2;
            a.vx -= imp * nx; a.vy -= imp * ny;
            b.vx += imp * nx; b.vy += imp * ny;
          }
        }
      }
    }
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(69,227,255,.06)'); grad.addColorStop(1, 'rgba(0,0,0,.12)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(148,220,255,.12)'; ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 42) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 42) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(255,180,84,.75)'; ctx.lineWidth = 9; ctx.lineCap = 'round';
    for (const s of phys.segments) { ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke(); }
    if (phys.rampStart && phys.tempPoint) {
      ctx.setLineDash([8, 8]); ctx.beginPath(); ctx.moveTo(phys.rampStart.x, phys.rampStart.y); ctx.lineTo(phys.tempPoint.x, phys.tempPoint.y); ctx.stroke(); ctx.setLineDash([]);
    }
    for (const p of phys.pendulums) {
      ctx.strokeStyle = 'rgba(238,249,255,.55)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(p.ax, p.ay); ctx.lineTo(p.x, p.y); ctx.stroke();
      ctx.fillStyle = '#ffb454'; ctx.beginPath(); ctx.arc(p.ax, p.ay, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#7c5cff'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    for (const b of phys.bodies) {
      if (phys.trails && b.trail?.length > 1) {
        ctx.beginPath();
        b.trail.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
        ctx.strokeStyle = `hsla(${b.hue},90%,72%,.28)`; ctx.lineWidth = 2; ctx.stroke();
      }
      const g = ctx.createRadialGradient(b.x - b.r * .35, b.y - b.r * .4, 3, b.x, b.y, b.r * 1.3);
      g.addColorStop(0, `hsl(${b.hue},90%,78%)`); g.addColorStop(1, `hsl(${b.hue},72%,42%)`);
      ctx.fillStyle = g; ctx.strokeStyle = phys.selected === b ? '#ffe08a' : 'rgba(255,255,255,.35)'; ctx.lineWidth = phys.selected === b ? 4 : 2;
      if (b.type === 'box') {
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(clamp(b.vx * .002, -.5, .5));
        roundRect(-b.w / 2, -b.h / 2, b.w, b.h, 8); ctx.fill(); ctx.stroke(); ctx.restore();
      } else {
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      if (phys.vectors) {
        drawArrow(b.x, b.y, b.x + clamp(b.vx * 1.4, -90, 90), b.y + clamp(b.vy * 1.4, -90, 90), '#6dffb0', 'v');
        drawArrow(b.x, b.y, b.x, b.y + clamp(phys.gravity * b.mass * 2.2, 18, 95), '#ff8a5c', 'G');
      }
    }
    updateForceReadout();
    requestAnimationFrame((t) => {
      const dt = Math.min(.033, (t - (phys.last || t)) / 1000); phys.last = t;
      physicsStep(dt); draw();
    });
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function drawArrow(x1, y1, x2, y2, color, label) {
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
    if (len < 5) return;
    const a = Math.atan2(dy, dx);
    ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - 9 * Math.cos(a - .42), y2 - 9 * Math.sin(a - .42)); ctx.lineTo(x2 - 9 * Math.cos(a + .42), y2 - 9 * Math.sin(a + .42)); ctx.closePath(); ctx.fill();
    ctx.font = '900 11px system-ui'; ctx.fillText(label, x2 + 4, y2 - 4); ctx.restore();
  }
  function updateForceReadout() {
    const el = $('#forceReadout');
    if (!el) return;
    const b = phys.selected;
    if (!b) { el.textContent = '点击物体查看质量、速度、动能与重力估算。绿色为速度矢量，橙色为重力矢量。'; return; }
    const speed = Math.hypot(b.vx, b.vy) / 22;
    const ke = .5 * b.mass * speed * speed;
    const weight = b.mass * phys.gravity;
    el.textContent = `选中：${b.type === 'box' ? '方块' : '小球'}\n质量 m ≈ ${b.mass.toFixed(1)} kg\n速率 v ≈ ${speed.toFixed(2)} m/s\n动能 Ek ≈ ${ke.toFixed(2)} J\n重力 G = mg ≈ ${weight.toFixed(1)} N`;
  }
  function pointerPos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function hitBody(p) {
    for (let i = phys.bodies.length - 1; i >= 0; i--) {
      const b = phys.bodies[i];
      if (Math.hypot(p.x - b.x, p.y - b.y) < b.r + 8) return b;
    }
    return null;
  }
  function initPhysicsInput() {
    canvas.addEventListener('pointerdown', (e) => {
      const p = pointerPos(e); canvas.setPointerCapture(e.pointerId);
      if (phys.tool === 'erase') {
        const b = hitBody(p);
        if (b) phys.bodies.splice(phys.bodies.indexOf(b), 1);
        return;
      }
      if (phys.tool === 'burst') { if (!requireUnlock()) return; burst(p.x, p.y); return; }
      if (phys.tool === 'ramp') { if (!requireUnlock()) return; phys.rampStart = p; phys.tempPoint = p; return; }
      if (phys.tool === 'pendulum') { if (!requireUnlock()) return; addPendulum(p.x, p.y); return; }
      const b = hitBody(p) || (addBody(p.x, p.y), phys.bodies[phys.bodies.length - 1]);
      phys.selected = b;
      phys.drag = { body: b, dx: b.x - p.x, dy: b.y - p.y, lastX: p.x, lastY: p.y };
      b.vx = b.vy = 0;
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = pointerPos(e);
      if (phys.rampStart) phys.tempPoint = p;
      if (phys.drag) {
        const d = phys.drag;
        d.body.x = p.x + d.dx; d.body.y = p.y + d.dy;
        d.body.vx = (p.x - d.lastX) * 18; d.body.vy = (p.y - d.lastY) * 18;
        d.lastX = p.x; d.lastY = p.y;
      }
    });
    canvas.addEventListener('pointerup', (e) => {
      const p = pointerPos(e);
      if (phys.rampStart && phys.tempPoint) {
        const s = phys.rampStart, t = p;
        if (Math.hypot(t.x - s.x, t.y - s.y) > 35) {
          phys.segments.push({ x1: s.x, y1: s.y, x2: t.x, y2: t.y });
          gainXP('phys-ramp', 110, '放置固定斜面');
        }
        phys.rampStart = null; phys.tempPoint = null;
      }
      phys.drag = null;
    });
    $('#gravity').addEventListener('input', (e) => {
      phys.gravity = Number(e.target.value); $('#gravityVal').textContent = phys.gravity.toFixed(1);
      if (!state.gravityTouched) { state.gravityTouched = true; gainXP('phys-gravity', 50, '调整重力参数'); }
    });
    $('#bounce').addEventListener('input', (e) => { phys.bounce = Number(e.target.value); $('#bounceVal').textContent = phys.bounce.toFixed(2); });
    $('#pausePhys').addEventListener('click', (e) => { phys.paused = !phys.paused; e.target.textContent = phys.paused ? '继续' : '暂停'; });
    $('#clearPhys').addEventListener('click', () => { phys.bodies = []; phys.segments = []; phys.pendulums = []; phys.selected = null; });
    $('#forceVectors').addEventListener('change', (e) => { phys.vectors = e.target.checked; });
    $('#showTrails').addEventListener('change', (e) => { phys.trails = e.target.checked; });
    $$('[data-phys]').forEach(btn => btn.addEventListener('click', () => {
      const tool = btn.dataset.phys;
      if (['ramp', 'burst', 'pendulum'].includes(tool) && !requireUnlock()) return;
      phys.tool = tool;
      $$('[data-phys]').forEach(b => b.classList.toggle('on', b === btn));
      canvas.style.cursor = tool === 'erase' ? 'not-allowed' : 'crosshair';
    }));
  }

  /* ---------------- UI / 解锁 / 任务 ---------------- */
  const CHEM_MISSIONS = [
    { key: 'chem-dissolve', title: '溶解实验', desc: '加入清水和食盐，然后点击搅拌。', xp: 60 },
    { key: 'chem-gas', title: '二氧化碳气泡', desc: '混合白醋与小苏打。', xp: 80 },
    { key: 'chem-gravity', title: '温度变化', desc: '点燃酒精灯并观察温度上升。', xp: 50 },
    { key: 'chem-neutral', title: '中和放热（进阶）', desc: '混合稀盐酸与氢氧化钠。', xp: 140, adv: true },
    { key: 'chem-hydrogen', title: '金属与酸（进阶）', desc: '混合镁条和稀盐酸。', xp: 140, adv: true }
  ];
  const PHYS_MISSIONS = [
    { key: 'phys-spawn', title: '生成 5 个物体', desc: '在画布中连续添加小球或方块。', xp: 70 },
    { key: 'phys-gravity', title: '改变重力', desc: '拖动重力滑块，观察下落差异。', xp: 50 },
    { key: 'phys-ramp', title: '搭建斜面（进阶）', desc: '解锁后选择斜面并拖拽生成。', xp: 110, adv: true },
    { key: 'phys-burst', title: '爆炸冲量（进阶）', desc: '解锁后在物体附近点击施加冲量。', xp: 130, adv: true },
    { key: 'phys-pendulum', title: '放置摆锤（进阶）', desc: '解锁后点击画布生成摆锤。', xp: 150, adv: true }
  ];
  function renderMissions() {
    const render = (list, el) => el.innerHTML = list.map(m => `
      <div class="mission-card ${state.done[m.key] ? 'done' : ''}">
        <em>${state.done[m.key] ? '已完成' : `+${m.xp}`}</em>
        <b>${m.title}${m.adv && !state.unlocked ? ' 🔒' : ''}</b>
        <span>${m.desc}</span>
      </div>`).join('');
    render(CHEM_MISSIONS, $('#chemMissions'));
    render(PHYS_MISSIONS, $('#physMissions'));
    $('#advancedChemGroup').classList.toggle('locked', !state.unlocked);
    $('#advancedPhysGroup').classList.toggle('locked', !state.unlocked);
    $('#openUnlock').textContent = state.unlocked ? '进阶器材已解锁' : '解锁更多器材';
  }
  function requireUnlock() {
    if (state.unlocked) return true;
    openUnlock();
    return false;
  }
  let followTimer = 0, linkOpened = false, seconds = 5;
  function openUnlock() {
    $('#unlockModal').classList.add('open');
    $('#douyinLink').href = DOUYIN_URL;
    seconds = 5; linkOpened = false;
    const btn = $('#confirmFollow');
    btn.disabled = true;
    btn.innerHTML = '请先打开抖音并等待 <span id="followCount">5</span>s';
    clearInterval(followTimer);
    followTimer = setInterval(() => {
      seconds--;
      const c = $('#followCount');
      if (c) c.textContent = Math.max(0, seconds);
      if (seconds <= 0) {
        clearInterval(followTimer);
        btn.disabled = !linkOpened;
        btn.textContent = linkOpened ? '我已关注作者，解锁器材' : '请先点击打开抖音链接';
      }
    }, 1000);
  }
  function closeUnlock() { $('#unlockModal').classList.remove('open'); clearInterval(followTimer); }

  function packageKind(r) {
    if (r.gas) return 'gas';
    if (r.solid) return 'solid';
    return 'liquid';
  }

  function packageIcon(r) {
    const kind = packageKind(r);
    if (kind === 'gas') {
      return `<span class="pkg pkg-gas" title="气囊包装"><i></i><b>气囊</b></span>`;
    }
    const label = kind === 'solid' ? '瓶盖' : '瓶塞';
    return `<span class="pkg pkg-${kind}" title="${label}包装"><i class="cap"></i><i class="bottle"></i></span>`;
  }

  function reagentButton(r) {
    return `<button class="reagent-btn pkg-btn-${packageKind(r)}" draggable="true" data-reagent="${r.id}">
      ${packageIcon(r)}<span class="reagent-name">${r.name}</span><small>${r.formula}</small>
    </button>`;
  }

  function renderApparatus() {
    const q = apparatusFilter.q.trim().toLowerCase();
    const categories = ['全部', ...new Set(APPARATUS.map(a => a.category))];
    const catEl = $('#apparatusCategories');
    if (catEl) {
      catEl.innerHTML = categories.map(c =>
        `<button type="button" data-app-cat="${c}" class="${c === apparatusFilter.category ? 'on' : ''}">${c}</button>`
      ).join('');
    }
    const list = APPARATUS.filter(a =>
      (apparatusFilter.category === '全部' || a.category === apparatusFilter.category) &&
      (!q || `${a.name}${a.category}`.toLowerCase().includes(q))
    );
    const tray = $('#apparatusTray');
    if (tray) {
      tray.innerHTML = list.map(a => `
        <div class="app-card3d">
          <button type="button" class="apparatus-tool" draggable="true" data-app="${a.name}" data-kind="${a.kind}">
            ${apparatusSVG(a.kind)}<span>${a.name}</span>
          </button>
          <button type="button" class="app3d-btn" data-preview="${a.name}" title="3D 观察与操作提示">3D</button>
        </div>`).join('') || '<p class="muted">没有匹配器材。</p>';
    }
    const count = $('#apparatusCount');
    if (count) count.textContent = `${APPARATUS.length} 种`;
  }
  function renderReagents(filter = '') {
    const q = filter.trim().toLowerCase();
    const match = (r) => !q || `${r.name}${r.formula}${r.desc || ''}`.toLowerCase().includes(q);
    const basic = BASIC_REAGENTS.filter(match);
    const adv = ADV_REAGENTS.filter(match);
    $('#basicReagents').innerHTML = basic.map(reagentButton).join('') || '<p class="muted">没有匹配的基础试剂。</p>';
    $('#advancedReagents').innerHTML = adv.map(reagentButton).join('') || '<p class="muted">没有匹配的进阶试剂。</p>';
    $('#chemCount').textContent = `${ALL_REAGENTS.length} 种可模拟`;
    document.querySelectorAll('[data-reagent]').forEach(btn => {
      btn.addEventListener('click', () => {
        dispensePackage(btn);
        addReagent(ALL_REAGENTS.find(x => x.id === btn.dataset.reagent));
      });
      btn.addEventListener('dragstart', (e) => {
        dispensePackage(btn);
        e.dataTransfer.setData('text/reagent', btn.dataset.reagent);
      });
    });
  }
  function renderCatalog() {
    const grid = $('#catalogGrid');
    if (!grid) return;
    const q = catalogFilter.q.trim().toLowerCase();
    const matches = CHEM_CATALOG.filter(r => !q || `${r.name}${r.formula}${r.category}`.toLowerCase().includes(q));
    const shown = matches.slice(0, catalogFilter.shown);
    $('#catalogCount').textContent = `${CHEM_CATALOG.length} 条`;
    grid.innerHTML = shown.map(r => `
      <button type="button" class="catalog-card" data-catalog="${r.id}">
        <b>${r.name}</b><small>${r.formula}</small><em>${r.category}</em>
      </button>`).join('') || '<p class="muted">没有匹配的资料卡。</p>';
    const more = $('#catalogMore');
    if (more) {
      more.classList.toggle('hidden', matches.length <= catalogFilter.shown);
      more.textContent = `再显示 ${Math.min(60, matches.length - catalogFilter.shown)} 条（共 ${matches.length} 条）`;
    }
    grid.querySelectorAll('[data-catalog]').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = CHEM_CATALOG.find(x => x.id === btn.dataset.catalog);
        if (!item) return;
        addLog(`<b>资料卡：${item.name}</b>（${item.formula}）。${item.desc}`, '');
        toast(`${item.name} ${item.formula}`);
      });
    });
  }
  let lab3dLoading = null;
  function ensureLab3D() {
    if (window.QiluLab3D) return Promise.resolve(window.QiluLab3D);
    if (lab3dLoading) return lab3dLoading;
    lab3dLoading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/lab-3d.js?v=3.6.1';
      script.onload = () => window.QiluLab3D ? resolve(window.QiluLab3D) : reject(new Error('3D 观察器未就绪'));
      script.onerror = () => reject(new Error('3D 观察器加载失败'));
      document.head.appendChild(script);
    });
    return lab3dLoading;
  }

  function apparatusQuickAction(name) {
    if (/酒精灯|酒精喷灯/.test(name)) {
      return {
        label: chem.heating ? '关闭加热' : '点燃并加热主烧杯',
        run: () => $('#heatBtn')?.click()
      };
    }
    if (/玻璃棒/.test(name)) {
      return { label: '用玻璃棒搅拌', run: () => $('#stirBtn')?.click() };
    }
    if (/胶头滴管|移液管|滴定管/.test(name)) {
      return { label: '去选择试剂', run: () => { $('#chemSearch')?.focus(); toast('先在左侧选择试剂，再按实验提示滴加。'); } };
    }
    if (/pH计/.test(name)) {
      return { label: '读取当前溶液酸碱度', run: () => {
        if (!chem.color) return toast('烧杯为空，请先加入试剂。');
        const acidic = chem.doses.hcl || chem.doses.vinegar || chem.doses.h2so4;
        const alkaline = chem.doses.naoh || chem.doses.koh || chem.doses.na2co3;
        addLog(`<b>pH 粗略读数：</b>${acidic ? '酸性（教学示意）' : alkaline ? '碱性（教学示意）' : '中性或弱缓冲体系；未接入离子平衡计算，不能作为定量 pH。'}`, '');
      } };
    }
    return null;
  }

  function apparatusPourAction(name) {
    if (!/烧杯|锥形瓶|烧瓶|试管|量筒|量杯|容量瓶|漏斗|滴管|移液管|滴定管/.test(name)) return null;
    return {
      label: /滴管|移液管|滴定管/.test(name) ? '模拟滴加' : '模拟倾倒',
      run: () => {
        if (totalDoses() > 0) {
          playPourAnimation({ color: chem.color || '#9fe8ff' });
          addLog(`使用${name}进行规范操作：瓶塞/胶头按要求放置，倾倒时标签朝手心，瓶口紧挨承接容器口。`, '');
        } else {
          toast('已播放操作动作；先加入试剂后可看到液流反馈。');
        }
      }
    };
  }

  function apparatusInteraction(name) {
    const quick = apparatusQuickAction(name);
    if (quick) return quick;
    if (/导管|橡胶管|玻璃管|软管/.test(name)) {
      return { label: '连接导管', run: () => $('#connectPipeBtn')?.click() };
    }
    if (/气囊|集气袋/.test(name)) {
      return { label: '连接气囊', run: () => $('#connectBagBtn')?.click() };
    }
    if (/集气瓶|广口瓶/.test(name)) {
      return { label: '作为收集瓶导气', run: () => {
        $('#connectPipeBtn')?.click();
        setTimeout(() => $('#transferGasBtn')?.click(), 80);
      } };
    }
    if (/漏斗/.test(name)) {
      return { label: '放入漏斗并引流', run: () => addLog('漏斗已固定：玻璃棒靠三层滤纸，烧杯口紧靠玻璃棒引流。', '') };
    }
    const pour = apparatusPourAction(name);
    if (pour) return pour;
    return { label: '放置并观察', run: () => addLog(`已将${name}放到实验台，可拖动位置；双击图标移除。`, '') };
  }

  async function previewApparatus(name) {
    const item = APPARATUS.find(a => a.name === name);
    if (!item) return;
    try {
      const viewer = await ensureLab3D();
      const action = apparatusQuickAction(name);
      const pour = apparatusPourAction(name);
      viewer.open({
        name: item.name,
        category: item.category,
        kind: item.kind,
        actionLabel: action?.label || '',
        onAction: () => action?.run(),
        pourLabel: pour?.label || '',
        onPour: () => pour?.run(),
        onPlace: () => addApparatusChip(item.name, 90 + Math.random() * 240, 90 + Math.random() * 160)
      });
    } catch (err) {
      toast(err.message || '3D 观察器加载失败');
    }
  }

  function addApparatusChip(name, x, y) {
    const layer = $('#apparatusLayer');
    const kind = APPARATUS.find(a => a.name === name)?.kind || 'beaker';
    const interaction = apparatusInteraction(name);
    const chip = document.createElement('div');
    chip.className = `apparatus-chip apparatus-model-chip bench-2d kind-${kind}`;
    chip.dataset.appName = name;
    chip.innerHTML = `
      <button type="button" class="chip3d" title="打开 3D 观察器">3D</button>
      <div class="bench-2d-art" aria-hidden="true">${apparatusSVG(kind)}</div>
      <span class="bench-2d-name">${name}</span>
      <div class="bench-2d-actions">
        <button type="button" class="chip-use">${interaction.label}</button>
      </div>`;
    chip.style.left = `${clamp(x - 58, 4, Math.max(4, layer.clientWidth - 116))}px`;
    chip.style.top = `${clamp(y - 24, 4, Math.max(4, layer.clientHeight - 132))}px`;
    chip.querySelector('.chip3d')?.addEventListener('click', (e) => {
      e.stopPropagation();
      previewApparatus(name);
    });
    chip.querySelector('.chip-use')?.addEventListener('click', (e) => {
      e.stopPropagation();
      interaction.run();
      chip.classList.add('used');
      setTimeout(() => chip.classList.remove('used'), 360);
    });
    chip.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      chip.setPointerCapture(e.pointerId);
      chip.classList.add('dragging');
      const move = (ev) => {
        const rect = layer.getBoundingClientRect();
        chip.style.left = `${clamp(ev.clientX - rect.left - 52, 0, rect.width - 104)}px`;
        chip.style.top = `${clamp(ev.clientY - rect.top - 42, 0, rect.height - 118)}px`;
      };
      const up = (ev) => {
        chip.classList.remove('dragging');
        chip.removeEventListener('pointermove', move);
        chip.removeEventListener('pointerup', up);
        const overBeaker = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.beaker-wrap,.chem-vessel,.beaker');
        if (overBeaker && /烧杯|锥形瓶|烧瓶|试管|量筒|容量瓶/.test(name)) interaction.run();
      };
      chip.addEventListener('pointermove', move); chip.addEventListener('pointerup', up);
    });
    chip.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      chip.remove();
    });
    layer.appendChild(chip);
    toast(`${name}已放到主实验区，可拖动、点击操作或拖到容器上`);
  }
  function initDragAndDrop() {
    const zone = $('#chemDropZone');
    const tray = $('#apparatusTray');
    tray?.addEventListener('dragstart', (e) => {
      const btn = e.target.closest('[data-app]');
      if (btn) e.dataTransfer.setData('text/apparatus', btn.dataset.app);
    });
    tray?.addEventListener('click', (e) => {
      const previewBtn = e.target.closest('[data-preview]');
      if (previewBtn) {
        e.preventDefault();
        e.stopPropagation();
        previewApparatus(previewBtn.dataset.preview);
        return;
      }
      const btn = e.target.closest('[data-app]');
      if (btn) addApparatusChip(btn.dataset.app, 80 + Math.random() * 260, 80 + Math.random() * 180);
    });
    $('#apparatusSearch')?.addEventListener('input', (e) => {
      apparatusFilter.q = e.target.value;
      renderApparatus();
    });
    $('#apparatusCategories')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-app-cat]');
      if (!btn) return;
      apparatusFilter.category = btn.dataset.appCat;
      renderApparatus();
    });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault(); zone.classList.remove('drag-over');
      const rect = zone.getBoundingClientRect();
      const reagentId = e.dataTransfer.getData('text/reagent');
      const apparatus = e.dataTransfer.getData('text/apparatus');
      if (reagentId) {
        const source = document.querySelector(`[data-reagent="${CSS.escape(reagentId)}"]`);
        const targetApparatus = e.target.closest?.('.bench-2d')?.dataset.appName;
        dispensePackage(source);
        addReagent(ALL_REAGENTS.find(r => r.id === reagentId));
        if (targetApparatus) {
          addLog(`试剂已按滴加/倾倒流程加入与「${targetApparatus}」配套的主反应容器；可点击器材卡片上的操作按钮继续。`, '');
        }
      }
      if (apparatus) addApparatusChip(apparatus, e.clientX - rect.left, e.clientY - rect.top);
    });
  }
  function initUI() {
    renderReagents();
    renderCatalog();
    renderApparatus();
    $('#chemSearch').addEventListener('input', (e) => renderReagents(e.target.value));
    $('#catalogSearch')?.addEventListener('input', (e) => {
      catalogFilter.q = e.target.value;
      catalogFilter.shown = 60;
      renderCatalog();
    });
    $('#catalogMore')?.addEventListener('click', () => {
      catalogFilter.shown += 60;
      renderCatalog();
    });
    initDragAndDrop();
    $('#heatBtn').addEventListener('click', () => {
      chem.heating = !chem.heating;
      if (chem.heating) {
        addLog('酒精灯点燃，温度开始上升。', 'warn');
        const heatLoop = setInterval(() => {
          if (!chem.heating) return clearInterval(heatLoop);
          chem.temp = clamp(chem.temp + .8, 24, 82);
          if (chem.temp > 55 && dose('water')) chem.bubbles = Math.max(chem.bubbles, 3);
          if (chem.temp >= 82) { chem.heating = false; addLog('达到简化模型温度上限，停止加热。', 'warn'); }
          renderBeaker();
        }, 350);
        gainXP('chem-gravity', 50, '完成加热观察');
      } else addLog('停止加热。', '');
      renderBeaker();
    });
    $('#stirBtn').addEventListener('click', () => { react(true); runQuantReaction(); toast('已搅拌并运行定量规则'); });
    $('#emptyBeaker').addEventListener('click', emptyBeaker);
    $('#runSimBtn')?.addEventListener('click', runQuantReaction);
    $('#connectBagBtn')?.addEventListener('click', () => {
      if (!Sim || !vessel) return;
      Sim.connectBag(vessel, !vessel.bagConnected);
      addLog(vessel.bagConnected ? '已连接集气气囊，新产生气体将进入气囊。' : '已断开集气气囊。', '');
      updateVesselPanel();
    });
    $('#bubbleLimeBtn')?.addEventListener('click', () => {
      if (!Sim || !vessel) return;
      const result = Sim.bubbleGas(vessel, vessel, 'co2');
      if (!result.ok) return toast(result.error || '没有可导入的气体');
      addLog(`将 ${result.volumeMl.toFixed(0)} mL 气体导入石灰水。${result.precipitateDelta > 0 ? '观察到白色碳酸钙沉淀，溶液变浑浊。' : '气体已通入。'}`, result.precipitateDelta > 0 ? 'good' : '');
      if (result.precipitateDelta > 0) {
        chem.bubbles = Math.max(chem.bubbles, 10);
        spawnBubbles?.(16);
        gainXP('chem-co2-lime', 120, '完成 CO₂ 检验');
      }
      updateVesselPanel();
    });
    $('#connectPipeBtn')?.addEventListener('click', () => {
      if (!Sim || !vessel) return;
      ensurePipeNetwork('gas');
      addLog('已用导管连接气体发生瓶与收集/检验瓶；可先反应产气，再点击“经导管导气”。', '');
      setPipeStatus('气路导管和石灰水收集瓶已连接，阀门打开。');
      updateVesselPanel();
    });
    $('#transferGasBtn')?.addEventListener('click', pipeGasToReceiver);
    $('#transferLiquidBtn')?.addEventListener('click', pipeLiquidToReceiver);
    $('#reportBtn')?.addEventListener('click', () => {
      if (!Sim || !vessel) return;
      const report = $('#simReport');
      if (!report) return;
      report.textContent = Sim.getReport(vessel);
      report.classList.toggle('hidden');
      if (!report.classList.contains('hidden')) report.scrollTop = 0;
    });
    updateVesselPanel();
    document.querySelectorAll('[data-preset]').forEach(btn => {
      btn.addEventListener('click', () => loadPreset(btn.dataset.preset));
    });
    window.OmniLab = { loadPreset, presets: Object.keys(PRESETS) };
    $('#openUnlock').addEventListener('click', () => state.unlocked ? toast('进阶器材已随账号保存') : openUnlock());
    $('#closeUnlock').addEventListener('click', closeUnlock);
    $('#douyinLink').addEventListener('click', () => {
      linkOpened = true;
      toast('请在打开的抖音页面完成关注，然后返回');
      if (seconds <= 0) $('#confirmFollow').disabled = false;
    });
    $('#confirmFollow').addEventListener('click', () => {
      if (!linkOpened || seconds > 0) return;
      state.unlocked = true; persist(); renderMissions(); closeUnlock();
      toast('荣誉解锁成功，进阶器材已保存');
    });
    $('#unlockModal').addEventListener('click', (e) => { if (e.target.id === 'unlockModal') closeUnlock(); });
    $$('.lab-tabs button').forEach(btn => btn.addEventListener('click', () => {
      $$('.lab-tabs button').forEach(b => b.classList.toggle('on', b === btn));
      const tab = btn.dataset.tab;
      $$('.lab-panel').forEach(p => p.classList.add('hidden'));
      $(`#panel-${tab}`).classList.remove('hidden');
      if (tab === 'phys') setTimeout(resizeCanvas, 60);
    }));
    $('#guideList').innerHTML = [
      '白醋 + 小苏打：观察 CO₂ 气泡与温度下降。',
      '清水 + 食盐后搅拌：观察溶解。',
      '解锁进阶器材后尝试中和、制氢和金属置换。',
      '物理沙盒中添加物体、调整重力与弹性，再拖拽抛掷。',
      '进阶装置可搭建斜面、施加爆炸冲量或放置摆锤。',
      '实验积分和解锁状态通过登录账号保存到服务器；未登录时保存在当前浏览器。'
    ].map(x => `<li>${x}</li>`).join('');
  }

  async function boot() {
    await load();
    $('#labXP').textContent = state.xp;
    initUI();
    renderMissions();
    renderBeaker();
    resizeCanvas();
    initPhysicsInput();
    requestAnimationFrame(draw);
    window.addEventListener('resize', resizeCanvas);
  }
  window.QiluLabCatalog = CHEM_CATALOG;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
