/**
 * NAVI — the conversation, over the live page.
 *
 * WHY IT IS A DOCK AND NOT A SPLIT SCREEN. The plan doc asks for "chat + WebView
 * en direct". On a phone, halving the height gives the user two cramped panes,
 * and this app's users are the ones least able to afford either half being
 * small. A dock keeps the page full-size and full-width, and rises only when
 * there is something to read or say.
 *
 * WHY IT DOES NOT OWN A WEBVIEW. There is exactly one WebView, in BrowserScreen,
 * and this is drawn on top of it. A second instance would mean two pages, two
 * injected agent scripts, and an agent acting on whichever one it happened to
 * hold — the bug that is worth more than the feature.
 *
 * WHY IT SHARES A SESSION. `naviChatSession` holds the transcript AND the one
 * `NaviChatbotService`, because the server keys Agent 5's pending confirmation
 * by session id. A confirmation asked in the chat tab has to be answerable here,
 * on the surface the user is actually looking at. See that module's header.
 *
 * WHY AGENT STATUS LIVES HERE. A separate floating status card stacked with this
 * dock looked like two chats. Pause / Stop / steps belong in this header so
 * there is one conversation surface on the Navigation tab.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { STATUS_COPY, toneColor } from '@/constants/naviAgentStatus';
import { buildNaviType } from '@/constants/naviFonts';
import { NaviRadii } from '@/constants/naviDesignSystem';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { tabBarClearancePx } from '@/lib/tabBarClearance';
import {
  isAgentAwaitingUser,
  routeFor,
  submitUserTurn,
} from '@/services/NaviBrowserConversation';
import { useKeyboardOffset } from '@/hooks/useKeyboardOffset';
import { useTranslate } from '@/hooks/useTranslate';
import { terminalActions } from '@/services/calculations/actionNarration';
import { cancelChatMessage, getMessages, isSending, subscribeMessages, dismissVoiceReadPrompt } from '@/services/naviChatSession';
import NaviActionNarration from './NaviActionNarration';
import NaviMessageBubble from './NaviMessageBubble';
import NaviChip from './ui/NaviChip';
import naviVoice from './NaviVoice';
import { interpretVoiceResult, messageForDictationError } from '@/services/voice/voiceMicHandler';

function agentIsActive(agentState) {
  if (!agentState || agentState.status === 'idle') return false;
  return true;
}

function agentIsLive(agentState) {
  if (!agentState) return false;
  const { status, awaitingUser } = agentState;
  return status === 'running' || status === 'paused' || !!awaitingUser;
}

/** Stall / stuck / retry asks → show Oui-style chips. */
function isBinaryAgentAsk(question) {
  const q = String(question || '').toLowerCase();
  if (!q) return false;
  return (
    /réessaie|reessaie|autrement|ne progresse|même action|besoin de vous|continuer/.test(
      q
    ) && /réessaie|reessaie|continuer|prêt|pret|main/.test(q)
  );
}

function isFieldFillAsk(question) {
  const q = String(question || '').toLowerCase();
  return /remplissez|que faut-il|information|mettre dans|champ/.test(q);
}

async function readClipboardText() {
  try {
    const clip = require('expo-clipboard');
    if (clip?.getStringAsync) return await clip.getStringAsync();
  } catch {
    /* optional */
  }
  try {
    const { Clipboard } = require('react-native');
    if (Clipboard?.getString) return await Clipboard.getString();
  } catch {
    /* optional */
  }
  return '';
}

export default function NaviChatDock({
  onOpenTask,
  agentState = null,
  onAgentStop,
  onAgentPause,
  onAgentResume,
  onAgentDismiss,
  /** Extra px above the tab bar so the dock does not cover BrowserScreen Adapter. */
  chromeLift = 0,
  /** A real page is loaded — not the search home screen, not an error. Gates
   * the Q&A suggestion chips: there is nothing to ask about otherwise. */
  pageOpen = false,
}) {
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors, minTouchTarget } = tokens;
  const insets = useSafeAreaInsets();

  const [expanded, setExpanded] = useState(false);
  // Chevron always wins: even when an answer is required, the user can collapse
  // the sheet to see the page. Cleared when a *new* awaiting-answer event arrives.
  const [userCollapsed, setUserCollapsed] = useState(false);
  const [messages, setMessages] = useState(getMessages);
  const [busy, setBusy] = useState(isSending);
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [micNotice, setMicNotice] = useState(null);
  const scrollRef = useRef(null);
  const prevNeedsAnswer = useRef(false);

  const agentActive = agentIsActive(agentState);
  const live = agentIsLive(agentState);
  const isTerminal =
    agentActive &&
    !live &&
    ['blocked', 'error', 'budget', 'refused', 'stopped'].includes(agentState?.status);

  // The same hook the Navi tab uses. The overlap measurement below was written
  // here first and moved out unchanged — one of the two composers being right
  // and the other wrong is how this bug stayed hidden.
  const t = useTranslate();
  const keyboardHeight = useKeyboardOffset();

  useEffect(() => {
    const unsubscribe = subscribeMessages((next) => {
      setMessages(next);
      setBusy(isSending());
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
    });
    setMessages(getMessages());
    setBusy(isSending());
    return unsubscribe;
  }, []);

  /**
   * Send a turn, wherever it belongs.
   *
   * `submitUserTurn` attaches the current page context on the chat path — which
   * is what makes "filtre à moins de 50 euros" mean anything, since without it
   * Agent 5 sees four words and no referent — and routes to the running agent
   * instead when the message is an answer or a follow-up.
   *
   * `interactionMode` is honest about where the words came from. It reaches
   * Agent 5 as `output_modality`, and it is the difference between a reply
   * written to be read and one written to be heard. The dock hardcoded 'text',
   * so the voice branch of the prompt was unreachable from here.
   */
  const send = useCallback((text, { interactionMode = 'text' } = {}) => {
    const trimmed = (text || '').trim();
    // `busy` guards the chat path only: an agent parked on a question can be
    // answered while a reply is still streaming, and refusing that would make
    // the agent wait on a user who is being told to wait.
    if (!trimmed) return;
    if (busy && routeFor() !== 'agent') return;
    setInput('');
    setMicNotice(null);
    submitUserTurn(trimmed, { interactionMode });
  }, [busy]);

  /**
   * Dictate a turn instead of typing it.
   *
   * The partial transcript goes into the composer as it is heard, so the user
   * can see what was understood and fix it before sending rather than after.
   */
  const toggleMic = useCallback(async () => {
    // Barge-in: a tap stops speech and listening — never trap the user.
    if (naviVoice.isSpeaking) {
      await naviVoice.stop();
    }
    if (listening) {
      // `stopDictation` ends the utterance, which the quiet-retry below reads as
      // "heard nothing" and answers by opening the mic again — so the tap that
      // was meant to stop looked like it did nothing.
      naviVoice.abortListening();
      setListening(false);
      return;
    }
    setMicNotice(null);
    setListening(true);
    const result = await naviVoice.activateVoiceInteraction({
      onAccepted: async () => {
        const heard = await naviVoice.speakThenListen({
          say: '',
          retries: 0,
          quietEmptyRetries: 1,
          onPartial: setInput,
          emptyPrompt: '',
          silenceMs: 6000,
          preferVoxtral: true,
        });
        if (heard.reason === 'cancelled') return;
        const interpreted = interpretVoiceResult(heard);
        if (interpreted.userMessage) {
          setMicNotice(interpreted.userMessage);
          naviVoice.clearListenFailure();
          return;
        }
        const spoken = interpreted.text;
        if (!spoken) {
          setMicNotice(messageForDictationError('empty'));
          return;
        }
        setInput(spoken);
        send(spoken, { interactionMode: 'voice' });
      },
    });
    setListening(false);
    if (result === 'declined' || result === 'cancelled') return;
  }, [listening, send]);

  // A dictation left running when the dock unmounts would keep the microphone
  // open behind a screen the user has navigated away from.
  useEffect(() => () => naviVoice.cancelDictation(), []);

  const lastNavi = [...messages].reverse().find((m) => m.role === 'navi' && m.text);

  const answeringAgent = routeFor() === 'agent';
  const canSend = !!input.trim() && (!busy || answeringAgent);

  // Only the latest Navi turn with a webTask can force-expand — scanning the
  // whole transcript left the sheet stuck open after an old needs_clarification.
  const lastNaviTask = [...messages].reverse().find((m) => m.role === 'navi' && m.webTask);
  const latestNeedsClarification =
    lastNaviTask?.webTask?.status === 'needs_clarification' &&
    !!lastNaviTask?.webTask?.target_site;
  const needsAnswer = latestNeedsClarification || isAgentAwaitingUser();

  useEffect(() => {
    if (needsAnswer && !prevNeedsAnswer.current) {
      setUserCollapsed(false);
    }
    prevNeedsAnswer.current = needsAnswer;
  }, [needsAnswer]);

  // Transcript expands when the user asks, or when an answer is required —
  // unless they explicitly collapsed to see the page.
  const sheetExpanded = userCollapsed ? false : expanded || needsAnswer;

  const toggleSheet = useCallback(() => {
    if (sheetExpanded) {
      setExpanded(false);
      setUserCollapsed(true);
    } else {
      setUserCollapsed(false);
      setExpanded(true);
    }
  }, [sheetExpanded]);

  // Always claim while this dock is mounted — the voice bar is a composer.
  // NOT CLAIMED ANY MORE. `claimComposer` exists to stop two microphones being
  // on screen at once, and this dock no longer has one — claiming would only
  // hide the single remaining mic on the one tab where people browse.
  // The mechanism stays in `naviComposerPresence` for whatever grows a composer
  // with a mic next; it simply has no claimant today.

  // A bar, not just a number. Watching 3/6 climb tells the user nothing about
  // whether the agent is working or stuck; a bar that moves alongside a sentence
  // saying what it is doing does. Spring rather than linear so a step lands with
  // a visible motion instead of a jump.
  /**
   * SWIPE THE BAR AWAY TO THE RIGHT; SWIPE THE EDGE BACK TO BRING IT IN.
   *
   * The collapsed dock sits over the page the user is reading. It earns that
   * space when it is carrying something — but "carrying something" and "wanted
   * right now" are not the same, and until this there was no way to say so
   * short of finishing the conversation.
   *
   * WHAT REPLACES IT IS NOT NOTHING. Hiding leaves a narrow handle against the
   * right edge, because a control that vanishes completely is a control the
   * user has to remember exists — and this app is built for people for whom
   * "remember the invisible gesture" is exactly the wrong ask. The handle is a
   * full touch target, so it can be tapped as well as dragged: swiping back a
   * hidden bar is the elegant gesture, and tapping is the one that works when
   * your hands are unsteady.
   *
   * IT IS NOT PERSISTED, deliberately. Hiding says "not while I read this", not
   * "never again" — the next reply from Navi is new information and brings the
   * bar back. Anything stronger belongs in Compte as a real preference, not in
   * a swipe that a user could make by accident.
   */
  const { width: screenWidth } = useWindowDimensions();
  const [dockHidden, setDockHidden] = useState(false);
  const slideX = useRef(new Animated.Value(0)).current;

  const settleDock = useCallback(
    (hidden) => {
      setDockHidden(hidden);
      Animated.spring(slideX, {
        // Past the right edge including the bar's own 14pt margin, so no sliver
        // of it is left painted over the page.
        toValue: hidden ? screenWidth : 0,
        useNativeDriver: true,
        bounciness: 0,
        speed: 14,
      }).start();
    },
    [screenWidth, slideX]
  );

  // A new thing to say overrides a dismissal: the user hid the bar over what it
  // was showing THEN, and Navi answering is not that thing.
  useEffect(() => {
    if (busy || needsAnswer || agentActive) settleDock(false);
  }, [busy, needsAnswer, agentActive, settleDock]);

  const dockPan = useMemo(
    () =>
      PanResponder.create({
        // Claim only clearly horizontal drags. The bar's own children are
        // buttons and the sheet above it scrolls vertically; stealing a tap or
        // a scroll to run an animation would make both feel broken.
        onMoveShouldSetPanResponder: (_evt, g) =>
          Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.6,
        onPanResponderMove: (_evt, g) => {
          // Rightward only when shown, leftward only when hidden — dragging the
          // bar off its own resting position in the wrong direction just fights
          // the user's finger for no gain.
          const base = dockHidden ? screenWidth : 0;
          const next = base + g.dx;
          slideX.setValue(Math.max(0, Math.min(screenWidth, next)));
        },
        onPanResponderRelease: (_evt, g) => {
          // A quarter of the screen, or a flick. The velocity test is what makes
          // a fast short swipe work — insisting on the distance alone means a
          // confident gesture gets rejected for being brief.
          const far = Math.abs(g.dx) > screenWidth * 0.25;
          const flick = Math.abs(g.vx) > 0.5;
          if (!far && !flick) return settleDock(dockHidden);
          if (dockHidden) return settleDock(g.dx > 0);
          return settleDock(g.dx > 0);
        },
        onPanResponderTerminate: () => settleDock(dockHidden),
      }),
    [dockHidden, screenWidth, slideX, settleDock]
  );

  const progress = useRef(new Animated.Value(0)).current;
  const ratio =
    agentState?.stepBudget > 0
      ? Math.min(1, (agentState.steps || 0) / agentState.stepBudget)
      : 0;
  useEffect(() => {
    Animated.spring(progress, {
      toValue: ratio,
      friction: 9,
      tension: 50,
      // width cannot be driven natively.
      useNativeDriver: false,
    }).start();
  }, [ratio, progress]);

  const awaitingUserAnswer = !!agentState?.awaitingUser;
  const isHandoff =
    agentActive &&
    agentState?.status === 'awaiting_user' &&
    !awaitingUserAnswer;
  const statusTitle = isHandoff
    ? STATUS_COPY.awaiting_handoff?.title || 'Tout est prêt — à vous sur la page'
    : awaitingUserAnswer
      ? STATUS_COPY.awaiting_user?.title || 'Navi attend votre réponse'
      : STATUS_COPY[agentState?.status]?.title;

  const progressPrefix =
    agentActive &&
    agentState?.attempt != null &&
    agentState?.attemptMax != null
      ? `Tentative ${agentState.attempt}/${agentState.attemptMax}`
      : null;

  const statusLine = agentActive
    ? [
        progressPrefix,
        agentState.message || statusTitle || 'Navi travaille…',
        agentState.progressHint && !agentState.message?.includes?.('Tentative')
          ? agentState.progressHint
          : null,
      ]
        .filter(Boolean)
        .join(' — ')
    : busy
      ? 'Navi écrit…'
      // No « Parler à Navi » fallback: the collapsed bar is not drawn at all
      // when there is no last message, so this branch only ever runs with one.
      : lastNavi?.text || '';

  const meta = agentActive
    ? isHandoff
      ? STATUS_COPY.awaiting_handoff || STATUS_COPY.awaiting_user
      : STATUS_COPY[agentState.status] || STATUS_COPY.running
    : null;
  const statusColor = meta ? toneColor(meta.tone, colors) : colors.primary;
  const showStepCounter = false;

  const pendingQuestion = agentState?.question || agentState?.message || '';
  const showBinaryChips =
    awaitingUserAnswer && isBinaryAgentAsk(pendingQuestion);
  const showPaste =
    awaitingUserAnswer && isFieldFillAsk(pendingQuestion);

  const pasteFromClipboard = useCallback(async () => {
    const text = String((await readClipboardText()) || '').trim();
    if (text) setInput(text);
  }, []);

  const handleVoiceReadYes = useCallback((spokenText, message) => {
    const idx = messages.findIndex((m) => m === message);
    if (spokenText) {
      try {
        naviVoice.speak(String(spokenText).slice(0, 1600));
      } catch {
        /* TTS optional */
      }
    }
    if (idx >= 0) dismissVoiceReadPrompt(idx, { spoke: true });
  }, [messages]);

  const handleVoiceReadNo = useCallback((message) => {
    const idx = messages.findIndex((m) => m === message);
    if (idx >= 0) dismissVoiceReadPrompt(idx, { spoke: false });
  }, [messages]);

  const renderCompactAnswer = () => (
    <View style={s.compactComposer}>
      <TextInput
        style={s.compactInput}
        value={input}
        onChangeText={setInput}
        onSubmitEditing={() => send(input)}
        placeholder="Répondre…"
        placeholderTextColor={colors.textMuted}
        returnKeyType="send"
      />
      {showPaste ? (
        <TouchableOpacity
          style={[s.agentBtn, s.agentBtnSecondary, s.compactIconBtn]}
          onPress={pasteFromClipboard}
          accessibilityRole="button"
          accessibilityLabel="Coller"
        >
          <Ionicons name="clipboard-outline" size={18} color={colors.textPrimary} />
        </TouchableOpacity>
      ) : null}
      {/* Send becomes stop while a reply is being written — the same control
          and the same reasoning as the chat tab's disc. This is the SAME
          conversation shown in two places, so a reply the user can take back on
          one surface and not the other would be the worse kind of inconsistency:
          the one you only discover at the moment you need it.

          `answeringAgent` is the exception. When the agent is parked on a
          question, `busy` is set but the user is expected to TYPE — stopping is
          not what that button is for there. */}
      <TouchableOpacity
        style={[s.sendBtn, !(canSend || (busy && !answeringAgent)) && s.sendBtnOff, s.compactSend]}
        onPress={() => (busy && !answeringAgent ? cancelChatMessage() : send(input))}
        disabled={busy && !answeringAgent ? false : !canSend}
        accessibilityRole="button"
        accessibilityLabel={busy && !answeringAgent ? t('chat.stop') : t('chat.send')}
        accessibilityHint={busy && !answeringAgent ? t('chat.stop.hint') : undefined}
      >
        <Ionicons
          name={busy && !answeringAgent ? 'stop' : 'arrow-up'}
          size={busy && !answeringAgent ? 15 : 18}
          color={
            canSend || (busy && !answeringAgent) ? colors.textOnPrimary : colors.textMuted
          }
        />
      </TouchableOpacity>
    </View>
  );

  // Same footprint as BrowserScreen / NaviTabBar — no double gap.
  const tabBarClearance = tabBarClearancePx(minTouchTarget, insets.bottom);
  const floatingBottom =
    keyboardHeight > 0
      ? keyboardHeight
      : tabBarClearance + Math.max(0, chromeLift);

  const renderVoiceChrome = (floating) =>
    floating ? (
      <Animated.View
        style={[s.voiceBar, { bottom: floatingBottom, transform: [{ translateX: slideX }] }]}
        {...dockPan.panHandlers}
      >
        {renderVoiceChromeBody(true)}
      </Animated.View>
    ) : (
      <View style={s.voiceChrome}>{renderVoiceChromeBody(false)}</View>
    );

  const renderVoiceChromeBody = (floating) => (
    <>
      {!floating ? <View style={s.dragHandle} accessibilityElementsHidden /> : null}
      <TouchableOpacity
        style={s.voiceStatusRow}
        onPress={toggleSheet}
        accessibilityRole="button"
        accessibilityLabel={sheetExpanded ? 'Réduire la conversation' : 'Voir la conversation'}
      >
        {meta ? (
          <Ionicons name={meta.icon} size={18} color={statusColor} />
        ) : (
          <Ionicons name="chatbubble-ellipses" size={18} color={colors.primary} />
        )}
        <Text
          style={s.voiceStatusText}
          numberOfLines={
            isTerminal ? 2 : awaitingUserAnswer || isHandoff ? 3 : 1
          }
          ellipsizeMode="tail"
        >
          {statusLine}
        </Text>
        {showStepCounter ? (
          <Text style={s.agentSteps}>
            {agentState.steps}/{agentState.stepBudget}
          </Text>
        ) : null}
        <Ionicons
          name={sheetExpanded ? 'chevron-down' : 'chevron-up'}
          size={20}
          color={colors.textMuted}
        />
      </TouchableOpacity>

      {/* Enhanced Action Narration with Animation */}
      {agentActive && (agentState.status === 'running' || agentState.status === 'paused') ? (
        <NaviActionNarration
          agentState={agentState}
          meta={meta}
          statusColor={statusColor}
        />
      ) : null}

      {/* One compact action row for terminal states — no stacked Fermer below. */}
      {agentActive && !live ? (
        <View style={[s.agentActions, isTerminal && s.agentActionsTerminal]}>
          {terminalActions(agentState.status).map((cta) => (
            <TouchableOpacity
              key={cta.id}
              style={[s.agentBtn, cta.primary ? s.agentBtnPrimary : s.agentBtnSecondary]}
              onPress={() => {
                if (cta.id === 'retry') submitUserTurn('réessaie autrement', {});
                else if (cta.id === 'continue') {
                  setUserCollapsed(false);
                  setExpanded(true);
                } else {
                  onAgentDismiss?.();
                  setExpanded(false);
                  setUserCollapsed(true);
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={cta.label}
            >
              <Text
                style={cta.primary ? s.agentBtnPrimaryText : s.agentBtnSecondaryText}
              >
                {cta.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      {agentActive && live ? (
        <View style={s.agentActions}>
          {awaitingUserAnswer ? (
            <>
              {showBinaryChips ? (
                <TouchableOpacity
                  style={[s.agentBtn, s.agentBtnPrimary]}
                  onPress={() => submitUserTurn('oui', {})}
                  accessibilityRole="button"
                  accessibilityLabel="Réessaie autrement"
                >
                  <Ionicons name="refresh" size={16} color={colors.textOnPrimary} />
                  <Text style={s.agentBtnPrimaryText}>Réessaie autrement</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                style={[s.agentBtn, s.agentBtnSecondary]}
                onPress={onAgentStop}
                accessibilityRole="button"
                accessibilityLabel="Continuer moi-même"
              >
                <Ionicons name="hand-left" size={16} color={colors.textPrimary} />
                <Text style={s.agentBtnSecondaryText}>Continuer moi-même</Text>
              </TouchableOpacity>
            </>
          ) : isHandoff ? (
            <TouchableOpacity
              style={[s.agentBtn, s.agentBtnPrimary]}
              onPress={onAgentDismiss}
              accessibilityRole="button"
              accessibilityLabel="Continuer sur la page"
            >
              <Ionicons name="checkmark" size={16} color={colors.textOnPrimary} />
              <Text style={s.agentBtnPrimaryText}>C’est noté</Text>
            </TouchableOpacity>
          ) : (
            <>
              {agentState.status === 'paused' ? (
                <TouchableOpacity
                  style={[s.agentBtn, s.agentBtnPrimary]}
                  onPress={onAgentResume}
                  accessibilityRole="button"
                  accessibilityLabel="Reprendre"
                >
                  <Ionicons name="play" size={16} color={colors.textOnPrimary} />
                  <Text style={s.agentBtnPrimaryText}>Reprendre</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[s.agentBtn, s.agentBtnSecondary]}
                  onPress={onAgentPause}
                  accessibilityRole="button"
                  accessibilityLabel="Mettre en pause"
                >
                  <Ionicons name="pause" size={16} color={colors.textPrimary} />
                  <Text style={s.agentBtnSecondaryText}>Pause</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[s.agentBtn, s.agentBtnDanger]}
                onPress={onAgentStop}
                accessibilityRole="button"
                accessibilityLabel="Arrêter et reprendre la main"
              >
                <Ionicons name="hand-left" size={16} color={colors.textOnPrimary} />
                <Text style={s.agentBtnDangerText}>Reprendre la main</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      ) : null}

      {/* NO MIC HERE ANY MORE.
          This was a "Parler à Navi" button, and it was the second microphone on
          the Navigation tab — which is why the floating one used to vanish the
          moment you opened a page: `claimComposer` told it to hide so the two
          would not sit eight millimetres apart doing the same thing. The mic is
          the draggable orb now, on every screen including this one, so there is
          nothing to hide from and nothing to duplicate. */}

      {floating && awaitingUserAnswer ? renderCompactAnswer() : null}

      {micNotice ? (
        <Text style={s.micNotice} accessibilityLiveRegion="polite">
          {micNotice}
        </Text>
      ) : null}
    </>
  );

  if (!sheetExpanded) {
    // NOTHING TO SAY, NOTHING DRAWN.
    //
    // Collapsed and idle, this bar read « Parler à Navi » — an invitation to do
    // the one thing the floating orb is already there for, laid across the
    // bottom of the page the user is trying to read. It earns its place only
    // when it is carrying something: an agent running, a reply being written,
    // a question waiting, or the last thing Navi said.
    const hasSomethingToShow = agentActive || busy || needsAnswer || !!lastNavi;
    if (!hasSomethingToShow) return null;

    return (
      <>
        {renderVoiceChrome(true)}
        {/* The way back. A bar that slid off the right edge with nothing left
            behind would be a control the user has to remember exists, and the
            gesture to recover it would be undiscoverable — the opposite of what
            this app is for. The handle is a full touch target so it answers a
            tap as readily as a swipe: dragging it back is the nice gesture,
            tapping is the one that works with unsteady hands. */}
        {dockHidden ? (
          <TouchableOpacity
            style={[s.dockPeek, { bottom: floatingBottom }]}
            onPress={() => settleDock(false)}
            accessibilityRole="button"
            accessibilityLabel="Afficher la conversation avec Navi"
            accessibilityHint="Ou glissez vers la gauche"
            {...dockPan.panHandlers}
          >
            <Ionicons name="chevron-back" size={18} color={colors.textOnPrimary} />
          </TouchableOpacity>
        ) : null}
      </>
    );
  }

  return (
    <View
      style={[
        s.sheet,
        {
          bottom: keyboardHeight,
          // Keep the composer in the remaining viewport above the keyboard.
          // Smaller than before on purpose: at 45% the expanded transcript
          // covered close to half the page the user was trying to read.
          maxHeight: keyboardHeight > 0 ? '28%' : '34%',
        },
      ]}
    >
      {renderVoiceChrome(false)}

      <ScrollView
        ref={scrollRef}
        style={s.transcript}
        contentContainerStyle={s.transcriptContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        {messages.length === 0 ? (
          <Text style={s.empty}>
            Demandez-moi ce que vous voulez faire sur cette page.
          </Text>
        ) : (
          messages.map((message, i) => (
            <NaviMessageBubble
              key={i}
              message={message}
              compact
              agentLive={live}
              onConfirm={() => send('oui')}
              onReject={() => send('non')}
              onVoiceReadYes={handleVoiceReadYes}
              onVoiceReadNo={handleVoiceReadNo}
              onPickOption={(option) => send(option)}
              onOpenTask={onOpenTask}
              onMessageSelect={(text) => {
                setInput(text);
                if (!expanded && !needsAnswer) {
                  setExpanded(true);
                  setUserCollapsed(false);
                }
              }}
            />
          ))
        )}
      </ScrollView>

      {/* THE Q&A ENTRY POINT. The page-content pipeline
          (routers/chat.py::_page_context_prompt_block) has been able to
          answer "qu'est-ce qu'il y a sur cette page ?" since the previous
          pass, but nothing invited the question — the only hint was an
          empty-transcript message that stopped showing the moment any
          search produced a result, which is to say almost immediately.
          Gated on the same three things that make a question answerable
          right now: a real page to ask about, and the agent neither waiting
          on the user nor mid-action. Not gated on an empty transcript — that
          was exactly the condition that made this invisible in practice. */}
      {pageOpen && !needsAnswer && !busy && !agentIsLive(agentState) ? (
        <View style={s.qnaChips}>
          <NaviChip
            label="Qu'y a-t-il sur cette page ?"
            onPress={() => setInput("Qu'y a-t-il sur cette page ?")}
            accessibilityHint="Place cette question dans le message"
          />
          <NaviChip
            label="Résume cette page"
            onPress={() => setInput('Résume cette page')}
            accessibilityHint="Place cette question dans le message"
          />
        </View>
      ) : null}

      <View
        style={[
          s.composer,
          keyboardHeight > 0 ? { paddingBottom: 8 } : null,
        ]}
      >
        <TextInput
          style={s.input}
          value={input}
          onChangeText={setInput}
          onSubmitEditing={() => send(input)}
          placeholder={answeringAgent ? 'Répondre à Navi…' : 'Écrire à Navi…'}
          placeholderTextColor={colors.textMuted}
          returnKeyType="send"
          multiline
          onFocus={() => {
            setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
          }}
        />
        {showPaste ? (
          <TouchableOpacity
            style={[s.agentBtn, s.agentBtnSecondary, s.compactIconBtn]}
            onPress={pasteFromClipboard}
            accessibilityRole="button"
            accessibilityLabel="Coller"
          >
            <Ionicons name="clipboard-outline" size={18} color={colors.textPrimary} />
            <Text style={s.agentBtnSecondaryText}>Coller</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={[s.sendBtn, !canSend && s.sendBtnOff]}
          onPress={() => send(input)}
          disabled={!canSend}
          accessibilityRole="button"
          accessibilityLabel="Envoyer"
        >
          <Ionicons
            name="arrow-up"
            size={20}
            color={canSend ? colors.textOnPrimary : colors.textMuted}
          />
        </TouchableOpacity>
      </View>
    </View>
  );
}

function makeStyles(t) {
  const { colors: c, surfaces: sf, font, minTouchTarget: tap, fonts: f } = t;
  const naviType = buildNaviType(f);
  return StyleSheet.create({
    // Floats over a live web page, so it uses the design's strong glass and a
    // long purple shadow: it has to read as Navi rather than as part of the
    // site underneath it.
    // The sliver left when the bar is swiped away. Deliberately a real touch
    // target (`tap`) rather than the thin strip the visual would suggest — it is
    // the only way back, so it cannot be the hardest thing on screen to hit.
    dockPeek: {
      position: 'absolute',
      right: 0,
      width: Math.max(30, tap * 0.62),
      height: tap,
      backgroundColor: c.primary,
      borderTopLeftRadius: 16,
      borderBottomLeftRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    voiceBar: {
      position: 'absolute',
      left: 14,
      right: 14,
      backgroundColor: sf.glassStrong,
      borderRadius: 26,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassStrongBorder,
      paddingBottom: 12,
      shadowColor: sf.shadow,
      shadowOpacity: 0.4,
      shadowRadius: 22,
      shadowOffset: { width: 0, height: 12 },
      elevation: 8,
      zIndex: 25,
    },
    voiceChrome: {
      borderBottomWidth: StyleSheet.hairlineWidth * 2,
      borderBottomColor: sf.hairline,
      paddingBottom: 10,
    },
    voiceStatusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 8,
      minHeight: tap,
    },
    voiceStatusText: {
      flex: 1,
      fontFamily: f.bold,
      fontSize: font(13.5),
      color: c.textPrimary,
    },
    dragHandle: {
      alignSelf: 'center',
      width: 32,
      height: 3,
      borderRadius: 2,
      backgroundColor: sf.barIdle,
      marginTop: 8,
      marginBottom: 2,
    },
    bigMic: {
      marginHorizontal: 16,
      marginTop: 8,
      minHeight: Math.max(tap + 8, 56),
      borderRadius: NaviRadii.pill,
      backgroundColor: c.primary,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    bigMicCompact: {
      minHeight: Math.max(tap, 44),
      marginTop: 6,
    },
    bigMicActive: { backgroundColor: c.error },
    bigMicLabel: {
      color: c.textOnPrimary,
      fontFamily: f.bold,
      fontSize: font(15.5),
    },

    sheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      maxHeight: '45%',
      backgroundColor: sf.glassStrong,
      borderTopLeftRadius: 34,
      borderTopRightRadius: 34,
      borderTopWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassStrongBorder,
      shadowColor: sf.shadow,
      shadowOpacity: 0.4,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: -8 },
      elevation: 10,
      zIndex: 25,
    },
    progressTrack: {
      height: 3,
      marginHorizontal: 16,
      marginBottom: 6,
      borderRadius: 999,
      backgroundColor: sf.barIdle,
      overflow: 'hidden',
    },
    progressFill: { height: '100%', borderRadius: 999 },
    agentSteps: {
      ...naviType.eyebrow,
      color: c.accent,
    },
    agentActions: {
      flexDirection: 'row',
      flexWrap: 'nowrap',
      gap: 8,
      paddingHorizontal: 16,
      marginBottom: 4,
    },
    agentActionsTerminal: {
      marginBottom: 0,
      paddingHorizontal: 12,
    },
    agentBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: Math.min(tap, 40),
      paddingHorizontal: 15,
      borderRadius: NaviRadii.pill,
    },
    agentBtnPrimary: { backgroundColor: c.primary },
    agentBtnPrimaryText: {
      color: c.textOnPrimary,
      fontFamily: f.bold,
      fontSize: font(13),
    },
    agentBtnSecondary: {
      backgroundColor: sf.glassSoft,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassSoftBorder,
    },
    agentBtnSecondaryText: {
      color: c.textPrimary,
      fontFamily: f.semibold,
      fontSize: font(13),
    },
    agentBtnDanger: { backgroundColor: c.error },
    agentBtnDangerText: {
      color: c.textOnPrimary,
      fontFamily: f.bold,
      fontSize: font(13),
    },

    transcript: { flexGrow: 0 },
    transcriptContent: { paddingHorizontal: 16, paddingBottom: 8 },
    empty: {
      fontFamily: f.regular,
      fontSize: font(14),
      color: c.textMuted,
      paddingVertical: 16,
      textAlign: 'center',
    },

    qnaChips: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingHorizontal: 16,
      paddingBottom: 10,
    },

    composer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 9,
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: Platform.OS === 'ios' ? 28 : 12,
      borderTopWidth: StyleSheet.hairlineWidth * 2,
      borderTopColor: sf.hairline,
    },
    input: {
      flex: 1,
      minHeight: tap,
      maxHeight: 110,
      paddingHorizontal: 16,
      paddingTop: 11,
      paddingBottom: 11,
      borderRadius: 30,
      backgroundColor: sf.glassSoft,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassSoftBorder,
      color: c.textPrimary,
      fontFamily: f.medium,
      fontSize: font(14.5),
    },
    sendBtn: {
      width: tap,
      height: tap,
      borderRadius: tap / 2,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sendBtnOff: {
      backgroundColor: sf.glassSoft,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassSoftBorder,
    },
    micNotice: {
      paddingHorizontal: 16,
      paddingTop: 6,
      fontFamily: f.regular,
      fontSize: font(13),
      color: c.textMuted,
    },
    compactComposer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: 4,
    },
    compactInput: {
      flex: 1,
      minHeight: Math.min(tap, 40),
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 14,
      backgroundColor: c.surfaceAlt,
      color: c.textPrimary,
      fontSize: font(14),
    },
    compactIconBtn: {
      minHeight: Math.min(tap, 40),
      paddingHorizontal: 10,
    },
    compactSend: {
      width: Math.min(tap, 40),
      height: Math.min(tap, 40),
      borderRadius: 20,
    },
  });
}
