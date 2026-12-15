# dsh-prompt-optimizer

DeepSeek Harness（DSH）的独立「提示词优化」插件（profile bundle）。安装并启用后，可在正式提交给主 Agent 之前先调用优化模型做纠错/优化，并放入可编辑暂存框确认后再发送；禁用或卸载插件后，DSH 原生输入框、快捷键、队列、会话与附件行为完全无变化。

## 功能特性

- **按会话开关**：输入框工具条右侧新增「提示词优化」开关（子代理会话与只读会话不显示）。关闭时原生发送按钮、Enter / Ctrl+Enter、队列、附件、命令行为完全不受影响。
- **暂存确认、撤销与单次发送**：开启时，第一次发送只调用优化模型（不启动主 Agent、不创建消息、不入队），结果放入输入框上方的可编辑暂存框：
  - **撤销**：将原始提示词放回暂存框，不发送。
  - **取消**：中止或关闭暂存框，解锁原输入框并保留原文与附件，不发送。
  - **发送**：仅由暂存框「发送」按钮触发最终提交，且只提交一次；运行中会话按确认时状态以 `queue` 模式进入现有队列。
- **失败保护与会话隔离**：优化失败或超时（60s）保留原文并提示，不自动发送；切换会话时草稿、暂存状态与迟到结果严格按 `sessionId` + 代次隔离。
- **设置面板（设置 → 提示词优化）**：
  - 复用 DSH 模型目录与推理强度（effort）选择，支持「使用会话模型」或独立选择模型。
  - 可编辑优化提示词并自动保存，支持「恢复默认提示词」。默认提示词严格限定只修正语音识别、全拼中文和英文拼写错误，不改动原意、句式、代码、路径、分支名、版本号与数字。
  - 「新会话默认开启」仅对开启后新建的空白会话生效，不篡改已有会话开关。
  - 「用户词库」支持添加、双击编辑、清空删除并自动保存。
  - 「参考会话历史」仅读取当前会话中已正式发送的用户消息及对应已确认的原稿（按 `rpcId` 关联），不跨会话、不包含继承父会话消息、不包含 Agent 回复、工具日志或未确认草稿。
  - **视觉感知图片规则**：仅当优化模型声明支持 `image` 输入模态时才将草稿图片及同会话历史图片传给优化请求；无论优化模型是否支持视觉，最终提交到主会话的附件均完整保留、不被剥离。

## 架构与核心扩展点依赖

本插件将全部业务逻辑、设置界面、多语言字典、暂存交互与 Host 优化路由完全收口在插件包内：

- **Host 半区（`lib/index.js`）**：注入 `webServer`、`llm`、`sessionQuery`、`attachments`，注册回环守卫路由 `POST /plugins/prompt-optimizer/optimize`（无工具调用、不创建会话消息）。
- **Client 半区（`lib/client.js`）**：注入 `slots`、`locale`、`sessions`、`conversation`、`remote`，挂载到：
  - `conversation.input.right`（会话开关）
  - `conversation.input.dock`（暂存确认框）
  - `settings.section`（设置页「提示词优化」）
  - 发送前拦截：在插件内包装共享 `ConversationController.sendSession`（不修改宿主源码或构建产物）

> **无宿主改动适配**：DSH 上游 `v0.3.0-rc.2` 的 `@deepseek-ai/dsh-client-ui-conversation` 没有公开的发送前拦截钩子。插件在 `src/submission-adapter.mjs` 里包装共享 `ConversationController.sendSession`：在 echo 与 `session.prompt()` 之前暂停发送，通过 `serializeDraftAttachments()` 读取附件，确认后按 `queue` 模式调用原方法且只提交一次，取消、会话中止或插件卸载时释放并恢复原方法。宿主缺少 `sendSession` 时插件不会崩溃或篡改 DOM，会在设置页显示提示并保持原生发送不变。

## 构建与测试

在 DSH 仓库内（`local-plugins/dsh-prompt-optimizer`）：

```sh
pnpm --ignore-workspace run build
pnpm --ignore-workspace test
```

预构建产物 `lib/index.js` 与 `lib/client.js` 随仓库提交，可直接通过 git 安装。

## 安装与卸载

详见 [INSTALL.md](./INSTALL.md)。
