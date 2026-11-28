# 架构

浏览器请求同源静态资源。Worker Static Assets 直接提供应用外壳，Worker 将同源 API 和 WebSocket 请求交给固定名称为 `public-room-v1` 的 Durable Object。房间没有创建、销毁或选址流程。前端使用 CSS 变量和媒体查询实现主题、响应式布局和无障碍偏好。

```mermaid
flowchart LR
  U["Safari / 主屏幕 PWA / 其他浏览器"]
  A["Worker Static Assets"]
  W["Cloudflare Worker"]
  R["唯一 Durable Object"]
  S["SQLite-backed Storage"]
  U -->|"应用外壳"| A
  U -->|"会话 HTTP / WSS"| W --> R --> S
```

| 模块 | 职责 |
| --- | --- |
| `src/game` | 纯 TypeScript 状态机、计分、时间推进、角色可见性 |
| `src/shared` | 协议类型、错误码、多字形文本校验 |
| `src/server` | 连接、认证、存储、闹钟、聊天转发 |
| `src/client` | React 界面、连接恢复、倒计时、PWA |
| `src/word-bank` | 仅由 Worker 导入的词库 |

## 状态和时间

- 房间按事件顺序处理操作。游戏、会话以及有限聊天记录在有变化时持久化。存储使用对象自身 SQLite 上的键值方法。游戏变更、请求凭据和必要的闹钟设置在同一批写入中提交，落盘后才发送确认。
- 游戏 ID、轮次和操作窗口版本由服务端核对。窗口版本在阶段或发言人变化时递增。处在同一窗口的玩家可以同时确认、讨论或投票。
- 同一个 Durable Object Alarm 指向最早到期的任务。浏览器根据服务端传入的绝对截止时间显示倒计时。任何游戏操作之前都先处理已到期的状态。
- WebSocket 使用 Hibernation API 和连接附件。同一会话的多个标签页共享身份及提交限制。可见页面发送保活探测，由休眠 API 直接应答。
- 对每个会话生成单独的数据投影。正式描述和已公布的投票是公开数据。旁观聊天、讨论聊天及大厅聊天分别授权。聊天发送独立事件。
- 浏览器仅保存昵称和主题偏好，登录凭证由 Cookie 管理。Service Worker 缓存清单由 Vite 生成。构建会检查输出模块，阻止游戏核心、后端和词库进入静态资源。

## 平台核实

2026-11-27 查阅 Cloudflare 官方文档。免费计划支持 SQLite Durable Objects、休眠式 WebSocket、Alarms 和 Workers Static Assets。项目采用仍受支持的 Wrangler `new_sqlite_classes` 迁移格式，绑定名和迁移标签需跨版本保留。 [SQLite Storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) · [Durable Object migrations](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/) · [WebSocket Hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) · [Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) · [Static Assets](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/)

经典玩法参考已公开的游戏说明中的轮流描述与匿名投票。本应用规则以需求中的人数、阵营、平票和胜负条件为准。 [快手游戏规则](https://sogame.kuaishou.com/about/undercover) · [4399 游戏规则](https://news.4399.com/gonglue/sswdi/xinde/m/351625.html)
