/**
 * im-usage-footer-i18n.test.js — usage/cost footer 的 i18n + descriptor 源码契约。
 *
 * 仓库没有 JSX 运行时/jsdom，因此与 im-proxy-profile-warn.test.js 一样用 readFileSync 读源码断言。覆盖：
 *   1. ui.im.usageFooter / ui.im.usageFooterHelp 各含全部 18 个 locale（ui.im.* 是单行对象，按行切片）
 *   2. 4 平台 web descriptor（imPlatforms.js）都注册 usageFooter switch（type:'switch', section:'more'），
 *      label/help 指向上述两个 i18n key
 *   3. server 端 4 个 server.<platform>.usageFooter key 存在且含 zh/en（footer 文本，worker 本地化）
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const I18N_SRC = readFileSync(join(__dirname, '..', 'src', 'i18n.js'), 'utf-8');
const PLATFORMS_SRC = readFileSync(join(__dirname, '..', 'src', 'components', 'settings', 'imPlatforms.js'), 'utf-8');
const SERVER_I18N_SRC = readFileSync(join(__dirname, '..', '..', '..', 'packages', 'app', 'server', 'i18n.js'), 'utf-8');

const LOCALES = ['zh', 'en', 'zh-TW', 'ko', 'ja', 'de', 'es', 'fr', 'it', 'da', 'pl', 'ru', 'ar', 'no', 'pt-BR', 'th', 'tr', 'uk'];
const PLATFORMS = ['dingtalk', 'feishu', 'wecom', 'discord'];

// ui.im.* 条目是单行对象：切片到本行行尾，避免跨到后续 key 而退化成「key 存在」检查。
function singleLineEntryOf(src, key) {
  const start = src.indexOf(`"${key}": {`);
  assert.ok(start >= 0, `key ${key} not found`);
  const end = src.indexOf('\n', start);
  assert.ok(end > start, `unterminated entry for ${key}`);
  return src.slice(start, end);
}

describe('ui.im.usageFooter / usageFooterHelp — 18 locale completeness', () => {
  for (const key of ['ui.im.usageFooter', 'ui.im.usageFooterHelp']) {
    it(`${key} has all 18 locales`, () => {
      const line = singleLineEntryOf(I18N_SRC, key);
      for (const loc of LOCALES) {
        assert.ok(line.includes(`"${loc}":`), `${key} missing locale "${loc}"`);
      }
    });
  }
});

describe('web descriptors register the usageFooter switch (all 4 platforms)', () => {
  it('usageFooter switch present with the right i18n keys, once per platform', () => {
    const occurrences = PLATFORMS_SRC.split("key: 'usageFooter'").length - 1;
    assert.equal(occurrences, 4, 'usageFooter field registered on exactly the 4 platforms');
    assert.equal((PLATFORMS_SRC.split("labelKey: 'ui.im.usageFooter'").length - 1), 4);
    assert.equal((PLATFORMS_SRC.split("helpKey: 'ui.im.usageFooterHelp'").length - 1), 4);
    // switch 类型 + more 分区（复用通用渲染，无需新 JSX/CSS）
    assert.equal((PLATFORMS_SRC.split("key: 'usageFooter', type: 'switch', section: 'more'").length - 1), 4);
  });
});

describe('server-side usageFooter strings (worker-localized footer text)', () => {
  for (const p of PLATFORMS) {
    it(`server.${p}.usageFooter exists with zh + en`, () => {
      const line = singleLineEntryOf(SERVER_I18N_SRC, `server.${p}.usageFooter`);
      assert.ok(line.includes('"zh":'), `server.${p}.usageFooter missing zh`);
      assert.ok(line.includes('"en":'), `server.${p}.usageFooter missing en`);
      // footer 是参数模板：数字经 {input}/{output} 注入，不翻译
      assert.ok(line.includes('{input}') && line.includes('{output}'), 'params template carries {input}/{output}');
    });
  }
});
