# 通信协议

## 会话 HTTP

| 请求 | 正常响应 | 用途 |
| --- | --- | --- |
| `GET /api/session` | `{ session, passwordRequired }` | 检查及恢复当前会话。无有效会话时 `session` 为 `null`。 |
| `POST /api/session` | `{ session, passwordRequired }` 与会话 Cookie | 传入 `{ nickname, password? }`。使用同源 JSON。 |
| `GET /api/socket` | WebSocket 101 | 使用同源 `Origin` 与已有 Cookie。 |

公开会话信息为 `{ id, nickname }`。服务端生成独立的玩家 UUID 与 256 位随机凭证，仅在响应 Cookie 中发出凭证，存储 SHA-256 摘要。生产 Cookie 使用 `__Host-`、`Secure`、`HttpOnly`、`SameSite=Strict` 和 `Path=/`。HTTP localhost 使用单独的 Cookie 名称。会话默认 30 天，恢复请求发现不足 7 天时续期。短时断线仍保留昵称，较早离线的会话遇到昵称被占用时可用新昵称重新入场。

API 返回 `Cache-Control: no-store`。失败 JSON 为 `{ code }`。常见状态码为 400 格式错误、401 无有效会话、403 来源或口令错误、409 昵称冲突和 429 超出配额或速率。

## WebSocket

游戏动作发送 UTF-8 JSON，单条最多 4096 字节。协议值以 [源类型](../src/shared/protocol.ts) 为准。

```json
{
  "type": "action",
  "id": "d2db31ba-6e58-42cb-a991-a283c90149c3",
  "gameId": null,
  "round": 0,
  "version": 1,
  "action": { "kind": "ready", "value": true }
}
```

请求 UUID 用于去重。服务端按会话保存最近 96 个已接受的请求，在状态与去重凭据落盘后才确认。客户端在 12 秒的等待窗口内允许重连后重放未确认请求。投票与正式描述还有独立的服务端状态约束。

客户端复制当前快照的 `gameId`、`round`、`version`。大厅及开局倒计时使用 `null` 与 `0`。阶段或发言者变化时操作版本递增。不同玩家可以在同一版本内并发准备、确认或投票。旧上下文会被拒绝并收到最新快照。快照的 `revision` 随公开状态和玩家状态变化递增。

| 动作 | 内容 | 校验 |
| --- | --- | --- |
| `join` / `leave` | 无 | 大厅席位与参与状态 |
| `ready` | `value` 布尔值 | 在线参赛且处于大厅或倒计时 |
| `rename` | `nickname` | 可修改、昵称格式及占用 |
| `seen` / `endDiscussion` | 无 | 存活并处于对应的阶段 |
| `describe` | `text` | 当前发言者、字形长度及秘密词检测 |
| `vote` | `target` 玩家 UUID | 合法目标，当前轮次一次 |
| `chat` | `text` | 由服务端派生频道，最多 200 可见字符及速率限制 |
| `forfeit` | `confirm: true` | 当前参赛玩家 |
| `reset` | 无 | 已进入结算状态 |

另外支持 `{"type":"sync"}`、`{"type":"previousResult"}` 和固定格式的 `{"type":"ping"}`。前台探测的 ping 由休眠 API 用 pong 应答。前台恢复时请求同步或重开连接。

## 服务端事件

| 类型 | 内容 |
| --- | --- |
| `snapshot` | `state` 为当前连接的授权视图。首次连接、主动同步或频道切换时带该频道的 `history`。 |
| `chat` | 一条独立消息。由服务端生成消息 ID，发送给当前有权接收的连接。 |
| `ack` | 对动作请求返回 `id`、`ok`，失败时再附错误码。 |
| `error` | 无法绑定动作或会话失效时返回 `code`。 |
| `previousResult` | 大厅中返回上一局公开结算，否则返回空值。 |
| `pong` | 连接探测响应。 |

`deadline` 和 `serverTime` 是毫秒时间戳。客户端用本地单调时钟估算展示用秒数，服务端的截止时间负责裁决。身份、当前选票对象和其他玩家的词语永远不会进入未授权连接的快照。
