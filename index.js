/** DSH host. Keep internal service calls together to isolate version changes. */
export const inject = ['commands'];

const success = text => ({ kind: 'success', text });
// DSH preserves only kind/text. Keep the category for diagnostics in command history.
const failure = (code, message) => ({ kind: 'error', text: `[${code}] ${message}` });
const describe = error => error instanceof Error ? error.message : String(error);
const validId = id => typeof id === 'string' && id.trim() !== '';

function createAdapter(ctx, agent) {
  const presets = ctx.get('agentPresets');
  return {
    async roster() {
      const result = await presets?.list?.();
      const rows = Array.isArray(result) ? result : result?.presets;
      if (!Array.isArray(rows)) throw new Error('无法读取模式列表。');
      return rows.filter(p => validId(p?.id) && p.broken === undefined);
    },
    snapshot() {
      const live = presets?.composedPreset?.(agent.ctx);
      const recorded = presets?.presetForSession?.(agent.session);
      return { live, recorded };
    },
    turn() {
      try {
        const boundary = ctx.get('agents')?.turnBoundaryOf?.(agent.session);
        const seq = boundary?.openTurnStartSeq;
        if (seq === null) return 'idle';
        return Number.isSafeInteger(seq) && seq >= 0 ? 'running' : 'unknown';
      } catch {
        return 'unknown';
      }
    },
    writable: typeof presets?.recompose === 'function' && typeof agent.session.append === 'function',
    maintain: typeof agent.runMaintenance === 'function' ? job => agent.runMaintenance(job) : null,
    recompose: id => presets.recompose(agent.ctx, id),
    // DSH 0.4 publishes synchronously. Await also supports an async append.
    record: id => agent.session.append('agent-preset/selected', { agentPreset: id }),
  };
}

function abnormal(state, reason) {
  const details = state ? `实际：${state.live ?? '未知'}，记录：${state.recorded ?? '无'}。` : '';
  return failure('ROLLBACK_FAILED', `模式状态异常。${details}${reason} 请重新检查当前会话。`);
}

async function recover(api, before, id, stage, error) {
  const reason = describe(error);
  try {
    const now = api.snapshot();
    // An observer can throw after publication. Never undo a committed selection.
    if (now.live === id && now.recorded === id) return success(`已切到${label(id)}模式。`);
    if (now.recorded !== before.recorded) return abnormal(now, reason);
    if (now.live === before.live) return failure(stage, `切换失败：${reason}`);
    // Do not overwrite an unrelated selection or disturb a newly started turn.
    if (now.live !== id || api.turn() !== 'idle') return abnormal(now, reason);
    await api.recompose(before.live);
    const restored = api.snapshot();
    if (restored.live !== before.live || restored.recorded !== before.recorded) {
      return abnormal(restored, reason);
    }
    return failure(stage, `切换失败，已恢复原模式：${reason}`);
  } catch (recoveryError) {
    return abnormal(null, `${reason}；恢复失败：${describe(recoveryError)}`);
  }
}

async function performSwitch(api, id, signal) {
  const before = api.snapshot();
  if (!validId(before.live) || !(before.recorded === null || validId(before.recorded))) {
    return failure('REGISTRY_UNAVAILABLE', '无法确认实际模式或会话记录，请检查 DSH 版本。');
  }
  if (before.recorded !== null && before.recorded !== before.live) {
    return abnormal(before, '实际模式与记录不一致。');
  }
  if (before.live === id) return success(`已经是${label(id)}模式，没有改动。`);
  if (!api.writable) return failure('REGISTRY_UNAVAILABLE', '模式服务暂不可用。');
  if (signal.aborted || api.turn() !== 'idle') return failure('TURN_UNKNOWN', '无法确认会话空闲，未切换。');
  let stage = 'RECOMPOSE_FAILED';
  try {
    const switched = await api.recompose(id);
    signal.throwIfAborted();
    const bound = api.snapshot();
    if (switched?.id !== id || bound.live !== id || bound.recorded !== before.recorded) {
      throw new Error('模式重绑结果异常。');
    }
    stage = 'RECORD_FAILED';
    await api.record(id);
    const after = api.snapshot();
    if (after.live !== id || after.recorded !== id) throw new Error('模式记录未生效。');
    return success(`已切到${label(id)}模式。历史上下文保留。`);
  } catch (error) {
    return recover(api, before, id, stage, error);
  }
}

const names = new Map([
  ['standard', ['标准', 'std']],
  ['chat', ['Chat']],
  ['ptc', ['PTC']],
  ['minimal', ['极简', 'min']],
  ['cordis', ['创造', 'creator']],
]);
const label = id => names.get(id)?.[0] ?? id;
const normalize = value => typeof value === 'string' ? value.trim().toLowerCase() : '';

function candidates(input, roster) {
  const key = normalize(input);
  for (const matches of [
    p => p.id === input,
    p => normalize(p.id) === key,
    p => normalize(p.name) === key,
    p => names.get(p.id)?.some(alias => normalize(alias) === key),
    p => normalize(p.id).startsWith(key),
  ]) {
    const found = roster.filter(matches);
    if (found.length) return found;
  }
  return [];
}

async function switchNow(api, wanted) {
  let roster;
  try {
    roster = await api.roster();
  } catch (error) {
    return failure('REGISTRY_UNAVAILABLE', describe(error));
  }
  if (!wanted) {
    const state = api.snapshot();
    const current = state.live ?? state.recorded;
    const lines = roster.map(({ id, name }) =>
      `${id === current ? '●' : '○'} ${name || label(id)}  ${id}`);
    return success([
      `${state.live ? '当前模式' : '记录模式（实际未知）'}：${label(current ?? '未知')}`,
      ...(state.live && state.recorded && state.live !== state.recorded
        ? [`记录模式：${state.recorded}（与实际不一致）`] : []),
      '可用模式', ...lines, '使用 /mode <模式名> 切换',
    ].join('\n'));
  }
  // Menu choices are identities, never abbreviations. A stale item must fail closed.
  const found = wanted.startsWith('--id=')
    ? roster.filter(p => encodeURIComponent(p.id) === wanted.slice(5))
    : candidates(wanted, roster);
  if (!found.length) return failure('PRESET_NOT_FOUND', `未找到模式「${wanted}」。可选：${roster.map(p => p.id).join(' / ')}`);
  if (found.length > 1) return failure('PRESET_AMBIGUOUS', `匹配到多个模式，请输入完整 ID：${found.map(p => p.id).join(' / ')}`);
  const turn = api.turn();
  if (turn === 'running') return failure('TURN_RUNNING', '当前回合正在执行，请等待结束后再切换。');
  if (turn !== 'idle') return failure('TURN_UNKNOWN', '无法确认会话状态，请检查 DSH 版本。');
  if (!api.maintain) return failure('MAINTENANCE_UNAVAILABLE', '此版本无法保护模式切换，未修改会话。');
  // DSH defers incoming wakes until this job (including recovery) has settled.
  try {
    return await api.maintain(signal => performSwitch(api, found[0].id, signal));
  } catch (error) {
    return failure('MAINTENANCE_FAILED', `无法完成会话维护，请用 /mode 核对状态。${describe(error)}`);
  }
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
      const task = previous
        .then(() => switchNow(createAdapter(ctx, agent), String(rawInput ?? '').trim()))
        .catch(error => failure('COMMAND_FAILED', `模式命令失败：${describe(error)}`));
      queues.set(agent.id, task);
      try {
        return await task;
      } finally {
        if (queues.get(agent.id) === task) queues.delete(agent.id);
      }
    },
  }), 'mode-switch: /mode command');
}
