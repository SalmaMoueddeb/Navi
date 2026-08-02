/**
 * NAVI — the one place markdown is understood.
 *
 * WHY THIS EXISTS AT ALL. The chat model answers in markdown, because that is
 * what chat models do. Two surfaces then had to deal with it and neither did:
 * `NaviMessageBubble` rendered `message.text` into a plain `<Text>`, so the user
 * read `**Voici les options :**` with the asterisks in it, and
 * `NaviVoice.chatResponse` stripped `[*_#`]` with one regex, so the TTS said
 * "crochet ouvrant Docteur Ben Ali crochet fermant parenthèse h t t p s deux
 * points slash slash…" out loud.
 *
 * WHY ONE MODULE FOR BOTH. Reading and speaking the same reply are two renders
 * of one parse. Keeping them apart is how the bubble ends up showing a link's
 * label while the voice reads its URL — the same message, described two
 * different ways, on a device where the user may only be getting one of them.
 *
 * WHY NOT A LIBRARY. `react-native-markdown-display` pulls in a CommonMark
 * parser for a subset a chat reply actually uses, and it would still leave the
 * speech path unsolved. This handles what the model emits — emphasis, headings,
 * lists, links, code — and deliberately no more.
 *
 * WHY IT IS COMMONJS AND PURE. Same reason as `agentGuards.js`: `npm run check`
 * runs these files under bare node, with no bundler and no React Native. A
 * parser that could only run inside the app is a parser that is never tested.
 *
 * HERMES, NOT V8. No lookbehind assertions anywhere below. Emphasis is scanned
 * by hand rather than with `(?<!\w)\*`, because that regex throws at parse time
 * on some Hermes builds — and a syntax error in a module every bubble imports
 * takes the whole chat down, not just the formatting.
 */

// Emoji and dingbats. Kept for the screen — they carry tone — and dropped for
// speech, where they are read out as their CLDR names ("visage souriant").
const EMOJI_PATTERN =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F000}-\u{1F02F}\u{200D}]/gu;

// Emphasis inside emphasis inside emphasis is already further than any chat
// reply goes, and an unbounded recursion here is reachable from model output.
const MAX_INLINE_DEPTH = 4;

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const FENCE_RE = /^\s*(```|~~~)\s*(\S*)\s*$/;
const RULE_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const BULLET_RE = /^(\s*)[-*+]\s+(.*)$/;
const ORDERED_RE = /^(\s*)(\d{1,3})[.)]\s+(.*)$/;
// `|---|:--:|` and friends. A table's separator row is the one line that is pure
// punctuation, and rendering it as prose is how a table looks like corruption.
const TABLE_SEPARATOR_RE = /^\s*\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$/;

/**
 * One run of text with its styling.
 *
 * `href` is carried on the span rather than on a block, because a link is
 * usually a few words inside a sentence — promoting it to a block would break
 * the sentence around it into three.
 */
function makeSpan(text, style) {
  return {
    text,
    bold: !!style.bold,
    italic: !!style.italic,
    code: !!style.code,
    href: style.href || null,
  };
}

/** Merge adjacent spans that are styled identically, so the renderer emits fewer nodes. */
function coalesce(spans) {
  const out = [];
  for (const span of spans) {
    if (!span.text) continue;
    const last = out[out.length - 1];
    if (
      last &&
      last.bold === span.bold &&
      last.italic === span.italic &&
      last.code === span.code &&
      last.href === span.href
    ) {
      last.text += span.text;
    } else {
      out.push({ ...span });
    }
  }
  return out;
}

/**
 * Find the closing delimiter for an emphasis run opened at `start`.
 *
 * Returns the index of the delimiter, or -1 when it never closes — which is the
 * common case for a lone asterisk in ordinary prose ("2 * 3") and for the half
 * of a `**` that arrives while the reply is still streaming. Both must render as
 * the literal character, not swallow the rest of the message.
 */
function findClosing(text, start, delimiter) {
  let i = start;
  while (i <= text.length - delimiter.length) {
    if (text.startsWith(delimiter, i)) {
      // An escaped delimiter is not a closing one.
      if (text[i - 1] === '\\') {
        i += delimiter.length;
        continue;
      }
      return i;
    }
    i += 1;
  }
  return -1;
}

/**
 * Inline markdown, hand-scanned.
 *
 * `style` is inherited, so `**gras avec `du code`**` comes out bold AND
 * monospaced rather than losing one of the two.
 */
function parseInline(text, style = {}, depth = 0) {
  const spans = [];
  let buffer = '';
  let i = 0;

  const flush = () => {
    if (buffer) {
      spans.push(makeSpan(buffer, style));
      buffer = '';
    }
  };

  const descend = (inner, extra) => {
    flush();
    if (depth >= MAX_INLINE_DEPTH) {
      spans.push(makeSpan(inner, { ...style, ...extra }));
      return;
    }
    for (const span of parseInline(inner, { ...style, ...extra }, depth + 1)) {
      spans.push(span);
    }
  };

  while (i < text.length) {
    const char = text[i];

    // A backslash escape. `\*` is a literal asterisk, and without this the
    // model's own escaping becomes an unclosed emphasis run.
    if (char === '\\' && i + 1 < text.length) {
      buffer += text[i + 1];
      i += 2;
      continue;
    }

    // Code spans first, and their contents are never re-parsed: `**` inside
    // backticks is two asterisks the user asked to see.
    if (char === '`') {
      let ticks = 0;
      while (text[i + ticks] === '`') ticks += 1;
      const fence = '`'.repeat(ticks);
      const close = findClosing(text, i + ticks, fence);
      if (close !== -1) {
        flush();
        spans.push(makeSpan(text.slice(i + ticks, close), { ...style, code: true }));
        i = close + ticks;
        continue;
      }
      buffer += fence;
      i += ticks;
      continue;
    }

    // [libellé](https://…) — the label is what a person reads and what the voice
    // says; the URL goes on the span for the renderer to make tappable.
    if (char === '[') {
      const closeBracket = findClosing(text, i + 1, ']');
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = findClosing(text, closeBracket + 2, ')');
        if (closeParen !== -1) {
          const label = text.slice(i + 1, closeBracket);
          // `(url "titre")` — the title is for a tooltip nothing here has.
          const target = text.slice(closeBracket + 2, closeParen).trim().split(/\s+/)[0];
          descend(label, { href: target || null });
          i = closeParen + 1;
          continue;
        }
      }
      buffer += char;
      i += 1;
      continue;
    }

    if (char === '*' || char === '_') {
      const double = text[i + 1] === char;
      const delimiter = double ? char + char : char;

      // `**` opening a run has to be followed by something other than a space,
      // or "2 ** 3" reads as an emphasis that closes on the next line down.
      const next = text[i + delimiter.length];
      if (next && !/\s/.test(next)) {
        const close = findClosing(text, i + delimiter.length, delimiter);
        if (close !== -1 && close > i + delimiter.length) {
          const inner = text.slice(i + delimiter.length, close);
          descend(inner, double ? { bold: true } : { italic: true });
          i = close + delimiter.length;
          continue;
        }
      }
      buffer += delimiter;
      i += delimiter.length;
      continue;
    }

    buffer += char;
    i += 1;
  }

  flush();
  return coalesce(spans);
}

/**
 * Markdown into blocks a renderer can lay out.
 *
 * Returns `[]` for empty input rather than a single empty paragraph, so the
 * bubble's "still streaming" branch stays distinguishable from "answered with
 * nothing".
 */
function parseMarkdown(input) {
  const source = String(input == null ? '' : input).replace(/\r\n?/g, '\n');
  if (!source.trim()) return [];

  const lines = source.split('\n');
  const blocks = [];

  let paragraph = [];
  let fence = null;
  let code = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const text = paragraph.join(' ').trim();
    paragraph = [];
    if (text) blocks.push({ type: 'paragraph', spans: parseInline(text) });
  };

  for (const line of lines) {
    // Inside a fence everything is literal, including blank lines and anything
    // that would otherwise look like a heading.
    if (fence) {
      const closing = line.match(FENCE_RE);
      if (closing && closing[1] === fence) {
        blocks.push({ type: 'code', text: code.join('\n') });
        fence = null;
        code = [];
      } else {
        code.push(line);
      }
      continue;
    }

    const opening = line.match(FENCE_RE);
    if (opening) {
      flushParagraph();
      fence = opening[1];
      code = [];
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    if (TABLE_SEPARATOR_RE.test(line)) continue;

    if (RULE_RE.test(line)) {
      flushParagraph();
      blocks.push({ type: 'rule' });
      continue;
    }

    const heading = line.match(HEADING_RE);
    if (heading) {
      flushParagraph();
      blocks.push({
        type: 'heading',
        // Clamped to 3: a phone bubble has no room for six distinct sizes, and a
        // model that opens at `####` still means "this is a title".
        level: Math.min(3, heading[1].length),
        spans: parseInline(heading[2].trim()),
      });
      continue;
    }

    const quote = line.match(QUOTE_RE);
    if (quote) {
      flushParagraph();
      blocks.push({ type: 'quote', spans: parseInline(quote[1].trim()) });
      continue;
    }

    const ordered = line.match(ORDERED_RE);
    if (ordered) {
      flushParagraph();
      blocks.push({
        type: 'listItem',
        ordered: true,
        // One level of nesting. Deeper than that and the text column on a phone
        // is too narrow to be worth the indent.
        depth: Math.min(1, Math.floor(ordered[1].length / 2)),
        marker: `${ordered[2]}.`,
        spans: parseInline(ordered[3].trim()),
      });
      continue;
    }

    const bullet = line.match(BULLET_RE);
    if (bullet) {
      flushParagraph();
      blocks.push({
        type: 'listItem',
        ordered: false,
        depth: Math.min(1, Math.floor(bullet[1].length / 2)),
        marker: '•',
        spans: parseInline(bullet[2].trim()),
      });
      continue;
    }

    paragraph.push(line.trim());
  }

  // An unclosed fence is what a code block looks like while it is still
  // streaming in. Emit what arrived rather than dropping it.
  if (fence && code.length) blocks.push({ type: 'code', text: code.join('\n') });
  flushParagraph();

  return blocks;
}

/** The plain text of a span list — what a person would read aloud. */
function spansToText(spans) {
  return spans.map((span) => span.text).join('');
}

/**
 * The same reply, shaped for a speech synthesiser.
 *
 * THE RULES ARE ABOUT PROSODY, NOT PURITY. `expo-speech` pauses on sentence
 * punctuation and on nothing else, so a bulleted list with no full stops is read
 * as one breathless sentence. Every block therefore ends in a terminator, and
 * that is most of what this function does.
 *
 * WHAT IS DROPPED ENTIRELY. Code blocks — a French voice reading
 * `const x = () => {}` produces noise no listener can act on — and horizontal
 * rules, which are a visual device with no spoken equivalent. Emoji go too:
 * they are decoration on screen and a mouthful when spoken.
 */
function markdownToSpeech(input) {
  const blocks = parseMarkdown(input);
  const sentences = [];

  for (const block of blocks) {
    if (block.type === 'rule') continue;

    if (block.type === 'code') {
      // Announced, not read. Silence would leave the listener wondering whether
      // the answer was cut off.
      sentences.push('Il y a un bloc de code à l’écran.');
      continue;
    }

    let text = spansToText(block.spans || []).replace(EMOJI_PATTERN, '');

    // A bare URL is unreadable aloud. `parseInline` already reduced
    // `[libellé](url)` to its label; this catches the ones written raw.
    text = text.replace(/https?:\/\/\S+/g, 'un lien');

    text = text.replace(/\s+/g, ' ').trim();
    if (!text) continue;

    // Ends every block on a terminator so the voice actually stops between a
    // heading and the paragraph under it, and between one list item and the
    // next. Without it the whole reply is one sentence.
    if (!/[.!?…:]$/.test(text)) text += '.';
    sentences.push(text);
  }

  return sentences.join(' ').replace(/\s+/g, ' ').trim();
}

/** The reply as unstyled plain text. For accessibility labels and previews. */
function markdownToPlainText(input) {
  return parseMarkdown(input)
    .filter((block) => block.type !== 'rule')
    .map((block) => (block.type === 'code' ? block.text : spansToText(block.spans || [])))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = {
  parseMarkdown,
  parseInline,
  markdownToSpeech,
  markdownToPlainText,
  spansToText,
  MAX_INLINE_DEPTH,
};
