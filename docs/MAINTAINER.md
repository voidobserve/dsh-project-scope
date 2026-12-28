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
- 新增新的本地化文案时同时改 `src/client/i18n/en.js` 与 `zh.js`（测试/check 会比对键）。
- 新增事件码只用 `[A-Za-z0-9_.:-]` token（Host 会丢弃含空格/斜杠的码）。
- 不要改动旧的五个 localStorage 键的形状；新状态用新版本化键。
- 不要改 `src/core/version.js` 而不改 `package.json` / `CHANGELOG.md` / `README.md`；`npm run check` 会拦。

## DSH 升级流程

1. 读当前 DSH 版本和升级指南（安装版的 `docs/upgrade-guide/README.md`）；起点用 `docs/COMPATIBILITY.md` 里最后验证的版本。
2. 按 `dsh-upgrade-plugin` 的流程判断插件是被拒绝、加载失败还是已经加载但行为变化；不要用版本豁免代替修复。
3. 逐项核对本插件实际使用的接口面：
   - `sidebar.workspaces` slot 仍存在，仍是 root single，priority -1 可占用；
   - `sessions.list`（ids/byId/phase）、`workspaces.list`（items/archivedSessionIds/pinnedSessionIds/state/phase）、`workspaces.environments`；
   - `uiWorkspace` 的 openSession/openWorkspace/startSession/pinSession/unpinSession/archiveSession/unarchiveSession/forkSession/editProject/pickDirectory；
   - `sessions.using`、`sessions.searchStream`、`sessions.binding.session.rename` 返回 `RemoteResult` 的语义；
   - `useSectionScroller`、`useSessionStatus`、`useDocumentPortal` 是否仍作为 slot props 提供；
   - 客户端 `connection.rpc.call` 与 Host `connection.rpc.handle` 的通道/端点契约，以及 `package.json` 的 `dsh.client.inject` 是否仍包含 `@deepseek-ai/dsh-client-connection`；
   - 关联服务键使用 `:`（例如 `remote:desktopFiles`）；旧 `.` 只作过渡回退；
   - 0.4 的 Workspace environment/多目录模型、归档/固定字段、`WorkspaceView.path` 语义。
4. 运行 `npm test`、`npm run check`；用离线 smoke 和 Host 测试验证。
5. 在隔离 profile 中加载插件，按下面清单人工验收；通过后再放宽 `engines.dsh` 并在 `COMPATIBILITY.md` 记录版本、日期、证据。
6. 若 DSH 新版本真的破坏了接口：优先在 `src/client/capabilities.js` 或对应适配代码里做兼容分支；核心能力缺失时应**不注册 slot**、保留内置侧边栏，而不是渲染空白面板。

`engines.dsh` 是静态门禁；`entry.js` 的运行时自检是第二层（即使某版本安装器没有执行门禁，缺少核心服务/方法时也不会占位）。第三方本地 link 包若未声明 engines，DSH 不会提前拒绝，因此不要依赖它做唯一保护。

## 人工验收清单（发布前）

- 插件在「插件」页可见、已启用；`sidebar.workspaces` 的 occupant 为 `project-scope`（可用 Agent 的 slot 检查）。
- 切换器显示工程/数量；点开可过滤、收藏、添加工程；空状态有添加入口。
- 切换工程打开最近会话；从资源管理器右键打开新工程会跟随；新会话按钮可用。
- 工程排序：默认第一、收藏在普通前；鼠标手柄直接拖、触屏手柄长按拖、Esc 取消、边缘滚动、撤销、`Alt+↑/↓`。
- 会话排序：固定/普通各自拖、归档/空白/搜索中不可拖；最近/我排的切换与恢复；刷新后顺序保持。
- 添加/编辑文件夹、移除工程后未分组可见、工程归属合并/拆出/恢复自动分类。
- 会话行菜单：固定、改名（成功与失败提示）、分叉、复制 ID、归到工程、跟随目录、归档/取消归档；搜索标题与正文。
- 状态：运行中、等待批准、计划待审、等待回答、完成未读、处理失败。
- 菜单在底边不裁剪（portal）；折叠侧栏/浅色/深色主题/窄宽度正常。
- 数据与诊断：打开面板、复制/下载诊断、导出备份、导入并预览、清除排序、重置；刷新后数据仍在。
- `project_scope_doctor` 工具在页面打开并可经 Connection RPC 上报后，返回 `host.bridge=true`、`client.connected=true` 与计数；页面关闭/刷新中应报告未连接而不是把旧数据当新数据。
- 停用插件恢复内置侧边栏；重新启用插件后排序/收藏数据仍在。

## 发布

1. 更新 `src/core/version.js`、`package.json`、`CHANGELOG.md`、`README.md`（版本、兼容说明）、`COMPATIBILITY.md`。
2. `npm test`、`npm run check`、`npm pack --dry-run`。
3. 提交 release commit；用户明确同意后再打 tag / 推送（本仓库的默认流程不自动执行）。
4. 本地 link 安装时不需要 npm 发布；若之后发布到 npm，`files` 已包含 `client.js`、`index.js`、`src/host`、locale、docs、icon、CHANGELOG、LICENSE，安装期无需构建。

## 明确不做

- 不写 DSH 会话日志、会话事件或工作区存储文件；不扫描磁盘找工程。
- 不让 Host 读写浏览器的 LevelDB/localStorage；客户端只通过诊断桥主动推送脱敏摘要。
- 不默认收集遥测、不上传日志；Host 快照只在进程内存。
- 不引入 MCP server（当前需求用 Host 只读工具 + 诊断导出已覆盖；未来如确有 DSH 外 agent 需求，做独立、默认关闭的薄壳）。
