import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/mock-dsh.js';

test('chat display name matches the menu without changing its ID', async () => {
  const { presets, run, calls } = fixture();
  presets.list = () => [{ id: 'chat' }];
  assert.match((await run('CHAT')).text, /Chat/);
  assert.deepEqual(calls, ['chat']);
});

test('Chinese names, abbreviations and English aliases', async () => {
  const { run, agent } = fixture();
  for (const [arg, id] of Object.entries({
    ' PTC ': 'ptc', 极简: 'minimal', std: 'standard', 创造: 'cordis',
    min: 'minimal', Creator: 'cordis', 标准: 'standard',
  })) {
    assert.equal((await run(arg)).kind, 'success');
    assert.equal(agent.ctx.live, id);
  }
});

test('custom ID precedes alias, name precedes prefix, original case retained', async () => {
  const { presets, calls, run } = fixture();
  presets.list = () => [{ id: 'minimal' }, { id: 'min' }, { id: 'MyMode', name: 'Mini' }];
  await run('MIN');
  await run('mini');
  assert.deepEqual(calls, ['min', 'MyMode']);
});

test('ambiguous prefix lists candidates without switching', async () => {
  const { presets, calls, run } = fixture();
  presets.list = () => [{ id: 'minimal' }, { id: 'minimal-plus' }];
  assert.match((await run('mi')).text, /多个.*minimal.*minimal-plus/);
  assert.deepEqual(calls, []);
});
