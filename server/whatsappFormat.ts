const UNICODE_FRACTIONS: Record<string, string> = {
  '1/2': '½',
  '1/3': '⅓',
  '2/3': '⅔',
  '1/4': '¼',
  '3/4': '¾',
  '1/5': '⅕',
  '2/5': '⅖',
  '3/5': '⅗',
  '4/5': '⅘',
  '1/6': '⅙',
  '5/6': '⅚',
  '1/8': '⅛',
  '3/8': '⅜',
  '5/8': '⅝',
  '7/8': '⅞',
};

const SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  'n': 'ⁿ',
};

const SUBSCRIPT_MAP: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
};

function toSuperscript(expr: string): string {
  return expr
    .split('')
    .map((ch) => SUPERSCRIPT_MAP[ch] ?? ch)
    .join('');
}

function toSubscript(expr: string): string {
  return expr
    .split('')
    .map((ch) => SUBSCRIPT_MAP[ch] ?? ch)
    .join('');
}

/**
 * Extracts a balanced `{...}` group starting at `startIndex` (which must point at `{`).
 */
function readBracedGroup(input: string, startIndex: number): { content: string; endIndex: number } | null {
  if (input[startIndex] !== '{') return null;
  let depth = 0;
  for (let i = startIndex; i < input.length; i += 1) {
    if (input[i] === '{') depth += 1;
    else if (input[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return { content: input.slice(startIndex + 1, i), endIndex: i + 1 };
      }
    }
  }
  return null;
}

function replaceFractions(input: string): string {
  let out = input;
  let safety = 0;
  while (safety < 25) {
    safety += 1;
    const idx = out.indexOf('\\frac');
    if (idx === -1) {
      const dIdx = out.indexOf('\\dfrac');
      if (dIdx === -1) break;
      out = out.slice(0, dIdx) + '\\frac' + out.slice(dIdx + 6);
      continue;
    }
    let cursor = idx + 5;
    while (cursor < out.length && out[cursor] === ' ') cursor += 1;
    const num = readBracedGroup(out, cursor);
    if (!num) break;
    cursor = num.endIndex;
    while (cursor < out.length && out[cursor] === ' ') cursor += 1;
    const den = readBracedGroup(out, cursor);
    if (!den) break;

    const cleanNum = cleanLatexFragment(num.content).trim();
    const cleanDen = cleanLatexFragment(den.content).trim();
    const simpleKey = `${cleanNum}/${cleanDen}`;
    const replacement =
      UNICODE_FRACTIONS[simpleKey] ??
      (cleanNum.includes(' ') || cleanDen.includes(' ')
        ? `(${cleanNum}) / (${cleanDen})`
        : `${cleanNum}/${cleanDen}`);

    out = out.slice(0, idx) + replacement + out.slice(den.endIndex);
  }
  return out;
}

function replaceWrapperCommands(input: string, cmd: string): string {
  let out = input;
  let safety = 0;
  while (safety < 30) {
    safety += 1;
    const idx = out.indexOf(cmd);
    if (idx === -1) break;
    let cursor = idx + cmd.length;
    while (cursor < out.length && out[cursor] === ' ') cursor += 1;
    const group = readBracedGroup(out, cursor);
    if (!group) break;
    out = out.slice(0, idx) + group.content + out.slice(group.endIndex);
  }
  return out;
}

function replaceSqrt(input: string): string {
  let out = input;
  let safety = 0;
  while (safety < 20) {
    safety += 1;
    const idx = out.indexOf('\\sqrt');
    if (idx === -1) break;
    let cursor = idx + 5;
    while (cursor < out.length && out[cursor] === ' ') cursor += 1;
    const group = readBracedGroup(out, cursor);
    if (!group) break;
    const inner = cleanLatexFragment(group.content).trim();
    const formatted = inner.length <= 2 && /^[a-zA-Z0-9]+$/.test(inner) ? `√${inner}` : `√(${inner})`;
    out = out.slice(0, idx) + formatted + out.slice(group.endIndex);
  }
  return out;
}

function cleanLatexFragment(raw: string): string {
  let s = raw;
  for (const cmd of ['\\text', '\\mathrm', '\\mathbf', '\\textbf', '\\textit', '\\mathit', '\\operatorname']) {
    s = replaceWrapperCommands(s, cmd);
  }
  s = replaceFractions(s);
  s = replaceSqrt(s);

  s = s
    .replace(/\\left\s*/g, '')
    .replace(/\\right\s*/g, '')
    .replace(/\\times/g, '×')
    .replace(/\\cdot/g, '·')
    .replace(/\\div/g, '÷')
    .replace(/\\pm/g, '±')
    .replace(/\\mp/g, '∓')
    .replace(/\\leq|\\le\b/g, '≤')
    .replace(/\\geq|\\ge\b/g, '≥')
    .replace(/\\neq|\\ne\b/g, '≠')
    .replace(/\\approx/g, '≈')
    .replace(/\\equiv/g, '≡')
    .replace(/\\infty/g, '∞')
    .replace(/\\pi\b/g, 'π')
    .replace(/\\theta\b/g, 'θ')
    .replace(/\\alpha\b/g, 'α')
    .replace(/\\beta\b/g, 'β')
    .replace(/\\gamma\b/g, 'γ')
    .replace(/\\Delta\b/g, 'Δ')
    .replace(/\\delta\b/g, 'δ')
    .replace(/\\sum\b/g, '∑')
    .replace(/\\int\b/g, '∫')
    .replace(/\\Rightarrow/g, '⇒')
    .replace(/\\rightarrow|\\to\b/g, '→')
    .replace(/\\leftrightarrow/g, '↔')
    .replace(/\\degree|\^\\circ|\^\{\\circ\}/g, '°')
    .replace(/\\%/g, '%')
    .replace(/\\quad|\\qquad|\\,|\\;|\\!/g, ' ')
    .replace(/\^\{([0-9+\-n]+)\}/g, (_, exp: string) => toSuperscript(exp))
    .replace(/\^([0-9n])(?![0-9])/g, (_, exp: string) => toSuperscript(exp))
    .replace(/_\{([0-9+\-]+)\}/g, (_, sub: string) => toSubscript(sub))
    .replace(/_([0-9])(?![0-9])/g, (_, sub: string) => toSubscript(sub));

  return s.replace(/[ \t]{2,}/g, ' ');
}

/**
 * Converts AI Markdown + LaTeX output into crisp, Meta-AI-quality WhatsApp text:
 * - Removes raw LaTeX delimiters (`$$`, `$...$`, `\[...\]`, `\(...\)`) while preserving currency (`$50`)
 * - Converts `\frac`, `\text`, `\times`, `\sqrt`, powers, and Greek/comparison symbols to clean Unicode
 * - Converts `### Heading` and `**bold**` to native WhatsApp `*bold*` and drops horizontal rules (`---`)
 */
export function formatTextForWhatsApp(raw: string): string {
  if (!raw) return '';
  let text = raw.replace(/\r\n/g, '\n');

  // 1. Display math blocks $$...$$ and \[...\]
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr: string) => cleanLatexFragment(expr).trim());
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, expr: string) => cleanLatexFragment(expr).trim());
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_, expr: string) => cleanLatexFragment(expr).trim());

  // 2. Inline math $...$ (only when it contains math/LaTeX characters so currency like "$50 and $10" is untouched)
  text = text.replace(/\$([^$\n]+?)\$/g, (full, expr: string) => {
    const looksLikeMath = /[\\=+\-*/^_{}]|[a-zA-Z]/.test(expr) && !/^\d+(?:\.\d{1,2})?\s/.test(expr);
    if (!looksLikeMath) return full;
    return cleanLatexFragment(expr).trim();
  });

  // 3. Catch any bare LaTeX commands left outside delimiters
  if (/\\[a-zA-Z]+/.test(text)) {
    text = cleanLatexFragment(text);
  }

  // 4. Clean Markdown headings, rules, and bold markers into native WhatsApp styling
  const lines = text.split('\n').map((rawLine) => {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    // Remove standalone horizontal rules (---, ***, ___)
    if (/^([-*_]){3,}$/.test(trimmed)) return '';

    // Convert Markdown headings (### *Question:* -> *Question:*)
    const headingMatch = trimmed.match(/^#{1,6}\s+(.*)$/);
    if (headingMatch) {
      const inner = headingMatch[1]
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/^\*(.+?)\*$/, '$1')
        .trim();
      return inner ? `*${inner}*` : '';
    }

    // Convert **bold** to WhatsApp *bold*
    return line
      .replace(/\*\*(.+?)\*\*/g, '*$1*')
      .replace(/__(.+?)__/g, '*$1*')
      .replace(/\*\s*\*/g, '*')
      .replace(/`([^`\n]+)`/g, '$1');
  });

  text = lines.join('\n');

  // Fix awkward double/spaced asterisks around bold phrases
  text = text
    .replace(/\*{2,}([^*\n]+?)\*{2,}/g, '*$1*')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}
