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
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { markdownToPlainText } from '@/services/calculations/markdown';
import { isGroupedError } from '@/services/calculations/errorGrouping';
import naviVoice from './NaviVoice';
import NaviMarkdownText from './NaviMarkdownText';
import { NaviMini } from './NaviMascot';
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
  const { colors } = tokens;

  const isNavi = message.role === 'navi';
  // An empty Navi bubble is one that is still being written into.
  const awaitingFirstToken = isNavi && !message.text;

  // Check if this is a grouped error
  if (isNavi && isGroupedError(message)) {
    return (
      <View style={[s.msgRow, s.naviRow]}>
        {!compact && <NaviMini size={30} style={s.miniWrap} />}
        <NaviGroupedErrorBubble message={message} />
      </View>
    );
  }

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

  const task = message.webTask;
  const status = task?.status;
  const options = task?.proposed_options || [];

  // A confirmation is only answerable when there is something concrete to say
  // yes to. Without a site, "Oui, vas-y" would confirm nothing.
  const showConfirm = status === 'needs_clarification' && !!task?.target_site;

  return (
    <View style={[s.msgRow, isNavi ? s.naviRow : s.userRow]}>
      {isNavi && !compact && <NaviMini size={30} style={s.miniWrap} />}
      <TouchableOpacity 
        style={[s.bubble, isNavi ? s.naviBubble : s.userBubble]}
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
        {isNavi && !compact && <Text style={s.naviLabel}>Navi</Text>}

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
            accentColor={isNavi ? colors.primary : colors.textOnPrimary}
            mutedColor={isNavi ? colors.textMuted : colors.textOnPrimary}
            codeBackground={isNavi ? colors.surfaceAlt : colors.overlay}
            // The whole bubble as one announcement, so a screen reader does not
            // read a three-item list as six unrelated fragments. The renderer
            // declines to collapse a reply that contains links, because doing so
            // would put them out of reach — see `hasLinks` there.
            accessibilityLabel={markdownToPlainText(message.text)}
          />
        )}

        {isNavi && !awaitingFirstToken && (
          <TouchableOpacity
            style={[s.speakBtn, { minHeight: tokens.minTouchTarget / 1.5 }]}
            onPress={() => naviVoice.chatResponse(message.text)}
            accessibilityRole="button"
            accessibilityLabel="Lire la réponse à voix haute"
          >
            <Ionicons name="volume-medium-outline" size={16} color={colors.primary} />
          </TouchableOpacity>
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
              accessibilityHint={`Confirme que Navi peut continuer sur ${task.target_site}`}
            >
              <Ionicons name="checkmark" size={18} color="#FFFFFF" />
              <Text style={s.confirmYesText}>Oui, vas-y</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[s.confirmBtn, s.confirmNo, { minHeight: tokens.minTouchTarget }]}
              onPress={() => onReject?.(task)}
              accessibilityRole="button"
              accessibilityLabel="Non, autre chose"
              accessibilityHint="Demande à Navi de proposer autre chose"
            >
              <Ionicons name="close" size={18} color={colors.text} />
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
            <Ionicons name="compass-outline" size={18} color="#FFFFFF" />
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
      </TouchableOpacity>
    </View>
  );
}

function makeStyles(t) {
  const { colors: c, font } = t;
  return StyleSheet.create({
    msgRow: { flexDirection: 'row', marginBottom: 12, alignItems: 'flex-end' },
    naviRow: { justifyContent: 'flex-start' },
    userRow: { justifyContent: 'flex-end' },
    miniWrap: { marginRight: 6, marginBottom: 2 },
    bubble: {
      maxWidth: '80%',
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 18,
    },
    naviBubble: {
      backgroundColor: c.surface,
      borderBottomLeftRadius: 4,
      borderWidth: 1,
      borderColor: c.cardBorder,
    },
    userBubble: { backgroundColor: c.primary, borderBottomRightRadius: 4 },
    resultSummaryWrap: {
      marginTop: 8,
      marginHorizontal: -6,
    },
    naviLabel: {
      fontSize: font(11),
      fontWeight: '700',
      color: c.primary,
      marginBottom: 3,
    },
    // `bubbleText` / `naviText` / `userText` are gone with the plain <Text>:
    // NaviMarkdownText is handed the composed size and the resolved colour
    // directly, because it needs both per block rather than once per bubble.
    msgImage: { width: 180, height: 130, borderRadius: 12, marginBottom: 8 },
    dots: { flexDirection: 'row', gap: 4, paddingVertical: 6 },
    dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: c.primary },
    speakBtn: { alignSelf: 'flex-start', marginTop: 6, justifyContent: 'center' },

    confirmRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
    confirmBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 14,
      borderRadius: 12,
    },
    confirmYes: { backgroundColor: c.primary },
    confirmYesText: { color: c.textOnPrimary, fontWeight: '700', fontSize: font(15) },
    confirmNo: { backgroundColor: c.surfaceAlt, borderWidth: 1, borderColor: c.cardBorder },
    confirmNoText: { color: c.textPrimary, fontWeight: '600', fontSize: font(15) },

    optionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
    optionChip: {
      justifyContent: 'center',
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: c.surfaceAlt,
      borderWidth: 1,
      borderColor: c.cardBorder,
    },
    optionChipText: { color: c.textPrimary, fontSize: font(14) },

    webTaskBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      marginTop: 10,
      paddingHorizontal: 14,
      borderRadius: 12,
      backgroundColor: c.primary,
    },
    webTaskBtnText: { color: c.textOnPrimary, fontWeight: '700', fontSize: font(15) },
    webTaskStartedHint: {
      marginTop: 8,
      fontSize: font(13),
      fontWeight: '600',
      color: c.primary,
    },
  });
}
