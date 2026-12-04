
import {locate, type EntityKind, type Language, type Passage, type Span} from '../contract/model.js';
import type {Reading} from '../linguistics/analyse.js';
import type {Mention} from '../linguistics/link.js';
import {LabelEvidence} from './evidence.js';
import {GlossaryIndex} from './glossary.js';
import type {
  PronunciationChoice, PronunciationContext, ResolvedMention, VoiceChannel,
} from './model.js';

const titleOpening = /[《«“"『]$/u;
const titleClosing = /^[》»”"』]/u;

/**
 * 判定一个提及是展签题名朗读还是普通行文。
 * 被书名号/引号包裹，或整段本身就是引语口径时按题名处理（拼读要变）；
 * 其余为正常连读（保留正常法语连音）。
 */
export function mentionContext(passage: Passage, span: Span): PronunciationContext {
  if (passage.voice === 'quotation') return 'title';
  const before = passage.text.slice(Math.max(0, span.start - 2), span.start);
  const after = passage.text.slice(span.end, span.end + 2);
  return titleOpening.test(before) && titleClosing.test(after) ? 'title' : 'running';
}

/**
 * 同名的作者与作品在屏幕上词面相同（如 Roland），别名索引无法仅凭字符串区分。
 * 此时回到「实际身份」：若已登记的作者说法（claim）在该区间上唯一指向某实体，
 * 就用说法的作品/作者身份补全，而不是按字符串替换读音表。
 */
function identifyByClaim(reading: Reading, mention: Mention): {entity: string | null; kind: EntityKind | null} {
  if (mention.id !== null) return {entity: mention.id, kind: mention.kind};
  const covering = reading.claims.filter(claim =>
    (claim.workSpan && claim.workSpan.start === mention.span.start && claim.workSpan.end === mention.span.end) ||
    (claim.valueSpan && claim.valueSpan.start === mention.span.start && claim.valueSpan.end === mention.span.end));
  const ids = new Map<string, EntityKind>();
  for (const claim of covering) {
    if (claim.workSpan && claim.workSpan.start === mention.span.start && claim.work) ids.set(claim.work, 'work');
    if (claim.valueSpan && claim.valueSpan.start === mention.span.start && claim.target) {
      ids.set(claim.target, claim.predicate === 'author' ? 'person' : claim.predicate === 'form' ? 'form' : 'material');
    }
  }
  if (ids.size === 1) {
    const [entity, kind] = [...ids][0];
    return {entity, kind};
  }
  return {entity: null, kind: null};
}

function resolveMention(reading: Reading, mention: Mention): ResolvedMention {
  const passage = reading.passage;
  const span = locate(passage.text, mention.span.start, mention.span.end);
  const identified = identifyByClaim(reading, mention);
  return {
    entity: mention.id ?? identified.entity,
    kind: mention.kind ?? identified.kind,
    span,
    surface: span.quote,
    context: mentionContext(passage, span),
    status: mention.id !== null ? mention.status : identified.entity !== null ? 'linked' : mention.status,
  };
}

/**
 * 为一条播出线、一个身份提及决定可采用的读音。
 * 关键：先按「实际身份 + 语境」查词表，而不是按屏幕字符串替换，
 * 所以同词面的人名与作品名会落到不同条目；另一条线获准的特别读法不会被本线借用。
 */
function choose(
  resolved: ResolvedMention,
  language: Language,
  channel: VoiceChannel,
  glossary: GlossaryIndex,
  evidence: LabelEvidence,
): PronunciationChoice {
  const base = {
    entity: resolved.entity ?? '?',
    kind: resolved.kind,
    channel,
    context: resolved.context,
    span: resolved.span,
    surface: resolved.surface,
  };
  const fail = (block: PronunciationChoice['block']): PronunciationChoice => ({
    ...base,
    entry: '?',
    reading: '',
    note: '',
    status: 'tentative',
    source: null,
    block,
  });
  if (resolved.status !== 'linked' || resolved.entity === null) {
    // 屏幕词面对不上名录实体：若是某条漂移词表的写法，判定为书面改名/拼读偏差，重开复核。
    const drift = glossary.driftBySurface(language, channel, resolved.surface);
    if (drift.length) {
      return {
        ...base,
        entity: drift[0].entity,
        kind: drift[0].kind,
        entry: drift[0].id,
        reading: drift[0].reading,
        note: drift[0].note,
        status: drift[0].status,
        source: drift[0].source,
        block: 'drift',
      };
    }
    return fail('unidentified');
  }
  if (language === 'fr' && !evidence.has(resolved.entity)) return fail('no-evidence');

  const entry = glossary.lookup(resolved.entity, language, channel, resolved.context, resolved.surface);
  if (!entry) {
    // 本线没有条目，但另一条线可能有：这正是「只给一方批准了特别读法」的情形，
    // 本线不能借用，必须保留为无条目（回落到常规朗读，不放进特别读音轨）。
    return fail('no-entry');
  }
  if (glossary.driftOf(entry)) return fail('drift');
  if (entry.status === 'tentative') {
    // 只有大概读音：保留为待核，不进音轨文案。
    return {
      ...base, entry: entry.id, reading: entry.reading, note: entry.note,
      status: 'tentative', source: entry.source, block: 'tentative',
    };
  }
  if (entry.status === 'approved' && (entry.source === null || (language === 'fr' && !evidence.has(resolved.entity)))) {
    return fail(entry.source === null ? 'unapproved' : 'no-evidence');
  }
  return {
    ...base, entry: entry.id, reading: entry.reading, note: entry.note,
    status: entry.status, source: entry.source, block: 'none',
  };
}

export interface PassageResolution {
  reading: Reading;
  mentions: ResolvedMention[];
  choices: Record<VoiceChannel, PronunciationChoice[]>;
}

/**
 * 名录词典漏掉的题名（含被改字的漂移写法）不会产生 mention；
 * 直接扫描书名号/引号内的题名区间，把它们作为未识别身份保留下来，
 * 使「把拼读偏差当书面改名」的区间仍能进入复核与闸门，而不是静默脱落。
 */
function untitledSpans(reading: Reading, known: readonly ResolvedMention[]): ResolvedMention[] {
  const text = reading.passage.text;
  const found: ResolvedMention[] = [];
  const pattern = /[《«“"『]([^《«“"『》»”"』]+)[》»”"』]/gu;
  for (const match of text.matchAll(pattern)) {
    const start = match.index + match[0].indexOf(match[1]);
    const end = start + match[1].length;
    if (known.some(item => item.span.start === start && item.span.end === end)) continue;
    const span = locate(text, start, end);
    found.push({
      entity: null,
      kind: 'work',
      span,
      surface: span.quote,
      context: 'title',
      status: 'ambiguous',
    });
  }
  return found;
}

/** 解析一个讲述段在两条播出线上的全部读音决议。 */
export function resolvePassage(
  reading: Reading,
  glossary: GlossaryIndex,
  evidence: LabelEvidence,
  kinds: ReadonlyMap<string, EntityKind>,
): PassageResolution {
  const linked = reading.mentions
    .filter(mention => mention.status !== 'out-of-section')
    .map(mention => {
      const resolved = resolveMention(reading, mention);
      if (resolved.entity && !resolved.kind) resolved.kind = kinds.get(resolved.entity) ?? null;
      return resolved;
    });
  const mentions = [...linked, ...untitledSpans(reading, linked)]
    .sort((a, b) => a.span.start - b.span.start);
  const choices = {
    docent: mentions.map(mention => choose(mention, reading.language, 'docent', glossary, evidence)),
    tts: mentions.map(mention => choose(mention, reading.language, 'tts', glossary, evidence)),
  } as Record<VoiceChannel, PronunciationChoice[]>;
  return {reading, mentions, choices};
}

export function resolveBook(
  readings: {zh: Reading[]; fr: Reading[]},
  glossary: GlossaryIndex,
  evidence: LabelEvidence,
  kinds: ReadonlyMap<string, EntityKind>,
): Record<Language, PassageResolution[]> {
  return {
    zh: readings.zh.map(reading => resolvePassage(reading, glossary, evidence, kinds)),
    fr: readings.fr.map(reading => resolvePassage(reading, glossary, evidence, kinds)),
  };
}
