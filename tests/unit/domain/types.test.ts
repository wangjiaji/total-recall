import { describe, expect, it } from 'vitest';
import {
  CAPTURE_ISSUES,
  CAPTURE_STATUSES,
  SETTINGS_PROVIDERS,
  SOURCE_PROVIDERS,
  clampPreviewBottomHeight,
  clampPreviewFloatHeight,
  clampPreviewFloatWidth,
  clampPreviewFontSize,
  clampPreviewSideWidth,
  createDefaultSettings,
  DEFAULT_MATH_PREVIEW_LAYOUT,
  type CaptureStatus,
  type Conversation,
  type Settings,
} from '../../../src/domain/types.ts';

function conversationCaptureIdentity(conversation: Conversation): {
  sourceKey: string;
  lastCaptureStatus: CaptureStatus;
} {
  return {
    sourceKey: conversation.sourceKey,
    lastCaptureStatus: conversation.lastCaptureStatus,
  };
}

describe('domain types', () => {
  it('lists known providers and keeps other off the settings record', () => {
    expect(SOURCE_PROVIDERS).toEqual(['chatgpt', 'claude', 'gemini', 'deepseek', 'other']);
    expect(SETTINGS_PROVIDERS).toEqual(['chatgpt', 'claude', 'gemini', 'deepseek']);
  });

  it('uses sanitized capture status codes only', () => {
    expect(CAPTURE_STATUSES).toEqual(['ok', 'diverged']);
    expect(CAPTURE_ISSUES).toEqual(['reconciliation-ambiguous']);
  });

  it('creates a disabled settings singleton with independent provider preferences', () => {
    const updatedAt = '2026-10-24T08:23:00.000Z';
    const settings: Settings = createDefaultSettings(updatedAt);

    expect(settings).toEqual({
      id: 'app',
      settingsVersion: 5,
      providers: {
        chatgpt: { enabled: false, autoCapture: false, mathPreview: false },
        claude: { enabled: false, autoCapture: false, mathPreview: false },
        gemini: { enabled: false, autoCapture: false, mathPreview: false },
        deepseek: { enabled: false, autoCapture: false, mathPreview: false },
      },
      mathPreviewStyle: { fontSizePx: 16, glass: false, toolbar: true },
      mathPreviewLayout: { ...DEFAULT_MATH_PREVIEW_LAYOUT },
      updatedAt,
    });

    const preferences = SETTINGS_PROVIDERS.map((provider) => settings.providers[provider]);
    expect(new Set(preferences).size).toBe(SETTINGS_PROVIDERS.length);
  });

  it('rounds preview layout sizes to whole pixels and clamps them', () => {
    expect(DEFAULT_MATH_PREVIEW_LAYOUT).toEqual({
      dock: 'float',
      minimized: false,
      sideWidthPx: 360,
      bottomHeightPx: 240,
      floatWidthPx: null,
      floatHeightPx: null,
    });

    expect(clampPreviewSideWidth(360)).toBe(360);
    expect(clampPreviewSideWidth(240.4)).toBe(240);
    expect(clampPreviewSideWidth(240.5)).toBe(241);
    expect(clampPreviewSideWidth(100)).toBe(240);
    expect(clampPreviewSideWidth(719.6)).toBe(720);
    expect(clampPreviewSideWidth(800.4)).toBe(720);

    expect(clampPreviewBottomHeight(240)).toBe(240);
    expect(clampPreviewBottomHeight(100.6)).toBe(120);
    expect(clampPreviewBottomHeight(800.6)).toBe(720);

    expect(clampPreviewFloatWidth(400.4)).toBe(400);
    expect(clampPreviewFloatWidth(200.2)).toBe(240);
    expect(clampPreviewFloatWidth(1600.4)).toBe(1600);

    expect(clampPreviewFloatHeight(300.6)).toBe(301);
    expect(clampPreviewFloatHeight(50)).toBe(120);
    expect(clampPreviewFloatHeight(1300)).toBe(1200);
  });

  it('rounds preview font size to the nearest step and clamps it', () => {
    expect(clampPreviewFontSize(16)).toBe(16);
    expect(clampPreviewFontSize(13)).toBe(14);
    expect(clampPreviewFontSize(15)).toBe(16);
    expect(clampPreviewFontSize(11)).toBe(12);
    expect(clampPreviewFontSize(29)).toBe(28);
    expect(clampPreviewFontSize(0)).toBe(12);
    expect(clampPreviewFontSize(100)).toBe(28);
  });

  it('requires a source key and a capture status on every conversation', () => {
    const conversation: Conversation = {
      id: '11111111-1111-4111-8111-111111111111',
      sourceProvider: 'chatgpt',
      sourceKey: 'chatgpt:id:abc',
      title: 'Untitled conversation',
      firstCapturedAt: '2026-10-24T08:23:00.000Z',
      lastCapturedAt: '2026-10-24T08:23:00.000Z',
      captureMode: 'live',
      contentHash: 'fnv1a64:0',
      messageCount: 0,
      pinned: false,
      archived: false,
      lastCaptureStatus: 'ok',
    };

    expect(conversationCaptureIdentity(conversation)).toEqual({
      sourceKey: 'chatgpt:id:abc',
      lastCaptureStatus: 'ok',
    });
    expect(conversation.lastCaptureIssue).toBeUndefined();
  });
});
