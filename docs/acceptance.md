# 最终代码审查与测试报告

验收日期为 2026-11-27。已通过本地生产构建、Worker 打包和多人功能验证。Cloudflare 生产环境与真实 iPhone 实机仍待验证。

## 自动化和运行时结果

| 命令或场景 | 结果 |
| --- | --- |
| `npm test` | 33 项通过，包含 23 项核心及文本测试、10 项 Miniflare 运行时测试。 |
| `npm run test:e2e` | 10 项通过，桌面 Chromium 和 iPhone 视口 WebKit 各 5 项。 |
| `npm run build` | TypeScript 严格检查及 Vite 生产构建通过。 |
| `npm run deploy:dry-run` | Wrangler 4.169.0 完成打包，解析 13 个静态文件，识别 SQLite Durable Object 和三个配额变量。 |
| `npm run dev` 本地烟雾测试 | 使用实际 Worker 入口和 Wrangler。验证首页、CSP、Manifest、会话、四条 WebSocket、生产默认的 5 秒自动开局、逐人可见词语。访问源词库路径返回 404。 |
| `npm run check:words` | 1,160 组词对通过结构与反向去重检查，覆盖 10 个分类。 |
| `npm audit` | 本次查询报告 0 项已知漏洞。 |

运行环境为 Linux、Node.js 24.22.3。WebKit 使用 Linux 浏览器包和解压到临时目录的缺失依赖。Wrangler 使用执行器可写的配置目录。本地 WebKit 与 Chromium 的键盘测试模拟 visual viewport 尺寸，不覆盖 iOS 系统键盘实物行为。

## 覆盖场景

| 领域 | 已验证场景 | 证据 |
| --- | --- | --- |
| 核心玩法 | 3～8 人全部配置，两种阵营的正常胜利，随机身份和发言顺序，3 人开局不会结束，各阶段和强制超时 | [核心测试](../tests/unit/game.test.ts) |
| 开局和身份 | 昵称归一化及重复检查，参与和旁观切换，八席位限制，全员准备，取消倒计时，迟到者只可旁观 | [核心测试](../tests/unit/game.test.ts) · [浏览器对局](../tests/e2e/experience.spec.ts) |
| 描述与投票 | 非发言人拒绝，完整词拦截，讨论权限，禁止自投及重复投票，平票复投、无合法票、全员弃票、三轮未淘汰，出局及身份揭晓 | [核心测试](../tests/unit/game.test.ts) · [文本测试](../tests/unit/words.test.ts) |
| 退出和恢复 | 二次确认退出，120 秒预留，冷重启和休眠附件、已投票状态、描述和词语恢复，页面刷新，模拟网络断开和上线，空房清理 | [运行时测试](../tests/integration/transport.test.ts) · [浏览器对局](../tests/e2e/experience.spec.ts) · [PWA 测试](../tests/e2e/pwa.spec.ts) |
| 权限与隐私 | Origin 和 Cookie，拒绝伪造玩家 ID、重复及过期请求，秘密投影、旁观与讨论隔离、恶意 HTML 显示为文字、超长和无效 WS 请求 | [运行时测试](../tests/integration/transport.test.ts) · [浏览器对局](../tests/e2e/experience.spec.ts) |
| PWA | Manifest、安装指引、图标、主题、缓存白名单、离线外壳、对局中更新等待、结算后替换旧缓存且无刷新 | [PWA 测试](../tests/e2e/pwa.spec.ts) · [浏览器对局](../tests/e2e/experience.spec.ts) |
| 使用规模 | 同一房间建立 8 个参赛与 24 个旁观会话，完成准备和首轮描述，在观众间转发聊天，拒绝第 33 个在线会话 | [运行时测试](../tests/integration/transport.test.ts) |

浏览器尺寸测试覆盖 320×568、375×667、390×844、430×932。实机锁屏、蜂窝网络切换、刘海安全区、安装流程和系统键盘记录留在独立清单。 [iPhone 实机验收](iphone-checklist.md)

客户端 JavaScript 为 84.85 kB gzip，CSS 为 5.64 kB gzip。Worker dry-run 输出 28.08 KiB gzip。上述是本次构建的实际产物体积。本地并发场景用于验证容量与隔离，不作为生产延迟测量。

## 已确认并修复的问题

| 问题 | 修复与验证 |
| --- | --- |
| Worker 入口曾导出一个字符串常量，Wrangler 本地 workerd 因入口类型错误无法启动。测试包装入口只转发运行对象，因而未发现。 | 固定房间名保持模块私有。直接加载生产入口的集成测试及 Wrangler 烟雾测试均通过。 [Worker 入口](../src/server/index.ts) |
| 玩家在投票阶段离场并触发胜负时，原流程未把当轮已确认票纳入最终记录。 | 记录被中断的投票，保留仍有效的票，离场选票按弃票处理。添加退出、复投候选人离场和淘汰计数测试。 [投票逻辑](../src/game/rules.ts) |
| 聊天消息使用请求 ID，两个不同会话可以让客户端收到同 ID 的合法消息。 | 为每条聊天记录独立生成服务端 ID，请求 ID 继续用于会话内去重。新增跨会话同请求 ID 测试。 [消息处理](../src/server/room-object.ts) |
| 在线会话过期后先删成员，会丢失房间由有人变为空房的时间。启用口令时，共用网络的成功入场也消耗失败口令额度。 | 先同步连接再清理失效会话，保留空房时间。密码猜测桶只累计失败尝试。 [会话及存在状态](../src/server/room-object.ts) |

## 潜在风险

- Cloudflare 对游戏时间的实际调度和移动网络半开连接取决于生产运行时。宽限从服务端观察到断开开始，iOS 的锁屏和切网表现需实机确认。 [服务端时限](../src/game/room.ts) · [连接恢复](../src/client/connection.ts)
- 跨版本部署会由运行时重建 Durable Object。已验证本地休眠与冷重启，真实生产滚动部署期间的连接恢复仍待上线验证。 [持久化](../src/server/store.ts)
- 词语规范化覆盖兼容字符、大小写、空白及标点。谐音、改写和主动泄露仍需朋友之间遵守规则。 [词语校验](../src/shared/text.ts)

## 普通优化建议

- 以部署后的配额指标决定是否调整在线人数。当前每条聊天单发事件，每次游戏变更发送授权快照，已覆盖 32 个并发会话的本地场景。 [房间同步](../src/server/room-object.ts)
- 若后续维护出现大规模词库编辑，继续用语义审阅检查相似性和区分度。当前脚本已覆盖字符、重叠、数量和反向重复。 [词库检查](../scripts/check-words.mjs)
