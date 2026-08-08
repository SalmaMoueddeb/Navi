/**
 * NAVI — the UI, in words.
 *
 * WHY THIS FILE EXISTS. `preferences.language` has been in the app since the
 * settings screen was written, and until now it was read by nothing at all:
 * choosing English moved a radio button and changed no text anywhere. Every
 * string in the product is a French literal sitting in the component that
 * draws it.
 *
 * THIS FILE IS THE FOUNDATION, NOT THE FINISHED JOB. It covers the Compte
 * screen. The rest of the app — roughly 190 files carrying French, several
 * hundred distinct strings — is still hardcoded, so switching to English today
 * gives you an English Compte and a French everything-else. That is a real,
 * visible half-measure and it is deliberate: the alternative was a
 * machine-translated sweep of hundreds of strings that nobody has read, in an
 * accessibility product whose whole promise is that its words are careful.
 *
 * HOW TO CONTINUE IT. Add the screen's strings under a new key below, in both
 * languages, then swap that screen's literals for `t('key')`. Nothing else is
 * required — no provider, no init, no async load.
 *
 * WHY NOT i18next. It is a good library and this needs none of it: no plurals
 * beyond what a template can carry, no gendered forms, no runtime locale
 * downloads, two languages. A dictionary and a lookup are the whole
 * requirement, and they add nothing to the bundle or to startup.
 *
 * THE FRENCH IS THE SOURCE. Where a key is missing from `en`, `t` falls back
 * to the French rather than showing the key — a user who set English seeing one
 * French word has a worse day than a user seeing `compte.title`, but only
 * slightly; a user seeing `compte.title` has lost the sentence entirely.
 */

const STRINGS = {
  fr: {
    // — Compte, headings and chrome —
    'compte.title': 'Mon compte',
    'compte.subtitle': 'Tes réglages et ton profil Navi.',
    'compte.section.preferences': 'Préférences',
    'compte.section.accessibility': 'Accessibilité',
    'compte.section.voice': 'Voix',
    'compte.section.lab': 'Lab capacités (dev)',

    // — Settings rows —
    'compte.row.textSize': 'Taille du texte',
    'compte.row.theme': 'Mode sombre',
    'compte.row.language': 'Langue',
    'compte.row.reduceMotion': 'Réduire les animations',
    'compte.row.reduceMotion.hint': 'Par défaut, Navi suit le réglage de ton téléphone.',
    'compte.row.adaptation': 'Adaptation locale',

    // — Options —
    'compte.option.ask': 'Me demander',
    'compte.lang.fr': 'Français',
    'compte.lang.en': 'English',

    // — Mini-games —
    'compte.games.replay': 'Refaire les mini-jeux',

    // — Session —
    'compte.logout': 'Se déconnecter',
    'compte.logout.confirm.title': 'Déconnexion',
    'compte.logout.confirm.body': 'Tu veux te déconnecter ?',
    'common.cancel': 'Annuler',
    'common.confirm': 'Confirmer',
    'compte.email.none': 'Non renseigné',
    'compte.user.fallback': 'Utilisateur',

    // — Lab —
    'compte.trait.textSize': 'Texte agrandi',
    'compte.trait.touchTargets': 'Cibles tactiles élargies',
    'compte.trait.contrast': 'Contraste renforcé',
    'compte.trait.motion': 'Animations réduites',
    'compte.trait.on': 'Actif',
    'compte.link.privacy': 'Confidentialité',
    'compte.link.help': 'Aide & FAQ',
    'compte.adaptation.proposed': 'Adaptation proposée',
    'compte.lab.presets': 'Préréglages',
    'compte.lab.suggestions': 'Suggestions',
    'compte.lab.preview': 'Aperçu',
    'compte.lab.applyLocal': 'Appliquer local',
    'compte.lab.syncApi': 'Sync API',
    'compte.lab.measureTremor': 'Mesurer tremor',

    // — Option labels —
    'opt.size.small': 'Petit',
    'opt.size.normal': 'Normal',
    'opt.size.large': 'Grand',
    'opt.size.xlarge': 'Très grand',
    'opt.contrast.standard': 'Standard',
    'opt.contrast.high': 'Élevé',
    'opt.theme.auto': 'Auto',
    'opt.theme.light': 'Clair',
    'opt.theme.dark': 'Sombre',
    'opt.adaptation.ask': 'Me demander',
    'opt.adaptation.auto': 'Automatique',
    'opt.adaptation.off': 'Jamais',

    'compte.row.font': 'Police',
    'compte.row.font.hint':
      'Lisible = Atkinson. Dyslexie = OpenDyslexic. Utilisée dans l’app et Adapter.',
    'opt.font.system': 'Système',
    'opt.font.readable': 'Lisible',
    'opt.font.dyslexia': 'Dyslexie',
    'compte.row.contrast': 'Contraste',
    'compte.row.adaptDisplay': 'Adapter l’affichage',
    'compte.row.autoDetect': 'Détection automatique',
    'compte.readingSize': 'Taille de lecture',
    'compte.prompt.accept': 'Accepter',
    'compte.prompt.decline': 'Refuser',
    'compte.replay.body':
      'Tu rejoueras les quatre jeux pour que Navi mette à jour son réglage. Environ deux minutes.',
    'compte.replay.start': 'Commencer',
    'common.error': 'Erreur',
    'compte.logout.failed': 'Impossible de se déconnecter pour le moment.',
  },

  en: {
    'compte.title': 'My account',
    'compte.subtitle': 'Your settings and your Navi profile.',
    'compte.section.preferences': 'Preferences',
    'compte.section.accessibility': 'Accessibility',
    'compte.section.voice': 'Voice',
    'compte.section.lab': 'Capability lab (dev)',

    'compte.row.textSize': 'Text size',
    'compte.row.theme': 'Dark mode',
    'compte.row.language': 'Language',
    'compte.row.reduceMotion': 'Reduce motion',
    'compte.row.reduceMotion.hint': 'By default, Navi follows your phone’s setting.',
    'compte.row.adaptation': 'Local adaptation',

    'compte.option.ask': 'Ask me',
    // The language names stay in their OWN language, always. A French speaker
    // looking for their language looks for "Français", not "French" — which is
    // the one label they may not be able to read.
    'compte.lang.fr': 'Français',
    'compte.lang.en': 'English',

    'compte.games.replay': 'Play the mini-games again',

    'compte.logout': 'Sign out',
    'compte.logout.confirm.title': 'Sign out',
    'compte.logout.confirm.body': 'Do you want to sign out?',
    'common.cancel': 'Cancel',
    'common.confirm': 'Confirm',
    'compte.email.none': 'Not provided',
    'compte.user.fallback': 'User',

    'compte.trait.textSize': 'Larger text',
    'compte.trait.touchTargets': 'Larger touch targets',
    'compte.trait.contrast': 'Increased contrast',
    'compte.trait.motion': 'Reduced motion',
    'compte.trait.on': 'On',
    'compte.link.privacy': 'Privacy',
    'compte.link.help': 'Help & FAQ',
    'compte.adaptation.proposed': 'Proposed adaptation',
    'compte.lab.presets': 'Presets',
    'compte.lab.suggestions': 'Suggestions',
    'compte.lab.preview': 'Preview',
    'compte.lab.applyLocal': 'Apply locally',
    'compte.lab.syncApi': 'Sync API',
    'compte.lab.measureTremor': 'Measure tremor',

    'opt.size.small': 'Small',
    'opt.size.normal': 'Normal',
    'opt.size.large': 'Large',
    'opt.size.xlarge': 'Extra large',
    'opt.contrast.standard': 'Standard',
    'opt.contrast.high': 'High',
    'opt.theme.auto': 'Auto',
    'opt.theme.light': 'Light',
    'opt.theme.dark': 'Dark',
    'opt.adaptation.ask': 'Ask me',
    'opt.adaptation.auto': 'Automatic',
    'opt.adaptation.off': 'Never',

    'compte.row.font': 'Typeface',
    'compte.row.font.hint':
      'Readable = Atkinson. Dyslexia = OpenDyslexic. Used in the app and in Adapt.',
    'opt.font.system': 'System',
    'opt.font.readable': 'Readable',
    'opt.font.dyslexia': 'Dyslexia',
    'compte.row.contrast': 'Contrast',
    'compte.row.adaptDisplay': 'Adapt the display',
    'compte.row.autoDetect': 'Automatic detection',
    'compte.readingSize': 'Reading size',
    'compte.prompt.accept': 'Accept',
    'compte.prompt.decline': 'Decline',
    'compte.replay.body':
      'You’ll play the four games again so Navi can update its settings. About two minutes.',
    'compte.replay.start': 'Start',
    'common.error': 'Error',
    'compte.logout.failed': 'Could not sign out right now.',
  },
};

/** The languages the UI can actually be shown in. */
const LANGUAGES = ['fr', 'en'];

/**
 * Look a string up.
 *
 * @param {'fr'|'en'} language
 * @param {string} key
 * @returns {string} the translation, the French, or the key — in that order.
 */
function translate(language, key) {
  const lang = LANGUAGES.includes(language) ? language : 'fr';
  const hit = STRINGS[lang]?.[key];
  if (typeof hit === 'string') return hit;
  const fallback = STRINGS.fr[key];
  return typeof fallback === 'string' ? fallback : key;
}

/** Bind `translate` to one language, for a component that has many strings. */
function translatorFor(language) {
  return (key) => translate(language, key);
}

module.exports = { STRINGS, LANGUAGES, translate, translatorFor };
