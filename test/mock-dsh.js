import { apply } from '../index.js';

export function fixture() {
  const makeAgent = id => ({
    id, ctx: { live: 'standard' }, busy: false, controller: new AbortController(),
    runMaintenance(job) {
      if (this.busy) throw Error(`agent "${id}" already has active work`);
      this.busy = true;
      return (async () => {
        try { return await job(this.controller.signal); }
        finally { this.busy = false; }
      })();
    },
    session: {
      recorded: 'standard', events: [],
      append(type, data) {
        this.events.push({ type, data });
        this.recorded = data.agentPreset;
      },
    },
  });
  const agent = makeAgent('a');
  const calls = [];
  const presets = {
    list: async () => ['standard', 'chat', 'minimal', 'ptc', 'cordis'].map(id => ({ id })),
    composedPreset: ctx => ctx.live,
    presetForSession: session => session.recorded,
    async recompose(ctx, id) {
      await presets.before?.(ctx, id);
      calls.push(id);
      ctx.live = id;
      await presets.after?.(ctx, id);
    },
  };
  let handler;
  apply({
    agentPresets: presets,
    commands: { register(command) { handler = command.handler; } },
  });
  const run = (rawInput, target = agent) => handler({ agent: target, rawInput });
  return { run, agent, presets, calls, makeAgent };
}
