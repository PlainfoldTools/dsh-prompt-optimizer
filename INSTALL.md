# 安装与卸载 dsh-prompt-optimizer

本包为 DeepSeek Harness（DSH）的 profile bundle，预构建的 `lib/` 随仓库提交，安装后**完全重启**宿主即可生效。

## 前置条件

- DSH 0.3.0-rc.2 或更新版本的 Web/Desktop 客户端（插件通过 `ConversationController.sendSession` 适配层拦截发送；宿主缺少该方法时功能停用并提示）
- 已在 DSH 中配置至少一个可用模型

## 从 GitHub 安装（Web Profile）

```sh
dsh plugin --profile web add "github:PlainfoldTools/dsh-prompt-optimizer"
# 等价：git+https://github.com/PlainfoldTools/dsh-prompt-optimizer.git
```

安装完成后重启 `dsh web` 进程。

## 从本地目录安装（开发调试）

```sh
dsh plugin --profile web add "dsh-prompt-optimizer@file:D:\Github\dsh\local-plugins\dsh-prompt-optimizer"
```

更新本地构建产物后，因为 `file:` 依赖按 spec 判等，需要重装并重启服务：

```sh
dsh plugin --profile web remove dsh-prompt-optimizer
dsh plugin --profile web add "dsh-prompt-optimizer@file:D:\Github\dsh\local-plugins\dsh-prompt-optimizer"
```

## 桌面端安装

1. 打开 **设置 → 插件 → 添加插件**。
2. 填入仓库地址：`https://github.com/PlainfoldTools/dsh-prompt-optimizer.git`。
3. 确认安装并完全退出重开应用。

## 验证安装

1. 打开任意普通会话，输入框右侧工具条（模型选择旁）出现「提示词优化」开关。
2. 打开 **设置 → 提示词优化**，可配置优化模型/推理强度、优化提示词、用户词库和各功能开关。
3. 开启当前会话开关后发送文本，输入框上方出现暂存框，支持编辑、撤销、取消和单次确认发送。

## 禁用与卸载

- **Web Profile**：
  ```sh
  dsh plugin --profile web remove dsh-prompt-optimizer
  ```
  重启 `dsh web` 后，开关、暂存框、设置页与拦截器全部移除，恢复纯原生 DSH 行为。
- **桌面端**：打开 **设置 → 插件**，停用或移除 `dsh-prompt-optimizer` 后完全重启应用。
- 浏览器 `localStorage` 中的偏好键前缀为 `dsh.promptOptimization`，卸载插件后如需彻底清理可在浏览器控制台删除该前缀键。
