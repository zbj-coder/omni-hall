# 羽刃联机服务部署

## 方案一：Cloudflare Workers + Static Assets + 免费 SQLite Durable Objects 全球部署（推荐）

部署前需准备 `scripts/build-cf-assets.mjs`、Worker 入口和 `wrangler.toml`。在 `wrangler.toml` 中检查以下配置：

- `[assets]` 的 `directory` 指向 `./dist-cf/`，确保 `/health` 和 `/ws` 由 Worker 处理。
- 在 `[[durable_objects.bindings]]` 中分别绑定 `BadmintonRoom`（对战房间）和 `Matchmaker`（快速匹配），绑定名须与 Worker 使用的环境变量名一致。首次创建这两个类时，在 `[[migrations]]` 中设置唯一的 `tag` 和 `new_sqlite_classes = ["BadmintonRoom", "Matchmaker"]`，使用 Workers 免费计划支持的 SQLite 存储。
- 将 Worker 自定义域名设为已接入 Cloudflare 的域名，例如 `bm.leoxulei.com`。

从项目根目录执行：

```sh
npm run build:cf  # 生成 dist-cf/ 静态资源
npx wrangler login  # 首次登录
npx wrangler deploy
curl -fsS https://bm.leoxulei.com/health
```

首次上传的静态资源缺少 `Content-Type`，现已通过 Cloudflare 区域响应头转换规则补齐。规则仅适用于 `bm.leoxulei.com` 的 `/`、`/styles.css` 以及 `/src/`、`/shared/`、`/vendor/` 下的 `.js` 文件。线上 Worker 的 assets 配置也包含对应的 `_headers`。按上述流程使用 Wrangler 部署时会自动上传正确的 MIME 类型，无需调整 Worker 路由。

打开 https://bm.leoxulei.com 创建好友房，确认浏览器网络面板中 `wss://bm.leoxulei.com/ws` 握手状态为 `101`。将以下链接中的 `XXXXXX` 替换为实际六位房号：

- 加入对战：`https://bm.leoxulei.com/?room=XXXXXX`
- 观战：`https://bm.leoxulei.com/?room=XXXXXX&spectate=1`

## 方案二：Docker + Nginx 自建云服务器部署

一个 Node.js 进程同时托管网页、静态资源、`GET /health` 和 WebSocket 路径 `/ws`。房间、排队和比分都在进程内存中，重启会结束正在进行的对局。请只运行一个实例，避免玩家连接到不同进程后无法加入同一房间。

### 1. 启动服务

从项目根目录执行以下命令。服务器需要完整的前端文件、`shared/physics.js`、`vendor/` 和 npm 锁文件。前端无需构建。

#### 使用 Docker

```sh
docker build -t shuttle-blade:1 .
docker run -d --name shuttle-blade --restart unless-stopped \
  -p 127.0.0.1:8780:8780 -e MATCH_AI_TIMEOUT_MS=8000 shuttle-blade:1
docker logs --tail 50 shuttle-blade
curl -fsS http://127.0.0.1:8780/health
```

容器以普通用户运行，健康检查每 30 秒请求一次容器内的 `/health`。这里将宿主机端口只绑定到回环地址，供同机 Nginx 转发。

#### 直接运行 Node.js

可使用与镜像一致的 Node.js 24 和 npm。首次启动需要访问 npm 仓库下载依赖。脚本在缺少 `ws` 时执行 `npm ci`，依赖更新后可手动执行以下安装命令。

```sh
npm ci --omit=dev --ignore-scripts
./start_game.sh
```

脚本以前台进程运行。可在另一终端执行 `curl -fsS http://127.0.0.1:8780/health`。长期运行时可用 systemd 管理该脚本，工作目录设为项目根目录，使用非特权用户。直接运行会监听所有 IPv4 网络接口，请通过主机防火墙及云安全组限制应用端口的公网访问。

| 环境变量 | 默认值 | 作用 |
| --- | --- | --- |
| `PORT` | `8780` | Node.js 监听端口。更改时同步调整端口映射或反代上游 |
| `MATCH_AI_TIMEOUT_MS` | `8000` | 快速匹配等待真人的毫秒数。超时后客户端收到 `match_ai`，在本机启动指定难度的 AI |

### 2. 配置 HTTPS 和 WebSocket

1. 将域名解析至云主机。为网页开放 TCP 80 和 443，保留已有的管理入口。确认 Nginx 已安装，并准备好域名对应的 TLS 证书链和私钥。
2. 在 `deploy/nginx.conf.example` 的副本中把所有 `game.example.com` 替换成实际域名。检查两处证书路径以及两处上游端口。以下示例假定 Nginx 的 `http` 块会加载 `/etc/nginx/conf.d/*.conf`，且证书已放在模板所示路径。

```sh
DOMAIN=play.example.org
sed "s/game.example.com/$DOMAIN/g" deploy/nginx.conf.example \
  | sudo tee /etc/nginx/conf.d/shuttle-blade.conf >/dev/null
sudo nginx -t && sudo systemctl reload nginx
curl -fsS "https://$DOMAIN/health"
```

3. 打开 `https://你的域名/`，在一台设备上创建好友房，复制邀请链接给另一台设备。两端应看到相同房号，各自从近端打球。浏览器网络面板中 `/ws` 的握手状态应为 `101`，后续每两秒有一组 `ping` 和 `pong`。HTTPS 页面会自动使用 `wss://`。
4. 若网页正常而联机失败，检查 `/ws` 路径是否保留、反代是否使用 HTTP/1.1 并转发 Upgrade 和 Connection 头。出现 502 时，先从 Nginx 所在主机检查上游 `/health` 和容器日志。证书续期后重新加载 Nginx。

### 3. 验证和停服

在装有依赖的源码目录中执行以下测试。测试自行启动服务，使用本机随机端口和 600 毫秒匹配超时，不占用生产端口。

```sh
node --check server/index.js
node --check src/net.js
node --check verify/multiplayer_test.mjs
node verify/multiplayer_test.mjs
```

若执行环境禁止监听并返回 `EPERM`，测试会明确提示并改用进程内异步双向流。HTTP 解析、WebSocket 握手、帧传输和对局逻辑仍经过同一服务端和真实 `ws` 客户端。该模式无法验证主机 TCP 监听，部署时还需检查上面的健康接口和公网握手。

健康接口返回 `ok`、`connections`（WebSocket 连接数）、`rooms`（含等待加入的房间数）和 `waiting`（速配队列人数）。维护前确认对局已结束。容器用 `docker stop shuttle-blade` 停服，前台脚本用 Ctrl+C。更新镜像时先构建新标签，停止并移除旧容器，再用新标签执行启动命令。保留旧镜像可供回退。

### 4. 联机协议与前端对接

- 每条 WebSocket 文本消息都是带 `type` 的 JSON 对象。调用 `createRoom(nickname)`、`joinRoom(roomId, nickname)` 或 `quickMatch(nickname)` 时客户端自动连接。邀请码为六位大写字母或数字，排除 O、0、I、1。分享链接使用 `?room=XXXXXX`。
- `room_created` 返回 `roomId`。双方收到的 `match_start` 包含 `role`、`opponentName`、`score`、`server`、`phase` 和 `rallyId`。快速匹配超时后 `match_ai` 带有 `nickname` 和 `difficulty`。取消速配使用 `cancelMatch()`。
- 服务端以 p1 为近端。客户端自动为 p2 转换横向和纵向坐标、速度、落点、得分方、比分、发球方与胜方。调用端始终使用本地视角。`sendPos({ x, z, vx, vz })` 最多每 50 毫秒发送一次，`sendHit(hit)` 接收物理模块的击球结果。
- 每个回合至少有一次有效击球才能报分。`sendPointClaim({ scorer, reason, landingResult })` 会携带当前回合号。服务端根据最后击球方及落点或触网信息调用共享物理模块判分。仅传得分方时，服务端按上报的得分方计一分。客户端上报的累计比分和胜负无效。服务端不重演全部运动轨迹，落点信息仍依赖客户端。
- `score_update` 广播统一的 `score`、`scorer`、`reason`、`server`、`phase`、`matchOver`、`winner` 和下一回合的 `rallyId`。同一回合只接受一次报分。收到落点后，服务端最多等待 150 毫秒让对手完成本地落地判定，双方都已上报时立即结算。得分方发球，满 11 分且领先两分获胜，先到 15 分直接获胜。双方都调用 `requestRematch()` 后收到新的 `match_start`。离房或断线会释放房间并向对手发送 `peer_left`。
