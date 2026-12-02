import { afterEach, describe, expect, it } from 'vitest';

import { config } from './config.js';
import { applyRuntimeSettings } from './runtimeSettingsHydration.js';

const originalConfig = structuredClone(config);

afterEach(() => {
  Object.assign(config, structuredClone(originalConfig));
});

describe('applyRuntimeSettings', () => {
  it('hydrates persisted runtime settings that should survive restarts', () => {
    config.disableCrossProtocolFallback = false;
    config.responsesCompactFallbackToResponsesEnabled = false;
    config.webhookEnabled = true;
    config.barkEnabled = true;
    config.serverChanEnabled = true;
    config.globalAllowedModels = [];

    applyRuntimeSettings(new Map([
      ['disable_cross_protocol_fallback', JSON.stringify(true)],
      ['responses_compact_fallback_to_responses_enabled', JSON.stringify(true)],
      ['webhook_enabled', JSON.stringify(false)],
      ['bark_enabled', JSON.stringify(false)],
      ['serverchan_enabled', JSON.stringify(false)],
      ['global_allowed_models', JSON.stringify(['gpt-5.4', ' claude-3.7-sonnet '])],
    ]));

    expect(config.disableCrossProtocolFallback).toBe(true);
    expect(config.responsesCompactFallbackToResponsesEnabled).toBe(true);
    expect(config.webhookEnabled).toBe(false);
    expect(config.barkEnabled).toBe(false);
    expect(config.serverChanEnabled).toBe(false);
    expect(config.globalAllowedModels).toEqual(['gpt-5.4', 'claude-3.7-sonnet']);
  });

  it('reads model filters saved with the older double JSON encoding', () => {
    applyRuntimeSettings(new Map([
      ['global_blocked_brands', JSON.stringify(JSON.stringify([' OpenAI ']))],
      ['global_allowed_models', JSON.stringify(JSON.stringify(['gpt-5.4', ' model-b ']))],
    ]));
    expect(config.globalBlockedBrands).toEqual(['OpenAI']);
    expect(config.globalAllowedModels).toEqual(['gpt-5.4', 'model-b']);
  });

  it('ignores persisted model availability probe settings from older versions', () => {
    applyRuntimeSettings(new Map([
      ['model_availability_probe_enabled', JSON.stringify(true)],
    ]));

    expect(config).not.toHaveProperty('modelAvailabilityProbeEnabled');
  });

  it('normalizes smtpPort to a positive integer during hydration', () => {
    config.smtpPort = 587;

    applyRuntimeSettings(new Map([
      ['smtp_port', JSON.stringify(587.9)],
    ]));

    expect(config.smtpPort).toBe(587);
  });

  it('keeps spread checkin fixed to the 08:00 start time during hydration', () => {
    config.checkinCron = '5 9 * * *';
    config.checkinScheduleMode = 'cron';

    applyRuntimeSettings(new Map([
      ['checkin_cron', JSON.stringify('5 9 * * *')],
      ['checkin_schedule_mode', JSON.stringify('spread')],
    ]));

    expect(config.checkinScheduleMode).toBe('spread');
    expect(config.checkinCron).toBe('0 8 * * *');
  });
});
