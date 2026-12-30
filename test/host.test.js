import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/mock-dsh.js';

test('a rejected lookup does not poison a queued switch', async () => {
  const { run, presets, calls } = fixture();
  const list = presets.list;
  presets.list = async () => {
    presets.list = list;
    throw Error('offline');
  };
  const [first, second] = await Promise.all([run('ptc'), run('minimal')]);
  assert.equal(first.kind, 'error');
  assert.equal(second.kind, 'success');
  assert.deepEqual(calls, ['minimal']);
});

test('all built-ins switch without altering history', async () => {
  const { run, agent } = fixture();
  agent.session.events.push({ type: 'message' });
  const modes = ['ptc', 'minimal', 'cordis', 'standard'];
  for (const id of modes) {
    assert.equal((await run(id)).kind, 'success');
    assert.equal(agent.ctx.live, id);
  }
  assert.deepEqual(agent.session.events[0], { type: 'message' });
  const selected = agent.session.events.filter(e => e.type === 'agent-preset/selected');
  assert.deepEqual(selected.map(e => e.data.agentPreset), modes);
});

test('query, same mode and invalid names never rebind', async () => {
  const { run, calls } = fixture();
  assert.match((await run('')).text, /标准/);
  assert.equal((await run('standard')).kind, 'success');
  assert.equal((await run('missing')).kind, 'error');
  assert.deepEqual(calls, []);
});

test('active turn blocks writes but allows queries', async () => {
  const { run, agent, calls } = fixture();
  agent.session.boundary.openTurnStartSeq = 0;
  assert.equal((await run('ptc')).kind, 'error');
  assert.equal((await run('')).kind, 'success');
  assert.deepEqual(calls, []);
});

test('custom preset and unique prefix work, broken preset excluded', async () => {
  const { presets, run, calls } = fixture();
  presets.list = () => ({ presets: [{ id: 'custom' }, { id: 'bad', broken: 'failed' }] });
  assert.equal((await run('bad')).kind, 'error');
  assert.equal((await run('cus')).kind, 'success');
  assert.deepEqual(calls, ['custom']);
});

test('same agent queues, different agents proceed independently', async () => {
  const { presets, run, makeAgent, calls } = fixture();
  const gate = Promise.withResolvers();
  const original = presets.recompose;
  presets.recompose = async (ctx, id) => {
    if (id === 'ptc') await gate.promise;
    return original(ctx, id);
  };
  const first = run('ptc');
  const second = run('minimal');
  await run('cordis', makeAgent('b'));
  assert.deepEqual(calls, ['cordis']);
  gate.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(calls, ['cordis', 'ptc', 'minimal']);
});
