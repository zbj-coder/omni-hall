/* 登录用户的奖励领取幂等收据。未登录时返回 local-only，由各游戏保留本地幂等。 */
(function () {
  'use strict';
  if (window.QiluRewards) return;

  async function claim(scope, claimId, payload = null) {
    const safeScope = String(scope || 'game').toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 48);
    const safeClaim = String(claimId || '').slice(0, 120);
    if (!/^[a-z0-9:._-]{4,120}$/i.test(safeClaim)) {
      return { ok: false, error: 'claimId 格式不正确' };
    }
    try {
      const res = await fetch(`/api/rewards/${encodeURIComponent(safeScope)}/claim`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claimId: safeClaim, payload })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, status: res.status, ...data };
      return { ok: true, duplicate: !!data.duplicate, claim: data.claim || null };
    } catch (error) {
      return { ok: false, network: true, error: error.message };
    }
  }

  window.QiluRewards = { claim };
})();
