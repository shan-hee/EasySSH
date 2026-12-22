# EasySSH 前端工作规范

本文件适用于 `packages/app` 及其子目录，并指导 `web/` 与 `desktop/EasySSHDesktop/frontend/` 中涉及共享 UI 的改动。开始修改前必须阅读：

- 视觉与交互规范：[`docs/frontend-design.md`](../../docs/frontend-design.md)（设计原则与视觉基线的唯一事实源）
- 前后端数据边界：[`docs/frontend-integration.md`](../../docs/frontend-integration.md)
- 导入边界守卫：[`tooling/frontend/check-import-boundaries.ts`](../../tooling/frontend/check-import-boundaries.ts)

本文件不重复设计语言正文，只约束实现过程、组件复用、架构边界和交付检查。

## 规则优先级

1. 产品语义与安全要求优先。
2. 现有可访问行为、数据边界和跨端宿主适配约束其次。
3. [`docs/frontend-design.md`](../../docs/frontend-design.md) 约束跨页面的布局、视觉与交互。
4. 现有组件和 `src/styles/globals.css` 变量是默认实现。

出现冲突时保留必要的业务行为，记录冲突原因并同步更新规范，不要在单个页面里创造一套局部规则。

## 修改范围与复用原则

- 本规范只约束前端。不要为了视觉重构修改后端、数据库、API 契约或迁移。
- 优先复用已有组件和语义变量。新增组件前先搜索 `src/components/ui`、`components/terminal`、`components/tabs`、`components/sftp`、`components/dashboard`、`components/logs`、`components/task-center`、`components/ai-agent` 及相关页面是否已有同类实现。
- 避免多余的二级标签、副标题和说明文案，让布局与对齐本身表达信息层级。
- 不保留已经废弃的并行实现。完成替换后立即删除旧标题、旧弹窗、旧位置菜单和无调用组件。
- 用户没有主动要求时，不自动构建、类型检查、运行测试、打开浏览器或提交代码。

## 架构与导入边界

严格遵守 [`tooling/frontend/check-import-boundaries.ts`](../../tooling/frontend/check-import-boundaries.ts) 中的规则：

- `packages/app/src/components/ui` 基础原语不得反向依赖 `motion` 或 `@/components/motion` / `animate-ui`（弹窗原语的既有例外除外）。
- 共享包 `packages/app` 不得导入 `@wailsio/*`、宿主 `bindings`、宿主内部路径或通过 `@easyssh/app` 自引用。
- 工作区核心（`src/lib/session/*` 核心状态与 `ssh-workspace`）不得直接依赖具体 Web 传输或 HTTP API 实现；运行时差异统一通过 adapter / capabilities 注入，禁止在共享组件中用 `isDesktop` / `isWeb` 或 `layout === "desktop"` 绕过能力判断。
- Web 与 Desktop 宿主必须通过 `@easyssh/app` 导出消费共享代码，不得使用其内部 `@/` 别名或跨目录相对路径；Desktop 不得导入 Web Dashboard 页面或所有者 API 客户端（远程隔离窗口既有白名单除外）。

## 工程实现约定

### 页面壳与布局原语

- 页头使用 `PageHeader`，管理页画布复用 `DashboardPageContent` + `workspace-constrained`；窄阅读/授权页使用 `workspace-reading`。
- 控制台和终端使用 `workspace-frame-inset` + `workspace-frame` 建立唯一工作区外壳，内容组件不重复套壳。
- 视觉与动效变量统一从 `src/styles/globals.css` 取用，不随意引入新颜色、圆角、阴影或动画时长；确需新增时同步更新 `docs/frontend-design.md`。

### 列表、表格与本地持久化

- 纵向业务列表使用 `ListScroll`；表格复用 `DataTable`、`useTablePreferences`、`usePageSelection`、`SelectionBar` 和 `TablePagination`。
- 列显隐与视图模式按表缓存于本地存储；多选行 ID 与业务数据仅保留在当前视图状态，不写入 `localStorage`。
- 后台刷新按稳定业务 ID 合并，保持滚动、焦点、列设置与当前页选择；条件或范围变化时清空旧选择。

### 终端停靠面板

- 区域尺寸、停靠位置、最大化、拖动和可见性统一由 `useTerminalPanelLayout` 管理，工具组件不自建拖动手柄或第二套位置状态。
- 工具操作通过 `PanelActions` 注入区域标题栏，路径、分类页签和主体内容留在工具内部。
- 实时读数与进度优先使用 `RollingNumber`，并确保终端画布不做缩放、拉伸或字符重排动画。

### 国际化与可访问性

- 中英文文案同步维护于 `src/i18n/messages/zh-CN` 和 `src/i18n/messages/en-US`，使用项目现有的单花括号插值（如 `{count}`）。
- 图标按钮提供 `aria-label` 和 `title`；状态颜色必须搭配文字、图标或可访问名称。
- 浮层关闭后焦点归还触发控件（触发项被删除时交给相邻项或新增入口）；快捷键避开输入框、编辑器、菜单、对话框与输入法合成态，不全局拦截 xterm / Monaco。

## 完成前检查

1. 页面是否只有一个主标题和一个工作区外壳，正文无多余解释性标签。
2. 区域是否只有一条标题栏，是否存在重复标题、路径或状态。
3. 移除边框后，内容分组和暗色表面层级是否仍然成立。
4. 刷新、筛选、分页和打开工具时，工具栏、表头、分页和焦点是否保持位置。
5. 长列表是否由正确的上级容器滚动，滚动条是否遮挡内容，浮层是否限制在视口内。
6. 加载、空数据、无匹配、失败、未配置和无权限状态是否可区分；写入成功与回读失败是否分离表达。
7. 窄屏、矮窗口、长名称、触控热区、多选和空区域是否有稳定行为。
8. 是否复用了已有变量和组件、遵守导入边界、删除了废弃实现。
9. 是否同步更新中英文文案、可访问名称与受影响的规范文档。
10. 用户未要求时，未擅自执行构建、测试或提交。
