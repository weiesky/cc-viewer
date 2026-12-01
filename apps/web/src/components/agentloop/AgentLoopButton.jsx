import React from 'react';
import { isMainAgent } from '@ccv/core/contentFilter';
import { t } from '../../i18n';

/**
 * Sidebar nav entry for the Agent-Loop analysis timeline. Renders a plain
 * navBtn (the parent supplies the class); clicking opens the analysis modal.
 * Hidden when the session has no MainAgent request to analyse (same predicate
 * as the model, so the button never shows for a session the modal calls empty).
 */
function AgentLoopButton({ requests, onOpen, navBtnClass }) {
  const hasMain = Array.isArray(requests) && requests.some(r => r && isMainAgent(r));
  if (!hasMain) return null;
  return (
    <button className={navBtnClass || ''} title={t('ui.agentLoop.title')} aria-label={t('ui.agentLoop.title')} onClick={onOpen}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <line x1="3" y1="6" x2="13" y2="6" />
        <rect x="15" y="4.5" width="6" height="3" rx="1" fill="currentColor" stroke="none" />
        <line x1="3" y1="12" x2="8" y2="12" />
        <rect x="10" y="10.5" width="9" height="3" rx="1" fill="currentColor" stroke="none" />
        <line x1="3" y1="18" x2="16" y2="18" />
        <rect x="18" y="16.5" width="4" height="3" rx="1" fill="currentColor" stroke="none" />
      </svg>
    </button>
  );
}

export { AgentLoopButton };
