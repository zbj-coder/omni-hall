// Wire coordinates always use p1's view. Callers play from the near side.
export function getRoomFromUrl() {
  const roomId = new URLSearchParams(location.search).get('room')?.trim().toUpperCase();
  return /^[A-HJ-NP-Z2-9]{6}$/.test(roomId) ? roomId : '';
}

export function getSpectateFromUrl() {
  const value = new URLSearchParams(location.search).get('spectate');
  return value === '1' || value === 'true';
}

export function buildRoomInviteUrl(roomId) {
  const url = new URL(location.href);
  url.searchParams.delete('spectate');
  url.searchParams.set('room', roomId.trim().toUpperCase());
  return url.href;
}

export function buildSpectateUrl(roomId) {
  const url = new URL(buildRoomInviteUrl(roomId));
  url.searchParams.set('spectate', '1');
  return url.href;
}

const sideFields = new Set(['side', 'server', 'scorer', 'winner', 'lastHitter', 'hitter']);
const axes = new Set(['x', 'z', 'vx', 'vz', 'partnerX', 'partnerZ', 'partnerVx', 'partnerVz']);

function mirror(value, key) {
  if (axes.has(key) && typeof value === 'number') return -value;
  if (sideFields.has(key)) {
    if (value === 'near') return 'far';
    if (value === 'far') return 'near';
  }
  if (Array.isArray(value)) return value.map(item => mirror(item));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([field, item]) => [
    field === 'near' ? 'far' : field === 'far' ? 'near' : field,
    mirror(item, field),
  ]));
}

export function createNetClient(callbacks = {}) {
  let socket = null;
  let connecting = null;
  let pingTimer;
  let pingMs = null;
  let roomId = null;
  let role = null;
  let rallyId = null;
  let lastPos = -Infinity;
  let entry = null;
  let playerToken = null;
  let playing = false;
  let waitingRoom = false;
  let recovery = null;

  let presenceActive = false;
  let liveState = false;
  let retryTimer;
  let retryDelay = 800;

  function reconnectLobby() {
    if (!presenceActive || recovery || socket || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!recovery) connect().catch(() => {});
    }, retryDelay);
    retryDelay = Math.min(30000, retryDelay * 2);
  }

  function startPresence() {
    if (presenceActive) return;
    presenceActive = true;
    fetch('/api/presence', { cache: 'no-store' })
      .then(response => response.ok && response.json())
      .then(data => {
        if (data?.ok && !liveState) callbacks.onPresence?.(data);
      }).catch(() => {});
    connect().catch(() => {});
  }

  function stopRecovery() {
    if (!recovery) return;
    clearTimeout(recovery.retry);
    clearTimeout(recovery.timeout);
    recovery = null;
  }

  function resetRoom() {
    stopRecovery();
    if (!socket && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    roomId = role = rallyId = playerToken = null;
    playing = waitingRoom = false;
    entry = null;
    lastPos = -Infinity;
    reconnectLobby();
  }

  function sendRaw(type, fields) {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ ...fields, type }));
    return true;
  }

  function send(type, data = {}) {
    return sendRaw(type, role === 'p2' || role === 'p4' ? mirror(data) : data);
  }

  function sendPlayerAction(type, data) {
    if (recovery || role === 'spectator' || entry?.type === 'spectate_room') return false;
    return send(type, data);
  }

  function receive(event) {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      callbacks.onError?.('无法解析服务器消息');
      return;
    }
    if (typeof msg?.type !== 'string') return;
    switch (msg.type) {
      case 'presence_welcome':
      case 'presence_state':
        liveState = true;
        retryDelay = 800;
        return callbacks.onPresence?.(msg);
      case 'lobby_chat_history':
        return callbacks.onLobbyHistory?.(msg.messages);
      case 'lobby_chat':
      case 'dm_chat':
        return callbacks.onLobbyMessage?.(msg);
      case 'error':
        if (['TARGET_OFFLINE', 'INVALID_TARGET', 'RATE_LIMITED', 'EMPTY_CHAT'].includes(msg.code)
            && callbacks.onLobbyError?.(msg)) return;
        break;
    }
    if (msg.roomId && roomId && msg.roomId !== roomId) return;
    if (msg.type === 'chat') return callbacks.onChat?.(msg);
    if (msg.type === 'chat_history') return callbacks.onChatHistory?.(Array.isArray(msg.messages) ? msg.messages : []);
    // The third and fourth seats join a match already in progress.
    if (msg.type === 'room_joined' && msg.started && msg.role && entry?.type === 'join_room') {
      msg.type = 'match_start';
    }
    if (msg.type === 'match_start') {
      if (!entry && !roomId) {
        // A human match can race with cancelMatch while the reply is in flight.
        send('leave_room');
        return;
      }
      waitingRoom = false;
      if (role !== 'spectator') {
        role = msg.role ?? role;
        playerToken = msg.playerToken ?? playerToken;
        playing = true;
      }
      entry = null;
      roomId = msg.roomId ?? roomId;
      lastPos = -Infinity;
    } else if (msg.type === 'match_reconnected') {
      if (!recovery) return;
      if (Date.now() >= recovery.deadline) return failRecovery();
      stopRecovery();
      role = msg.role ?? role;
      playerToken = msg.playerToken ?? playerToken;
      lastPos = -Infinity;
    } else if (msg.type === 'spectate_joined') {
      if (entry?.type !== 'spectate_room') return;
      resetRoom();
      role = 'spectator';
      roomId = msg.roomId;
    }
    if (role === 'p2' || role === 'p4') msg = mirror(msg);
    switch (msg.type) {
      case 'room_joined':
        if (msg.waitingForHost && entry?.type === 'join_room') {
          entry = null;
          roomId = msg.roomId;
          role = msg.role;
          playerToken = msg.playerToken;
          waitingRoom = true;
          callbacks.onWaitingForHost?.(msg);
          callbacks.onRoomJoined?.(msg);
        } else if (roomId && msg.started) callbacks.onRosterChange?.(msg);
        break;
      case 'room_created':
        if (entry?.type !== 'create_room') return;
        entry = null;
        roomId = msg.roomId;
        role = msg.role ?? 'p1';
        waitingRoom = true;
        playerToken = msg.playerToken ?? null;
        callbacks.onRoomCreated?.(msg);
        break;
      case 'match_start':
        rallyId = msg.rallyId;
        callbacks.onMatchStart?.(msg);
        break;
      case 'match_reconnected':
        rallyId = msg.rallyId ?? rallyId;
        waitingRoom = msg.started === false;
        playing = !waitingRoom && !msg.matchOver && msg.phase !== 'match_over';
        callbacks.onReconnected?.(msg);
        break;
      case 'spectate_joined':
        rallyId = msg.rallyId;
        callbacks.onSpectateJoined?.(msg);
        break;
      case 'spectator_count': if (roomId) callbacks.onSpectatorCount?.(msg.count); break;
      case 'room_speed': if (roomId) callbacks.onRoomSpeed?.(msg); break;
      case 'emote': if (roomId) callbacks.onEmote?.(msg); break;
      case 'rematch_requested': if (roomId) callbacks.onRematchRequested?.(msg); break;
      case 'peer_reconnecting': if (roomId) callbacks.onPeerReconnecting?.(msg); break;
      case 'peer_reconnected': if (roomId) callbacks.onPeerReconnected?.(msg); break;
      case 'match_ai':
        if (entry?.type !== 'quick_match') return;
        resetRoom();
        callbacks.onMatchAI?.(msg);
        break;
      case 'peer_pos': if (roomId) callbacks.onPeerPos?.(msg); break;
      case 'peer_hit': if (roomId) callbacks.onPeerHit?.(msg); break;
      case 'score_update':
        if (!roomId) return;
        rallyId = msg.rallyId ?? rallyId;
        if (msg.matchOver || msg.phase === 'match_over') playing = false;
        callbacks.onScoreUpdate?.(msg);
        break;
      case 'peer_left':
        if (roomId !== msg.roomId) return;
        resetRoom();
        callbacks.onPeerLeft?.(msg);
        break;
      case 'pong': {
        if (!Number.isFinite(msg.t)) return;
        const sample = Math.max(0, performance.now() - msg.t);
        pingMs = Math.round(pingMs == null ? sample : pingMs * 0.75 + sample * 0.25);
        callbacks.onPing?.(pingMs, pingMs < 80 ? 'good' : pingMs <= 160 ? 'warn' : 'poor');
        break;
      }
      case 'error':
        if (recovery && msg.code === 'NO_ROOM') return failRecovery();
        if (!recovery) callbacks.onError?.(msg.message, msg);
        break;
    }
  }

  function closeSocket() {
    const ws = socket;
    clearInterval(pingTimer);
    socket = connecting = pingMs = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close();
  }

  function failRecovery() {
    if (!recovery) return;
    closeSocket();
    resetRoom();
    callbacks.onReconnectFailed?.();
  }

  function recoverRoom() {
    if ((!waitingRoom && !playing) || !roomId || !playerToken) return false;
    if (!recovery) {
      const budget = waitingRoom ? 300_000 : 15_000;
      recovery = { deadline: Date.now() + budget, attempt: 0, timeout: setTimeout(failRecovery, budget) };
    }
    clearTimeout(recovery.retry);
    retryConnection();
    return true;
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'visible' && socket?.readyState !== WebSocket.OPEN) recoverRoom();
  }

  // A stalled handshake and a missing acknowledgement share one recovery deadline.
  function retryConnection() {
    const state = recovery;
    const remainingMs = state.deadline - Date.now();
    if (remainingMs <= 0) return failRecovery();
    closeSocket();
    state.attempt++;
    const delay = Math.min(2000, 1200 + (state.attempt - 1) * 200);
    if (delay < remainingMs) state.retry = setTimeout(retryConnection, delay);
    callbacks.onReconnecting?.({ attempt: state.attempt, remainingMs });
    if (recovery === state) connect().catch(() => {});
  }

  function connect() {
    if (socket?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (connecting) return connecting;
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws;
    try {
      ws = new WebSocket(`${protocol}//${location.host}/ws`);
    } catch (error) {
      reconnectLobby();
      if (!recovery && (!presenceActive || entry)) callbacks.onError?.('网络连接失败');
      return Promise.reject(error);
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
    socket = ws;
    connecting = new Promise((resolve, reject) => {
      ws.onopen = () => {
        if (socket !== ws) return;
        connecting = null;
        if (recovery && Date.now() >= recovery.deadline) {
          reject(new Error('重连超时'));
          failRecovery();
          return;
        }
        if (presenceActive) sendRaw('presence_hello', callbacks.getIdentity());
        pingTimer = setInterval(() => send('ping', { t: performance.now() }), 2000);
        resolve();
        if (recovery) send('reconnect_room', { roomId, playerToken });
        else callbacks.onConnected?.();
      };
      ws.onmessage = event => {
        if (socket === ws) receive(event);
      };
      ws.onerror = () => {
        if (socket === ws && (!presenceActive || entry) && !recovery && !playing && !waitingRoom) callbacks.onError?.('网络连接失败');
      };
      ws.onclose = event => {
        reject(new Error('连接已关闭'));
        if (socket !== ws) return;
        closeSocket();
        if (recovery || recoverRoom()) return;
        resetRoom();
        callbacks.onDisconnected?.(event);
      };
    });
    return connecting;
  }

  function disconnect() {
    presenceActive = false;
    clearTimeout(retryTimer);
    retryTimer = null;
    if (!socket && !recovery) return;
    closeSocket();
    resetRoom();
    callbacks.onDisconnected?.();
  }

  function enter(type, nickname, id) {
    if (recovery) return false;
    const data = typeof nickname === 'object' ? { ...nickname } : { nickname };
    if (id != null) data.roomId = id.trim().toUpperCase();
    const request = { type };
    entry = request;
    if (socket?.readyState === WebSocket.OPEN) return send(type, data);
    return connect().then(() => entry === request && send(type, data), () => false);
  }

  return {
    connect,
    disconnect,
    startPresence,
    updatePresence: () => sendRaw('presence_update', callbacks.getIdentity()),
    sendLobby: (text, toClientId, inviteRoomId) => toClientId
      ? sendRaw('dm_chat', { text, toClientId, inviteRoomId })
      : sendRaw('lobby_chat', { text }),
    createRoom: nickname => enter('create_room', nickname),
    joinRoom: (id, nickname) => enter('join_room', nickname, id),
    spectateRoom(id, options) {
      const name = typeof options === 'string' ? options : options?.name ?? options?.nickname;
      return enter('spectate_room', { name }, id);
    },
    sendChat: (text, kind = 'danmaku') => sendRaw('chat', { text, kind }),
    quickMatch: nickname => enter('quick_match', nickname),
    cancelMatch() {
      const sent = send(roomId ? 'leave_room' : 'cancel_match');
      if (recovery) closeSocket();
      resetRoom();
      return sent;
    },
    sendPos(player, z, vx = 0, vz = 0) {
      const now = performance.now();
      if (now - lastPos < 50) return false;
      const pos = typeof player === 'number' ? { x: player, z, vx, vz } : player;
      if (!sendPlayerAction('pos', { ...pos, t: Date.now() })) return false;
      lastPos = now;
      return true;
    },
    sendHit: hit => sendPlayerAction('hit', { ...hit, rallyId, t: Date.now() }),
    sendEmote: emote => sendPlayerAction('emote', { emote }),
    setGameSpeed: gameSpeed => sendPlayerAction('set_game_speed', { gameSpeed }),
    sendPointClaim(claim, reason) {
      const data = typeof claim === 'string' ? { scorer: claim, reason } : claim;
      return sendPlayerAction('point_claim', { rallyId, ...data });
    },
    requestRematch: () => sendPlayerAction('rematch'),
    leaveRoom() {
      send('leave_room');
      if (recovery) closeSocket();
      resetRoom();
    },
    getPingMs: () => pingMs,
    getStatus: () => ({
      connected: !recovery && socket?.readyState === WebSocket.OPEN,
      roomId, role, rallyId, pingMs,
    }),
  };
}
