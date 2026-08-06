/**
 * Structured product results in the chat transcript.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { NaviFonts, NaviType } from '@/constants/naviFonts';
import { NaviRadii } from '@/constants/naviDesignSystem';

function formatPrice(price) {
  if (price == null || price === '') return null;
  const n = Number(price);
  if (!Number.isFinite(n)) return String(price);
  return `${n.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}€`;
}

export default function SearchResultsCard({
  results = [],
  title,
  onProductSelect,
  onFilter,
}) {
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors } = tokens;
  const [expanded, setExpanded] = useState(false);

  if (!results?.length) return null;

  const visible = expanded ? results : results.slice(0, 5);
  const hasMore = results.length > 5;

  return (
    <View style={s.container} accessibilityRole="summary">
      <View style={s.header}>
        <Text style={s.title}>
          {title || `${results.length} résultat${results.length > 1 ? 's' : ''} trouvé${results.length > 1 ? 's' : ''}`}
        </Text>
        {onFilter ? (
          <TouchableOpacity
            onPress={onFilter}
            style={s.filterBtn}
            accessibilityRole="button"
            accessibilityLabel="Filtrer les résultats"
          >
            <Ionicons name="options-outline" size={18} color={colors.primary} />
            <Text style={s.filterText}>Filtrer</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <FlatList
        data={visible}
        keyExtractor={(item, i) => String(item.id || item.link || item.name || i)}
        scrollEnabled={false}
        renderItem={({ item }) => {
          const price = formatPrice(item.price);
          const oldPrice = formatPrice(item.original_price ?? item.originalPrice);
          return (
            <TouchableOpacity
              style={s.productRow}
              onPress={() => onProductSelect?.(item)}
              disabled={!onProductSelect}
              accessibilityRole={onProductSelect ? 'button' : 'text'}
              accessibilityLabel={item.name}
            >
              {item.image ? (
                <Image source={{ uri: item.image }} style={s.image} resizeMode="cover" />
              ) : (
                <View style={[s.image, s.imagePlaceholder]}>
                  <Ionicons name="cube-outline" size={22} color={colors.textMuted} />
                </View>
              )}
              <View style={s.info}>
                <Text style={s.name} numberOfLines={2}>
                  {item.name}
                </Text>
                <View style={s.priceRow}>
                  {price ? <Text style={s.price}>{price}</Text> : null}
                  {oldPrice ? <Text style={s.oldPrice}>{oldPrice}</Text> : null}
                  {item.discount ? (
                    <View style={s.discountBadge}>
                      <Text style={s.discountText}>-{item.discount}%</Text>
                    </View>
                  ) : null}
                </View>
                {item.rating != null ? (
                  <View style={s.ratingRow}>
                    <Ionicons name="star" size={14} color={colors.rating} />
                    <Text style={s.rating}>{Number(item.rating).toFixed(1)}/5</Text>
                  </View>
                ) : null}
              </View>
              {onProductSelect ? (
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              ) : null}
            </TouchableOpacity>
          );
        }}
      />

      {hasMore && !expanded ? (
        <TouchableOpacity
          style={s.moreBtn}
          onPress={() => setExpanded(true)}
          accessibilityRole="button"
          accessibilityLabel={`Voir les ${results.length - 5} autres résultats`}
        >
          <Text style={s.moreText}>Voir {results.length - 5} de plus</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

/**
 * Rendered INSIDE a Navi bubble, so this is a nested card rather than a
 * free-standing one: it takes the design's inner-card treatment (the softest
 * glass at 18pt, the same as the letter summary in the chat spec) instead of
 * repeating the bubble's own frosted panel at full strength, which would read
 * as a card inside an identical card.
 */
function makeStyles(t) {
  const { colors: c, surfaces: sf, font } = t;
  return StyleSheet.create({
    container: {
      marginTop: 12,
      padding: 14,
      borderRadius: 18,
      backgroundColor: sf.glassSoft,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassSoftBorder,
      gap: 4,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 6,
      gap: 8,
    },
    title: {
      ...NaviType.eyebrow,
      flex: 1,
      color: c.accent,
    },
    filterBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: NaviRadii.pill,
      backgroundColor: sf.glass,
    },
    filterText: {
      fontFamily: NaviFonts.bold,
      fontSize: font(12),
      color: c.accent,
    },
    productRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      paddingVertical: 9,
      borderBottomWidth: StyleSheet.hairlineWidth * 2,
      borderBottomColor: sf.hairline,
    },
    image: {
      width: 56,
      height: 56,
      borderRadius: NaviRadii.sm,
      backgroundColor: sf.trackIdle,
    },
    imagePlaceholder: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    info: { flex: 1, gap: 2 },
    name: {
      fontFamily: NaviFonts.semibold,
      fontSize: font(13.5),
      color: c.textPrimary,
      lineHeight: font(18),
    },
    priceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    price: {
      fontFamily: NaviFonts.extrabold,
      fontSize: font(15),
      color: c.accent,
    },
    oldPrice: {
      fontFamily: NaviFonts.regular,
      fontSize: font(12),
      color: c.textMuted,
      textDecorationLine: 'line-through',
    },
    discountBadge: {
      backgroundColor: c.speakingBg,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: NaviRadii.pill,
    },
    discountText: {
      fontFamily: NaviFonts.extrabold,
      fontSize: font(11),
      color: c.success,
    },
    ratingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 2,
    },
    rating: {
      fontFamily: NaviFonts.semibold,
      fontSize: font(12),
      color: c.textMuted,
    },
    moreBtn: {
      alignItems: 'center',
      paddingVertical: 10,
    },
    moreText: {
      fontFamily: NaviFonts.bold,
      fontSize: font(13),
      color: c.accent,
    },
  });
}
