import React from 'react';
import { shouldAnimateTeammateAvatar, pickAvatarAnimationTargets } from './teammateAvatars';

/**
 * Avatar animation loading strategy — post-pass applied at the end of
 * ChatView.buildAllItems, once every item (and the out-of-band Last Response
 * timestamp) is known. Portrait rows play their one-shot gesture only when
 * within the 60s window of the newest item's timestamp; the single newest
 * teammate row always animates ("welcome flourish" on historic logs). Losers
 * get cloneElement({ animateAvatar: false }) — winners keep their original
 * element reference so cached elements skip reconciliation entirely.
 *
 * The flags are frozen per build: the window is measured against the newest
 * item's timestamp, NOT wall clock (do not "fix" with Date.now()); they
 * refresh whenever new data rebuilds the list.
 *
 * @param {Array} items - freshly built ChatMessage element array; mutated in place
 * @param {string|null} lastResponseTs - session.entryTimestamp of the Last
 *   Response block, which lives OUTSIDE items but must count toward "newest"
 * @returns {Array} the same array, with stale portrait rows cloned to static
 */
export function applyAvatarAnimationTargets(items, lastResponseTs = null) {
  const scanEntries = items.map((item) => ({
    ts: item?.props?.timestamp,
    isTeammateAvatar: isTeammateAvatarItem(item?.props),
  }));
  if (lastResponseTs) scanEntries.push({ ts: lastResponseTs, isTeammateAvatar: false });
  const { latestMs, newestTeammateIdx } = pickAvatarAnimationTargets(scanEntries);
  for (let i = 0; i < items.length; i++) {
    const props = items[i]?.props;
    if (!props || props.animateAvatar === false || i === newestTeammateIdx) continue;
    if (!scanEntries[i].isTeammateAvatar && !canShowFallback(props)) continue;
    if (!shouldAnimateTeammateAvatar(props.timestamp, latestMs)) {
      items[i] = React.cloneElement(items[i], { animateAvatar: false });
    }
  }
  return items;
}

// A custom photo can still fail after mount. Keep the fallback on that row
// subject to the same time window, without changing the newest teammate.
function canShowFallback(props) {
  if (props.role === 'user') return true;
  if (props.role === 'assistant' && (props.imAgent || props.isTeammate)) return false;
  return !props.modelInfo?.svg && (props.role === 'assistant' ||
    props.role === 'plan-prompt' || props.role === 'task-notification');
}

// All subagent rows have robot portraits, including legacy rows with no
// spawn ID. Apply the same one-shot policy as teammate messages.
export function isTeammateAvatarItem(props) {
  return props?.role === 'teammate-message' || props?.role === 'sub-agent-chat' || props?.role === 'sub-agent';
}
