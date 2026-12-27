/* 可在浏览器和 Node 测试中复用的 FPS 纯数学/碰撞内核。 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QiluFpsCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PITCH_LIMIT = 1.18;

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function clampPitch(pitch, limit = PITCH_LIMIT) {
    const n = Number(pitch);
    if (!Number.isFinite(n)) return 0;
    return clamp(n, -limit, limit);
  }

  function angleLerp(current, target, amount) {
    const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));
    return current + delta * clamp(amount, 0, 1);
  }

  function rayAABB(originX, originY, dirX, dirY, box) {
    let tmin = -Infinity;
    let tmax = Infinity;
    const axes = [
      [originX, dirX, box.x, box.x + box.w],
      [originY, dirY, box.y, box.y + box.h]
    ];
    for (const [origin, dir, min, max] of axes) {
      if (Math.abs(dir) < 1e-9) {
        if (origin < min || origin > max) return null;
      } else {
        let t1 = (min - origin) / dir;
        let t2 = (max - origin) / dir;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax || tmax < 0) return null;
      }
    }
    return tmin >= 0 ? tmin : (tmax >= 0 ? 0 : null);
  }

  function circleHitsRect(x, y, radius, rect) {
    const nx = clamp(x, rect.x, rect.x + rect.w);
    const ny = clamp(y, rect.y, rect.y + rect.h);
    const dx = x - nx;
    const dy = y - ny;
    return dx * dx + dy * dy < radius * radius;
  }

  function resolveCircleWorld(x, y, radius, rects, width, height) {
    let nextX = clamp(x, radius, width - radius);
    let nextY = clamp(y, radius, height - radius);
    let collided = false;
    // 与原运行时一致采用逐轴推出；额外迭代两次以处理贴墙和薄箱体。
    for (let pass = 0; pass < 2; pass++) {
      for (const rect of rects || []) {
        if (!circleHitsRect(nextX, nextY, radius, rect)) continue;
        collided = true;
        const left = nextX - (rect.x - radius);
        const right = (rect.x + rect.w + radius) - nextX;
        const top = nextY - (rect.y - radius);
        const bottom = (rect.y + rect.h + radius) - nextY;
        const minPenetration = Math.min(left, right, top, bottom);
        if (minPenetration === left) nextX = rect.x - radius;
        else if (minPenetration === right) nextX = rect.x + rect.w + radius;
        else if (minPenetration === top) nextY = rect.y - radius;
        else nextY = rect.y + rect.h + radius;
      }
      nextX = clamp(nextX, radius, width - radius);
      nextY = clamp(nextY, radius, height - radius);
    }
    return { x: nextX, y: nextY, collided };
  }

  function hitScan(origin, angle, maxDistance, rects, targets) {
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    let wallDistance = maxDistance;
    let wall = null;
    for (const rect of rects || []) {
      const t = rayAABB(origin.x, origin.y, dirX, dirY, rect);
      if (t !== null && t < wallDistance) {
        wallDistance = t;
        wall = rect;
      }
    }

    let best = null;
    let bestDistance = wallDistance;
    for (const target of targets || []) {
      if (!target || target.dead || target.respawn > 0) continue;
      const dx = target.x - origin.x;
      const dy = target.y - origin.y;
      const projection = dx * dirX + dy * dirY;
      if (projection < 0 || projection > bestDistance) continue;
      const perpendicularSq = dx * dx + dy * dy - projection * projection;
      const radius = target.r || 14;
      if (perpendicularSq <= radius * radius) {
        const hitDistance = Math.max(0, projection - Math.sqrt(Math.max(0, radius * radius - perpendicularSq)));
        if (hitDistance < bestDistance) {
          bestDistance = hitDistance;
          best = target;
        }
      }
    }
    return {
      target: best,
      distance: bestDistance,
      wall,
      endX: origin.x + dirX * bestDistance,
      endY: origin.y + dirY * bestDistance
    };
  }

  function relativeDamageAngle(playerX, playerY, playerAngle, sourceX, sourceY) {
    const worldAngle = Math.atan2(sourceY - playerY, sourceX - playerX);
    let relative = worldAngle - playerAngle;
    while (relative > Math.PI) relative -= Math.PI * 2;
    while (relative < -Math.PI) relative += Math.PI * 2;
    return relative;
  }

  return {
    PITCH_LIMIT,
    clamp,
    clampPitch,
    angleLerp,
    rayAABB,
    circleHitsRect,
    resolveCircleWorld,
    hitScan,
    relativeDamageAngle
  };
});
