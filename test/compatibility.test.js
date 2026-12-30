import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/mock-dsh.js';

test('competing work taking the maintenance slot prevents rebind', async () => {
  const { run, agent, calls } = fixture();
  agent.runMaintenance = () => { throw Error('active work'); };
  assert.equal((await run('minimal')).kind, 'error');
  assert.deepEqual(calls, []);
});

test('maintenance covers publication, verification and recovery', async () => {
  const { run, agent, presets } = fixture();
  let held = false;
  const stages = [];
  agent.runMaintenance = async job => {
    held = true;
    try { return await job(new AbortController().signal); }
    finally { held = false; }
  };
  const bind = presets.recompose;
  presets.recompose = async (ctx, id) => {
    stages.push([id, held]);
    return bind(ctx, id);
  };
  agent.session.append = () => { stages.push(['record', held]); throw Error('disk'); };
  assert.equal((await run('ptc')).kind, 'error');
  assert.deepEqual(stages, [['ptc', true], ['record', true], ['standard', true]]);
  assert.equal(agent.ctx.live, agent.session.recorded);
  assert.equal(held, false);
});

test('unknown or malformed turn state fails closed', async () => {
  const { run, services, calls } = fixture();
  for (const boundary of [undefined, null, {}, { openTurnStartSeq: '0' }]) {
    services.agents.turnBoundaryOf = () => boundary;
    assert.match((await run('ptc')).text, /无法确认/);
  }
  services.agents.turnBoundaryOf = () => { throw Error('unavailable'); };
  assert.equal((await run('ptc')).kind, 'error');
  assert.deepEqual(calls, []);
});

test('unrecorded initial preset with a known binding is switchable', async () => {
  const { run, agent } = fixture();
  agent.session.recorded = null;
  assert.equal((await run('ptc')).kind, 'success');
});

for (const key of ['agents', 'presetForSession', 'composedPreset', 'recompose', 'append', 'runMaintenance']) {
  test(`missing ${key} blocks writes without disabling queries`, async () => {
    const { run, agent, services, presets, calls } = fixture();
    delete services[key];
    delete presets[key];
    delete agent.session[key];
    delete agent[key];
    assert.equal((await run('')).kind, 'success');
    assert.equal((await run('ptc')).kind, 'error');
    assert.deepEqual(calls, []);
  });
}

test('unknown live mode and conflicting records block writes', async () => {
  const { run, agent, calls } = fixture();
  for (const live of [undefined, 'minimal']) {
    agent.ctx.live = live;
    assert.equal((await run('standard')).kind, 'error');
  }
  assert.deepEqual(calls, []);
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

test('rejected append restores binding without adding events', async () => {
  const { run, agent, calls } = fixture();
  agent.session.append = async () => { throw Error('write'); };
  assert.match((await run('ptc')).text, /已恢复/);
  assert.deepEqual(calls, ['ptc', 'standard']);
  assert.equal(agent.session.events.length, 0);
});

test('throw after committed append never rolls back', async () => {
  const { run, agent, calls } = fixture();
  agent.session.append = () => { agent.session.recorded = 'ptc'; throw Error('observer'); };
  assert.equal((await run('ptc')).kind, 'success');
  assert.deepEqual(calls, ['ptc']);
});

test('rollback failure reported explicitly', async () => {
  const { run, presets, agent } = fixture();
  agent.session.append = () => { throw Error('write'); };
  const original = presets.recompose;
  presets.recompose = (ctx, id) => {
    if (id === 'standard') throw Error('restore');
    return original(ctx, id);
  };
  assert.match((await run('ptc')).text, /ROLLBACK_FAILED/);
  assert.equal((await run('standard')).kind, 'error');
});

test('no rollback during a new turn or over an external binding', async () => {
  for (const mode of ['turn', 'external']) {
    const { run, agent, calls } = fixture();
    agent.session.append = () => {
      if (mode === 'turn') agent.session.boundary.openTurnStartSeq = 2;
      else agent.ctx.live = 'other';
      throw Error('write');
    };
    assert.match((await run('ptc')).text, /状态异常/);
    assert.deepEqual(calls, ['ptc']);
  }
});

test('unavailable registry does not poison subsequent requests', async () => {
  const { services, presets, run } = fixture();
  delete services.agentPresets;
  assert.match((await run('ptc')).text, /REGISTRY_UNAVAILABLE/);
  services.agentPresets = presets;
  assert.equal((await run('ptc')).kind, 'success');
});

test('a session read failure is not misreported as a registry outage', async () => {
  const { presets, run } = fixture();
  presets.composedPreset = () => { throw Error('session closed'); };
  assert.match((await run('')).text, /COMMAND_FAILED/);
});
