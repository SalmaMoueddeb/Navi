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
  ['primary', 'secondary', 'accent', 'focusRing', 'rating'].forEach((key) => {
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

  // Voice-status chips (VoiceStatusIndicator) render `error`/`success` text on
  // their own tinted backgrounds, not on `background` — so they need their own
  // pairing checked directly at the text bar.
  const listeningRatio = contrastRatio(palette.error, palette.listeningBg);
  assert.ok(
    listeningRatio >= AA_TEXT,
    `${palette.scheme}: error on listeningBg is ${listeningRatio.toFixed(2)}:1, needs ${AA_TEXT}:1`
  );
  const speakingRatio = contrastRatio(palette.success, palette.speakingBg);
  assert.ok(
    speakingRatio >= AA_TEXT,
    `${palette.scheme}: success on speakingBg is ${speakingRatio.toFixed(2)}:1, needs ${AA_TEXT}:1`
  );
});

// --- the mini-games palette is held to the same bar, in BOTH schemes ---------
// It is a separate surface world on purpose, but not a separate standard. It
// used to mute text with `opacity: 0.5`, which composites to about 2.7:1 — and
// no check could catch that, because an alpha is not a colour.
{
  const { gameTheme } = require('../../components/mini-games/theme');

  /**
   * Flatten an `rgba(r,g,b,a)` layer over an opaque hex backdrop.
   *
   * THIS IS THE WHOLE REASON THE GLASS TOKENS EXIST. A translucent surface has
   * no colour of its own, so `contrastRatio` cannot be handed one — and that is
   * exactly the hole the header of the mini-games palette describes, where text
   * was muted with `opacity: 0.5` and no check could see it. Compositing first
   * turns the surface back into something checkable.
   */
  function composite(rgba, backdropHex) {
    const parts = /rgba?\(([^)]+)\)/.exec(rgba);
    assert.ok(parts, `composite() expected an rgba() string, got ${rgba}`);
    const [r, g, b, a = 1] = parts[1].split(',').map((n) => Number(n.trim()));
    const back = [1, 3, 5].map((i) => parseInt(backdropHex.substr(i, 2), 16));
    const mixed = [r, g, b].map((c, i) => Math.round(c * a + back[i] * (1 - a)));
    return `#${mixed.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  }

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

    // Same rule for the welcome badge: `accent` is an opaque chip, so the only
    // thing its label's legibility depends on is `onAccent` against it. The
    // light scheme's mint would swallow light text and the dark scheme's chip
    // would swallow dark text, which is exactly why the pair swaps by scheme
    // rather than the fill alone being darkened.
    const onAccent = contrastRatio(game.onAccent, game.accent);
    assert.ok(onAccent >= AA_TEXT, `mini-games ${scheme}: onAccent is ${onAccent.toFixed(2)}:1`);

    // The visual challenge's shape colours, against the glass panel they are
    // actually drawn on rather than against `bg`. `glass` is translucent, so
    // the real backdrop is the composite — checking against `bg` would flatter
    // the light scheme and fail the dark one for the wrong reason.
    //
    // The two tiers answer to different bars ON PURPOSE: a shape is a graphical
    // object (3:1), the same colour naming that shape inside the sentence is
    // small text (4.5:1). Collapsing them to one value is what put a 3.20:1
    // green in the mockup.
    const glassSurface = composite(game.glass, game.bg);
    Object.entries(game.shapes).forEach(([tone, pair]) => {
      const fill = contrastRatio(pair.fill, glassSurface);
      assert.ok(
        fill >= AA_LARGE,
        `mini-games ${scheme}: shapes.${tone}.fill is ${fill.toFixed(2)}:1 on glass, needs ${AA_LARGE}:1`
      );
      const text = contrastRatio(pair.text, glassSurface);
      assert.ok(
        text >= AA_TEXT,
        `mini-games ${scheme}: shapes.${tone}.text is ${text.toFixed(2)}:1 on glass, needs ${AA_TEXT}:1`
      );
    });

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
  assert.strictEqual(t.fontFamily, 'system');
  assert.strictEqual(t.fonts.regular, 'Manrope_400Regular');
}

// Low reading_comfort → dyslexia stack app-wide.
{
  const t = deriveAdaptiveTokens({
    capabilities: [{ name: 'reading_comfort', value: 0.3 }],
  });
  assert.strictEqual(t.fontFamily, 'dyslexia');
  assert.strictEqual(t.fonts.regular, 'OpenDyslexic_Regular');
  assert.strictEqual(t.fonts.displayBold, 'OpenDyslexic_Bold');
}

// Session chip override beats profile.
{
  const t = deriveAdaptiveTokens({
    capabilities: [{ name: 'reading_comfort', value: 0.2 }],
    contentFontFamily: 'system',
  });
  assert.strictEqual(t.fontFamily, 'system');
  assert.strictEqual(t.fonts.regular, 'Manrope_400Regular');
}

// Compte Police "lisible" / "dyslexie" map onto Atkinson / OpenDyslexic.
{
  const lisible = deriveAdaptiveTokens({ preferences: { fontFamily: 'lisible' } });
  assert.strictEqual(lisible.fontFamily, 'atkinson');
  assert.strictEqual(lisible.readingFontPreference, 'lisible');
  assert.strictEqual(lisible.fonts.regular, 'AtkinsonHyperlegible_Regular');
  const dys = deriveAdaptiveTokens({ preferences: { fontFamily: 'dyslexie' } });
  assert.strictEqual(dys.fontFamily, 'dyslexia');
  assert.strictEqual(dys.textSize, 'normal');
}

// textSize is forwarded for Adapter reading floors.
{
  const t = deriveAdaptiveTokens({ preferences: { textSize: 'large' } });
  assert.strictEqual(t.textSize, 'large');
  assert.ok(t.fontScale >= 1.2);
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

// THE DEFAULT IS NOT A CHOICE.
//
// `DEFAULT_PREFERENCES.textSize` is 'normal', and every profile is merged over
// those defaults — so `prefs.textSize` is ALWAYS set, and 'normal' scores 1.
// Reading that as "the user asked for 1×" discarded the measured adaptation for
// every account that had simply never opened the size setting. The adapted page
// stayed at 1× while the profile said the reader needs 1.45, which is the
// "il faut agrandir" this came from.
//
// 'normal' means "nothing said". A deliberate choice is 'small', 'large' or
// 'xlarge', and those still behave exactly as before.
{
  const t = deriveAdaptiveTokens({
    preferences: { textSize: 'normal' },
    adaptation: { fontScale: 1.45 },
  });
  assert.ok(
    Math.abs(t.fontScale - 1.45) < 1e-9,
    'the default size must not suppress the measured profile'
  );
}

// Both say "at least this big" about the same reader, so the larger applies —
// they are not independent multipliers to be compounded.
{
  const t = deriveAdaptiveTokens({
    preferences: { textSize: 'large' },
    adaptation: { fontScale: 1.45 },
  });
  assert.ok(Math.abs(t.fontScale - 1.45) < 1e-9, 'profile 1.45 beats preference 1.2');

  const other = deriveAdaptiveTokens({
    preferences: { textSize: 'xlarge' },
    adaptation: { fontScale: 1.2 },
  });
  assert.ok(Math.abs(other.fontScale - 1.45) < 1e-9, 'preference 1.45 beats profile 1.2');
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

// --- the orb ------------------------------------------------------------------
//
// The Navi Orb specification says of its gradients: "never substitute these."
// The orb is drawn eight times on some screens, so a colour that drifts here
// drifts everywhere at once — and unlike the text pairs above, nothing about a
// wrong orb hue fails a contrast check. These assertions are the only thing
// standing between the spec and a plausible-looking near-miss.
{
  const { SURFACES } = require('../../constants/naviPalette');

  const light = SURFACES.light.orb;

  assert.deepStrictEqual(
    light.stops,
    ['#FFFFFF', '#CC94E7', '#702DED', '#1877F2'],
    'orb sphere/glow gradient — radial-gradient(circle at 30% 28%, …)'
  );
  assert.deepStrictEqual(light.locations, [0.0, 0.22, 0.55, 1.0], 'orb gradient stop positions');
  assert.deepStrictEqual(
    light.center,
    { x: 0.3, y: 0.28 },
    'the 30%/28% light origin is shared with every glass panel in the app'
  );

  assert.deepStrictEqual(
    light.rings.map((r) => [r.color, r.opacity]),
    [
      ['#1877F2', 0.42],
      ['#702DED', 0.34],
      ['#CC94E7', 0.3],
    ],
    'listening rings — hues 259/289/315 at alpha .42/.34/.30'
  );

  assert.deepStrictEqual(
    light.waves.map((w) => [w.color, w.opacity]),
    [
      ['#1877F2', 0.2],
      ['#CC94E7', 0.18],
    ],
    'speaking waves — 259 @ .20, 315 @ .18'
  );

  assert.deepStrictEqual(
    light.aurora.map((a) => [a.deg, a.color]),
    [
      [0, '#1877F2'],
      [110, '#702DED'],
      [200, '#CC94E7'],
      [290, '#73B2E9'],
      [360, '#1877F2'],
    ],
    'thinking aurora — conic-gradient(from 180deg at 50% 50%, …)'
  );
  assert.strictEqual(light.auroraFrom, 180, 'the aurora starts at 6 o’clock');

  // Both schemes have to carry the whole layer set, or the orb loses a layer in
  // dark mode and the state it encodes goes with it.
  ['light', 'dark'].forEach((scheme) => {
    const orb = SURFACES[scheme].orb;
    ['stops', 'locations', 'center', 'rings', 'waves', 'aurora'].forEach((key) => {
      assert.ok(orb[key], `${scheme}: orb.${key} is missing`);
    });
    assert.strictEqual(orb.stops.length, 4, `${scheme}: the sphere gradient has four stops`);
    assert.strictEqual(orb.rings.length, 3, `${scheme}: listening draws three rings`);
    assert.strictEqual(orb.waves.length, 2, `${scheme}: speaking draws two waves`);
    assert.strictEqual(orb.aurora.length, 5, `${scheme}: the aurora has five angular stops`);
    ['rimLight', 'coreShade', 'castShadow', 'specular'].forEach((key) => {
      assert.ok(orb[key] && orb[key].color, `${scheme}: orb.${key} needs a colour`);
    });
    // The specular is a fraction of the sphere, never an absolute box.
    ['x', 'y', 'w', 'h'].forEach((key) => {
      const v = orb.specular[key];
      assert.ok(v > 0 && v < 1, `${scheme}: specular.${key} must be a 0..1 fraction, got ${v}`);
    });
  });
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
