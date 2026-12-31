const STORAGE_KEY = 'kunlun_blade_auth_v1';

const isPlayer = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isToken = value => typeof value === 'string' && value.trim().length > 0;

async function request(path, { token, body } = {}) {
  try {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    return { ok: response.ok && data?.ok !== false, status: response.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

export function createAuthClient() {
  let token = null;
  let player = null;
  let authAttempt = 0;
  let session = 0;
  let issued = 0;
  let applied = 0;

  try {
    const cached = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (isToken(cached?.token)) {
      token = cached.token;
      player = isPlayer(cached.player) ? cached.player : null;
    }
  } catch {
    // 缓存损坏或浏览器禁用存储时，仅使用内存。
  }

  function save(nextToken, nextPlayer) {
    token = nextToken;
    player = nextPlayer;
    try {
      if (token) localStorage.setItem(STORAGE_KEY, JSON.stringify({ token, player }));
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // 存储不可用不影响当前会话。
    }
  }

  function getState() {
    return { loggedIn: Boolean(token), token, player };
  }

  function logout() {
    authAttempt++;
    session++;
    save(null, null);
  }

  async function authenticate(action, name, password) {
    const attempt = ++authAttempt;
    const { ok, status, data } = await request(`/api/auth/${action}`, { body: { name, password } });
    if (attempt !== authAttempt) return { ok: false, error: '请求已取消' };
    if (!ok || !isToken(data?.token) || !isPlayer(data?.player)) {
      const message = data?.error || data?.message;
      const fallback = status ? '账号请求失败' : '网络连接失败，请稍后重试';
      return { ok: false, error: typeof message === 'string' ? message : fallback };
    }
    session++;
    save(data.token, data.player);
    return { ok: true, player };
  }

  async function syncPlayer(path, body) {
    if (!token) return { ok: false };
    const current = session;
    const id = ++issued;
    const { ok, status, data } = await request(path, { token, body });
    // 退出、切换账号或已收到更新的统计后，忽略迟到的响应。
    if (current !== session || id < applied) return { ok: false };
    if (status === 401) {
      session++;
      save(null, null);
    }
    if (!ok || !isPlayer(data?.player)) return { ok: false };
    applied = id;
    save(token, data.player);
    return { ok: true, player };
  }

  async function restoreSession() {
    await syncPlayer('/api/auth/me');
    return getState();
  }

  function reportMatchStats({ won, isDoubles, maxSmashKmh } = {}) {
    return syncPlayer('/api/stats/report', { won, isDoubles, maxSmashKmh });
  }

  async function fetchLeaderboard() {
    const { ok, data } = await request('/api/leaderboard');
    const rows = Array.isArray(data) ? data : data?.leaderboard ?? data?.players;
    return ok && Array.isArray(rows) ? rows : [];
  }

  return {
    getState,
    restoreSession,
    register: (name, password) => authenticate('register', name, password),
    login: (name, password) => authenticate('login', name, password),
    logout,
    reportMatchStats,
    fetchLeaderboard,
  };
}
