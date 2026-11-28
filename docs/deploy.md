# Cloudflare 部署

## 开发和打包

```bash
npm install
npm run dev
npm run test
npm run build
npm run deploy:dry-run
```

Wrangler 在本地用 workerd 和 SQLite Durable Object 模拟 Workers。需要在同一局域网中用多台设备联机时，绑定所有本地接口，并用受设备信任的 TLS 证书测试。路径使用自己的证书文件。普通 HTTP 仅用于本机 loopback，实机 PWA 需要 HTTPS。

```bash
npm run dev -- --ip 0.0.0.0 --local-protocol https \
  --https-cert-path ./dev-cert.pem --https-key-path ./dev-key.pem
```

## 免费计划与首次发布

1. 在 Cloudflare 账户的 Workers & Pages 中确认使用 Workers Free。需要 `workers.dev` 时设置账户实际使用的子域名。
2. 执行 `npx wrangler login` 和 `npx wrangler whoami`，确认账户。CI 可由环境注入限定账户和 Worker 部署权限的 `CLOUDFLARE_API_TOKEN` 及真实的 `CLOUDFLARE_ACCOUNT_ID`。
3. 执行 `npm run deploy`。发布时 Wrangler 上传 `dist/client`，并应用 `new_sqlite_classes` 的 `v1` 迁移。
4. 记录 Wrangler 输出的 HTTPS 地址。用不同的浏览器会话验证至少三名玩家、一个旁观者和一台真实 iPhone。

项目配置使用固定绑定 `ROOM`、类名 `GameRoom` 与房间名 `public-room-v1`。后续发布保持这些标识与已应用的迁移。部署过程只需要 Workers、Static Assets 和 SQLite Durable Objects。 [Wrangler 配置](https://developers.cloudflare.com/workers/wrangler/configuration/) · [Durable Object 迁移](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/) · [workers.dev 路由](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)

## 自定义域名

域名需是你控制的活动 Cloudflare Zone。可在该 Worker 的 Settings → Domains & Routes 中添加 Custom Domain。也可在 `wrangler.jsonc` 的 `routes` 数组增加一项，`pattern` 填实际游戏域名，`custom_domain` 设为 `true`。若只使用自定义域名，将 `workers_dev` 改为 `false`。

为游戏域名开启 HTTP 到 HTTPS 的重定向。WebSocket 根据页面协议连接 WSS，Worker 的动态路径也会拒绝非 loopback 的明文请求。Cookie 与安装链接绑定在实际域名下，切换域名时用户需要在新域名重新入场。两个域名可指向同一个固定房间。 [Cloudflare Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

## 变量和可选口令

| 变量 | 默认 | 用途 |
| --- | ---: | --- |
| `MAX_ONLINE` | 32 | 唯一在线会话数，支持 8～64 |
| `MAX_CONNECTIONS` | 64 | 总连接数，至少等于 `MAX_ONLINE`，最多 128，单会话最多 4 个标签页 |
| `MAX_SESSIONS` | 128 | 持久化会话上限，至少等于 `MAX_ONLINE`，最多 512 |
| `ACCESS_CODE` | 未配置 | 全局访问口令，无注册流程 |

默认未启用口令。任何知道公开网址的人都可以进入，网址本身不提供认证。要限制访问，在部署中使用 Secret。可将本地配置写入被 Git 忽略的 `.dev.vars`，格式见 `.dev.vars.example`。

```bash
npx wrangler secret put ACCESS_CODE
```

需要在首次上线就启用口令时，预先准备一个本地的私密 JSON 文件，用 `npm run deploy -- --secrets-file /path/to/private-secrets.json`。通过交互式 Secret 输入或私密文件提供值。口令变更后，已有会话会重新验证并可能需要再次设置昵称。建议在无人对局时变更。 [Cloudflare Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

## 已核实的免费额度

下表为 2026-11-27 查阅 Cloudflare 官方文档时的额度。

| 项目 | Workers Free |
| --- | --- |
| Worker 请求 | 每日 100,000 次 |
| Worker HTTP CPU | 每次 10 毫秒 |
| 直接提供的静态资源请求 | 免费且不限次数 |
| Durable Object 计算请求 | 每日 100,000 次，包含连接、HTTP 请求和 Alarm 调用 |
| Durable Object WebSocket | 入站应用消息按 20 条计 1 次请求。出站消息和 WebSocket 协议级 ping 不计请求。 |
| Durable Object 计费运行时长 | 每日 13,000 GB·秒。符合休眠条件的空闲时间不计运行时长。 |
| SQLite 行读取、行写入 | 每日 500 万行读取、10 万行写入，设定 Alarm 计一行写入 |
| SQLite 存储 | 每账户共 5 GB，每个对象上限 1 GB |

Cloudflare 免费额度耗尽后会拒绝对应操作，日配额按 UTC 零点重置。切换到付费 Workers 后，超额的请求、时长、存储和行读写等会产生费用。自定义域名的域名注册和续费可能另行收费。本项目未开通付费服务。 [Workers 限制](https://developers.cloudflare.com/workers/platform/limits/) · [Durable Object 定价](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [Durable Object 限制](https://developers.cloudflare.com/durable-objects/platform/limits/) · [Static Assets 计费](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)

## 日常维护

- 游戏按截止时间推进。异常时可查看 Workers 和 Durable Object 的请求错误及配额。应用代码不记录词语、会话 Cookie 或聊天正文。
- 大厅、讨论与旁观频道各保留最近 100 条。房间连续 24 小时无人连接后清理临时记录。会话有独立过期时间，固定入口保持可用。
- 更新部署尽量避开活跃对局。已安装客户端会提示更新，新版本由玩家在安全阶段启用，页面下次打开时加载新外壳。
- 生产部署未执行。工作区 Wrangler 当前未获 Cloudflare 账户授权。
