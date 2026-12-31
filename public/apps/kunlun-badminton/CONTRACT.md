# 《羽刃：极速对决》（Shuttle Blade 3D）v1.0 模块契约

## 1. 总体原则
- **零构建原生 ES Modules**（`"type": "module"`），前端不依赖任何外网 CDN，Three.js 固定从 `../vendor/three.module.js` 引入。
- **坐标系（右手系，单位：米）**：
  - 球场中心 `(0, 0, 0)`，地面 `y = 0`，球网在 `z = 0`。
  - 单打有效区：`x ∈ [-2.59, +2.59]`（宽 5.18m），`z ∈ [-6.7, +6.7]`（长 13.4m）；双打外线 `x ∈ [-3.05, +3.05]`（宽 6.10m）。
  - 球网高度：中心 `1.524m`，网柱 `1.55m`。
  - 本地视角统一约定：**我方永远是 `'near'`（`z > 0`，屏幕下方朝 `-Z` 击球）**，**对手永远是 `'far'`（`z < 0`，屏幕上方朝 `+Z` 击球）**。
  - 联机视角镜像：服务端以 `p1`（near, `z > 0`）和 `p2`（far, `z < 0`）为权威坐标；`src/net.js` 对 `role === 'p2'` 自动对 `x, z, vx, vz` 取反并互换 `near/far`，使 `src/main.js` 始终以本地视角运行。

## 2. Track 1：`shared/physics.js` & `src/ai.js` & `verify/physics_test.mjs`
### `shared/physics.js` 必须导出：
- `COURT`: `{ LENGTH: 13.4, HALF_LENGTH: 6.7, SINGLES_WIDTH: 5.18, HALF_SINGLES_WIDTH: 2.59, DOUBLES_WIDTH: 6.10, HALF_DOUBLES_WIDTH: 3.05, NET_HEIGHT_CENTER: 1.524, NET_HEIGHT_POST: 1.55, SHORT_SERVICE_LINE: 1.98, LONG_SERVICE_DOUBLES: 5.94 }`
- `PHYSICS`: `{ DT: 1 / 120, GRAVITY: 9.81, DRAG_K: 0.22, SHUTTLE_RADIUS: 0.035, PLAYER_REACH_X: 1.55, PLAYER_REACH_Z: 1.45, PLAYER_REACH_Y: 2.95, PLAYER_SPEED: 5.4, MATCH_WIN_SCORE: 11, MATCH_MAX_SCORE: 15 }`
- `SHOT_TYPES`: `['clear', 'drive', 'drop', 'smash', 'serve']`
- `getNetHeightAt(x)`: number
- `createShuttleState(overrides?)`: `{ pos: {x,y,z}, vel: {x,y,z}, inFlight, lastHitter, shotType, quality, hitTime, speed, touchedNet }`
- `createPlayerState(side)`: `{ side, x, z, vx, vz, facing, swingTimer, swingType, stamina }`
- `createMatchState(options?)`: `{ score: { near: 0, far: 0 }, winScore: 11, maxScore: 15, server: 'near', phase: 'serve'|'rally'|'point_over'|'match_over', winner: null, rallyCount: 0, stats: { nearSmashes: 0, nearPerfects: 0, nearParries: 0, longestRally: 0 } }`
- `resetForServe(matchState, nearPlayer, farPlayer, shuttle)`: 按 `matchState.server` 将双方摆回发球站位并将球置于发球者手中（`inFlight: false`）。
- `isInBounds(x, z, side?)`: boolean
- `stepShuttle(shuttle, dt)`: 120 Hz 固定子步长，空气阻力 `a_drag = -DRAG_K * |v| * v` + 重力 `GRAVITY`。返回 `{ landed, landPos, hitNet, netClip, crossedNet }`。
- `predictLandingPoint(shuttle, maxTime?)`: 不修改原对象，返回 `{ x, z, time, inBounds, side, apexY, crossesNet }`。
- `evaluateHitWindow(player, shuttle, matchState?)`: 返回 `{ canHit, distance, timingScore, isPerfectWindow, isParryWindow, recommendedShot }`。
- `computeShotVelocity(hitterSide, originPos, shotType, aimX?, quality?)`: 计入空气阻力，返回 `{ vx, vy, vz }`，确保 5 种球路过网且在单打界内表现真实（高远 deep、平抽 fast flat、劈吊 net drop、重杀 steep fast、完美重杀更猛、弹反高速反击）。
- `executeHit(shuttle, player, shotType, aimX?, nowMs?, matchState?)`: 执行击球/发球，返回 `{ ok, quality, shotType, pos, vel, speed, hitTime, isServe }`。
- `resolvePoint(matchState, landingResult, shuttle)`: 判分、换发球、判定赛点与胜负（11 分制，领先 2 分胜，15 分封顶），返回 `{ scorer, reason, matchOver, winner }`。
- `updatePlayerMovement(player, inputX, inputZ, dt)`: 移动并限制在各自半场。

### `src/ai.js` 必须导出：
- `AI_PRESETS`: 4 档对象映射 `{ rookie, club, provincial, master }`，含 `id, name, desc, moveSpeedScale, reactionDelayMs, errorRadius, smashChance, dropChance, perfectChance`。
- `createAIController(difficultyId?)`: 返回 `{ setDifficulty(id), getDifficulty(), reset(), update(dt, aiPlayer, humanPlayer, shuttle, matchState, nowMs) }`，其中 `update` 返回 `{ moveX, moveZ, wantHit, shotType, aimX }`。

## 3. Track 2：`src/court_mesh.js` & `src/renderer.js`
- 仅从 `../vendor/three.module.js` 导入 Three.js，不加载任何外网资源。
### `src/court_mesh.js` 必须导出：
- `buildCourtScene(THREE)`: 返回 `{ group, netMesh, triggerNetShake(intensity), update(dt) }`（翠绿羽联塑胶场、精准白线、立体球网、顶灯、球馆观众席与氛围背景）。
- `buildPlayerMesh(THREE, options)`: `options = { side, primaryColor, accentColor }`，返回 `{ group, triggerSwing(shotType, quality), update(dt, playerState) }`。
- `buildShuttleMesh(THREE)`: 返回 `{ group, update(shuttleState) }`。
### `src/renderer.js` 必须导出：
- `createRenderer(canvas)`: 返回：
  - `resize(width, height)`：自动适配手机竖屏（`aspect < 0.85`，确保 390×844 完整清晰展示全场与双方球员，底部留出触控空间）与 PC 宽屏（`aspect >= 0.85`，1280×720 流畅竞技视角）。
  - `render(frameState)`：`frameState = { nearPlayer, farPlayer, shuttle, landing, hitWindow, matchState, dt }`。渲染球场、球员、羽毛球、发光拖尾、地面落点预测环（完美重杀金圈 / 弹反青紫圈）、震屏与击球粒子。
  - `triggerPlayerSwing(side, shotType, quality)`
  - `triggerHitEffect(pos, shotType, quality)`
  - `triggerNetShake(intensity)`
  - `triggerShake(intensity, duration?)`
  - `getCameraInfo()`
  - `dispose()`

## 4. Track 3：`server/index.js` & `src/net.js` & 部署与联机测试
### `server/index.js`：
- 使用 `http` + `ws`，支持作为模块导入 `createGameServer(options?)`（返回 `{ server, wss, start(port?, host?), close(), getStats() }`），直接运行 `node server/index.js` 时监听 `process.env.PORT || 8780`。
- 静态托管根目录的 `index.html`, `styles.css`, `src/*`, `shared/*`, `vendor/*`；`GET /health` 返回 `200 JSON`。
- WebSocket 路径 `/ws`，支持消息：
  - C->S: `create_room`, `join_room`, `quick_match`, `cancel_match`, `pos`, `hit`, `point_claim`, `rematch`, `leave_room`, `ping`
  - S->C: `room_created`, `match_start`, `match_ai`, `peer_pos`, `peer_hit`, `score_update`, `peer_left`, `pong`, `error`
  - 快速匹配超过 `MATCH_AI_TIMEOUT_MS`（默认 8000ms，支持环境变量覆盖）自动下发 `match_ai`（带拟真中文昵称与随机难度）。
  - 房间内结合 `shared/physics.js` 维护权威比分与发球权，避免双端比分漂移。
### `src/net.js` 必须导出：
- `getRoomFromUrl()`: 从 `location.search` 读取 `?room=` 房间码。
- `buildRoomInviteUrl(roomId)`: 生成带 `?room=XXXXXX` 的分享链接。
- `createNetClient(callbacks)`:
  - `callbacks`: `{ onConnected, onDisconnected, onRoomCreated, onMatchStart, onMatchAI, onPeerPos, onPeerHit, onScoreUpdate, onPeerLeft, onPing, onError }`
  - 自动在 `role === 'p2'` 时完成所有坐标/速度/比分/发球方的镜像转换。
  - 返回 `{ connect, disconnect, createRoom, joinRoom, quickMatch, cancelMatch, sendPos, sendHit, sendPointClaim, requestRematch, leaveRoom, getStatus }`。

## 5. Track 4：`src/controls.js` & `src/audio.js` & `src/ui.js` & `src/main.js` & `index.html` & `styles.css`
- `src/controls.js` 导出 `createControls({ canvas, onShot, onServe })`：
  - 手机竖屏：左下虚拟摇杆（支持左侧区域拖拽走位）+ 右下 3+1 触控击球键（高远/平抽/劈吊 + 大号重杀/发球键，完美时机高亮金光、弹反时机高亮青光）+ 右侧划屏快速击球。
  - PC 端：`WASD`/方向键移动，`J/K/L/Space` 分别对应高远/平抽/劈吊/重杀（发球阶段任意击球键或 Space 发球）。
  - 返回 `{ getMoveVector(), updateHitWindowUI(hitWindow, phase, isMyServe), setVisible(visible), dispose() }`。
- `src/audio.js` 导出 `createAudio()`：纯 Web Audio 合成音效，返回 `{ unlock, playHit(shotType, quality), playNet, playWhistle, playScore(isMine), playCheer, setMuted, isMuted }`。
- `src/ui.js` 导出 `createUI(handlers)`：管理首页（4 档单机、建房/加房、快速匹配）、等房弹窗（复制链接）、局内极简顶栏比分/连拍/延迟、中央短促动态播报、战报结算页。
- `src/main.js`：串联全部模块，挂载 `window.__game` 暴露 `{ getState, startSinglePlayer, createOnlineRoom, joinOnlineRoom, startQuickMatch, triggerShot, forceServe, setPlayerPos, getMatchStats }`。
