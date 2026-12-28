# dsh-project-scope

把 DeepSeek Harness（DSH）左侧边栏改成**单工程视图**：顶部是工程切换器，下面只列当前工程的会话。

- 当前版本：**0.9.0**
- 兼容基线：**DSH 0.4.0-rc.1**（`engines.dsh: ^0.4.0-rc.1`）
- 仓库：<https://github.com/voidobserve/dsh-project-scope>
- 更新记录：[CHANGELOG.md](CHANGELOG.md)

![侧边栏：左边是打开状态的工程切换器，右边是单个工程的会话列表（示意图）](docs/demo.png)

## 能做什么

| 区域 | 行为 |
| --- | --- |
| 工程切换器 | 显示当前工程和未归档会话数；点开可过滤工程、收藏、切换工程；空状态和菜单里都能**添加工程** |
| 新建会话 | 只保留底部一个「新建会话」按钮，作用于当前工程。聚合工程按“当前会话所在工作区 → 主工作区 → 最近会话所在工作区 → 首个成员”选择工作区；没有可用工作区或被权限拒绝时禁用并说明原因 |
| 排序（工程 / 会话） | 默认按最近活动；第一次拖动或点排序按钮后切到「我排的」，可再切回。工程：默认工作区固定第一，收藏工程形成一个可拖动但始终在普通工程上面的区段；会话：固定项、普通项各自拖动，归档项不可拖。拖动后可撤销；支持 `Alt+↑/↓` 键盘移动 |
| 拖动手柄 | 行首的**三横线**手柄。鼠标按住手柄移动即开始拖；触屏/触控笔在柄上长按约 380ms 后开始拖。过滤或搜索时禁用拖动 |
| 工程管理 | 添加工程、重命名、并入其他工程、把成员目录移出、恢复自动分类、移除工程、打开所在文件夹；成员目录有多个时可在「工程归属」里看到，并打开 DSH 原生的文件夹管理对话框 |
| 会话 | 打开、固定、重命名、分叉、复制 ID、归到工程、跟随所在目录、归档/取消归档；**右键会话行**（或 `Shift+F10`/菜单键）调用 DSH 原生会话菜单，提供标为已读/未读、重命名、分叉、复制 Session ID、归档等原生动作；状态区分运行中、等待批准、计划待审、等待回答、已完成未查看、处理失败 |
| 权限 | 按 DSH `remoteAccess` 的授权状态隐藏或禁用会话/工作区/全局操作（置顶、归档、重命名、分叉、新建会话、编辑/移除工程、添加工程、打开文件夹、Host 全文搜索）；权限变化后界面自动更新。复制 ID、本地标题、排序与归属等本地操作不受权限影响 |
| 搜索 | 搜索当前工程的会话标题，并在有权限时合并 DSH 的会话全文搜索结果；归档会话不参与搜索 |
| 未分组 | 不属于任何工作区的会话（包括移除工程后留下的会话）会出现在「未分组」里，不会从界面消失 |
| 数据与诊断 | `⋯` 或底部的信息按钮打开：查看版本、数据计数、最近事件、复制/下载脱敏诊断 JSON、导出/导入备份、清除手动排序、重置本地设置 |

### 组规则

一个「工程」仍是插件自己的视图，不是 DSH 的原生实体：

1. `...\code\...` 下的工作区归到 `code` 上一级目录；
2. `project-*` / `project_*` 目录归到父目录；
3. 其余目录自成工程；不做祖先合并，打开 `D:\project` 不会吞并它下面的工程。

0.4 起一个 Workspace 可以拥有多个文件夹。插件用**默认环境的主目录**判断分组，并在「工程归属」中列出该 Workspace 的其他目录；它们不会被拆成独立工程。

## 数据存在哪

**插件自己的设置不在仓库、也不在 `~/.dsh` 的存储里**，只在当前 DSH 页面的浏览器 `localStorage`：

| 键 | 内容 |
| --- | --- |
| `dsh-project-scope:selected-workspace` | 上次停留的工程 |
| `dsh-project-scope:favorites` | 收藏工程及收藏时间 |
| `dsh-project-scope:project-rules` | 手动目录归属 |
| `dsh-project-scope:project-titles` | 手动工程名称 |
| `dsh-project-scope:session-rules` | 单条会话的工程归属 |
| `dsh-project-scope:order:v1` | 工程排序、每个工程的会话排序与排序模式 |
| `dsh-project-scope:*:recovery` | 无法解析的原值备份（存在时才会出现） |

DSH 自己的会话、工作区注册、标题、置顶/归档仍由 DSH 管理；插件只通过它的 Client 服务操作，不复制一份。**在「数据与诊断」里导出备份**再换机器/换浏览器；清理站点数据前也请先导出。诊断 JSON 默认脱敏，备份 JSON 含路径/名称/会话 ID，二者不要混用。

## 安装

需要 DSH **0.4 系列**。推荐在 DSH 的「插件」页添加本地目录 `<path-to-repo>`；或在 DSH 0.4 中：

```powershell
dsh plugin --profile desktop add <path-to-repo>
```

随后确认该插件出现在 `dsh.profile.bundles` 中（DSH 0.4 的插件安装会为声明了 `dsh.bundle` 的包登记 bundle；如果未登记，请按所用版本的插件管理器说明处理）。`client.js` 是仓库内已构建好的产物，安装时不需要构建，也不需要额外依赖。

开发时用本地链接安装：profile 依赖指向仓库目录。修改客户端源码后运行 `npm run build`，DSH 的 `client-hmr` 会轮询到 `client.js` 变化并自动热替换当前页面，**不需要 Ctrl+R**（打包的桌面端没有绑定刷新快捷键）；整页刷新可用 `F12` 开发者工具的刷新或重启 DSH。修改 Host 侧代码（`src/host/`、入口）或 `package.json`、`cordis.patch.yml` 后，需要重载插件或重启 DSH。

## 开发与检查

不需要 `npm install`（没有运行时或开发依赖）：

```bash
npm run build      # src/ → client.js，单文件、零依赖打包；产物需要提交
npm test           # 先构建，再跑单元测试 + 渲染/交互 smoke
npm run check      # 版本、manifest、文档、词典、文件清单、产物是否最新
npm run doctor     # 维护者/Agent 体检：release 检查 + 当前 DSH 版本（如可检测）
```

结构：

```text
src/core/     纯逻辑：路径规则、工程分组、排序、状态、存储/备份、诊断、搜索、拖拽几何
src/client/   浏览器侧：入口、能力探测、持久化、桥接、拖拽控制器、UI 视图与样式
src/host/     Host 侧：只读诊断桥 + project_scope_doctor 工具
scripts/      零依赖构建与检查脚本
test/         node:test 单元测试 + 渲染/交互 smoke
docs/         架构、兼容性、维护、诊断和用户指南
client.js     构建产物（不要手改）
```

在 DSH 内还可以让 Agent 调用只读工具 `project_scope_doctor` 查看插件、DSH、最近客户端快照、存储计数和错误码；它不返回路径/工程名/会话标题/ID，也不修改数据。页面通过 DSH Connection RPC（不是自建 HTTP 路由）向 Host 推送脱敏快照。详见 [docs/DIAGNOSTICS.md](docs/DIAGNOSTICS.md)。

## 已知限制

- 插件启用时**替换整个侧边栏浏览区**；DSH 原生的工作区树、原生拖拽实现、悬浮卡片、归档全部等未在该面板中全部复刻。会话行已绑定 DSH 原生右键菜单（含标为已读/未读）；**工程行没有绑定原生工作区右键菜单**——一个工程可能聚合多个 Workspace，而原生菜单的删除/归档只针对单个 Workspace，会绕过插件的合并/拆出语义；工程行继续使用自定义 `⋯` 菜单。停用插件即可恢复原生界面。
- 手动排序保存在插件本地，与 DSH 原生侧边栏的手动排序相互独立；跨机器/浏览器不同步。
- 多文件夹 Workspace 按默认主目录归组；不能把同一个 Workspace 的多个目录拆到不同工程。
- 权限门控读取 DSH 的 `remoteAccess` 服务：该服务缺失时保持可用并由 Host 最终裁决（fail-open）；读取某个授权 source 抛错时按拒绝显示（fail-closed）。受限 peer/LiveShare 下的真实端到端行为尚未实机验证；本地桌面个人使用通常全部允许。
- 全文搜索依赖 DSH 的 `sessions.searchStream`；不可用时退化为当前工程标题过滤。
- 跨平台：路径逻辑和测试覆盖 Windows/POSIX，但当前视觉/触控验收基线是 Windows；macOS 折叠 rail 等 DSH 外壳形态尚未做专门适配。
- 独立浏览器 E2E（Playwright 等）尚未接入；当前以 53 项单元测试、37 个渲染/交互 smoke 和实机桥接检查覆盖。真实触屏手感、实际布局/主题/portal 和受限权限场景仍需人工回归。
- 没有包含 MCP server；当前只提供 DSH Host 侧的只读工具和静态 doctor。若未来需要 DSH 之外的 agent 访问，应作为独立可选项再加。

## 兼容与维护

- 每个 DSH 大版本更新后按 [docs/MAINTAINER.md](docs/MAINTAINER.md) 的升级清单核对接口，再放宽 `engines.dsh`。
- 版本矩阵与证据边界见 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)。
- 0.9.0 已在 0.4.0-rc.1 上完成构建、53 项单元测试、37 个 smoke、插件重载、客户端 HMR 热替换和 Connection RPC 桥端到端验证：`project_scope_doctor` 返回 `status: "ok"`、`client.connected: true`，快照带 2 分钟心跳续期。真实触屏/布局/主题/权限端到端等尚未验证的项目见兼容记录。
- 模块划分和数据流见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
- 完整使用说明见 [docs/USER-GUIDE.md](docs/USER-GUIDE.md)。

## License

MIT
