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
  Dimensions,
  Keyboard,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { STATUS_COPY, toneColor } from '@/constants/naviAgentStatus';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import {
  isAgentAwaitingUser,
  routeFor,
  submitUserTurn,
} from '@/services/NaviBrowserConversation';
import { claimComposer } from '@/services/naviComposerPresence';
import { terminalActions } from '@/services/calculations/actionNarration';
import { getMessages, isSending, subscribeMessages } from '@/services/naviChatSession';
import NaviActionNarration from './NaviActionNarration';
import NaviMessageBubble from './NaviMessageBubble';
import naviVoice from './NaviVoice';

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
}) {
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors } = tokens;

  const [expanded, setExpanded] = useState(false);
  // Chevron always wins: even when an answer is required, the user can collapse
  // the sheet to see the page. Cleared when a *new* awaiting-answer event arrives.
  const [userCollapsed, setUserCollapsed] = useState(false);
  const [messages, setMessages] = useState(getMessages);
  const [busy, setBusy] = useState(isSending);
  const [input, setInput] = useState('');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  // The screen/window gap with NO keyboard up — status and navigation bars.
  // Captured once at mount so the measurement above compares like with like.
  const baseChromeRef = useRef(
    Math.max(0, Dimensions.get('screen').height - Dimensions.get('window').height)
  );
  const [listening, setListening] = useState(false);
  const [micNotice, setMicNotice] = useState(null);
  const scrollRef = useRef(null);
  const prevNeedsAnswer = useRef(false);

  const agentActive = agentIsActive(agentState);
  const live = agentIsLive(agentState);

  // THE KEYBOARD, MEASURED BY OVERLAP (not height − chrome guess).
  //
  // The sheet is absolutely positioned, so KeyboardAvoidingView cannot lift it.
  // `endCoordinates.screenY` is where the keyboard meets the screen; anything
  // of our window below that line is covered. That stays correct with
  // edge-to-edge, adjustResize, and the in-between Android 15 behaviour —
  // the old (screen − window − baseChrome) subtraction often under-counted and
  // left the composer under the keyboard.
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const onShow = Keyboard.addListener(showEvent, (e) => {
      const { height: windowH } = Dimensions.get('window');
      const keyboardTop = e.endCoordinates?.screenY;
      let overlap = 0;
      if (typeof keyboardTop === 'number' && Number.isFinite(keyboardTop)) {
        overlap = Math.max(0, Math.round(windowH - keyboardTop));
      } else {
        // Fallback when screenY is missing (rare): compensate only what resize
        // did not already absorb.
        const keyboard = e.endCoordinates?.height || 0;
        const { height: screenH } = Dimensions.get('screen');
        const alreadyHandled = Math.max(0, screenH - windowH - baseChromeRef.current);
        overlap = Math.max(0, keyboard - alreadyHandled);
      }
      setKeyboardHeight(overlap);
    });

    const onHide = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, []);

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
      naviVoice.stopDictation();
      setListening(false);
      return;
    }
    setMicNotice(null);
    setListening(true);
    // Prefer speakThenListen timing (grace + silence-after-speech + quiet retry).
    setListening(true);
    const heard = await naviVoice.speakThenListen({
      say: '',
      retries: 0,
      quietEmptyRetries: 1,
      onPartial: setInput,
      emptyPrompt: '',
    });
    setListening(false);
    const trimmed = String(heard.text || '').trim();
    if (!trimmed) {
      setMicNotice('Je n’ai rien entendu — réessaie.');
      return;
    }
    setInput(trimmed);
    send(trimmed, { interactionMode: 'voice' });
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
  useEffect(() => claimComposer(), []);

  // A bar, not just a number. Watching 3/6 climb tells the user nothing about
  // whether the agent is working or stuck; a bar that moves alongside a sentence
  // saying what it is doing does. Spring rather than linear so a step lands with
  // a visible motion instead of a jump.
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
      : lastNavi?.text || 'Parler à Navi';

  const meta = agentActive
    ? isHandoff
      ? STATUS_COPY.awaiting_handoff || STATUS_COPY.awaiting_user
      : STATUS_COPY[agentState.status] || STATUS_COPY.running
    : null;
  const statusColor = meta ? toneColor(meta.tone, colors) : colors.primary;
  const showStepCounter =
    agentActive &&
    (agentState.status === 'running' || agentState.status === 'paused') &&
    typeof agentState.steps === 'number' &&
    agentState.stepBudget;

  const pendingQuestion = agentState?.question || agentState?.message || '';
  const showBinaryChips =
    awaitingUserAnswer && isBinaryAgentAsk(pendingQuestion);
  const showPaste =
    awaitingUserAnswer && isFieldFillAsk(pendingQuestion);

  const pasteFromClipboard = useCallback(async () => {
    const text = String((await readClipboardText()) || '').trim();
    if (text) setInput(text);
  }, []);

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
      <TouchableOpacity
        style={[s.sendBtn, !canSend && s.sendBtnOff, s.compactSend]}
        onPress={() => send(input)}
        disabled={!canSend}
        accessibilityRole="button"
        accessibilityLabel="Envoyer"
      >
        <Ionicons
          name="arrow-up"
          size={18}
          color={canSend ? colors.textOnPrimary : colors.textMuted}
        />
      </TouchableOpacity>
    </View>
  );

  // Above the tab bar when the keyboard is down; flush above the keyboard when up.
  const floatingBottom =
    keyboardHeight > 0 ? keyboardHeight : Platform.OS === 'ios' ? 88 : 68;

  const renderVoiceChrome = (floating) => (
    <View
      style={floating ? [s.voiceBar, { bottom: floatingBottom }] : s.voiceChrome}
    >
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
          numberOfLines={awaitingUserAnswer || isHandoff ? 3 : 1}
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
        <View style={s.agentActions}>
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

      {/* Mic stays available; keep it compact when the agent is mid-run so the
          page stays the main surface. */}
      <TouchableOpacity
        style={[
          s.bigMic,
          listening && s.bigMicActive,
          agentActive && live && !awaitingUserAnswer && s.bigMicCompact,
        ]}
        onPress={toggleMic}
        accessibilityRole="button"
        accessibilityLabel={listening ? 'Arrêter d’écouter' : 'Parler à Navi'}
        accessibilityState={{ busy: listening }}
      >
        <Ionicons
          name={listening ? 'radio-outline' : 'mic'}
          size={agentActive && live && !awaitingUserAnswer ? 22 : 28}
          color={colors.textOnPrimary}
        />
        {!(agentActive && live && !awaitingUserAnswer) ? (
          <Text style={s.bigMicLabel}>{listening ? 'J’écoute…' : 'Parler à Navi'}</Text>
        ) : null}
      </TouchableOpacity>

      {floating && awaitingUserAnswer ? renderCompactAnswer() : null}

      {micNotice ? (
        <Text style={s.micNotice} accessibilityLiveRegion="polite">
          {micNotice}
        </Text>
      ) : null}
    </View>
  );

  if (!sheetExpanded) {
    return renderVoiceChrome(true);
  }

  return (
    <View
      style={[
        s.sheet,
        {
          bottom: keyboardHeight,
          // Keep the composer in the remaining viewport above the keyboard.
          maxHeight: keyboardHeight > 0 ? '38%' : '45%',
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
  const { colors: c, font, minTouchTarget: tap } = t;
  return StyleSheet.create({
    voiceBar: {
      position: 'absolute',
      left: 12,
      right: 12,
      backgroundColor: c.surface,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.cardBorder,
      paddingBottom: 12,
      shadowColor: '#000',
      shadowOpacity: 0.15,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 8,
      zIndex: 25,
    },
    voiceChrome: {
      borderBottomWidth: 1,
      borderBottomColor: c.cardBorder,
      paddingBottom: 10,
    },
    voiceStatusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 8,
      minHeight: tap,
    },
    voiceStatusText: { flex: 1, fontSize: font(14), color: c.textPrimary, fontWeight: '600' },
    dragHandle: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: c.cardBorder,
      marginTop: 8,
      marginBottom: 2,
    },
    bigMic: {
      marginHorizontal: 14,
      marginTop: 8,
      minHeight: Math.max(tap + 8, 56),
      borderRadius: 16,
      backgroundColor: c.primary,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
    },
    bigMicCompact: {
      minHeight: Math.max(tap, 44),
      marginTop: 6,
      borderRadius: 14,
    },
    bigMicActive: { backgroundColor: c.error },
    bigMicLabel: {
      color: c.textOnPrimary,
      fontWeight: '700',
      fontSize: font(16),
    },

    sheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      maxHeight: '45%',
      backgroundColor: c.surface,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderTopWidth: 1,
      borderColor: c.cardBorder,
      shadowColor: '#000',
      shadowOpacity: 0.18,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: -4 },
      elevation: 10,
      zIndex: 25,
    },
    progressTrack: {
      height: 3,
      marginHorizontal: 14,
      marginBottom: 6,
      borderRadius: 2,
      backgroundColor: c.surfaceAlt,
      overflow: 'hidden',
    },
    progressFill: { height: '100%', borderRadius: 2 },
    agentSteps: {
      fontSize: font(12),
      color: c.textMuted,
      fontWeight: '600',
    },
    agentActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingHorizontal: 14,
      marginBottom: 4,
    },
    agentBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: Math.min(tap, 40),
      paddingHorizontal: 12,
      borderRadius: 12,
    },
    agentBtnPrimary: { backgroundColor: c.primary },
    agentBtnPrimaryText: {
      color: c.textOnPrimary,
      fontWeight: '700',
      fontSize: font(13),
    },
    agentBtnSecondary: { backgroundColor: c.surfaceAlt },
    agentBtnSecondaryText: {
      color: c.textPrimary,
      fontWeight: '600',
      fontSize: font(13),
    },
    agentBtnDanger: { backgroundColor: c.error },
    agentBtnDangerText: {
      color: c.textOnPrimary,
      fontWeight: '700',
      fontSize: font(13),
    },

    transcript: { flexGrow: 0 },
    transcriptContent: { paddingHorizontal: 14, paddingBottom: 8 },
    empty: {
      fontSize: font(14),
      color: c.textMuted,
      paddingVertical: 16,
      textAlign: 'center',
    },

    composer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: Platform.OS === 'ios' ? 28 : 12,
      borderTopWidth: 1,
      borderTopColor: c.cardBorder,
    },
    input: {
      flex: 1,
      minHeight: tap,
      maxHeight: 160,
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 10,
      borderRadius: 20,
      backgroundColor: c.surfaceAlt,
      color: c.textPrimary,
      fontSize: font(15),
    },
    sendBtn: {
      width: tap,
      height: tap,
      borderRadius: tap / 2,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sendBtnOff: { backgroundColor: c.surfaceAlt },
    micNotice: {
      paddingHorizontal: 14,
      paddingTop: 6,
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
