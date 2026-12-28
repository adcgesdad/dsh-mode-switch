import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

function mount(list, execute) {
  let plugin, render, now = 0;
  const React = {
    Component: class {},
    createElement: (type, props, children) => ({ type, props, children }),
  };
  vm.runInNewContext(source, {
    document: { documentElement: { lang: 'zh' } },
    window: { __ModuleLoader__: { load: mod => { plugin = mod.factory(() => React); } } },
    Date: { now: () => now },
  });
  plugin.apply({
    remote: { agentPresets: { list }, commands: { execute } },
    slots: { inject: (_, f) => f(), register: (_, view) => { render = view; } },
  });
  const view = sessionId => render({ sessionId });
  return { client: view('a').children.props.client, advance: ms => { now += ms; }, view };
}

const response = (...ids) => ({ ok: true, value: { presets: ids.map(id => ({ id })) } });

test('deduplicate pending requests and refresh after 30 seconds', async () => {
  let n = 0;
  const { client, advance } = mount(() => response(String(++n)));
  const pending = client.roster();
  assert.equal(client.roster(), pending);
  await pending;
  advance(29999);
  assert.equal((await client.roster()).items[0].id, '1');
  advance(1);
  assert.equal((await client.roster()).items[0].id, '2');
});

test('retry failures and preserve last successful roster', async () => {
  const replies = [null, response('custom'), { ok: false }, response('other')];
  const { client, advance } = mount(() => replies.shift());
  assert.equal((await client.roster()).items.length, 4);
  assert.equal((await client.roster()).items[0].id, 'custom');
  advance(30000);
  const stale = await client.roster();
  assert.ok(stale.stale);
  assert.equal(stale.items[0].id, 'custom');
  assert.equal((await client.roster()).items[0].id, 'other');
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

test('session changes force a new component lifetime', () => {
  const { view } = mount();
  assert.notEqual(view('a').props.key, view('b').props.key);
});
