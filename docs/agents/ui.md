# UI

## 结构

- `src/ui/App.tsx`：外壳、侧栏、笔记列表、保存状态、新建笔记弹窗。
- `src/ui/TreeCanvas.tsx`：画布，包含布局渲染、选择、编辑、拖拽、resize 和时间弹窗。改动前先按区块读，不必整文件读。
- `src/ui/styles.css`：Tailwind v4 主题变量 + 专用规则（画布的结点、连线、拖拽、resize；侧栏笔记项的悬停）。
- `src/components/ui/`：shadcn 原语（button、input、label、card、dialog、table）；`src/lib/utils.ts` 提供 `cn`。
- `src/ui/search.tsx`、`LoginPage.tsx`、`AdminPage.tsx`、`*Dialog.tsx`：其他界面。
- `src/ui/nodeSizes.ts`：手动调整过的结点大小的本地记忆（按笔记存在 localStorage，不写进 `.md`）。

## shadcn 组件

- 新增标准组件用 `npx shadcn@latest add <name>`，配置见 `components.json`。不要手写官方模板，只有定制才改生成后的文件。
- 项目级 MCP 在 `.mcp.json`（shadcn server）。本地授权在 `.codebuddy/settings.local.json`；改完 MCP 配置需要重启 agent 会话才能拿到工具。

## 视觉检查

- `npm run visual`：自动建临时 DATA_DIR、启动后端和 Vite、用 headless Chromium 登录并截图；输出到 `.scratch/visual-check/`。
- 会验证登录页、侧栏笔记悬停高亮、树画布、新建笔记弹窗的焦点和 Esc 关闭、管理页表格。
- `KEEP=1` 保留临时数据；`OUT_DIR=...` 改输出目录；`CHROMIUM_BIN=...` 指定浏览器。

## 检查

- `npm run check` = lint + typecheck + test + build。CI 在每次 push / PR 运行同一条命令。
- `npm run lint` 用 Biome（`biome.json`）。画布的自定义 div 交互是有意为之，相关的几条 a11y 规则先关掉；要重新启用前先补键盘操作。
