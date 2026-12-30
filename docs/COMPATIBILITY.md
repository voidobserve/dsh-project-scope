# 兼容性记录

本文只记录实际验证过的内容；没有验证的项目明确列在下面，不把“加载成功”当成“全功能通过”。

最后核对：2026-12-28

| 插件 | DSH | 状态 | 证据 / 边界 |
| --- | --- | --- | --- |
| 0.9.0 | 0.4.0-rc.1 | **宿主加载 + 客户端 HMR 热替换 + Connection RPC 桥端到端通过**；权限、触屏、真实布局/主题等实机回归未完成 | 通过插件管理器停用再启用重载：`application: applied`；`sidebar.workspaces` 的 `project-scope` occupant 仍 active，临时清理工具已不在工具列表中。`client.js` 重建（17:08:33）后由 DSH 的 `client-hmr` 自动热替换，无需刷新页面：`recent` 在 17:08:34 出现新的 `apply.started`、`slot.registered`、`bridge.info_ok`、`bridge.connected`。随后 Host 重载（约 17:09:15）清空内存快照，查询为 `not_connected`；不刷新页面，约 2 分钟后的心跳自动把快照送回，17:10:56 查询恢复 `status: "ok"`、`client.connected: true`、`ageMs: 19148`、`stale: false`，并返回插件 `0.9.0`、DSH `0.4.0-rc.1`、`host.tools: true`、`host.bridge: true`、全部能力 true、`storage.available: true`、`issues: []`。心跳成功且状态码未变时不重复记 `bridge.connected`，所以 `recent` 仍只有首次连接记录。 |
| 0.8.1 | 0.4.0-rc.1 | 历史：宿主加载 + RPC 桥注册通过；当时页面仍是旧客户端，`not_connected` | 重载后工具返回插件 `0.8.1`、`host.tools: true`、`host.bridge: true`，但页面尚未加载到 0.8.1 客户端，无快照。随后发现诊断快照不续期的根因（Cordis 每次 `ctx.get()` 返回新的 tracing Proxy，反复触发 effect 并重置 300ms 防抖）与重复的标题栏新建入口，均在 0.9.0 修复。 |
| 0.8.0 | 0.4.0-rc.1 | 历史：新 UI 已加载，但旧 HTTP 桥未收到快照 | 用户刷新后确认可见 0.8.0 的新版界面与“数据与诊断”面板，并发现深色主题下“复制诊断摘要”按钮白底白字；Host 工具多次调用均为 `not_connected`，没有收到任何客户端快照。因此 0.8.1 弃用自建 HTTP 路由，改用 DSH Connection RPC。 |
| 0.7.4 | 0.4.0-rc.1 | 基线（0.8 改动前） | 上一轮静态/运行时检查：slot active、smoke 通过；已知问题见 0.8.0 changelog。 |
| 0.9.x | 0.4.0-rc.1 以下（如 0.3.x） | 未支持 | `engines.dsh: ^0.4.0-rc.1` 会在安装/激活时拒绝；本次未测试更早版本的回退。 |
| 0.9.x | 0.4.x 后续版本 | 未验证 | 只在 0.4.0-rc.1 上验证；同一 minor 的后续版本需要重新跑检查后再决定是否保持范围。 |

## 本次实际执行（0.9.0）

- 构建：`npm run build`（源码模块 → 单文件 `client.js`；版本常量 0.9.0）。
- 单元/集成：`npm test` 中的 `node --test`（显式列出 5 个 `test/unit/*.test.mjs`），**53 项通过**（core、drag、host、bridge、access；新增 access 权限测试与诊断去重测试）。
- 渲染/交互 smoke：`node test/render-smoke.mjs`，**37 个场景通过**（最小 React stub + 假 DSH 服务；新增原生会话右键、权限拒绝隐藏/禁用、聚合工程新建会话场景）。
- 发布检查：`npm run check` **54/54** 通过；`npm run doctor` 通过；`npm pack --dry-run` 清单正常（26 个文件，含 `client.js`、`src/host`、文档、locale、CHANGELOG）。
- 运行时：`plugin_manager` 停用再启用后返回 `application: applied`；`sidebar.workspaces` 仍由 `project-scope` 占用且 active；`project_scope_doctor` 可由 Agent 调用并返回 `status: "ok"`、`client.connected: true`。
- 热加载：改客户端源码 → `npm run build` 后，DSH 的 `client-hmr`（默认约 500ms 轮询 `client.js` 元数据）自动触发图形重建并向页面推送 `rebuilt`，当前页面无需刷新即加载新 bundle；已在 0.4.0-rc.1 用 doctor 的 `recent` 时间戳验证。
- 心跳：客户端有打开的页面时每 2 分钟重推一次快照。已在 Host 重载清空快照后实测：页面不刷新，约 2 分钟后 `client.connected` 自动恢复、`ageMs` 回落至约 19 秒，`stale` 保持 false；页面关闭后超过 5 分钟才应变为 `not_connected`（未做长时间关闭实测）。

## 未完成的人工/实机验证

1. **真实鼠标/触屏/触控笔拖拽**：控制器状态机已用伪造 DOM/指针事件单测（鼠标 5px 阈值、触屏 380ms 长按、提前滑动取消、Esc、点击抑制），smoke 覆盖手柄渲染、可拖/不可拖行和键盘排序；真实触屏手感、自动滚动、滚动冲突和 portal 位置需在 DSH 里手测。
2. **真实 React 19 渲染/布局**：离线 smoke 用最小 React stub，不是真实 DOM；没有安装 DOM 测试环境。浅色/深色主题、窄栏、侧栏折叠、菜单在底边/侧边的实际位置需手测。0.8.1 深色主题按钮已换成原生 token，视觉复核仍待做。
3. **原生会话右键菜单**：已通过 `props.useContextMenu` 的 `getTriggerProps` 绑定到会话行与搜索行，smoke 校验了传入的 session 目标和原有键盘处理；真实 DSH 页面中的菜单项、位置与图标观感未在本次截图确认。工程行有意不绑定原生 workspace 菜单。
4. **权限门控端到端**：读取 `remoteAccess.source(kind, id, action)` 并按可见工程/会话订阅授权变化，离线测试验证了拒绝时隐藏/禁用、允许时恢复、service 缺失 fail-open、source 抛错 fail-closed。真实受限 peer/LiveShare 会话下的 UI 与授权变更尚未实机走查。
5. **全文搜索**：纯逻辑的标题/正文合并测试已过；真实 `sessions.searchStream` 的流式/归档/延迟行为未在运行中的 DSH 上实测。
6. **macOS/Linux 桌面**：路径/分组/排序逻辑有 POSIX 单测；应用外壳（rail 折叠、快捷键、菜单定位）只在 Windows 上做过基线检查。
7. **独立浏览器 E2E**：没有接入 Playwright 或 DSH 测试运行时；当前安装包与仓库都没有浏览器测试依赖。建议后续用独立的 `e2e/` 包引入 `@playwright/test` 与 `@deepseek-ai/dsh@0.4.0-rc.1`，用临时 `DSH_HOME` 启动真实 `dsh web` 再测试；这需要项目同意新增测试依赖。刷新、键盘、触屏与多主题回归目前仍靠人工验收清单。

## 刷新与热加载

- DSH 的 `@deepseek-ai/dsh-client-hmr` 处于启用状态：它轮询客户端插件产物的 stat，变化时调用 `clientModules.rebuilt(id)` 并经 Remote 流通知页面，页面自动热替换插件 bundle。因此改客户端源码并重新构建后，**不需要 Ctrl+R**。
- 打包的 Desktop 没有把 Ctrl+R 绑定为刷新；`reloadPageMenu` 只在 development 菜单中出现。需要整页刷新时可用 `F12` 打开开发者工具后刷新，或重启 DSH。
- Host 侧（`src/host/`、入口、`package.json`、`cordis.patch.yml`）修改不会热替换，必须通过插件管理器重载插件或重启 DSH。

## 已知限制（当前版本）

- 替换整个 `sidebar.workspaces`：原生工作区树、悬浮卡片、归档全部以及其他插件注册到该区域子槽位的扩展仍不可见。会话行已恢复 DSH 原生右键菜单；工程行不绑定原生工作区右键菜单（一个工程可能聚合多个 Workspace，原生删除/归档只作用于单个 Workspace，会绕过插件语义），继续使用自定义 `⋯` 菜单。停用插件恢复原生界面。
- 手动排序是插件本地数据，与原生侧边栏的手动排序独立；不会写原生私有 store；停用/重启用插件不会丢失插件自己的顺序。
- 一个 Workspace 的多个目录归到其默认主目录对应的工程；不能拆到不同工程。
- 权限门控依赖 DSH 的 `remoteAccess` 服务：服务缺失时保持控件可见并交由 Host 最终裁决；读取 source 抛错时按拒绝处理。Host 仍是权限的最终裁决者，本地操作（复制 ID、本地标题、排序与归属）不受门控。
- 没有 MCP server、遥测或持久日志；Host 只读工具依赖页面已打开并推送快照。快照在页面加载/诊断变化后 300ms 防抖推送，之后每 2 分钟心跳续期；5 分钟无更新则判为过期并报告 `not_connected`。
- 诊断桥依赖 DSH Web 内置的 Connection RPC 服务（当前 0.4 的 Web/Desktop 自带）；若未来精简外壳不提供它，需要把诊断桥降级为可选依赖，否则客户端插件无法加载。
- 归档会话不参与搜索；搜索范围限定为当前工程。没有 `sessions.searchStream` 或没有全文搜索权限时只做标题过滤。
