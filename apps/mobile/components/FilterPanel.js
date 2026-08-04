/**
 * Interactive filter sheet for session search results.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';

const RATING_OPTIONS = [
  { label: 'Toutes', value: null },
  { label: '4+', value: 4 },
  { label: '4.5+', value: 4.5 },
  { label: '5', value: 5 },
];

export default function FilterPanel({
  visible,
  onClose,
  availableFilters = {},
  initialFilters = {},
  onApply,
  resultCount,
}) {
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors } = tokens;

  const priceRange = availableFilters.priceRange || { min: 0, max: 1000 };
  const brands = availableFilters.brands || [];

  const [maxPrice, setMaxPrice] = useState(
    initialFilters.maxPrice ?? priceRange.max ?? 0
  );
  const [minRating, setMinRating] = useState(initialFilters.minRating ?? null);
  const [selectedBrands, setSelectedBrands] = useState(
    new Set(initialFilters.brands || [])
  );
  const [sort, setSort] = useState(initialFilters.sort || 'price_asc');

  const priceSteps = useMemo(() => {
    const min = Number(priceRange.min) || 0;
    const max = Number(priceRange.max) || min + 100;
    if (max <= min) return [max || 100];
    const mid = Math.round((min + max) / 2);
    return [Math.round(min + (max - min) * 0.25), mid, Math.round(min + (max - min) * 0.75), max];
  }, [priceRange.min, priceRange.max]);

  const toggleBrand = (brand) => {
    setSelectedBrands((prev) => {
      const next = new Set(prev);
      if (next.has(brand)) next.delete(brand);
      else next.add(brand);
      return next;
    });
  };

  const reset = () => {
    setMaxPrice(priceRange.max || 0);
    setMinRating(null);
    setSelectedBrands(new Set());
    setSort('price_asc');
  };

  const apply = () => {
    onApply?.({
      maxPrice: maxPrice || null,
      minRating,
      brands: Array.from(selectedBrands),
      sort,
    });
    onClose?.();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={s.backdrop}>
        <View style={s.sheet}>
          <View style={s.header}>
            <Text style={s.title}>Filtrer les résultats</Text>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Fermer"
              style={s.closeBtn}
            >
              <Ionicons name="close" size={22} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <ScrollView style={s.body} showsVerticalScrollIndicator={false}>
            <Text style={s.section}>Prix maximum</Text>
            <View style={s.chipRow}>
              {priceSteps.map((step) => (
                <TouchableOpacity
                  key={step}
                  style={[s.chip, maxPrice === step && s.chipActive]}
                  onPress={() => setMaxPrice(step)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: maxPrice === step }}
                >
                  <Text style={[s.chipText, maxPrice === step && s.chipTextActive]}>
                    ≤ {step}€
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={s.section}>Note minimum</Text>
            <View style={s.chipRow}>
              {RATING_OPTIONS.map((opt) => (
                <TouchableOpacity
                  key={String(opt.value)}
                  style={[s.chip, minRating === opt.value && s.chipActive]}
                  onPress={() => setMinRating(opt.value)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: minRating === opt.value }}
                >
                  <Text style={[s.chipText, minRating === opt.value && s.chipTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={s.section}>Tri</Text>
            <View style={s.chipRow}>
              {[
                { id: 'price_asc', label: 'Moins cher' },
                { id: 'price_desc', label: 'Plus cher' },
                { id: 'rating_desc', label: 'Mieux noté' },
              ].map((opt) => (
                <TouchableOpacity
                  key={opt.id}
                  style={[s.chip, sort === opt.id && s.chipActive]}
                  onPress={() => setSort(opt.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: sort === opt.id }}
                >
                  <Text style={[s.chipText, sort === opt.id && s.chipTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {brands.length > 0 ? (
              <>
                <Text style={s.section}>Marque</Text>
                <View style={s.chipRow}>
                  {brands.slice(0, 12).map((brand) => {
                    const on = selectedBrands.has(brand);
                    return (
                      <TouchableOpacity
                        key={brand}
                        style={[s.chip, on && s.chipActive]}
                        onPress={() => toggleBrand(brand)}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                      >
                        <Text style={[s.chipText, on && s.chipTextActive]}>{brand}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </>
            ) : null}
          </ScrollView>

          <View style={s.footer}>
            <TouchableOpacity style={s.resetBtn} onPress={reset} accessibilityRole="button">
              <Text style={s.resetText}>Réinitialiser</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={s.applyBtn}
              onPress={apply}
              accessibilityRole="button"
              accessibilityLabel="Appliquer les filtres"
            >
              <Text style={s.applyText}>
                Appliquer{typeof resultCount === 'number' ? ` (${resultCount})` : ''}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function makeStyles(t) {
  const { colors: c, font, minTouchTarget: tap } = t;
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.45)',
      justifyContent: 'flex-end',
    },
    sheet: {
      backgroundColor: c.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      maxHeight: '80%',
      paddingBottom: 12,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.cardBorder,
    },
    title: {
      fontSize: font(17),
      fontWeight: '700',
      color: c.textPrimary,
    },
    closeBtn: {
      width: Math.max(tap, 44),
      height: Math.max(tap, 44),
      alignItems: 'center',
      justifyContent: 'center',
    },
    body: {
      paddingHorizontal: 16,
      paddingTop: 12,
    },
    section: {
      fontSize: font(14),
      fontWeight: '700',
      color: c.textPrimary,
      marginTop: 12,
      marginBottom: 8,
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    chip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.cardBorder,
      backgroundColor: c.surfaceAlt,
      minHeight: Math.max(tap * 0.75, 36),
      justifyContent: 'center',
    },
    chipActive: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    chipText: {
      fontSize: font(13),
      fontWeight: '600',
      color: c.textPrimary,
    },
    chipTextActive: {
      color: c.textOnPrimary,
    },
    footer: {
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 12,
    },
    resetBtn: {
      flex: 1,
      minHeight: Math.max(tap, 44),
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.cardBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    resetText: {
      fontSize: font(14),
      fontWeight: '600',
      color: c.textPrimary,
    },
    applyBtn: {
      flex: 1.4,
      minHeight: Math.max(tap, 44),
      borderRadius: 12,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    applyText: {
      fontSize: font(14),
      fontWeight: '700',
      color: c.textOnPrimary,
    },
  });
}
