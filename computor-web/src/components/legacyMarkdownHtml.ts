/**
 * Course texts are written for the VS Code Markdown preview, which renders
 * HTML, and most of them embed their pictures that way:
 *
 *   <div align="center">
 *   <img src="mediaFiles/plot.png" alt="Plot" width="50%"/>
 *   </div>
 *
 * The web renders Markdown with `skipHtml`, which drops such a block whole —
 * picture, alt text and all (computor-org/issues#563). This rewrites the HTML
 * the course texts use into Markdown first: `<img>` becomes an image, the
 * wrappers `<div>`, `<center>` and `<span>` disappear and `<br>` breaks the
 * line. Fenced code blocks and inline code spans are left as written.
 */

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

function attribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attributes);
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
}

function rewriteHtml(text: string): string {
  return text
    .replace(/<img\b([^>]*?)\/?\s*>/gi, (_whole, attributes: string) => {
      const src = attribute(attributes, 'src');
      if (!src) return '';
      const alt = (attribute(attributes, 'alt') ?? '').replace(/[[\]\\]/g, '\\$&');
      // The angle-bracket destination keeps a file name with spaces one link.
      return `![${alt}](<${src.replace(/[<>\n]/g, '')}>)`;
    })
    .replace(/<\/?(?:div|center|span)\b[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n');
}

/** Rewrite `text` outside inline code spans, which close at the next run of as many backticks. */
function outsideCodeSpans(text: string): string {
  let result = '';
  let plain = '';
  let index = 0;
  while (index < text.length) {
    if (text[index] !== '`') {
      plain += text[index++];
      continue;
    }
    let end = index;
    while (text[end] === '`') end++;
    const ticks = text.slice(index, end);
    const close = new RegExp(`(?<!\`)${ticks}(?!\`)`, 'g');
    close.lastIndex = end;
    const match = close.exec(text);
    if (!match) {
      plain += ticks;
      index = end;
      continue;
    }
    const stop = match.index + ticks.length;
    result += rewriteHtml(plain) + text.slice(index, stop);
    plain = '';
    index = stop;
  }
  return result + rewriteHtml(plain);
}

export function normalizeLegacyHtml(markdown: string): string {
  const out: string[] = [];
  let prose: string[] = [];
  let fence: RegExp | null = null;
  const flush = () => {
    if (prose.length) out.push(outsideCodeSpans(prose.join('\n')));
    prose = [];
  };
  for (const line of markdown.split('\n')) {
    if (fence) {
      out.push(line);
      if (fence.test(line)) fence = null;
      continue;
    }
    const open = FENCE.exec(line);
    if (open) {
      flush();
      fence = new RegExp(`^ {0,3}${open[1][0] === '`' ? '`' : '~'}{${open[1].length},}\\s*$`);
      out.push(line);
      continue;
    }
    prose.push(line);
  }
  flush();
  return out.join('\n');
}
