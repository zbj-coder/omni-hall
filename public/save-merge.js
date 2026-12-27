/* 多端存档字段级差异与合并内核（浏览器/Node 通用）。 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QiluSaveMerge = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function isPlainObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
  }

  function pathString(parts) {
    return parts.map(p => /^[a-zA-Z_$][\w$]*$/.test(p) ? p : `[${JSON.stringify(p)}]`).join('.').replace(/^\./, '');
  }

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  /**
   * 生成叶子级冲突列表。base 可选；没有共同 revision base 时，所有双端不同叶子都视为冲突。
   */
  function diffData(local, server, base, prefix = []) {
    const conflicts = [];
    const localIsObj = isPlainObject(local);
    const serverIsObj = isPlainObject(server);
    const baseIsObj = isPlainObject(base);

    if (localIsObj && serverIsObj) {
      const keys = new Set([
        ...Object.keys(local),
        ...Object.keys(server),
        ...(baseIsObj ? Object.keys(base) : [])
      ]);
      for (const key of keys) {
        conflicts.push(...diffData(
          local ? local[key] : undefined,
          server ? server[key] : undefined,
          baseIsObj ? base[key] : undefined,
          [...prefix, key]
        ));
      }
      return conflicts;
    }

    const same = JSON.stringify(local) === JSON.stringify(server);
    if (same) return conflicts;

    let changed = true;
    if (base !== undefined) {
      const baseLocal = JSON.stringify(base) === JSON.stringify(local);
      const baseServer = JSON.stringify(base) === JSON.stringify(server);
      // 一端未改、另一端修改时不视为必须人工选择的冲突。
      if (baseLocal && !baseServer) changed = false;
      if (!baseLocal && baseServer) changed = false;
    }

    if (!changed) return conflicts;
    const type = local === undefined ? 'server-only' : server === undefined ? 'local-only' : 'value';
    conflicts.push({
      path: pathString(prefix),
      parts: prefix.slice(),
      type,
      local: clone(local),
      server: clone(server),
      base: clone(base)
    });
    return conflicts;
  }

  function getPath(obj, parts) {
    let cur = obj;
    for (const key of parts || []) {
      if (cur == null) return undefined;
      cur = cur[key];
    }
    return cur;
  }

  function setPath(target, parts, value) {
    if (!parts.length) return value;
    const root = isPlainObject(target) ? target : {};
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (!isPlainObject(cur[key])) cur[key] = {};
      cur = cur[key];
    }
    cur[parts[parts.length - 1]] = value;
    return root;
  }

  /**
   * choices: { "coins": "local" | "server" | 任意自定义值 }
   * 未选择的冲突保留在 unresolved 中，默认结果采用 server，避免阻塞查看。
   */
  function mergeData(local, server, choices = {}, base) {
    const conflicts = diffData(local, server, base);
    let merged = {};

    function build(l, s, prefixParts) {
      if (isPlainObject(l) && isPlainObject(s)) {
        const out = {};
        for (const key of new Set([...Object.keys(l), ...Object.keys(s)])) {
          out[key] = build(l[key], s[key], [...prefixParts, key]);
        }
        return out;
      }
      const p = pathString(prefixParts);
      if (Object.prototype.hasOwnProperty.call(choices, p)) {
        const choice = choices[p];
        if (choice === 'local') return clone(l);
        if (choice === 'server') return clone(s);
        if (choice && typeof choice === 'object' && choice.__custom === true) return clone(choice.value);
        return clone(choice);
      }
      if (l === undefined) return clone(s);
      if (s === undefined) return clone(l);
      return clone(s);
    }

    merged = build(local || {}, server || {}, []);
    const unresolved = [];
    for (const conflict of conflicts) {
      if (!Object.prototype.hasOwnProperty.call(choices, conflict.path)) {
        unresolved.push(conflict);
      } else {
        const choice = choices[conflict.path];
        let value;
        if (choice === 'local') value = conflict.local;
        else if (choice === 'server') value = conflict.server;
        else if (choice && typeof choice === 'object' && choice.__custom === true) value = choice.value;
        else value = choice;
        merged = setPath(merged, conflict.parts, value);
      }
    }
    return { merged, conflicts, unresolved };
  }

  /** 智能合并：对象递归合并；叶子冲突按 updatedAt 较新的一端，无法判断时保留服务端并标记。 */
  function autoMerge(local, server, options = {}) {
    const localTime = Date.parse(options.localUpdatedAt || 0) || 0;
    const serverTime = Date.parse(options.serverUpdatedAt || 0) || 0;
    const prefer = localTime > serverTime ? 'local' : 'server';
    const choices = {};
    const conflicts = diffData(local, server);
    for (const c of conflicts) {
      if (c.type === 'local-only') choices[c.path] = 'local';
      else if (c.type === 'server-only') choices[c.path] = 'server';
      else choices[c.path] = prefer;
    }
    const result = mergeData(local, server, choices);
    result.choices = choices;
    result.strategy = prefer === 'local' ? 'prefer-newer-local' : 'prefer-server-or-newer-cloud';
    return result;
  }

  function formatValue(value) {
    if (value === undefined) return '—';
    if (typeof value === 'string') return value;
    try { return JSON.stringify(value, null, 2); } catch { return String(value); }
  }

  return { diffData, mergeData, autoMerge, getPath, setPath, formatValue, isPlainObject };
});
