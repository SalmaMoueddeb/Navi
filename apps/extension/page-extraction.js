// ============================================================================
// EXTRACTION DU CONTENU DE LA PAGE (HTML + CSS)
// Utilisé pour envoyer le contexte réel de la page active au workflow n8n
// "Router", qui le transmet ensuite à l'agent "Page Simplifier" afin qu'il
// propose une nouvelle structure et un nouveau visuel adaptés au profil
// d'accessibilité de l'utilisateur.
// ============================================================================
function getPageHtmlAndCss() {
    const html = document.documentElement.outerHTML;

    let css = '';
    try {
        css = Array.from(document.styleSheets)
            .map((sheet) => {
                try {
                    return Array.from(sheet.cssRules || [])
                        .map((rule) => rule.cssText)
                        .join('\n');
                } catch (e) {
                    // Feuille de style cross-origin : cssRules est inaccessible
                    // (restriction du navigateur), on l'ignore simplement.
                    return '';
                }
            })
            .join('\n')
            .slice(0, 20000); // budget raisonnable pour ne pas surcharger le payload envoyé au Router
    } catch (e) {
        css = '';
    }

    return { html, css };
}
