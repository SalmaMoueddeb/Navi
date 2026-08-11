/**
 * NAVI — the wire between what the user says and what the browser does.
 *
 * THE HOLE THIS FILLS. Everything needed for conversational browsing already
 * existed and nothing connected it. The chat tab checked `response.hasWebTask`
 * and handed the task to the Navigator; the dock over the live page called
 * `sendChatMessage` and threw the response away. So a command typed in the chat
 * tab started an agent, and the identical command typed into the dock — while
 * looking at the very page it was about — did nothing but produce a sentence.
 * And once an agent was running, no message from any surface could reach it at
 * all: `NaviBrowserAgent` had no input path.
 *
 * WHAT IT DECIDES. One question, on every user turn: does this belong to the
 * AGENT or to the CHAT?
 *
 *   agent   the agent is parked on a question, or has just finished on a page
 *           the user is still looking at. "Filtre à moins de 50 dinars" after a
 *           search is a follow-up, not a new request, and re-classifying it
 *           through Agent 5 would navigate back to the home page and start over.
 *
 *   chat    everything else. The message goes to `/api/v1/chat`, Agent 5 gets a
 *           look at it with the current page as context, and if it comes back
 *           with a feasible task the agent is started on it — in place if the
 *           browser is already open, via the handoff singleton if it is not.
 *
 * WHY THE GUARDS ARE NOT WEAKENED BY ANY OF THIS. The agent path only ever
 * carries the user's own words into `continueWithUserInput`, which widens the
 * typing allowance by exactly those words and nothing else (see
 * `NaviBrowserAgent._authorizeUserValue`). The chat path still goes through
 * Agent 5 and `admitTask` exactly as before. There is no route here by which a
 * page's own content becomes an instruction.
 *
 * WHY A MODULE SINGLETON. The floating mic lives in the root layout, above the
 * tab navigator; the browser lives inside one tab. A spoken command has to reach
 * a screen that may not be mounted, and React context does not cross that
 * boundary. Same reasoning as `naviTaskHandoff`, which this uses for the
 * not-mounted case.
 */

import { admitTask } from '@/services/calculations/agentGuards';
import { looksLikePageQuestion, routeUserTurn } from '@/services/calculations/conversationRouting';
import { detectSiteSwitchIntent } from '@/services/calculations/siteSwitchIntent';
import {
  applyProductFilters,
  parseFilterCommand,
} from '@/services/calculations/productFilters';
import { detectBrandFilterIntent, detectPriceSortIntent } from '@/services/calculations/shoppingHeuristics';
import {
  describeReadResult,
  parseReadResultsCommand,
} from '@/services/calculations/readResultsCommand';
import { agentDebug } from '@/services/calculations/naviAgentDebug';
import { getNaviContextManager } from '@/services/NaviContextManager';
import {
  appendMessage,
  getRecentTurns,
  rewriteStaleNavDenial,
  sendChatMessage,
  setInteractionMode,
} from '@/services/naviChatSession';
import { prefersVoice } from '@/services/naviVoiceSession';
import { offerTask } from '@/services/naviTaskHandoff';
import { isAdaptVoiceCommand, isExplainVoiceCommand } from '@/services/voice/phrases';
import naviVoice from '@/components/NaviVoice';

// The live browser screen, or null when the Navigator tab is not mounted.
let host = null;

/**
 * Register the browser surface.
 *
 * `BrowserScreen` calls this on mount and passes the four things only it can
 * do. Returns an unregister function; calling it with a newer host already
 * registered is a no-op, so a remount that runs the old cleanup last cannot
 * unregister the new screen.
 */
export function registerBrowserHost(next) {
  host = next;
  return () => {
    if (host === next) host = null;
  };
}

export function hasBrowserHost() {
  return !!host;
}

/**
 * The live agent instance, or null when the Navigator tab is not mounted or
 * no task is running.
 *
 * Exposed for callers outside this module that need to act on the agent
 * directly rather than route a user turn to it — a session reset stopping
 * whatever is still running being the first one. Same underlying accessor
 * `isAgentAwaitingUser`/`routeFor` already use; this just hands the instance
 * out instead of a derived boolean.
 */
export function getSharedBrowserAgent() {
  return host?.getAgent?.() || null;
}

/**
 * Is the agent parked on a question right now?
 *
 * Narrower than `routeFor`, and deliberately so: a collapsed dock must rise when
 * the agent is BLOCKED on an answer, and must not rise merely because a finished
 * run could accept a follow-up. The first is the user being waited on; the
 * second is the ordinary resting state after any task.
 */
export function isAgentAwaitingUser() {
  return !!host?.getAgent?.()?.isAwaitingUser;
}

/**
 * Where would the next user turn go?
 *
 * Exposed so a composer can label itself honestly — "Répondre à Navi" while the
 * agent is waiting on an answer reads very differently from "Écrire à Navi", and
 * the user should not have to guess which one they are doing.
 *
 * `text` is optional — a caller labelling the composer BEFORE the user has
 * typed anything has none to give, and simply gets `isQuestion: false`, the
 * same verdict this always returned before that signal existed.
 */
export function routeFor({ hasImage = false, text = '' } = {}) {
  const agent = host?.getAgent?.();
  return routeUserTurn({
    hasHost: !!host && !!agent,
    isAwaitingUser: !!agent?.isAwaitingUser,
    canContinue: !!agent?.canContinue,
    isPageOpen: !!host?.isPageOpen?.(),
    hasImage,
    isQuestion: looksLikePageQuestion(text),
  });
}

function noteSiteFromTask(task) {
  const site = task?.target_site;
  if (!site) return;
  const url = /^https?:\/\//i.test(site) ? site : `https://${site}`;
  getNaviContextManager().switchSite(site, url);
}

/**
 * A user turn, from anywhere: the dock composer, the floating mic, the chat tab,
 * or the answer field in the dock's agent-status header.
 *
 * Returns a small record of what happened, so a caller that wants to react —
 * scrolling a transcript, clearing an input — can, without having to re-derive
 * the routing decision itself.
 */
export async function submitUserTurn(
  text,
  {
    interactionMode = 'text',
    speak = null,
    image = null,
    imageUri = null,
    sttCorrected = false,
  } = {}
) {
  let trimmed = String(text || '').trim();
  if (!trimmed && !image) return { route: 'ignored' };

  // Correct noisy STT before Agent 5 / filters / agent routing — voice only.
  // Skip when the caller (e.g. handleGlobalVoice) already corrected.
  if (interactionMode === 'voice' && trimmed && !sttCorrected) {
    try {
      const { correctUtterance } = require('@/services/voice/correctUtterance');
      const { agentDebug } = require('@/services/calculations/naviAgentDebug');
      const pageUrl = String(host?.getCurrentUrl?.() || '').slice(0, 120);
      const correction = await correctUtterance(trimmed, {
        context: pageUrl ? { page_url: pageUrl } : { step: 'app' },
        timeoutMs: 4000,
      });
      trimmed = correction.text;
      // Correction is best-effort, and now says so. Logged rather than shown
      // here: this path already has the user's attention on the page, and the
      // raw transcript is still the best guess available.
      if (!correction.corrected && correction.reason !== 'control_phrase') {
        agentDebug('stt_uncorrected', { reason: correction.reason });
      }
    } catch {
      // Keep original transcript.
    }
  }

  // Voice input is spoken back by default: someone who talked to Navi is
  // usually not looking at the screen. Typed input is not, because reading the
  // reply and hearing it at the same time is worse than either.
  const shouldSpeak = speak == null ? interactionMode === 'voice' : speak;

  // Pause conversation listen while this turn runs (chat TTS / agent start).
  // The loop resumes in `finally` — do not exitConversation.
  const shouldResumeConversation =
    naviVoice.inConversation && (interactionMode === 'voice' || prefersVoice());
  if (shouldResumeConversation) {
    naviVoice.pauseConversationLoop();
  }

  try {
    // « adapter » / « rétablir » — same action as the Adapter button, no Agent 5.
    const adaptCmd = trimmed && !image ? isAdaptVoiceCommand(trimmed) : null;
    if (adaptCmd && host?.adaptPage) {
      setInteractionMode(interactionMode);
      appendMessage({ role: 'user', text: trimmed });
      const alreadyOn = !!host.isAdaptationOn?.();
      let reply;
      if (adaptCmd === 'adapt' && alreadyOn) {
        reply = 'La page est déjà adaptée.';
      } else if (adaptCmd === 'restore' && !alreadyOn) {
        reply = 'La page n’est pas adaptée.';
      } else {
        try {
          await host.adaptPage(adaptCmd === 'adapt' ? 'voice_adapt' : 'voice_restore');
        } catch {
          /* host logs failures */
        }
        reply =
          adaptCmd === 'adapt' ? 'J’adapte la page.' : 'Page rétablie.';
      }
      appendMessage({ role: 'navi', text: reply });
      if (shouldSpeak) {
        await naviVoice.chatResponse(reply);
      }
      return { route: 'adapt_voice', command: adaptCmd };
    }

    // « Explique-moi » — re-speak the adapted summary (BOFiP demo step 4).
    if (trimmed && !image && isExplainVoiceCommand(trimmed) && host?.explainAdaptedPage) {
      setInteractionMode(interactionMode);
      appendMessage({ role: 'user', text: trimmed });
      let reply =
        'Adaptez d’abord la page, puis redemandez une explication simple.';
      try {
        const outcome = await host.explainAdaptedPage();
        if (outcome?.ok === false) {
          reply =
            outcome.message ||
            'Adaptez d’abord la page, puis redemandez une explication simple.';
        } else if (!outcome?.skipChatReply) {
          reply = outcome?.message || 'Voici une explication plus simple.';
        } else {
          return { route: 'explain_voice' };
        }
      } catch {
        reply = 'Je n’ai pas pu reformuler cette page pour le moment.';
      }
      appendMessage({ role: 'navi', text: reply });
      if (shouldSpeak) {
        await naviVoice.chatResponse(reply);
      }
      return { route: 'explain_voice' };
    }

    // « lis-moi le nom du premier produit » — reads from the structured
    // results NaviContextManager already kept from the last search. Ahead of
    // agent/chat routing on purpose: an ordinal + a read trigger word
    // ("clique sur le premier" has no trigger, so it is NOT caught here) is
    // specific enough that nothing downstream should get a chance to treat
    // it as a new task or a filter.
    const readCmd = trimmed && !image ? parseReadResultsCommand(trimmed) : null;
    if (readCmd && getNaviContextManager().hasRecentResults()) {
      setInteractionMode(interactionMode);
      appendMessage({ role: 'user', text: trimmed });
      const reply = describeReadResult(readCmd, getNaviContextManager().getLastResults());
      appendMessage({ role: 'navi', text: reply });
      if (shouldSpeak) {
        await naviVoice.chatResponse(reply);
      }
      return { route: 'read_result', command: readCmd };
    }

    const agent = host?.getAgent?.() || null;
    const currentSite = agent?.state?.task?.targetSite || agent?._task?.targetSite || null;
    const currentUrl = host?.getCurrentUrl?.() || null;
    const siteSwitch = !image
      ? detectSiteSwitchIntent(trimmed, { currentSite, currentUrl })
      : { switch: false };
    const brandIntent = !image ? detectBrandFilterIntent(trimmed) : null;
    const priceSortIntent = !image ? detectPriceSortIntent(trimmed) : null;

    // Cross-site: stop the current agent and re-classify via Agent 5 (new target).
    if (siteSwitch.switch && agent) {
      try {
        agent.stop(`Changement de site — j’ouvre ${siteSwitch.targetHost || 'la nouvelle adresse'}…`);
      } catch {
        /* ignore */
      }
      setInteractionMode(interactionMode);
      // Fall through to chat / Agent 5 below (do not continueWithUserInput).
    } else if (
      agent &&
      (routeFor({ hasImage: !!image, text: trimmed }) === 'agent' ||
        // Brand / price-sort facet follow-ups must hit the live WebView even when
        // routing briefly says chat — otherwise local_filter steals
        // « filtrer selon le prix » / « marque X » and the page never changes.
        ((brandIntent || priceSortIntent) && agent.canContinue))
    ) {
      agentDebug('followup_route_agent', {
        brandIntent: brandIntent || null,
        priceSortIntent: priceSortIntent || null,
        canContinue: !!agent.canContinue,
        route: routeFor({ hasImage: !!image, text: trimmed }),
      });
      const outcome = agent.continueWithUserInput(trimmed);

      // The agent path never touches `sendChatMessage`, which is where the mode is
      // normally recorded. Without this, answering three questions by voice would
      // leave the session marked 'text' from the last chat turn — and the agent's
      // next question would arrive silently at a user who has not looked at the
      // screen since they started talking.
      setInteractionMode(interactionMode);

      if (outcome === 'resumed' || outcome === 'restarted') {
        // The transcript is the record of the conversation, and this turn was part
        // of it even though it never touched `/api/v1/chat`. Without this the user
        // sees Navi's question, then Navi's next message, and no sign of the
        // answer they gave in between.
        appendMessage({ role: 'user', text: trimmed });
        host.noteUserTurn?.(trimmed);
        return { route: 'agent', outcome };
      }

      agentDebug('followup_route_agent_miss', {
        outcome,
        brandIntent: brandIntent || null,
      });

      // 'busy' — the agent is mid-step and not waiting for anything. Falling
      // through to the chat is right: the user gets an answer rather than silence,
      // and the agent is not interrupted mid-action.
    }

    const contextManager = getNaviContextManager();

    // Local refine against session cards — only when the live page agent cannot
    // continue. Price-sort / brand follow-ups on an open shop must use Filtrer.
    if (
      !image &&
      !siteSwitch.switch &&
      !brandIntent &&
      !priceSortIntent &&
      contextManager.hasRecentResults()
    ) {
      const command = parseFilterCommand(trimmed);
      if (command) {
        agentDebug('followup_route_local_filter', {
          label: command.label || null,
          sort: command.sort || null,
        });
        setInteractionMode(interactionMode);
        const filtered = applyProductFilters(contextManager.getLastResults(), command);
        contextManager.updateAfterFilter(
          { ...command.filters, sort: command.sort },
          filtered
        );
        appendMessage({ role: 'user', text: trimmed });
        const reply =
          filtered.length > 0
            ? `Voici ${filtered.length} produit${filtered.length > 1 ? 's' : ''} ${command.label}.`
            : `Aucun produit ne correspond (${command.label}).`;
        appendMessage({
          role: 'navi',
          text: reply,
          searchResults: filtered,
          action: 'filter',
        });
        if (shouldSpeak) {
          await naviVoice.chatResponse(reply);
        }
        return { route: 'local_filter', filtered, command };
      }
    }

    const sessionContext = contextManager.hasRecentResults()
      ? contextManager.getContextPayload()
      : null;

    const pageContext = {
      ...(host?.getPageContext?.() || {}),
      recent_turns: getRecentTurns(6),
    };

    const response = await sendChatMessage(trimmed, {
      image,
      imageUri,
      pageContext,
      sessionContext,
      interactionMode,
      speak: shouldSpeak,
    });

    if (!response || response.isError) {
      return { route: 'chat', response };
    }

    if (response.action === 'search' && response.searchResults) {
      contextManager.updateAfterSearch(
        response.query,
        response.searchResults,
        response.site
      );
    }
    if (response.action === 'filter' && response.filteredResults) {
      contextManager.updateAfterFilter(response.filters, response.filteredResults);
    }

    const task = response.webTask;
    if (response.hasWebTask && task && admitTask(task).admitted) {
      rewriteStaleNavDenial(task);
      noteSiteFromTask(task);
      if (host?.startTask) {
        // Host being registered only means BrowserScreen is mounted (tabs stay
        // mounted in the background). The WebView is only "on screen" when a page
        // is open — otherwise start in place AND ask the caller to focus Navigator
        // so the user actually sees the site load.
        const pageOpen = !!host.isPageOpen?.();
        host.startTask(task);
        return {
          route: 'chat',
          response,
          started: pageOpen ? 'in_place' : 'handoff',
        };
      }
      offerTask(task, { origin: 'conversation' });
      return { route: 'chat', response, started: 'handoff' };
    }

    return { route: 'chat', response };
  } finally {
    if (shouldResumeConversation) {
      naviVoice.resumeConversationLoop();
    }
  }
}
