// ============================================================================
// MOTEUR D'ADAPTATION DE PAGE
// Applique concrètement au DOM de l'onglet actif la réponse de l'agent n8n
// "Page Simplifier" : CSS généré, options de mise en page, éléments à masquer.
// Tout est calculé EN FONCTION DU PROFIL stocké dans le navigateur, et chaque
// adaptation peut être annulée (bouton "Rétablir la page").
// ============================================================================

// CSS de base : donne un sens aux classes posées par applyGlobalAdaptation()
// (aui-high-contrast, aui-dyslexia, aui-large-targets) et à --aui-font-scale.
const AUI_BASE_CSS = `
html { font-size: calc(100% * var(--aui-font-scale, 1)) !important; }
body.aui-high-contrast { background: #000 !important; color: #fff !important; }
body.aui-high-contrast h1, body.aui-high-contrast h2, body.aui-high-contrast h3,
body.aui-high-contrast h4, body.aui-high-contrast h5, body.aui-high-contrast h6,
body.aui-high-contrast p, body.aui-high-contrast li, body.aui-high-contrast span,
body.aui-high-contrast label, body.aui-high-contrast td, body.aui-high-contrast th { color: #fff !important; }
body.aui-high-contrast a { color: #ffd600 !important; text-decoration: underline !important; }
body.aui-high-contrast button, body.aui-high-contrast input,
body.aui-high-contrast select, body.aui-high-contrast textarea { background: #fff !important; color: #000 !important; border: 2px solid #000 !important; }
body.aui-dyslexia, body.aui-dyslexia * { font-family: Verdana, Tahoma, Arial, sans-serif !important; line-height: 1.8 !important; letter-spacing: .05em !important; word-spacing: .12em !important; }
body.aui-large-targets a, body.aui-large-targets button, body.aui-large-targets input,
body.aui-large-targets select, body.aui-large-targets [role="button"] { min-height: 44px !important; min-width: 44px !important; }
`;

function ensureBaseStyle() {
    if (!document.head || document.getElementById('aui-base-style')) return;
    const style = document.createElement('style');
    style.id = 'aui-base-style';
    style.textContent = AUI_BASE_CSS;
    document.head.appendChild(style);
}

// Sélecteurs qu'il est interdit de masquer (contenu essentiel), même si le
// LLM en proposait un par erreur — garde-fou côté extension, en plus de
// celui du workflow n8n ("Build Safe Response").
const AUI_FORBIDDEN_HIDE = new Set([
    'html', 'body', 'main', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'a', 'img',
    'article', 'section', 'div', 'span', 'ul', 'ol', 'li', 'table', 'thead',
    'tbody', 'form', 'input', 'textarea', 'select', 'button', 'label', 'video',
    'audio', 'canvas', '*', ':root'
]);

function isSafeHideSelector(sel) {
    if (typeof sel !== 'string') return false;
    const s = sel.trim();
    if (!s || s.length > 150) return false;
    if (/[{}<>;]/.test(s)) return false; // empêche l'injection de règles CSS
    if (AUI_FORBIDDEN_HIDE.has(s.toLowerCase())) return false;
    // Balise "nue" interdite (ex: 'p', 'div'), mais sélecteur qualifié ok
    // (ex: 'div.encart-pub', 'nav:not([role="main"])')
    const first = s.toLowerCase().split(/[\s>+~:\[#.]/, 1)[0];
    if (first && AUI_FORBIDDEN_HIDE.has(first) && !/[#.:\[]/.test(s)) return false;
    return true;
}

// Nettoie le CSS renvoyé par le LLM avant injection dans la page.
function sanitizeCss(css) {
    const raw = String(css || '').slice(0, 8000);
    // On refuse tout CSS qui masquerait la page entière
    if (/(^|[^\w-])(html|body|main)\s*[,{][^}]*display\s*:\s*none/i.test(raw)) return '';
    return raw
        .replace(/<\/style/gi, '')
        .replace(/@import[^;}]+;?/gi, '')
        .replace(/expression\s*\([^)]*\)/gi, '')
        .replace(/url\s*\(\s*['"]?\s*javascript:[^)]*\)/gi, '')
        .replace(/behavior\s*:[^;}]+;?/gi, '');
}

// CSS déduit des options de mise en page + du profil stocké dans le navigateur.
function buildLayoutCss(layout = {}, profile = {}) {
    const css = [];
    if (layout.columns === 1) {
        css.push('main, article, [role="main"] { max-width: 78ch !important; margin-left: auto !important; margin-right: auto !important; float: none !important; }');
    }
    if (layout.largeButtons) {
        css.push('button, input[type="button"], input[type="submit"], [role="button"] { min-height: 48px !important; padding: 12px 22px !important; font-size: 1.05rem !important; }');
    }
    if (layout.increasedSpacing) {
        css.push('p, li, td, th { line-height: 1.9 !important; margin-bottom: .9em !important; }');
        css.push('h1, h2, h3, h4, h5, h6 { margin-top: 1.2em !important; margin-bottom: .6em !important; }');
    }
    if (layout.hideNonEssential) {
        css.push('iframe[src*="doubleclick" i], iframe[src*="/ads" i], ins, [class*="cookie-banner" i], [id*="cookie-banner" i] { display: none !important; }');
    }
    if (profile.highContrast) {
        css.push('img, video { filter: contrast(1.1); }');
    }
    if (profile.type === 'dyslexia' || profile.type === 'elderly') {
        css.push('* { animation: none !important; transition: none !important; scroll-behavior: auto !important; }');
    }
    return css.join('\n');
}

// Point d'entrée appelé après la réponse du webhook /simplify-page.
function applyPageAdaptation(adaptation) {
    if (!adaptation || typeof adaptation !== 'object') return false;

    ensureBaseStyle();
    applyGlobalAdaptation(userProfile); // réaffirme le profil stocké (taille, contraste...)

    const hideSelectors = (Array.isArray(adaptation.elementsToHideSelectors) ? adaptation.elementsToHideSelectors : [])
        .filter(isSafeHideSelector)
        .slice(0, 20);

    const cssBlocks = [
        '/* Adaptation générée selon le profil navigateur : ' + (userProfile.type || 'standard') + ' */',
        buildLayoutCss(adaptation.layout || {}, userProfile),
        sanitizeCss(adaptation.cssOverrides),
        hideSelectors.length ? hideSelectors.join(',\n') + ' { display: none !important; }' : ''
    ].filter(Boolean).join('\n');

    let styleEl = document.getElementById('aui-page-adaptation');
    if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'aui-page-adaptation';
        (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = cssBlocks;

    showAdaptationBadge(adaptation);
    return true;
}

// Petit badge flottant : confirme l'adaptation et permet de l'annuler.
function showAdaptationBadge(adaptation) {
    const old = document.getElementById('aui-adaptation-badge');
    if (old) old.remove();

    const badge = document.createElement('div');
    badge.id = 'aui-adaptation-badge';
    badge.setAttribute('role', 'status');
    badge.style.cssText = 'position:fixed;bottom:16px;left:16px;z-index:2147483645;display:flex;gap:8px;align-items:center;background:#1a1a2e;color:#fff;padding:8px 12px;border-radius:24px;font:14px/1.4 Arial,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35);';

    const label = document.createElement('span');
    label.textContent = '♿ Page adaptée' + (adaptation.readingLevel ? ' · ' + adaptation.readingLevel : '');

    const undo = document.createElement('button');
    undo.type = 'button';
    undo.textContent = 'Rétablir la page';
    undo.style.cssText = 'background:#fff;color:#1a1a2e;border:none;border-radius:16px;padding:4px 10px;cursor:pointer;font:inherit;';
    undo.onclick = () => resetPageAdaptation(true);

    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.textContent = '✕';
    dismiss.setAttribute('aria-label', 'Masquer ce badge (l’adaptation reste active)');
    dismiss.style.cssText = 'background:transparent;color:#fff;border:none;cursor:pointer;font:inherit;';
    dismiss.onclick = () => badge.remove();

    badge.append(label, undo, dismiss);
    document.body.appendChild(badge);
}

// Annule l'adaptation : la page retrouve son affichage d'origine.
function resetPageAdaptation(announce = false) {
    document.getElementById('aui-page-adaptation')?.remove();
    document.getElementById('aui-adaptation-badge')?.remove();
    if (announce && interactionMode === 'voice') {
        readText("La page est revenue à son affichage d'origine.");
    }
}