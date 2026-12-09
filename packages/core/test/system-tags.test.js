/**
 * system-tags.test.js — direct unit tests for the paired-tag stripping
 * primitives in packages/core/src/system-tags.js. These lock the strict-pairing
 * contract the log-overview prompt extraction and the spawn-fingerprint leading
 * strip both rely on.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { stripPairedTags, stripLeadingPairedTags, stripHarnessTags, stripLeadingHarnessTags } from '../src/system-tags.js';

describe('@ccv/core/system-tags — stripPairedTags', () => {
  it('strips a paired block and keeps the text after it', () => {
    assert.equal(stripPairedTags('<system-reminder>aaa</system-reminder>bbb'), 'bbb');
  });

  it('keeps text before and after a mid-body paired block', () => {
    assert.equal(stripPairedTags('aaa<x>y</x>bbb'), 'aaabbb');
  });

  it('handles any tag name and attributes', () => {
    assert.equal(stripPairedTags('<foo bar="1">x</foo>y'), 'y');
    assert.equal(stripPairedTags('before <foo>x</foo> after'), 'before  after');
  });

  it('matches tag names case-insensitively', () => {
    assert.equal(stripPairedTags('<TAG>a</tag>b'), 'b');
  });

  it('strips multiple separate blocks', () => {
    assert.equal(stripPairedTags('<a>1</a>x<b>2</b>y<c>3</c>z'), 'xyz');
  });

  it('keeps unclosed opening tags verbatim (strict pairing)', () => {
    assert.equal(stripPairedTags('<system-reminder>aaa'), '<system-reminder>aaa');
    assert.equal(stripPairedTags('<tag attr="x">body'), '<tag attr="x">body');
    assert.equal(stripPairedTags('<syst'), '<syst');
    assert.equal(stripPairedTags('<tag'), '<tag');
  });

  it('keeps self-closing tags verbatim', () => {
    assert.equal(stripPairedTags('<foo/>'), '<foo/>');
    assert.equal(stripPairedTags('<foo bar="x" />'), '<foo bar="x" />');
    assert.equal(stripPairedTags('use <br/> here'), 'use <br/> here');
  });

  it('lets the outer range swallow differently-named nested blocks', () => {
    assert.equal(stripPairedTags('<a>x<b>y</b>z</a>w'), 'w');
  });

  it('lets the outer range swallow same-name nested blocks', () => {
    assert.equal(stripPairedTags('<a>x<a>y</a>z</a>w'), 'w');
  });

  it('ignores self-closing same-name children of an outer block', () => {
    assert.equal(stripPairedTags('<a>x<a/>y</a>z'), 'z');
  });

  it('keeps a stray close tag with no matching open as literal text', () => {
    assert.equal(stripPairedTags('a</foo>b'), 'a</foo>b');
  });

  it('recovers from mis-nesting by pairing each close with the nearest same-name open', () => {
    // <a><b>x</a></b> : </a> pairs with <a> (swallowing the unclosed <b>),
    // leaving a stray </b> kept as text.
    assert.equal(stripPairedTags('<a><b>x</a></b>'), '</b>');
  });

  it('returns an empty string when nothing outside tags remains', () => {
    assert.equal(stripPairedTags('<a>x</a>'), '');
  });

  it('returns an empty string for non-string input', () => {
    assert.equal(stripPairedTags(null), '');
    assert.equal(stripPairedTags(undefined), '');
    assert.equal(stripPairedTags(42), '');
  });

  it('does not strip unpaired angle brackets in plain text', () => {
    assert.equal(stripPairedTags('a < b and c > d'), 'a < b and c > d');
    assert.equal(stripPairedTags('std::vector<int>'), 'std::vector<int>');
  });

  it('does not insert a space where a block is excised', () => {
    assert.equal(stripPairedTags('ab<k>noise</k>cd'), 'abcd');
  });
});

describe('@ccv/core/system-tags — stripLeadingPairedTags', () => {
  it('strips a leading block and keeps the body after it', () => {
    assert.equal(stripLeadingPairedTags('<system-reminder>x</system-reminder>body'), 'body');
  });

  it('strips stacked leading blocks plus the whitespace between them', () => {
    assert.equal(
      stripLeadingPairedTags('<system-reminder>a</system-reminder>\n<system-reminder>b</system-reminder>  body'),
      'body',
    );
  });

  it('strips any leading tag name, not just system-reminder', () => {
    assert.equal(stripLeadingPairedTags('<task-notification>t</task-notification>body'), 'body');
  });

  it('does not touch a tag block that appears after real body text', () => {
    assert.equal(
      stripLeadingPairedTags('body<system-reminder>x</system-reminder>'),
      'body<system-reminder>x</system-reminder>',
    );
  });

  it('makes no progress on an unclosed head tag (returns the head-trimmed input)', () => {
    assert.equal(stripLeadingPairedTags('<system-reminder>unterminated'), '<system-reminder>unterminated');
  });

  it('trims only the head, leaving the tail untouched', () => {
    assert.equal(stripLeadingPairedTags('  <a>x</a>  body  '), 'body  ');
  });

  it('respects same-name nesting in the leading block', () => {
    assert.equal(stripLeadingPairedTags('<a><a>y</a>z</a>body'), 'body');
  });

  it('returns an empty string for non-string input', () => {
    assert.equal(stripLeadingPairedTags(null), '');
    assert.equal(stripLeadingPairedTags(undefined), '');
  });
});

describe('@ccv/core/system-tags — edge cases', () => {
  it('handles empty-string input', () => {
    assert.equal(stripPairedTags(''), '');
    assert.equal(stripLeadingPairedTags(''), '');
  });

  it('handles tag names with underscores / digits (real harness names)', () => {
    assert.equal(stripPairedTags('<environment_details>e</environment_details>x'), 'x');
    assert.equal(stripPairedTags('<foo_2>y</foo_2>z'), 'z');
  });

  it('stripLeadingPairedTags leaves a self-closing or stray-close head verbatim', () => {
    assert.equal(stripLeadingPairedTags('<br/>body'), '<br/>body');
    assert.equal(stripLeadingPairedTags('</x>body'), '</x>body');
    assert.equal(stripLeadingPairedTags('   body'), 'body');
  });

  it('stripLeadingPairedTags stops at an unclosed tag after a stripped block', () => {
    assert.equal(stripLeadingPairedTags('<a>x</a><b>y'), '<b>y');
  });
});

describe('@ccv/core/system-tags — stripHarnessTags (chrome-restricted)', () => {
  it('strips paired chrome tags anywhere, keeping outside text', () => {
    assert.equal(stripHarnessTags('<system-reminder>aaa</system-reminder>bbb'), 'bbb');
    assert.equal(stripHarnessTags('body<task-notification>t</task-notification> tail'), 'body tail');
  });

  it('strips the newly-added injected tags (deferred tools + compaction)', () => {
    assert.equal(stripHarnessTags('<available-deferred-tools>t</available-deferred-tools>x'), 'x');
    assert.equal(stripHarnessTags('<previous-summary>s</previous-summary>x'), 'x');
    assert.equal(stripHarnessTags('<custom-instructions>c</custom-instructions>x'), 'x');
    assert.equal(stripHarnessTags('<conversation>c</conversation>x'), 'x');
  });

  it('preserves user-authored markup (non-chrome paired tags)', () => {
    assert.equal(stripHarnessTags('why does <div>y</div> collapse?'), 'why does <div>y</div> collapse?');
    assert.equal(stripHarnessTags('<task>refactor foo</task>make it nice'), '<task>refactor foo</task>make it nice');
    assert.equal(stripHarnessTags('<foo>bar</foo>baz'), '<foo>bar</foo>baz');
  });

  it('still strips chrome while keeping adjacent user markup', () => {
    assert.equal(
      stripHarnessTags('<system-reminder>r</system-reminder>look at <div>y</div> please'),
      'look at <div>y</div> please',
    );
  });
});

describe('@ccv/core/system-tags — stripLeadingHarnessTags (chrome-restricted leading)', () => {
  it('strips a leading chrome block', () => {
    assert.equal(stripLeadingHarnessTags('<system-reminder>x</system-reminder>do the thing'), 'do the thing');
  });

  it('strips a leading non-reminder chrome block (task-notification)', () => {
    assert.equal(stripLeadingHarnessTags('<task-notification>N</task-notification>do the thing'), 'do the thing');
  });

  it('preserves a user-authored leading tag (spawn-prompt join symmetry)', () => {
    assert.equal(
      stripLeadingHarnessTags('<task>refactor foo</task>make it nice'),
      '<task>refactor foo</task>make it nice',
    );
  });

  it('strips chrome but stops at a following user-authored tag', () => {
    assert.equal(
      stripLeadingHarnessTags('<system-reminder>R</system-reminder><task>refactor foo</task>make it nice'),
      '<task>refactor foo</task>make it nice',
    );
  });
});
