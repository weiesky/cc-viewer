// pi-models.test.js — 回环代理 models.json 生成 + P0 进程隔离不变量。
//
// 凭据隔离：models.json 只写占位 key（'ccv-proxy'）+ baseUrl 指向 worker 回环代理；真 key 由
// 代理在转发时从 vault 注入，绝不落盘到 models.json。本文件钉住：
//   - proxyPort 必填（拒绝直连）；
//   - 生成 baseUrl=回环 + apiKey=占位；profile 明文 key / env key 绝不进入产物；
//   - 失败矩阵（无 profile.json / pin 不存在 / Default / 无 baseURL / self-loop）fail-fast；
//   - 家族映射（sonnet/opus/haiku 默认/自定义/ANTHROPIC_MODEL 覆盖）；
//   - validateModelsConfig 的结构校验 + P0 不变量（非占位 key / 非回环 baseUrl 拒绝）。
import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-pimodels-test-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.LANG = 'en_US.UTF-8';

const { generateModelsConfig, validateModelsConfig, resolvePiProxyProfile, inspectPiProxyProfile } = await import('../server/lib/im/pi-models.js');

const PORT = 7053;
function writeProfile(data) { writeFileSync(join(tmpDir, 'profile.json'), JSON.stringify(data)); }
function rmProfile() { try { rmSync(join(tmpDir, 'profile.json'), { force: true }); } catch { /* best-effort */ } }
// 一个「可用」的非 Default profile（有 baseURL；apiKey 字段无关——本模块不应读它）
function usableProfile(extra = {}) {
  return { active: 'p1', profiles: [{ id: 'p1', baseURL: 'https://upstream.example', apiKey: 'sk-should-not-leak', ...extra }] };
}

let prevKey, prevTok;
before(() => {
  prevKey = process.env.ANTHROPIC_API_KEY;
  prevTok = process.env.ANTHROPIC_AUTH_TOKEN;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
});
beforeEach(() => { rmProfile(); });
after(() => {
  if (prevKey !== undefined) process.env.ANTHROPIC_API_KEY = prevKey;
  if (prevTok !== undefined) process.env.ANTHROPIC_AUTH_TOKEN = prevTok;
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('pi-models: P0 isolation invariants', () => {
  it('proxyPort 缺失/非法 → 拒绝生成（不直连上游）', () => {
    writeProfile(usableProfile());
    assert.throws(() => generateModelsConfig({ profileId: null }), /proxyPort is required/);
    assert.throws(() => generateModelsConfig({ profileId: null, proxyPort: 0 }), /proxyPort is required/);
    assert.throws(() => generateModelsConfig({ profileId: null, proxyPort: 99999 }), /proxyPort is required/);
  });

  it('生成 baseUrl=回环代理 + apiKey=占位（ccv-proxy）', () => {
    writeProfile(usableProfile());
    const cfg = generateModelsConfig({ profileId: null, proxyPort: PORT });
    const p = cfg.providers.anthropic;
    assert.equal(p.baseUrl, `http://127.0.0.1:${PORT}`);
    assert.equal(p.apiKey, 'ccv-proxy');
    assert.equal(p.api, 'anthropic-messages');
  });

  it('P0：profile 明文 key 与 env key 绝不进入产物', () => {
    writeProfile(usableProfile());
    process.env.ANTHROPIC_API_KEY = 'sk-env-must-not-leak';
    try {
      const cfg = generateModelsConfig({ profileId: null, proxyPort: PORT });
      const s = JSON.stringify(cfg);
      assert.ok(!s.includes('sk-should-not-leak'), 'profile plaintext key must not appear');
      assert.ok(!s.includes('sk-env-must-not-leak'), 'env key must not appear');
      assert.ok(s.includes('ccv-proxy'), 'only the placeholder is present');
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it('self-loop：profile.baseURL 指向本代理端口 → 拒绝启动', () => {
    writeProfile(usableProfile({ baseURL: `http://127.0.0.1:${PORT}` }));
    assert.throws(() => generateModelsConfig({ profileId: null, proxyPort: PORT }), /self-loop/);
  });
});

describe('pi-models: fail-fast matrix', () => {
  it('无 profile.json → 抛（提示配置 proxy profile）', () => {
    assert.throws(() => generateModelsConfig({ profileId: null, proxyPort: PORT }), /profile\.json unreadable/);
  });

  it('pin 指向不存在的 profile → 抛', () => {
    writeProfile(usableProfile());
    assert.throws(() => generateModelsConfig({ profileId: 'ghost', proxyPort: PORT }), /not found/);
  });

  it('Default(max) profile → 抛（IM worker 要求非 Default 代理 profile）', () => {
    writeProfile({ active: 'max', profiles: [{ id: 'max', name: 'Default' }] });
    assert.throws(() => generateModelsConfig({ profileId: null, proxyPort: PORT }), /Default/);
  });

  it('profile 无 baseURL → 抛（无法路由/注入凭据）', () => {
    writeProfile({ active: 'p1', profiles: [{ id: 'p1' }] });
    assert.throws(() => generateModelsConfig({ profileId: null, proxyPort: PORT }), /no baseURL/);
  });
});

describe('pi-models: pin / family mapping (metadata only)', () => {
  it('pin 指定 profileId → 用 pinned 的家族映射', () => {
    writeProfile({
      active: 'activeP',
      profiles: [
        { id: 'activeP', baseURL: 'https://active.example' },
        { id: 'pinnedP', baseURL: 'https://pinned.example', ANTHROPIC_DEFAULT_SONNET_MODEL: 'pinned-sonnet' },
      ],
    });
    const ids = generateModelsConfig({ profileId: 'pinnedP', proxyPort: PORT }).providers.anthropic.models.map(m => m.id);
    assert.ok(ids.includes('pinned-sonnet'));
  });

  it('自定义 ANTHROPIC_MODEL → 作为首模型暴露', () => {
    writeProfile(usableProfile({ ANTHROPIC_MODEL: 'my-custom-model' }));
    const cfg = generateModelsConfig({ profileId: null, proxyPort: PORT });
    assert.equal(cfg.providers.anthropic.models[0].id, 'my-custom-model');
  });

  it('家族映射字段覆盖默认（sonnet/opus），haiku 回落默认', () => {
    writeProfile(usableProfile({ ANTHROPIC_DEFAULT_SONNET_MODEL: 'cust-sonnet', ANTHROPIC_DEFAULT_OPUS_MODEL: 'cust-opus' }));
    const ids = generateModelsConfig({ profileId: null, proxyPort: PORT }).providers.anthropic.models.map(m => m.id);
    assert.ok(ids.includes('cust-sonnet'));
    assert.ok(ids.includes('cust-opus'));
    assert.ok(ids.includes('claude-haiku-4-5'));
  });

  it('resolvePiProxyProfile 返回非敏感元数据（不含 apiKey）', () => {
    writeProfile(usableProfile());
    const p = resolvePiProxyProfile({ profileId: null });
    assert.equal(p.id, 'p1');
    assert.equal(p.baseURL, 'https://upstream.example');
    assert.ok(!('apiKey' in p), 'must not expose apiKey');
  });
});

describe('pi-models: validateModelsConfig', () => {
  it('有效回环 config 不抛', () => {
    writeProfile(usableProfile());
    const cfg = generateModelsConfig({ profileId: null, proxyPort: PORT });
    assert.doesNotThrow(() => validateModelsConfig(cfg));
  });

  it('空 providers → 抛', () => {
    assert.throws(() => validateModelsConfig({ providers: {} }), /no providers/);
  });

  it('provider 无 models → 抛', () => {
    assert.throws(() => validateModelsConfig({ providers: { anthropic: { apiKey: 'ccv-proxy', baseUrl: 'http://127.0.0.1:1', models: [] } } }), /no models/);
  });

  it('P0 不变量：非占位 apiKey → 抛', () => {
    assert.throws(
      () => validateModelsConfig({ providers: { anthropic: { apiKey: 'sk-real', baseUrl: 'http://127.0.0.1:1', models: [{ id: 'm' }] } } }),
      /non-placeholder apiKey/,
    );
  });

  it('P0 不变量：非回环 baseUrl（直连上游）→ 抛', () => {
    assert.throws(
      () => validateModelsConfig({ providers: { anthropic: { apiKey: 'ccv-proxy', baseUrl: 'https://api.anthropic.com', models: [{ id: 'm' }] } } }),
      /loopback proxy/,
    );
  });
});

describe('pi-models: inspectPiProxyProfile (non-throwing pre-flight verdict)', () => {
  it('无 profile.json → no-profile-json（不抛）', () => {
    const r = inspectPiProxyProfile({ profileId: null });
    assert.deepEqual(r, { usable: false, reason: 'no-profile-json', id: null, name: null });
  });

  it('损坏的 profile.json → no-profile-json', () => {
    writeFileSync(join(tmpDir, 'profile.json'), '{broken');
    const r = inspectPiProxyProfile({ profileId: null });
    assert.equal(r.usable, false);
    assert.equal(r.reason, 'no-profile-json');
  });

  it('全局 active=max → default（id=max，name=Default）', () => {
    writeProfile({ active: 'max', profiles: [{ id: 'max', name: 'Default' }] });
    const r = inspectPiProxyProfile({ profileId: null });
    assert.deepEqual(r, { usable: false, reason: 'default', id: 'max', name: 'Default' });
  });

  it('显式 pin=max 覆盖可用全局 active → default（pin 优先）', () => {
    // profile.json 需同时含 max（Default）与 p1，pin='max' 才能命中 max → default
    writeProfile({ active: 'p1', profiles: [{ id: 'max', name: 'Default' }, { id: 'p1', baseURL: 'https://upstream.example', name: 'P1' }] });
    const r = inspectPiProxyProfile({ profileId: 'max' });
    assert.equal(r.reason, 'default');
    assert.equal(r.usable, false);
  });

  it('pin 不存在 → not-found（id=生效 id）', () => {
    writeProfile(usableProfile());
    const r = inspectPiProxyProfile({ profileId: 'ghost' });
    assert.deepEqual(r, { usable: false, reason: 'not-found', id: 'ghost', name: null });
  });

  it('自定义 profile 无 baseURL → no-baseurl', () => {
    writeProfile({ active: 'p1', profiles: [{ id: 'p1', name: 'NoUrl' }] });
    const r = inspectPiProxyProfile({ profileId: null });
    assert.deepEqual(r, { usable: false, reason: 'no-baseurl', id: 'p1', name: 'NoUrl' });
  });

  it('可用 profile → ok；结果恰好 4 键且不泄露 baseURL/apiKey', () => {
    writeProfile(usableProfile({ name: 'P1' }));
    const r = inspectPiProxyProfile({ profileId: null });
    assert.deepEqual(Object.keys(r).sort(), ['id', 'name', 'reason', 'usable']);
    assert.equal(r.usable, true);
    assert.equal(r.reason, 'ok');
    assert.equal(r.id, 'p1');
    assert.equal(r.name, 'P1');
    assert.ok(!('baseURL' in r) && !('apiKey' in r), 'must not expose baseURL/apiKey');
  });

  it('pin 空白跟随全局 / 带空格 trim', () => {
    writeProfile(usableProfile());
    assert.equal(inspectPiProxyProfile({ profileId: '  ' }).reason, 'ok'); // 空白 → 跟随全局 p1
    assert.equal(inspectPiProxyProfile({ profileId: ' p1 ' }).reason, 'ok'); // trim 命中
  });

  it('与 resolvePiProxyProfile 对齐：usable===false 当且仅当 resolve 抛错', () => {
    const fixtures = [
      () => rmProfile(),
      () => writeProfile({ active: 'max', profiles: [{ id: 'max', name: 'Default' }] }),
      () => writeProfile({ active: 'p1', profiles: [{ id: 'p1' }] }),           // no baseURL
      () => writeProfile(usableProfile()),                                       // ok
    ];
    for (const setup of fixtures) {
      setup();
      const insp = inspectPiProxyProfile({ profileId: null });
      let threw = false;
      try { resolvePiProxyProfile({ profileId: null }); } catch { threw = true; }
      assert.equal(threw, !insp.usable, `resolve throws iff inspector unusable (reason=${insp.reason})`);
    }
  });
});
