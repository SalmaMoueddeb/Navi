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
    // — Time-of-day greetings —
    // French has TWO greetings where English has three: « Bonjour » covers both
    // morning and afternoon. Mapping both buckets onto the same word here is
    // the point of keying by time-of-day rather than by greeting word.
    'time.morning': 'Bonjour',
    'time.afternoon': 'Bonjour',
    'time.evening': 'Bonsoir',
    'time.night': 'Bonsoir',

    // — Navigate (home) —
    // TWO LINES, TWO KEYS. The greeting is one sentence split across two lines
    // on screen, and where it breaks is a translator's decision, not a
    // renderer's — so each line is its own string rather than one string cut on
    // a newline the code inserted.
    'nav.greeting.named': '{hello} {name}',
    'nav.greeting.anon': '{hello}',
    'nav.greeting.line2': 'C’est Navi !',
    'nav.search.placeholder': 'Rechercher ou saisir une URL',
    'nav.sites.recent': 'Vos sites récents',
    'nav.sites.start': 'Pour commencer',
    'nav.sites.edit': 'Modifier',
    'nav.sites.done': 'Terminé',
    'nav.sites.hint':
      'Touchez un site pour le renommer, ou × pour le retirer. Un site retiré revient si vous le visitez à nouveau.',
    'nav.rename.title': 'Nom du site',
    'nav.rename.save': 'Enregistrer',
    'nav.rename.hint': 'Laissez vide pour revenir au nom d’origine',

    // — Tab bar —
    'tab.navigate': 'Navigation',
    'tab.navi': 'Navi',
    'tab.scanner': 'Scanneur',
    'tab.compte': 'Compte',

    // — Welcome —
    'welcome.title': 'Salut, moi c’est Navi !',
    'welcome.subtitle':
      'Je ne vais pas te demander de choisir un handicap, ni de fouiller dans un menu de réglages. Je regarde simplement comment tu aimes te servir des choses — et je réorganise le web autour de ça.',
    'welcome.feature.sites': 'Adapte les sites web',
    'welcome.feature.display': 'Personnalise l’affichage',
    'welcome.feature.voice': 'Guidage vocal',
    'welcome.cta': 'C’est parti !',
    'welcome.haveAccount': 'Déjà un compte ? Connexion',
    'welcome.hint': 'Dis « Navi » ou appuie pour continuer',
    'welcome.sound.on': 'Le son est activé !',
    'welcome.sound.mute': 'Couper le son',
    'welcome.sound.unmute': 'Activer le son',

    // — Navi chat —
    'chat.hero.title': 'Discute avec Navi',
    // No forced line break. Where a sentence should wrap depends on how long
    // it is in each language and how big the user's text is set; a newline
    // baked in here is right in French at one size and wrong everywhere else.
    'chat.hero.sub': 'Pose-moi n’importe quelle question ou envoie-moi une photo !',
    'chat.status.listening': 'Je t’écoute…',
    'chat.status.speaking': 'Je réponds…',
    'chat.status.typing': 'écrit…',
    'chat.status.idle': 'Ici, tranquillement',
    'chat.placeholder': 'Demande-moi ce que tu veux…',
    'chat.disclaimer': 'Navi est une IA et peut se tromper.',
    'chat.suggest.joke': 'Raconte-moi une blague',
    'chat.suggest.focus': 'Aide-moi à rester concentré',
    'chat.suggest.youtube': 'Ouvre YouTube',
    'chat.send': 'Envoyer',
    'chat.stop': 'Arrêter la réponse',
    'chat.stop.hint': 'Vous pourrez modifier votre demande',
    'chat.interrupted': 'Réponse interrompue',

    // — Compte, headings and chrome —
    // — What Navi SAYS. Spoken, not drawn: these go through TTS, so they are
    //   read in the voice locale that voiceLocale.js is pointing at. A French
    //   sentence handed to an English voice is not merely untranslated, it is
    //   mispronounced.
    'voice.exit.0': 'D’accord, je repasse en veille. À bientôt !',
    'voice.exit.1': 'Compris, je m’arrête. Dis « Navi » quand tu as besoin.',
    'voice.exit.2': 'Pas de problème, je te laisse. À plus !',
    'voice.exit.3': 'Ok, je me mets en pause. Appelle-moi si besoin.',
    'voice.ok': 'D’accord.',
    'voice.yes': 'Oui ?',
    'voice.yesWhat': 'Oui ? Que voulez-vous faire ?',
    'voice.sleep': 'Je repasse en veille. Dis « Navi » quand tu as besoin.',
    'voice.welcome': 'Parfait ! Bienvenue dans l’aventure Navi !',
    'voice.consent.prompt': 'Voulez-vous utiliser l’interaction vocale ? Dites oui ou non.',
    'voice.consent.retry': 'Souhaitez-vous utiliser la voix ? Dites oui ou non.',
    'voice.consent.declined':
      'D’accord. Dites « Navi » ou appuyez sur le micro quand vous voulez réessayer.',
    'voice.empty': 'Je n’ai rien entendu. Réessayez.',
    'voice.yesOrNo': 'Dites oui ou non.',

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
    'time.morning': 'Good morning',
    'time.afternoon': 'Good afternoon',
    'time.evening': 'Good evening',
    'time.night': 'Good evening',

    'nav.greeting.named': '{hello} {name}',
    'nav.greeting.anon': '{hello}',
    'nav.greeting.line2': 'It’s Navi!',
    'nav.search.placeholder': 'Search or enter a URL',
    'nav.sites.recent': 'Your recent sites',
    'nav.sites.start': 'To get started',
    'nav.sites.edit': 'Edit',
    'nav.sites.done': 'Done',
    'nav.sites.hint':
      'Tap a site to rename it, or × to remove it. A removed site comes back if you visit it again.',
    'nav.rename.title': 'Site name',
    'nav.rename.save': 'Save',
    'nav.rename.hint': 'Leave empty to restore the original name',

    'tab.navigate': 'Navigate',
    'tab.navi': 'Navi',
    'tab.scanner': 'Scanner',
    'tab.compte': 'Account',

    'welcome.title': 'Hi, I’m Navi!',
    'welcome.subtitle':
      'I won’t ask you to pick a disability, or to dig through a settings menu. I just watch how you like to use things — and I rearrange the web around that.',
    'welcome.feature.sites': 'Adapts websites',
    'welcome.feature.display': 'Personalises the display',
    'welcome.feature.voice': 'Voice guidance',
    'welcome.cta': 'Let’s go!',
    'welcome.haveAccount': 'Already have an account? Sign in',
    'welcome.hint': 'Say “Navi” or tap to continue',
    'welcome.sound.on': 'Sound is on!',
    'welcome.sound.mute': 'Mute',
    'welcome.sound.unmute': 'Unmute',

    'chat.hero.title': 'Chat with Navi',
    'chat.hero.sub': 'Ask me anything or send me a photo!',
    'chat.status.listening': 'Listening…',
    'chat.status.speaking': 'Answering…',
    'chat.status.typing': 'typing…',
    'chat.status.idle': 'Here, whenever you need me',
    'chat.placeholder': 'Ask me anything…',
    'chat.disclaimer': 'Navi is an AI and can make mistakes.',
    'chat.suggest.joke': 'Tell me a joke',
    'chat.suggest.focus': 'Help me stay focused',
    'chat.suggest.youtube': 'Open YouTube',
    'chat.send': 'Send',
    'chat.stop': 'Stop the answer',
    'chat.stop.hint': 'You can then change your request',
    'chat.interrupted': 'Answer interrupted',

    'voice.exit.0': 'All right, going back to sleep. See you soon!',
    'voice.exit.1': 'Got it, stopping there. Say “Navi” whenever you need me.',
    'voice.exit.2': 'No problem, I’ll leave you to it. See you!',
    'voice.exit.3': 'Okay, pausing. Call me if you need anything.',
    'voice.ok': 'All right.',
    'voice.yes': 'Yes?',
    'voice.yesWhat': 'Yes? What would you like to do?',
    'voice.sleep': 'Going back to sleep. Say “Navi” whenever you need me.',
    'voice.welcome': 'Great! Welcome to Navi!',
    'voice.consent.prompt': 'Would you like to use voice? Say yes or no.',
    'voice.consent.retry': 'Do you want to use voice? Say yes or no.',
    'voice.consent.declined':
      'All right. Say “Navi” or tap the microphone whenever you want to try again.',
    'voice.empty': 'I didn’t hear anything. Please try again.',
    'voice.yesOrNo': 'Say yes or no.',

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
function translate(language, key, params) {
  const lang = LANGUAGES.includes(language) ? language : 'fr';
  const hit = STRINGS[lang]?.[key];
  const fallback = STRINGS.fr[key];
  const template = typeof hit === 'string' ? hit : typeof fallback === 'string' ? fallback : key;
  return params ? fill(template, params) : template;
}

/**
 * `{name}` placeholders.
 *
 * A greeting cannot be assembled by concatenation. French puts the comma after
 * the name and English does not necessarily; « Bonsoir Brahim, c'est Navi ! »
 * and "Good evening Brahim, it's Navi!" differ in more than their words. The
 * whole sentence has to live in the dictionary with slots in it, so a translator
 * can move the slots rather than being handed fragments to reassemble.
 *
 * A placeholder with no matching param is left as-is rather than replaced with
 * `undefined`: a visible `{name}` is a bug report, and the word "undefined" in
 * the middle of a greeting is a mystery.
 */
function fill(template, params) {
  return template.replace(/\{(\w+)\}/g, (whole, name) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole
  );
}

/** Bind `translate` to one language, for a component that has many strings. */
function translatorFor(language) {
  return (key, params) => translate(language, key, params);
}

module.exports = { STRINGS, LANGUAGES, translate, translatorFor };
