# 诊断、备份与 AI 工具

## 客户端诊断

运行时诊断是一个内存环形缓冲（最多 100 条），记录 `{t, level, code}`，**只记录稳定错误码**，不记录原始消息、路径、工程名、会话标题或 ID。常见码：

- `apply.started`、`slot.registered`、`slot.register_failed`、`capabilities.missing`、`render.failed`
- `action.open_failed`、`action.open_workspace_failed`、`action.pin_failed`、`action.archive_failed`、`action.unarchive_failed`、`action.fork_failed`、`action.rename_failed`、`action.copy_failed`
- `action.add_project_failed`、`action.edit_project_failed`、`action.remove_failed`、`action.reveal_failed`、`action.import_failed`、`action.export_backup_failed`、`action.reset_failed`
- `storage.parse_failed`、`storage.recovery_failed`、`storage.write_failed`、`storage.unavailable`、`search.failed`、`backup.invalid`

`diagnostics.report()` 生成：

```json
{
  "schema": "dsh-project-scope/diagnostics@1",
  "generatedAt": "ISO-8601",
  "plugin": { "version": "0.8.0" },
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

诊断快照**不含**绝对路径、UNC 路径、工程名、会话标题、会话 ID、用户名、正文、剪贴板、凭据。`capabilities.accessHooks` 仅表示检测到 hook，不代表所有操作已做权限门控（见限制）。

在 UI 里可复制摘要或下载 JSON。它只保存在你点击保存的位置，不会自动上传。

## Host 桥

- 路由：`/api/plugins/dsh-project-scope/bridge`（exact；默认需要 DSH 鉴权）。
- 必需请求头：`x-dsh-project-scope: 1`；缺失/错误返回 403。没有 CORS 支持，不处理浏览器预检。
- `GET` → `{ pluginVersion, dshVersion, enginesDsh, bridge: "ready" }`。
- `POST` → JSON 诊断快照，≤ 64 KiB；成功返回 `{ ok: true, receivedAt }`。413/400/403/405 错误不改变上一份快照。
- Host 只做结构化白名单清洗：事件码必须匹配 `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$`，`issues` 最多 20 条、`recent` 最多 30 条，字符串超长截断，越界/非法条目丢弃；`state.latest` 仅保存在进程内存，不写盘、不写 session、不上传。
- 客户端在页面加载、诊断变化后约 300ms 节流推送；桥不可用或未登录时静默降级，不影响侧边栏。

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

- `not_connected`：没有快照或快照超过 5 分钟。超时快照仍会附带 `stale:true`、`ageMs`，但 `client.connected=false`，不会把旧快照说成实时。
- `incompatible`：能解析 DSH 版本且不属于 0.4.x；无法读取版本时 `dsh.supported=null`，不会误判。
- `degraded`：客户端已连接但 `mounted !== true`、有 issues、或 storage.issues > 0。
- 工具不返回路径、工程名、会话标题/ID，也不会修改用户数据。需要详细数据时让用户从 UI 导出备份/诊断。

## 备份与导入

备份格式：`dsh-project-scope/backup@1`，含 `exportedAt`、`pluginVersion` 和 `data`：

```json
{
  "schema": "dsh-project-scope/backup@1",
  "exportedAt": "ISO-8601",
  "pluginVersion": "0.8.0",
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
