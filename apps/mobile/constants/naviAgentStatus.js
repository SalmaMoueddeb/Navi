/**
 * NAVI — what each browser-agent status is called, in one place.
 *
 * WHY IT IS SHARED. Two surfaces describe the same event: the dock status header
 * while the agent runs, and the chat transcript once it stops. If they carry
 * their own copies, the header ends up saying "Terminé" while the message in
 * the conversation says something that reads like a failure — about the same
 * run. The user has no way to tell which one is right.
 *
 * THE DISTINCTION THIS FILE HAS TO PRESERVE. `awaiting_user` is SUCCESS. It
 * means the agent walked a booking flow to the pay button and handed over the
 * one step that is the user's to take — see `agentGuards.js` on why 'stop' is
 * not 'block'. Copy that reads it as an error would teach people the agent
 * fails at the end of every purchase.
 */

/** Status presentation: icon, tone, short title (dock header + transcript). */
export const STATUS_COPY = {
  running: { icon: 'play-circle', tone: 'active', title: 'Navi travaille' },
  paused: { icon: 'pause-circle', tone: 'idle', title: 'En pause' },
  // Titles refined in the dock: need-answer vs pre-payment handoff.
  awaiting_user: { icon: 'hand-left', tone: 'success', title: 'Navi attend votre réponse' },
  awaiting_handoff: { icon: 'hand-left', tone: 'success', title: 'Tout est prêt — à vous sur la page' },
  done: { icon: 'checkmark-circle', tone: 'success', title: 'Terminé' },
  stuck: { icon: 'alert-circle', tone: 'warn', title: 'Navi n’avance plus' },
  blocked: { icon: 'shield', tone: 'warn', title: 'Navi s’est arrêté' },
  refused: { icon: 'close-circle', tone: 'warn', title: 'Non démarré' },
  error: { icon: 'cloud-offline', tone: 'warn', title: 'Problème' },
  budget: { icon: 'flag', tone: 'idle', title: 'Limite atteinte' },
  stopped: { icon: 'stop-circle', tone: 'idle', title: 'Arrêté' },
};

/** Which palette token each tone maps to. Resolved against live tokens. */
export function toneColor(tone, colors) {
  switch (tone) {
    case 'success':
      return colors.success;
    case 'warn':
      return colors.warning;
    case 'idle':
      return colors.textMuted;
    case 'active':
    default:
      return colors.primary;
  }
}

/**
 * The sentence that goes into the conversation when a run ends.
 *
 * Returns null for statuses that should say nothing: `stopped` is the user
 * having pressed "Reprendre la main", and narrating someone's own deliberate
 * action back at them is noise, not feedback.
 */
/**
 * What the agent actually found, as one short clause — or ''.
 *
 * WHY THE RESULT NAMES MATTER MORE THAN THE STATUS. « Navi a fait le maximum
 * d'étapes prévues » is true and useless: the user is looking at a page of
 * Wikipedia results and being told about a step counter. Naming the thing on
 * screen is what turns a report about the agent into a report about the task.
 */
function findingsClause(findings) {
  const items = Array.isArray(findings) ? findings : [];
  const titles = items
    .map((item) => String(item?.title || '').trim())
    .filter(Boolean)
    .slice(0, 2);

  if (titles.length === 0) return '';
  if (titles.length === 1) return ` J'ai trouvé « ${titles[0]} ».`;
  return ` J'ai trouvé « ${titles[0]} » et « ${titles[1]} ».`;
}

/**
 * The step the run did not get to, as one short clause — or ''.
 *
 * Only ever ONE, and only when it is genuinely outstanding: a list of
 * everything left reads as a failure report, and the user asked for a task,
 * not a project plan.
 */
function remainingClause(subGoals) {
  const list = Array.isArray(subGoals) ? subGoals : [];
  const next = list.find((goal) => goal && !goal.done);
  if (!next || !next.what) return '';
  return ` Il restait à ${String(next.what).trim()}.`;
}

export function transcriptFor(
  status,
  { site = '', message = '', hadProgress = false, findings = null, subGoals = null } = {}
) {
  const onSite = site ? ` sur ${site}` : '';
  const detail = message ? ` ${message}` : '';
  const found = findingsClause(findings);
  const remaining = remainingClause(subGoals);

  switch (status) {
    case 'done':
      // ENDS ON A QUESTION, DELIBERATELY. The agent is semi-autonomous: it
      // finishes a goal on its own and then hands the conversation back. A flat
      // "j'ai terminé" reads as the end of the session and leaves the user
      // guessing whether they may say anything else — which is exactly the
      // moment `NaviBrowserConversation` is waiting to route a follow-up.
      return `C'est fait. J'ai terminé${onSite}.${found} Que voulez-vous faire ensuite ?`;
    case 'awaiting_user':
      // NOT an invitation, and that is the point. This is the pre-payment stop:
      // the remaining step is a button only the user should press, on the page
      // itself. Asking "et ensuite ?" here would invite them to delegate the one
      // thing the agent must never do.
      return `Tout est prêt${onSite}. La dernière étape vous revient.${detail}`;
    case 'stuck':
    case 'budget':
      // WebView often already shows the right page; claiming total failure
      // contradicts what the user sees. Soften when any step succeeded.
      // THE MESSAGE THAT USED TO SAY NOTHING. « Navi a fait le maximum d'étapes
      // prévues » told the user about a counter while they were looking at a
      // page of results. When we know what is on screen and which step was left,
      // say both — the user can then decide whether to finish it by hand.
      if (hadProgress) {
        if (found || remaining) {
          return (
            `J'ai avancé${onSite}.${found}${remaining} ` +
            `Je n'ai pas pu aller plus loin tout seul — que voulez-vous faire ensuite ?`
          );
        }
        return (
          `J'ai avancé${onSite} — la page devrait déjà montrer le résultat. ` +
          `Je n'ai pas pu aller plus loin tout seul. Que voulez-vous faire ensuite ?`
        );
      }
      return (
        `Je n'ai pas pu finir cette étape${onSite}.${remaining} ` +
        `La page est toujours là — voulez-vous que j'essaie autrement ?`
      );
    case 'blocked':
    case 'refused':
      // The guard's own message is already specific, user-facing French — more
      // useful than anything generic that could be written here.
      return message || `Je m'arrête là pour cette étape${onSite}.`;
    case 'error':
      if (hadProgress) {
        return (
          `J'ai avancé${onSite}, mais cette étape a rencontré un problème. ` +
          `Regardez la page — que voulez-vous faire ensuite ?`
        );
      }
      return message || `Cette étape a rencontré un problème${onSite}.`;
    case 'stopped':
    default:
      return null;
  }
}
