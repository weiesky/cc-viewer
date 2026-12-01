/**
 * 18-locale i18n coverage test for the Agent-Loop analysis timeline keys
 * (ui.agentLoop.*). Same pattern as test/new-ui-i18n.test.js: a missing locale
 * silently falls back to en / the key via t(), so every key must ship all 18.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const LOCALES = ['zh', 'en', 'zh-TW', 'ko', 'ja', 'de', 'es', 'fr', 'it', 'da', 'pl', 'ru', 'ar', 'no', 'pt-BR', 'th', 'tr', 'uk'];
const I18N_SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'i18n.js'), 'utf-8');

// The ui.agentLoop.* entries are single-line objects, so the block ends at the
// key's own line (matching to end-of-line), not the next multi-line close.
function localeBlockOf(key) {
  const start = I18N_SRC.indexOf(`"${key}": {`);
  assert.ok(start >= 0, `key ${key} not found in src/i18n.js`);
  const end = I18N_SRC.indexOf('\n', start);
  assert.ok(end > start, `unterminated block for ${key}`);
  return I18N_SRC.slice(start, end);
}

const KEYS = [
  'ui.agentLoop.title',
  'ui.agentLoop.empty',
  'ui.agentLoop.estimated',
  'ui.agentLoop.estimatedNote',
  'ui.agentLoop.detailsEmpty',
  'ui.agentLoop.compressGaps',
  'ui.agentLoop.compressGapsTip',
  'ui.agentLoop.compressGapsNone',
  'ui.agentLoop.follow',
  'ui.agentLoop.followTip',
  'ui.agentLoop.kind.thinking',
  'ui.agentLoop.kind.text',
  'ui.agentLoop.kind.tool',
  'ui.agentLoop.kind.subagent',
  'ui.agentLoop.detail.type',
  'ui.agentLoop.detail.time',
  'ui.agentLoop.detail.duration',
  'ui.agentLoop.detail.status',
  'ui.agentLoop.detail.tool',
  'ui.agentLoop.detail.summary',
  'ui.agentLoop.detail.content',
  'ui.agentLoop.detail.input',
  'ui.agentLoop.detail.result',
  'ui.agentLoop.detail.timing',
  'ui.agentLoop.detail.subType',
  'ui.agentLoop.status.ok',
  'ui.agentLoop.status.error',
  'ui.agentLoop.status.running',
  'ui.agentLoop.endSource.transcript',
  'ui.agentLoop.endSource.carrier-upper-bound',
  'ui.agentLoop.endSource.slice',
  'ui.agentLoop.endSource.running',
];

describe('Agent-Loop timeline i18n coverage', () => {
  for (const key of KEYS) {
    it(`${key} ships all 18 locales`, () => {
      const block = localeBlockOf(key);
      for (const loc of LOCALES) {
        assert.ok(block.includes(`"${loc}":`), `${key} is missing locale ${loc}`);
      }
    });
  }
});
