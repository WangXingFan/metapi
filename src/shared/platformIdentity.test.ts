import { describe, expect, it } from 'vitest';

import {
  detectPlatformByUrlHint,
  normalizePlatformAlias,
} from './platformIdentity.js';

describe('platformIdentity', () => {
  it('normalizes shared platform aliases', () => {
    expect(normalizePlatformAlias('chatgpt-codex')).toBe('codex');
    expect(normalizePlatformAlias('anti-gravity')).toBe('antigravity');
    expect(normalizePlatformAlias('one api')).toBe('one-api');
    expect(normalizePlatformAlias('FlowRealm-Go')).toBe('flowrealm');
    expect(normalizePlatformAlias('EMRank')).toBe('emrank');
    expect(normalizePlatformAlias('pipi-zhihui')).toBe('pipi');
    expect(normalizePlatformAlias('CatVideo')).toBe('catvideo');
    expect(normalizePlatformAlias('Lupi')).toBe('lupi');
    expect(normalizePlatformAlias('Receler Studio')).toBe('receler');
    expect(normalizePlatformAlias('NBAPI')).toBe('sub2api');
    expect(normalizePlatformAlias('MengMa AI')).toBe('mengma');
    expect(normalizePlatformAlias('')).toBe('');
  });

  it('detects platform by well-known url hints', () => {
    expect(detectPlatformByUrlHint('https://api.openai.com/v1/models')).toBe('openai');
    expect(detectPlatformByUrlHint('https://images.aihappy.indevs.in/#/studio')).toBe('flowrealm');
    expect(detectPlatformByUrlHint('https://emrank.tech')).toBe('emrank');
    expect(detectPlatformByUrlHint('https://img.pipiwangcom.com/')).toBe('pipi');
    expect(detectPlatformByUrlHint('https://video.ooyyh.x10.mx/')).toBe('catvideo');
    expect(detectPlatformByUrlHint('https://image.mlgb7.com/')).toBe('lupi');
    expect(detectPlatformByUrlHint('https://studio.receler.com/')).toBe('receler');
    expect(detectPlatformByUrlHint('https://nbapi.moyuhut.top/')).toBe('sub2api');
    expect(detectPlatformByUrlHint('https://mengmaai.pro/checkin')).toBe('mengma');
    expect(detectPlatformByUrlHint('https://www.mengmaai.pro/')).toBe('mengma');
    expect(detectPlatformByUrlHint('https://image.mlgb7.com.evil.example')).toBeUndefined();
    expect(detectPlatformByUrlHint('https://video.ooyyh.x10.mx.evil.example')).toBeUndefined();
    expect(detectPlatformByUrlHint('https://studio.receler.com.evil.example')).toBeUndefined();
    expect(detectPlatformByUrlHint('https://nbapi.moyuhut.top.evil.example')).toBeUndefined();
    expect(detectPlatformByUrlHint('https://mengmaai.pro.evil.example/checkin')).toBeUndefined();
    expect(detectPlatformByUrlHint('https://docs.emrank.tech')).toBeUndefined();
    expect(detectPlatformByUrlHint('https://images.aihappy.indevs.in.evil.example')).toBeUndefined();
    expect(detectPlatformByUrlHint('https://evil.example/?next=https://images.aihappy.indevs.in')).toBeUndefined();
    expect(detectPlatformByUrlHint('https://chatgpt.com/backend-api/codex')).toBe('codex');
    expect(detectPlatformByUrlHint('https://api.anthropic.com/v1/messages')).toBe('claude');
    expect(detectPlatformByUrlHint('https://generativelanguage.googleapis.com/v1beta')).toBe('gemini');
    expect(detectPlatformByUrlHint('https://cloudcode-pa.googleapis.com')).toBe('gemini-cli');
    expect(detectPlatformByUrlHint('http://127.0.0.1:8317/v1/models')).toBe('cliproxyapi');
    expect(detectPlatformByUrlHint('https://evil.example.com/?next=https://api.openai.com/v1/models')).toBeUndefined();
  });
});
