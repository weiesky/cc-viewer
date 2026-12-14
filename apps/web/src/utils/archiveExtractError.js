// Map /api/extract-archive error codes → i18n key, mirroring skillImportErrors.js.
// The server returns an English message + machine code (and conflicts[] for
// CONFLICT); the client localizes by code so no absolute paths or server
// internals leak into the UI. Returns null for unknown codes — the caller
// falls back to extractFailed with the raw error text.
export function extractArchiveErrorKey(code) {
  switch (code) {
    case 'NOT_ZIP': return 'ui.contextMenu.extractArchiveError.notZip';
    case 'NOT_FOUND': return 'ui.contextMenu.extractArchiveError.notFound';
    case 'TOO_LARGE':
    case 'ZIP_BOMB': return 'ui.contextMenu.extractArchiveError.tooLarge';
    case 'INVALID_ZIP': return 'ui.contextMenu.extractArchiveError.invalidZip';
    case 'UNSAFE_ENTRY': return 'ui.contextMenu.extractArchiveError.unsafeEntry';
    case 'ENCRYPTED': return 'ui.contextMenu.extractArchiveError.encrypted';
    // CONFLICT is handled by the caller with its conflicts[] payload.
    default: return null;
  }
}
