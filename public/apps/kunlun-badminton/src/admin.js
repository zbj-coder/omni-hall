const TOKEN_KEY = 'kunlun_blade_admin_token';
const $ = id => document.getElementById(id);
const state = { token: sessionStorage.getItem(TOKEN_KEY) || '', editingId: null };

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatTime(ts) {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const date = new Date(ts);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} `
    + `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function formatNumber(value) {
  const num = Number(value) || 0;
  return Number.isInteger(num) ? String(num) : String(Math.round(num * 10) / 10);
}

function setText(id, text) {
  $(id).textContent = text;
}

function showView(name) {
  $('login-view').hidden = name !== 'login';
  $('console-view').hidden = name !== 'console';
  if (name === 'login') $('edit-modal').hidden = true;
}

function logout() {
  state.token = '';
  sessionStorage.removeItem(TOKEN_KEY);
  state.editingId = null;
  setText('login-error', '');
  setText('console-error', '');
  showView('login');
}

async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && state.token) headers.Authorization = `Bearer ${state.token}`;
  const response = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  let data;
  try {
    data = await response.json();
  } catch {
    data = { ok: false, error: '服务响应异常' };
  }
  if (auth && response.status === 401 && path !== '/api/admin/login') {
    logout();
    throw new Error('登录已失效，请重新输入管理员口令');
  }
  return { status: response.status, data };
}

function cell(text, className = '') {
  const td = document.createElement('td');
  td.textContent = text;
  if (className) td.className = className;
  return td;
}

function badge(text, className) {
  const span = document.createElement('span');
  span.className = `badge ${className}`;
  span.textContent = text;
  return span;
}

function renderOverview(data) {
  const stats = data.stats || {};
  setText('kpi-total-users', formatNumber(stats.totalUsers));
  setText('kpi-active-today', formatNumber(stats.activeToday));
  setText('kpi-total-matches', formatNumber(stats.totalMatches));
  $('kpi-top-smash').textContent = '';
  $('kpi-top-smash').append(document.createTextNode(formatNumber(stats.topSmashKmh)));
  const unit = document.createElement('span');
  unit.className = 'kpi-unit';
  unit.textContent = 'km/h';
  $('kpi-top-smash').append(unit);
  setText('kpi-active-rooms', formatNumber(stats.activeRoomsCount));
  setText('version-pill', 'v' + (data.version || '3.5.2'));
  setText('rooms-summary', `等待 ${stats.waitingRoomsCount ?? 0} · 进行中 ${stats.activeRoomsCount ?? 0} · 在线 ${stats.onlinePlayersCount ?? 0}`);
  renderRooms(data.rooms || []);
}

function renderRooms(rooms) {
  const container = $('rooms-list');
  container.replaceChildren();
  $('rooms-empty').hidden = rooms.length > 0;
  for (const room of rooms) {
    const card = document.createElement('div');
    card.className = 'room-card';
    const top = document.createElement('div');
    top.className = 'room-top';
    const code = document.createElement('span');
    code.className = 'room-code';
    code.textContent = room.roomId;
    top.append(code, badge(room.mode === 'doubles' ? '双打' : '单打', 'badge-mode'));
    const meta = document.createElement('div');
    meta.className = 'room-meta';
    const status = document.createElement('span');
    const active = room.status === 'active';
    status.append(badge(active ? '进行中' : '等待中', active ? 'badge-state' : 'badge-wait'));
    const players = document.createElement('span');
    players.textContent = `选手 ${room.playerCount}`;
    const spectators = document.createElement('span');
    spectators.textContent = `观众 ${room.spectators}`;
    const created = document.createElement('span');
    created.textContent = `创建于 ${formatTime(room.createdAt)}`;
    meta.append(status, players, spectators, created);
    card.append(top, meta);
    container.append(card);
  }
}

function renderUsers(users) {
  const tbody = $('users-body');
  tbody.replaceChildren();
  $('users-empty').hidden = users.length > 0;
  setText('users-count', `${users.length} 位用户`);

  for (const user of users) {
    const tr = document.createElement('tr');
    const name = cell(user.name, 'cell-name');
    const note = cell(user.note || '—', 'cell-note');
    note.title = user.note || '';
    const status = document.createElement('td');
    status.append(badge(user.disabled ? '已禁用' : '正常', user.disabled ? 'badge-off' : 'badge-ok'));
    tr.append(
      name, note, status,
      cell(user.matches, 'num'),
      cell(`${user.wins} / ${user.losses}`, 'num'),
      cell(user.doublesWins, 'num'),
      cell(`${formatNumber(user.bestSmashKmh)} km/h`, 'num'),
      cell(formatTime(user.lastActiveAt), 'num'),
    );

    const actions = document.createElement('td');
    const wrap = document.createElement('div');
    wrap.className = 'row-actions';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.textContent = '编辑';
    editBtn.addEventListener('click', () => openEditModal(user));
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn-danger';
    deleteBtn.textContent = '删除';
    deleteBtn.addEventListener('click', () => deleteUser(user));
    wrap.append(editBtn, deleteBtn);
    actions.append(wrap);
    tr.append(actions);
    tbody.append(tr);
  }
}

async function loadData() {
  const q = $('user-search').value.trim();
  const usersUrl = '/api/admin/users' + (q ? '?q=' + encodeURIComponent(q) : '');
  const [overview, users] = await Promise.all([api('/api/admin/overview'), api(usersUrl)]);
  if (!overview.data.ok || !users.data.ok) {
    throw new Error(overview.data.error || users.data.error || '加载数据失败');
  }
  renderOverview(overview.data);
  renderUsers(users.data.users || []);
  setText('console-error', '');
}

function openEditModal(user) {
  state.editingId = user.id;
  setText('edit-title', '编辑用户 · ' + user.name);
  setText('edit-error', '');
  $('edit-note').value = user.note || '';
  $('edit-matches').value = user.matches;
  $('edit-wins').value = user.wins;
  $('edit-losses').value = user.losses;
  $('edit-doubles').value = user.doublesWins;
  $('edit-smash').value = user.bestSmashKmh;
  $('edit-password').value = '';
  $('edit-disabled').checked = Boolean(user.disabled);
  $('edit-modal').hidden = false;
}

function closeEditModal() {
  state.editingId = null;
  $('edit-modal').hidden = true;
  setText('edit-error', '');
}

async function deleteUser(user) {
  if (!window.confirm(`确定删除用户「${user.name}」吗？该用户的登录会话将一并失效，且不可恢复。`)) return;
  const { status, data } = await api(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
  if (status !== 200 || !data.ok) {
    setText('console-error', data.error || '删除失败');
    return;
  }
  await refresh();
}

async function refresh() {
  try {
    await loadData();
  } catch (error) {
    setText('console-error', error.message || '刷新失败');
  }
}

$('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  setText('login-error', '');
  const button = $('login-submit');
  button.disabled = true;
  try {
    const { status, data } = await api('/api/admin/login', {
      method: 'POST',
      body: { password: $('admin-password').value },
      auth: false,
    });
    if (status !== 200 || !data.ok || !data.token) {
      setText('login-error', data.error || '登录失败');
      return;
    }
    state.token = data.token;
    sessionStorage.setItem(TOKEN_KEY, data.token);
    $('admin-password').value = '';
    showView('console');
    await refresh();
  } catch {
    setText('login-error', '网络异常，请稍后重试');
  } finally {
    button.disabled = false;
  }
});

$('refresh-btn').addEventListener('click', refresh);
$('logout-btn').addEventListener('click', logout);
$('edit-cancel').addEventListener('click', closeEditModal);
$('edit-modal').addEventListener('click', event => {
  if (event.target === $('edit-modal')) closeEditModal();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('edit-modal').hidden) closeEditModal();
});

$('create-form').addEventListener('submit', async event => {
  event.preventDefault();
  setText('create-message', '');
  const button = $('create-submit');
  button.disabled = true;
  try {
    const { status, data } = await api('/api/admin/users', {
      method: 'POST',
      body: {
        name: $('create-name').value,
        password: $('create-password').value,
        note: $('create-note').value,
        matches: Number($('create-matches').value) || 0,
        wins: Number($('create-wins').value) || 0,
        losses: Number($('create-losses').value) || 0,
        doublesWins: Number($('create-doubles').value) || 0,
        bestSmashKmh: Number($('create-smash').value) || 0,
      },
    });
    if (status !== 201 || !data.ok) {
      setText('create-message', data.error || '创建失败');
      return;
    }
    $('create-form').reset();
    setText('create-message', `用户「${data.user.name}」已创建，可立即在前台登录`);
    await refresh();
  } catch (error) {
    setText('create-message', error.message || '网络异常，请稍后重试');
  } finally {
    button.disabled = false;
  }
});

$('edit-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!state.editingId) return;
  setText('edit-error', '');
  const body = {
    note: $('edit-note').value,
    matches: Number($('edit-matches').value) || 0,
    wins: Number($('edit-wins').value) || 0,
    losses: Number($('edit-losses').value) || 0,
    doublesWins: Number($('edit-doubles').value) || 0,
    bestSmashKmh: Number($('edit-smash').value) || 0,
    disabled: $('edit-disabled').checked,
  };
  const password = $('edit-password').value;
  if (password) body.password = password;
  const button = $('edit-submit');
  button.disabled = true;
  try {
    const { status, data } = await api(`/api/admin/users/${encodeURIComponent(state.editingId)}`, {
      method: 'PATCH', body,
    });
    if (status !== 200 || !data.ok) {
      setText('edit-error', data.error || '保存失败');
      return;
    }
    closeEditModal();
    await refresh();
  } catch (error) {
    setText('edit-error', error.message || '网络异常，请稍后重试');
  } finally {
    button.disabled = false;
  }
});

let searchTimer = null;
$('user-search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { refresh(); }, 180);
});

if (state.token) {
  showView('console');
  await refresh();
} else {
  showView('login');
}

setInterval(() => {
  if (state.token && $('edit-modal').hidden) refresh();
}, 20000);
