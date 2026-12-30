import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/mock-dsh.js';

test('removed menu IDs cannot resolve by prefix, alias, name or case', async () => {
  const { presets, run, calls, agent } = fixture();
  presets.list = () => [{ id: 'minimal-plus' }, { id: 'other', name: 'custom' },
    { id: 'MIXED' }, { id: 'standard' }, { id: 'minimal', broken: 'removed' }];
  for (const id of ['minimal', 'custom', 'mixed', 'std', '']) {
    assert.equal((await run('--id=' + id)).kind, 'error');
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(agent.session.events, []);
  assert.equal((await run('miN')).kind, 'success');
  assert.deepEqual(calls, ['minimal-plus']);
});

test('encoded menu ID preserves exact case and punctuation', async () => {
  const { presets, run, agent } = fixture();
  const id = '项目 A/%';
  presets.list = () => [{ id }, { id: id.toLowerCase() }];
  assert.equal((await run('--id=' + encodeURIComponent(id))).kind, 'success');
  assert.equal(agent.ctx.live, id);
  assert.equal(agent.session.recorded, id);
});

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
