/** DSH host. Keep internal service calls together to isolate version changes. */
export const inject = ['commands'];

const success = text => ({ kind: 'success', text });
const failure = text => ({ kind: 'error', text });
const describe = error => error instanceof Error ? error.message : String(error);
const validId = id => typeof id === 'string' && id.trim() !== '';

function createAdapter(ctx, agent) {
  const presets = ctx.get('agentPresets');
  const projection = key => ctx.get('sessionProjections')?.stateOf?.(agent.session, key);
  return {
    async roster() {
      const result = await presets?.list?.();
      const rows = Array.isArray(result) ? result : result?.presets;
      if (!Array.isArray(rows)) throw new Error('无法读取模式列表。');
      return rows.filter(p => validId(p?.id) && p.broken === undefined);
    },
    snapshot() {
      const live = presets?.composedPreset?.(agent.ctx);
      const recorded = typeof presets?.presetForSession === 'function'
        ? presets.presetForSession(agent.session) : projection('agentPreset');
      return { live, recorded };
    },
    turn() {
      try {
        const agents = ctx.get('agents');
        const boundary = typeof agents?.turnBoundaryOf === 'function'
          ? agents.turnBoundaryOf(agent.session) : projection('turnBoundary');
        const seq = boundary?.openTurnStartSeq;
        if (seq === null) return 'idle';
        return Number.isSafeInteger(seq) && seq >= 0 ? 'running' : 'unknown';
      } catch {
        return 'unknown';
      }
    },
    writable: typeof presets?.recompose === 'function' && typeof agent.session.append === 'function',
    recompose: id => presets.recompose(agent.ctx, id),
    // DSH 0.4 publishes synchronously. Await also supports an async append.
    record: id => agent.session.append('agent-preset/selected', { agentPreset: id }),
  };
}

function abnormal(state, reason) {
  const details = state ? `实际：${state.live ?? '未知'}，记录：${state.recorded ?? '无'}。` : '';
  return failure(`[ROLLBACK_FAILED] 模式状态异常。${details}${reason} 请重新检查当前会话。`);
}

async function recover(api, before, id, error) {
  const reason = describe(error);
  try {
    const now = api.snapshot();
    // An observer can throw after publication. Never undo a committed selection.
    if (now.live === id && now.recorded === id) return success(`已切到${label(id)}模式。`);
    if (now.recorded !== before.recorded) return abnormal(now, reason);
    if (now.live === before.live) return failure(`切换失败：${reason}`);
    // Do not overwrite an unrelated selection or disturb a newly started turn.
    if (now.live !== id || api.turn() !== 'idle') return abnormal(now, reason);
    await api.recompose(before.live);
    const restored = api.snapshot();
    if (restored.live !== before.live || restored.recorded !== before.recorded) {
      return abnormal(restored, reason);
    }
    return failure(`切换失败，已恢复原模式：${reason}`);
  } catch (recoveryError) {
    return abnormal(null, `${reason}；恢复失败：${describe(recoveryError)}`);
  }
}

async function performSwitch(api, before, id) {
  if (!validId(before.live) || !(before.recorded === null || validId(before.recorded))) {
    return failure('无法确认实际模式或会话记录，请检查 DSH 版本。');
  }
  if (before.recorded !== null && before.recorded !== before.live) {
    return abnormal(before, '实际模式与记录不一致。');
  }
  if (before.live === id) return success(`已经是${label(id)}模式，没有改动。`);
  if (!api.writable) return failure('模式服务暂不可用。');
  const turn = api.turn();
  if (turn === 'running') return failure('当前回合正在执行，请等待结束后再切换。');
  if (turn !== 'idle') return failure('无法确认会话状态，请检查 DSH 版本。');
  try {
    const switched = await api.recompose(id);
    const bound = api.snapshot();
    if (switched?.id !== id || bound.live !== id || bound.recorded !== before.recorded) {
      throw new Error('模式重绑结果异常。');
    }
    await api.record(id);
    const after = api.snapshot();
    if (after.live !== id || after.recorded !== id) throw new Error('模式记录未生效。');
    return success(`已切到${label(id)}模式。历史上下文保留。`);
  } catch (error) {
    return recover(api, before, id, error);
  }
}

const LABELS = {
  standard: '标准',
  ptc: 'PTC',
  minimal: '极简',
  cordis: '创造',
};

/** @param {string} id Preset identity. @returns Label for the reply text. */
function label(id) {
  return LABELS[id] ?? id;
}

function resolve(raw, presets) {
  const byId = presets.find((preset) => preset.id === raw);
  if (byId !== void 0) return byId;
  const prefix = presets.filter((preset) => preset.id.startsWith(raw));
  if (prefix.length === 1) return prefix[0];
  const byName = presets.filter((preset) => preset.name === raw);
  return byName.length === 1 ? byName[0] : void 0;
}

async function switchNow(api, wanted) {
  const roster = await api.roster();
  const state = api.snapshot();
  if (!wanted) return success(`当前模式：${label(state.live ?? '未知')}。可选：${roster.map(p => p.id).join(' / ')}`);
  const target = resolve(wanted.toLowerCase(), roster);
  if (!target) return failure('没有匹配的模式。');
  return performSwitch(api, state, target.id);
}

export function apply(ctx) {
  // Match DSH's own agent.id key. A rejected request must not poison the chain.
  const queues = new Map();
  ctx.effect(() => ctx.commands.register({
    name: 'mode',
    description: '查看或切换当前会话的运行模式',
    input: { hint: '<模式名>' },
    async handler({ agent, rawInput }) {
      const previous = queues.get(agent.id) ?? Promise.resolve();
      const task = previous.then(() => switchNow(createAdapter(ctx, agent), String(rawInput ?? '').trim()));
      const settled = task.catch(() => undefined);
      queues.set(agent.id, settled);
      try {
        return await task;
      } catch (error) {
        return failure(`模式命令失败：${describe(error)}`);
      } finally {
        if (queues.get(agent.id) === settled) queues.delete(agent.id);
      }
    },
  }), 'mode-switch: /mode command');
}
