/**
 * dsh-mode-switch — host half.
 *
 * Registers `/mode`, which rebinds the running session's agent preset without
 * starting a new session: `agentPresets.recompose()` swaps the preset group's
 * plugin tree (tools, prompt sections, skills) and emits `tools/change`; the
 * `agent-preset/selected` event is appended so the `agentPreset` projection —
 * and with it the header label — follows the switch.
 *
 * The official `select()` refuses anything but a blank session. That lock is a
 * UI policy, not a mechanism limit: recompose() itself rebinds an already bound
 * scope. What recompose() does NOT check is whether a turn is in flight, so this
 * plugin refuses mid-turn switches itself and serializes switches per agent.
 *
 * @module dsh-mode-switch
 */

/** Row labels for the shipped presets; unknown presets fall back to their id. */
const LABELS = {
  standard: '标准',
  ptc: 'PTC',
  minimal: '极简',
  cordis: '创造',
};

/** @param {string} id Preset identity. @returns Label for the reply text. */
function labelOf(id) {
  return LABELS[id] ?? id;
}

/*
 * Only `commands` is required. `agentPresets` and `sessionProjections` are looked
 * up per use: a required injection that never resolves leaves this entry in
 * `loading`, and the desktop shell treats an unactivated boot entry as fatal —
 * a plugin that cannot start must never cost the whole app.
 */
export const inject = ['commands'];

/**
 * @param ctx Root plugin context.
 */
export function apply(ctx) {
  /** Per-agent switch chain, so two picks in one tick cannot interleave rebinds. */
  const queues = new Map();

  /**
   * Read the roster the way the shipped pickers do: broken presets are not
   * offered, because they cannot compose a session.
   * @param presets Registry service.
   * @returns Selectable presets.
   */
  async function options(presets) {
    /* Host `list()` answers a bare array; the Remote roster wraps it in `presets`. */
    const roster = await presets.list();
    const rows = Array.isArray(roster) ? roster : (roster?.presets ?? []);
    return rows.filter((preset) => preset.broken === void 0);
  }

  /**
   * Resolve one argument against the roster: exact id first, then a unique id
   * prefix, then a unique display name.
   * @param raw Argument text.
   * @param presets Selectable presets.
   * @returns The preset, or undefined when nothing (or more than one) matches.
   */
  function resolve(raw, presets) {
    const byId = presets.find((preset) => preset.id === raw);
    if (byId !== void 0) return byId;
    const prefix = presets.filter((preset) => preset.id.startsWith(raw));
    if (prefix.length === 1) return prefix[0];
    const byName = presets.filter((preset) => preset.name === raw);
    return byName.length === 1 ? byName[0] : void 0;
  }

  /** @param text Reply body. @returns A command success. */
  const success = (text) => ({ kind: 'success', text });
  /** @param text Reply body. @returns A command failure. */
  const failure = (text) => ({ kind: 'error', text });

  /**
   * Read the preset a session currently runs under. The v0.4 registry exposes
   * `presetForSession()` (recorded selection) and `composedPreset()` (the
   * revision a live Agent is bound to); older builds only had the projection,
   * whose read moved from the service onto a per-key handle.
   * @param presets Registry service.
   * @param agent Target agent.
   * @returns Preset id, or undefined when none can be read.
   */
  function readCurrent(presets, agent) {
    if (typeof presets.presetForSession === 'function') {
      const recorded = presets.presetForSession(agent.session);
      if (typeof recorded === 'string') return recorded;
    }
    if (typeof presets.composedPreset === 'function') {
      const composed = presets.composedPreset(agent.ctx);
      if (typeof composed === 'string') return composed;
    }
    const projections = ctx.get('sessionProjections');
    if (projections !== void 0 && typeof projections.stateOf === 'function') {
      const value = projections.stateOf(agent.session, 'agentPreset');
      if (typeof value === 'string') return value;
    }
    return void 0;
  }

  /**
   * Read the session's turn boundary. v0.4 moved it from a session projection
   * onto the agents service (`agents.turnBoundaryOf`).
   * @param agent Target agent.
   * @returns Boundary projection, or undefined when unavailable.
   */
  function readBoundary(agent) {
    const agents = ctx.get('agents');
    if (agents !== void 0 && typeof agents.turnBoundaryOf === 'function') {
      return agents.turnBoundaryOf(agent.session);
    }
    const projections = ctx.get('sessionProjections');
    if (projections !== void 0 && typeof projections.stateOf === 'function') {
      return projections.stateOf(agent.session, 'turnBoundary');
    }
    return void 0;
  }

  /**
   * Perform one switch on one agent.
   * @param agent Target agent.
   * @param wanted Argument text, empty for a status read.
   * @returns The command result.
   */
  async function switchNow(agent, wanted) {
    const presets = ctx.get('agentPresets');
    if (presets === void 0 || typeof presets.recompose !== 'function') {
      return failure('这台机器上没有模式注册表（agentPresets），切不了。');
    }
    const roster = await options(presets);
    /* A trimmed composition may omit the projection; the roster still answers. */
    const current = readCurrent(presets, agent);
    if (wanted === '') {
      const lines = roster.map(
        (preset) => `${preset.id}（${labelOf(preset.id)}）${preset.id === current ? ' ← 当前' : ''}`,
      );
      return success(`当前模式：${labelOf(current ?? '未知')}。可选：\n${lines.join('\n')}`);
    }
    const target = resolve(wanted, roster);
    if (target === void 0) {
      return failure(`没有匹配的模式「${wanted}」。可选：${roster.map((preset) => preset.id).join(' / ')}`);
    }
    if (target.id === current) return success(`已经是${labelOf(target.id)}模式，没有改动。`);
    const boundary = readBoundary(agent);
    if (boundary !== void 0 && boundary.openTurnStartSeq !== null) {
      return failure('这一轮还在跑：等它结束再切，免得工具在回合中途被换掉。');
    }
    const switched = await presets.recompose(agent.ctx, target.id);
    agent.session.append('agent-preset/selected', { agentPreset: switched.id });
    return success(`已切到${labelOf(switched.id)}模式。历史上下文照旧，下一轮起按新模式的工具与提示词执行。`);
  }

  ctx.effect(
    () =>
      ctx.commands.register({
        name: 'mode',
        description: '切换当前会话的运行模式（standard / ptc / minimal / cordis）',
        input: { hint: '<模式名>' },
        handler: async ({ agent, rawInput }) => {
          const wanted = String(rawInput ?? '').trim().toLowerCase();
          const previous = queues.get(agent.id) ?? Promise.resolve();
          const task = previous.then(() => switchNow(agent, wanted));
          const settled = task.catch(() => void 0);
          queues.set(agent.id, settled);
          try {
            return await task;
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            return failure(`切换失败：${reason}`);
          } finally {
            if (queues.get(agent.id) === settled) queues.delete(agent.id);
          }
        },
      }),
    'mode-switch: /mode command',
  );
}
