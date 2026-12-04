
import {hash} from '../contract/canonical.js';
import {entries, key, oneOf, requireValue, shape, unique} from '../contract/read.js';
import type {Edition} from '../review/edition.js';
import {buildClips} from './clips.js';
import {LabelEvidence} from './evidence.js';
import {GlossaryIndex, type Glossary} from './glossary.js';
import {resolveBook} from './resolve.js';
import {voiceChannels, type AudioClip, type VoiceChannel} from './model.js';

export interface VoiceRequest {
  channels: VoiceChannel[];
  sections: string[];
}

export function voiceRequest(raw: unknown): VoiceRequest {
  const d = shape(raw, ['channels'], ['sections'], '语音交付请求');
  const channels = unique(
    entries(d.channels, '播出线', 1, 2, value => oneOf(value, voiceChannels, '播出线')),
    value => value, '播出线',
  );
  const sections = unique(
    entries(d.sections ?? [], '所需展区', 0, 40, value => key(value, '展区')),
    value => value, '所需展区',
  );
  return {channels, sections};
}

interface BlockReport {
  block: string;
  count: number;
  clips: string[];
}

export interface VoiceRelease {
  schema: 1;
  book: string;
  revision: number;
  sourceHash: string;
  glossaryHash: string;
  request: VoiceRequest;
  /** 可发出的片段（法文闸门通过；中文文字读本照常）。 */
  clips: AudioClip[];
  /** 被挡住的片段及原因，供复核台逐条处理。 */
  blocked: AudioClip[];
  blockers: BlockReport[];
  digest: string;
}

/**
 * 语音发布：
 * - 法文片段只有在每个读音决议都可采用（approved 且有原展签证据），且无书面改名漂移时才发；
 * - 中文文字读本不设法文闸门，照常发布；
 * - tentative / 未批准 / 无条目 / 无证据 / 漂移一律不进音轨文案，单列为 blocked。
 */
export function buildVoiceRelease(
  edition: Edition,
  glossary: Glossary,
  raw: unknown,
): VoiceRelease {
  const request = voiceRequest(raw);
  const knownSections = new Set(edition.catalogue.sections.map(section => section.id));
  requireValue(request.sections.every(id => knownSections.has(id)), '语音交付包含未登记展区');
  const selected = new Set(request.sections);

  const evidence = new LabelEvidence(edition.catalogue);
  const index = new GlossaryIndex(glossary, edition.catalogue);
  const kinds = new Map(edition.catalogue.entities.map(entity => [entity.id, entity.kind]));
  const resolved = resolveBook(edition.readings, index, evidence, kinds);

  const all: AudioClip[] = [];
  for (const channel of request.channels) {
    all.push(...buildClips(resolved, channel, edition.pairs));
  }
  const inScope = all.filter(clip => selected.size === 0 || selected.has(clip.section));
  const clips = inScope.filter(clip => clip.eligible);
  const blocked = inScope.filter(clip => !clip.eligible);

  const tally = new Map<string, BlockReport>();
  for (const clip of blocked) {
    for (const block of clip.blockers) {
      const row = tally.get(block) ?? {block, count: 0, clips: []};
      row.count += 1;
      if (!row.clips.includes(clip.id)) row.clips.push(clip.id);
      tally.set(block, row);
    }
  }
  const blockers = [...tally.values()].map(row => ({...row, clips: [...row.clips].sort()}))
    .sort((a, b) => a.block.localeCompare(b.block, 'en'));

  const glossaryHash = hash(glossary);
  const body = {
    schema: 1 as const,
    book: edition.catalogue.book,
    revision: edition.catalogue.revision,
    sourceHash: edition.sourceHash,
    glossaryHash,
    request,
    clips,
    blocked,
    blockers,
  };
  return {...body, digest: hash(body)};
}

export function replayVoiceRelease(
  edition: Edition,
  glossary: Glossary,
  received: unknown,
): {equal: boolean; differences: string[]; expected: string} {
  const row = shape(received,
    ['schema', 'book', 'revision', 'sourceHash', 'glossaryHash', 'request', 'clips', 'blocked', 'blockers', 'digest'],
    [], '已交付语音读本');
  const expected = buildVoiceRelease(edition, glossary, row.request);
  const fields = Object.keys(expected).filter(field =>
    hash(expected[field as keyof VoiceRelease]) !== hash(row[field]));
  return {equal: fields.length === 0, differences: fields, expected: expected.digest};
}
