import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

function mount(list, execute, schedule = setTimeout) {
  let plugin, render, props;
  const root = { lang: 'zh' };
  const React = {
    Component: class {},
    useSyncExternalStore: (_, read) => read(),
    createElement(_type, next) {
      if (next?.client) props = next;
    },
  };
  vm.runInNewContext(source, {
    setTimeout: schedule, clearTimeout,
    document: { documentElement: root },
    window: { __ModuleLoader__: { load: mod => { plugin = mod.factory(() => React); } } },
  });
  plugin.apply({
    remote: { agentPresets: { list }, commands: { execute } },
    slots: { inject: (_, f) => f(), register: (_, view) => { render = view; } },
  });
  const copy = lang => {
    if (lang) root.lang = lang;
    render({ sessionId: 'a' });
    return props.copy;
  };
  copy();
  const { client } = props;
  // Resolve message keys the way the notice does.
  const switchMode = async (...args) => {
    const note = await client.switchMode(...args);
    return note && { ...note, text: note.text ?? props.copy[note.key] };
  };
  return { client: { roster: client.roster, switchMode }, copy };
}

test('copy follows the document language after loading', () => {
  const { copy } = mount();
  assert.equal(copy().names.get('chat'), '聊天');
  assert.equal(copy('en').title, 'Switch mode');
  assert.equal(copy('zh-CN').title, '切换模式');
});

const response = (...ids) => ({ ok: true, value: { presets: ids.map(id => ({ id })) } });

test('menu sends a single encoded identity even with whitespace', async () => {
  const { client } = mount(null, async (_, line) => ({ ok: true, value: { result: { kind: 'error', text: line } } }));
  assert.equal((await client.switchMode('a', 'A /%')).text, '/mode --id=A%20%2F%25');
});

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
    assert.equal(line, '/mode --id=ptc');
    return replies.shift();
  });
  for (let i = 0; i < 4; i++) assert.ok(await client.switchMode('a', 'ptc'));
  const rejected = await client.switchMode('a', 'ptc');
  assert.equal(rejected.text, 'busy');
  assert.equal(rejected.persistent, false);
  assert.equal(await client.switchMode('a', 'ptc'), null);
});

test('state conflicts stay visible without their marker', async () => {
  const result = { kind: 'error', text: '[ROLLBACK_FAILED] conflict' };
  const { client } = mount(null, async () => ({ ok: true, value: { result } }));
  const note = await client.switchMode('a', 'ptc');
  assert.equal(note.text, 'conflict');
  assert.equal(note.persistent, true);
});

test('transport loss leaves the outcome unconfirmed', async () => {
  const { client } = mount(null, async () => { throw Error('offline'); });
  const note = await client.switchMode('a', 'ptc');
  assert.equal(note.persistent, true);
  assert.match(note.text, /\/mode/);
});

test('late success cannot turn a timeout into a retry or a success notification', async () => {
  let attempts = 0, expire;
  const pending = Promise.withResolvers();
  const { client } = mount(null, () => { attempts++; return pending.promise; }, fn => { expire = fn; });
  const result = client.switchMode('a', 'ptc');
  expire();
  assert.equal((await result).persistent, true);
  pending.resolve({ ok: true, value: { result: { kind: 'success' } } });
  await pending.promise;
  assert.equal(attempts, 1);
});
