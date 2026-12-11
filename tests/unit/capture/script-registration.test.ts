import { describe, expect, it } from 'vitest';
import {
  CHATGPT_MATCHES,
  CLAUDE_MATCHES,
  GEMINI_MATCHES,
  MATH_PREVIEW_SCRIPTS,
  OPTIONAL_HOST_PERMISSIONS,
  PROVIDER_HOST_SCRIPTS,
} from '../../../src/capture/provider-hosts.ts';
import { planScriptSync, type ProviderFlagMap } from '../../../src/capture/script-registration.ts';

const none: ProviderFlagMap = { chatgpt: false, claude: false, gemini: false };
const allGranted: ProviderFlagMap = { chatgpt: true, claude: true, gemini: true };

describe('planScriptSync', () => {
  it('does not register a disabled provider that already has permission', () => {
    const plan = planScriptSync({
      enabled: none,
      mathPreview: allGranted,
      granted: allGranted,
      registeredIds: [],
      injectAll: false,
    });

    expect(plan.register).toEqual([]);
    expect(plan.inject).toEqual([]);
    expect(plan.unregisterIds).toEqual([]);
  });

  it('unregisters an enabled provider whose grant is gone and keeps a foreign id', () => {
    const plan = planScriptSync({
      enabled: { chatgpt: true, claude: false, gemini: false },
      mathPreview: none,
      granted: none,
      registeredIds: ['total-recall-chatgpt', 'total-recall-math-chatgpt', 'foreign-script'],
      injectAll: false,
    });

    expect(plan.register).toEqual([]);
    expect(plan.inject).toEqual([]);
    expect(plan.unregisterIds).toEqual(['total-recall-chatgpt', 'total-recall-math-chatgpt']);
  });

  it('registers an enabled granted provider once in the isolated world', () => {
    const plan = planScriptSync({
      enabled: { chatgpt: true, claude: false, gemini: false },
      mathPreview: none,
      granted: { chatgpt: true, claude: false, gemini: false },
      registeredIds: [],
      injectAll: false,
    });

    expect(plan.register).toEqual([
      {
        id: 'total-recall-chatgpt',
        js: ['content-scripts/chatgpt.js'],
        matches: [...CHATGPT_MATCHES],
        persistAcrossSessions: true,
        world: 'ISOLATED',
        runAt: 'document_idle',
      },
    ]);
    expect(plan.register[0]).not.toHaveProperty('allFrames');
    expect(plan.inject).toEqual([
      {
        provider: 'chatgpt',
        file: 'content-scripts/chatgpt.js',
        matches: [...CHATGPT_MATCHES],
      },
    ]);
    expect(plan.unregisterIds).toEqual([]);
  });

  it('registers nothing and injects nothing when the same script is already registered', () => {
    const plan = planScriptSync({
      enabled: { chatgpt: true, claude: true, gemini: false },
      mathPreview: none,
      granted: { chatgpt: true, claude: true, gemini: false },
      registeredIds: ['total-recall-chatgpt', 'total-recall-claude'],
      injectAll: false,
    });

    expect(plan.register).toEqual([]);
    expect(plan.inject).toEqual([]);
    expect(plan.unregisterIds).toEqual([]);
  });

  it('injects every desired provider on install without registering them again', () => {
    const plan = planScriptSync({
      enabled: { chatgpt: true, claude: true, gemini: false },
      mathPreview: { chatgpt: true, claude: false, gemini: true },
      granted: { chatgpt: true, claude: true, gemini: true },
      registeredIds: ['total-recall-chatgpt', 'total-recall-claude', 'total-recall-math-chatgpt'],
      injectAll: true,
    });

    expect(plan.register).toEqual([]);
    expect(plan.inject).toEqual([
      {
        provider: 'chatgpt',
        file: 'content-scripts/chatgpt.js',
        matches: [...CHATGPT_MATCHES],
      },
      {
        provider: 'claude',
        file: 'content-scripts/claude.js',
        matches: [...CLAUDE_MATCHES],
      },
      {
        provider: 'chatgpt',
        file: 'content-scripts/math-preview.js',
        matches: [...CHATGPT_MATCHES],
      },
    ]);
  });

  it('injects only providers this plan newly registered', () => {
    const plan = planScriptSync({
      enabled: { chatgpt: true, claude: true, gemini: true },
      mathPreview: none,
      granted: allGranted,
      registeredIds: ['total-recall-claude'],
      injectAll: false,
    });

    expect(plan.register.map((script) => script.id)).toEqual([
      'total-recall-chatgpt',
      'total-recall-gemini',
    ]);
    expect(plan.register[1]?.matches).toEqual(['https://gemini.google.com/*']);
    expect(plan.inject).toEqual([
      {
        provider: 'chatgpt',
        file: 'content-scripts/chatgpt.js',
        matches: [...CHATGPT_MATCHES],
      },
      {
        provider: 'gemini',
        file: 'content-scripts/gemini.js',
        matches: [...GEMINI_MATCHES],
      },
    ]);
    expect(plan.unregisterIds).toEqual([]);
    expect(CLAUDE_MATCHES.length).toBeGreaterThan(0);
  });

  it('registers the math script only when the provider is enabled, granted, and opted in', () => {
    const missing = planScriptSync({
      enabled: { chatgpt: true, claude: false, gemini: false },
      mathPreview: { chatgpt: false, claude: true, gemini: true },
      granted: { chatgpt: true, claude: true, gemini: false },
      registeredIds: ['total-recall-math-chatgpt'],
      injectAll: false,
    });
    expect(missing.register.map((script) => script.id)).toEqual(['total-recall-chatgpt']);
    expect(missing.inject.map((script) => script.file)).toEqual(['content-scripts/chatgpt.js']);
    expect(missing.unregisterIds).toEqual(['total-recall-math-chatgpt']);

    const added = planScriptSync({
      enabled: { chatgpt: true, claude: false, gemini: false },
      mathPreview: { chatgpt: true, claude: true, gemini: false },
      granted: { chatgpt: true, claude: false, gemini: false },
      registeredIds: ['total-recall-chatgpt'],
      injectAll: false,
    });
    expect(added.register.map((script) => script.id)).toEqual(['total-recall-math-chatgpt']);
    expect(added.inject).toEqual([
      {
        provider: 'chatgpt',
        file: 'content-scripts/math-preview.js',
        matches: [...CHATGPT_MATCHES],
      },
    ]);
    expect(MATH_PREVIEW_SCRIPTS.map((script) => script.id)).toEqual([
      'total-recall-math-chatgpt',
      'total-recall-math-claude',
      'total-recall-math-gemini',
    ]);
    expect(PROVIDER_HOST_SCRIPTS.map((script) => script.id)).not.toContain(
      'total-recall-math-chatgpt',
    );
    expect([...OPTIONAL_HOST_PERMISSIONS]).toEqual([
      'https://chatgpt.com/*',
      'https://www.chatgpt.com/*',
      'https://chat.openai.com/*',
      'https://claude.ai/*',
      'https://www.claude.ai/*',
      'https://gemini.google.com/*',
      'https://lh3.googleusercontent.com/*',
    ]);
  });
});
