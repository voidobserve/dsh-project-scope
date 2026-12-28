# 兼容性记录

本文只记录实际验证过的内容；没有验证的项目明确列在下面，不把“加载成功”当成“全功能通过”。

最后核对：2026-12-28

| 插件 | DSH | 状态 | 证据 / 边界 |
| --- | --- | --- | --- |
| 0.8.0 | 0.4.0-rc.1 | **宿主加载 + 注册 + 工具通过；客户端实机回归待刷新确认** | 通过插件管理器重新加载，`application: applied`；`sidebar.workspaces` 的 `project-scope` occupant active；Host 只读工具 `project_scope_doctor` 已出现在工具列表并被实际调用；它返回插件 `0.8.0`、DSH `0.4.0-rc.1`、`supported: true`、`host.tools: true`、`host.bridge: true`。 |
| 0.7.4 | 0.4.0-rc.1 | 基线（本次改动前） | 上一轮静态/运行时检查：slot active、24 项 smoke 通过；已知问题见本轮修复 changelog。 |
| 0.8.0 | 0.4.0-rc.1 以下（如 0.3.x） | 未支持 | `engines.dsh: ^0.4.0-rc.1` 会在安装/激活时拒绝；本次未测试更早版本的回退。 |
| 0.8.0 | 0.4.x 后续版本 | 未验证 | 只在 0.4.0-rc.1 上验证；同一 minor 的后续版本需要重新跑检查后再决定是否保持范围。 |

## 本次实际执行

- 构建：`npm run build`（源文件 29 个模块 → 单文件 `client.js`）。
- 单元/集成：`node --test test/unit`，46 项通过（core 20、drag 4、host 22）；Node 18.18.0 与 Node 24.22.3 均验证过 Host 测试。
- 渲染/交互 smoke：`node test/render-smoke.mjs`，42 个场景通过（最小 React stub + 假 DSH 服务，含未分组、添加工程、状态映射、两种排序模式、三横线手柄、失败提示、诊断入口等）。
- 发布检查：`npm run check`，49 项通过；`npm pack --dry-run` 文件清单正常（含 `client.js`、`src/host`、文档、locale、CHANGELOG）。
- 运行时：`plugin_manager set_plugin enabled:true` 重新加载，`application: applied`；`project_scope_doctor` 可被 Agent 调用。

## 未完成的人工/实机验证

1. **新客户端是否已在当前页面生效**：重载后 `project_scope_doctor` 报 `status: not_connected`，`client.connected=false`、`mounted=false`、`slotRegistered=false`、`applyStarted=false`。当时 slot 仍有 `project-scope` occupant active；这**可能**是旧版浏览器端仍在页面里运行，也可能是新端未上报（需刷新后区分）。新浏览器端需要在 DSH 页面刷新后加载；本次未能通过桌面自动化刷新（授权不可用），因此**没有**把“端到端桥接成功”当作已验证事实。刷新后请先看“数据与诊断”和 `project_scope_doctor` 是否变为 `connected`。
2. **真实 DSH 中的鼠标/触屏/触控笔长按拖拽**：控制器状态机已用伪造 DOM/指针事件单测（鼠标阈值、长按、提前滑动取消、Esc、点击抑制），smoke 覆盖手柄渲染、可拖/不可拖行和键盘排序；真实触屏手感、自动滚动、滚动冲突和 portal 位置需在 DSH 里手测。
3. **真实 React 19 渲染/布局**：离线 smoke 用最小 React stub，不是真实 DOM；没有安装 DOM 测试环境。浅色/深色主题、窄栏、侧栏折叠、4 个菜单在底边/侧边的实际位置需手测。
4. **全文搜索**：纯逻辑的标题/正文合并测试已过；真实 `sessions.searchStream` 的流式/归档/延迟行为未在运行中的 DSH 上实测。
5. **权限/LiveShare**：`useSessionAccess`/`useWorkspaceAccess` 尚未逐操作门控；仅验证了能力探测。受限 peer 下的界面行为未测。
6. **macOS/Linux 桌面**：路径/分组/排序逻辑有 POSIX 单测；应用外壳（rail 折叠、快捷键、菜单定位）只在 Windows 上做过基线检查。
7. **Host 桥的同源鉴权**：`host.bridge=true` 已确认路由注册；浏览器端 GET/POST 的实际鉴权通路尚未在本轮端到端确认（命令行直连返回 401 属预期）。依赖 DSH 页面的同源 fetch；刷新后需确认 `connected=true`。

## 已知限制（当前版本）

- 替换整个 `sidebar.workspaces`：原生工作区树、悬浮卡片、标记已读/未读、归档全部以及其他插件注册到该区域子 slot 的扩展位仍不可见。停用插件恢复原生界面。
- 手动排序是插件本地数据，与原生侧边栏的手动排序独立；不会写原生私有 store；停用/重启用插件不会丢失插件自己的顺序。
- 一个 Workspace 的多个目录归到其默认主目录对应的工程；不能拆到不同工程。
- 远程/受限 peer 下操作按钮没有逐项权限门控，Host 拒绝时以错误提示呈现。
- 没有 MCP server、遥测或持久日志；Host 只读工具依赖页面已打开并推送快照。
- 归档会话不参与搜索；搜索范围限定为当前工程。
