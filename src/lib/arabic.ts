import { RE2JS } from 're2js';

export type WordFilterMatchType = 'exact' | 'substring' | 'regex';
export type WordFilterAction = 'replace' | 'block' | 'warn' | 'mute' | 'ban';

export interface WordFilterRule {
  id: number;
  pattern: string;
  normalizedPattern?: string | null;
  matchType: WordFilterMatchType;
  action: WordFilterAction;
  replacement?: string | null;
  muteDurationMinutes?: number | null;
  isActive: boolean;
}

export interface WordFilterMatchItem {
  filterId: number;
  pattern: string;
  action: WordFilterAction;
}

export interface WordFilterResult {
  matched: boolean;
  blocked: boolean;
  highestAction: WordFilterAction | null;
  muteDurationMinutes: number | null;
  sanitizedText: string;
  matches: WordFilterMatchItem[];
}

export interface NormalizeOptions {
  normalizeTaaMarbuta?: boolean;
  collapseRepeatedChars?: boolean;
  preserveWhitespace?: boolean;
}

const ZERO_WIDTH_RE =
  /[\u00AD\u0300-\u036F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFE00-\uFE0F\uFEFF]/g;
const DIACRITICS_TATWEEL_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const ARABIC_LETTER_RE = /[\u0621-\u064A\u066E-\u06D3\u06D5\u06EE-\u06FF]/;
const DIGIT_RE = /[0-9\u0660-\u0669\u06F0-\u06F9]/;
const PICTOGRAPH_RE =
  /[\p{Extended_Pictographic}\uFE00-\uFE0F\u20E3\u{1F1E6}-\u{1F1FF}]/u;
const SEPARATOR_IN_WORD_RE = /[.,:;?؟"'`•·—–…_\-*+~،؛|/\\!@#$%^&()[\]{}<>=«»]+/g;
const MAX_REGEX_PATTERN_LENGTH = 200;
const MAX_REGEX_INPUT_LENGTH = 8000;
const MAX_RE2_PROGRAM_SIZE = 500;
const MAX_REGEX_CACHE_SIZE = 256;
const UNSUPPORTED_JS_BACKREF_RE = /(?:^|[^\\])(?:\\\\)*\\(?:[kK]<|[89])/;
const compiledRegexCache = new Map<string, RE2JS | null>();

function mapArabicChar(ch: string, normalizeTaaMarbuta: boolean): string {
  switch (ch) {
    case 'أ':
    case 'إ':
    case 'آ':
    case 'ٱ':
    case 'ٲ':
    case 'ٳ':
    case 'ٵ':
      return 'ا';
    case 'ة':
      return normalizeTaaMarbuta ? 'ه' : 'ة';
    case '\u06BE': // ھ Heh Doachashmee
    case '\u06C0': // ۀ Heh with Yeh above
    case '\u06C1': // ہ Heh Goal
    case '\u06D5': // ە Ae
      return 'ه';
    case 'ى':
    case 'ی':
    case 'ئ':
    case '\u06D0': // ې Pashto Yeh
    case '\u06D2': // ے Yeh Barree
      return 'ي';
    case 'ؤ':
      return 'و';
    case 'ک':
    case '\u06AA': // ڪ Swash Kaf
    case '\u06AB': // ګ Kaf with ring
      return 'ك';
    default:
      return ch >= 'A' && ch <= 'Z' ? ch.toLowerCase() : ch;
  }
}

export function normalizeArabicText(
  input: string,
  opts: NormalizeOptions = {}
): string {
  const {
    normalizeTaaMarbuta = true,
    collapseRepeatedChars = false,
    preserveWhitespace = false,
  } = opts;

  const nfkc = input.normalize('NFKC');
  let out = '';
  for (const ch of nfkc) {
    if (ZERO_WIDTH_RE.test(ch)) {
      ZERO_WIDTH_RE.lastIndex = 0;
      continue;
    }
    ZERO_WIDTH_RE.lastIndex = 0;
    if (DIACRITICS_TATWEEL_RE.test(ch)) {
      DIACRITICS_TATWEEL_RE.lastIndex = 0;
      continue;
    }
    DIACRITICS_TATWEEL_RE.lastIndex = 0;
    out += mapArabicChar(ch, normalizeTaaMarbuta);
  }

  if (collapseRepeatedChars) {
    out = out.replace(/(.)\1+/gu, '$1');
  }

  if (!preserveWhitespace) {
    out = out.replace(/\s+/g, ' ').trim();
  }

  return out;
}

export function normalizeArabicIdentifier(input: string): string {
  return normalizeArabicText(input, {
    normalizeTaaMarbuta: true,
    collapseRepeatedChars: false,
    preserveWhitespace: false,
  }).replace(/[\s._\-]+/g, '');
}

export interface NormalizedMappedView {
  text: string;
  origStarts: number[];
  origEnds: number[];
}

function splitToNormalizedUnits(
  input: string,
  normalizeTaaMarbuta = true
): NormalizedMappedView {
  // Walk original string grapheme/codepoint offsets while preserving NFKC compatibility mapping
  let text = '';
  const origStarts: number[] = [];
  const origEnds: number[] = [];

  for (let i = 0; i < input.length; ) {
    const cp = input.codePointAt(i)!;
    const rawChar = String.fromCodePoint(cp);
    const nextIdx = i + rawChar.length;

    if (ZERO_WIDTH_RE.test(rawChar)) {
      ZERO_WIDTH_RE.lastIndex = 0;
      i = nextIdx;
      continue;
    }
    ZERO_WIDTH_RE.lastIndex = 0;

    if (DIACRITICS_TATWEEL_RE.test(rawChar)) {
      DIACRITICS_TATWEEL_RE.lastIndex = 0;
      i = nextIdx;
      continue;
    }
    DIACRITICS_TATWEEL_RE.lastIndex = 0;

    const compat = rawChar.normalize('NFKC');
    for (const c of compat) {
      if (ZERO_WIDTH_RE.test(c) || DIACRITICS_TATWEEL_RE.test(c)) {
        ZERO_WIDTH_RE.lastIndex = 0;
        DIACRITICS_TATWEEL_RE.lastIndex = 0;
        continue;
      }
      ZERO_WIDTH_RE.lastIndex = 0;
      DIACRITICS_TATWEEL_RE.lastIndex = 0;

      const mapped = mapArabicChar(c, normalizeTaaMarbuta);
      text += mapped;
      for (let u = 0; u < mapped.length; u++) {
        origStarts.push(i);
        origEnds.push(nextIdx);
      }
    }

    i = nextIdx;
  }

  return { text, origStarts, origEnds };
}

function buildStandardView(base: NormalizedMappedView): NormalizedMappedView {
  let text = '';
  const origStarts: number[] = [];
  const origEnds: number[] = [];

  let prevSpace = true;
  for (let i = 0; i < base.text.length; i++) {
    const ch = base.text[i];
    if (/\s/.test(ch)) {
      if (!prevSpace) {
        text += ' ';
        origStarts.push(base.origStarts[i]);
        origEnds.push(base.origEnds[i]);
        prevSpace = true;
      }
    } else {
      text += ch;
      origStarts.push(base.origStarts[i]);
      origEnds.push(base.origEnds[i]);
      prevSpace = false;
    }
  }

  if (text.endsWith(' ')) {
    text = text.slice(0, -1);
    origStarts.pop();
    origEnds.pop();
  }

  return { text, origStarts, origEnds };
}

function isInterleavedNoiseCodePoint(ch: string): boolean {
  return DIGIT_RE.test(ch) || PICTOGRAPH_RE.test(ch);
}

function prevCodePointBefore(str: string, idx: number): string | null {
  if (idx <= 0) return null;
  const low = str.charCodeAt(idx - 1);
  if (idx >= 2 && low >= 0xdc00 && low <= 0xdfff) {
    const high = str.charCodeAt(idx - 2);
    if (high >= 0xd800 && high <= 0xdbff) {
      return str.slice(idx - 2, idx);
    }
  }
  return str[idx - 1];
}

function isPureNoiseToken(chars: string): boolean {
  if (!chars) return false;
  for (let i = 0; i < chars.length; ) {
    const cp = chars.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    if (!isInterleavedNoiseCodePoint(ch)) return false;
    i += ch.length;
  }
  return true;
}

function extractSingleArabicToken(tok: {
  chars: string;
  starts: number[];
  ends: number[];
}): {
  char: string;
  start: number;
  end: number;
  hasLeadingNoise: boolean;
} | null {
  let arabicChar = '';
  let arabicIdx = -1;
  let count = 0;

  for (let i = 0; i < tok.chars.length; ) {
    const cp = tok.chars.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    if (ARABIC_LETTER_RE.test(ch)) {
      count++;
      if (count > 1) return null;
      arabicChar = ch;
      arabicIdx = i;
    } else if (!isInterleavedNoiseCodePoint(ch)) {
      return null;
    }
    i += ch.length;
  }

  if (count !== 1 || arabicIdx < 0) return null;
  return {
    char: arabicChar,
    start: tok.starts[arabicIdx],
    end: tok.ends[arabicIdx],
    hasLeadingNoise: arabicIdx > 0,
  };
}

function buildDeobfuscatedView(base: NormalizedMappedView): NormalizedMappedView {
  // Step 1: Remove intra-word obfuscation separators (., _, -, *, etc.) and collapse whitespace
  let step1Text = '';
  const step1Starts: number[] = [];
  const step1Ends: number[] = [];

  for (let i = 0; i < base.text.length; i++) {
    const ch = base.text[i];
    if (SEPARATOR_IN_WORD_RE.test(ch)) {
      SEPARATOR_IN_WORD_RE.lastIndex = 0;
      continue;
    }
    SEPARATOR_IN_WORD_RE.lastIndex = 0;

    if (/\s/.test(ch)) {
      if (step1Text.length > 0 && !step1Text.endsWith(' ')) {
        step1Text += ' ';
        step1Starts.push(base.origStarts[i]);
        step1Ends.push(base.origEnds[i]);
      }
      continue;
    }

    step1Text += ch;
    step1Starts.push(base.origStarts[i]);
    step1Ends.push(base.origEnds[i]);
  }
  if (step1Text.endsWith(' ')) {
    step1Text = step1Text.slice(0, -1);
    step1Starts.pop();
    step1Ends.pop();
  }

  // Step 1b: Strip digits and emojis/pictographs directly sandwiched between Arabic letters
  // (e.g. "ك1ل2ب" -> "كلب", "ا😀ح😀ت😀ي😀ا😀ل" -> "احتيال") while keeping standalone numbers
  // ("عام 2026") and leading/trailing attached emojis ("😀كلب", "كلب😀") intact.
  let step1bText = '';
  const step1bStarts: number[] = [];
  const step1bEnds: number[] = [];

  for (let i = 0; i < step1Text.length; ) {
    const cp = step1Text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    if (isInterleavedNoiseCodePoint(ch)) {
      let j = i + ch.length;
      while (j < step1Text.length) {
        const nextNoiseCp = step1Text.codePointAt(j)!;
        const nextNoiseCh = String.fromCodePoint(nextNoiseCp);
        if (!isInterleavedNoiseCodePoint(nextNoiseCh)) break;
        j += nextNoiseCh.length;
      }
      const prevCh = prevCodePointBefore(step1Text, i);
      const nextCh =
        j < step1Text.length
          ? String.fromCodePoint(step1Text.codePointAt(j)!)
          : null;
      const prevIsArabic = prevCh !== null && ARABIC_LETTER_RE.test(prevCh);
      const nextIsArabic = nextCh !== null && ARABIC_LETTER_RE.test(nextCh);
      if (prevIsArabic && nextIsArabic) {
        i = j;
        continue;
      }
      for (let k = i; k < j; k++) {
        step1bText += step1Text[k];
        step1bStarts.push(step1Starts[k]);
        step1bEnds.push(step1Ends[k]);
      }
      i = j;
      continue;
    }

    for (let k = i; k < i + ch.length; k++) {
      step1bText += step1Text[k];
      step1bStarts.push(step1Starts[k]);
      step1bEnds.push(step1Ends[k]);
    }
    i += ch.length;
  }

  // Step 2: Join runs of 2+ single-character Arabic tokens separated by spaces
  // and optional interleaved numeric/emoji noise tokens (e.g. "ك ل م ة", "ا 1 ح 2 ت 3 ي 4 ا 5 ل",
  // "ا 😀 ح 😀 ت") without joining multi-letter words or swallowing leading/trailing emojis.
  const tokens: Array<{ chars: string; starts: number[]; ends: number[] }> = [];
  let idx = 0;
  while (idx < step1bText.length) {
    if (step1bText[idx] === ' ') {
      idx++;
      continue;
    }
    const startIdx = idx;
    while (idx < step1bText.length && step1bText[idx] !== ' ') {
      idx++;
    }
    tokens.push({
      chars: step1bText.slice(startIdx, idx),
      starts: step1bStarts.slice(startIdx, idx),
      ends: step1bEnds.slice(startIdx, idx),
    });
  }

  let step2Text = '';
  const step2Starts: number[] = [];
  const step2Ends: number[] = [];

  for (let t = 0; t < tokens.length; ) {
    const first = extractSingleArabicToken(tokens[t]);
    if (first && !first.hasLeadingNoise) {
      const arabicRun = [first];
      let lastArabicTokenIdx = t;
      let cursor = t + 1;
      while (cursor < tokens.length) {
        let nextIdx = cursor;
        while (nextIdx < tokens.length && isPureNoiseToken(tokens[nextIdx].chars)) {
          nextIdx++;
        }
        if (nextIdx >= tokens.length) break;
        const cand = extractSingleArabicToken(tokens[nextIdx]);
        if (!cand) break;
        arabicRun.push(cand);
        lastArabicTokenIdx = nextIdx;
        cursor = nextIdx + 1;
      }

      if (arabicRun.length >= 2) {
        if (step2Text.length > 0) {
          step2Text += ' ';
          step2Starts.push(arabicRun[0].start);
          step2Ends.push(arabicRun[0].start);
        }
        for (const item of arabicRun) {
          step2Text += item.char;
          step2Starts.push(item.start);
          step2Ends.push(item.end);
        }
        t = lastArabicTokenIdx + 1;
        continue;
      }
    }

    if (step2Text.length > 0) {
      step2Text += ' ';
      step2Starts.push(tokens[t].starts[0]);
      step2Ends.push(tokens[t].starts[0]);
    }
    step2Text += tokens[t].chars;
    step2Starts.push(...tokens[t].starts);
    step2Ends.push(...tokens[t].ends);
    t++;
  }

  // Step 3: Collapse 3+ consecutive identical code points (e.g. "ككككلب" -> "كلب")
  // while keeping UTF-16 surrogate pairs intact and origStarts/origEnds length-aligned.
  let finalText = '';
  const finalStarts: number[] = [];
  const finalEnds: number[] = [];

  for (let i = 0; i < step2Text.length; ) {
    const cp = step2Text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const charLen = ch.length;
    let j = i + charLen;
    while (j < step2Text.length) {
      const nextCp = step2Text.codePointAt(j)!;
      if (nextCp !== cp) break;
      j += String.fromCodePoint(nextCp).length;
    }
    const runCodePoints = (j - i) / charLen;
    if (runCodePoints >= 2 && ch !== ' ') {
      finalText += ch;
      for (let u = 0; u < charLen; u++) {
        finalStarts.push(step2Starts[i]);
        finalEnds.push(step2Ends[j - 1]);
      }
    } else {
      for (let k = i; k < j; k++) {
        finalText += step2Text[k];
        finalStarts.push(step2Starts[k]);
        finalEnds.push(step2Ends[k]);
      }
    }
    i = j;
  }

  return { text: finalText, origStarts: finalStarts, origEnds: finalEnds };
}

const ACTION_SEVERITY: Record<WordFilterAction, number> = {
  replace: 1,
  warn: 2,
  block: 3,
  mute: 4,
  ban: 5,
};

function findAllSubstrings(
  view: NormalizedMappedView,
  needle: string
): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  if (!needle) return ranges;

  let pos = 0;
  while (pos <= view.text.length - needle.length) {
    const found = view.text.indexOf(needle, pos);
    if (found === -1) break;
    const origStart = view.origStarts[found];
    const origEnd = view.origEnds[found + needle.length - 1];
    if (origStart !== undefined && origEnd !== undefined && origEnd > origStart) {
      ranges.push({ start: origStart, end: origEnd });
    }
    pos = found + needle.length;
  }
  return ranges;
}

function findExactTokenMatches(
  view: NormalizedMappedView,
  needle: string
): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  if (!needle) return ranges;

  let i = 0;
  while (i < view.text.length) {
    if (view.text[i] === ' ') {
      i++;
      continue;
    }
    const start = i;
    while (i < view.text.length && view.text[i] !== ' ') {
      i++;
    }
    const token = view.text.slice(start, i);
    if (token === needle) {
      const origStart = view.origStarts[start];
      const origEnd = view.origEnds[i - 1];
      if (origStart !== undefined && origEnd !== undefined && origEnd > origStart) {
        ranges.push({ start: origStart, end: origEnd });
      }
    }
  }
  return ranges;
}

interface ReplaceSpan {
  start: number;
  end: number;
  replacement: string;
}

function mergeRanges(ranges: ReplaceSpan[]): ReplaceSpan[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: ReplaceSpan[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
      if (prev.replacement === '***' && curr.replacement !== '***') {
        prev.replacement = curr.replacement;
      }
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function sliceSafeUtf16(str: string, maxLen: number): string {
  if (str.length <= maxLen) return str;
  let end = maxLen;
  if (end > 0) {
    const code = str.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      end--;
    }
  }
  return str.slice(0, end);
}

function compileWordFilterRegex(pattern: string): RE2JS | null {
  if (!pattern || pattern.length === 0 || pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    return null;
  }
  if (compiledRegexCache.has(pattern)) {
    return compiledRegexCache.get(pattern) ?? null;
  }

  let compiled: RE2JS | null = null;
  if (!UNSUPPORTED_JS_BACKREF_RE.test(pattern)) {
    try {
      const translated = RE2JS.translateRegExp(pattern);
      const candidate = RE2JS.compile(translated, RE2JS.CASE_INSENSITIVE);
      if (candidate.programSize() <= MAX_RE2_PROGRAM_SIZE) {
        compiled = candidate;
      }
    } catch {
      compiled = null;
    }
  }

  if (compiledRegexCache.size >= MAX_REGEX_CACHE_SIZE) {
    const oldestKey = compiledRegexCache.keys().next().value;
    if (oldestKey !== undefined) {
      compiledRegexCache.delete(oldestKey);
    }
  }
  compiledRegexCache.set(pattern, compiled);
  return compiled;
}

export function isSafeRegexPattern(pattern: string): boolean {
  return compileWordFilterRegex(pattern) !== null;
}

export function matchWordFilters(
  input: string,
  rules: readonly WordFilterRule[]
): WordFilterResult {
  const activeRules = rules.filter((r) => r.isActive && r.pattern.trim().length > 0);
  if (!input || activeRules.length === 0) {
    return {
      matched: false,
      blocked: false,
      highestAction: null,
      muteDurationMinutes: null,
      sanitizedText: input,
      matches: [],
    };
  }

  const base = splitToNormalizedUnits(input, true);
  const standardView = buildStandardView(base);
  const deobfuscatedView = buildDeobfuscatedView(base);

  const matches: WordFilterMatchItem[] = [];
  const replaceSpans: ReplaceSpan[] = [];
  let highestAction: WordFilterAction | null = null;
  let muteDurationMinutes: number | null = null;

  for (const rule of activeRules) {
    let ruleMatched = false;
    const matchedRangesForRule: Array<{ start: number; end: number }> = [];

    if (rule.matchType === 'regex') {
      const compiledRe = compileWordFilterRegex(rule.pattern);
      if (compiledRe) {
        const cappedInput = sliceSafeUtf16(input, MAX_REGEX_INPUT_LENGTH);
        for (const m of compiledRe.matchAll(cappedInput)) {
          const matchText = m[0];
          const matchIdx = m.index;
          if (!matchText || matchText.length === 0 || matchIdx === undefined) {
            continue;
          }
          ruleMatched = true;
          matchedRangesForRule.push({
            start: matchIdx,
            end: matchIdx + matchText.length,
          });
        }

        if (!ruleMatched) {
          const cappedStandard = sliceSafeUtf16(standardView.text, MAX_REGEX_INPUT_LENGTH);
          for (const m of compiledRe.matchAll(cappedStandard)) {
            const matchText = m[0];
            const matchIdx = m.index;
            if (!matchText || matchText.length === 0 || matchIdx === undefined) {
              continue;
            }
            ruleMatched = true;
            const s = standardView.origStarts[matchIdx];
            const e = standardView.origEnds[matchIdx + matchText.length - 1];
            if (s !== undefined && e !== undefined) {
              matchedRangesForRule.push({ start: s, end: e });
            }
          }
        }

        if (!ruleMatched && ARABIC_LETTER_RE.test(rule.pattern)) {
          const cappedDeobfuscated = sliceSafeUtf16(
            deobfuscatedView.text,
            MAX_REGEX_INPUT_LENGTH
          );
          for (const m of compiledRe.matchAll(cappedDeobfuscated)) {
            const matchText = m[0];
            const matchIdx = m.index;
            if (!matchText || matchText.length === 0 || matchIdx === undefined) {
              continue;
            }
            const s = deobfuscatedView.origStarts[matchIdx];
            const e = deobfuscatedView.origEnds[matchIdx + matchText.length - 1];
            if (s !== undefined && e !== undefined && e > s) {
              ruleMatched = true;
              matchedRangesForRule.push({ start: s, end: e });
            }
          }
        }
      }
    } else {
      const rawPattern =
        rule.normalizedPattern && rule.normalizedPattern.trim().length > 0
          ? rule.normalizedPattern
          : rule.pattern;
      const normRaw = normalizeArabicText(rawPattern, {
        normalizeTaaMarbuta: true,
        collapseRepeatedChars: true,
      });
      const normSpaced = normalizeArabicText(
        rawPattern.replace(SEPARATOR_IN_WORD_RE, ' '),
        {
          normalizeTaaMarbuta: true,
          collapseRepeatedChars: true,
        }
      );
      const normCompact = normSpaced.replace(/\s+/g, '');

      const candidatePatterns = Array.from(
        new Set([normRaw, normSpaced, normCompact].filter((p) => p.length > 0))
      );

      for (const candidate of candidatePatterns) {
        const effectiveType =
          rule.matchType === 'substring' && candidate.length < 2
            ? 'exact'
            : rule.matchType;

        if (effectiveType === 'exact') {
          if (candidate.includes(' ')) continue;
          const r1 = findExactTokenMatches(standardView, candidate);
          const r2 = findExactTokenMatches(deobfuscatedView, candidate);
          if (r1.length > 0 || r2.length > 0) {
            ruleMatched = true;
            matchedRangesForRule.push(...r1, ...r2);
          }
        } else {
          const r1 = findAllSubstrings(standardView, candidate);
          const r2 = findAllSubstrings(deobfuscatedView, candidate);
          if (r1.length > 0 || r2.length > 0) {
            ruleMatched = true;
            matchedRangesForRule.push(...r1, ...r2);
          }
        }
      }
    }

    if (ruleMatched) {
      matches.push({
        filterId: rule.id,
        pattern: rule.pattern,
        action: rule.action,
      });

      if (
        highestAction === null ||
        ACTION_SEVERITY[rule.action] > ACTION_SEVERITY[highestAction]
      ) {
        highestAction = rule.action;
      }

      if (rule.action === 'mute') {
        const mins = rule.muteDurationMinutes ?? 15;
        muteDurationMinutes =
          muteDurationMinutes === null ? mins : Math.max(muteDurationMinutes, mins);
      }

      if (rule.action === 'replace') {
        const replacementText = rule.replacement ?? '***';
        for (const r of matchedRangesForRule) {
          replaceSpans.push({ ...r, replacement: replacementText });
        }
      }
    }
  }

  let sanitizedText = input;
  if (replaceSpans.length > 0) {
    const merged = mergeRanges(replaceSpans);
    let rebuilt = '';
    let cursor = 0;
    for (const span of merged) {
      if (span.start > cursor) {
        rebuilt += input.slice(cursor, span.start);
      }
      rebuilt += span.replacement;
      cursor = Math.max(cursor, span.end);
    }
    if (cursor < input.length) {
      rebuilt += input.slice(cursor);
    }
    sanitizedText = rebuilt;
  }

  const blocked =
    highestAction === 'block' ||
    highestAction === 'mute' ||
    highestAction === 'ban';

  return {
    matched: matches.length > 0,
    blocked,
    highestAction,
    muteDurationMinutes,
    sanitizedText,
    matches,
  };
}
