/**
 * NAVI — one message, rendered the same way wherever it appears.
 *
 * WHY THIS IS ITS OWN COMPONENT. `renderMsg` lived inside `NaviIntakeScreen` and
 * closed over that screen's styles, zoom, animation and callbacks. The chat dock
 * over the browser shows the same conversation, and a second copy of this markup
 * would drift — the tab would grow a button the dock never got, which is exactly
 * how a confirmation ends up unanswerable on the surface the user is looking at.
 *
 * WHAT IT ADDS OVER THE OLD INLINE VERSION. The old one tested
 * `webTask?.status === 'feasible'` and rendered a single "open" button. Anything
 * `needs_clarification` — which, before the risk tiering, was EVERY task —
 * rendered nothing at all, so Agent 5's question arrived with no way to answer
 * it but typing. Now:
 *
 *   needs_clarification + a site   "Oui, vas-y" / "Non, autre chose"
 *   proposed_options               a chip per option
 *   feasible                       "Ouvrir et faire pour toi"
 *   infeasible                     the message, and nothing to press
 *
 * WHY THE BUTTONS SEND TEXT INSTEAD OF ACTING. See `naviChatSession`: the
 * confirmation state lives on the server, in `Agent5.pending_confirmation`.
 * Calling `offerTask` directly would leave that state set, and the user's NEXT
 * real message would be eaten as the answer to a question already resolved.
 */

import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { NaviRadii } from '@/constants/naviDesignSystem';
import { markdownToPlainText } from '@/services/calculations/markdown';
import { isGroupedError } from '@/services/calculations/errorGrouping';
import naviVoice from './NaviVoice';
import NaviMarkdownText from './NaviMarkdownText';
import { useTranslate } from '@/hooks/useTranslate';
import NaviGroupedErrorBubble from './NaviGroupedErrorBubble';
import NaviResultSummary from './NaviResultSummary';
import SearchResultsCard from './SearchResultsCard';
import FilterPanel from './FilterPanel';
import { getNaviContextManager } from '@/services/NaviContextManager';
import {
  applyProductFilters,
} from '@/services/calculations/productFilters';
import { submitUserTurn } from '@/services/NaviBrowserConversation';

const BASE_BUBBLE_FONT = 15;
const BASE_BUBBLE_LINE = 22;

export default function NaviMessageBubble({
  message,
  zoom = 1,
  compact = false,
  onConfirm,
  onReject,
  onVoiceReadYes,
  onVoiceReadNo,
  onPickOption,
  onOpenTask,
  /** When true, hide re-admit — an agent is already driving the WebView. */
  agentLive = false,
  /** Callback when result summary actions are clicked */
  onResultAction,
  /** Callback to send message text back to input */
  onMessageSelect,
}) {
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors, gradients } = tokens;

  const isNavi = message.role === 'navi';
  // An empty Navi bubble is one that is still being written into.
  const t = useTranslate();
  const awaitingFirstToken = isNavi && !message.text;

  // A run of failures collapses into one bubble instead of a wall of them.
  //
  // THIS IS ONLY DECIDED HERE — it is rendered further down, after the hooks.
  // It used to return early on this line, above five hooks, so a message that
  // BECAME a grouped error (which is how they arrive: the group forms as the
  // retries fail) rendered fewer hooks than it had the render before, and React
  // tore the whole tree down with "Rendered fewer hooks than expected". Hooks
  // cannot sit behind a condition; the early return goes below them.
  const groupedError = isNavi && isGroupedError(message);

  const searchResults = message.searchResults || [];
  const hasSearchResults = searchResults.length > 0;
  const hasResultSummary = message.resultSummary && message.resultSummary.length > 0;
  const [showFilters, setShowFilters] = useState(false);
  const [localResults, setLocalResults] = useState(searchResults);

  useEffect(() => {
    setLocalResults(searchResults);
  }, [message.id, searchResults.length]);

  // Its own animation value. Sharing the screen's would tie the typing dots to
  // whatever else that value drives — in the chat tab, the mascot.
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!awaitingFirstToken) return undefined;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 500, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 500, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [awaitingFirstToken, pulse]);

  // Every hook above has run, so this return is safe: it changes what is drawn,
  // never how many hooks were called.
  if (groupedError) {
    return (
      <View style={[s.msgRow, s.naviRow]}>
        <NaviGroupedErrorBubble message={message} />
      </View>
    );
  }

  const task = message.webTask;
  const status = task?.status;
  const options = task?.proposed_options || [];

  // A confirmation is answerable whenever Agent 5 asked for one. Without a
  // site, the buttons still resolve yes/no — the server carries pending state.
  const showConfirm = status === 'needs_clarification' && !task?.stale;
  const confirmSiteLabel = task?.target_site || 'cette action';
  const showVoiceRead = isNavi && message.voiceReadPrompt && message.voiceReadText;
  const showSpeakButton =
    isNavi && !awaitingFirstToken && !message.hideSpeakButton && !message.voiceReadPrompt;

  // Who is speaking is carried by two channels the design gives for free —
  // which side the bubble sits on, and whether it is frosted glass or the brand
  // gradient — so there is no avatar or "Navi" caption to read past on every
  // single turn.
  const Bubble = isNavi ? View : LinearGradient;
  const bubbleProps = isNavi
    ? { style: [s.bubble, s.naviBubble, compact && s.bubbleCompact] }
    : {
        colors: gradients.action,
        locations: gradients.actionLocations,
        start: { x: 0, y: 0 },
        end: { x: 1, y: 1 },
        style: [s.bubble, s.userBubble, compact && s.bubbleCompact],
      };

  return (
    <View style={[s.msgRow, isNavi ? s.naviRow : s.userRow]}>
      {/* The touch target wraps the bubble rather than replacing it: the fill is
          what says who is speaking (glass or gradient), and a TouchableOpacity
          cannot be a LinearGradient. The width cap lives here so the bubble
          inside still measures against the row, not against its own wrapper. */}
      <TouchableOpacity
        style={isNavi ? s.naviTouch : s.userTouch}
        activeOpacity={0.9}
        onLongPress={async () => {
          if (message.text) {
            try {
              const clip = require('expo-clipboard');
              if (clip?.setStringAsync) await clip.setStringAsync(message.text);
            } catch {
              try {
                const { Clipboard } = require('react-native');
                if (Clipboard?.setString) Clipboard.setString(message.text);
              } catch {}
            }
          }
        }}
        onPress={() => {
          if (!isNavi && onMessageSelect && message.text) {
            onMessageSelect(message.text);
          }
        }}
        delayLongPress={400}
      >
        <Bubble {...bubbleProps}>
        {message.image && (
          <Image source={{ uri: message.image }} style={s.msgImage} resizeMode="cover" />
        )}

        {awaitingFirstToken ? (
          <View style={s.dots} accessibilityLabel="Navi écrit une réponse">
            {[0, 1, 2].map((d) => (
              <Animated.View
                key={d}
                style={[
                  s.dot,
                  {
                    opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }),
                    transform: [
                      { scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.2] }) },
                    ],
                  },
                ]}
              />
            ))}
          </View>
        ) : (
          // MARKDOWN, NOT A STRING. The chat model answers with headings, bold
          // and bullets; a plain <Text> showed every marker as a character. The
          // colours are resolved here rather than inside the renderer because
          // the same reply is drawn on two backgrounds — Navi's surface bubble
          // and the user's primary-coloured one — and `textPrimary` is legible
          // on only one of them.
          <NaviMarkdownText
            text={message.text}
            fontSize={BASE_BUBBLE_FONT * zoom}
            lineHeight={BASE_BUBBLE_LINE * zoom}
            color={isNavi ? colors.textPrimary : colors.textOnPrimary}
            accentColor={isNavi ? colors.accent : colors.textOnPrimary}
            mutedColor={isNavi ? colors.textMuted : colors.textOnPrimary}
            codeBackground={isNavi ? colors.surfaceAlt : colors.overlay}
            // The whole bubble as one announcement, so a screen reader does not
            // read a three-item list as six unrelated fragments. The renderer
            // declines to collapse a reply that contains links, because doing so
            // would put them out of reach — see `hasLinks` there.
            accessibilityLabel={markdownToPlainText(message.text)}
          />
        )}

        {/* An answer the user stopped part-way. Without this the transcript
            shows a sentence that simply stops, which reads as Navi failing
            mid-thought rather than as the user's own decision — and on a later
            scroll back there is nothing to say which of the two it was. */}
        {message.interrupted ? (
          <View style={s.interruptedRow}>
            <Ionicons name="stop-circle-outline" size={13} color={colors.textMuted} />
            <Text style={s.interruptedText}>{t('chat.interrupted')}</Text>
          </View>
        ) : null}

        {showSpeakButton && (
          <TouchableOpacity
            style={[s.speakBtn, { minHeight: tokens.minTouchTarget / 1.5 }]}
            onPress={() => naviVoice.chatResponse(message.text)}
            accessibilityRole="button"
            accessibilityLabel="Lire la réponse à voix haute"
          >
            <Ionicons name="volume-medium" size={15} color={colors.accent} />
            <Text style={s.speakBtnText}>Lis-le moi</Text>
          </TouchableOpacity>
        )}

        {showVoiceRead && (
          <View style={s.confirmRow}>
            <TouchableOpacity
              style={[s.confirmBtn, s.confirmYes, { minHeight: tokens.minTouchTarget }]}
              onPress={() => onVoiceReadYes?.(message.voiceReadText, message)}
              accessibilityRole="button"
              accessibilityLabel="Oui, lire à voix haute"
            >
              <Ionicons name="volume-high" size={18} color={colors.textOnPrimary} />
              <Text style={s.confirmYesText}>Oui</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[s.confirmBtn, s.confirmNo, { minHeight: tokens.minTouchTarget }]}
              onPress={() => onVoiceReadNo?.(message)}
              accessibilityRole="button"
              accessibilityLabel="Non, ne pas lire"
            >
              <Ionicons name="close" size={18} color={colors.textPrimary} />
              <Text style={s.confirmNoText}>Non</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Agent 5 asked something. Two buttons beat typing "oui" — especially
            for the motor-impaired and low-vision users this app is built for. */}
        {isNavi && showConfirm && (
          <View style={s.confirmRow}>
            <TouchableOpacity
              style={[s.confirmBtn, s.confirmYes, { minHeight: tokens.minTouchTarget }]}
              onPress={() => onConfirm?.(task)}
              accessibilityRole="button"
              accessibilityLabel="Oui, vas-y"
              accessibilityHint={`Confirme que Navi peut continuer : ${confirmSiteLabel}`}
            >
              <Ionicons name="checkmark" size={18} color={colors.textOnPrimary} />
              <Text style={s.confirmYesText}>Oui, vas-y</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[s.confirmBtn, s.confirmNo, { minHeight: tokens.minTouchTarget }]}
              onPress={() => onReject?.(task)}
              accessibilityRole="button"
              accessibilityLabel="Non, autre chose"
              accessibilityHint="Demande à Navi de proposer autre chose"
            >
              {/* Was `colors.text`, a key that does not exist on the palette —
                  the icon rendered with no colour at all. */}
              <Ionicons name="close" size={18} color={colors.textPrimary} />
              <Text style={s.confirmNoText}>Non, autre chose</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Agent 5's own suggestions, tappable rather than transcribable. */}
        {isNavi && options.length > 0 && (
          <View style={s.optionsRow}>
            {options.map((option, i) => (
              <TouchableOpacity
                key={`${option}-${i}`}
                style={[s.optionChip, { minHeight: tokens.minTouchTarget }]}
                onPress={() => onPickOption?.(option, task)}
                accessibilityRole="button"
                accessibilityLabel={option}
              >
                <Text style={s.optionChipText}>{option}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Only when the task has not been started and no agent is live.
            Otherwise the button fights the running session ("2 chats" look). */}
        {isNavi && status === 'feasible' && !task?.started && !agentLive && (
          <TouchableOpacity
            style={[s.webTaskBtn, { minHeight: tokens.minTouchTarget }]}
            onPress={() => onOpenTask?.(task)}
            accessibilityRole="button"
            accessibilityLabel="Ouvrir et essayer pour toi"
            accessibilityHint={`Ouvre ${task.target_site} et laisse Navi essayer d’avancer pour vous`}
          >
            <Ionicons name="compass-outline" size={18} color={colors.textOnPrimary} />
            <Text style={s.webTaskBtnText}>Ouvrir et essayer pour toi</Text>
          </TouchableOpacity>
        )}
        {isNavi && status === 'feasible' && task?.started && agentLive && (
          <Text style={s.webTaskStartedHint} accessibilityLiveRegion="polite">
            Navi s’en occupe…
          </Text>
        )}

        {isNavi && hasSearchResults && (
          <>
            <SearchResultsCard
              results={localResults}
              onFilter={() => setShowFilters(true)}
              onProductSelect={(product) => {
                const target = product.link || product.name;
                if (target) submitUserTurn(`Ouvre ${target}`);
              }}
            />
            <FilterPanel
              visible={showFilters}
              onClose={() => setShowFilters(false)}
              availableFilters={getNaviContextManager().getAvailableFilters()}
              resultCount={localResults.length}
              onApply={(filters) => {
                const command = {
                  filters: {
                    maxPrice: filters.maxPrice,
                    minRating: filters.minRating,
                    brands: filters.brands,
                  },
                  sort: filters.sort,
                };
                const filtered = applyProductFilters(
                  getNaviContextManager().getLastResults().length
                    ? getNaviContextManager().getLastResults()
                    : searchResults,
                  command
                );
                getNaviContextManager().updateAfterFilter(filters, filtered);
                setLocalResults(filtered);
                onResultAction?.('filter_applied', { filters, filtered });
              }}
            />
          </>
        )}

        {isNavi && !hasSearchResults && hasResultSummary && (
          <View style={s.resultSummaryWrap}>
            <NaviResultSummary
              results={message.resultSummary}
              taskDescription={message.resultTask || ''}
              site={message.resultSite || ''}
              onAction={(actionId) => onResultAction?.(actionId)}
            />
          </View>
        )}
        </Bubble>
      </TouchableOpacity>
    </View>
  );
}

/**
 * The design's bubble geometry, exactly: 26pt on three corners and 8pt on the
 * one nearest its speaker, so the tail points without needing a drawn tail.
 * Navi's side is frosted glass over the ambient ground; the user's is the brand
 * gradient. Those two fills — plus which edge the bubble hugs — are what say who
 * is talking, which is why the avatar and the "Navi" caption are gone.
 */
function makeStyles(t) {
  const { colors: c, surfaces: sf, font, fonts: f } = t;
  return StyleSheet.create({
    msgRow: { flexDirection: 'row', marginBottom: 12 },
    naviRow: { justifyContent: 'flex-start' },
    userRow: { justifyContent: 'flex-end' },
    bubble: {
      paddingHorizontal: 17,
      paddingVertical: 15,
      borderRadius: 26,
    },
    bubbleCompact: { paddingHorizontal: 14, paddingVertical: 12, borderRadius: 20 },

    // The width caps sit on the touch wrapper, not on the bubble: nested against
    // its own wrapper a second percentage would compound (88% of 88%) and quietly
    // narrow every bubble in the thread.
    naviTouch: { maxWidth: '88%' },
    userTouch: { maxWidth: '82%' },

    naviBubble: {
      borderBottomLeftRadius: 8,
      backgroundColor: sf.glass,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassBorder,
      shadowColor: sf.shadow,
      shadowOpacity: 0.16,
      shadowRadius: 19,
      shadowOffset: { width: 0, height: 10 },
      elevation: 2,
    },
    userBubble: {
      borderBottomRightRadius: 8,
      shadowColor: sf.shadow,
      shadowOpacity: 0.4,
      shadowRadius: 17,
      shadowOffset: { width: 0, height: 10 },
      elevation: 4,
    },
    resultSummaryWrap: { marginTop: 10, marginHorizontal: -8 },

    // `bubbleText` / `naviText` / `userText` are gone with the plain <Text>:
    // NaviMarkdownText is handed the composed size and the resolved colour
    // directly, because it needs both per block rather than once per bubble.
    msgImage: { width: 180, height: 130, borderRadius: NaviRadii.md, marginBottom: 10 },
    dots: { flexDirection: 'row', gap: 5, paddingVertical: 5 },
    dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: c.accent },

    speakBtn: {
      alignSelf: 'flex-start',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 10,
      paddingHorizontal: 13,
      paddingVertical: 7,
      borderRadius: NaviRadii.pill,
      backgroundColor: sf.glassSoft,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassSoftBorder,
    },
    speakBtnText: { fontFamily: f.bold, fontSize: font(12), color: c.accent },
    interruptedRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginTop: 6,
    },
    interruptedText: {
      fontFamily: f.regular,
      fontSize: font(11.5),
      color: c.textMuted,
      fontStyle: 'italic',
    },

    confirmRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
    confirmBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 16,
      borderRadius: NaviRadii.pill,
    },
    confirmYes: { backgroundColor: c.primary },
    confirmYesText: { fontFamily: f.bold, color: c.textOnPrimary, fontSize: font(14) },
    confirmNo: {
      backgroundColor: sf.glassSoft,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassSoftBorder,
    },
    confirmNoText: { fontFamily: f.semibold, color: c.textPrimary, fontSize: font(14) },

    optionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
    optionChip: {
      justifyContent: 'center',
      paddingHorizontal: 15,
      borderRadius: NaviRadii.pill,
      backgroundColor: sf.glassSoft,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassSoftBorder,
    },
    optionChipText: { fontFamily: f.semibold, color: c.textPrimary, fontSize: font(13.5) },

    webTaskBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      marginTop: 12,
      paddingHorizontal: 16,
      borderRadius: NaviRadii.pill,
      backgroundColor: c.primary,
    },
    webTaskBtnText: { fontFamily: f.bold, color: c.textOnPrimary, fontSize: font(14) },
    webTaskStartedHint: {
      marginTop: 10,
      fontFamily: f.bold,
      fontSize: font(13),
      color: c.accent,
    },
  });
}
