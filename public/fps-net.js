/* FPS 服务端权威房间 SDK：短轮询同步、输入/射击上报、反作弊事件回调。 */
(function () {
  'use strict';
  if (window.QiluFpsNet) return;

  function playerId() {
    try {
      const key = 'qilu-fps-player-id';
      let id = localStorage.getItem(key);
      if (!id) {
        id = `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem(key, id);
      }
      return id;
    } catch {
      return `p_${Math.random().toString(36).slice(2, 12)}`;
    }
  }

  class FpsRoomClient {
    constructor() {
      this.code = null;
      this.pid = playerId();
      this.state = null;
      this.cursor = 0;
      this.pollTimer = null;
      this.inputTimer = null;
      this.lastInput = null;
      this.listeners = new Set();
      this.polling = false;
    }

    on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    emit(event, data) {
      for (const fn of this.listeners) {
        try { fn(event, data); } catch (_) { /* UI 回调失败不影响网络循环 */ }
      }
    }

    async api(url, options = {}) {
      const res = await fetch(url, {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        ...options
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        const err = new Error(data.error || `FPS 房间请求失败 (${res.status})`);
        err.status = res.status;
        err.code = data.code;
        throw err;
      }
      return data;
    }

    async create(name, mode = 'tdm') {
      const data = await this.api('/api/fps/rooms', {
        method: 'POST',
        body: JSON.stringify({ playerId: this.pid, name, mode })
      });
      this.code = data.room.code;
      await this.refresh(true);
      this.startLoops();
      return data;
    }

    async join(code, name) {
      const data = await this.api(`/api/fps/rooms/${encodeURIComponent(code)}/join`, {
        method: 'POST',
        body: JSON.stringify({ playerId: this.pid, name })
      });
      this.code = code.toUpperCase();
      await this.refresh(true);
      this.startLoops();
      return data;
    }

    async start() {
      return this.api(`/api/fps/rooms/${this.code}/start`, {
        method: 'POST', body: JSON.stringify({ playerId: this.pid })
      });
    }

    async leave() {
      this.stopLoops();
      if (!this.code) return;
      await this.api(`/api/fps/rooms/${this.code}/leave`, {
        method: 'POST', body: JSON.stringify({ playerId: this.pid })
      }).catch(() => {});
      this.code = null;
    }

    queueInput(input) {
      this.lastInput = { ...input, seq: (this.lastInput?.seq || 0) + 1, dt: input.dt || 1 / 60 };
    }

    async sendInput(input) {
      if (!this.code) return;
      const data = await this.api(`/api/fps/rooms/${this.code}/input`, {
        method: 'POST',
        body: JSON.stringify({ playerId: this.pid, ...input })
      });
      this.applyState(data);
      return data;
    }

    async shot(shot) {
      if (!this.code) return null;
      const data = await this.api(`/api/fps/rooms/${this.code}/shot`, {
        method: 'POST',
        body: JSON.stringify({ playerId: this.pid, ...shot })
      });
      this.applyState(data);
      this.emit('shot', data);
      return data;
    }

    async respawn() {
      const data = await this.api(`/api/fps/rooms/${this.code}/respawn`, {
        method: 'POST', body: JSON.stringify({ playerId: this.pid })
      });
      this.applyState(data);
      return data;
    }

    async finish() {
      return this.api(`/api/fps/rooms/${this.code}/finish`, {
        method: 'POST', body: JSON.stringify({ playerId: this.pid })
      });
    }

    async refresh(resetCursor = false) {
      if (!this.code || this.polling) return;
      this.polling = true;
      try {
        if (resetCursor) this.cursor = 0;
        const q = new URLSearchParams({ playerId: this.pid, cursor: String(this.cursor) });
        const data = await this.api(`/api/fps/rooms/${this.code}?${q}`);
        this.applyState(data);
      } finally {
        this.polling = false;
      }
    }

    applyState(data) {
      if (!data) return;
      if (data.room) this.state = data.room;
      else if (data.code) this.state = data;
      const events = data.events || this.state?.events || [];
      if (Array.isArray(events) && events.length) {
        for (const e of events) {
          if (e.id > this.cursor) {
            this.cursor = e.id;
            this.emit(`event:${e.type}`, e);
            this.emit('event', e);
          }
        }
      }
      this.emit('state', this.state);
    }

    startLoops() {
      this.stopLoops();
      this.pollTimer = setInterval(() => this.refresh(), 80);
      this.inputTimer = setInterval(() => {
        if (this.lastInput && this.state?.status === 'running') {
          const input = this.lastInput;
          this.lastInput = null;
          this.sendInput(input).catch(err => this.emit('error', err));
        }
      }, 50);
    }

    stopLoops() {
      clearInterval(this.pollTimer);
      clearInterval(this.inputTimer);
      this.pollTimer = null;
      this.inputTimer = null;
    }
  }

  window.QiluFpsNet = { FpsRoomClient, playerId };
})();
