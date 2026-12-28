# 诊断、备份与 AI 工具

## 客户端诊断

运行时诊断是一个内存环形缓冲（最多 100 条），记录 `{t, level, code}`，**只记录稳定错误码**，不记录原始消息、路径、工程名、会话标题或 ID。常见码：

- `apply.started`、`slot.registered`、`slot.register_failed`、`capabilities.missing`、`render.failed`
- `action.open_failed`、`action.open_workspace_failed`、`action.pin_failed`、`action.archive_failed`、`action.unarchive_failed`、`action.fork_failed`、`action.rename_failed`、`action.copy_failed`
- `action.add_project_failed`、`action.edit_project_failed`、`action.remove_failed`、`action.reveal_failed`、`action.import_failed`、`action.export_backup_failed`、`action.reset_failed`
- `storage.parse_failed`、`storage.recovery_failed`、`storage.write_failed`、`storage.unavailable`、`search.failed`、`backup.invalid`
- `bridge.info_ok`、`bridge.info_failed`、`bridge.connected`、`bridge.rpc_missing`、`bridge.push_failed_*`（`push_failed_` 后的后缀是稳定原因 token，例如 `forbidden`、`unknown`）

`diagnostics.report()` 生成：

```json
{
  "schema": "dsh-project-scope/diagnostics@1",
  "generatedAt": "ISO-8601",
  "plugin": { "version": "0.9.0" },
  "dsh": { "version": "0.4.0-rc.1", "enginesDsh": "^0.4.0-rc.1" },
  "client": {
    "applyStarted": true,
    "slotRegistered": true,
    "mounted": true,
    "capabilities": {
      "search": true, "addProject": true, "editProject": true,
      "revealFolder": true, "accessHooks": true, "statusHook": true, "portal": true
    }
  },
  "storage": {
    "available": true,
    "counts": { "favorites": 0, "rules": 0, "titles": 0, "sessionRules": 0, "projectOrder": 0, "sessionOrders": 0 },
    "issues": 0
  },
  "issues": [ { "code": "action.rename_failed", "level": "warn", "count": 1, "lastAt": "ISO-8601" } ],
  "recent": [ { "t": "ISO-8601", "level": "info", "code": "slot.registered" } ]
}
```

诊断快照**不含**绝对路径、UNC 路径、工程名、会话标题、会话 ID、用户名、正文、剪贴板、凭据。`capabilities.accessHooks` 表示检测到了 DSH 的权限 hooks；0.9.0 起界面实际操作通过 `remoteAccess.source(kind, id, action)` 逐项读取授权并在权限变化时重新渲染。`remoteAccess` 服务缺失时保持控件可用（由 Host 最终裁决），读取某个 source 抛错时按拒绝显示。

在 UI 里可复制摘要或下载 JSON。它只保存在你点击保存的位置，不会自动上传。

## Host 桥

- 传输：DSH Connection RPC 通道 `/project-scope`（与内置 Timeline 相同的鉴权/同源保护）。插件**不注册**自定义 HTTP 路由，也不使用自定义请求头或 CORS 例外。
- 客户端用 `ctx.get('connection').rpc.call('/project-scope', ...)` 调用；Host 用 `ctx.connection.rpc.handle('/project-scope', ...)` 注册（需要 `connection` 与 `webServer` 服务）。两个服务缺失时不注册桥，但侧边栏仍可用。
- `info` → `{ pluginVersion, dshVersion, enginesDsh, bridge: "ready" }`。
- `snapshot` → 诊断快照；成功返回 `{ ok: true, receivedAt }`。只接受 owner Peer；非 owner 返回 `project-scope/forbidden`，未知端点返回 `project-scope/unknown-endpoint`，清洗失败返回 `project-scope/invalid-snapshot`，请求已取消返回 `project-scope/aborted`。任何失败都不改变上一份快照。
- 尺寸与内容由 Host 白名单清洗约束：事件码必须匹配 `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$`，整棵树最多 4096 个值、字符串最多 512 字符，`issues` 最多 20 条、`recent` 最多 30 条；超限/非法载荷拒绝，超长 `issues`/`recent` 截断，越界/非法条目丢弃。`state.latest` 仅保存在进程内存，不写盘、不写 session、不上传。
- 客户端在页面加载、诊断变化后约 300ms 防抖推送，并每 2 分钟发送一次心跳重推，避免页面长时间无变化时快照超过 5 分钟过期。相同的能力/存储/生命周期值不会重复触发推送（store 对相同值不 emit，组件也固定 DSH 服务引用，避免 Cordis 每次 `ctx.get()` 返回的新 Proxy 反复触发 effect）。推送结果码未变化时不重复记录 `bridge.connected`/`bridge.push_failed_*`，因此心跳续期通常不会新增事件条数。桥不可用、未登录或被拒绝时界面不阻塞；诊断面板会记录 `bridge.rpc_missing`、`bridge.info_failed` 或 `bridge.push_failed_*` 稳定码，能用“最近事件”定位是服务/鉴权/端点还是传输问题。

## `project_scope_doctor` 工具

Host 侧在 `tools` 服务存在时注册只读工具（raw ToolDefinition，不引入 DSH 开发依赖）。参数只有可选的 `includeRecent`（默认 `true`；`false` 时结果里省略 `recent`）。

返回紧凑 JSON 字符串，字段：

```text
status          ok | degraded | not_connected | incompatible
plugin          { version }
dsh             { version, enginesDsh, supported }
host            { tools, bridge }
client          { connected, mounted, ageMs, stale, capabilities, slotRegistered, applyStarted }
storage         { available, counts, issues }
issues          [ ...清洗后的客户端 issues... ]
recent          [ ...仅在 includeRecent=true 时... ]
```

- `not_connected`：没有快照或快照超过 5 分钟。超时快照仍会附带 `stale:true`、`ageMs`，但 `client.connected=false`，不会把旧快照说成实时。正常打开的页面有两个续期来源：页面启动/诊断变化时约 300ms 防抖推送，以及每 2 分钟一次的心跳。
- `incompatible`：能解析 DSH 版本且不属于 0.4.x；无法读取版本时 `dsh.supported=null`，不会误判。
- `degraded`：客户端已连接但 `mounted !== true`、有 issues、或 storage.issues > 0。
- 工具不返回路径、工程名、会话标题/ID，也不会修改用户数据。需要详细数据时让用户从 UI 导出备份/诊断。

## 备份与导入

备份格式：`dsh-project-scope/backup@1`，含 `exportedAt`、`pluginVersion` 和 `data`：

```json
{
  "schema": "dsh-project-scope/backup@1",
  "exportedAt": "ISO-8601",
  "pluginVersion": "0.9.0",
  "data": {
    "selectedWorkspace": "<key or null>",
    "favorites": [{ "key": "…", "at": 0 }],
    "projectRules": { "<lowercased path>": "<project root>" },
    "projectTitles": { "<project key>": "<name>" },
    "sessionRules": { "<session id>": "<project root>" },
    "order": { "version": 1, "project": { "mode": "recent", "ids": [] }, "sessions": {} }
  }
}
```

导入规则：

- 最大 2,000,000 字符；必须是合法 JSON、schema 正确、字段类型/数组/映射正确；拒绝危险键、非法模式、非法版本、超量数据。
- 导入前显示各类条目数量与替换提示；确认后才写入。写失败会报告；不会自动删除多余旧键。
- 备份包含真实路径/名称/会话 ID，是敏感文件；请与脱敏诊断分开保存。

## 损坏恢复

- 启动读取时，任何键解析失败或结构不符：把原始字符串写到 `<key>:recovery`（每个键一个，覆盖前一次），记录 `storage.parse_failed`，本次使用默认值。
- 如果连恢复副本都写不进去，该键记为 blocked，之后的保存对该键返回 `storage.blocked`，避免覆盖原值；UI 会提示保存失败。
- 「重置插件设置」会删除所有插件键及 recovery 键；需要保留原值请先复制/导出。诊断 JSON 不含 recovery 原文，只有问题计数。

## 为什么没有 MCP 和持久化日志

- 浏览器 `localStorage` 的数据，Host 侧的 MCP 也读不到；做 MCP 仍要先做同样的浏览器→Host 桥，并给用户增加第二个进程/安装/鉴权面。当前 Host 只读工具 + 诊断导出已覆盖 DSH 内 AI 的主要需求。
- 没有持久日志：用户数据与日志同放 localStorage 会共享配额/被清风险；运行日志默认不落盘。排查靠内存事件 + 当前快照 + UI 导出；后续若确有跨刷新需求，可做显式开启、有界且脱敏的 JSONL，而不是默认收集。
