/**
 * im-proxy-profile-warn.test.js — ImPlatformSettings 面板顶部「IM 无法使用 Claude 官方登录」警告的源码契约。
 *
 * 仓库没有 JSX 运行时/jsdom，因此与 im-proxy-profile-select.test.js、im-status-i18n.test.js 一样，
 * 这里用 readFileSync 读取源码字符串做断言。覆盖 6 组契约：
 *   1. 5 个新 i18n key 在 src/i18n.js 中各自含全部 18 个 locale（ui.im.* 是单行对象，按行切片）
 *   2. fetchStatus 在每次成功轮询（而不仅是 full）都刷新 proxyProfileStatus —— 调用必须在 `if (full)` 之前
 *   3. 警告由 `proxyProfileStatus?.usable === false` 触发
 *   4. PROXY_PROFILE_WARN 覆盖服务端 4 个 reason 字面量，且各自映射到对应 i18n key
 *   5. 警告渲染在面板顶部（styles.panel 之后、enable 行之前），type="warning"
 *   6. ImPlatformSettings.module.css 含 .proxyWarnBanner 样式块
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PANEL_SRC = readFileSync(join(__dirname, '..', 'src', 'components', 'settings', 'ImPlatformSettings.jsx'), 'utf-8');
const CSS_SRC = readFileSync(join(__dirname, '..', 'src', 'components', 'settings', 'ImPlatformSettings.module.css'), 'utf-8');
const I18N_SRC = readFileSync(join(__dirname, '..', 'src', 'i18n.js'), 'utf-8');

const LOCALES = ['zh', 'en', 'zh-TW', 'ko', 'ja', 'de', 'es', 'fr', 'it', 'da', 'pl', 'ru', 'ar', 'no', 'pt-BR', 'th', 'tr', 'uk'];

// ui.im.* 条目是单行对象：切片到本行行尾，避免跨到后续 key 而退化成「key 存在」检查。
function singleLineEntryOf(key) {
  const start = I18N_SRC.indexOf(`"${key}": {`);
  assert.ok(start >= 0, `key ${key} not found in src/i18n.js`);
  const end = I18N_SRC.indexOf('\n', start);
  assert.ok(end > start, `unterminated entry for ${key}`);
  return I18N_SRC.slice(start, end);
}

// fetchStatus 函数体：从 useCallback 定义到其依赖数组结尾。
function fetchStatusBody() {
  const start = PANEL_SRC.indexOf('const fetchStatus = useCallback(');
  assert.ok(start >= 0, 'fetchStatus definition present');
  const end = PANEL_SRC.indexOf('}, [descriptor, fieldSig]);', start);
  assert.ok(end > start, 'fetchStatus body terminated');
  return PANEL_SRC.slice(start, end);
}

// PROXY_PROFILE_WARN 常量块：从声明到闭合 `};`。
function proxyProfileWarnBlock() {
  const start = PANEL_SRC.indexOf('const PROXY_PROFILE_WARN = {');
  assert.ok(start >= 0, 'PROXY_PROFILE_WARN constant present');
  const end = PANEL_SRC.indexOf('};', start);
  assert.ok(end > start, 'PROXY_PROFILE_WARN block terminated');
  return PANEL_SRC.slice(start, end);
}

describe('IM proxy-profile warning i18n — all 18 locales', () => {
  const KEYS = [
    'ui.im.proxyProfileUnusableWarn',
    'ui.im.proxyProfileUnusableDefault',
    'ui.im.proxyProfileUnusableNotFound',
    'ui.im.proxyProfileUnusableNoBaseUrl',
    'ui.im.proxyProfileUnusableNoProfileJson',
  ];

  for (const key of KEYS) {
    it(`${key} translated in every locale`, () => {
      const entry = singleLineEntryOf(key);
      for (const locale of LOCALES) {
        assert.ok(entry.includes(`"${locale}":`), `missing ${locale} translation for ${key}`);
      }
    });
  }
});

describe('IM proxy-profile warning source contract', () => {
  it('fetchStatus refreshes proxyProfileStatus on every successful poll, before the full-only branch', () => {
    const body = fetchStatusBody();
    assert.ok(body.includes('setProxyProfileStatus(d.proxyProfile ?? null)'),
      'status response .proxyProfile is stored on every poll (absent → null)');
    // 防回归：调用必须在成功路径（if (!ok) 早退之后）、且在 `if (full)` 之前 —— 挪进 full-only 分支则
    // 后续 5s 轮询不再更新警告，profile.json/绑定变更要等重新打开弹窗才可见。
    const okGuard = body.indexOf('if (!ok)');
    const statusIdx = body.indexOf('setProxyProfileStatus(d.proxyProfile');
    const fullIdx = body.indexOf('if (full)');
    assert.ok(okGuard >= 0, 'failure early-return present');
    assert.ok(statusIdx >= 0, 'setProxyProfileStatus call present');
    assert.ok(fullIdx >= 0, 'full-only sync branch present');
    assert.ok(okGuard < statusIdx, 'status refresh lives on the success path, after the !ok early return');
    assert.ok(statusIdx < fullIdx, 'status refresh must run on every poll, not inside the `if (full)` branch');
  });

  it('warning is triggered by the server verdict usable === false', () => {
    assert.ok(PANEL_SRC.includes('proxyProfileStatus?.usable === false'),
      'banner renders only when the server says the effective profile is unusable');
  });

  it('PROXY_PROFILE_WARN maps all four reason codes to their i18n keys', () => {
    const block = proxyProfileWarnBlock();
    const MAPPINGS = [
      ['default:', 'ui.im.proxyProfileUnusableDefault'],
      ["'not-found':", 'ui.im.proxyProfileUnusableNotFound'],
      ["'no-baseurl':", 'ui.im.proxyProfileUnusableNoBaseUrl'],
      ["'no-profile-json':", 'ui.im.proxyProfileUnusableNoProfileJson'],
    ];
    for (const [reason, key] of MAPPINGS) {
      assert.ok(block.includes(reason), `reason literal ${reason} present in PROXY_PROFILE_WARN`);
      assert.ok(block.includes(key), `${reason} maps to ${key}`);
    }
    const count = (block.match(/fallback:/g) || []).length;
    assert.equal(count, 4, 'exactly four per-reason entries with fallback copy');
  });

  it('warning banner renders at the top of the panel, before the enable row', () => {
    const panelStart = PANEL_SRC.indexOf('<div className={styles.panel}>');
    assert.ok(panelStart >= 0, 'panel root present');
    const enableRow = PANEL_SRC.indexOf('<div className={styles.row}>', panelStart);
    assert.ok(enableRow > panelStart, 'enable row present');
    const panelTop = PANEL_SRC.slice(panelStart, enableRow);
    assert.ok(panelTop.includes('proxyProfileStatus?.usable === false'), 'banner gated on the same verdict');
    assert.ok(panelTop.includes('styles.proxyWarnBanner'), 'banner uses the dedicated proxyWarnBanner class');
    assert.ok(panelTop.includes('type="warning"'), 'banner is an AntD warning Alert');
    assert.ok(panelTop.includes('showIcon'), 'banner shows the warning icon');
    assert.ok(panelTop.includes("_tr('ui.im.proxyProfileUnusableWarn'"), 'banner message uses the localized warn text');
    assert.ok(panelTop.includes('proxyWarn'), 'banner description is driven by the reason → copy mapping');
  });

  it('.proxyWarnBanner style exists and spans the full-width panel', () => {
    const cssStart = CSS_SRC.indexOf('.proxyWarnBanner');
    assert.ok(cssStart >= 0, '.proxyWarnBanner class defined in module.css');
    const cssEnd = CSS_SRC.indexOf('}', cssStart);
    assert.ok(cssEnd > cssStart, '.proxyWarnBanner block terminated');
    assert.ok(CSS_SRC.slice(cssStart, cssEnd).includes('width: 100%'), 'banner stretches across the flex column');
  });
});
