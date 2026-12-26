/**
 * Source-contract test for the role-filter chip avatar theme fix (2026-12-10).
 * The chips in the RoleFilterBar previously rendered every fallback avatar as
 * a WHITE glyph (RoleFilterBar.module.css .roleAvatar color:#fff) on a
 * translucent WHITE backdrop (ChatView collectedRolesMap color
 * 'rgba(255,255,255,0.1)') — invisible in the light theme, which also makes
 * --bg-model-avatar transparent (global.css). Fix:
 *   - the chip icon color becomes var(--text-secondary) (dark #ccc / light #333),
 *   - the chip backdrop becomes theme-aware: light rgba(0,0,0,0.06) / dark
 *     rgba(255,255,255,0.1), resolved off the live <html data-theme> attribute.
 * Brand-colored glyphs (system starburst, Claude logo) are unaffected.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const chatViewSrc = readFileSync(join(here, '../src/components/chat/ChatView.jsx'), 'utf8');
const roleFilterCss = readFileSync(join(here, '../src/components/chat/RoleFilterBar.module.css'), 'utf8');

describe('role filter chip avatar theme pairing', () => {
  it('chip icon color follows the theme text token instead of hardcoded white', () => {
    assert.match(roleFilterCss, /\.roleAvatar\s*\{[^}]*?color:\s*var\(--text-secondary\)/);
    assert.doesNotMatch(roleFilterCss, /\.roleAvatar\s*\{[^}]*?color:\s*#fff\b/);
  });

  it('chip backdrop is theme-aware via the live <html data-theme> attribute', () => {
    assert.match(
      chatViewSrc,
      /document\.documentElement\.dataset\.theme\s*===\s*'light'\s*\)\s*\?\s*'rgba\(0,0,0,0\.06\)'\s*:\s*'rgba\(255,255,255,0\.1\)'/,
      'light theme gets a dark-tinted backdrop, dark theme keeps the light-tinted one',
    );
  });

  it('all collectedRolesMap fallbacks route through the theme-aware backdrop', () => {
    const section = chatViewSrc.slice(
      chatViewSrc.indexOf('const chipAvatarBg'),
      chatViewSrc.indexOf('const collectedRoles ='),
    );
    // user / system fallbacks and the assistant no-modelInfo fallback.
    const uses = section.match(/color:\s*chipAvatarBg|color:\s*modelInfo\?\.color\s*\|\|\s*chipAvatarBg/g) || [];
    assert.ok(section.includes('avatarSvg: portrait.svg, color: portrait.color'));
    assert.equal(uses.length, 3, `expected 3 chipAvatarBg-backed color sites, found ${uses.length}`);
    assert.doesNotMatch(section, /color:\s*'rgba\(255,255,255,0\.1\)'/, 'no hardcoded white backdrop remains');
  });
});
