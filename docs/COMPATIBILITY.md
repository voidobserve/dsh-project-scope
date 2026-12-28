# 兼容性记录

本文只记录实际验证过的内容；没有验证的项目明确列在下面，不把“加载成功”当成“全功能通过”。

最后核对：2026-12-28

| 插件 | DSH | 状态 | 证据 / 边界 |
| --- | --- | --- | --- |
| 0.8.1 | 0.4.0-rc.1 | **宿主加载 + RPC 桥注册 + 工具调用通过；端到端桥接与视觉回归待页面刷新确认** | 通过插件管理器停用再启用重载：`application: applied`；`sidebar.workspaces` 的 `project-scope` occupant 仍 active；Host 只读工具 `project_scope_doctor` 可调用，返回插件 `0.8.1`、DSH `0.4.0-rc.1`、`supported: true`、`host.tools: true`、`host.bridge: true`。由于当时打开的页面尚未刷新到 0.8.1 客户端，工具仍报告 `status: not_connected`、无客户端快照。 |
| 0.8.0 | 0.4.0-rc.1 | 历史：新 UI 已加载，但旧 HTTP 桥未收到快照 | 用户刷新后确认可见 0.8.0 的新版界面与“数据与诊断”面板，并发现深色主题下“复制诊断摘要”按钮白底白字；Host 工具多次调用均为 `not_connected`，没有收到任何客户端快照。因此 0.8.1 弃用自建 HTTP 路由，改用 DSH Connection RPC。 |
| 0.7.4 | 0.4.0-rc.1 | 基线（0.8 改动前） | 上一轮静态/运行时检查：slot active、smoke 通过；已知问题见 0.8.0 changelog。 |
| 0.8.x | 0.4.0-rc.1 以下（如 0.3.x） | 未支持 | `engines.dsh: ^0.4.0-rc.1` 会在安装/激活时拒绝；本次未测试更早版本的回退。 |
| 0.8.x | 0.4.x 后续版本 | 未验证 | 只在 0.4.0-rc.1 上验证；同一 minor 的后续版本需要重新跑检查后再决定是否保持范围。 |

## 本次实际执行（0.8.1）

- 构建：`npm run build`（29 个模块 → 单文件 `client.js`）。
- 单元/集成：`node --test test/unit`，49 项通过（core 20、drag 4、host 21、bridge 4）。
- 渲染/交互 smoke：`node test/render-smoke.mjs`，34 个场景通过（最小 React stub + 假 DSH 服务，含未分组、添加工程、状态映射、两种排序模式、三横线手柄、失败提示、诊断入口等）。
- 发布检查：`npm run check`，54/54 通过；`npm run doctor` 通过；`npm pack --dry-run` 清单正常（26 个文件，含 `client.js`、`src/host`、文档、locale、CHANGELOG）。
- 运行时：`plugin_manager` 停用再启用后返回 `application: applied`；`sidebar.workspaces` 仍由 `project-scope` 占用且 active；`project_scope_doctor` 可被 Agent 调用。

## 未完成的人工/实机验证

1. **RPC 桥端到端**：Host 侧的 Connection RPC 通道（`/project-scope`）已注册（`host.bridge=true`），客户端已改为 `connection.rpc.call` 并新增 `bridge.*` 事件；但当前页面仍是 0.8.0 客户端，`project_scope_doctor` 最近一次调用仍为 `not_connected`。**刷新当前 DSH 页面加载 0.8.1 后**，应检查“数据与诊断”的最近事件与工具结果是否为 `client.connected=true`；本次无法用桌面自动化刷新（授权不可用），所以没有把“端到端成功”当作已验证事实。
2. **诊断按钮的视觉修复**：已改用 DSH 原生按钮 token（`--dsw-alias-button-primary-fill` / `--dsw-alias-label-primary-foreground` / `--dsw-alias-button-primary-hover`），并删除重复说明；离线构建与样式检查通过，但没有浏览器控制，浅色/深色主题下的实际观感需要刷新后确认。
3. **真实 DSH 中的鼠标/触屏/触控笔长按拖拽**：控制器状态机已用伪造 DOM/指针事件单测（鼠标阈值、长按、提前滑动取消、Esc、点击抑制），smoke 覆盖手柄渲染、可拖/不可拖行和键盘排序；真实触屏手感、自动滚动、滚动冲突和 portal 位置需在 DSH 里手测。
4. **真实 React 19 渲染/布局**：离线 smoke 用最小 React stub，不是真实 DOM；没有安装 DOM 测试环境。浅色/深色主题、窄栏、侧栏折叠、菜单在底边/侧边的实际位置需手测。
5. **全文搜索**：纯逻辑的标题/正文合并测试已过；真实 `sessions.searchStream` 的流式/归档/延迟行为未在运行中的 DSH 上实测。
6. **权限/LiveShare**：`useSessionAccess`/`useWorkspaceAccess` 尚未逐操作门控；仅验证了能力探测。受限 peer 下的界面行为未测。
7. **macOS/Linux 桌面**：路径/分组/排序逻辑有 POSIX 单测；应用外壳（rail 折叠、快捷键、菜单定位）只在 Windows 上做过基线检查。
8. **独立浏览器 E2E**：没有接入 Playwright 或 DSH 测试运行时；刷新、键盘、触屏与多主题回归仍靠人工验收清单。

## 已知限制（当前版本）

- 替换整个 `sidebar.workspaces`：原生工作区树、悬浮卡片、标记已读/未读、归档全部以及其他插件注册到该区域子槽位的扩展仍不可见。停用插件恢复原生界面。
- 手动排序是插件本地数据，与原生侧边栏的手动排序独立；不会写原生私有 store；停用/重启用插件不会丢失插件自己的顺序。
- 一个 Workspace 的多个目录归到其默认主目录对应的工程；不能拆到不同工程。
- 远程/受限 peer 下操作按钮没有逐项权限门控，Host 拒绝时以错误提示呈现。
- 没有 MCP server、遥测或持久日志；Host 只读工具依赖页面已打开并推送快照。
- 诊断桥依赖 DSH Web 内置的 Connection RPC 服务（当前 0.4 的 Web/Desktop 自带）；若未来精简外壳不提供它，需要把诊断桥降级为可选依赖，否则客户端插件无法加载。
- 归档会话不参与搜索；搜索范围限定为当前工程。
