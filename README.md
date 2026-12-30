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

依次匹配完整 ID、注册名称、内置别名和唯一 ID 前缀。优先精确匹配 ID 的大小写。多个候选项同时匹配时，请使用完整 ID。加载失败的模式会被过滤。

## 切换与恢复

- `index.js` 按 agent ID 排队处理命令。正在执行回合或无法读取回合状态时，仍可查询，不能重绑。
- 通过 `composedPreset()` 读取实际绑定，通过 `presetForSession()` 读取会话记录。两者冲突时拒绝切换。尚未写入选择事件的初始会话可以从已知绑定切换。
- `recompose()` 后写入 `agent-preset/selected`，再核对实际绑定和记录。若记录未更新、绑定仍是目标且回合空闲，尝试恢复原模式。不会覆盖检测到的外部变更。
- 出现持续的状态异常提示时，先执行 `/mode` 核对实际模式和记录。关闭提示不会修复冲突。
- `client.js` 通过 `remote.commands.execute` 使用同一个命令。按钮跟随会话投影，不提前假定切换成功。

插件依赖 DSH 0.4 的内部接口及同步事件投影。v1.3.0 在 0.4.0-rc.2 Web 环境完成会话验证。插件队列无法锁住 DSH 自身的新回合启动，失败恢复也无法保证恢复原模式下所有插件的临时状态。升级 DSH 后应在独立测试会话复核。

## 开发与验证

使用 Node.js 24 或更新版本，在仓库根目录运行 `npm run check` 和 `npm test`。单元测试使用 Node 内置测试框架和模拟 DSH 服务，无需安装依赖。

GitHub Actions 在提交到 main 和创建或更新 PR 时执行语法检查与单元测试。

可选的 `npm run test:browser` 需要可解析的 Playwright 模块。将环境变量 `DSH_ASAR` 指向本机 DSH 的 `resources/app.asar`，`BROWSER_PATH` 可指定 Edge 或 Chromium 的可执行文件。脚本从安装包读取 React 模块，在独立页面验证菜单与宿主命令，使用模拟注册表和会话，不连接用户会话。

完整 DSH 验收时，在独立测试会话依次切换四个模式，核对工具列表、历史消息、顶部标签、回合中拒绝切换以及重启后的记录。

## English

Switch a running DSH session's agent preset from the header or with `/mode <id>`. History is preserved. Install from a local checkout or the GitHub default branch and restart DSH. See [CHANGELOG.md](CHANGELOG.md) for changes.

## License

MIT
