const assert = require('assert');
const {
  LIGHT,
  DARK,
  STATUS_TONES,
  AA_TEXT,
  AA_LARGE,
  READING,
  BASE_TOUCH_TARGET,
  MAX_FONT_SCALE,
  MIN_FONT_SCALE,
  contrastRatio,
  deriveAdaptiveTokens,
} = require('../../constants/naviPalette');

// --- the contrast function itself -------------------------------------------
// Anchored against the two ratios WCAG defines exactly, so a bug in the maths
// cannot quietly pass the palette below.
assert.strictEqual(Math.round(contrastRatio('#FFFFFF', '#000000')), 21);
assert.strictEqual(Math.round(contrastRatio('#FFFFFF', '#FFFFFF')), 1);

// --- every text pair clears AA ----------------------------------------------
const TEXT_PAIRS = ['textPrimary', 'textSecondary', 'textMuted'];
const SURFACES = ['background', 'surface', 'surfaceAlt'];

[LIGHT, DARK].forEach((palette) => {
  TEXT_PAIRS.forEach((text) => {
    SURFACES.forEach((surface) => {
      const ratio = contrastRatio(palette[text], palette[surface]);
      assert.ok(
        ratio >= AA_TEXT,
        `${palette.scheme}: ${text} on ${surface} is ${ratio.toFixed(2)}:1, needs ${AA_TEXT}:1`
      );
    });
  });

  // Status colours are read as words, so they are held to the text bar too.
  ['success', 'error', 'warning', 'info'].forEach((tone) => {
    const ratio = contrastRatio(palette[tone], palette.background);
    assert.ok(
      ratio >= AA_TEXT,
      `${palette.scheme}: ${tone} on background is ${ratio.toFixed(2)}:1, needs ${AA_TEXT}:1`
    );
  });

  // Interactive and structural colours only have to clear the large/UI bar.
  ['primary', 'secondary', 'accent', 'focusRing'].forEach((key) => {
    const ratio = contrastRatio(palette[key], palette.background);
    assert.ok(
      ratio >= AA_LARGE,
      `${palette.scheme}: ${key} on background is ${ratio.toFixed(2)}:1, needs ${AA_LARGE}:1`
    );
  });

  const borderRatio = contrastRatio(palette.cardBorder, palette.surface);
  assert.ok(
    borderRatio >= AA_LARGE,
    `${palette.scheme}: cardBorder on surface is ${borderRatio.toFixed(2)}:1 — an invisible card edge is a layout the user cannot parse`
  );

  const onPrimaryRatio = contrastRatio(palette.textOnPrimary, palette.primary);
  assert.ok(
    onPrimaryRatio >= AA_TEXT,
    `${palette.scheme}: textOnPrimary on primary is ${onPrimaryRatio.toFixed(2)}:1`
  );
});

// --- the mini-games palette is held to the same bar, in BOTH schemes ---------
// It is a separate surface world on purpose, but not a separate standard. It
// used to mute text with `opacity: 0.5`, which composites to about 2.7:1 — and
// no check could catch that, because an alpha is not a colour.
{
  const { gameTheme } = require('../../components/mini-games/theme');

  ['light', 'dark'].forEach((scheme) => {
    const game = gameTheme(scheme);

    ['ink', 'inkBody', 'inkMuted'].forEach((tier) => {
      ['bg', 'bgAlt'].forEach((surface) => {
        const ratio = contrastRatio(game[tier], game[surface]);
        assert.ok(
          ratio >= AA_TEXT,
          `mini-games ${scheme}: ${tier} on ${surface} is ${ratio.toFixed(2)}:1, needs ${AA_TEXT}:1`
        );
      });
    });

    // The arena is dark in both schemes — it reads as a night sky — so its own
    // foreground has to be checked against it rather than against `bg`.
    const onSpace = contrastRatio(game.onSpace, game.space);
    assert.ok(onSpace >= AA_TEXT, `mini-games ${scheme}: onSpace is ${onSpace.toFixed(2)}:1`);

    // Borders and the gradient stops that carry state must clear the UI bar.
    ['border', 'c2', 'c3'].forEach((key) => {
      const ratio = contrastRatio(game[key], game.bg);
      assert.ok(
        ratio >= AA_LARGE,
        `mini-games ${scheme}: ${key} on bg is ${ratio.toFixed(2)}:1, needs ${AA_LARGE}:1`
      );
    });

    // The tiers must stay visually distinct, or the hierarchy they exist to
    // express is not readable.
    assert.ok(
      contrastRatio(game.ink, game.bg) > contrastRatio(game.inkBody, game.bg),
      `${scheme}: ink must read stronger than inkBody`
    );
    assert.ok(
      contrastRatio(game.inkBody, game.bg) > contrastRatio(game.inkMuted, game.bg),
      `${scheme}: inkBody must read stronger than inkMuted`
    );
  });
}

// --- no status may be colour-only -------------------------------------------
Object.entries(STATUS_TONES).forEach(([name, tone]) => {
  assert.ok(tone.icon, `${name} has no icon — colour alone is invisible to a deuteranopic user`);
  assert.ok(tone.label, `${name} has no label`);
});

// --- token resolution --------------------------------------------------------

// Default: nothing known about the user yet, and the base is already usable.
{
  const t = deriveAdaptiveTokens();
  assert.strictEqual(t.scheme, 'light');
  assert.strictEqual(t.fontScale, 1);
  assert.strictEqual(t.minTouchTarget, BASE_TOUCH_TARGET, '44pt is the base, not an adaptation');
  assert.strictEqual(t.reduceMotion, false);
}

// An explicit preference beats an accepted adaptation. This is the rule the
// whole design hangs on: profiling must never overrule a deliberate choice.
{
  const t = deriveAdaptiveTokens({
    preferences: { textSize: 'small' },
    adaptation: { fontScale: 1.5 },
  });
  assert.strictEqual(t.fontScale, 0.9, 'the user asked for small text and must get small text');
}

// With no preference set, the adaptation applies.
{
  const t = deriveAdaptiveTokens({ adaptation: { fontScale: 1.3 } });
  assert.ok(Math.abs(t.fontScale - 1.3) < 1e-9);
}

// Theme preference overrides the system; `auto` follows it.
{
  assert.strictEqual(deriveAdaptiveTokens({ systemScheme: 'dark' }).scheme, 'dark');
  assert.strictEqual(
    deriveAdaptiveTokens({ preferences: { theme: 'light' }, systemScheme: 'dark' }).scheme,
    'light'
  );
  assert.strictEqual(
    deriveAdaptiveTokens({ preferences: { theme: 'auto' }, systemScheme: 'dark' }).scheme,
    'dark'
  );
  assert.strictEqual(deriveAdaptiveTokens({ systemScheme: 'dark' }).colors, DARK);
}

// The OS font scale is a statement of need and is always respected.
{
  const t = deriveAdaptiveTokens({ systemFontScale: 1.3, preferences: { textSize: 'large' } });
  assert.ok(t.fontScale > 1.3, 'preference multiplies the OS scale rather than replacing it');
}

// Bounded in both directions — a 3x font over fixed layouts is its own failure.
{
  assert.strictEqual(
    deriveAdaptiveTokens({ systemFontScale: 4, preferences: { textSize: 'xlarge' } }).fontScale,
    MAX_FONT_SCALE
  );
  assert.strictEqual(
    deriveAdaptiveTokens({ systemFontScale: 0.2, preferences: { textSize: 'small' } }).fontScale,
    MIN_FONT_SCALE
  );
}

// An adaptation may only ever enlarge the touch target, never shrink it below base.
{
  const t = deriveAdaptiveTokens({ adaptation: { minTouchTarget: 20 } });
  assert.strictEqual(t.minTouchTarget, BASE_TOUCH_TARGET);
  assert.strictEqual(deriveAdaptiveTokens({ adaptation: { minTouchTarget: 56 } }).minTouchTarget, 56);
}

// reduceMotion: null means follow the OS; an explicit false overrides it.
{
  assert.strictEqual(deriveAdaptiveTokens({ systemReduceMotion: true }).reduceMotion, true);
  assert.strictEqual(
    deriveAdaptiveTokens({ preferences: { reduceMotion: false }, systemReduceMotion: true })
      .reduceMotion,
    false,
    'an explicit choice wins over the system default in both directions'
  );
}

// font() is the one place a base size becomes a rendered size.
{
  const t = deriveAdaptiveTokens({ preferences: { textSize: 'large' } });
  assert.strictEqual(t.font(15), 18);
}


// --- reading mode: the colours a web PAGE is repainted in --------------------
//
// These are not the app's scheme. A page is repainted for reading — warm paper,
// low glare, generous spacing — and that decision is the same whether the app
// around it is light or dark. They are asserted here because the alternative is
// that "cream looked nice" goes unchecked on the one surface where the user is
// doing nothing but reading.

[READING, READING.highContrast].forEach((set) => {
  const label = set === READING ? 'reading' : 'reading/highContrast';

  const ink = contrastRatio(set.ink, set.paper);
  assert.ok(
    ink >= AA_TEXT,
    `${label}: ink on paper is ${ink.toFixed(2)}:1, needs ${AA_TEXT}:1`
  );

  // A link the user cannot distinguish from body text is a link they cannot
  // find, which on an adapted page is the difference between reading and using.
  const link = contrastRatio(set.link, set.paper);
  assert.ok(
    link >= AA_TEXT,
    `${label}: link on paper is ${link.toFixed(2)}:1, needs ${AA_TEXT}:1`
  );

  // The ribbon says "Navi changed this page". If it cannot be read, the user
  // has no way to know why the site suddenly looks different.
  const ribbon = contrastRatio(set.onAccent, set.accent);
  assert.ok(
    ribbon >= AA_TEXT,
    `${label}: ribbon text is ${ribbon.toFixed(2)}:1, needs ${AA_TEXT}:1`
  );
});

// High contrast must actually BE higher, or the setting is a placebo.
assert.ok(
  contrastRatio(READING.highContrast.ink, READING.highContrast.paper) >
    contrastRatio(READING.ink, READING.paper),
  'high-contrast reading must exceed the default pairing'
);

console.log('naviPalette.check.js — all assertions passed');
