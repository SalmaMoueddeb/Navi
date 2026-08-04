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
import { getMessages, isSending, subscribeMessages } from '@/services/naviChatSession';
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
  const [messages, setMessages] = useState(getMessages);
  const [busy, setBusy] = useState(isSending);
  const [input, setInput] = useState('');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [listening, setListening] = useState(false);
  const [micNotice, setMicNotice] = useState(null);
  const scrollRef = useRef(null);

  const agentActive = agentIsActive(agentState);
  const live = agentIsLive(agentState);

  // The sheet is absolutely positioned at bottom:0, which a KeyboardAvoidingView
  // cannot lift — and BrowserScreen's browsing branch has no KAV to inherit, so
  // adding one here would also mean adding one to a tree built without it.
  // Tracking the keyboard and offsetting `bottom` keeps the fix inside the dock.
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = Keyboard.addListener(showEvent, (e) =>
      setKeyboardHeight(e.endCoordinates?.height || 0)
    );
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
    if (listening) {
      naviVoice.stopDictation();
      return;
    }
    setMicNotice(null);
    setListening(true);
    const started = await naviVoice.startDictation({
      onPartial: setInput,
      onFinal: (text) => {
        setListening(false);
        const trimmed = (text || '').trim();
        if (!trimmed) {
          setMicNotice('Je n’ai rien entendu.');
          return;
        }
        setInput(trimmed);
        send(trimmed, { interactionMode: 'voice' });
      },
      onError: (code) => {
        setListening(false);
        setMicNotice(
          code === 'unavailable'
            ? 'La dictée demande une version installée de l’app.'
            : code === 'permission_denied'
              ? 'Navi a besoin du micro.'
              : 'Je n’ai pas réussi à écouter.'
        );
      },
    });
    if (!started) setListening(false);
  }, [listening, send]);

  // A dictation left running when the dock unmounts would keep the microphone
  // open behind a screen the user has navigated away from.
  useEffect(() => () => naviVoice.cancelDictation(), []);

  const lastNavi = [...messages].reverse().find((m) => m.role === 'navi' && m.text);

  // Where the next turn would go. Recomputed each render rather than held in
  // state: the agent parks and unparks on its own schedule, and a cached answer
  // would leave the composer labelled for a question already answered.
  const answeringAgent = routeFor() === 'agent';
  const canSend = !!input.trim() && (!busy || answeringAgent);

  // A pending confirmation must never be hidden behind a collapsed pill: the
  // agent is waiting on an answer the user cannot see they were asked for. The
  // same is true of the browser agent's own questions — and while any agent
  // status is non-idle, collapsing would bring back the "two chats" pill.
  const awaitingAnswer =
    messages.some((m) => m.webTask?.status === 'needs_clarification' && m.webTask?.target_site) ||
    isAgentAwaitingUser();
  const isOpen = expanded || awaitingAnswer || agentActive;

  // While this composer is up it owns voice input, and the global floating mic
  // hides. Two identical microphones a centimetre apart, with nothing saying
  // which is which, is a worse choice to offer than one.
  useEffect(() => {
    if (!isOpen) return undefined;
    return claimComposer();
  }, [isOpen]);

  // While the agent is live, never show the collapsed pill (it stacked with the
  // old status card). Open the sheet instead.
  if (!isOpen) {
    return (
      <TouchableOpacity
        style={s.pill}
        onPress={() => setExpanded(true)}
        accessibilityRole="button"
        accessibilityLabel="Ouvrir la conversation avec Navi"
        accessibilityHint={lastNavi ? `Dernier message : ${lastNavi.text}` : undefined}
      >
        <Ionicons name="chatbubble-ellipses" size={20} color={colors.primary} />
        <Text style={s.pillText} numberOfLines={1}>
          {busy ? 'Navi écrit…' : lastNavi?.text || 'Parler à Navi'}
        </Text>
        <Ionicons name="chevron-up" size={18} color={colors.textMuted} />
      </TouchableOpacity>
    );
  }

  const meta = agentActive
    ? STATUS_COPY[agentState.status] || STATUS_COPY.running
    : null;
  const statusColor = meta ? toneColor(meta.tone, colors) : colors.primary;
  const awaitingUserAnswer = !!agentState?.awaitingUser;
  const isTerminal = agentActive && !live;

  return (
    <View style={[s.sheet, { bottom: keyboardHeight }]}>
      {agentActive && meta ? (
        <View
          style={s.agentStatus}
          accessibilityRole="summary"
          accessibilityLiveRegion="polite"
        >
          <View style={s.agentStatusHeader}>
            <Ionicons name={meta.icon} size={18} color={statusColor} />
            <Text style={[s.agentStatusTitle, { color: statusColor }]}>{meta.title}</Text>
            {typeof agentState.steps === 'number' && agentState.stepBudget ? (
              <Text style={s.agentSteps}>
                {agentState.steps}/{agentState.stepBudget}
              </Text>
            ) : null}
            {!live && !awaitingAnswer ? (
              <TouchableOpacity
                onPress={() => {
                  onAgentDismiss?.();
                  setExpanded(false);
                }}
                style={s.collapse}
                accessibilityRole="button"
                accessibilityLabel="Fermer le statut"
              >
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>
          <Text style={s.agentMessage} numberOfLines={2}>
            {agentState.message || 'Navi prépare la prochaine étape…'}
          </Text>
          {agentState.task?.targetSite ? (
            <Text style={s.agentSite} numberOfLines={1}>
              {agentState.task.targetSite}
            </Text>
          ) : null}
          <View style={s.agentActions}>
            {awaitingUserAnswer ? (
              <TouchableOpacity
                style={[s.agentBtn, s.agentBtnSecondary]}
                onPress={onAgentStop}
                accessibilityRole="button"
                accessibilityLabel="Continuer moi-même"
              >
                <Ionicons name="hand-left" size={16} color={colors.textPrimary} />
                <Text style={s.agentBtnSecondaryText}>Continuer moi-même</Text>
              </TouchableOpacity>
            ) : live ? (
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
            ) : isTerminal ? (
              <TouchableOpacity
                style={[s.agentBtn, s.agentBtnSecondary]}
                onPress={() => {
                  onAgentDismiss?.();
                  setExpanded(false);
                }}
                accessibilityRole="button"
                accessibilityLabel={
                  agentState.status === 'awaiting_user' ? 'Continuer moi-même' : 'Fermer'
                }
              >
                <Text style={s.agentBtnSecondaryText}>
                  {agentState.status === 'awaiting_user' ? 'Continuer moi-même' : 'Fermer'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : (
        <View style={s.header}>
          <Ionicons name="chatbubble-ellipses" size={18} color={colors.primary} />
          <Text style={s.headerTitle}>Navi</Text>
          <TouchableOpacity
            onPress={() => setExpanded(false)}
            style={s.collapse}
            accessibilityRole="button"
            accessibilityLabel="Réduire la conversation"
          >
            <Ionicons name="chevron-down" size={22} color={colors.textMuted} />
          </TouchableOpacity>
        </View>
      )}

      <ScrollView
        ref={scrollRef}
        style={s.transcript}
        contentContainerStyle={s.transcriptContent}
        keyboardShouldPersistTaps="handled"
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
            />
          ))
        )}
      </ScrollView>

      {micNotice ? (
        <Text style={s.micNotice} accessibilityLiveRegion="polite">
          {micNotice}
        </Text>
      ) : null}

      <View style={s.composer}>
        {/* Dictation. First in the row because on this screen it is the primary
            way in — the user is looking at a page, not at a keyboard. */}
        <TouchableOpacity
          style={[s.micBtn, listening && s.micBtnActive]}
          onPress={toggleMic}
          accessibilityRole="button"
          accessibilityLabel={listening ? 'Terminer la dictée' : 'Parler à Navi'}
          accessibilityState={{ busy: listening }}
        >
          <Ionicons
            name={listening ? 'radio-outline' : 'mic'}
            size={20}
            color={listening ? colors.textOnPrimary : colors.primary}
          />
        </TouchableOpacity>

        <TextInput
          style={s.input}
          value={input}
          onChangeText={setInput}
          onSubmitEditing={() => send(input)}
          // The label says which conversation this turn joins. "Répondre" while
          // the agent is waiting is the difference between the user answering
          // the question and the user starting something else.
          placeholder={answeringAgent ? 'Répondre à Navi…' : 'Écrire à Navi…'}
          placeholderTextColor={colors.textMuted}
          returnKeyType="send"
          multiline
        />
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
    pill: {
      position: 'absolute',
      left: 12,
      right: 12,
      bottom: Platform.OS === 'ios' ? 88 : 68,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: tap,
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.cardBorder,
      shadowColor: '#000',
      shadowOpacity: 0.15,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 6,
      zIndex: 25,
    },
    pillText: { flex: 1, fontSize: font(14), color: c.textPrimary },

    sheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      // Tall enough to hold a real exchange, short enough that the page the
      // agent is acting on stays visible above it — watching it work is the
      // point of the dock existing.
      maxHeight: '55%',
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
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 6,
    },
    headerTitle: { flex: 1, fontSize: font(15), fontWeight: '700', color: c.textPrimary },
    collapse: { minWidth: tap, minHeight: tap, alignItems: 'center', justifyContent: 'center' },

    agentStatus: {
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 8,
      borderBottomWidth: 1,
      borderBottomColor: c.cardBorder,
    },
    agentStatusHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 4,
    },
    agentStatusTitle: { flex: 1, fontSize: font(15), fontWeight: '700' },
    agentSteps: {
      fontSize: font(12),
      color: c.textMuted,
      fontWeight: '600',
    },
    agentMessage: {
      fontSize: font(13),
      lineHeight: font(18),
      color: c.textSecondary,
      marginBottom: 2,
    },
    agentSite: {
      fontSize: font(11),
      color: c.textMuted,
      marginBottom: 6,
    },
    agentActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 4,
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
      maxHeight: 110,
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

    micBtn: {
      width: tap,
      height: tap,
      borderRadius: tap / 2,
      backgroundColor: c.surfaceAlt,
      borderWidth: 1,
      borderColor: c.cardBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // Recording is signalled by the icon changing shape as well as the fill, so
    // the state does not rest on colour alone.
    micBtnActive: { backgroundColor: c.error, borderColor: c.error },
    micNotice: {
      paddingHorizontal: 14,
      paddingBottom: 4,
      fontSize: font(13),
      color: c.textMuted,
    },
  });
}
