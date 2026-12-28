# AGENTS.md — dsh-project-scope

给在这个仓库里工作的 AI 代理和未来维护者：

1. 先读 `docs/ARCHITECTURE.md`、`docs/MAINTAINER.md` 和 `docs/COMPATIBILITY.md`。
2. 修改前确认范围；只改动用户确认的文件。默认不 commit/tag/push。
3. 修改源码后运行：

   ```bash
   npm test
   npm run check
   npm run doctor
   ```

   构建先于测试：`npm run build`（`npm test` 的 pretest 会跑）把 `src/` 重新生成 `client.js`；`client.js` 是提交产物，禁止手改。
4. 没有运行时/开发依赖；不要引入 npm 依赖、不要在 `client.js` 里 require DSH Client 包或 `react` 以外的模块。外部只允许 `react`，设计约束见 `docs/ARCHITECTURE.md`。
5. 六条数据/兼容不变量：
   - 旧 localStorage 键（前五个）名称/格式不能变；新键必须带版本。
   - 工程列表排序层级：默认工作区 → 收藏（内部可拖）→ 普通（内部可拖）→ 未分组；会话：固定 → 普通 → 归档；拖动不能跨区。
   - 拖动入口只用三横线手柄；鼠标直接拖（5px 阈值），触屏/触控笔 380ms 长按；空白/归档/默认/未分组不可拖。
   - 核心服务缺失时不占用 `sidebar.workspaces`（保留内置侧边栏）；所有可选功能失败要有可见提示和诊断码。
   - 诊断/桥只允许脱敏计数和 token 码；不得返回路径、工程名、会话标题、会话 ID，不得写盘/写 session/上传。
   - 诊断桥只走 DSH Connection RPC（客户端 `connection.rpc.call`、Host `connection.rpc.handle`，通道 `/project-scope`）；不要自建 `/api` 路由或用自定义请求头代替 DSH 鉴权。客户端 `inject` 与 `package.json` 的 `dsh.client.inject` 都要保留 `connection` 依赖。
6. Host 侧 `src/host/*.mjs` 是原生 ESM；`src/core` 与 `src/client` 是 CommonJS（`src/package.json`）。打包脚本只收 `src/core`、`src/client`；`src/host` 由 `package.json files` 直接随包发布。不要混用模块格式。
7. 更新 DSH 兼容性时不要只改 `engines.dsh`：按 `docs/MAINTAINER.md` 的升级清单实测 slot/服务/方法并更新 `docs/COMPATIBILITY.md`。不要用版本豁免代替修复。
8. 不添加 MCP server、遥测、默认日志上传或 DSH 私有 store 的直接读写；若未来要做，先改文档并取得明确授权。
