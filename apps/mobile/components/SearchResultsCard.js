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
                    <Ionicons name="star" size={14} color="#FFB800" />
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

function makeStyles(t) {
  const { colors: c, font } = t;
  return StyleSheet.create({
    container: {
      marginTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.cardBorder,
      paddingTop: 10,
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
      flex: 1,
      fontSize: font(14),
      fontWeight: '700',
      color: c.textPrimary,
    },
    filterBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
    filterText: {
      fontSize: font(13),
      fontWeight: '600',
      color: c.primary,
    },
    productRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.cardBorder,
    },
    image: {
      width: 56,
      height: 56,
      borderRadius: 8,
      backgroundColor: c.surfaceAlt,
    },
    imagePlaceholder: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    info: { flex: 1, gap: 2 },
    name: {
      fontSize: font(14),
      fontWeight: '600',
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
      fontSize: font(15),
      fontWeight: '700',
      color: c.primary,
    },
    oldPrice: {
      fontSize: font(12),
      color: c.textMuted,
      textDecorationLine: 'line-through',
    },
    discountBadge: {
      backgroundColor: (c.success || '#2e7d32') + '22',
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
    },
    discountText: {
      fontSize: font(11),
      fontWeight: '700',
      color: c.success || '#2e7d32',
    },
    ratingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 2,
    },
    rating: {
      fontSize: font(12),
      color: c.textMuted,
    },
    moreBtn: {
      alignItems: 'center',
      paddingVertical: 8,
    },
    moreText: {
      fontSize: font(13),
      fontWeight: '600',
      color: c.primary,
    },
  });
}
