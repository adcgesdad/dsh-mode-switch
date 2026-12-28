# dsh-mode-switch

在**已经开始的** DSH 会话里切换运行模式（标准 / PTC / 极简 / 创造）——不新开会话，上下文接着用。

DSH 官方把「选模式」限制在会话发出第一条消息之前。这个插件补上了中间那段：聊到一半想换工具集，直接切。

## 能做什么

- **会话头下拉**：会话标题右侧的工具区会多一个「模式」按钮，点开就是四个模式，当前那个打勾。
- **`/mode` 命令**：`/mode` 列出当前模式与可选项；`/mode minimal` 切过去。参数接受 id（`minimal`）、唯一前缀、或显示名（`极简`）。

切换是**原地重绑**：当前会话的工具、提示词段、技能换成新模式的那一套，历史消息一条不动。

## 安装

要求 DSH `>= 0.4.0-rc.1`（0.4.0-rc.1 实测通过）。纯 JS，无构建步骤、无运行时依赖。

从 Git 直接安装（推荐，无需先克隆）：

```
plugin_manager action=install_bundle target=github:adcgesdad/dsh-mode-switch
```

需要可复现时，在末尾加上版本 tag 或完整 commit SHA：

```
plugin_manager action=install_bundle target=github:adcgesdad/dsh-mode-switch#v1.1.0
```

DSH 的 Git 插件更新检查认完整 commit SHA；锁 tag 可以安装，但更新时建议改用新的完整 SHA 重新安装。

也可以先把仓库克隆到本机，再安装本地目录：

```bash
git clone https://github.com/adcgesdad/dsh-mode-switch.git
```

然后在 DSH 里安装这个本地包：

```
plugin_manager action=install_bundle target=<克隆下来的目录绝对路径>
```

装完重启一次 DSH（客户端那半随页面加载）。之后会话头就会出现「模式」。

## 用法

- 点会话头的「模式」→ 选一个 → 立即生效，右上角小字会回一句结果。
- 或者直接敲 `/mode`：

| 输入 | 行为 |
| --- | --- |
| `/mode` | 显示当前模式 + 可选列表 |
| `/mode ptc` | 切到 PTC |
| `/mode 极简` | 按显示名切 |

## 行为与边界

- **回合进行中不切**：如果我正在跑（`turnBoundary.openTurnStartSeq !== null`），`/mode` 会拒绝，免得工具在回合中途被抽走。等这一轮结束再切。
- **按会话串行**：同一会话的两次切换排队执行，不会交错重绑。
- **不改默认**：切换只影响当前会话，不动「新会话默认模式」这个设置。
- **旧调用只是历史**：之前用旧模式工具产生的调用记录不会重跑，切完之后新动作按新模式的工具集走。
- 极简模式本身就没什么工具；切进去之后下拉按钮还在（按钮在客户端），随时切回来。

## 它是怎么做到的

官方的锁在 `agentPresets.select()` 里：只要会话已经开过回合就拒绝。但注册表内部的 `recompose(ctx, id)` 本来就是给「已绑定」的 agent 重绑用的——它替换该会话的预设子树并广播 `tools/change`。插件走的是这条路。

切换成功后补写一条官方事件 `agent-preset/selected`，于是 `agentPreset` 投影和会话头标签都会跟着更新。

两个半边：

- **宿主半**（`index.js`）：注册 `/mode` 命令，解析目标 preset，调 `recompose`，串行化同一会话的切换。
- **客户端半**（`client.js`）：往 `conversation.session.header.utilities` 插一个按钮 + 菜单；点击时执行 `/mode <id>`，复用同一条宿主路径。

## 兼容性说明

插件依赖 DSH 内部接口（`agentPresets.recompose` / `presetForSession` / `agents.turnBoundaryOf` / 会话头 slot）。这些不是公开契约，DSH 大版本升级后可能失效——到时候看控制台报错，一般改两三行就能跟上。

- **0.4.0-rc.1 适配**：v0.4 起 `sessionProjections` 服务不再有 `stateOf()`，投影改由每个 key 的 handle 读、会话边界改从 `agents.turnBoundaryOf()` 读；客户端 `ctx.sessions.list` 已移除，当前模式改从 slot props 的 `useSessions` 读 `byId[sessionId].projectionValues.agentPreset`（与官方 `AgentPresetLabel` 同源）；`inject` 的远程服务名改为新的 `remote:agentPresets`。

## 目录

```
index.js          宿主半：/mode 命令
client.js         客户端半：会话头下拉
cordis.patch.yml  插件条目声明
locale/{zh,en}.json  插件管理里的名称与描述
icon.svg          图标
```

## License

MIT

---

### English

A DSH plugin that switches agent presets (standard / ptc / minimal / cordis) inside an **already running** session, keeping its context. Adds a mode dropdown in the session header and a `/mode <id>` command; both go through `agentPresets.recompose()`. Install directly from Git with `plugin_manager action=install_bundle target=github:adcgesdad/dsh-mode-switch` (or pin `#v1.1.0` / a full commit SHA), or clone the repository and pass its local absolute path; restart DSH once afterwards.
