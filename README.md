# 棋路 · 万象互动馆 API v2

「棋路 · 国际象棋学习室」与「万象互动馆」的同源 Node.js 服务端。v2 针对早期版本的四个缺陷做了完整重写：

1. **账号体系**：用户名 + 密码（scrypt 散列）、HttpOnly 会话 Cookie；游客身份用一次性 secret 鉴权，注册后可把游客战绩合并进账号。
2. **服务端仲裁与防刷**：每局棋谱由内置棋规引擎整局重放，非法着法 / 结果不一致直接拒收；ELO 由服务端计算；带幂等键、重复棋谱唯一索引、上报频率与每日额度、登录失败锁定和全局限流。
3. **持久化与运维**：默认 SQLite（WAL），可通过 `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` 切换到 Turso(libSQL)；内置定时快照备份、JSON 导出、安全响应头与可选 HTTPS。
4. **服务器中转房间**：好友房不再依赖 WebRTC 打洞。SSE 下行 + POST 上行，服务端校验轮次与每一步合法性，支持断线重连同步、认输、重开和心跳回收。

前端构建产物在 `public/`，与 API 同源提供，无需单独配置 CORS。

## 本地运行

需要 **Node.js 22+**（使用内置 `node:sqlite`，无需 `npm install` 任何依赖）。

```bash
cd qilu-api
npm start
```

默认监听 `http://localhost:8787`，首页即门户，象棋页为 `/chess.html`。

测试：

```bash
npm test
# 或分别运行
node test/chess.test.js   # 棋规引擎 perft 等 24 项
node test/api.test.js     # 账号/仲裁/幂等/镜像计分/房间/SSE/备份等 21 项
```

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `./data` | SQLite 与备份目录 |
| `PUBLIC_DIR` | `./public` | 同源静态站点目录 |
| `CORS_ORIGIN` | `*` | 允许的跨域来源；带 Cookie 时会回显具体 Origin |
| `TURSO_DATABASE_URL` | 无 | 设置后改用 Turso/libSQL HTTP 驱动 |
| `TURSO_AUTH_TOKEN` | 无 | Turso 访问令牌 |
| `ADMIN_TOKEN` | 无 | 设置后才开放 `/api/admin/*`（`X-Admin-Token` 头） |
| `TLS_KEY` / `TLS_CERT` | 无 | 配置 PEM 私钥与证书后直接以 HTTPS 启动 |
| `RATE_POST` / `RATE_AUTH` / `RATE_REGISTER` / `RATE_MATCH` | `40` / `10` / `5` / `30` | 各滑窗限流阈值（次/分钟，注册为次/小时） |
| `RATE_ROOM_BURST` / `RATE_ROOM_RATE` | `30` / `4` | 房间操作令牌桶容量与每秒补充 |

## 主要 API

### 公开

- `GET /api/health`：版本、存储驱动、房间数等。
- `GET /api/stats`、`GET /api/leaderboard?limit=`。
- `POST /api/players`：创建游客身份（返回 `playerId` 与 `secret`，secret 只存散列）。
- `GET /api/players/:id`、`GET /api/players/:id/matches`。

### 账号

- `POST /api/auth/register` `{username,password,displayName?}`
- `POST /api/auth/login` / `POST /api/auth/logout`
- `GET  /api/auth/me`
- `POST /api/auth/password`（修改密码并踢掉其他会话）
- `POST /api/auth/bind`（登录后把当前游客战绩并入账号）

### 对局

```http
POST /api/matches
Content-Type: application/json
Cookie: qilu_sid=...        # 或 Authorization: Bearer <游客 secret>
```

```json
{
  "matchId": "客户端幂等 ID",
  "mode": "friend-p2p",
  "result": "win",
  "pgn": "1. f3 e5 2. g4 Qh4# 0-1",
  "playerColor": "w",
  "opponentId": "p_xxx",
  "opponentRating": 1200
}
```

返回 `verdict`：`engine-verified`（已仲裁计分）、`duplicate`（幂等重复）、`unrated-*`（棋谱过短/过快/超额度，存谱但不计分）、`mismatch`（声明结果与引擎重放不一致，409）、`rejected`（非法棋谱，400）、`rate-limited`（429）。

### 好友房间（服务器中转）

- `POST /api/rooms` → `{roomId, token, color}`
- `POST /api/rooms/:id/join`
- `GET  /api/rooms/:id/stream?token=`（SSE）
- `POST /api/rooms/:id/move` `{token, uci}`
- `POST /api/rooms/:id/action` `{token, type: hello|reset|flag, ...}`
- `GET  /api/rooms/:id`、`DELETE /api/rooms/:id`

房间 15 秒心跳，空闲 2 小时回收，最多 500 个并发房间。

### 管理（需 `ADMIN_TOKEN`）

- `GET  /api/admin/backups`
- `POST /api/admin/backup`
- `GET  /api/admin/backup/:file`
- `GET  /api/admin/export`（JSON 全量导出）

SQLite 每 6 小时 `VACUUM INTO` 一致快照，保留最近 8 份，进程退出前再打一份。

## 部署

### Render（免费档）

仓库自带 `render.yaml` 与 `Dockerfile`：

1. 把本目录推到 GitHub。
2. Render → New → Blueprint，选择仓库；健康检查路径已是 `/api/health`。
3. 平台自动注入 `PORT` 并提供 HTTPS 域名。

> **注意**：免费档没有持久磁盘，重新部署后 SQLite 数据会清空。长期使用请二选一：
> - 创建 Turso 数据库，在 Render 环境变量配置 `TURSO_DATABASE_URL` 与 `TURSO_AUTH_TOKEN`；
> - 或挂载持久磁盘并把 `DATA_DIR` 指向挂载路径。
>
> 建议同时设置长随机串 `ADMIN_TOKEN`，用于手动备份与导出。

### 自有服务器

```bash
node server.js
```

用 Caddy/Nginx 反代并自动签发证书；或直接配置 `TLS_KEY`、`TLS_CERT` 由 Node 提供 HTTPS。

## 前端说明

- 门户构建：在构建工作区执行 `node build.mjs --server`，产物 `dist/` 复制到 `public/`；`node build.mjs` 产出单文件离线版。
- 象棋页通过 `tools/patch_chess.mjs` 对原始 HTML 打补丁接入上述接口（幂等，可重复执行）。
- 账号会话依赖 HttpOnly Cookie；跨域部署时前端 `credentials:'include'`，且 `CORS_ORIGIN` 不能为 `*` 与凭据同时使用（服务端会回显具体 Origin）。
