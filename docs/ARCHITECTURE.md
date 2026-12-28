# 架构

## 目标与边界

这个插件只接管 `sidebar.workspaces` 这一块 root-scoped `single` slot，用自绘 React 面板替换内置工作区浏览器。它不替换 DSH 根应用，不写磁盘上的工作区/会话数据，也不修改 DSH 原生 store。停用插件后同一个 slot 的内置候选重新生效。

因为接管整块浏览区，DSH 原生新增的能力不会自动出现在这里；每次 DSH 升级都要按 `docs/MAINTAINER.md` 的清单核对我们实际使用的接口面。

```text
                 ┌──────────────────────────────┐
                 │ src/client/ui/sidebar.js      │
                 │ state + handlers + layout     │
                 └───────┬───────────────┬──────┘
        view functions   │               │   drag controller
     header/sessions/    │               │   (Pointer Events)
     assignment/diag     ▼               ▼
                 ┌──────────────────────────────┐
                 │ src/core/                     │
                 │ paths, grouping, ordering,    │
                 │ status, storage, diagnostics, │
                 │ search, drag geometry         │
                 └───────▲───────────────┬──────┘
                         │               │
                 ┌───────┴───────┐   ┌───▼──────────────┐
                 │ adapters:     │   │ Host half         │
                 │ capabilities, │   │ src/host:          │
                 │ persistence,  │   │ bridge + tool      │
                 │ bridge, DSH   │   │ (read-only)        │
                 │ services      │   └────────────────────┘
                 └───────────────┘
```

## 客户端模块

| 文件 | 职责 |
| --- | --- |
| `src/client/entry.js` | 导出 `inject`/`apply`；创建诊断 store；检查核心服务/方法；注册 locale 与 slot；缺少必要能力时不占 slot，保留内置侧边栏 |
| `src/client/capabilities.js` | 核心服务/方法探测、可选能力判定（搜索、添加工程、文件夹编辑、桌面文件、hooks） |
| `src/client/access.js` | 将插件操作映射为 DSH 权限动作名，读取 `remoteAccess.source(kind,id,action)`，并枚举当前视图需要订阅的授权项；service 缺失 fail-open，source 抛错 fail-closed |
| `src/client/persistence.js` | 包装 `core/storage`，记录损坏/写入问题；旧五个键保持原名原格式 |
| `src/client/bridge.js` | 通过 `connection.rpc.call` 走 DSH Connection RPC：读取 Host 信息、推送脱敏快照；失败只记录稳定错误码，不影响界面 |
| `src/client/drag.js` | 通用 Pointer Events 拖拽控制器：鼠标阈值、触屏/触控笔长按、按区过滤落点、边缘自动滚动、Esc/失焦取消、点击抑制 |
| `src/client/ui/sidebar.js` | 所有 hooks、状态、派生和操作；把状态/处理函数包装成视图上下文 `c` |
| `src/client/ui/header.js` | 顶部切换器、工程下拉、工程 `⋯` 菜单 |
| `src/client/ui/sessions.js` | 工具栏、搜索/普通会话列表、行菜单 |
| `src/client/ui/assignment.js` | 工程归属、合并、会话归到工程面板 |
| `src/client/ui/diagnostics.js` | 数据与诊断面板 |
| `src/client/ui/portal.js` | 复用 DSH 的 `useDocumentPortal`；没有该 hook 时内联回退 |
| `src/client/styles.css` | 以 `.psx-` 前缀隔离的样式，颜色用 DSH 主题 token；构建时作为文本模块打包 |

视图函数不调用 hooks；hooks 全部在 `sidebar.js` 顶层按固定顺序调用。这样视图可以拆文件，同时保持 React 规则和离线 smoke 的可测试性。`useSectionScroller`/`useSessionStatus`/`useContextMenu` 是可选 props，`useDocumentPortal` 只在子组件 `DocumentPortalLayer` 中调用；`useAccessSubscription` 在 `sidebar.js` 顶层订阅权限源，授权变化时触发重渲染。

## 数据与服务

- Slot/CSS：`sidebar.workspaces` register 选项 `priority:-1`；useSectionScroller 绑定列表滚动；菜单在真实 DSH 中 portal 到 document body 并固定定位，测试/无 portal 时回退 inline。
- 核心服务（硬依赖）：`sessions.list`、`workspaces.list`、`uiWorkspace.openSession/openWorkspace/pinSession/unpinSession/archiveSession/unarchiveSession/forkSession`；`slots`、`locale`、诊断桥使用的 `connection` 与权限读取使用的 `remoteAccess` 一起写进 `client.js` 的 `inject`。`package.json` 的 `dsh.client.inject` 同时声明 `@deepseek-ai/dsh-client-connection`、`@deepseek-ai/dsh-api-remote-access` 与 `@deepseek-ai/dsh-client-ui-workspace`，保证连接服务、权限服务与要接管的 UI 先加载。
- 可选能力：`sessions.searchStream`、`sessions.using`（改名）、`workspaces.environments`（多文件夹展示）、`workspaces.create/delete`、`uiWorkspace.pickDirectory/editProject/startSession`、`remote:desktopFiles`（旧 `remote.desktopFiles` 作为兼容回退）。
- `workspaces.environments` 只是可观察源，不进入 `WorkspaceSnapshot`；`workspaceRows` 把 `defaultEnvironmentId` 对应的目录列表映射到成员。
- 权限门控：`access.js` 把操作映射为 DSH 动作名（会话 `session/rename`、`session/fork`，工作区 `workspace/pinSession`、`workspace/unpinSession`、`workspace/archiveSession`、`workspace/unarchiveSession`、`workspace/rename`、`workspace/delete`、`session/create`，全局 `desktopFiles/open`、`directoryPicker/pick`、`workspace/create`、`session/searchStream`）。`collectPermissionSpecs` 根据当前工程的所有成员工作区和当前会话生成待查询项，`useAccessSubscription` 调用 `remoteAccess.source(kind,id,action).subscribe`，授权变化后重渲染。`remoteAccess` 缺失时读取返回允许（Host 仍最终裁决），source 抛错时返回拒绝；被拒绝的操作隐藏或禁用（新建会话保留按钮并禁用，配准确提示）。
- 聚合工程的工作区解析：`primaryWorkspaceId` 只在某个 Workspace 路径恰好等于聚合根时才有；`code`/`project-*` 工程可能只有成员没有 primary。`projectWorkspaceId(project)` 按“当前会话所在工作区 → primary → 最近活动会话所在工作区 → 首个成员”解析出具体 Workspace，供新建会话、切换到空工程、编辑工作区使用。
- 原生会话右键菜单：渲染顶层取一次 `props.useContextMenu?.()`，`sessionTriggerProps` 只在非空白会话行上调用 `getTriggerProps({kind:'session', value:{sessionId, displayTitle}}, handlers)`，并先关闭插件自己的菜单；原生菜单与自定义 `⋯` 菜单并存。搜索行的会话也可右键。工程行不绑定原生 workspace 菜单，避免聚合工程只对单个 Workspace 执行删除/归档、绕过插件清理逻辑。

## 排序模型

工程：

1. `default`：默认工作区，永远第一，不可拖。
2. `favorites`：非默认的收藏工程，永远在普通工程前，内部可拖。
3. `ordinary`：其他工程，内部可拖。
4. `ungrouped`：虚拟未分组桶，永远最后，不可拖。

会话：

1. `pinned`：未归档的固定会话，内部可拖。
2. `ordinary`：未归档的其余会话，内部可拖；空白会话不能拖。
3. `archived`：归档会话，排在最后，不可拖。

两种排序模式：

- `recent`：按当前固定/活动规则计算。
- `manual`：优先保存的顺序；不在保存列表里的新成员排到所在区段最前。工程的默认/收藏/普通/未分组层级、会话的固定/普通/归档层级始终由上面的区段规则决定，手动顺序不能跨区。

工程顺序全局一份；会话顺序按工程 key 保存，模式也按工程保存，所以在一个工程切到「我排的」不会把别的工程也改掉。拖动第一个动作会用当前显示顺序做种，再提交一次 `moveId`，同时把模式切到 manual；撤销恢复拖动前的模式与顺序。固定/收藏等操作若发生在手动模式，会把新固定的项提到对应区段前面（收藏/固定）；取消固定/收藏按保存顺序落回相应区段。

## 持久化

- 旧五个键：保持原有 JSON 形状和键名，升级不迁移、不重命名。
- `dsh-project-scope:order:v1`：`{ version:1, project:{mode,ids}, sessions:{[projectKey]:{mode,ids}} }`。
- 解析失败：把原字符串写进 `<key>:recovery` 并记录问题；若写恢复副本也失败，则把该键加入 blocked 集合，后续保存拒绝该键，避免覆盖原值。写入失败会通过 UI 提示和诊断事件暴露。
- 导出备份的 `data` 是上述内容的完整快照；导入先严格校验 shape/类型/数量/大小和危险键，再要求确认，然后覆盖插件键。导入/重置会解除 blocked 并清空/更新状态。

## 诊断、桥和工具

- 客户端 `core/diagnostics.js` 是 100 条内存环形缓冲；`record(code, level)` 只保存稳定 token 码与时间，不保存原始路径/标题/错误文本。`report()` 生成 `dsh-project-scope/diagnostics@1`，聚合 warn/error 为 issues。
- 客户端 `sidebar.js` 首次渲染时固定 `sessions`/`workspaces`/`uiWorkspace`/`connection`/`remoteAccess` 及其 observable 引用，避免 Cordis 每次 `ctx.get()` 返回新 tracing Proxy 导致 memo/effect 每帧重算；`core/diagnostics.js` 的 `setLifecycle`/`setInfo`/`setStorage` 对相同值不再 emit，侧栏也用 `reportedRef` 去重。
- `bridge.js` 用 `ctx.connection.rpc.call('/project-scope', 'info' | 'snapshot', ...)` 读取 Host 版本信息并推送当前诊断快照；桥接依赖 DSH Web 的 `connection` 服务（写进客户端 `inject`，当前 0.4 Web/Desktop 自带）。推送在页面加载/诊断变化后 300ms 防抖，并每 2 分钟心跳续期一次（共享 `push()`，`busy` 防重入，卸载时清两个 timer 并中止请求）；成功码 `ok` 不变时不重复记 `bridge.connected`。
- Host `src/host/` 通过 `ctx.connection.rpc.handle('/project-scope', ...)` 注册 RPC 通道（注入 `connection` 与 `webServer`），只接受 owner Peer；它只在内存保留最新快照，白名单清洗，并注册只读工具 `project_scope_doctor`（raw ToolDefinition，不引入 DSH 依赖）。没有自建 HTTP 路由、MCP server、上传或写盘。
- 详细字段和隐私约定见 `DIAGNOSTICS.md`。

## 构建

DSH 的浏览器插件入口是单个 `window.__ModuleLoader__.load({id,factory})` 包。`scripts/build.mjs` 把 `src/core` 与 `src/client` 的 CommonJS 源文件装进一个很小的模块注册表，外部只允许 `require('react')`，CSS 作为字符串模块，输出单个 `client.js`。这样：

- 无第三方依赖、无需安装、无需安装期构建权限；
- 纯逻辑模块可直接被 Node 测试 `require`；
- `client.js` 必须随仓库提交；`npm run check` 会比较当前源码生成的预期内容；
- Host 侧保持原生 ESM（`src/host/*.mjs`），只通过 `package.json` 的 `files` 打包 `src/host`，与浏览器产物没有构建耦合。

## 测试

- `test/unit/core.test.mjs`：路径、分组（含未分组、多文件夹）、排序/撤销基础、状态、存储/损坏恢复、备份、诊断、搜索、拖拽几何。
- `test/unit/drag.test.mjs`：伪造 DOM/指针事件的拖拽控制器状态机（鼠标阈值、触屏长按、取消、Esc）。
- `test/unit/host.test.mjs`：Host RPC 桥、快照清洗、工具输出、注册/清理、版本探测。
- `test/unit/bridge.test.mjs`：客户端 RPC 调用的成功/拒绝/传输失败映射，以及客户端与 Host 对通道/端点的常量一致性。
- `test/unit/access.test.mjs`：权限动作映射、source 读取、fail-open/fail-closed、global 空 id 订阅项与订阅去重。
- `test/render-smoke.mjs`：加载真实构建产物 `client.js`，用最小 React stub + 假 DSH 服务跑渲染与交互 smoke（正常/空/未分组/添加工程/排序/手柄/搜索与诊断入口/改名与 pin 失败/原生会话右键/权限拒绝隐藏与禁用/聚合工程新建会话/等）。

没有装真实浏览器/DOM 测试库；触屏/实际布局/真实 React 19 渲染仍需要人工在 DSH 中回归，清单见 `MAINTAINER.md`。
