import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/mock-dsh.js';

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
