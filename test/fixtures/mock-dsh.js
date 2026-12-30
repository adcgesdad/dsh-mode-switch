import { apply } from '../../index.js';

export function fixture() {
  const makeAgent = id => ({
    id, ctx: { live: 'standard' },
    runMaintenance: job => job(new AbortController().signal),
    session: {
      recorded: 'standard', boundary: { openTurnStartSeq: null }, events: [],
      append(type, data) {
        this.events.push({ type, data });
        this.recorded = data.agentPreset;
      },
    },
  });
  const agent = makeAgent('a');
  const calls = [];
  const presets = {
    list: () => ['standard', 'minimal', 'ptc', 'cordis'].map(id => ({ id })),
    composedPreset: ctx => ctx.live,
    presetForSession: session => session.recorded,
    async recompose(ctx, id) {
      calls.push(id);
      ctx.live = id;
      return { id };
    },
  };
  const services = { agentPresets: presets, agents: { turnBoundaryOf: s => s.boundary } };
  let handler;
  apply({
    get: name => services[name],
    effect: run => run(),
    commands: { register(command) { handler = command.handler; } },
  });
  const run = (rawInput, target = agent) => handler({ agent: target, rawInput });
  return { run, agent, presets, calls, services, makeAgent };
}
