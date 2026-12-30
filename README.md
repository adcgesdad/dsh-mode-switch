# dsh-mode-switch

在已有的 DeepSeek Harness 会话中切换标准、PTC、极简、创造或自定义模式。切换会重绑工具、提示词和技能，保留会话历史，不改变新会话的默认模式。

## 安装

需要 DSH `>=0.4.0-rc.1`。插件为纯 JavaScript，无构建步骤或额外运行时依赖。

安装当前检出的版本时，在 DSH 插件管理器中选择包含 `package.json` 的本地目录，或使用以下命令并替换路径。

```text
plugin_manager action=install_bundle target=<本地仓库绝对路径>
```

安装 GitHub 默认分支的版本：

```text
plugin_manager action=install_bundle target=github:adcgesdad/dsh-mode-switch
```

需要锁定版本时，追加 `#<已推送的完整提交 SHA>`。默认分支可能与本地开发分支不同。安装后重启 DSH，以便加载客户端模块。

## 使用

点击会话头部的模式按钮，选择目标模式。菜单支持 ↑、↓、Home、End、Enter 和 Esc。当前项显示勾选标记。每次打开菜单都会重新读取注册表，读取失败时点击「重新加载」。按钮和菜单优先显示注册名称，其次使用内置译名或模式 ID。

回合开始后，按钮会自动禁用，已打开的菜单会关闭。回合结束后可再次切换。若客户端未提供 `running` 字段，按钮仍可使用，宿主会在执行前独立检查回合状态。

| 命令 | 功能 |
| --- | --- |
| `/mode` | 查询实际模式和可用列表，提示记录冲突 |
| `/mode standard`、`/mode std`、`/mode 标准` | 标准 |
| `/mode ptc` | PTC |
| `/mode minimal`、`/mode min`、`/mode 极简` | 极简 |
| `/mode cordis`、`/mode creator`、`/mode 创造` | 创造 |

手输命令依次匹配完整 ID、注册名称、内置别名和唯一 ID 前缀。优先精确匹配 ID 的大小写。菜单使用保留参数 `/mode --id=<编码后的ID>` 严格匹配。目标被移除或加载失败时，重新打开菜单选择，不会自动改选相似项。

## 切换与恢复

- `index.js` 按 agent ID 排队处理命令。正在执行回合或无法读取回合状态时，仍可查询，不能重绑。
- 通过 `composedPreset()` 读取实际绑定，通过 `presetForSession()` 读取会话记录。两者冲突时拒绝切换。尚未写入选择事件的初始会话可以从已知绑定切换。
- `recompose()` 后写入 `agent-preset/selected`，再核对实际绑定和记录。若记录未更新、绑定仍是目标且回合空闲，尝试恢复原模式。不会覆盖检测到的外部变更。
- 出现持续的状态异常提示时，先执行 `/mode` 核对实际模式和记录。关闭提示不会修复冲突。
- `client.js` 通过 `remote.commands.execute` 使用同一个命令。按钮跟随会话投影，不提前假定切换成功。

切换使用 DSH 的 `agent.runMaintenance()`，新消息等待模式重绑、记录和必要的恢复结束后再启动回合。缺少该接口时只允许查询。此机制依赖 DSH 0.4 内部接口，不能恢复其他插件的临时状态。客户端等待响应最多 20 秒，超时不代表宿主已取消操作。请先用 `/mode` 核对状态。

## 开发与验证

使用 Node.js 24 或更新版本，在仓库根目录运行 `npm run check` 和 `npm test`。单元测试使用 Node 内置测试框架和模拟 DSH 服务，无需安装依赖。

GitHub Actions 在提交到 main 和创建或更新 PR 时执行语法检查与单元测试。

可选的 `npm run test:browser` 需要可解析的 Playwright 模块。将环境变量 `DSH_ASAR` 指向本机 DSH 的 `resources/app.asar`，`BROWSER_PATH` 可指定 Edge 或 Chromium 的可执行文件。脚本从安装包读取 React 模块，在独立页面验证菜单与宿主命令，使用模拟注册表和会话，不连接用户会话。

真实 DSH 验收使用 Windows、DSH 0.4.0-rc.2、Playwright 和本地固定响应模型。设置 `DSH_EXE` 和 `BROWSER_PATH` 后，运行 `npm run test:acceptance -- <上版ZIP> <候选ZIP>`。仅使用可信本地包，脚本会在独立临时目录安装、升级、卸载并重新安装插件。详见仓库中的 `ACCEPTANCE.md`。

## English

Switch a running DSH session's agent preset from the header or with `/mode <id>`. History is preserved. Install from a local checkout or the GitHub default branch and restart DSH. See [CHANGELOG.md](CHANGELOG.md) for changes.

## License

MIT
