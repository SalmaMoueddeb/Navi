/**
 * NaviNarrator — spoken feedback for every agent action (PMR).
 */

import naviVoice from '@/components/NaviVoice';
import { getVoicePreferences } from '@/services/voice/voicePreferences';
import { isVoiceConversation } from '@/services/naviChatSession';

class NaviNarrator {
  constructor() {
    this.enabled = true;
    this.verbosity = 'normal';
  }

  applyPreferences(prefs = getVoicePreferences()) {
    this.enabled = prefs.narratorEnabled !== false;
    this.verbosity = prefs.verbosity || 'normal';
  }

  setVerbosity(level) {
    if (['minimal', 'normal', 'detailed'].includes(level)) {
      this.verbosity = level;
    }
  }

  shouldSpeak() {
    this.applyPreferences();
    return this.enabled && isVoiceConversation();
  }

  async _say(text) {
    if (!this.shouldSpeak() || !text) return;
    await naviVoice.speakAside(text);
  }

  async narrateNavigation(url) {
    if (!this.shouldSpeak()) return;
    try {
      const domain = String(url || '')
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .split('/')[0];
      await this._say(domain ? `J'ouvre ${domain}` : "J'ouvre la page.");
    } catch {
      await this._say("J'ouvre la page.");
    }
  }

  async narrateSearch(query) {
    await this._say(`Je recherche ${query}`);
  }

  async narrateSearchResults(count) {
    if (!this.shouldSpeak()) return;
    if (count === 0) await this._say('Aucun résultat trouvé.');
    else if (count === 1) await this._say('Un résultat trouvé.');
    else await this._say(`${count} résultats trouvés.`);
  }

  async narrateFormField(field, value) {
    if (!this.shouldSpeak()) return;
    const messages = {
      email: value ? `Email rempli.` : 'Email rempli.',
      name: value ? `Nom rempli : ${value}` : 'Nom rempli.',
      search: value ? `Recherche : ${value}` : 'Champ de recherche rempli.',
      password: 'Mot de passe rempli.',
      query: value ? `Je tape : ${value}` : 'Je remplis le champ.',
    };
    const key = String(field || '').toLowerCase();
    await this._say(messages[key] || (value ? `Je tape : ${value}` : 'Champ rempli.'));
  }

  async narrateClick(elementDescription) {
    const label = String(elementDescription || 'cet élément').slice(0, 80);
    await this._say(`Je clique sur ${label}`);
  }

  async narrateScroll(direction) {
    if (!this.shouldSpeak() || this.verbosity === 'minimal') return;
    await this._say(`Je fais défiler vers le ${direction || 'bas'}`);
  }

  async narrateError(error) {
    await this._say(`Erreur : ${error || 'une erreur est survenue'}`);
  }

  async narrateFilter(filterType, value) {
    if (!this.shouldSpeak()) return;
    const messages = {
      price: `Filtrage par prix : moins de ${value} euros`,
      rating: `Filtrage par note : ${value} étoiles et plus`,
      brand: `Filtrage par marque : ${value}`,
    };
    await this._say(messages[filterType] || 'Filtre appliqué.');
  }

  async narrateAction(action) {
    if (!this.shouldSpeak() || !action) return;
    const type = String(action.type || '').toLowerCase();
    if (type === 'navigate' || type === 'open') {
      await this.narrateNavigation(action.url || action.href || action.value);
      return;
    }
    if (type === 'type' || type === 'fill') {
      const why = String(action.why || '');
      const isPassword = /password|mot de passe/i.test(why);
      await this.narrateFormField(
        isPassword ? 'password' : 'query',
        isPassword ? '' : String(action.text || action.value || '').slice(0, 60)
      );
      return;
    }
    if (type === 'click' || type === 'submit') {
      await this.narrateClick(action.why || action.name || action.ref || 'le bouton');
      return;
    }
    if (type === 'scroll') {
      await this.narrateScroll(action.direction || 'bas');
      return;
    }
    if (type === 'wait' && this.verbosity === 'detailed') {
      await this._say("J'attends que la page se charge.");
    }
  }
}

export const naviNarrator = new NaviNarrator();
export default naviNarrator;
