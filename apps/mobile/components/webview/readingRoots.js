/**
 * WHICH PART OF THE PAGE IS THE ARTICLE — one answer, used twice.
 *
 * `READER_EXTRACT_SCRIPT` lifts the text out; `buildAdaptationScript` restyles
 * it in place. They must agree: if they pick different nodes, "Lecture" and
 * "Adapter" show different articles on the same page and neither is obviously
 * wrong. Two hand-kept copies is how the backend planner lost its Groq tier, so
 * this is a string interpolated into both rather than a function written twice.
 *
 * Injected source, so the constraints of a template literal apply: no backticks,
 * and every regex backslash doubled.
 */
export const READING_ROOTS_JS = `
    function pickReadingRoots() {
      var preferred = document.querySelectorAll('main, [role="main"]');
      var roots = [];
      var i;
      if (preferred.length) {
        for (i = 0; i < preferred.length; i++) roots.push(preferred[i]);
      } else {
        // Outermost only. Nested articles on news sites must not each become a
        // column, or the grid collapses into soup.
        var articles = document.querySelectorAll('article');
        for (i = 0; i < articles.length; i++) {
          var art = articles[i];
          var nest = false;
          var p = art.parentElement;
          while (p) {
            if (p.tagName === 'ARTICLE' || p.tagName === 'MAIN' || (p.getAttribute && p.getAttribute('role') === 'main')) {
              nest = true;
              break;
            }
            p = p.parentElement;
          }
          if (!nest) roots.push(art);
        }
      }

      // DIV SOUP — most of the French web. Without this, a page with no
      // landmark got the floor scale and a cream background and nothing else:
      // no reading column, no line height, no spacing. Adapter looked like it
      // had done almost nothing, on exactly the dense administrative pages
      // where it was needed most.
      //
      // The node with the most text per link. An article is text with a few
      // links; a nav is links with almost no text. The ratio separates them
      // without guessing at class names, and it is measured on the page rather
      // than inferred — the same reasoning as the sticky-oversize rule.
      //
      // A HIGH BAR ON PURPOSE. Restyling the wrong node is worse than restyling
      // none: the reader loses the layout AND gains no column. Below the
      // threshold we return nothing and the page keeps its own structure.
      if (!roots.length && document.body) {
        var best = null;
        var bestScore = 0;
        var candidates = document.body.querySelectorAll('div, section, td');
        for (var c = 0; c < candidates.length && c < 600; c++) {
          var el = candidates[c];
          var text = (el.innerText || '').trim();
          if (text.length < 400) continue;
          var links = el.querySelectorAll('a').length;
          var score = text.length / (links + 1);
          if (score > bestScore) { bestScore = score; best = el; }
        }
        if (best && bestScore >= 120) roots.push(best);
      }

      return roots;
    }
`;
