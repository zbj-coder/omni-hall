# 万象互动馆接入说明

- 来源：<https://github.com/LeoXul/kunlun-badminton-3d>
- 版本：main 分支，包内 `package.json` 标记为 `3.5.2`
- 许可证：MIT，版权声明见同目录 `LICENSE`
- 接入日期：2026-12-31

本目录保留上游完整静态资源、浏览器端源码、测试、部署脚本与独立 Node/Cloudflare 服务端文件，未删除上游许可文件。

万象互动馆仅将其作为同源静态游戏包托管；qilu 主服务不会向本目录 HTML 注入账号、云存档或经济脚本。上游自带的 `/api/*` 账号、排行榜、战绩和 `/ws` 实时房间需要运行本项目自己的 `server/index.js`（或 Cloudflare Workers 版本），当前未合并进 qilu-api 主服务。单机训练、AI 比赛和本地界面可直接使用。
