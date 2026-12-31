/** DSH host. Relies on the DSH 0.4 preset registry, maintenance and synchronous append contracts. */
export const inject = ['commands', 'agentPresets'];

const success = text => ({ kind: 'success', text });
const failure = text => ({ kind: 'error', text });
const describe = error => error instanceof Error ? error.message : String(error);

const names = new Map([
  ['standard', ['标准', 'std']],
  ['chat', ['聊天']],
  ['ptc', ['PTC']],
  ['minimal', ['极简', 'min']],
  ['cordis', ['创造', 'creator']],
]);
const label = ({ id, name }) => name?.trim() || names.get(id)?.[0] || id;
const normalize = value => value.trim().toLowerCase();

// DSH preserves only kind/text. The client keeps this marked warning on screen.
function abnormal(state, reason) {
  const details = state ? `实际：${state.live ?? '未知'}，记录：${state.recorded ?? '无'}。` : '';
  return failure(`[ROLLBACK_FAILED] 模式状态异常。${details}${reason} 请重新检查当前会话。`);
}

async function performSwitch(presets, agent, id, name, signal) {
  const read = () => ({
    live: presets.composedPreset(agent.ctx),
    recorded: presets.presetForSession(agent.session),
  });
  const before = read();
  if (before.live === undefined) return failure('当前会话没有绑定模式，无法切换。');
  if (before.recorded !== null && before.recorded !== before.live) {
    return abnormal(before, '实际模式与记录不一致。');
  }
  if (before.live === id) return success(`已经是${name}模式，没有改动。`);
  try {
    await presets.recompose(agent.ctx, id);
    signal.throwIfAborted();
    // DSH's own selection on a blank session does not take the maintenance slot.
    const bound = read();
    if (bound.live !== id || bound.recorded !== before.recorded) throw new Error('模式重绑结果异常。');
    // Synchronous: either committed or rejected before the log changes.
    agent.session.append('agent-preset/selected', { agentPreset: id });
    return success(`已切到${name}模式。历史上下文保留。`);
  } catch (error) {
    const reason = describe(error);
    try {
      const now = read();
      if (now.recorded !== before.recorded) return abnormal(now, reason);
      if (now.live === before.live) return failure(`切换失败：${reason}`);
      if (now.live !== id) return abnormal(now, reason);
      await presets.recompose(agent.ctx, before.live);
      const restored = read();
      if (restored.live !== before.live || restored.recorded !== before.recorded) {
        return abnormal(restored, reason);
      }
      return failure(`切换失败，已恢复原模式：${reason}`);
    } catch (recoveryError) {
      return abnormal(null, `${reason}；恢复失败：${describe(recoveryError)}`);
    }
  }
}

function candidates(input, roster) {
  // A stale menu selection must never fall back to a name, alias or prefix.
  if (input.startsWith('--id=')) {
    const encoded = input.slice(5);
    return roster.filter(p => encodeURIComponent(p.id) === encoded);
  }
  const key = input.toLowerCase();
  for (const matches of [
    p => p.id === input,
    p => normalize(p.id) === key,
    p => typeof p.name === 'string' && normalize(p.name) === key,
    p => names.get(p.id)?.some(alias => alias.toLowerCase() === key),
    p => normalize(p.id).startsWith(key),
  ]) {
    const found = roster.filter(matches);
    if (found.length) return found;
  }
  return [];
}

async function switchNow(presets, agent, wanted) {
  const roster = (await presets.list()).filter(p => p.broken === undefined);
  if (!wanted) {
    const live = presets.composedPreset(agent.ctx);
    const recorded = presets.presetForSession(agent.session);
    const current = live ?? recorded;
    const lines = [`${live ? '当前模式' : '记录模式（实际未知）'}：${label(roster.find(p => p.id === current) ?? { id: current ?? '未知' })}`];
    if (live && recorded && live !== recorded) lines.push(`记录模式：${recorded}（与实际不一致）`);
    lines.push('可用模式');
    for (const preset of roster) lines.push(`${preset.id === current ? '●' : '○'} ${label(preset)}  ${preset.id}`);
    lines.push('使用 /mode <模式名> 切换');
    return success(lines.join('\n'));
  }
  const found = candidates(wanted, roster);
  if (!found.length) return failure(`未找到模式「${wanted}」。可选：${roster.map(p => p.id).join(' / ')}`);
  if (found.length > 1) return failure(`匹配到多个模式，请输入完整 ID：${found.map(p => p.id).join(' / ')}`);
  // DSH admits maintenance only when truly idle and defers wakes until recovery settles.
  const preset = found[0];
  try {
    return agent.runMaintenance(signal => performSwitch(presets, agent, preset.id, label(preset), signal));
  } catch {
    return failure('当前会话正在执行，请等待结束后再切换。');
  }
}

export function apply(ctx) {
  // Match DSH's own agent.id key. A rejected request must not poison the chain.
  const queues = new Map();
  ctx.commands.register({
    name: 'mode',
    description: '查看或切换当前会话的运行模式',
    input: { hint: '<模式名>' },
    async handler({ agent, rawInput }) {
      const previous = queues.get(agent.id) ?? Promise.resolve();
      const task = previous
        .then(() => switchNow(ctx.agentPresets, agent, rawInput.trim()))
        .catch(error => failure(`模式命令失败：${describe(error)}`));
      queues.set(agent.id, task);
      try {
        return await task;
      } finally {
        if (queues.get(agent.id) === task) queues.delete(agent.id);
      }
    },
  });
}
