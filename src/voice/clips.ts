
import type {Language} from '../contract/model.js';
import type {SegmentPair} from '../matching/align.js';
import {buildPrompts, blockedChoices} from './prompts.js';
import type {PassageResolution} from './resolve.js';
import type {AudioClip, VoiceChannel, VoicePrompt} from './model.js';

/** 仅收集与播出线读音/展签证据有关的阻断原因（中文文字读本不设这些闸门）。 */
function collectBlockers(prompts: VoicePrompt[]): string[] {
  return [...new Set(blockedChoices(prompts).map(choice => choice.block))].sort();
}

/**
 * 由对照配对生成可分段播放的语音片段。
 * 一个配对可在某条语言上合并两段（一对二），此时仍为每个讲述段保留它本来确认的
 * 原文区间和固定配对标记，确保人工固定的译段能查回它本来的文字对应。
 */
export function buildClips(
  resolved: Record<Language, PassageResolution[]>,
  channel: VoiceChannel,
  pairs: SegmentPair[],
): AudioClip[] {
  const index = new Map<Language, Map<string, PassageResolution>>();
  for (const language of ['zh', 'fr'] as const) {
    index.set(language, new Map(resolved[language].map(item => [item.reading.passage.id, item])));
  }
  const clips: AudioClip[] = [];
  for (const pair of pairs) {
    for (const language of ['zh', 'fr'] as const) {
      const ids = pair[language];
      if (!ids.length) continue;
      const prompts: VoicePrompt[] = [];
      const spans: AudioClip['spans'] = [];
      for (const id of ids) {
        const resolution = index.get(language)!.get(id)!;
        prompts.push(...buildPrompts(resolution, channel));
        spans.push({
          passage: id,
          start: 0,
          end: resolution.reading.passage.text.length,
          quote: resolution.reading.passage.text,
        });
      }
      const blockers = language === 'fr' ? collectBlockers(prompts) : [];
      clips.push({
        id: pair.id + ':' + language + ':' + channel,
        section: pair.section,
        language,
        channel,
        passages: [...ids],
        spans,
        prompts,
        eligible: blockers.length === 0,
        blockers,
      });
    }
  }
  return clips;
}
