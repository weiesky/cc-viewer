/**
 * archiveExtractError.js — server /api/extract-archive error-code → i18n key mapping.
 * Unknown codes (and CONFLICT, which the caller handles via conflicts[]) return null
 * so the caller falls back to ui.contextMenu.extractFailed with the raw error text.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractArchiveErrorKey } from '../src/utils/archiveExtractError.js';

describe('extractArchiveErrorKey', () => {
  it('maps every server code to its dedicated key', () => {
    assert.equal(extractArchiveErrorKey('NOT_ZIP'), 'ui.contextMenu.extractArchiveError.notZip');
    assert.equal(extractArchiveErrorKey('NOT_FOUND'), 'ui.contextMenu.extractArchiveError.notFound');
    assert.equal(extractArchiveErrorKey('TOO_LARGE'), 'ui.contextMenu.extractArchiveError.tooLarge');
    assert.equal(extractArchiveErrorKey('ZIP_BOMB'), 'ui.contextMenu.extractArchiveError.tooLarge');
    assert.equal(extractArchiveErrorKey('INVALID_ZIP'), 'ui.contextMenu.extractArchiveError.invalidZip');
    assert.equal(extractArchiveErrorKey('UNSAFE_ENTRY'), 'ui.contextMenu.extractArchiveError.unsafeEntry');
    assert.equal(extractArchiveErrorKey('ENCRYPTED'), 'ui.contextMenu.extractArchiveError.encrypted');
  });

  it('CONFLICT and unknown codes return null (caller fallback)', () => {
    // CONFLICT carries conflicts[] and has its own toast (extractConflict).
    assert.equal(extractArchiveErrorKey('CONFLICT'), null);
    assert.equal(extractArchiveErrorKey('EXTRACT_FAILED'), null);
    assert.equal(extractArchiveErrorKey(undefined), null);
    assert.equal(extractArchiveErrorKey('SOMETHING_ELSE'), null);
  });
});
