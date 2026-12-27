/* 万象实验室 v3.0：前端教学级容器状态与反应规则引擎。
 * 这是简化的摩尔当量/体积模型，不用于真实实验配比、安全评估或工程计算。 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QiluLabSim = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SCHEMA_VERSION = 2;
  const MOLAR_GAS_ML_PER_MMOL = 24; // 常温常压近似：24 L/mol

  const META = {
    water: { name: '水', phase: 'liquid', ml: 20, mmol: 1110 },
    vinegar: { name: '白醋', phase: 'liquid', ml: 18, mmol: 12 },
    limewater: { name: '澄清石灰水', phase: 'liquid', ml: 20, mmol: 4 },
    iodine: { name: '碘水', phase: 'liquid', ml: 8, mmol: 1 },
    oil: { name: '食用油', phase: 'liquid', ml: 16, mmol: 0 },
    ethanol: { name: '酒精', phase: 'liquid', ml: 16, mmol: 270 },
    hcl: { name: '稀盐酸', phase: 'liquid', ml: 18, mmol: 20, acidEq: 1 },
    h2so4: { name: '稀硫酸', phase: 'liquid', ml: 18, mmol: 10, acidEq: 2 },
    naoh: { name: '氢氧化钠溶液', phase: 'liquid', ml: 18, mmol: 20, baseEq: 1 },
    koh: { name: '氢氧化钾溶液', phase: 'liquid', ml: 18, mmol: 20, baseEq: 1 },
    cuso4: { name: '硫酸铜溶液', phase: 'liquid', ml: 18, mmol: 8 },
    agno3: { name: '硝酸银溶液', phase: 'liquid', ml: 14, mmol: 6 },
    bacl2: { name: '氯化钡溶液', phase: 'liquid', ml: 14, mmol: 6 },
    indicator: { name: '石蕊试剂', phase: 'liquid', ml: 3, mmol: 1 },
    phenolphthalein: { name: '酚酞', phase: 'liquid', ml: 2, mmol: 1 },
    soda: { name: '小苏打', phase: 'solid', massG: 2.1, mmol: 25 },
    na2co3: { name: '纯碱', phase: 'solid', massG: 2.7, mmol: 25 },
    salt: { name: '食盐', phase: 'solid', massG: 2.9, mmol: 50 },
    sugar: { name: '蔗糖', phase: 'solid', massG: 4.3, mmol: 12.5 },
    caco3: { name: '大理石', phase: 'solid', massG: 2.0, mmol: 20 },
    cao: { name: '生石灰', phase: 'solid', massG: 1.1, mmol: 20 },
    caoh2: { name: '氢氧化钙', phase: 'solid', massG: 1.5, mmol: 20, baseEq: 2 },
    mg: { name: '镁条', phase: 'solid', massG: 0.5, mmol: 20 },
    zn: { name: '锌粒', phase: 'solid', massG: 1.3, mmol: 20 },
    fe: { name: '铁屑', phase: 'solid', massG: 1.1, mmol: 20 },
    cu: { name: '铜片', phase: 'solid', massG: 1.3, mmol: 20 },
    al: { name: '铝片', phase: 'solid', massG: 0.5, mmol: 20 },
    nh4cl: { name: '氯化铵', phase: 'solid', massG: 1.1, mmol: 20 },
    mno2: { name: '二氧化锰', phase: 'solid', massG: 0.9, mmol: 10, catalyst: true },
    kmno4: { name: '高锰酸钾', phase: 'solid', massG: 1.6, mmol: 10 },
    kclo3: { name: '氯酸钾', phase: 'solid', massG: 1.2, mmol: 10 },
    h2o2: { name: '过氧化氢溶液', phase: 'liquid', ml: 16, mmol: 40 },
    cuso4s: { name: '硫酸铜晶体', phase: 'solid', massG: 2.5, mmol: 10 },
    starch: { name: '淀粉', phase: 'solid', massG: 0.8, mmol: 5 },
    glucose: { name: '葡萄糖', phase: 'solid', massG: 1.8, mmol: 10 },
    'gas-co2': { name: '二氧化碳', phase: 'gas', gasMl: 240, gasId: 'co2' },
    'gas-o2': { name: '氧气', phase: 'gas', gasMl: 240, gasId: 'o2' },
    'gas-h2': { name: '氢气', phase: 'gas', gasMl: 240, gasId: 'h2' },
    'gas-nh3': { name: '氨气', phase: 'gas', gasMl: 240, gasId: 'nh3' }
  };

  // need 为教学当量；gas/precip 单位为 mmol；heat/catalyst 为条件。
  const REACTIONS = [
    { id: 'hcl-naoh', category: '中和', need: { hcl: 1, naoh: 1 }, equation: 'HCl + NaOH → NaCl + H₂O', temp: 5, observation: '酸碱中和，试管壁微热。' },
    { id: 'hcl-koh', category: '中和', need: { hcl: 1, koh: 1 }, equation: 'HCl + KOH → KCl + H₂O', temp: 5, observation: '酸碱中和放热。' },
    { id: 'h2so4-naoh', category: '中和', need: { h2so4: 1, naoh: 2 }, equation: 'H₂SO₄ + 2NaOH → Na₂SO₄ + 2H₂O', temp: 7, observation: '中和放热更明显。' },
    { id: 'h2so4-koh', category: '中和', need: { h2so4: 1, koh: 2 }, equation: 'H₂SO₄ + 2KOH → K₂SO₄ + 2H₂O', temp: 7, observation: '酸碱中和放热。' },
    { id: 'vinegar-naoh', category: '中和', need: { vinegar: 1, naoh: 1 }, equation: 'CH₃COOH + NaOH → CH₃COONa + H₂O', temp: 3, observation: '弱酸与强碱中和，温度略升。' },
    { id: 'vinegar-koh', category: '中和', need: { vinegar: 1, koh: 1 }, equation: 'CH₃COOH + KOH → CH₃COOK + H₂O', temp: 3, observation: '醋酸被中和。' },
    { id: 'hcl-caoh2', category: '中和', need: { hcl: 2, caoh2: 1 }, equation: '2HCl + Ca(OH)₂ → CaCl₂ + 2H₂O', temp: 5, observation: '氢氧化钙被盐酸中和。' },

    { id: 'hcl-caco3', category: '产气', need: { hcl: 2, caco3: 1 }, gas: { co2: 1 }, equation: 'CaCO₃ + 2HCl → CaCl₂ + H₂O + CO₂↑', observation: '大理石表面持续产生气泡，固体逐渐变小。' },
    { id: 'hcl-na2co3', category: '产气', need: { hcl: 2, na2co3: 1 }, gas: { co2: 1 }, equation: 'Na₂CO₃ + 2HCl → 2NaCl + H₂O + CO₂↑', observation: '纯碱与盐酸快速产生气泡。' },
    { id: 'hcl-soda', category: '产气', need: { hcl: 1, soda: 1 }, gas: { co2: 1 }, equation: 'NaHCO₃ + HCl → NaCl + H₂O + CO₂↑', observation: '小苏打遇酸迅速起泡。' },
    { id: 'vinegar-soda', category: '产气', need: { vinegar: 1, soda: 1 }, gas: { co2: 1 }, equation: 'CH₃COOH + NaHCO₃ → CH₃COONa + H₂O + CO₂↑', observation: '白醋与小苏打产生大量气泡。' },
    { id: 'vinegar-na2co3', category: '产气', need: { vinegar: 2, na2co3: 1 }, gas: { co2: 1 }, equation: '2CH₃COOH + Na₂CO₃ → 2CH₃COONa + H₂O + CO₂↑', observation: '醋酸与纯碱反应产气。' },

    { id: 'hcl-mg', category: '金属制气', need: { hcl: 2, mg: 1 }, gas: { h2: 1 }, equation: 'Mg + 2HCl → MgCl₂ + H₂↑', temp: 6, observation: '镁条溶解并产生氢气，试管发热。' },
    { id: 'hcl-zn', category: '金属制气', need: { hcl: 2, zn: 1 }, gas: { h2: 1 }, equation: 'Zn + 2HCl → ZnCl₂ + H₂↑', observation: '锌粒表面产生气泡。' },
    { id: 'hcl-fe', category: '金属制气', need: { hcl: 2, fe: 1 }, gas: { h2: 1 }, color: '#b8d8ff', equation: 'Fe + 2HCl → FeCl₂ + H₂↑', observation: '铁屑缓慢反应，溶液呈浅绿色。' },
    { id: 'hcl-al', category: '金属制气', need: { hcl: 3, al: 1 }, gas: { h2: 1.5 }, equation: '2Al + 6HCl → 2AlCl₃ + 3H₂↑', observation: '铝片先因氧化膜反应较慢，随后产气加快。' },
    { id: 'h2so4-mg', category: '金属制气', need: { h2so4: 1, mg: 1 }, gas: { h2: 1 }, temp: 6, equation: 'Mg + H₂SO₄ → MgSO₄ + H₂↑', observation: '镁与稀硫酸反应产气并放热。' },
    { id: 'h2so4-zn', category: '金属制气', need: { h2so4: 1, zn: 1 }, gas: { h2: 1 }, equation: 'Zn + H₂SO₄ → ZnSO₄ + H₂↑', observation: '锌粒可用于制取氢气。' },
    { id: 'h2so4-fe', category: '金属制气', need: { h2so4: 1, fe: 1 }, gas: { h2: 1 }, color: '#b8d8ff', equation: 'Fe + H₂SO₄ → FeSO₄ + H₂↑', observation: '溶液逐渐变为浅绿色。' },

    { id: 'fe-cuso4', category: '置换', need: { fe: 1, cuso4: 1 }, precip: { cu: 1 }, color: '#8fd3c8', equation: 'Fe + CuSO₄ → FeSO₄ + Cu', observation: '铁表面出现红色铜，蓝色溶液逐渐变浅。' },
    { id: 'zn-cuso4', category: '置换', need: { zn: 1, cuso4: 1 }, precip: { cu: 1 }, color: '#d8f3ff', equation: 'Zn + CuSO₄ → ZnSO₄ + Cu', observation: '锌表面析出铜，溶液蓝色褪去。' },
    { id: 'mg-cuso4', category: '置换', need: { mg: 1, cuso4: 1 }, precip: { cu: 1 }, temp: 5, color: '#d8f3ff', equation: 'Mg + CuSO₄ → MgSO₄ + Cu', observation: '镁表面析出红色铜。' },
    { id: 'cu-agno3', category: '置换', need: { cu: 1, agno3: 2 }, precip: { ag: 2 }, color: '#b9e6ff', equation: 'Cu + 2AgNO₃ → Cu(NO₃)₂ + 2Ag', observation: '铜片表面出现银白色固体，溶液变蓝。' },

    { id: 'hcl-agno3', category: '沉淀', need: { hcl: 1, agno3: 1 }, precip: { agcl: 1 }, precipColor: '#f4f4ee', equation: 'HCl + AgNO₃ → AgCl↓ + HNO₃', observation: '生成不溶于稀硝酸的白色氯化银沉淀。' },
    { id: 'salt-agno3', category: '沉淀', need: { salt: 1, agno3: 1 }, precip: { agcl: 1 }, equation: 'NaCl + AgNO₃ → AgCl↓ + NaNO₃', observation: '氯离子与银离子生成白色沉淀。' },
    { id: 'h2so4-bacl2', category: '沉淀', need: { h2so4: 1, bacl2: 1 }, precip: { baso4: 1 }, equation: 'H₂SO₄ + BaCl₂ → BaSO₄↓ + 2HCl', observation: '生成白色硫酸钡沉淀。' },
    { id: 'cuso4-bacl2', category: '沉淀', need: { cuso4: 1, bacl2: 1 }, precip: { baso4: 1 }, equation: 'CuSO₄ + BaCl₂ → BaSO₄↓ + CuCl₂', observation: '蓝色溶液中生成白色硫酸钡沉淀。' },
    { id: 'na2co3-caoh2', category: '沉淀', need: { na2co3: 1, caoh2: 1 }, precip: { caco3: 1 }, equation: 'Na₂CO₃ + Ca(OH)₂ → CaCO₃↓ + 2NaOH', observation: '生成白色碳酸钙沉淀。' },

    { id: 'nh4cl-naoh-heat', category: '铵盐检验', heat: true, need: { nh4cl: 1, naoh: 1 }, gas: { nh3: 1 }, equation: 'NH₄Cl + NaOH --Δ→ NaCl + H₂O + NH₃↑', observation: '加热后产生有刺激性气味的氨气。' },
    { id: 'nh4cl-caoh2-heat', category: '铵盐检验', heat: true, need: { nh4cl: 2, caoh2: 1 }, gas: { nh3: 2 }, equation: '2NH₄Cl + Ca(OH)₂ --Δ→ CaCl₂ + 2H₂O + 2NH₃↑', observation: '实验室可用铵盐与熟石灰共热制氨。' },

    { id: 'h2o2-mno2', category: '催化', catalyst: 'mno2', need: { h2o2: 1 }, gas: { o2: 0.5 }, equation: '2H₂O₂ --MnO₂→ 2H₂O + O₂↑', observation: '二氧化锰催化过氧化氢快速放出氧气。' },
    { id: 'kclo3-mno2-heat', category: '催化制氧', heat: true, catalyst: 'mno2', need: { kclo3: 1 }, gas: { o2: 1.5 }, equation: '2KClO₃ --MnO₂,Δ→ 2KCl + 3O₂↑', observation: '教学模拟：催化受热产生氧气；真实实验需严格安全规范。' },

    { id: 'cao-water', category: '放热', need: { cao: 1, water: 1 }, temp: 18, equation: 'CaO + H₂O → Ca(OH)₂', observation: '生石灰遇水明显放热，形成熟石灰。' },
    { id: 'co2-limewater', category: '气体检验', need: { co2: 1, limewater: 1 }, precip: { caco3: 1 }, equation: 'CO₂ + Ca(OH)₂ → CaCO₃↓ + H₂O', observation: '澄清石灰水变浑浊。' },
    { id: 'co2-naoh', category: '气体吸收', need: { co2: 1, naoh: 1 }, equation: 'CO₂ + NaOH → NaHCO₃', observation: '二氧化碳被碱液吸收。' },

    { id: 'iodine-starch', category: '颜色检验', need: { iodine: 1, starch: 1 }, color: '#243b8f', equation: 'I₂ + 淀粉 → 蓝黑色络合物', observation: '出现蓝黑色，可用于检验淀粉。' },
    { id: 'litmus-acid', category: '指示剂', indicator: true, needAny: [{ hcl: 1 }, { h2so4: 1 }, { vinegar: 1 }], catalyst: 'indicator', color: '#e34b5b', equation: '石蕊遇酸性溶液变红', observation: '紫色石蕊变为红色。' },
    { id: 'litmus-base', category: '指示剂', indicator: true, needAny: [{ naoh: 1 }, { koh: 1 }, { caoh2: 1 }], catalyst: 'indicator', color: '#4f7cff', equation: '石蕊遇碱性溶液变蓝', observation: '紫色石蕊变为蓝色。' },
    { id: 'phenolphthalein-base', category: '指示剂', indicator: true, needAny: [{ naoh: 1 }, { koh: 1 }, { caoh2: 1 }], catalyst: 'phenolphthalein', color: '#ff5fb7', equation: '酚酞遇碱性溶液变红', observation: '无色酚酞变为粉红色。' },

    { id: 'salt-dissolve', category: '溶解', physical: true, need: { salt: 1 }, transform: { salt: -1, 'salt-aq': 1 }, equation: 'NaCl(s) → Na⁺(aq) + Cl⁻(aq)', observation: '食盐逐渐溶解，形成无色溶液。' },
    { id: 'sugar-dissolve', category: '溶解', physical: true, need: { sugar: 1 }, transform: { sugar: -1, 'sugar-aq': 1 }, equation: 'C₁₂H₂₂O₁₁(s) → C₁₂H₂₂O₁₁(aq)', observation: '蔗糖溶解，液面无明显颜色变化。' },
    { id: 'cuso4s-dehydrate', category: '加热分解', heat: true, need: { cuso4s: 1 }, transform: { cuso4s: -1, cuso4: 1 }, color: '#d8e8f2', equation: 'CuSO₄·5H₂O --Δ→ CuSO₄ + 5H₂O', observation: '蓝色晶体受热逐渐变为白色粉末。' }
  ];

  function createVessel(options = {}) {
    return {
      schemaVersion: SCHEMA_VERSION,
      id: options.id || `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      label: options.label || '反应容器',
      liquidMl: 0,
      solidMmol: 0,
      gasMl: 0,
      bagGasMl: 0,
      sealed: false,
      bagConnected: false,
      temperatureC: 24,
      ph: 7,
      color: null,
      species: {},
      gases: {},
      precipitates: {},
      firedOnce: {},
      events: [],
      warnings: []
    };
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function addEvent(vessel, type, text, extra = {}) {
    vessel.events.push({ at: new Date().toISOString(), type, text, ...extra });
    if (vessel.events.length > 120) vessel.events = vessel.events.slice(-120);
  }

  function addDose(vessel, reagentId, count = 1) {
    if (!vessel || !META[reagentId]) return { ok: false, error: '未知试剂' };
    const n = Math.max(1, Number(count) || 1);
    const meta = META[reagentId];
    if (meta.phase === 'liquid') vessel.liquidMl += (meta.ml || 0) * n;
    if (meta.phase === 'solid') vessel.solidMmol += (meta.mmol || 0) * n;
    if (meta.phase === 'gas') {
      const ml = (meta.gasMl || 0) * n;
      vessel.gasMl += ml;
      vessel.gases[meta.gasId] = (vessel.gases[meta.gasId] || 0) + (meta.mmol || ml / MOLAR_GAS_ML_PER_MMOL);
    } else if (meta.mmol) {
      vessel.species[reagentId] = (vessel.species[reagentId] || 0) + meta.mmol * n;
    }
    if (meta.phase === 'liquid' && vessel.liquidMl > 0) {
      vessel.temperatureC = vessel.temperatureC * 0.85 + 24 * 0.15;
    }
    recomputePh(vessel);
    addEvent(vessel, 'add', `加入 ${meta.name} ×${n}`);
    return { ok: true, vessel: snapshot(vessel) };
  }

  function acidBaseEq(vessel) {
    const s = vessel.species;
    const acid = (s.hcl || 0) + (s.h2so4 || 0) * 2 + (s.vinegar || 0);
    const base = (s.naoh || 0) + (s.koh || 0) + (s.caoh2 || 0) * 2;
    return { acid, base };
  }

  function recomputePh(vessel) {
    const { acid, base } = acidBaseEq(vessel);
    if (acid > base + 1) vessel.ph = vessel.species.vinegar && !vessel.species.hcl && !vessel.species.h2so4 ? 3.1 : 1.2;
    else if (base > acid + 1) vessel.ph = 12.4;
    else if (acid > 1 || base > 1) vessel.ph = 7;
    else vessel.ph = 7;

    if ((vessel.species.indicator || 0) > 0) {
      vessel.color = acid > base ? '#e34b5b' : base > acid ? '#4f7cff' : '#8b6cff';
    }
    if ((vessel.species.phenolphthalein || 0) > 0) {
      vessel.color = base > acid ? '#ff5fb7' : '#f4d7ff';
    }
  }

  function hasNeed(vessel, need, scale = 1) {
    return Object.entries(need || {}).every(([id, amount]) => (vessel.species[id] || 0) + (vessel.gases[id] || 0) >= amount * scale - 1e-6);
  }

  function consume(vessel, need, scale) {
    for (const [id, amount] of Object.entries(need || {})) {
      const total = amount * scale;
      if (vessel.gases[id] !== undefined && (vessel.species[id] || 0) < total) {
        const fromSpecies = Math.min(vessel.species[id] || 0, total);
        vessel.species[id] = (vessel.species[id] || 0) - fromSpecies;
        vessel.gases[id] = Math.max(0, (vessel.gases[id] || 0) - (total - fromSpecies));
      } else if (vessel.gases[id] !== undefined) {
        vessel.gases[id] = Math.max(0, (vessel.gases[id] || 0) - total);
      } else {
        vessel.species[id] = Math.max(0, (vessel.species[id] || 0) - total);
      }
    }
  }

  function maxScale(vessel, need) {
    let scale = Infinity;
    for (const [id, amount] of Object.entries(need || {})) {
      const available = (vessel.species[id] || 0) + (vessel.gases[id] || 0);
      scale = Math.min(scale, available / amount);
    }
    return Math.max(0, Math.floor(scale * 10) / 10);
  }

  function applyProducts(vessel, rule, scale) {
    if (rule.gas) {
      for (const [gas, amount] of Object.entries(rule.gas)) {
        const mmol = amount * scale;
        vessel.gases[gas] = (vessel.gases[gas] || 0) + mmol;
        const ml = mmol * MOLAR_GAS_ML_PER_MMOL;
        if (vessel.bagConnected) vessel.bagGasMl += ml;
        else vessel.gasMl += ml;
      }
    }
    if (rule.precip) {
      for (const [id, amount] of Object.entries(rule.precip)) {
        vessel.precipitates[id] = (vessel.precipitates[id] || 0) + amount * scale;
        vessel.solidMmol += amount * scale;
      }
    }
    if (rule.transform) {
      for (const [id, delta] of Object.entries(rule.transform)) {
        vessel.species[id] = Math.max(0, (vessel.species[id] || 0) + delta * scale);
        if (delta < 0 && META[id]?.phase === 'solid') vessel.solidMmol = Math.max(0, vessel.solidMmol + delta * scale);
      }
    }
    if (rule.temp) vessel.temperatureC = Math.min(95, vessel.temperatureC + rule.temp * Math.min(scale, 2));
    if (rule.color) vessel.color = rule.color;
  }

  function react(vessel, options = {}) {
    if (!vessel) return { ok: false, events: [] };
    const heat = !!options.heat;
    const catalyst = !!options.catalyst || !!(vessel.species.mno2 > 0);
    const fired = [];
    let changed = true;
    let guard = 0;

    while (changed && guard++ < 24) {
      changed = false;
      for (const rule of REACTIONS) {
        if (rule.heat && !heat) continue;
        if (rule.catalyst === 'mno2' && !catalyst) continue;
        if (rule.once && vessel.firedOnce[rule.id]) continue;

        let scale = 0;
        const consumesInputs = !rule.transform && !rule.indicator;
        if (rule.needAny) {
          const match = rule.needAny.find(need => hasNeed(vessel, need, 1));
          if (!match) continue;
          scale = 1;
          if (rule.catalyst && rule.catalyst !== 'mno2' && (vessel.species[rule.catalyst] || 0) <= 0) continue;
          if (consumesInputs) consume(vessel, match, scale);
        } else {
          if (!hasNeed(vessel, rule.need, 1)) continue;
          scale = rule.physical ? 1 : Math.min(10, maxScale(vessel, rule.need));
          if (scale <= 0.05) continue;
          if (consumesInputs) consume(vessel, rule.need, scale);
        }

        applyProducts(vessel, rule, scale);
        if (rule.once || rule.physical) vessel.firedOnce[rule.id] = true;
        const event = {
          ruleId: rule.id,
          category: rule.category,
          equation: rule.equation,
          observation: rule.observation,
          scale: Math.round(scale * 100) / 100
        };
        fired.push(event);
        addEvent(vessel, 'reaction', rule.observation, event);
        changed = !rule.physical;
        if (changed) break; // 重新按顺序计算，避免同一轮消耗后条件过期
      }
    }

    recomputePh(vessel);
    if (!fired.length) addEvent(vessel, 'idle', heat ? '加热后未发现已配置反应。' : '当前组合未触发已配置反应。');
    return { ok: true, fired, vessel: snapshot(vessel) };
  }

  function connectBag(vessel, connected = true) {
    vessel.bagConnected = !!connected;
    vessel.sealed = !!connected || vessel.sealed;
    addEvent(vessel, 'apparatus', connected ? '导管连接集气气囊。' : '断开集气气囊。');
    return snapshot(vessel);
  }

  function setSealed(vessel, sealed) {
    vessel.sealed = !!sealed;
    addEvent(vessel, 'apparatus', sealed ? '容器已密封。' : '容器已打开。');
    return snapshot(vessel);
  }

  function pourLiquid(source, target, fraction = 1) {
    if (!source || !target || source === target) return { ok: false, error: '需要两个不同容器' };
    const ratio = Math.max(0, Math.min(1, fraction));
    const volume = source.liquidMl * ratio;
    target.liquidMl += volume;
    source.liquidMl -= volume;
    for (const [id, amount] of Object.entries(source.species)) {
      const moved = amount * ratio;
      target.species[id] = (target.species[id] || 0) + moved;
      source.species[id] = amount - moved;
    }
    if (target.liquidMl > 0) {
      target.temperatureC = (target.temperatureC * (target.liquidMl - volume) + source.temperatureC * volume) / target.liquidMl;
    }
    addEvent(source, 'transfer', `倾倒 ${Math.round(volume)} mL 液体。`);
    addEvent(target, 'transfer', `接收 ${Math.round(volume)} mL 液体。`);
    recomputePh(source); recomputePh(target);
    return { ok: true, volumeMl: volume, source: snapshot(source), target: snapshot(target) };
  }

  function drip(source, target, ml = 1) {
    const ratio = source.liquidMl > 0 ? Math.min(1, ml / source.liquidMl) : 0;
    return pourLiquid(source, target, ratio);
  }

  function bubbleGas(source, target, gasId = 'co2', ml = null) {
    if (!source || !target) return { ok: false, error: '缺少气源或接收容器' };
    const availableMl = source.bagConnected ? source.bagGasMl : source.gasMl;
    const volume = Math.max(0, Math.min(ml || availableMl, availableMl));
    if (volume <= 0) return { ok: false, error: '没有可导入的气体' };
    const mmol = volume / MOLAR_GAS_ML_PER_MMOL;
    if (source.bagConnected) source.bagGasMl -= volume; else source.gasMl -= volume;

    const before = target.precipitates.caco3 || 0;
    const limeAmount = target.species.caoh2 || target.species.limewater || 0;
    if (gasId === 'co2' && limeAmount > 0) {
      const reacted = Math.min(mmol, limeAmount);
      if (target.species.caoh2 !== undefined) target.species.caoh2 = Math.max(0, target.species.caoh2 - reacted);
      if (target.species.limewater !== undefined) target.species.limewater = Math.max(0, target.species.limewater - reacted);
      target.precipitates.caco3 = (target.precipitates.caco3 || 0) + reacted;
      target.solidMmol += reacted;
      addEvent(target, 'reaction', 'CO₂ 进入澄清石灰水，生成碳酸钙白色沉淀。', {
        equation: REACTIONS.find(r => r.id === 'co2-limewater')?.equation
      });
    } else {
      addEvent(target, 'gas', `${gasId.toUpperCase()} 通入溶液，未配置明显检验反应。`);
    }
    recomputePh(target);
    return {
      ok: true,
      volumeMl: volume,
      precipitateDelta: (target.precipitates.caco3 || 0) - before,
      source: snapshot(source),
      target: snapshot(target)
    };
  }

  function getReport(vessel) {
    if (!vessel) return '暂无容器状态。';
    const species = Object.entries(vessel.species).filter(([, n]) => n > 0.05)
      .map(([id, n]) => `${META[id]?.name || id} ${n.toFixed(1)} mmol`).join('、') || '无';
    const gases = Object.entries(vessel.gases).filter(([, n]) => n > 0.05)
      .map(([id, n]) => `${id.toUpperCase()} ${n.toFixed(1)} mmol`).join('、') || '无';
    const precip = Object.entries(vessel.precipitates).filter(([, n]) => n > 0.05)
      .map(([id, n]) => `${id} ${n.toFixed(1)} mmol`).join('、') || '无';
    return [
      `实验报告（教学简化模型 v${SCHEMA_VERSION}）`,
      `液体体积：${vessel.liquidMl.toFixed(1)} mL`,
      `固体当量：${vessel.solidMmol.toFixed(1)} mmol`,
      `溶解/反应物：${species}`,
      `气相：${gases}；自由气体 ${vessel.gasMl.toFixed(0)} mL；气囊 ${vessel.bagGasMl.toFixed(0)} mL`,
      `沉淀/固体产物：${precip}`,
      `温度：${vessel.temperatureC.toFixed(1)}°C；近似 pH：${vessel.ph}`,
      `密封：${vessel.sealed ? '是' : '否'}；气囊导管：${vessel.bagConnected ? '已连接' : '未连接'}`,
      '',
      '观察记录：',
      ...vessel.events.slice(-12).map(e => `- ${e.text}`)
    ].join('\n');
  }

  function migrateProgress(saved) {
    if (!saved || typeof saved !== 'object') return saved;
    if (!saved.labStateVersion) saved.labStateVersion = 1;
    if (saved.labStateVersion < SCHEMA_VERSION) {
      saved.labStateVersion = SCHEMA_VERSION;
      saved.migratedAt = new Date().toISOString();
      saved.migrationNotes = [...(saved.migrationNotes || []), 'v3.0 增加容器状态、实验报告与反应规则版本号；旧剂量记录保留。'];
    }
    if (!Array.isArray(saved.experiments)) saved.experiments = [];
    return saved;
  }

  function snapshot(vessel) {
    return clone(vessel);
  }

  return {
    SCHEMA_VERSION,
    MOLAR_GAS_ML_PER_MMOL,
    META,
    REACTIONS,
    createVessel,
    addDose,
    react,
    connectBag,
    setSealed,
    pourLiquid,
    drip,
    bubbleGas,
    getReport,
    migrateProgress,
    recomputePh,
    snapshot
  };
});
