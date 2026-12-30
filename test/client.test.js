import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

function mount(list, execute) {
  let plugin, render, client;
  const React = {
    Component: class {},
    createElement(_type, props) {
      if (props?.client) client = props.client;
    },
  };
  vm.runInNewContext(source, {
    document: { documentElement: { lang: 'zh' } },
    window: { __ModuleLoader__: { load: mod => { plugin = mod.factory(() => React); } } },
  });
  plugin.apply({
    remote: { agentPresets: { list }, commands: { execute } },
    slots: { inject: (_, f) => f(), register: (_, view) => { render = view; } },
  });
  render({ sessionId: 'a' });
  return { client };
}

const response = (...ids) => ({ ok: true, value: { presets: ids.map(id => ({ id })) } });

test('fresh list reflects additions and removals immediately', async () => {
  const replies = [response('a'), response('a', 'b'), response('b')];
  const { client } = mount(() => replies.shift());
  assert.equal((await client.roster()).items.length, 1);
  assert.equal((await client.roster()).items.length, 2);
  assert.equal((await client.roster()).items[0].id, 'b');
});

test('failure offers neither stale nor hardcoded modes and can retry', async () => {
  const replies = [null, response('custom'), { ok: false }, response('other')];
  const { client } = mount(() => replies.shift());
  assert.ok((await client.roster()).error);
  assert.equal((await client.roster()).items[0].id, 'custom');
  assert.equal((await client.roster()).items, undefined);
  assert.equal((await client.roster()).items[0].id, 'other');
});

test('malformed and rejected list requests expose no options', async () => {
  for (const list of [() => ({ ok: true, value: {} }), async () => { throw Error('offline'); }]) {
    const result = await mount(list).client.roster();
    assert.ok(result.error);
    assert.equal(result.items, undefined);
  }
});

test('empty and all-broken lists stay empty', async () => {
  for (const presets of [[], [{ id: 'ptc', broken: 'broken' }]]) {
    const { client } = mount(() => ({ ok: true, value: { presets } }));
    assert.equal((await client.roster()).items.length, 0);
  }
});

test('only explicit command success is accepted', async () => {
  const replies = [null, {}, { ok: false }, { ok: true, value: {} },
    { ok: true, value: { result: { kind: 'error', text: 'busy' } } },
    { ok: true, value: { result: { kind: 'success' } } }];
  const { client } = mount(null, (session, line) => {
    assert.equal(session, 'a');
    assert.equal(line, '/mode ptc');
    return replies.shift();
  });
  for (let i = 0; i < 4; i++) assert.ok(await client.switchMode('a', 'ptc'));
  assert.equal(await client.switchMode('a', 'ptc'), 'busy');
  assert.equal(await client.switchMode('a', 'ptc'), null);
});

test('transport errors keep their message without a synthetic code', async () => {
  const { client } = mount(null, async () => { throw Error('offline'); });
  assert.equal(await client.switchMode('a', 'ptc'), 'offline');
});
