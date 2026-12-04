
import {hash} from '../contract/canonical.js';
import type {Language} from '../contract/model.js';
import type {Edition} from '../review/edition.js';
import {LabelEvidence} from './evidence.js';
import {GlossaryIndex, type Glossary} from './glossary.js';
import {resolveBook, type PassageResolution} from './resolve.js';
import {voiceChannels, type VoiceChannel} from './model.js';

export interface DriftIssue {
  entry: string;
  entity: string;
  channel: VoiceChannel;
  context: string;
  /** 词表/屏幕上被改动后的写法。 */
  observed: string;
  /** 名录登记的展签原文（已找不到逐字匹配，故为 null 时表示该身份无任何对应别名）。 */
  registered: string | null;
  reason: string;
  evidence: string;
}

/**
 * 重开复核：词表写法与展签登记原文不能逐字对应时，
 * 判定为「把拼读偏差当成书面改名」，不让解析器把它接回原实体。
 */
export function driftIssues(glossary: GlossaryIndex): DriftIssue[] {
  return glossary.driftEntries.map(entry => {
    const observed = glossary.driftOf(entry)!;
    const draft = {
      entry: entry.id,
      entity: entry.entity,
      channel: entry.channel,
      context: entry.context,
      observed: entry.surface,
      registered: observed.registered,
      reason: '词表写法与展签登记原文不一致，疑似把拼读偏差当作书面改名，须重开复核而非按字符串替换。',
    };
    return {...draft, evidence: hash(draft)};
  }).sort((a, b) => a.entry.localeCompare(b.entry, 'en'));
}

interface ChannelAnnotation {
  channel: VoiceChannel;
  passages: Array<{
    section: string;
    passage: string;
    language: Language;
    choices: PassageResolution['choices'][VoiceChannel];
  }>;
}

export interface VoiceAnnotation {
  book: string;
  revision: number;
  sourceHash: string;
  glossaryHash: string;
  channels: ChannelAnnotation[];
  drift: DriftIssue[];
}

/**
 * 语音标注：按实际作者/作品/引文身份给出每个原文区间可采用的读音，
 * 完整保留写法与读音对应的原文区间，并标出待核与未批准项。
 */
export function annotateVoice(edition: Edition, glossary: Glossary): VoiceAnnotation {
  const evidence = new LabelEvidence(edition.catalogue);
  const index = new GlossaryIndex(glossary, edition.catalogue);
  const kinds = new Map(edition.catalogue.entities.map(entity => [entity.id, entity.kind]));
  const resolved = resolveBook(edition.readings, index, evidence, kinds);
  const channels: ChannelAnnotation[] = voiceChannels.map(channel => ({
    channel,
    passages: (['zh', 'fr'] as const).flatMap(language =>
      resolved[language].map(item => ({
        section: item.reading.passage.section,
        passage: item.reading.passage.id,
        language,
        choices: item.choices[channel],
      }))),
  }));
  return {
    book: edition.catalogue.book,
    revision: edition.catalogue.revision,
    sourceHash: edition.sourceHash,
    glossaryHash: hash(glossary),
    channels,
    drift: driftIssues(index),
  };
}
