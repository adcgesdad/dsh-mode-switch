import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './mock-dsh.js';

// Mode matching and aliases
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
  const { run, calls } = fixture();
  assert.match((await run('聊天')).text, /已切到聊天模式/);
  assert.match((await run('CHAT')).text, /已经是聊天模式/);
  assert.deepEqual(calls, ['chat']);
});

test('registered names appear in switch results and queries', async () => {
  const { presets, run } = fixture();
  presets.list = () => [{ id: 'custom', name: ' 自定义 ' }, { id: 'blank', name: ' ' }];
  assert.match((await run('custom')).text, /已切到自定义模式/);
  assert.match((await run('custom')).text, /已经是自定义模式/);
  const { text } = await run('');
  assert.match(text, /当前模式：自定义/);
  assert.match(text, /● 自定义  custom/);
  assert.match(text, /○ blank  blank/);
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

// Queries, switching and request queues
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
  const modes = ['chat', 'ptc', 'minimal', 'cordis', 'standard'];
  for (const id of modes) {
    assert.equal((await run(id)).kind, 'success');
    assert.equal(agent.ctx.live, id);
    assert.equal(agent.session.recorded, id);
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
  agent.busy = true;
  assert.equal((await run('ptc')).kind, 'error');
  assert.equal((await run('')).kind, 'success');
  assert.deepEqual(calls, []);
});

test('custom preset and unique prefix work, broken preset excluded', async () => {
  const { presets, run, calls } = fixture();
  presets.list = () => [{ id: 'custom' }, { id: 'bad', broken: 'failed' }];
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

// Maintenance, conflicts and rollback
test('competing work taking the maintenance slot prevents rebind', async () => {
  const { run, agent, calls } = fixture();
  agent.runMaintenance = () => { throw Error('active work'); };
  assert.match((await run('minimal')).text, /正在执行/);
  assert.deepEqual(calls, []);
});

test('maintenance covers publication, verification and recovery', async () => {
  const { run, agent, presets } = fixture();
  const stages = [];
  const bind = presets.recompose;
  presets.recompose = async (ctx, id) => {
    stages.push([id, agent.busy]);
    return bind(ctx, id);
  };
  agent.session.append = () => { stages.push(['record', agent.busy]); throw Error('disk'); };
  assert.equal((await run('ptc')).kind, 'error');
  assert.deepEqual(stages, [['ptc', true], ['record', true], ['standard', true]]);
  assert.equal(agent.ctx.live, agent.session.recorded);
  assert.equal(agent.busy, false);
});

test('unrecorded initial preset with a known binding is switchable', async () => {
  const { run, agent } = fixture();
  agent.session.recorded = null;
  assert.equal((await run('ptc')).kind, 'success');
  assert.equal(agent.session.recorded, 'ptc');
});

test('unknown live mode and conflicting records block writes', async () => {
  const { run, agent, calls } = fixture();
  agent.ctx.live = undefined;
  assert.match((await run('')).text, /记录模式（实际未知）：标准/);
  assert.equal((await run('standard')).kind, 'error');
  agent.ctx.live = 'minimal';
  assert.match((await run('')).text, /不一致/);
  assert.match((await run('standard')).text, /^\[ROLLBACK_FAILED\] /);
  assert.deepEqual(calls, []);
});

test('rejected rebind leaves the session untouched', async () => {
  const { run, presets, agent } = fixture();
  presets.recompose = async () => { throw Error('invalid'); };
  assert.equal((await run('ptc')).text, '切换失败：invalid');
  assert.equal(agent.ctx.live, 'standard');
  assert.deepEqual(agent.session.events, []);
});

test('failed rebind after mutation is recovered and queue still works', async () => {
  const { run, presets, agent } = fixture();
  const original = presets.recompose;
  presets.recompose = async (ctx, id) => {
    if (id !== 'ptc') return original(ctx, id);
    ctx.live = id;
    throw Error('partial');
  };
  assert.match((await run('ptc')).text, /已恢复/);
  assert.equal(agent.ctx.live, 'standard');
  assert.equal((await run('minimal')).kind, 'success');
});

test('cancellation during rebind restores the binding without recording', async () => {
  const { run, presets, agent, calls } = fixture();
  const original = presets.recompose;
  presets.recompose = async (ctx, id) => {
    agent.controller.abort();
    return original(ctx, id);
  };
  assert.match((await run('ptc')).text, /已恢复/);
  assert.deepEqual(calls, ['ptc', 'standard']);
  assert.deepEqual(agent.session.events, []);
});

test('rejected append restores binding without adding events', async () => {
  const { run, agent, calls } = fixture();
  agent.session.append = () => { throw Error('write'); };
  assert.match((await run('ptc')).text, /已恢复/);
  assert.deepEqual(calls, ['ptc', 'standard']);
  assert.equal(agent.session.events.length, 0);
});

test('rollback failure reported explicitly', async () => {
  const { run, presets, agent } = fixture();
  agent.session.append = () => { throw Error('write'); };
  const original = presets.recompose;
  presets.recompose = (ctx, id) => {
    if (id === 'standard') throw Error('restore');
    return original(ctx, id);
  };
  assert.match((await run('ptc')).text, /^\[ROLLBACK_FAILED\] .*恢复失败：restore/);
  assert.match((await run('standard')).text, /^\[ROLLBACK_FAILED\] /);
});

test('external changes during rebind are never overwritten', async () => {
  for (const change of [
    agent => { agent.ctx.live = 'other'; },
    agent => { agent.session.recorded = 'other'; },
  ]) {
    const { run, presets, agent, calls } = fixture();
    presets.recompose = async (ctx, id) => {
      calls.push(id);
      ctx.live = id;
      change(agent);
    };
    assert.match((await run('ptc')).text, /^\[ROLLBACK_FAILED\] /);
    assert.deepEqual(calls, ['ptc']);
    assert.deepEqual(agent.session.events, []);
  }
});

test('unexpected failures become error results and do not block later requests', async () => {
  const { presets, run } = fixture();
  const read = presets.composedPreset;
  presets.composedPreset = () => { throw Error('session closed'); };
  assert.match((await run('')).text, /模式命令失败：session closed/);
  assert.match((await run('ptc')).text, /模式命令失败：session closed/);
  presets.composedPreset = read;
  assert.equal((await run('ptc')).kind, 'success');
});
