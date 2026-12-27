/* 服务端权威金币客户端：所有余额、购买和领奖均以服务端账本为准。 */
(function () {
  'use strict';
  if (window.QiluEconomy) return;

  let wallet = { coins: 0, version: 0 };
  let user = null;
  const listeners = new Set();

  function emit() {
    for (const fn of listeners) {
      try { fn(wallet); } catch (_) { /* 监听失败不影响交易 */ }
    }
    window.dispatchEvent(new CustomEvent('qilu-economy-update', { detail: wallet }));
  }

  async function request(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      const err = new Error(data.error || `经济接口失败 (${res.status})`);
      err.status = res.status;
      err.code = data.code;
      err.data = data;
      throw err;
    }
    if (data.wallet) {
      wallet = { ...wallet, ...data.wallet };
      emit();
    }
    return data;
  }

  async function me(force = false) {
    if (!force && user) return user;
    const data = await request('/api/economy/wallet');
    user = data.user || null;
    wallet = data.wallet || wallet;
    emit();
    return { user, wallet };
  }

  function claim(source, payload = {}, claimId = null) {
    const extra = payload && typeof payload === 'object' ? payload : {};
    return request('/api/economy/claim', {
      method: 'POST',
      body: JSON.stringify({
        source,
        claimId: claimId || extra.claimId || undefined,
        matchId: extra.matchId,
        courseId: extra.courseId,
        completionHash: extra.completionHash,
        payload: extra.payload || (Object.keys(extra).some(k => ['matchId', 'courseId', 'completionHash', 'claimId'].includes(k)) ? undefined : payload)
      })
    });
  }

  function purchase(itemId, payload = {}) {
    return request('/api/economy/purchase', {
      method: 'POST',
      body: JSON.stringify({ itemId, ...payload })
    });
  }

  function transactions(limit = 30) {
    return request(`/api/economy/transactions?limit=${limit}`);
  }

  function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  window.QiluEconomy = { me, claim, purchase, transactions, onChange, get wallet() { return wallet; } };
})();
