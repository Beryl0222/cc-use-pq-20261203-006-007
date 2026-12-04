
import type {Catalogue, Language} from '../contract/model.js';
import {
  entries, key, oneOf, requireValue, shape, text, unique,
} from '../contract/read.js';
import {fold} from '../linguistics/tokens.js';
import {
  pronunciationContexts, pronunciationStatuses, voiceChannels,
  type GlossaryEntry, type PronunciationContext, type VoiceChannel,
} from './model.js';

export interface Glossary {
  entries: GlossaryEntry[];
}

/** 把展签原文别名折成与分词一致的比较键（去重音、小写、NFKC）。 */
function surfaceKey(value: string): string {
  return fold(value.trim());
}

function readEntry(input: unknown, catalogue: Catalogue, sources: Set<string>): GlossaryEntry {
  const d = shape(input,
    ['id', 'entity', 'surface', 'language', 'channel', 'context', 'reading', 'note', 'status', 'source'],
    [], '读音条目');
  const id = key(d.id, '读音条目编号');
  const entity = key(d.entity, '读音条目身份');
  const entityRecord = catalogue.entities.find(item => item.id === entity);
  requireValue(entityRecord, '读音条目绑定了未登记身份：' + entity);
  const language = oneOf(d.language, ['zh', 'fr'] as const satisfies readonly Language[], '读音语言');
  const channel = oneOf(d.channel, voiceChannels, '播出线');
  const context = oneOf(d.context, pronunciationContexts, '读法语境');
  const status = oneOf(d.status, pronunciationStatuses, '读音批准状态');
  const source = d.source === null ? null : key(d.source, '读音出处');
  requireValue(source === null || sources.has(source), '读音出处未在册内登记：' + id);
  if (status === 'approved') {
    requireValue(source !== null, '已批准读音必须给出确证出处：' + id);
  }
  const surface = text(d.surface, '读音绑定写法', 120);
  return {
    id,
    entity,
    kind: entityRecord.kind,
    surface,
    language,
    channel,
    context,
    reading: text(d.reading, '读音记号', 160),
    note: text(d.note, '拼读说明', 300),
    status,
    source,
  };
}

export function readGlossary(raw: unknown, catalogue: Catalogue): Glossary {
  const d = shape(raw, ['entries'], [], '读音词表');
  const sources = new Set(catalogue.sources.map(source => source.id));
  const entries_ = unique(
    entries(d.entries, '读音条目', 1, 4000, item => readEntry(item, catalogue, sources)),
    item => item.id, '读音条目',
  );
  // 同一身份、写法、播出线、语境只允许一条；两条并存会让音轨文案无所适从。
  unique(entries_,
    item => [item.entity, item.language, item.channel, item.context, surfaceKey(item.surface)].join('|'),
    '同一身份与语境的读音条目');
  return {entries: entries_};
}

export interface SurfaceCheck {
  /** 名录里登记的、与该写法折叠键一致的展签原文别名；找不到则为 null（书面改名/拼读偏差）。 */
  registered: string | null;
  drift: boolean;
}

/**
 * 校验词表写法是否仍是展签登记的原文。
 * 只允许折叠重音后的逐字相等；任何增删字母都判定为 drift（把拼读偏差当成书面改名），
 * 不能用模糊字符串匹配把它悄悄接回原实体。
 */
export function checkSurface(entry: GlossaryEntry, catalogue: Catalogue): SurfaceCheck {
  const entityRecord = catalogue.entities.find(item => item.id === entry.entity);
  if (!entityRecord) return {registered: null, drift: true};
  const wanted = surfaceKey(entry.surface);
  const registered = entityRecord.names[entry.language].find(name => surfaceKey(name) === wanted) ?? null;
  return {registered, drift: registered === null};
}

/**
 * 供解析器使用的词表索引：按 实体 → 语言 → 播出线 → 语境 查条目。
 * 同一键下可能并列「正确写法」与「漂移写法」两条，解析时按屏幕实际词面匹配，
 * 漂移写法不会顶替正确条目。
 */
export class GlossaryIndex {
  private readonly table = new Map<string, GlossaryEntry[]>();
  private readonly drift = new Map<string, SurfaceCheck>();

  constructor(readonly glossary: Glossary, catalogue: Catalogue) {
    for (const entry of glossary.entries) {
      const check = checkSurface(entry, catalogue);
      if (check.drift) this.drift.set(entry.id, check);
      const key = GlossaryIndex.key(entry.entity, entry.language, entry.channel, entry.context);
      const rows = this.table.get(key) ?? [];
      rows.push(entry);
      this.table.set(key, rows);
    }
  }

  static key(entity: string, language: Language, channel: VoiceChannel, context: PronunciationContext): string {
    return [entity, language, channel, context].join('|');
  }

  /**
   * 按屏幕实际词面找条目：先在折叠重音后逐字匹配；
   * 优先返回与展签原文一致的非漂移条目，漂移条目只在屏幕本身被改字时才命中。
   */
  lookup(
    entity: string,
    language: Language,
    channel: VoiceChannel,
    context: PronunciationContext,
    surface: string,
  ): GlossaryEntry | undefined {
    const rows = this.table.get(GlossaryIndex.key(entity, language, channel, context)) ?? [];
    const exact = rows.filter(entry => surfaceKey(entry.surface) === surfaceKey(surface));
    return exact.find(entry => !this.drift.has(entry.id)) ?? exact[0];
  }

  /** 该身份在指定语言下的全部条目（含另一条线，便于解释为何本线不能借用）。 */
  forEntity(entity: string, language: Language): GlossaryEntry[] {
    return this.glossary.entries.filter(entry => entry.entity === entity && entry.language === language);
  }

  /**
   * 屏幕词面已无法对应到名录实体时，反查是否存在写法相同的漂移条目：
   * 命中即说明有人把拼读偏差写进了稿面，应重开复核，而不是按普通未知名处理。
   */
  driftBySurface(language: Language, channel: VoiceChannel, surface: string): GlossaryEntry[] {
    const key = surfaceKey(surface);
    return this.driftEntries
      .filter(entry => entry.language === language && entry.channel === channel &&
        surfaceKey(entry.surface) === key)
      .sort((a, b) => a.id.localeCompare(b.id, 'en'));
  }

  driftOf(entry: GlossaryEntry): SurfaceCheck | undefined {
    return this.drift.get(entry.id);
  }

  get driftEntries(): GlossaryEntry[] {
    return this.glossary.entries.filter(entry => this.drift.has(entry.id));
  }
}
