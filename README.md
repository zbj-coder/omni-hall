# 棋路 · 自建排行榜 API

这是「棋路 · 国际象棋学习室」的零依赖 Node.js 服务端，用来把人机/好友对局结果同步到公共排行榜。前端仍可离线运行；只有在“棋谱与训练工具 → 云端 API”中填写 API 地址后才会联网同步。

## 本地运行

需要 Node.js 18 或更新版本。

```bash
cd qilu-api
npm start
```

默认监听 `http://localhost:8787`。

如果希望 API 与网页同源访问，把主 HTML 复制为：

```text
qilu-api/public/index.html
```

然后打开 `http://localhost:8787/`。服务端会同时提供网页和 API，前端会自动使用当前域名作为 API Base。

Windows 也可以右键使用 PowerShell 运行：

```powershell
./启动API.ps1
```

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 监听端口，云平台通常会自动注入 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_FILE` | `./data.json` | JSON 数据文件路径 |
| `PUBLIC_DIR` | `./public` | 同源静态网页目录 |
| `CORS_ORIGIN` | `*` | 允许的前端来源；正式使用建议改成你的网页域名 |
| `MAX_MATCHES_STORED` | `5000` | 最多保留多少条对局记录 |

示例：

```bash
PORT=8787 CORS_ORIGIN=https://your-app.example.com npm start
```

## API

### 健康检查

```http
GET /api/health
```

返回：

```json
{ "ok": true, "app": "qilu-chess-api", "version": "1.0.0" }
```

### 提交对局

```http
POST /api/matches
Content-Type: application/json
```

请求体：

```json
{
  "playerId": "p_xxx",
  "name": "棋手A",
  "mode": "ai",
  "result": "win",
  "delta": 18,
  "ratingBefore": 800,
  "rating": 818,
  "opponentRating": 1050,
  "reason": "checkmate",
  "pgn": "1. e4 e5 ...",
  "at": "2026-12-26T00:00:00.000Z"
}
```

`result` 只接受 `win`、`loss`、`draw`。如果提供 `ratingBefore`，服务端会按与前端一致的 ELO 公式重算积分，避免完全信任客户端的 `delta`。

### 排行榜

```http
GET /api/leaderboard?limit=100
```

### 玩家资料

```http
GET /api/players/:playerId
POST /api/players
```

### 对局记录

```http
GET /api/matches?playerId=p_xxx&limit=50
```

## 部署到公网

### 方案 A：Render / Railway / Fly 等容器平台

1. 把整个 `qilu-api` 目录上传到 GitHub 仓库。
2. 新建 Web Service，启动命令使用 `npm start` 或 `node server.js`。
3. 平台注入 `PORT` 后即可获得 HTTPS 域名。
4. 如需持久化，挂载磁盘并把 `DATA_FILE` 指向磁盘目录，例如 `/data/data.json`。
5. 在网页“云端 API”中填写服务域名，例如 `https://your-service.onrender.com`。

仓库内已提供 `Dockerfile`，也可直接构建镜像：

```bash
docker build -t qilu-chess-api .
docker run -p 8787:8787 -v qilu-data:/data -e DATA_FILE=/data/data.json qilu-chess-api
```

### 方案 B：自己的云服务器和域名

```bash
npm start
```

用 Nginx/Caddy 反向代理到 `127.0.0.1:8787`，再用 certbot 或 Caddy 自动申请 HTTPS 证书。域名解析的 A/AAAA 记录指向服务器公网 IP。

Caddy 示例：

```text
chess-api.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

如果网页和 API 使用同一个域名，可把 HTML 放进 `public/`，实现同源访问，不需要额外配置 CORS。

### 方案 C：临时内网穿透

仅适合演示，不适合长期使用。

Windows 可直接运行：

```powershell
./启动公网隧道.ps1
```

脚本会启动本地 API，并通过系统自带 SSH 连接 localhost.run。看到 `https://xxxx.lhr.life` 后，把该地址填入前端“云端 API”设置。也可以使用 cloudflared、ngrok 等把本机 `8787` 端口映射为临时 HTTPS 地址。

免费临时域名可能限速、更换或断开；电脑休眠、关机或进程退出后服务不可用。

## 当前限制

- `playerId` 保存在浏览器 localStorage，清除浏览器数据后会生成新身份；还不是账号系统。
- 对局结果由客户端上报，服务端只做基础校验和 ELO 重算，没有棋谱引擎仲裁、防刷、限流和登录鉴权。
- JSON 文件适合小规模朋友局；多人长期使用建议迁移到 SQLite/PostgreSQL，并增加账号、限流、HTTPS 和备份。
- 好友 P2P 对战仍通过 WebRTC 直连，API 负责排行榜，不负责实时棋步转发。
