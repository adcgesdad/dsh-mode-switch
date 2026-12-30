/** Optional integration check with the installed DSH React bundles and a stub remote. */
import { openSync, readSync, closeSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { fixture } from '../test/fixtures/mock-dsh.js';
const { chromium } = createRequire(import.meta.url)('playwright');

function reactChunks(path) {
  const fd = openSync(path, 'r');
  function read(offset, size) {
    const data = Buffer.alloc(size);
    assert.equal(readSync(fd, data, 0, size, offset), size);
    return data;
  }
  try {
    const header = read(0, 16);
    const start = header.readUInt32LE(4) + 8;
    const tree = JSON.parse(read(16, header.readUInt32LE(12)));
    const dir = 'dsh/node_modules/@deepseek-ai/dsh-client-ui-react/lib'
      .split('/').reduce((d, key) => d.files[key], tree);
    return ['rolldown-runtime', 'react', 'react-dom', 'react-dom-client'].map(name => {
      const file = dir.files['client.' + name + '.js'];
      return read(start + Number(file.offset), file.size).toString();
    });
  } finally {
    closeSync(fd);
  }
}

const chunks = reactChunks(process.env.DSH_ASAR);
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
  page.setDefaultTimeout(3500);
  const errors = [];
  const host = fixture();
  await page.exposeFunction('runMode', async line => {
    const result = await host.run(line.slice('/mode '.length));
    return { result, recorded: host.agent.session.recorded };
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.setContent(`<html lang="zh"><style>
    body { margin:0; --dsh-color-surface:rgba(120,120,120,.1) }
    header { height:30px; overflow:hidden; transform:translateX(0); position:fixed; right:0; bottom:0 }
  </style><header></header></html>`);
  await page.evaluate(() => {
    const modules = {};
    window.__ModuleLoader__ = {
      load({ chunk, factory }) { modules[chunk ?? 'plugin'] = factory(key => modules[key.replace('./', '')]); },
    };
    window.modules = modules;
  });
  for (const content of chunks) await page.addScriptTag({ content });
  await page.evaluate(() => {
    modules.react = modules['client.react.js'];
    modules['react-dom'] = modules['client.react-dom.js'];
  });
  await page.addScriptTag({ path: 'client.js' });
  await page.evaluate(() => {
    const React = modules.react;
    const plugin = modules.plugin;
    let Chip;
    const root = modules['client.react-dom-client.js'].createRoot(document.querySelector('header'));
    const presets = ['standard', 'ptc', 'minimal', 'cordis', ...Array.from({ length: 20 }, (_, i) => 'test' + i)];
    window.calls = [];
    window.reads = 0;
    window.roster = presets.map(id => ({ id }));
    plugin.apply({
      slots: { inject: (_, callback) => callback(), register: (_, view) => { Chip = view; } },
      remote: {
        agentPresets: { list: async () => {
          window.reads++;
          const result = { ok: true, value: { presets: window.roster } };
          if (window.delayNext) {
            window.delayNext = false;
            await new Promise(resolve => { window.releaseRead = resolve; });
          }
          return result;
        } },
        commands: { execute: async (id, line) => {
          window.calls.push([id, line]);
          if (id === 'a') return new Promise(resolve => {
            window.finish = () => resolve({ ok: true, value: { result: { kind: 'error', text: 'old error' } } });
          });
          const { result, recorded } = await window.runMode(line);
          window.show(id, recorded);
          return { ok: true, value: { result } };
        } },
      },
    });
    window.show = (sessionId, mode, running) => root.render(React.createElement(Chip, {
      sessionId, useSessions: select => select({ byId: { [sessionId]: { running, projectionValues: { agentPreset: mode } } } }),
    }));
    window.show('a', 'standard');
  });
  const trigger = page.locator('.dms-trigger');
  const menu = page.getByRole('menu');
  const options = page.getByRole('menuitemradio');
  await page.waitForFunction(() => window.reads > 0);
  await page.evaluate(() => {
    window.original = window.roster;
    window.roster = [{ id: 'standard', name: '旧名称' }];
    window.delayNext = true;
  });
  await trigger.click();
  await page.waitForFunction(() => !!window.releaseRead);
  assert.equal(await options.count(), 0);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.roster = [{ id: 'standard', name: '新名称' }]; });
  await trigger.click();
  await trigger.getByText('新名称').waitFor();
  await page.evaluate(() => window.releaseRead());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await options.first().innerText(), '新名称');
  assert.match(await trigger.innerText(), /新名称/);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.roster = window.original; });
  console.log('stale response ignored and loading menu hides old options');
  await trigger.click();
  await options.first().waitFor();
  await page.evaluate(() => window.show('a', 'standard', true));
  await menu.waitFor({ state: 'hidden' });
  assert.ok(await trigger.isDisabled());
  assert.match(await trigger.getAttribute('title'), /执行/);
  await page.evaluate(() => window.show('a', 'standard', false));
  await page.waitForFunction(() => !document.querySelector('.dms-trigger').disabled);
  assert.equal(await menu.count(), 0);
  await page.evaluate(() => { window.saved = window.roster; window.roster = null; });
  await trigger.click();
  const retry = page.getByRole('menuitem', { name: /重新加载/ });
  await retry.waitFor();
  assert.equal(await options.count(), 0);
  await page.evaluate(() => { window.roster = [{ id: 'custom', name: '自定义模式' }]; });
  await retry.click();
  await options.getByText('自定义模式').waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.show('a', 'custom'));
  await trigger.getByText('自定义模式').waitFor();
  await trigger.click();
  await options.getByText('自定义模式').waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.roster = window.saved; window.show('a', 'standard'); });
  await trigger.getByText('标准').waitFor();
  console.log('live disable, menu dismissal, retry and custom labels passed');
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.style.colorScheme = value; }, theme);
    await trigger.click();
    await options.first().waitFor();
    assert.equal(await options.getByText('自定义模式').count(), 0);
    const box = await menu.boundingBox();
    assert.ok(box.x >= 7 && box.x + box.width <= 313 && box.y >= 7 && box.y + box.height <= 450);
    assert.equal(await menu.evaluate(el => el.parentNode === document.body), true);
    await page.keyboard.press('End');
    await page.waitForFunction(() => document.querySelector('.dms-menu')?.scrollTop > 0);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    assert.ok(await trigger.evaluate(el => document.activeElement === el));
    console.log(theme, 'portal, bounds, scroll, Escape and focus passed');
  }
  await trigger.click();
  await options.first().waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.dms-trigger').disabled);
  assert.deepEqual(await page.evaluate(() => window.calls), [['a', '/mode --id=ptc']]);
  await page.evaluate(() => window.show('b', 'minimal'));
  await page.getByText('极简').waitFor();
  await page.evaluate(() => window.finish());
  await trigger.click();
  await options.first().waitFor();
  assert.equal(await page.getByRole('alert').count(), 0);
  await page.mouse.click(1, 1);
  await menu.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.show('c', 'standard'));
  await trigger.getByText('标准').waitFor();
  // Simulate removal between opening and clicking, with a tempting prefix match.
  const list = host.presets.list;
  await trigger.click();
  await options.getByText('极简').waitFor();
  host.presets.list = () => [{ id: 'standard' }, { id: 'minimal-plus' }];
  await options.getByText('极简').click();
  await page.getByRole('alert').waitFor();
  assert.equal(host.agent.ctx.live, 'standard');
  assert.equal(host.agent.session.events.length, 0);
  await page.getByRole('alert').getByRole('button').click();
  host.presets.list = list;
  const readsBefore = await page.evaluate(() => window.reads);
  for (const [index, label] of [[1, 'PTC'], [2, '极简'], [3, '创造'], [0, '标准']]) {
    await trigger.click();
    await options.nth(index).click();
    await trigger.getByText(label).waitFor();
  }
  assert.deepEqual(host.calls, ['ptc', 'minimal', 'cordis', 'standard']);
  assert.ok(await page.evaluate(() => window.reads) <= readsBefore + 4, 'redundant reads on healthy menu picks');
  assert.equal(host.agent.session.events.length, 4);
  console.log('four menu selections through host /mode and projection refresh passed');
  host.agent.session.boundary.openTurnStartSeq = 1;
  await trigger.click();
  await options.nth(1).click();
  const alert = page.getByRole('alert');
  await alert.waitFor();
  assert.match(await alert.innerText(), /^当前回合/);
  await alert.waitFor({ state: 'hidden', timeout: 6000 });
  host.agent.session.boundary.openTurnStartSeq = null;
  host.agent.ctx.live = 'minimal';
  await trigger.click();
  await options.nth(1).click();
  await alert.waitFor();
  assert.match(await alert.innerText(), /状态异常/);
  await alert.getByRole('button').click();
  await alert.waitFor({ state: 'hidden' });
  console.log('timed turn warning and dismissible state conflict passed');
  assert.deepEqual(errors, []);
  console.log('keyboard selection, session isolation and outside click passed');
} finally {
  await browser.close();
}
