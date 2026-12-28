# 维护者指南

## 命令

```bash
npm run build     # src/ -> client.js
npm test          # 构建 + node 单元测试 + 渲染/交互 smoke
npm run check     # 版本/清单/文档/词典/文件/构建产物一致性
npm run doctor    # release 检查 + 可检测到的 DSH 版本
npm pack --dry-run
```

没有依赖需要安装；Node 18+ 可运行测试，CI 使用 Node 24。

## 修改源码时

- 纯逻辑放 `src/core/`，不要 require React 或读取 `window`；需要存储或 I/O 时以参数传入。
- 浏览器/DSH 接口只放在 `src/client/`（能力探测、持久化、桥、UI）。视图函数不调用 hooks；hooks 固定在 `src/client/ui/sidebar.js` 顶层。
- 颜色用 DSH 主题 token（`--dsw-*` / `--dsh-sidebar-*`），不要引入 DSH 的 Client UI 包；图标自己画。按钮强调色用 `--dsw-alias-button-primary-fill` / `--dsw-alias-label-primary-foreground`，不要把中性色的 `--dsw-alias-brand-primary` 当按钮背景再配白字。
- 不要手改 `client.js`；改 `src/` 后运行 `npm run build` 并一起提交。
- 客户端产物 `client.js` 重新构建后，DSH 的 `client-hmr` 会在约 500ms 轮询到变化并自动热替换打开的页面，不需要 Ctrl+R（打包 Desktop 没有绑定刷新快捷键）。Host 侧 `src/host/`、入口模块或 `package.json`/`cordis.patch.yml` 的修改不会热更新，需重载插件或重启 DSH。
- 新增新的本地化文案时同时改 `src/client/i18n/en.js` 与 `zh.js`（测试/check 会比对键）。
- 新增事件码只用 `[A-Za-z0-9_.:-]` token（Host 会丢弃含空格/斜杠的码）。
- 不要改动旧的五个 localStorage 键的形状；新状态用新版本化键。
- 不要改 `src/core/version.js` 而不改 `package.json` / `CHANGELOG.md` / `README.md`；`npm run check` 会拦。
- 新增需要权限的操作时，在 `src/client/access.js` 补动作名并纳入对应的 `SESSION_ACTIONS`/`WORKSPACE_ACTIONS`/`GLOBAL_ACTIONS` 订阅集合，同时用 `access.*` 控制入口可见/禁用；保留 Host 的最终裁决。不要为了门控在循环里调用 hooks：按当前可见资源批量订阅 source。
- 客户端组件从 `ctx.get()` 取到的服务对象在 Cordis 中可能是每次新建的 tracing Proxy；不要把它们直接放进 hook 依赖或每次渲染重新构造导致重复写入。需要跨渲染稳定的引用放到 `useRef` 并在首次渲染固定，可观察 store 单独取字段。诊断 setter 对相同值不 emit 也是靠这一约束成立的。
- 原生会话右键菜单依赖 slot prop `useContextMenu`（在 `sidebar.js` 顶层取一次）；空白会话不绑定，工程行不绑定原生 workspace 菜单（一个工程可能聚合多个 Workspace，原生删除/归档只作用于单个 Workspace，会绕过插件清理）。如果 DSH 改变 `getTriggerProps` 的 target 形状，需要核对 `{kind:'session', value:{sessionId, displayTitle}}`。

## DSH 升级流程

1. 读当前 DSH 版本和升级指南（安装版的 `docs/upgrade-guide/README.md`）；起点用 `docs/COMPATIBILITY.md` 里最后验证的版本。
2. 按 `dsh-upgrade-plugin` 的流程判断插件是被拒绝、加载失败还是已经加载但行为变化；不要用版本豁免代替修复。
3. 逐项核对本插件实际使用的接口面：
   - `sidebar.workspaces` slot 仍存在，仍是 root single，priority -1 可占用；
   - `sessions.list`（ids/byId/phase）、`workspaces.list`（items/archivedSessionIds/pinnedSessionIds/state/phase）、`workspaces.environments`；
   - `uiWorkspace` 的 openSession/openWorkspace/startSession/pinSession/unpinSession/archiveSession/unarchiveSession/forkSession/editProject/pickDirectory；
   - `sessions.using`、`sessions.searchStream`、`sessions.binding.session.rename` 返回 `RemoteResult` 的语义；
   - `useSectionScroller`、`useSessionStatus`、`useDocumentPortal`、`useContextMenu` 是否仍作为 slot props 提供，`getTriggerProps` 的目标形状是否仍接受 `{kind:'session', value:{sessionId, displayTitle}}`；
   - `remoteAccess.source(kind, id, action)` 的 kind/id 语义与动作名（见 `src/client/access.js`）是否仍与 DSH Host 授权层一致；`createSession`、`renameWorkspace`、`deleteWorkspace`、`session/rename`、`session/fork`、`workspace/pinSession`、`workspace/unpinSession`、`workspace/archiveSession`、`workspace/unarchiveSession`、`desktopFiles/open`、`directoryPicker/pick`、`workspace/create`、`session/searchStream`；
   - 客户端 `connection.rpc.call` 与 Host `connection.rpc.handle` 的通道/端点契约，以及 `package.json` 的 `dsh.client.inject` 是否仍包含 `@deepseek-ai/dsh-client-connection`、`@deepseek-ai/dsh-api-remote-access` 与 `@deepseek-ai/dsh-client-ui-workspace`；
   - 关联服务键使用 `:`（例如 `remote:desktopFiles`）；旧 `.` 只作过渡回退；
   - 0.4 的 Workspace environment/多目录模型、归档/固定字段、`WorkspaceView.path` 语义。
4. 运行 `npm test`、`npm run check`；用离线 smoke 和 Host 测试验证。
5. 在隔离 profile 中加载插件，按下面清单人工验收；通过后再放宽 `engines.dsh` 并在 `COMPATIBILITY.md` 记录版本、日期、证据。改动客户端源码后确认 `client.js` 新构建被 HMR 自动应用（或重启后加载），不要用 Ctrl+R 作为验收步骤。
6. 若 DSH 新版本真的破坏了接口：优先在 `src/client/capabilities.js` 或对应适配代码里做兼容分支；核心能力缺失时应**不注册 slot**、保留内置侧边栏，而不是渲染空白面板。

`engines.dsh` 是静态门禁；`entry.js` 的运行时自检是第二层（即使某版本安装器没有执行门禁，缺少核心服务/方法时也不会占位）。第三方本地 link 包若未声明 engines，DSH 不会提前拒绝，因此不要依赖它做唯一保护。

## 人工验收清单（发布前）

- 插件在「插件」页可见、已启用；`sidebar.workspaces` 的 occupant 为 `project-scope`（可用 Agent 的 slot 检查）。
- 切换器显示工程/数量；点开可过滤、收藏、添加工程；空状态有添加入口。
- 切换工程打开最近会话；从资源管理器右键打开新工程会跟随。
- 新建会话：标题栏不再有 `+`，只保留底部带文字的「新建会话」；聚合工程（例如通过 `code`/`project-*` 规则合并、没有 primary Workspace 的工程）按钮可用并调用一个真实成员 Workspace；空工程切换会打开/复用空白会话。没有可用工作区时禁用并提示“当前没有可用于新建会话的工作区”，有工作区但无权限时提示“当前权限不允许在这里新建会话”。
- 工程排序：默认第一、收藏在普通前；鼠标手柄直接拖、触屏手柄长按拖、Esc 取消、边缘滚动、撤销、`Alt+↑/↓`。
- 会话排序：固定/普通各自拖、归档/空白/搜索中不可拖；最近/我排的切换与恢复；刷新后顺序保持。
- 添加/编辑文件夹、移除工程后未分组可见、工程归属合并/拆出/恢复自动分类。
- 会话行 `⋯` 菜单：固定、改名（成功与失败提示）、分叉、复制 ID、归到工程、跟随目录、归档/取消归档；搜索标题与正文（有权限时）。
- 原生会话右键：右键会话行（或 `Shift+F10`/菜单键）打开 DSH 原生会话菜单，确认标为已读/未读、重命名、分叉、复制 Session ID、归档/取消归档等原生动作可用；插件自定义菜单先关闭、不重叠。搜索行也可右键。工程行只打开自定义 `⋯` 菜单，不出现原生 workspace 菜单。
- 权限门控：在受限 peer/LiveShare 或可拒绝授权的环境里，核对被拒绝的置顶/归档/重命名/分叉、编辑工程、移除工程、添加工程、打开文件夹、全文搜索入口会隐藏或禁用；新建会话禁用时提示区分“无可用工作区”与“无权限”；权限恢复后入口重新出现。复制 ID、本地标题、排序、工程归属等本地操作仍可用；Host 拒绝时仍要显示错误提示。
- 状态：运行中、等待批准、计划待审、等待回答、完成未读、处理失败。
- 菜单在底边不裁剪（portal）；折叠侧栏/浅色/深色主题/窄宽度正常。
- 数据与诊断：打开面板、复制/下载诊断、导出备份、导入并预览、清除排序、重置；刷新后数据仍在。
- `project_scope_doctor` 工具在页面打开并可经 Connection RPC 上报后，返回 `host.bridge=true`、`client.connected=true`、`stale=false` 与计数；打开页面 2 分钟以上后复查 `ageMs` 应被心跳刷新到约 2 分钟内（`ageMs` 不再单调增加）。关闭页面 5 分钟后应报告 `not_connected`/`stale=true`，不把旧数据当新数据。
- 停用插件恢复内置侧边栏；重新启用插件后排序/收藏数据仍在。

## 发布

1. 更新 `src/core/version.js`、`package.json`、`CHANGELOG.md`、`README.md`（版本、兼容说明）、`COMPATIBILITY.md`。
2. `npm test`、`npm run check`、`npm pack --dry-run`。
3. 本地 release commit 与 tag / push 按本仓库默认约定都应先取得用户明确同意后再执行；不要自动提交、打 tag 或推送。
4. 本地 link 安装时不需要 npm 发布；若之后发布到 npm，`files` 已包含 `client.js`、`index.js`、`src/host`、locale、docs、icon、CHANGELOG、LICENSE，安装期无需构建。

## 明确不做

- 不写 DSH 会话日志、会话事件或工作区存储文件；不扫描磁盘找工程。
- 不让 Host 读写浏览器的 LevelDB/localStorage；客户端只通过诊断桥主动推送脱敏摘要。
- 不默认收集遥测、不上传日志；Host 快照只在进程内存。
- 不引入 MCP server（当前需求用 Host 只读工具 + 诊断导出已覆盖；未来如确有 DSH 外 agent 需求，做独立、默认关闭的薄壳）。
