/**
 * NAVI - Error Grouping Utilities
 *
 * Collapses stacked error bubbles into grouped summaries.
 * Prevents the UI from showing multiple identical or similar errors.
 */

/**
 * Classify error type for grouping
 */
function classifyError(message) {
  if (!message || typeof message.text !== 'string') return 'unknown';

  const text = message.text.toLowerCase();

  // Agent errors
  if (text.includes('bloque') || text.includes('interdit')) return 'blocked';
  if (text.includes('introuvable') || text.includes('trouver')) return 'not_found';
  if (text.includes('delai') || text.includes('timeout')) return 'timeout';
  if (text.includes('erreur') || text.includes('probleme')) return 'error';
  if (text.includes('coince') || text.includes('stuck')) return 'stuck';

  // Navigation errors
  if (text.includes('403')) return 'blocked';
  if (text.includes('404')) return 'not_found';
  if (text.includes('500') || text.includes('503')) return 'server_error';

  return 'unknown';
}

/**
 * Check if two errors are similar enough to group
 */
function areSimilarErrors(error1, error2) {
  if (!error1 || !error2) return false;

  const type1 = classifyError(error1);
  const type2 = classifyError(error2);

  // Same error type
  if (type1 === type2 && type1 !== 'unknown') return true;

  // Both from same agent status
  if (
    error1.agentStatus &&
    error2.agentStatus &&
    error1.agentStatus === error2.agentStatus
  ) {
    return true;
  }

  // Both have same webTask failure
  if (
    error1.webTask?.status &&
    error2.webTask?.status &&
    error1.webTask.status === error2.webTask.status &&
    error1.webTask.status !== 'feasible'
  ) {
    return true;
  }

  return false;
}

/**
 * Group consecutive similar errors
 *
 * @param {Array} messages - Array of chat messages
 * @returns {Array} Messages with grouped errors
 */
export function groupErrors(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return messages;

  const grouped = [];
  let currentGroup = null;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];

    // Not a Navi message or not an error - add as-is
    if (msg.role !== 'navi' || !isErrorMessage(msg)) {
      if (currentGroup) {
        grouped.push(finalizeGroup(currentGroup));
        currentGroup = null;
      }
      grouped.push(msg);
      continue;
    }

    // First error or different from current group
    if (!currentGroup || !areSimilarErrors(currentGroup.messages[0], msg)) {
      if (currentGroup) {
        grouped.push(finalizeGroup(currentGroup));
      }
      currentGroup = {
        messages: [msg],
        type: classifyError(msg),
        firstTimestamp: msg.timestamp || Date.now(),
      };
      continue;
    }

    // Similar error - add to current group
    currentGroup.messages.push(msg);
  }

  // Finalize last group
  if (currentGroup) {
    grouped.push(finalizeGroup(currentGroup));
  }

  return grouped;
}

/**
 * Check if a message represents an error
 */
function isErrorMessage(message) {
  if (!message || !message.text) return false;

  const text = message.text.toLowerCase();

  // Keywords that indicate errors
  const errorKeywords = [
    'erreur',
    'probleme',
    'impossible',
    'bloque',
    'coince',
    'echec',
    "n'a pas pu",
    "n'ai pas pu",
    'timeout',
    'delai',
  ];

  return errorKeywords.some((keyword) => text.includes(keyword));
}

/**
 * Convert error group to a single grouped message
 */
function finalizeGroup(group) {
  if (!group || !group.messages || group.messages.length === 0) {
    return null;
  }

  // Single error - return as-is
  if (group.messages.length === 1) {
    return group.messages[0];
  }

  // Multiple errors - create grouped message
  const first = group.messages[0];
  const count = group.messages.length;

  return {
    ...first,
    grouped: true,
    groupCount: count,
    groupType: group.type,
    groupMessages: group.messages,
    text: getGroupedErrorText(group),
  };
}

/**
 * Generate text for grouped errors
 */
function getGroupedErrorText(group) {
  const count = group.messages.length;
  const type = group.type;

  const typeLabels = {
    blocked: 'blocages',
    not_found: 'elements introuvables',
    timeout: 'delais depasses',
    error: 'erreurs',
    stuck: 'blocages',
    server_error: 'erreurs serveur',
    unknown: 'problemes',
  };

  const label = typeLabels[type] || 'problemes';

  // Use first error's text but add count
  const firstText = group.messages[0].text || '';

  return `${count} ${label} similaires : ${firstText}`;
}

/**
 * Expand a grouped error back to individual messages
 *
 * @param {object} groupedMessage - Grouped error message
 * @returns {Array} Individual error messages
 */
export function expandGroupedError(groupedMessage) {
  if (!groupedMessage || !groupedMessage.grouped || !groupedMessage.groupMessages) {
    return [groupedMessage];
  }

  return groupedMessage.groupMessages;
}

/**
 * Check if a message is a grouped error
 */
export function isGroupedError(message) {
  return message && message.grouped === true && message.groupCount > 1;
}

/**
 * Get summary stats for grouped errors in conversation
 */
export function getErrorStats(messages) {
  let totalErrors = 0;
  let groupedErrors = 0;
  let errorsByType = {};

  for (const msg of messages) {
    if (msg.role !== 'navi') continue;

    if (isGroupedError(msg)) {
      groupedErrors++;
      totalErrors += msg.groupCount;
      errorsByType[msg.groupType] = (errorsByType[msg.groupType] || 0) + msg.groupCount;
    } else if (isErrorMessage(msg)) {
      totalErrors++;
      const type = classifyError(msg);
      errorsByType[type] = (errorsByType[type] || 0) + 1;
    }
  }

  return {
    totalErrors,
    groupedErrors,
    errorsByType,
    hasErrors: totalErrors > 0,
  };
}

module.exports = {
  groupErrors,
  expandGroupedError,
  isGroupedError,
  getErrorStats,
  classifyError,
  areSimilarErrors,
  isErrorMessage,
};
