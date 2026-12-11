import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  OPTIONAL_HOST_PERMISSIONS,
  PROVIDER_HOST_SCRIPTS,
} from '../../src/capture/provider-hosts.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const reportPath = join(here, 'report.md');
const seedPath = join(here, 'library-seed.json');
const extensionDir = resolve(root, '.output/chrome-mv3');

test('built chrome manifest grants no provider host at install', async () => {
  const raw = await readFile(join(extensionDir, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(raw);
  assert.deepEqual(manifest.permissions, ['activeTab']);
  assert.deepEqual(manifest.optional_permissions, ['scripting']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.deepEqual(manifest.optional_host_permissions, [...OPTIONAL_HOST_PERMISSIONS]);
  for (const origin of [
    'https://chatgpt.com/*',
    'https://www.chatgpt.com/*',
    'https://chat.openai.com/*',
    'https://claude.ai/*',
    'https://www.claude.ai/*',
    'https://gemini.google.com/*',
    'https://lh3.googleusercontent.com/*',
  ]) {
    assert.ok(manifest.optional_host_permissions.includes(origin));
  }

  const bundles = [
    {
      file: 'content-scripts/chatgpt.js',
      own: 'chatgpt-dom',
      others: ['claude-dom', 'gemini-dom'],
    },
    {
      file: 'content-scripts/claude.js',
      own: 'claude-dom',
      others: ['chatgpt-dom', 'gemini-dom'],
    },
    {
      file: 'content-scripts/gemini.js',
      own: 'gemini-dom',
      others: ['chatgpt-dom', 'claude-dom'],
    },
  ];
  for (const script of PROVIDER_HOST_SCRIPTS) {
    assert.equal(
      bundles.some((bundle) => bundle.file === script.js),
      true,
      script.js,
    );
    await access(join(extensionDir, script.js));
  }
  for (const bundle of bundles) {
    const source = await readFile(join(extensionDir, bundle.file), 'utf8');
    assert.match(source, new RegExp(bundle.own));
    for (const other of bundle.others) assert.equal(source.includes(other), false, bundle.file);
  }
});

test('built math preview bundle stays on the extension origin', async () => {
  const math = await readFile(join(extensionDir, 'content-scripts/math-preview.js'), 'utf8');
  assert.equal(math.toLowerCase().includes('temml'), true);
  assert.equal(math.includes('woff2'), false);
  assert.equal(math.includes('katex'), false);
  assert.equal(math.includes('attachmentReadUrl'), false);
  assert.equal(math.includes('chatgpt-dom'), false);
  assert.equal(math.includes('claude-dom'), false);
  assert.equal(math.includes('gemini-dom'), false);
  assert.equal(/[\uFFFE\uFFFF]/u.test(math), false);
  // CSS url() only. `new URL(` is the URL constructor. `%23` is an encoded
  // fragment inside an inlined SVG data URL, not a network request.
  for (const match of math.matchAll(/url\(\s*['"]?([^)'"]*)/gu)) {
    const target = match[1] ?? '';
    const local = target.startsWith('data:') || target.startsWith('%23');
    assert.equal(local, true, match[0]);
  }

  const chunks = await readdir(join(extensionDir, 'chunks'));
  const library = chunks.filter((name) => name.startsWith('library-') && name.endsWith('.js'));
  const popup = chunks.filter((name) => name.startsWith('popup-') && name.endsWith('.js'));
  assert.equal(library.length, 1);
  assert.equal(popup.length, 1);
  const librarySource = await readFile(join(extensionDir, 'chunks', library[0]), 'utf8');
  assert.equal(librarySource.toLowerCase().includes('temml'), true);
  const withoutTemml = [
    join(extensionDir, 'chunks', popup[0]),
    join(extensionDir, 'content-scripts/chatgpt.js'),
    join(extensionDir, 'content-scripts/claude.js'),
    join(extensionDir, 'content-scripts/gemini.js'),
  ];
  for (const file of withoutTemml) {
    const source = await readFile(file, 'utf8');
    assert.equal(source.toLowerCase().includes('temml'), false, file);
  }
});

test('fflate stays in the library chunk', async () => {
  const chunks = await readdir(join(extensionDir, 'chunks'));
  const library = chunks.filter((name) => name.startsWith('library-') && name.endsWith('.js'));
  const popup = chunks.filter((name) => name.startsWith('popup-') && name.endsWith('.js'));
  assert.equal(library.length, 1);
  assert.equal(popup.length, 1);
  const librarySource = await readFile(join(extensionDir, 'chunks', library[0]), 'utf8');
  assert.equal(librarySource.includes('invalid zip data'), true);
  const withoutFflate = [
    join(extensionDir, 'chunks', popup[0]),
    join(extensionDir, 'background.js'),
    join(extensionDir, 'content-scripts/chatgpt.js'),
    join(extensionDir, 'content-scripts/claude.js'),
    join(extensionDir, 'content-scripts/gemini.js'),
    join(extensionDir, 'content-scripts/math-preview.js'),
  ];
  for (const file of withoutFflate) {
    const source = await readFile(file, 'utf8');
    assert.equal(source.includes('invalid zip data'), false, file);
  }
});
const chromeBinary = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const projectName = 'North archive';
const tagName = 'Keepsake';
const editedTitle = 'Shelf label';
const missingQuery = 'absenttokenxyz';
const dayMs = 24 * 60 * 60 * 1000;

const steps = [
  {
    key: 'duplicate',
    title: 'Duplicate sourceKey',
    backlog: 'P1-002',
    status: 'not-run',
    label: '',
  },
  {
    key: 'load',
    title: '1. Load and empty library',
    backlog: 'P1-001, P1-005',
    status: 'not-run',
    label: '',
  },
  {
    key: 'popup',
    title: '2. Open Library from the popup',
    backlog: 'P1-001, P1-005',
    status: 'not-run',
    label: '',
  },
  {
    key: 'keyboard',
    title: '3. Keyboard',
    backlog: 'P1-001, P1-005',
    status: 'not-run',
    label: '',
  },
  {
    key: 'reader',
    title: '4. List and reader',
    backlog: 'P1-006',
    status: 'not-run',
    label: '',
  },
  { key: 'original', title: '5. Open original', backlog: 'P1-006', status: 'not-run', label: '' },
  { key: 'title', title: '6. Title', backlog: 'P1-006', status: 'not-run', label: '' },
  { key: 'organize', title: '7. Organize', backlog: 'P1-007', status: 'not-run', label: '' },
  { key: 'search', title: '8. Search', backlog: 'P1-008', status: 'not-run', label: '' },
  {
    key: 'remove',
    title: '9. Delete project and tag',
    backlog: 'P1-007',
    status: 'not-run',
    label: '',
  },
  { key: 'restart', title: '10. Profile restart', backlog: 'P1-002', status: 'not-run', label: '' },
];

const order = [
  'load',
  'popup',
  'keyboard',
  'duplicate',
  'reader',
  'original',
  'title',
  'organize',
  'search',
  'remove',
  'restart',
];

const ctx = {
  profile: '',
  child: null,
  cdp: null,
  stderr: '',
  targets: new Map(),
  extensionId: '',
  librarySession: '',
  popupSession: '',
  seed: null,
  newerMs: 0,
  olderMs: 0,
  isoDate: '',
  displayTitle: '',
  guard: false,
  networkViolation: false,
};

let chromeVersionText = 'missing';
let reportWritten = false;

class SmokeAssertion extends Error {
  constructor(label) {
    super(label);
    this.name = 'SmokeAssertion';
    this.label = label;
  }
}

function expect(condition, label) {
  if (!condition) throw new SmokeAssertion(label);
}

function delay(ms) {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

function sanitize(text) {
  return text
    .replaceAll(ctx.profile, '[profile]')
    .replace(/chrome-extension:\/\/\S+/gu, 'chrome-extension://[id]/…')
    .replace(/https?:\/\/\S+/gu, '[url]')
    .replace(/\/Users\/\S+/gu, '[path]')
    .replace(/\/private\/\S+/gu, '[path]')
    .replace(/\/var\/\S+/gu, '[path]');
}

function note(error) {
  const detail = error instanceof Error ? (error.stack ?? error.message) : 'unknown error';
  console.error(sanitize(detail));
  if (ctx.stderr) console.error(sanitize(ctx.stderr));
}

function localStamp(date) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'full',
    timeStyle: 'long',
  }).format(date);
}

function renderReport() {
  const result = steps.every((step) => step.status === 'pass') ? 'pass' : 'fail';
  const failed = steps.find((step) => step.status === 'fail' && step.label);
  const lines = [
    '# Chrome smoke report',
    '',
    `- When: ${localStamp(new Date())}`,
    `- Chrome: ${chromeVersionText}`,
    `- Result: ${result}`,
    '',
    ...steps.map((step) => `- ${step.title} — ${step.backlog} — ${step.status}`),
    '',
  ];
  if (failed) {
    lines.push(`- Failing assertion: ${failed.label}`, '');
  }
  lines.push(
    'Coverage: P1-003 and P1-004 were not run in Chrome; `pnpm test` covers them. This file does not check off the Phase 1 release-gate smoke item.',
    '',
  );
  return lines.join('\n');
}

function writeReport() {
  if (reportWritten) return;
  reportWritten = true;
  writeFileSync(reportPath, renderReport());
}

class Cdp {
  constructor(child) {
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Set();
    this.buffer = Buffer.alloc(0);
    this.closed = false;
    this.writable = child.stdio[3];
    const readable = child.stdio[4];
    readable.on('data', (chunk) => {
      this.onData(chunk);
    });
    readable.on('end', () => {
      this.failAll(new SmokeAssertion('cdp pipe closed'));
    });
    readable.on('error', () => {
      this.failAll(new SmokeAssertion('cdp pipe closed'));
    });
  }

  listen(listener) {
    this.listeners.add(listener);
  }

  failAll(error) {
    this.closed = true;
    for (const waiter of this.pending.values()) waiter.reject(error);
    this.pending.clear();
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    let nul = this.buffer.indexOf(0);
    while (nul !== -1) {
      const raw = this.buffer.subarray(0, nul).toString('utf8');
      this.buffer = this.buffer.subarray(nul + 1);
      nul = this.buffer.indexOf(0);
      if (raw.trim() === '') continue;
      let message;
      try {
        message = JSON.parse(raw);
      } catch {
        continue;
      }
      if (typeof message.id === 'number' && this.pending.has(message.id)) {
        const waiter = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) {
          note(new Error(String(message.error.message ?? 'cdp error')));
          waiter.reject(new SmokeAssertion(`cdp error ${waiter.method}`));
        } else waiter.resolve(message.result ?? {});
        continue;
      }
      if (typeof message.method === 'string') {
        for (const listener of this.listeners) {
          try {
            listener(message);
          } catch (error) {
            note(error);
          }
        }
      }
    }
  }

  send(method, params = {}, sessionId, timeout = 20000) {
    if (this.closed) return Promise.reject(new SmokeAssertion('cdp pipe closed'));
    const id = this.nextId + 1;
    this.nextId = id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new SmokeAssertion(`cdp timeout ${method}`));
      }, timeout);
      this.pending.set(id, {
        method,
        resolve: (value) => {
          clearTimeout(timer);
          resolvePromise(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.writable.write(`${JSON.stringify(payload)}\0`);
    });
  }
}

function onCdpEvent(message) {
  if (message.method === 'Target.targetCreated' || message.method === 'Target.targetInfoChanged') {
    const info = message.params.targetInfo;
    ctx.targets.set(info.targetId, info);
    return;
  }
  if (message.method === 'Target.targetDestroyed') {
    ctx.targets.delete(message.params.targetId);
    return;
  }
  if (message.method !== 'Network.requestWillBeSent' || !ctx.guard) return;
  if (message.sessionId !== ctx.librarySession) return;
  const url = message.params?.request?.url;
  if (typeof url !== 'string' || url.length === 0) return;
  // data: and blob: stay inside the page. The date field's icon is a data image.
  if (url.startsWith('chrome-extension:') || url.startsWith('data:') || url.startsWith('blob:')) {
    return;
  }
  ctx.networkViolation = true;
}

async function page(sessionId, fn, arg) {
  const payload = JSON.stringify(arg === undefined ? null : arg);
  const expression = `(async () => { const fn = ${fn.toString()}; return await fn(${payload}); })()`;
  const evaluated = await ctx.cdp.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (evaluated.exceptionDetails) {
    const details = evaluated.exceptionDetails;
    const exception = details.exception;
    const description =
      exception && typeof exception.description === 'string' ? exception.description : '';
    note(new Error(`${String(details.text ?? '')} ${description}`.trim()));
    throw new SmokeAssertion('page evaluate failed');
  }
  return evaluated.result?.value;
}

async function until(sessionId, fn, arg, label, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      if ((await page(sessionId, fn, arg)) === true) return;
    } catch (error) {
      if (!(error instanceof SmokeAssertion)) throw error;
      if (error.label !== 'page evaluate failed' && error.label !== 'cdp pipe closed') throw error;
    }
    await delay(80);
  }
  throw new SmokeAssertion(label);
}

function pointFromQuad(quad, bias) {
  const xs = [quad[0], quad[2], quad[4], quad[6]];
  const ys = [quad[1], quad[3], quad[5], quad[7]];
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const span = Math.max(1, maxX - minX);
  const inset = Math.min(12, span / 3);
  let x = (minX + maxX) / 2;
  if (bias === 'left') x = minX + inset;
  if (bias === 'right') x = maxX - inset;
  return { x, y: (minY + maxY) / 2 };
}

async function markerModel(sessionId) {
  const doc = await ctx.cdp.send('DOM.getDocument', { depth: 0 }, sessionId);
  const queried = await ctx.cdp.send(
    'DOM.querySelector',
    { nodeId: doc.root.nodeId, selector: '[data-smoke-target="1"]' },
    sessionId,
  );
  expect(queried.nodeId !== 0, 'target present');
  await ctx.cdp.send('DOM.scrollIntoViewIfNeeded', { nodeId: queried.nodeId }, sessionId);
  const boxed = await ctx.cdp.send('DOM.getBoxModel', { nodeId: queried.nodeId }, sessionId);
  return { nodeId: queried.nodeId, model: boxed.model };
}

async function mouse(sessionId, type, x, y, button, buttons, clickCount = 1) {
  await ctx.cdp.send(
    'Input.dispatchMouseEvent',
    {
      type,
      x,
      y,
      button,
      buttons,
      clickCount: type === 'mouseMoved' ? 0 : clickCount,
      pointerType: 'mouse',
    },
    sessionId,
  );
}

async function mouseClick(sessionId, x, y) {
  await mouse(sessionId, 'mousePressed', x, y, 'left', 1);
  await mouse(sessionId, 'mouseReleased', x, y, 'left', 0);
}

async function clearMarker(sessionId) {
  await page(sessionId, function () {
    document.querySelectorAll('[data-smoke-target]').forEach((node) => {
      node.removeAttribute('data-smoke-target');
    });
    return true;
  });
}

async function clickMarked(sessionId, fn, arg, bias, label) {
  expect((await page(sessionId, fn, arg)) === true, label);
  try {
    const boxed = await markerModel(sessionId);
    const point = pointFromQuad(boxed.model.content, bias);
    await mouseClick(sessionId, point.x, point.y);
  } finally {
    await clearMarker(sessionId);
  }
}

function markButton(input) {
  document.querySelectorAll('[data-smoke-target]').forEach((node) => {
    node.removeAttribute('data-smoke-target');
  });
  const matches = [...document.querySelectorAll('button')].filter((button) => {
    return button.textContent.trim() === input.name && !button.disabled;
  });
  const target = matches[input.index ?? 0];
  if (!(target instanceof HTMLButtonElement)) return false;
  target.setAttribute('data-smoke-target', '1');
  return true;
}

async function clickButton(sessionId, name, index = 0) {
  const input = { name, index };
  await until(
    sessionId,
    function (spec) {
      const matches = [...document.querySelectorAll('button')].filter((button) => {
        return button.textContent.trim() === spec.name && !button.disabled;
      });
      return matches.length > spec.index;
    },
    input,
    `button ${name} present`,
  );
  await clickMarked(sessionId, markButton, input, 'center', `button ${name} present`);
}

const keySpec = {
  ArrowDown: { code: 'ArrowDown', vk: 40 },
  ArrowUp: { code: 'ArrowUp', vk: 38 },
  ArrowLeft: { code: 'ArrowLeft', vk: 37 },
  ArrowRight: { code: 'ArrowRight', vk: 39 },
  Home: { code: 'Home', vk: 36 },
  End: { code: 'End', vk: 35 },
  Enter: { code: 'Enter', vk: 13, text: '\r' },
  Backspace: { code: 'Backspace', vk: 8 },
  a: { code: 'KeyA', vk: 65 },
  Meta: { code: 'MetaLeft', vk: 91 },
};

async function press(sessionId, name, modifiers = 0) {
  const spec = keySpec[name];
  const down = {
    type: spec.text ? 'keyDown' : 'rawKeyDown',
    key: name,
    code: spec.code,
    windowsVirtualKeyCode: spec.vk,
    nativeVirtualKeyCode: spec.vk,
    modifiers,
  };
  if (spec.text) down.text = spec.text;
  await ctx.cdp.send('Input.dispatchKeyEvent', down, sessionId);
  const up = { ...down, type: 'keyUp' };
  delete up.text;
  await ctx.cdp.send('Input.dispatchKeyEvent', up, sessionId);
}

async function insertText(sessionId, text) {
  await ctx.cdp.send('Input.insertText', { text }, sessionId);
}

function markAria(input) {
  document.querySelectorAll('[data-smoke-target]').forEach((node) => {
    node.removeAttribute('data-smoke-target');
  });
  const node = document.querySelector(`[aria-label="${input.label}"]`);
  if (!(node instanceof HTMLElement)) return false;
  node.setAttribute('data-smoke-target', '1');
  return true;
}

function markCheckbox(name) {
  document.querySelectorAll('[data-smoke-target]').forEach((node) => {
    node.removeAttribute('data-smoke-target');
  });
  const label = [...document.querySelectorAll('label')].find((node) => {
    return (node.textContent ?? '').includes(name) && node.querySelector('input[type="checkbox"]');
  });
  const input = label?.querySelector('input[type="checkbox"]');
  if (!(input instanceof HTMLInputElement)) return false;
  input.setAttribute('data-smoke-target', '1');
  return true;
}

async function clickCheckbox(name) {
  await clickMarked(ctx.librarySession, markCheckbox, name, 'center', `${name} present`);
}

async function readAriaValue(sessionId, label) {
  return page(
    sessionId,
    function (name) {
      const node = document.querySelector(`[aria-label="${name}"]`);
      return node instanceof HTMLInputElement ? node.value : '';
    },
    label,
  );
}

async function expectAriaValue(sessionId, label, expected, emptyLabel, mismatchLabel) {
  const start = Date.now();
  let latest = '';
  while (Date.now() - start < 2000) {
    latest = await readAriaValue(sessionId, label);
    if (latest === expected) return;
    await delay(50);
  }
  throw new SmokeAssertion(latest === '' ? emptyLabel : mismatchLabel);
}

async function selectField(sessionId, fn, arg, label) {
  expect((await page(sessionId, fn, arg)) === true, label);
  try {
    const boxed = await markerModel(sessionId);
    const point = pointFromQuad(boxed.model.content, 'center');
    for (let click = 1; click <= 3; click += 1) {
      await mouse(sessionId, 'mousePressed', point.x, point.y, 'left', 1, click);
      await mouse(sessionId, 'mouseReleased', point.x, point.y, 'left', 0, click);
    }
  } finally {
    await clearMarker(sessionId);
  }
}

async function fillAria(sessionId, label, text, emptyLabel, mismatchLabel) {
  await selectField(sessionId, markAria, { label }, `${label} field present`);
  if (text === '') await press(sessionId, 'Backspace');
  else await insertText(sessionId, text);
  await expectAriaValue(sessionId, label, text, emptyLabel, mismatchLabel);
}

function markLabeledInput(labelText) {
  document.querySelectorAll('[data-smoke-target]').forEach((node) => {
    node.removeAttribute('data-smoke-target');
  });
  const label = [...document.querySelectorAll('label')].find((node) => {
    return (node.textContent ?? '').trim().startsWith(labelText) && node.querySelector('input');
  });
  const input = label?.querySelector('input');
  if (!(input instanceof HTMLInputElement)) return false;
  input.setAttribute('data-smoke-target', '1');
  return true;
}

async function fillLabeled(sessionId, labelText, text, assertion) {
  await selectField(sessionId, markLabeledInput, labelText, assertion);
  if (text === '') await press(sessionId, 'Backspace');
  else await insertText(sessionId, text);
  const value = await page(sessionId, function () {
    const node = document.activeElement;
    return node instanceof HTMLInputElement ? node.value : '';
  });
  expect(value === text, assertion);
}

async function focusMarked(sessionId, fn, arg, label) {
  expect((await page(sessionId, fn, arg)) === true, label);
  const boxed = await markerModel(sessionId);
  await ctx.cdp.send('DOM.focus', { nodeId: boxed.nodeId }, sessionId);
  await clearMarker(sessionId);
  await delay(40);
}

function markAriaSelect(label) {
  document.querySelectorAll('[data-smoke-target]').forEach((node) => {
    node.removeAttribute('data-smoke-target');
  });
  const select = document.querySelector(`select[aria-label="${label}"]`);
  if (!(select instanceof HTMLSelectElement)) return false;
  select.setAttribute('data-smoke-target', '1');
  return true;
}

async function selectedText(sessionId, label) {
  return page(
    sessionId,
    function (name) {
      const select = document.querySelector(`select[aria-label="${name}"]`);
      return select?.selectedOptions[0]?.textContent?.trim() ?? '';
    },
    label,
  );
}

let lastSelectTypeAt = 0;

async function typeChars(sessionId, text) {
  const wait = 1100 - (Date.now() - lastSelectTypeAt);
  if (wait > 0) await delay(wait);
  for (const char of text) {
    const letter = char.toLowerCase();
    const code =
      letter >= 'a' && letter <= 'z'
        ? `Key${letter.toUpperCase()}`
        : letter === ' '
          ? 'Space'
          : 'Unidentified';
    const vk = letter === ' ' ? 32 : letter.toUpperCase().charCodeAt(0);
    const down = {
      type: 'keyDown',
      key: letter,
      code,
      text: letter,
      unmodifiedText: letter,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
    };
    await ctx.cdp.send('Input.dispatchKeyEvent', down, sessionId);
    await ctx.cdp.send(
      'Input.dispatchKeyEvent',
      {
        type: 'keyUp',
        key: letter,
        code,
        windowsVirtualKeyCode: vk,
        nativeVirtualKeyCode: vk,
      },
      sessionId,
    );
  }
  lastSelectTypeAt = Date.now();
}

async function selectPrefix(sessionId, kind, label, target) {
  return page(
    sessionId,
    function (input) {
      const select =
        input.kind === 'aria'
          ? document.querySelector(`select[aria-label="${input.label}"]`)
          : [...document.querySelectorAll('select')].find((node) => {
              return node.options[0]?.textContent?.trim() === 'No project';
            });
      if (!(select instanceof HTMLSelectElement)) return '';
      const names = [...select.options].map((option) => option.textContent?.trim() ?? '');
      const want = input.target.toLowerCase();
      const lower = names.map((name) => name.toLowerCase());
      for (let length = 1; length <= want.length; length += 1) {
        const slice = want.slice(0, length);
        const hits = lower.filter((name) => name.startsWith(slice));
        if (hits.length === 1 && hits[0] === want)
          return input.target.slice(0, length).toLowerCase();
      }
      return '';
    },
    { kind, label, target },
  );
}

async function chooseTypedSelect(sessionId, kind, label, optionText, readSelected, assertion) {
  const mark = kind === 'aria' ? markAriaSelect : markReaderProject;
  const markArg = kind === 'aria' ? label : null;
  await focusMarked(sessionId, mark, markArg, assertion);
  // ArrowDown opens the native menu on macOS and leaves a closed select unchanged.
  const prefix = await selectPrefix(sessionId, kind, label, optionText);
  expect(typeof prefix === 'string' && prefix.length > 0, assertion);
  await typeChars(sessionId, prefix);
  const start = Date.now();
  while (Date.now() - start < 2000) {
    if ((await readSelected()) === optionText) return;
    await delay(40);
  }
  throw new SmokeAssertion(assertion);
}

async function chooseOption(sessionId, label, optionText, assertion) {
  await chooseTypedSelect(
    sessionId,
    'aria',
    label,
    optionText,
    () => selectedText(sessionId, label),
    assertion,
  );
}

function markReaderProject() {
  document.querySelectorAll('[data-smoke-target]').forEach((node) => {
    node.removeAttribute('data-smoke-target');
  });
  const select = [...document.querySelectorAll('select')].find((node) => {
    return node.options[0]?.textContent?.trim() === 'No project';
  });
  if (!(select instanceof HTMLSelectElement)) return false;
  select.setAttribute('data-smoke-target', '1');
  return true;
}

async function readerProjectText() {
  return page(ctx.librarySession, function () {
    const select = [...document.querySelectorAll('select')].find((node) => {
      return node.options[0]?.textContent?.trim() === 'No project';
    });
    return select?.selectedOptions[0]?.textContent?.trim() ?? '';
  });
}

async function chooseReaderProject(optionText, assertion) {
  await chooseTypedSelect(
    ctx.librarySession,
    'reader',
    '',
    optionText,
    readerProjectText,
    assertion,
  );
}

function localIsoDate(ms) {
  const date = new Date(ms);
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateSegmentPart(max) {
  if (max === 12) return 'month';
  if (max === 31) return 'day';
  if (max > 31) return 'year';
  return '';
}

function collectDateSegments(node, found) {
  if (!node || typeof node !== 'object') return;
  const attrs = Array.isArray(node.attributes) ? node.attributes : [];
  const mapped = {};
  for (let index = 0; index < attrs.length; index += 2) mapped[attrs[index]] = attrs[index + 1];
  const part = dateSegmentPart(Number(mapped['aria-valuemax']));
  if (part) found.push({ part, nodeId: node.nodeId, backendNodeId: node.backendNodeId });
  for (const child of node.children ?? []) collectDateSegments(child, found);
  for (const shadow of node.shadowRoots ?? []) collectDateSegments(shadow, found);
  for (const pseudo of node.pseudoElements ?? []) collectDateSegments(pseudo, found);
}

async function dateSegments(sessionId, label) {
  const doc = await ctx.cdp.send('DOM.getDocument', { depth: 0 }, sessionId);
  const queried = await ctx.cdp.send(
    'DOM.querySelector',
    { nodeId: doc.root.nodeId, selector: `input[aria-label="${label}"]` },
    sessionId,
  );
  expect(queried.nodeId !== 0, `${label} field present`);
  await ctx.cdp.send('DOM.scrollIntoViewIfNeeded', { nodeId: queried.nodeId }, sessionId);
  const described = await ctx.cdp.send(
    'DOM.describeNode',
    { nodeId: queried.nodeId, depth: -1, pierce: true },
    sessionId,
  );
  const found = [];
  collectDateSegments(described.node, found);
  expect(found.length === 3, `${label} field present`);
  return found;
}

async function clickDateSegment(sessionId, segment) {
  const boxed = await ctx.cdp.send(
    'DOM.getBoxModel',
    segment.nodeId ? { nodeId: segment.nodeId } : { backendNodeId: segment.backendNodeId },
    sessionId,
  );
  const point = pointFromQuad(boxed.model.content, 'center');
  await mouseClick(sessionId, point.x, point.y);
  await delay(40);
}

async function typeDigit(sessionId, digit) {
  const vk = digit.charCodeAt(0);
  const down = {
    type: 'keyDown',
    key: digit,
    code: `Digit${digit}`,
    text: digit,
    unmodifiedText: digit,
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk,
  };
  await ctx.cdp.send('Input.dispatchKeyEvent', down, sessionId);
  await ctx.cdp.send(
    'Input.dispatchKeyEvent',
    {
      type: 'keyUp',
      key: digit,
      code: `Digit${digit}`,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
    },
    sessionId,
  );
  await delay(40);
}

async function typeDate(label, assertion) {
  const sessionId = ctx.librarySession;
  const segments = await dateSegments(sessionId, label);
  const digits = {
    year: ctx.isoDate.slice(0, 4),
    month: ctx.isoDate.slice(5, 7),
    day: ctx.isoDate.slice(8, 10),
  };
  for (const segment of segments) {
    await clickDateSegment(sessionId, segment);
    for (const digit of digits[segment.part] ?? '') await typeDigit(sessionId, digit);
  }
  await expectAriaValue(
    sessionId,
    label,
    ctx.isoDate,
    `${assertion} empty`,
    `${assertion} mismatch`,
  );
}

async function clearDate(label) {
  const sessionId = ctx.librarySession;
  const segments = await dateSegments(sessionId, label);
  for (const segment of segments) {
    await clickDateSegment(sessionId, segment);
    for (let pressIndex = 0; pressIndex < 6; pressIndex += 1) await press(sessionId, 'Backspace');
  }
  await expectAriaValue(sessionId, label, '', `${label} field value`, `${label} field value`);
}

async function dragSelection() {
  const sessionId = ctx.librarySession;
  expect(
    (await page(sessionId, markTextBlock, ctx.seed.assistantMessageId)) === true,
    'message text present',
  );
  const boxed = await markerModel(sessionId);
  const from = pointFromQuad(boxed.model.content, 'left');
  const to = pointFromQuad(boxed.model.content, 'right');
  await clearMarker(sessionId);
  await mouse(sessionId, 'mouseMoved', from.x, from.y, 'none', 0);
  await mouse(sessionId, 'mousePressed', from.x, from.y, 'left', 1);
  const stepsAcross = 8;
  for (let step = 1; step <= stepsAcross; step += 1) {
    const x = from.x + ((to.x - from.x) * step) / stepsAcross;
    const y = from.y + ((to.y - from.y) * step) / stepsAcross;
    await mouse(sessionId, 'mouseMoved', x, y, 'left', 1);
  }
  await mouse(sessionId, 'mouseReleased', to.x, to.y, 'left', 0);
}

function markTextBlock(id) {
  document.querySelectorAll('[data-smoke-target]').forEach((node) => {
    node.removeAttribute('data-smoke-target');
  });
  const item = document.getElementById(`library-message-${id}`);
  const block = item?.querySelector('[data-block-text]');
  if (!(block instanceof HTMLElement)) return false;
  block.setAttribute('data-smoke-target', '1');
  return true;
}

function selectionInsideList() {
  const list = document.querySelector('ol');
  const selection = document.getSelection();
  if (!list || !selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  return (
    selection.toString().length > 0 &&
    list.contains(range.startContainer) &&
    list.contains(range.endContainer)
  );
}

function buttonEnabled(name) {
  const button = [...document.querySelectorAll('button')].find((node) => {
    return node.textContent.trim() === name;
  });
  return button instanceof HTMLButtonElement && button.disabled === false;
}

function buttonDisabled(name) {
  const button = [...document.querySelectorAll('button')].find((node) => {
    return node.textContent.trim() === name;
  });
  return button instanceof HTMLButtonElement && button.disabled === true;
}

function savedCountIs(count) {
  const found = [...document.querySelectorAll('button')].filter((button) => {
    return button.textContent.trim() === 'Delete saved item';
  }).length;
  return found === count;
}

async function reloadLibrary(label) {
  await ctx.cdp.send('Page.reload', { ignoreCache: true }, ctx.librarySession);
  await until(ctx.librarySession, librarySettled, null, label, 20000);
}

function librarySettled() {
  const text = document.body.innerText;
  if (text.includes('Could not load the library.')) return false;
  if (text.includes('Loading conversations.')) return false;
  return document.querySelector('[aria-label="Conversations"] [role="option"]') !== null;
}

function listHasTitle(title) {
  const options = [...document.querySelectorAll('[aria-label="Conversations"] [role="option"]')];
  return options.some((option) => option.innerText.includes(title));
}

function firstIsTitle(title) {
  const option = document.querySelector('[aria-label="Conversations"] [role="option"]');
  return option?.innerText.includes(title) === true;
}

function singleHit(title) {
  const options = [...document.querySelectorAll('[aria-label="Search results"] [role="option"]')];
  return options.length === 1 && options[0].innerText.includes(title);
}

function resultsStayOpen() {
  const results = document.querySelector('[aria-label="Search results"]');
  const conversations = document.querySelector('[aria-label="Conversations"]');
  const miss = document.body.innerText.includes('No matches. Check the spelling or the filters.');
  return (results !== null || miss) && conversations === null;
}

async function waitUntilSearchReady() {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    const status = await page(ctx.librarySession, function () {
      const text = document.body.innerText;
      if (text.includes('Search could not be prepared.')) return 'unavailable';
      if (text.includes('Preparing search.') || text.includes('Loading conversations.'))
        return 'wait';
      return 'ready';
    });
    if (status === 'ready') return;
    if (status === 'unavailable') throw new SmokeAssertion('search ready');
    await delay(80);
  }
  throw new SmokeAssertion('search ready');
}

async function resize(targetId) {
  const win = await ctx.cdp.send('Browser.getWindowForTarget', { targetId });
  await ctx.cdp.send('Browser.setWindowBounds', {
    windowId: win.windowId,
    bounds: { width: 1440, height: 1100, windowState: 'normal' },
  });
}

async function openExtensionPage(path) {
  const created = await ctx.cdp.send('Target.createTarget', {
    url: `chrome-extension://${ctx.extensionId}/${path}`,
  });
  expect(typeof created.targetId === 'string', 'extension page opened');
  const attached = await ctx.cdp.send('Target.attachToTarget', {
    targetId: created.targetId,
    flatten: true,
  });
  expect(typeof attached.sessionId === 'string', 'extension page attached');
  await ctx.cdp.send('Page.enable', {}, attached.sessionId);
  await ctx.cdp.send('Runtime.enable', {}, attached.sessionId);
  await ctx.cdp.send('DOM.enable', {}, attached.sessionId);
  return { targetId: created.targetId, sessionId: attached.sessionId };
}

function popupReady() {
  return (
    document.querySelector('h1')?.textContent?.trim() === 'Total Recall' &&
    [...document.querySelectorAll('button')].some(
      (button) => button.textContent.trim() === 'Open Library',
    )
  );
}

function emptyLibraryReady() {
  return document.body.innerText.includes('No conversations yet.');
}

async function launchChrome() {
  ctx.stderr = '';
  ctx.targets = new Map();
  ctx.child = spawn(
    chromeBinary,
    [
      `--user-data-dir=${ctx.profile}`,
      '--remote-debugging-pipe',
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ],
    { detached: true, stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'] },
  );
  ctx.child.stdout?.on('data', () => {});
  ctx.child.stderr?.on('data', (chunk) => {
    ctx.stderr = `${ctx.stderr}${chunk.toString()}`.slice(-8000);
  });
  ctx.cdp = new Cdp(ctx.child);
  ctx.cdp.listen(onCdpEvent);
  await ctx.cdp.send('Target.setDiscoverTargets', { discover: true }, undefined, 40000);
}

async function stopChrome(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.stdio[3]?.end();
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
  const exited = await waitExit(child, 10000);
  if (!exited && child.exitCode === null && child.signalCode === null) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
    await waitExit(child, 5000);
  }
  for (const stream of [child.stdio[1], child.stdio[2], child.stdio[3], child.stdio[4]]) {
    stream?.destroy();
  }
}

function waitExit(child, timeout) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolvePromise) => {
    const timer = setTimeout(() => resolvePromise(false), timeout);
    child.once('exit', () => {
      clearTimeout(timer);
      resolvePromise(true);
    });
  });
}

async function cleanup() {
  const child = ctx.child;
  ctx.child = null;
  ctx.cdp = null;
  if (child) await stopChrome(child);
  if (ctx.profile) {
    await rm(ctx.profile, { recursive: true, force: true });
    ctx.profile = '';
  }
}

async function readChromeVersion() {
  try {
    await access(chromeBinary);
  } catch {
    throw new SmokeAssertion('chrome binary present');
  }
  const output = await new Promise((resolvePromise, reject) => {
    const child = spawn(chromeBinary, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout?.on('data', (chunk) => {
      text += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new SmokeAssertion('chrome version present'));
    }, 15000);
    child.once('error', () => {
      clearTimeout(timer);
      reject(new SmokeAssertion('chrome binary present'));
    });
    child.once('exit', () => {
      clearTimeout(timer);
      resolvePromise(text.trim().split('\n')[0] ?? '');
    });
  });
  expect(output.startsWith('Google Chrome'), 'chrome version present');
  return output;
}

function assertFixture(seed) {
  const older = seed.older.messages.map((message) => message.normalizedText).join('\n');
  const assistant = seed.newer.messages.find((message) => message.role === 'assistant');
  const user = seed.newer.messages.find((message) => message.role === 'user');
  expect(
    assistant !== undefined && Array.isArray(assistant.content),
    'assistant content blocks present',
  );
  expect(user !== undefined, 'user message present');
  expect(
    !user.normalizedText.includes(seed.assistantToken),
    'assistant token stays on the assistant message',
  );
  for (const token of [seed.assistantToken, seed.exactPhrase, seed.unicodeToken]) {
    expect(!older.includes(token), 'older text excludes search tokens');
    expect(assistant.normalizedText.includes(token), 'newer text includes search tokens');
  }
}

function seedArchive(payload) {
  return new Promise((resolvePromise) => {
    const finish = (value) => resolvePromise(value);
    const timer = setTimeout(() => {
      finish({ rejected: false, count: 0, messages: 0, version: 0, indexed: false });
    }, 10000);
    const open = indexedDB.open('total-recall');
    open.onerror = () => {
      clearTimeout(timer);
      finish({ rejected: false, count: 0, messages: 0, version: 0, indexed: false });
    };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['conversations', 'messages'], 'readwrite');
      const conversations = tx.objectStore('conversations');
      const messages = tx.objectStore('messages');
      const indexed = conversations.indexNames.contains('sourceKey');
      const older = {
        ...payload.seed.older.conversation,
        firstCapturedAt: payload.olderAt,
        lastCapturedAt: payload.olderAt,
      };
      const newer = {
        ...payload.seed.newer.conversation,
        firstCapturedAt: payload.newerAt,
        lastCapturedAt: payload.newerAt,
      };
      conversations.put(older);
      conversations.put(newer);
      for (const message of payload.seed.older.messages) messages.put(message);
      for (const message of payload.seed.newer.messages) messages.put(message);
      tx.onabort = () => {
        clearTimeout(timer);
        finish({ rejected: false, count: 0, messages: 0, version: db.version, indexed });
      };
      tx.oncomplete = () => {
        const check = db.transaction('conversations', 'readwrite');
        const store = check.objectStore('conversations');
        const duplicate = { ...newer, id: payload.seed.duplicateId };
        const request = store.add(duplicate);
        request.onerror = (event) => {
          event.preventDefault();
          const rejected = request.error?.name === 'ConstraintError';
          const countTx = db.transaction(['conversations', 'messages'], 'readonly');
          const conversationCount = countTx.objectStore('conversations').count();
          const messageCount = countTx.objectStore('messages').count();
          let conversationsTotal = 0;
          let messagesTotal = 0;
          conversationCount.onsuccess = () => {
            conversationsTotal = conversationCount.result;
          };
          messageCount.onsuccess = () => {
            messagesTotal = messageCount.result;
          };
          countTx.oncomplete = () => {
            clearTimeout(timer);
            finish({
              rejected,
              count: conversationsTotal,
              messages: messagesTotal,
              version: db.version,
              indexed,
            });
          };
        };
        request.onsuccess = () => {
          clearTimeout(timer);
          finish({ rejected: false, count: 3, messages: 0, version: db.version, indexed });
        };
      };
    };
  });
}

async function scenarioLoad() {
  chromeVersionText = await readChromeVersion();
  await access(extensionDir).catch(() => {
    throw new SmokeAssertion('chrome build present');
  });
  ctx.profile = await mkdtemp(join(tmpdir(), 'total-recall-chrome-'));
  ctx.seed = JSON.parse(await readFile(seedPath, 'utf8'));
  assertFixture(ctx.seed);
  ctx.displayTitle = ctx.seed.newer.conversation.title;
  ctx.newerMs = Date.now();
  ctx.olderMs = ctx.newerMs - 31 * dayMs;
  ctx.isoDate = localIsoDate(ctx.newerMs);
  await launchChrome();
  const loaded = await ctx.cdp.send(
    'Extensions.loadUnpacked',
    { path: extensionDir },
    undefined,
    40000,
  );
  expect(typeof loaded.id === 'string' && loaded.id.length > 0, 'extension id present');
  ctx.extensionId = loaded.id;
  const popup = await openExtensionPage('popup.html');
  ctx.popupSession = popup.sessionId;
  await until(ctx.popupSession, popupReady, null, 'popup heading present', 20000);
  expect(
    (await page(ctx.popupSession, function () {
      return document.querySelector('h1')?.textContent?.trim() === 'Total Recall';
    })) === true,
    'popup heading present',
  );
  expect(
    (await page(ctx.popupSession, function () {
      return [...document.querySelectorAll('p')].some((node) => {
        return node.textContent.trim() === 'Local archive. No AI API is configured.';
      });
    })) === true,
    'privacy copy present',
  );
  expect(
    (await page(ctx.popupSession, function () {
      return [...document.querySelectorAll('button')].some((button) => {
        return button.textContent.trim() === 'Open Library';
      });
    })) === true,
    'open library button present',
  );
  const library = await openExtensionPage('library.html');
  ctx.librarySession = library.sessionId;
  await resize(library.targetId);
  await until(ctx.librarySession, emptyLibraryReady, null, 'empty library copy present', 20000);
  await until(
    ctx.librarySession,
    function () {
      const labels = [...document.querySelectorAll('nav button')].map((button) =>
        button.textContent.trim(),
      );
      const expected = [
        'All conversations',
        'Recent',
        'Pinned',
        'Projects',
        'Tags',
        'Import/Export',
        'Settings',
      ];
      return expected.every((label) => labels.includes(label));
    },
    null,
    'nav buttons present',
  );
  await clickButton(ctx.librarySession, 'Import/Export');
  await until(
    ctx.librarySession,
    function () {
      return document.body.innerText.includes(
        'A Markdown import adds conversations. The JSON file is what you restore.',
      );
    },
    null,
    'import export preview',
  );
  await clickButton(ctx.librarySession, 'Settings');
  await until(
    ctx.librarySession,
    function () {
      const text = document.body.innerText;
      return (
        !text.includes(
          'A Markdown import adds conversations. The JSON file is what you restore.',
        ) &&
        (text.includes('Enable ChatGPT') || text.includes('Turn off ChatGPT'))
      );
    },
    null,
    'settings providers',
  );
}

async function scenarioPopup() {
  const before = new Set(ctx.targets.keys());
  await clickButton(ctx.popupSession, 'Open Library');
  const start = Date.now();
  let opened = false;
  while (Date.now() - start < 10000) {
    for (const info of ctx.targets.values()) {
      if (before.has(info.targetId)) continue;
      const prefix = `chrome-extension://${ctx.extensionId}/library.html`;
      if (
        info.url === prefix ||
        info.url.startsWith(`${prefix}?`) ||
        info.url.startsWith(`${prefix}#`)
      ) {
        opened = true;
      }
    }
    if (opened) break;
    await delay(80);
  }
  expect(opened, 'library target opened from popup');
}

async function expectNav(name) {
  await until(
    ctx.librarySession,
    function (expected) {
      const nav = document.querySelector('nav');
      if (!nav) return false;
      const buttons = [...nav.querySelectorAll('button')];
      const focused = document.activeElement;
      const zeros = buttons.filter((button) => button.tabIndex === 0);
      return (
        focused instanceof HTMLButtonElement &&
        focused.textContent.trim() === expected &&
        zeros.length === 1 &&
        zeros[0] === focused
      );
    },
    name,
    `focused nav button is ${name}`,
  );
}

async function scenarioKeyboard() {
  await clickButton(ctx.librarySession, 'All conversations');
  await until(
    ctx.librarySession,
    function () {
      const nav = document.querySelector('nav');
      return nav !== null && nav.tabIndex < 0 && !nav.hasAttribute('tabindex');
    },
    null,
    'nav is not focusable',
  );
  await expectNav('All conversations');
  await press(ctx.librarySession, 'ArrowDown');
  await expectNav('Recent');
  await press(ctx.librarySession, 'ArrowDown');
  await expectNav('Pinned');
  await press(ctx.librarySession, 'Enter');
  await until(
    ctx.librarySession,
    function () {
      return document.body.innerText.includes('No pinned conversations.');
    },
    null,
    'pinned empty state',
  );
  await press(ctx.librarySession, 'ArrowUp');
  await expectNav('Recent');
  await press(ctx.librarySession, 'Home');
  await expectNav('All conversations');
  await press(ctx.librarySession, 'End');
  await expectNav('Settings');
}

async function scenarioDuplicate() {
  const result = await page(ctx.librarySession, seedArchive, {
    seed: ctx.seed,
    olderAt: new Date(ctx.olderMs).toISOString(),
    newerAt: new Date(ctx.newerMs).toISOString(),
  });
  expect(result?.indexed === true, 'sourceKey index present');
  expect(typeof result?.version === 'number' && result.version >= 1, 'archive database open');
  expect(result?.rejected === true, 'duplicate sourceKey rejected');
  expect(result?.count === 2, 'conversation row count');
  expect(result?.messages === 3, 'message row count');
}

async function openConversation(title) {
  await until(ctx.librarySession, listHasTitle, title, 'conversation option present');
  await clickMarked(
    ctx.librarySession,
    function (expected) {
      document.querySelectorAll('[data-smoke-target]').forEach((node) => {
        node.removeAttribute('data-smoke-target');
      });
      const option = [
        ...document.querySelectorAll('[aria-label="Conversations"] [role="option"]'),
      ].find((node) => node.innerText.includes(expected));
      if (!(option instanceof HTMLElement)) return false;
      option.setAttribute('data-smoke-target', '1');
      return true;
    },
    title,
    'center',
    'conversation option present',
  );
  await until(
    ctx.librarySession,
    function () {
      return (
        !document.body.innerText.includes('Loading messages.') &&
        document.querySelector('ol > li') !== null
      );
    },
    null,
    'messages loaded',
  );
}

async function scenarioReader() {
  await reloadLibrary('library list ready');
  await until(ctx.librarySession, firstIsTitle, ctx.displayTitle, 'newer conversation is first');
  expect(
    (await page(ctx.librarySession, function () {
      return document.querySelectorAll('[aria-label="Conversations"] [role="option"]').length === 2;
    })) === true,
    'conversation list count',
  );
  await openConversation(ctx.displayTitle);
  expect(
    (await page(ctx.librarySession, function () {
      const roles = [...document.querySelectorAll('ol > li')].map((item) => {
        return item.querySelector('p')?.textContent?.trim() ?? '';
      });
      return roles.length === 2 && roles[0] === 'User' && roles[1] === 'Assistant';
    })) === true,
    'message role order',
  );
  expect(
    (await page(ctx.librarySession, function () {
      return document.querySelectorAll('img').length === 0;
    })) === true,
    'img count',
  );
  expect(
    (await page(ctx.librarySession, function () {
      return document.querySelectorAll('ol a').length === 0;
    })) === true,
    'message link count',
  );
  expect(
    (await page(ctx.librarySession, function () {
      return [...document.querySelectorAll('ol pre')].some((pre) => pre.querySelector('code'));
    })) === true,
    'code block present',
  );
  expect(
    (await page(ctx.librarySession, function () {
      const hosts = [...document.querySelectorAll('ol [data-math-source]')];
      const squared = hosts.find((host) => host.getAttribute('data-math-source') === 'x^2+y^2');
      const align = hosts.find((host) => {
        return (host.getAttribute('data-math-source') ?? '').includes('\\begin{align}');
      });
      return (
        squared instanceof HTMLElement &&
        squared.querySelector('math') !== null &&
        align instanceof HTMLElement &&
        align.querySelector('math')?.getAttribute('display') === 'block'
      );
    })) === true,
    'math block present',
  );
  expect(
    (await page(
      ctx.librarySession,
      function (token) {
        const root = document.querySelector('ol');
        if (!root) return false;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          if ((node.nodeValue ?? '').includes(token)) return true;
          node = walker.nextNode();
        }
        return false;
      },
      ctx.seed.unicodeToken,
    )) === true,
    'unicode text node present',
  );
  expect(
    (await page(ctx.librarySession, function () {
      const root = document.querySelector('ol');
      if (!root) return false;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        if ((node.nodeValue ?? '').includes('<img')) return true;
        node = walker.nextNode();
      }
      return false;
    })) === true,
    'html text node present',
  );
  await clickButton(ctx.librarySession, 'Recent');
  await until(
    ctx.librarySession,
    function (title) {
      const options = [
        ...document.querySelectorAll('[aria-label="Conversations"] [role="option"]'),
      ];
      return options.length === 1 && options[0].innerText.includes(title);
    },
    ctx.displayTitle,
    'recent list includes the newer conversation',
  );
}

async function scenarioOriginal() {
  await clickButton(ctx.librarySession, 'All conversations');
  await openConversation(ctx.displayTitle);
  const shown = await page(ctx.librarySession, function () {
    const button = [...document.querySelectorAll('button')].find((node) => {
      return node.textContent.trim() === 'Open original';
    });
    const text = button?.previousElementSibling?.textContent?.trim() ?? '';
    return {
      text,
      https: text.startsWith('https://'),
      hash: text.includes('#'),
      tracking: text.includes('utm_'),
    };
  });
  expect(shown?.https === true, 'source is https');
  expect(shown?.hash === false, 'source hash absent');
  expect(shown?.tracking === false, 'tracking param absent');
  const before = new Set(ctx.targets.keys());
  await clickButton(ctx.librarySession, 'Open original');
  const start = Date.now();
  let opened = false;
  while (Date.now() - start < 10000) {
    for (const info of ctx.targets.values()) {
      if (!before.has(info.targetId) && info.url === shown.text) opened = true;
    }
    if (opened) break;
    await delay(80);
  }
  expect(opened, 'original target present');
  expect(
    (await page(ctx.librarySession, function () {
      return location.protocol === 'chrome-extension:' && location.pathname === '/library.html';
    })) === true,
    'library page stayed open',
  );
}

async function scenarioTitle() {
  await clickButton(ctx.librarySession, 'Edit title');
  await until(
    ctx.librarySession,
    function () {
      return document.querySelector('input[aria-label="Title"]') instanceof HTMLInputElement;
    },
    null,
    'title field present',
  );
  await fillAria(
    ctx.librarySession,
    'Title',
    editedTitle,
    'title field empty',
    'title field mismatch',
  );
  await clickButton(ctx.librarySession, 'Save title');
  await until(
    ctx.librarySession,
    function () {
      return [...document.querySelectorAll('button')].some(
        (button) => button.textContent.trim() === 'Edit title',
      );
    },
    null,
    'title saved',
  );
  ctx.displayTitle = editedTitle;
  await reloadLibrary('edited title present');
  await until(ctx.librarySession, listHasTitle, editedTitle, 'edited title present');
  expect(
    (await page(
      ctx.librarySession,
      function (titles) {
        const option = [
          ...document.querySelectorAll('[aria-label="Conversations"] [role="option"]'),
        ].find((node) => node.innerText.includes(titles.next));
        return option !== undefined && !option.innerText.includes(titles.previous);
      },
      { next: editedTitle, previous: ctx.seed.newer.conversation.title },
    )) === true,
    'edited title present',
  );
}

function sectionHidesConversations(emptyCopy) {
  const conversations = document.querySelector('[aria-label="Conversations"]');
  return conversations === null && document.body.innerText.includes(emptyCopy);
}

async function scenarioOrganize() {
  await clickButton(ctx.librarySession, 'Projects');
  await until(
    ctx.librarySession,
    function () {
      const reader = document.querySelector('[aria-label="Reader"]');
      return (
        reader?.innerText.includes('Select a conversation.') === true &&
        document.querySelector('[aria-label="Conversations"]') === null &&
        document.body.innerText.includes('No projects yet.')
      );
    },
    null,
    'reader selection cleared',
  );
  await fillLabeled(ctx.librarySession, 'Project name', projectName, 'project name field');
  await clickButton(ctx.librarySession, 'Create project');
  await until(
    ctx.librarySession,
    function (name) {
      const created = [...document.querySelectorAll('button')].some(
        (button) => button.textContent.trim() === name,
      );
      return created && document.querySelector('[aria-label="Conversations"]') === null;
    },
    projectName,
    'projects hide conversations',
  );
  await clickButton(ctx.librarySession, 'Tags');
  await until(
    ctx.librarySession,
    sectionHidesConversations,
    'No tags yet.',
    'tags hide conversations',
  );
  await fillLabeled(ctx.librarySession, 'Tag name', tagName, 'tag name field');
  await clickButton(ctx.librarySession, 'Create tag');
  await until(
    ctx.librarySession,
    function (name) {
      const created = [...document.querySelectorAll('button')].some(
        (button) => button.textContent.trim() === name,
      );
      return created && document.querySelector('[aria-label="Conversations"]') === null;
    },
    tagName,
    'tags hide conversations',
  );
  await clickButton(ctx.librarySession, 'All conversations');
  await openConversation(ctx.displayTitle);
  expect(
    (await page(ctx.librarySession, function () {
      const select = [...document.querySelectorAll('select')].find((node) => {
        return node.options[0]?.textContent?.trim() === 'No project';
      });
      return select instanceof HTMLSelectElement && select.selectedIndex === 0;
    })) === true,
    'reader project starts at No project',
  );
  await chooseReaderProject(projectName, 'reader project assigned');
  await until(
    ctx.librarySession,
    function (name) {
      const select = [...document.querySelectorAll('select')].find((node) => {
        return node.options[0]?.textContent?.trim() === 'No project';
      });
      return select?.selectedOptions[0]?.textContent?.trim() === name;
    },
    projectName,
    'reader project assigned',
  );
  await fillLabeled(ctx.librarySession, 'Add tag', tagName, 'add tag field');
  await clickButton(ctx.librarySession, 'Add tag');
  await until(
    ctx.librarySession,
    function (name) {
      return [...document.querySelectorAll('button')].some(
        (button) => button.textContent.trim() === `Remove ${name}`,
      );
    },
    tagName,
    'tag assigned',
  );
  await clickButton(ctx.librarySession, 'Pin');
  await until(ctx.librarySession, buttonEnabled, 'Unpin', 'conversation pinned');
  await clickButton(ctx.librarySession, 'Archive');
  await until(ctx.librarySession, buttonEnabled, 'Unarchive', 'conversation archived');
  await clickButton(ctx.librarySession, 'Pinned');
  await until(
    ctx.librarySession,
    function (title) {
      const options = [
        ...document.querySelectorAll('[aria-label="Conversations"] [role="option"]'),
      ];
      return options.length === 1 && options[0].innerText.includes(title);
    },
    ctx.displayTitle,
    'pinned list includes the conversation',
  );
  await clickButton(ctx.librarySession, 'Projects');
  await clickButton(ctx.librarySession, projectName);
  await until(
    ctx.librarySession,
    function (title) {
      const options = [
        ...document.querySelectorAll('[aria-label="Conversations"] [role="option"]'),
      ];
      return options.length === 1 && options[0].innerText.includes(title);
    },
    ctx.displayTitle,
    'project drill lists the conversation',
  );
  await clickButton(ctx.librarySession, 'Tags');
  await clickButton(ctx.librarySession, tagName);
  await until(
    ctx.librarySession,
    function (title) {
      const options = [
        ...document.querySelectorAll('[aria-label="Conversations"] [role="option"]'),
      ];
      return options.length === 1 && options[0].innerText.includes(title);
    },
    ctx.displayTitle,
    'tag drill lists the conversation',
  );
  await clickButton(ctx.librarySession, 'All conversations');
  await openConversation(ctx.displayTitle);
  await clickButton(ctx.librarySession, 'Save message', 1);
  await clickButton(ctx.librarySession, 'Save');
  await until(ctx.librarySession, savedCountIs, 1, 'saved message present');
  expect(
    (await page(ctx.librarySession, buttonDisabled, 'Save selected text')) === true,
    'save selected text disabled',
  );
  await dragSelection();
  await until(ctx.librarySession, selectionInsideList, null, 'message selection present');
  await until(
    ctx.librarySession,
    buttonEnabled,
    'Save selected text',
    'save selected text enabled',
  );
  await clickButton(ctx.librarySession, 'Save selected text');
  await clickButton(ctx.librarySession, 'Save');
  await until(ctx.librarySession, savedCountIs, 2, 'saved excerpt present');
  await clickButton(ctx.librarySession, 'Show source');
  await until(
    ctx.librarySession,
    function (id) {
      const active = document.activeElement;
      return active instanceof HTMLElement && active.id === `library-message-${id}`;
    },
    ctx.seed.assistantMessageId,
    'show source focused the message',
  );
  await clickButton(ctx.librarySession, 'Delete saved item');
  await clickButton(ctx.librarySession, 'Confirm delete');
  await until(ctx.librarySession, savedCountIs, 1, 'one saved item remains');
}

async function replaceQuery(text, emptyLabel, mismatchLabel) {
  await fillAria(ctx.librarySession, 'Search', text, emptyLabel, mismatchLabel);
}

async function scenarioSearch() {
  await clickButton(ctx.librarySession, 'All conversations');
  await waitUntilSearchReady();
  ctx.networkViolation = false;
  ctx.guard = true;
  await ctx.cdp.send('Network.enable', {}, ctx.librarySession);
  try {
    await replaceQuery(ctx.seed.assistantToken, 'search field empty', 'search field mismatch');
    await until(ctx.librarySession, singleHit, ctx.displayTitle, 'search hit present');
    await until(
      ctx.librarySession,
      function () {
        const option = document.querySelector('[aria-label="Search results"] [role="option"]');
        return option !== null && option.querySelectorAll('p').length >= 3;
      },
      null,
      'snippet present',
    );
    await clickMarked(
      ctx.librarySession,
      function () {
        document.querySelectorAll('[data-smoke-target]').forEach((node) => {
          node.removeAttribute('data-smoke-target');
        });
        const option = document.querySelector('[aria-label="Search results"] [role="option"]');
        if (!(option instanceof HTMLElement)) return false;
        option.setAttribute('data-smoke-target', '1');
        return true;
      },
      null,
      'center',
      'search hit present',
    );
    await until(
      ctx.librarySession,
      function (id) {
        const active = document.activeElement;
        return active instanceof HTMLElement && active.id === `library-message-${id}`;
      },
      ctx.seed.assistantMessageId,
      'assistant message focused',
    );
    await replaceQuery(`"${ctx.seed.exactPhrase}"`, 'search field empty', 'search field mismatch');
    await until(ctx.librarySession, singleHit, ctx.displayTitle, 'exact phrase hit present');
    await replaceQuery(ctx.seed.unicodeToken, 'search field empty', 'search field mismatch');
    await until(ctx.librarySession, singleHit, ctx.displayTitle, 'unicode search hit present');
    await replaceQuery(missingQuery, 'search field empty', 'search field mismatch');
    await until(
      ctx.librarySession,
      function () {
        return document.body.innerText.includes('No matches. Check the spelling or the filters.');
      },
      null,
      'no matches copy present',
    );
    await chooseOption(ctx.librarySession, 'Provider', 'Gemini', 'gemini filter matches');
    await replaceQuery('', 'search field empty', 'search field mismatch');
    await until(ctx.librarySession, resultsStayOpen, null, 'search results stay open');
    await until(ctx.librarySession, singleHit, ctx.displayTitle, 'gemini filter matches');
    await chooseOption(ctx.librarySession, 'Provider', 'ChatGPT', 'chatgpt filter matches');
    await until(
      ctx.librarySession,
      singleHit,
      ctx.seed.older.conversation.title,
      'chatgpt filter matches',
    );
    await chooseOption(ctx.librarySession, 'Provider', 'Any', 'provider filter cleared');
    await chooseOption(ctx.librarySession, 'Project', projectName, 'project filter matches');
    await until(ctx.librarySession, singleHit, ctx.displayTitle, 'project filter matches');
    await chooseOption(ctx.librarySession, 'Project', 'Any', 'project filter cleared');
    await chooseOption(ctx.librarySession, 'Tag', tagName, 'tag filter matches');
    await until(ctx.librarySession, singleHit, ctx.displayTitle, 'tag filter matches');
    await chooseOption(ctx.librarySession, 'Tag', 'Any', 'tag filter cleared');
    await clickCheckbox('Pinned only');
    await until(ctx.librarySession, singleHit, ctx.displayTitle, 'pinned filter matches');
    await clickCheckbox('Pinned only');
    await clickCheckbox('Archived only');
    await until(ctx.librarySession, singleHit, ctx.displayTitle, 'archived filter matches');
    await clickCheckbox('Archived only');
    await typeDate('From', 'from field value');
    await typeDate('To', 'to field value');
    await until(ctx.librarySession, singleHit, ctx.displayTitle, 'date filter matches');
    await clearDate('From');
    await clearDate('To');
    await chooseOption(ctx.librarySession, 'Provider', 'Any', 'provider filter cleared');
    await chooseOption(ctx.librarySession, 'Project', 'Any', 'project filter cleared');
    await chooseOption(ctx.librarySession, 'Tag', 'Any', 'tag filter cleared');
    await page(ctx.librarySession, function () {
      const pinned = [...document.querySelectorAll('label')].find((node) =>
        node.textContent?.includes('Pinned only'),
      );
      const archived = [...document.querySelectorAll('label')].find((node) => {
        return node.textContent?.includes('Archived only');
      });
      const pinnedBox = pinned?.querySelector('input');
      const archivedBox = archived?.querySelector('input');
      return pinnedBox instanceof HTMLInputElement &&
        archivedBox instanceof HTMLInputElement &&
        pinnedBox.checked === false &&
        archivedBox.checked === false
        ? true
        : false;
    }).then((clear) => {
      expect(clear === true, 'checkbox filters cleared');
    });
    await replaceQuery('', 'search field empty', 'search field mismatch');
    await until(
      ctx.librarySession,
      function () {
        const conversations = document.querySelector('[aria-label="Conversations"]');
        const results = document.querySelector('[aria-label="Search results"]');
        return conversations !== null && results === null;
      },
      null,
      'conversation list restored',
    );
    await reloadLibrary('library list ready');
    await waitUntilSearchReady();
    await replaceQuery(ctx.seed.assistantToken, 'search field empty', 'search field mismatch');
    await until(ctx.librarySession, singleHit, ctx.displayTitle, 'search hit after reload');
    await delay(250);
    expect(ctx.networkViolation === false, 'request left the extension origin');
  } finally {
    ctx.guard = false;
    if (ctx.cdp && ctx.librarySession) {
      await ctx.cdp.send('Network.disable', {}, ctx.librarySession).catch(() => undefined);
    }
  }
}

async function scenarioRemove() {
  await fillAria(ctx.librarySession, 'Search', '', 'search field empty', 'search field mismatch');
  await clickButton(ctx.librarySession, 'Projects');
  await clickButton(ctx.librarySession, 'Delete project');
  await clickButton(ctx.librarySession, 'Confirm delete');
  await until(
    ctx.librarySession,
    function () {
      return document.body.innerText.includes('No projects yet.');
    },
    null,
    'project removed',
  );
  await clickButton(ctx.librarySession, 'Tags');
  await clickButton(ctx.librarySession, 'Delete tag');
  await clickButton(ctx.librarySession, 'Confirm delete');
  await until(
    ctx.librarySession,
    function () {
      return document.body.innerText.includes('No tags yet.');
    },
    null,
    'tag removed',
  );
  await clickButton(ctx.librarySession, 'All conversations');
  await until(
    ctx.librarySession,
    function () {
      return document.querySelectorAll('[aria-label="Conversations"] [role="option"]').length === 2;
    },
    null,
    'conversation list count',
  );
  await openConversation(ctx.displayTitle);
  expect(
    (await page(ctx.librarySession, function () {
      const select = [...document.querySelectorAll('select')].find((node) => {
        return node.options[0]?.textContent?.trim() === 'No project';
      });
      const remove = [...document.querySelectorAll('button')].some((button) => {
        return button.textContent.trim().startsWith('Remove ');
      });
      return select instanceof HTMLSelectElement && select.selectedIndex === 0 && remove === false;
    })) === true,
    'conversation has no project',
  );
  expect(
    (await page(ctx.librarySession, function () {
      const project = document.querySelector('select[aria-label="Project"]');
      const tag = document.querySelector('select[aria-label="Tag"]');
      const projectTexts = [...(project?.options ?? [])].map(
        (option) => option.textContent?.trim() ?? '',
      );
      const tagTexts = [...(tag?.options ?? [])].map((option) => option.textContent?.trim() ?? '');
      return (
        projectTexts.length === 1 &&
        projectTexts[0] === 'Any' &&
        tagTexts.length === 1 &&
        tagTexts[0] === 'Any'
      );
    })) === true,
    'project filter options',
  );
}

async function scenarioRestart() {
  const child = ctx.child;
  ctx.child = null;
  ctx.cdp = null;
  await stopChrome(child);
  await delay(300);
  await launchChrome();
  const loaded = await ctx.cdp.send(
    'Extensions.loadUnpacked',
    { path: extensionDir },
    undefined,
    40000,
  );
  expect(typeof loaded.id === 'string' && loaded.id.length > 0, 'extension id present');
  ctx.extensionId = loaded.id;
  const library = await openExtensionPage('library.html');
  ctx.librarySession = library.sessionId;
  await resize(library.targetId);
  await until(ctx.librarySession, listHasTitle, editedTitle, 'edited title present', 20000);
  await clickButton(ctx.librarySession, 'Pinned');
  await until(
    ctx.librarySession,
    function (title) {
      const options = [
        ...document.querySelectorAll('[aria-label="Conversations"] [role="option"]'),
      ];
      return (
        options.length === 1 &&
        options[0].innerText.includes(title) &&
        options[0].innerText.includes('Pinned') &&
        options[0].innerText.includes('Archived')
      );
    },
    editedTitle,
    'pinned list includes the conversation',
  );
  await openConversation(editedTitle);
  await until(ctx.librarySession, savedCountIs, 1, 'remaining saved item present');
  await clickButton(ctx.librarySession, 'Projects');
  await until(
    ctx.librarySession,
    function () {
      return document.body.innerText.includes('No projects yet.');
    },
    null,
    'project removed',
  );
  await clickButton(ctx.librarySession, 'Tags');
  await until(
    ctx.librarySession,
    function () {
      return document.body.innerText.includes('No tags yet.');
    },
    null,
    'tag removed',
  );
}

const actions = {
  load: scenarioLoad,
  popup: scenarioPopup,
  keyboard: scenarioKeyboard,
  duplicate: scenarioDuplicate,
  reader: scenarioReader,
  original: scenarioOriginal,
  title: scenarioTitle,
  organize: scenarioOrganize,
  search: scenarioSearch,
  remove: scenarioRemove,
  restart: scenarioRestart,
};

async function execute() {
  for (const key of order) {
    const step = steps.find((item) => item.key === key);
    process.stdout.write(`${step.title}\n`);
    try {
      await actions[key]();
      step.status = 'pass';
    } catch (error) {
      step.status = 'fail';
      step.label = error instanceof SmokeAssertion ? error.label : 'runner error';
      note(error);
      return;
    }
  }
}

process.on('exit', () => {
  try {
    writeReport();
  } catch {
    // The report is also written from the test finally block.
  }
});

test('chrome library smoke', { timeout: 360000 }, async () => {
  try {
    await execute();
  } finally {
    writeReport();
    process.stdout.write(`\n${renderReport()}\n`);
    await cleanup();
  }
  if (steps.some((step) => step.status !== 'pass')) {
    const failed = steps.find((step) => step.status === 'fail');
    throw new SmokeAssertion(failed?.label || 'runner error');
  }
});
