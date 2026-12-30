/** Windows integration test. Only run with trusted local release archives. */
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

const { chromium } = createRequire(import.meta.url)('playwright');
const [previous, candidate] = process.argv.slice(2);
assert.ok(previous && candidate, 'expected previous.zip candidate.zip');
const dir = mkdtempSync(join(resolve(process.env.DMS_OUTPUT || tmpdir()), 'dms-'));
const home = join(dir, 'home');
const web = join(home, 'profiles/web');
const exe = process.env.DSH_EXE || join(process.env.LOCALAPPDATA, 'Programs/DeepSeek Harness/DeepSeek Harness.exe');
const cli = ['--expose-internals', resolve(exe, '../resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')];
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home, DMS_TEST_DIR: dir, DMS_LOCAL_KEY: 'local-only' };
const opts = { cwd: dir, env, windowsHide: true };
const dsh = (...args) => execFileSync(exe, [...cli, ...args], { ...opts, timeout: 60000, encoding: 'utf8' });
const read = file => readFileSync(join(dir, file), 'utf8');
const events = () => existsSync(join(dir, 'events.jsonl')) ? read('events.jsonl').trim().split('\n').map(JSON.parse) : [];
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
console.log('Isolated profile', dir, 'DSH', dsh('-V').trim());
dsh('web', '--help');

function install(zip, folder, expected) {
  const dest = join(dir, folder);
  mkdirSync(dest);
  execFileSync('tar.exe', ['-xf', resolve(zip), '-C', dest]);
  dsh('plugin', '--profile', 'web', 'add', join(dest, 'dsh-mode-switch'), '--offline');
  const installed = join(web, 'node_modules/dsh-mode-switch/package.json');
  assert.equal(JSON.parse(readFileSync(installed)).version, expected);
  assert.ok(JSON.parse(readFileSync(join(web, 'package.json'))).dsh.profile.bundles.includes('dsh-mode-switch'));
  console.log('Installed', expected);
}

const requests = [];
let toolId, hold;
const model = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const { messages, tools = [], stream, model } = JSON.parse(body);
  const names = tools.map(t => t.function.name);
  const call = toolId && stream && names.includes('list_agents') ? toolId : null;
  if (call) toolId = null;
  requests.push({ messages, names });
  appendFileSync(join(dir, 'requests.jsonl'), JSON.stringify({ messages, names }) + '\n');
  const meta = { id: 'chatcmpl-local', created: Math.floor(Date.now() / 1000), model };
  if (!stream) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ...meta, object: 'chat.completion', choices: [
      { index: 0, message: { role: 'assistant', content: 'DSH acceptance' }, finish_reason: 'stop' },
    ] }));
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const send = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
    ...meta, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n');
  send({ role: 'assistant', content: '' });
  if (hold && names.length) await hold.promise;
  if (call) {
    send({ tool_calls: [{ index: 0, id: call, type: 'function', function: { name: 'list_agents', arguments: '{}' } }] });
  } else send({ content: names.length ? 'DSH test answer' : 'DSH acceptance' });
  send({}, call ? 'tool_calls' : 'stop');
  res.end('data: [DONE]\n\n');
});
model.listen(0, '127.0.0.1');
await once(model, 'listening');
const patch = `- insert:
    - id: dms-test-observer
      name: dms-test-observer
- id: ui-settings-general
  name: '@deepseek-ai/dsh-client-ui-settings-general'
  config:
    welcomeNoticeVersion: 2026-09-28.1
- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      local-e2e:
        displayName: Local E2E
        apiKeyEnv: DMS_LOCAL_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:${model.address().port}/v1
        models:
          - id: e2e
            name: Local E2E
            contextWindow: 262144
- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: local-e2e
    model: e2e
`;
let server, browser, page, url;
async function until(predicate, what, timeout = 16000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await predicate()) return;
    await sleep(100);
  }
  throw Error('Timeout: ' + what);
}
async function boot() {
  const probe = join(web, 'node_modules/dms-test-observer');
  mkdirSync(probe, { recursive: true });
  writeFileSync(join(probe, 'package.json'), JSON.stringify({ name: 'dms-test-observer', type: 'module', main: 'index.js' }));
  copyFileSync(new URL('./probe.mjs', import.meta.url), join(probe, 'index.js'));
  writeFileSync(join(web, 'cordis.patch.yml'), patch);
  server = spawn(exe, [...cli, 'web', '--no-open', '--host', '127.0.0.1', '--port', '0'], opts);
  let stdout = '';
  server.stdout.on('data', data => { stdout += data; });
  server.stderr.on('data', data => appendFileSync(join(dir, 'server.err'), data));
  await until(() => {
    if (server.exitCode !== null) throw Error('DSH exited, see server.err');
    url = stdout.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/)?.[0];
    return url;
  }, 'DSH startup');
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1220, height: 860 } });
  page = await context.newPage(); context.setDefaultTimeout(8000);
  await page.goto(url);
  await page.getByRole('tree', { name: '会话' }).waitFor();
}
async function stop() {
  await page?.context().close();
  if (server?.exitCode === null && !server.killed) {
    const finished = once(server, 'exit');
    server.kill();
    await finished;
  }
}
const chip = () => page.locator('.dms-trigger');
const input = p => p.getByRole('textbox', { name: /描述|发消息/ }).last();
async function submit(text, p = page) {
  await input(p).fill(text);
  await input(p).press('Enter');
}
const turns = () => events().filter(e => e.type === 'turn/end');
async function message(text) {
  const before = turns().length;
  const count = await page.getByText('DSH test answer', { exact: true }).count();
  await submit(text);
  await until(() => turns().length > before, text);
  await until(async () => await page.getByText('DSH test answer', { exact: true }).count() > count, 'new assistant response');
  assert.ok(JSON.stringify(requests.at(-1).messages).includes(text), 'missing input');
}
function verifyTool(id) {
  const message = latest().history.find(e => e.type === 'tool/result' && e.data.message.toolCallId === id)?.data.message;
  assert.equal(message?.isError, false, 'read-only list_agents must actually succeed');
  const messages = requests.at(-1).messages;
  const call = messages.findIndex(m => m.tool_calls?.some(c => c.id === id && c.function.name === 'list_agents'));
  assert.ok(call >= 0 && messages[call + 1]?.tool_call_id === id, 'model must receive matching result');
}
async function reopen() {
  await boot();
  const item = page.getByRole('treeitem', { name: /DSH acceptance|DSH test answer|history-marker/ }).first();
  await item.click();
  await page.getByText(/history-marker/).first().waitFor();
}
const latest = () => events().at(-1);
let sessionId;
async function check(id, label) {
  await chip().getByText(label, { exact: true }).waitFor();
  const state = latest();
  assert.equal(state.id, sessionId);
  assert.equal(state.live, id);
  assert.equal(state.recorded, id);
  await chip().click();
  await page.getByRole('menuitemradio', { checked: true }).getByText(label, { exact: true }).waitFor();
  await page.keyboard.press('Escape');
}
async function pick(id, label) {
  const before = latest().history;
  await chip().click();
  await page.getByRole('menuitemradio').getByText(label, { exact: true }).click();
  await check(id, label);
  assert.deepEqual(latest().history, before);
  console.log('Bound, recorded, checked, history intact:', id);
}
try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
  install(previous, 'old', '1.3.1');
  await boot();
  await page.locator('input[type=file][multiple]:enabled').last().setInputFiles({
    name: 'dms-marker.txt', mimeType: 'text/plain', buffer: Buffer.from('attachment verification'),
  });
  await page.getByRole('button', { name: /移除文件 dms-marker.txt/ }).waitFor();
  toolId = 'call_dms';
  await message('history-marker ' + 'abc'.repeat(110) + ' end-marker');
  sessionId = latest().id;
  const original = latest().history;
  console.log('History', original.map(e => e.type));
  verifyTool('call_dms');
  assert.ok(original.some(e => e.data.content?.some(block =>
    block.attachment?.name === 'dms-marker.txt' && block.attachment.attachmentId)), 'attachment missing');
  await check('standard', '标准');
  await stop();
  install(candidate, 'new', version);
  await reopen();
  await submit('/mode standard');
  await until(() => latest().type === 'command/done', 'resumed agent');
  await check('standard', '标准');
  assert.deepEqual(latest().history, original);
  const done = latest().seq;
  await submit('/mode --id=mini');
  await until(() => latest().type === 'command/done' && latest().seq > done, 'exact stale selection');
  await check('standard', '标准');
  assert.deepEqual(latest().history, original);
  await pick('ptc', 'PTC');
  await message('after-ptc');
  assert.ok(requests.at(-1).names.includes('run_code'));
  await pick('cordis', '创造');
  await message('after-creator');
  assert.ok(requests.at(-1).names.includes('list_agents'));
  await pick('standard', '标准');
  toolId = 'call_after_switch';
  await message('standard-tool-check');
  verifyTool('call_after_switch');
  hold = Promise.withResolvers();
  writeFileSync(join(dir, 'active-check'), '1');
  const completed = turns().length;
  const other = await page.context().newPage();
  await other.goto(url);
  await other.getByRole('treeitem', { name: /DSH acceptance|DSH test answer|history-marker/ }).first().click();
  await other.locator('.dms-trigger').click();
  await other.getByRole('menuitemradio').first().waitFor();
  await submit('active-turn');
  await until(() => chip().isDisabled(), 'disabled while running');
  await other.locator('.dms-menu').waitFor({ state: 'hidden' });
  assert.ok(await other.locator('.dms-trigger').isDisabled());
  await until(() => events().some(e => e.type === 'while-running'), 'command during turn');
  const attempt = events().find(e => e.type === 'while-running');
  assert.equal(attempt.result.kind, 'error');
  assert.match(attempt.result.text, /TURN_RUNNING/);
  assert.equal(attempt.live, 'standard');
  assert.equal(attempt.recorded, 'standard');
  hold.resolve();
  hold = null;
  await until(() => turns().length > completed, 'active turn completed');
  await check('standard', '标准');
  await other.close();
  writeFileSync(join(dir, 'race'), 'minimal');
  const beforeRace = turns().length;
  await chip().click();
  await page.getByRole('menuitemradio', { name: '极简' }).click();
  await until(() => turns().length > beforeRace, 'followup during recompose');
  const trace = events().slice(events().findIndex(e => e.type === 'race'));
  assert.equal(trace[0].type, 'race');
  const started = trace.find(e => e.type === 'turn/start');
  assert.ok(trace.find(e => e.type === 'agent-preset/selected').seq < started.seq);
  assert.equal(started.live, 'minimal');
  assert.equal(started.recorded, started.live);
  assert.ok(JSON.stringify(requests.at(-1).messages).includes('race-followup'));
  assert.ok(requests.at(-1).names.includes('pwsh') && !requests.at(-1).names.includes('list_agents'));
  await check('minimal', '极简');
  console.log('Maintenance race: selection precedes queued turn');
  const before = latest().history;
  const lastTurn = turns().at(-1);
  assert.equal(lastTurn.live, 'minimal');
  assert.equal(lastTurn.recorded, lastTurn.live);
  await stop();
  await reopen();
  await message('after-restart');
  await check('minimal', '极简');
  assert.deepEqual(latest().history.slice(0, before.length), before);
  const afterRestart = latest().history;
  await stop();
  dsh('plugin', '--profile', 'web', 'remove', 'dsh-mode-switch');
  assert.ok(!JSON.parse(readFileSync(join(web, 'package.json'))).dsh.profile.bundles.includes('dsh-mode-switch'));
  await reopen();
  await message('after-uninstall');
  assert.equal(await chip().count(), 0);
  assert.deepEqual(latest().history.slice(0, afterRestart.length), afterRestart);
  const afterUninstall = latest().history;
  console.log('Restart and uninstall passed');
  await stop();
  install(candidate, 'reinstall', version);
  await reopen();
  await submit('/mode standard');
  await chip().getByText('标准').waitFor();
  await check('standard', '标准');
  assert.deepEqual(latest().history, afterUninstall);
  for (const event of events().filter(e => e.history && e.id === sessionId)) {
    assert.deepEqual(event.history, afterUninstall.slice(0, event.history.length),
      'old message or tool result changed at event ' + event.seq);
  }
  assert.equal(events().filter(e => e.type === 'while-running').length, 1);
  await page.getByRole('button', { name: '新建会话', exact: true }).first().click();
  await page.getByRole('button', { name: '标准模式' }).waitFor();
  console.log('Reinstalled candidate into unmodified session history');
} catch (error) {
  if (page && !page.isClosed()) {
    console.error((await page.locator('body').innerText()).slice(-550));
    await page.screenshot({ path: join(dir, 'failure.png') });
  }
  throw error;
} finally {
  hold?.resolve();
  await stop();
  await browser?.close();
  model.close();
}
