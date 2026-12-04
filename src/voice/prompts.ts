
import {locate, type Span} from '../contract/model.js';
import {clauses, tokenize, type Token} from '../linguistics/tokens.js';
import type {PassageResolution} from './resolve.js';
import type {PronunciationChoice, VoiceChannel, VoicePrompt} from './model.js';

interface Unit {
  first: number;
  last: number;
  work: string | null;
  clause: number;
}

/**
 * 把一个讲述段切成语音提示。
 * 规则：
 *  1) 提示可跨过一个短语（分句）边界，但最多跨一个；
 *  2) 作品名是受保护边界：任何提示都不能吞进两个不同作品名，
 *     含两个作品的短语会在作品区间之间切开，作品名本身保持完整。
 */
export function buildPrompts(resolution: PassageResolution, channel: VoiceChannel): VoicePrompt[] {
  const {reading, mentions} = resolution;
  const passage = reading.passage;
  const tokens = tokenize(passage.text);
  const clauseList = clauses(passage.text, tokens);
  const works = mentions.filter(item => item.kind === 'work' && item.entity !== null);

  const inside = (token: Token, span: Span) => token.start >= span.start && token.end <= span.end;
  const bracket = (token: Token | undefined) => !!token && token.kind === 'mark' &&
    /^[《»“"』«」]$/u.test(token.quote);
  const units: Unit[] = [];
  clauseList.forEach((clause, clauseIndex) => {
    let cursor = clause.first;
    const localWorks = works
      .filter(item => item.span.start >= clause.span.start && item.span.end <= clause.span.end)
      .sort((a, b) => a.span.start - b.span.start);
    const pushPlain = (first: number, last: number) => {
      if (last >= first) units.push({first, last, work: null, clause: clauseIndex});
    };
    for (const item of localWorks) {
      let firstWork = tokens.findIndex(token => token.start >= item.span.start && inside(token, item.span));
      let lastWork = (() => {
        for (let i = tokens.length - 1; i >= 0; i--) if (inside(tokens[i], item.span)) return i;
        return -1;
      })();
      if (firstWork < 0 || lastWork < 0) continue;
      // 题名的书名号/引号随作品名一起进入同一提示，保证作品名完整、不在括号处被切开。
      if (bracket(tokens[firstWork - 1])) firstWork -= 1;
      if (bracket(tokens[lastWork + 1])) lastWork += 1;
      pushPlain(cursor, firstWork - 1);
      units.push({first: firstWork, last: lastWork, work: item.entity, clause: clauseIndex});
      cursor = lastWork + 1;
    }
    pushPlain(cursor, clause.last);
  });

  const prompts: VoicePrompt[] = [];
  let current: Unit[] = [];
  let crossed = 0;
  let currentWorks = new Set<string>();
  const flush = () => {
    if (!current.length) return;
    const first = current[0].first;
    const last = current[current.length - 1].last;
    const span = locate(passage.text, tokens[first].start, tokens[last].end);
    const choices = resolution.choices[channel].filter(choice =>
      choice.span.start >= span.start && choice.span.end <= span.end);
    prompts.push({
      id: passage.id + ':p' + prompts.length,
      section: passage.section,
      passage: passage.id,
      language: reading.language,
      channel,
      span,
      works: [...currentWorks].sort(),
      choices,
    });
    current = [];
    currentWorks = new Set();
    crossed = 0;
  };
  for (const unit of units) {
    const crossesBoundary = current.length > 0 && current[current.length - 1].clause !== unit.clause;
    const nextWorks = new Set(currentWorks);
    if (unit.work) nextWorks.add(unit.work);
    const tooManyWorks = nextWorks.size > 1;
    const tooManyBoundaries = crossesBoundary && crossed >= 1;
    if (current.length && (tooManyWorks || tooManyBoundaries)) flush();
    if (crossesBoundary && current.length) crossed += 1;
    current.push(unit);
    if (unit.work) currentWorks.add(unit.work);
  }
  flush();
  return prompts;
}

/** 复核用：列出提示里所有非通过的读音决议。 */
export function blockedChoices(prompts: VoicePrompt[]): PronunciationChoice[] {
  return prompts.flatMap(prompt => prompt.choices).filter(choice => choice.block !== 'none');
}
