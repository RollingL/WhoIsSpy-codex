# 谁是卧底

一款给朋友聚会用的纯文字联机 PWA。设置昵称即可进入同一个公共房间，可以参赛或旁观。3～8 名玩家全员在线并准备后，服务端自动开局。

应用使用 React、TypeScript 和 Vite。Cloudflare Worker 提供静态资源、会话接口和 WebSocket，固定的 SQLite Durable Object 管理房间。客户端与游戏核心分离，词库包含 1,160 组简体中文词对。

## 本地运行

使用 Node.js 24 LTS。运行时的最低版本为 22.12。

```bash
npm install
npm run dev
```

打开终端显示的本地地址，一般为 `http://localhost:8787`。在不同的浏览器、浏览器配置或隐私会话中设置不同昵称，即可模拟多人联机。同一浏览器会话下的标签页会恢复同一身份。

前端修改后可执行 `npm run build:client` 更新本地静态资源。需要重置本地测试数据时，用 `npm run dev -- --persist-to` 指向一个新的目录。

## 测试与构建

```bash
npm test
npx playwright install --with-deps chromium webkit
npm run test:e2e
npm run build
npm run deploy:dry-run
```

`npm test` 运行游戏核心、Miniflare 运行时测试和词库检查。端到端测试在真实浏览器中驱动多名玩家，并为每个测试启动独立的本地 SQLite 房间。Linux 上安装 Playwright 系统依赖可能需要管理员权限。

## 部署

完成 Cloudflare 登录和免费计划配置后执行 `npm run deploy`。Worker 支持账户的 `workers.dev` 地址，也可绑定实际的自定义域名。生产环境尚未部署。 [部署指南](docs/deploy.md)

**默认房间是公开的。** 知道公开网址的人可以进入房间。需要限制访问时，为 Worker 设置可选的 `ACCESS_CODE` Secret。

## 项目文档

| 文档 | 内容 |
| --- | --- |
| [游戏规则](docs/rules.md) | 开局、各阶段、平票、结算与退出 |
| [项目架构](docs/architecture.md) | 模块、持久化、计时与隐私边界 |
| [通信协议](docs/protocol.md) | HTTP 会话、WebSocket 和消息格式 |
| [部署指南](docs/deploy.md) | 免费额度、环境变量、域名和运维 |
| [iPhone 实机验收](docs/iphone-checklist.md) | Safari、主屏幕、键盘和断网场景 |
| [代码审查与测试报告](docs/acceptance.md) | 验证结果、已修复问题和剩余风险 |
| [项目进度](PROJECT_STATUS.md) | 阶段记录与交付状态 |
| [开发规范](AGENTS.md) | 长期维护约定 |
