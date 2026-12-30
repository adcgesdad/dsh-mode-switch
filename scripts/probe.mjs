// Test-only observer. Loaded by the isolated Web profile, never included in the ZIP.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const inject = ['agents', 'agentPresets', 'commands'];
export function apply(ctx) {
  const dir = process.env.DMS_TEST_DIR;
  if (!dir || process.env.DSH_HOME !== join(dir, 'home')) throw Error('requires an isolated test profile');
  const report = data => appendFileSync(join(dir, 'events.jsonl'), JSON.stringify(data) + '\n');
  const race = join(dir, 'race');
  let active, fired = false, attempted = false;
  function state(agent) {
    return {
      id: agent.id, live: ctx.agentPresets.composedPreset(agent.ctx),
      recorded: ctx.agentPresets.presetForSession(agent.session),
    };
  }
  ctx.on('session/event', (session, event) => {
    const agent = ctx.agents.get(session.id);
    if (!agent) return;
    active = agent;
    if (!['turn/start', 'turn/end', 'command/done', 'agent-preset/selected'].includes(event.type)) return;
    const history = session.log.filter(e =>
      ['user/message', 'assistant/message', 'tool/result'].includes(e.type));
    report({ ...state(agent), type: event.type, seq: event.seq, history });
    if (event.type === 'turn/start' && !attempted && !existsSync(race) && existsSync(join(dir, 'active-check'))) {
      attempted = true;
      queueMicrotask(async () => {
        const reply = await ctx.commands.execute(agent, '/mode ptc', [], new AbortController().signal);
        report({ ...state(agent), type: 'while-running', result: reply?.result });
      });
    }
  });
  // Force a wake at the real tools/change notification, before recompose returns.
  ctx.on('tools/change', () => {
    if (fired || !active || !existsSync(race)) return;
    const current = state(active);
    if (current.live !== readFileSync(race, 'utf8') || current.live === current.recorded) return;
    fired = true;
    report({ ...current, type: 'race' });
    active.followup({ id: randomUUID(), role: 'user', source: { kind: 'user' },
      content: [{ type: 'text', text: 'race-followup' }] });
  });
}
