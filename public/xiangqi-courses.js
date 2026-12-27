/* 中国象棋 500 节阶梯课程目录。
 * 课程采用“阶段—单元—五种课型”结构：10 个阶段 × 10 个单元 × 5 节课。
 * 这里是结构化教学大纲与练习任务，不声称每节都附带大师视频或唯一标准答案。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.XiangqiCourses = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var MODES = [
    { name: '要点讲解', verb: '建立概念', duration: 8 },
    { name: '次序拆解', verb: '拆解步骤', duration: 10 },
    { name: '棋盘演示', verb: '观察形状', duration: 12 },
    { name: '动手练习', verb: '摆棋试走', duration: 15 },
    { name: '复盘自测', verb: '检查巩固', duration: 9 }
  ];

  var STAGES = [
    {
      name: '规则与记谱', short: '规则', color: '#3f6b34', focus: 'rules',
      units: ['棋盘坐标与线路', '九宫与帅位', '楚河汉界', '行棋先后与摸子落子', '将军的三种应法', '将死与困毙区别', '胜负、认输与和棋', '中文记谱规则', '棋谱逐回合回放', '规则综合测验'],
      points: ['先确认棋子所在纵线、进退方向和目标点，再决定是否行棋。', '将军时只能逃将、垫将或吃掉将军子，不能走与解将无关的棋。', '记谱要同时看棋子、起止线路、进退步数或平移目标列。']
    },
    {
      name: '棋子用法与交换', short: '子力', color: '#8a5a2b', focus: 'pieces',
      units: ['将帅活动与白脸将', '士仕的防守位置', '象相的田字与塞象眼', '马的日字与蹩马腿', '车的直线控制', '炮的移动与炮架', '兵卒过河前后', '吃子顺序与连吃', '子力价值估算', '交换是否划算'],
      points: ['每种棋子先看合法落点，再看落点是否安全、是否有后续。', '车明马活炮架足，子力位置和配合常常比单纯数量更重要。', '交换前比较吃子价值、先手、将军威胁和阵型破坏。']
    },
    {
      name: '一步杀与基础杀型', short: '杀法', color: '#a83a2c', focus: 'mate',
      units: ['白脸将', '闷宫与闷杀', '铁门栓', '重炮', '马后炮', '卧槽马', '挂角马与八角马', '钓鱼马与侧面虎', '双车错', '大胆穿心与小刀剜心'],
      points: ['杀棋前先列出对方将帅所有逃生格、可垫棋子和可吃子。', '优先寻找将军、抽将和连续威胁，让对手没有喘息调整的机会。', '杀型是形状模板，实战中要判断是否有炮架、马腿和防守子。']
    },
    {
      name: '残局定式', short: '残局', color: '#7c5a24', focus: 'endgame',
      units: ['单兵擒王', '双兵与高低兵', '单马擒将', '马擒单士', '马对单象', '炮单士的基本胜形', '车对单士象', '车马冷着', '炮兵与马兵配合', '例胜、例和与巧胜'],
      points: ['残局先判断例胜、例和还是巧胜，避免把可和局面走成败局。', '利用将帅助攻、等着和禁着压缩对方活动空间。', '兵的高低位置、士象完整度和将帅位置会改变结果。']
    },
    {
      name: '中局战术', short: '中局', color: '#245b73', focus: 'tactics',
      units: ['捉双与击双', '抽将选位', '闪击与闪开线路', '牵制与拴链', '串打与捉子', '兑子抢先', '弃子攻杀', '运子取势', '攻击防守弱点', '计算连续变化'],
      points: ['战术通常来自未保护棋子、拥挤阵型、缺士象和将帅暴露。', '计算时先看将军、吃子和威胁最大的候选着法。', '弃子必须换来杀势、子力回收、位置优势或明确的补偿。']
    },
    {
      name: '先手布局体系', short: '先手', color: '#8c3b2e', focus: 'opening-red',
      units: ['当头炮基本思路', '顺手炮', '列手炮', '中炮对屏风马', '中炮对反宫马', '仙人指路', '飞相局', '起马局', '士角炮与过宫炮', '先手出子效率'],
      points: ['开局尽快出动大子、开通车路，避免同一棋子频繁重复移动。', '阵型要兼顾进攻方向、中路安全和左右子力平衡。', '记布局不是背口令，要理解每步争夺的线路、点位和后续计划。']
    },
    {
      name: '后手应对体系', short: '后手', color: '#365f45', focus: 'opening-black',
      units: ['屏风马应对中炮', '顺炮反击', '列炮对攻', '反宫马牵制', '卒底炮应对仙人指路', '飞象稳健阵型', '起马与挺卒', '防范空头炮', '兑车简化策略', '后手反击方向'],
      points: ['后手先保证阵型协调，再寻找对方先手攻势中的结构弱点。', '兑子和简化要符合自己的残局目标，不能只为逃避战斗。', '反击方向通常选择对方子力拥挤、车路不通或防线薄弱的一侧。']
    },
    {
      name: '形势判断与计划', short: '判断', color: '#4b4a7a', focus: 'strategy',
      units: ['子力与物质对比', '车路、马路与炮线', '空间和压制', '攻守节奏', '将帅安全', '兵卒推进价值', '先手与速度', '优势如何扩大', '劣势如何守和', '制定中局计划'],
      points: ['形势判断同时看物质、位置、线路、攻守时间和将帅安全。', '没有明显战术时，优先改善最差棋子并明确下一步战略目标。', '优势时简化和限制反击，劣势时制造复杂变化与防守陷阱。']
    },
    {
      name: '实战对局训练', short: '实战', color: '#6b4a2f', focus: 'practice',
      units: ['开局前十回合', '中局决策训练', '杀法嗅觉训练', '残局转换选择', '时间分配', '失误后的情绪控制', '胜负手选择', '赛后复盘方法', '个人错题本', '连续对局与休息'],
      points: ['每步棋先检查对方上一步的威胁，再考虑自己的进攻计划。', '关键局面放慢速度，计算防守与进攻两条主线。', '复盘要找出第一个明显失误，并记录原因而不只是记录结果。']
    },
    {
      name: '进阶专题与复盘', short: '进阶', color: '#5b356b', focus: 'advanced',
      units: ['大师对局结构', '布局变例与飞刀', '中局典型阵型', '残局定式迁移', '深度计算训练', '盲棋与记谱训练', '题库限时训练', '个人弱项专项', '比赛策略', '长期训练计划'],
      points: ['把大师对局拆成布局、中局转换、残局技术和心理决策四层学习。', '同一专题要经过学习、练习、间隔复习和实战验证才算掌握。', '建立个人数据库，统计常输布局、漏杀类型和残局失误。']
    }
  ];

  function focusFor(stageIndex, unit) {
    var text = unit;
    if (/炮/.test(text)) return [7, 1];
    if (/马/.test(text)) return [9, 1];
    if (/车/.test(text)) return [9, 0];
    if (/兵|卒/.test(text)) return [6, 0];
    if (/象|相/.test(text)) return [9, 2];
    if (/士|仕/.test(text)) return [9, 3];
    if (/将|帅|宫/.test(text)) return [9, 4];
    if (stageIndex === 0) return { zones: ['palace-w', 'palace-b', 'river'] };
    return [9, 4];
  }

  function practicePrompt(stage, unit, modeName) {
    if (modeName === '动手练习') {
      return '在棋盘上摆出本课核心形状，连续试走三遍：第一遍照思路走，第二遍交换攻守方向，第三遍不看提示独立完成。';
    }
    if (modeName === '复盘自测') {
      return '用自己的话写出本课的判断顺序，再在练习/AI 模式中尝试一次相关思路；若失败，记录被堵住的棋子或漏看的应将手段。';
    }
    if (modeName === '棋盘演示') {
      return '点击“在棋盘查看”，观察相关棋子的合法落点；若课程涉及具体分支，可在练习模式中按自己的理解继续摆放。';
    }
    if (modeName === '次序拆解') {
      return '把主线拆成“威胁—应对—后续手段”三步，确认每一步是否将军、捉子、护子或改善位置。';
    }
    return '先理解核心概念，再举出一个己方有利和一个不利的局面特征，避免只背结论。';
  }

  var lessons = [];
  STAGES.forEach(function (stage, si) {
    stage.units.forEach(function (unit, ui) {
      MODES.forEach(function (mode, mi) {
        var id = si * 50 + ui * 5 + mi + 1;
        var pointA = stage.points[(ui + mi) % stage.points.length];
        var pointB = stage.points[(ui + mi + 1) % stage.points.length];
        var title = unit + ' · ' + mode.name;
        lessons.push({
          id: id,
          stageId: si + 1,
          stage: stage.name,
          shortStage: stage.short,
          unitId: ui + 1,
          unit: unit,
          mode: mode.name,
          title: title,
          duration: mode.duration + ((id + ui) % 4),
          difficulty: Math.min(5, 1 + Math.floor(si / 2)),
          goal: mode.verb + '：' + unit + '在实战中的判断顺序、常见形状和练习方法。',
          points: [
            '本课主题是「' + unit + '」，课型为「' + mode.name + '」。' + pointA,
            pointB,
            practicePrompt(stage, unit, mode.name)
          ],
          task: mi === 3 ? '完成至少 3 次独立试走，并记录 1 个失败分支。' : (mi === 4 ? '完成自测并勾选“已掌握本课”，系统会保存学习进度。' : '跟随课程在棋盘上指出关键棋子、线路或区域。'),
          focus: focusFor(si, unit),
          updatedAt: 'curriculum-v1'
        });
      });
    });
  });

  return {
    version: 1,
    total: lessons.length,
    stages: STAGES.map(function (s, i) {
      return { id: i + 1, name: s.name, short: s.short, color: s.color, focus: s.focus, unitCount: s.units.length };
    }),
    lessons: lessons,
    get: function (id) {
      var n = Number(id);
      return lessons.find(function (l) { return l.id === n; }) || lessons[0];
    },
    search: function (q, stageId) {
      var kw = String(q || '').trim().toLowerCase();
      return lessons.filter(function (l) {
        if (stageId && Number(stageId) !== l.stageId) return false;
        if (!kw) return true;
        return [l.title, l.stage, l.unit, l.mode, l.goal, l.points.join(' ')]
          .join(' ').toLowerCase().indexOf(kw) >= 0;
      });
    }
  };
});
