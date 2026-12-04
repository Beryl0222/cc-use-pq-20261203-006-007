
import type {EntityKind, Language, Span} from '../contract/model.js';

/**
 * 同一份双语稿的两条播出线：讲解员（docent）与语音合成器（tts）。
 * 策展团队的特别读法只对其中一条线批准，另一条线不得擅自采用。
 */
export type VoiceChannel = 'docent' | 'tts';

/**
 * 读法适用的语境。
 * - running：正常连读的行文（保留正常法语连音）
 * - title：展签题名的朗读（逐词拼读，连音规则改变）
 */
export type PronunciationContext = 'running' | 'title';

/**
 * 读法的批准状态。
 * - approved：策展团队已批准，且带确证出处，可进入音轨文案
 * - tentative：只有大概读音（缺出处或未批准），保留为待核，不得进音轨
 */
export type PronunciationStatus = 'approved' | 'tentative';

export const voiceChannels: readonly VoiceChannel[] = ['docent', 'tts'];
export const pronunciationContexts: readonly PronunciationContext[] = ['running', 'title'];
export const pronunciationStatuses: readonly PronunciationStatus[] = ['approved', 'tentative'];

/**
 * 词表条目。键不是屏幕字符串，而是「实际身份（作者/作品实体编号）+ 播出线 + 语境」，
 * 因此同一个法文词面在「人名」与「作品名」两种身份下可以采用不同读法，
 * 直接按字符串替换读音表会把正确的名字读错。
 */
export interface GlossaryEntry {
  id: string;
  /** 该读法绑定的实际作者、作品或引文身份（名录实体编号）。 */
  entity: string;
  kind: EntityKind;
  /** 该条目针对的屏幕写法；必须与名录登记的原文别名逐字一致，否则视为书面改名、重开复核。 */
  surface: string;
  language: Language;
  channel: VoiceChannel;
  context: PronunciationContext;
  /** 音素/读音记号，例如 /ʁɔ.lɑ̃/。 */
  reading: string;
  /** 该语境下的拼读说明，例如「不连音，逐词朗读」。 */
  note: string;
  status: PronunciationStatus;
  /** 确证出处编号，对应册内 sources；tentative 条目允许为空。 */
  source: string | null;
}

/** 原文区间上的一次身份判定结果。 */
export interface ResolvedMention {
  /** 名录实体编号；无法唯一定位时为 null。 */
  entity: string | null;
  kind: EntityKind | null;
  span: Span;
  /** 该区间在屏幕上的实际写法（保留写法与读音对应的原文区间）。 */
  surface: string;
  /** 题名语境（被书名号/引号包裹或出自引语口径）还是普通行文。 */
  context: PronunciationContext;
  status: 'linked' | 'ambiguous' | 'out-of-section';
}

/** 一个区间最终可采用的读法决议。 */
export interface PronunciationChoice {
  entry: string;
  entity: string;
  /** 实际身份类别：作者（person）、作品（work）或材质/形制，便于核对同词面为何读法不同。 */
  kind: EntityKind | null;
  channel: VoiceChannel;
  context: PronunciationContext;
  span: Span;
  surface: string;
  reading: string;
  note: string;
  status: PronunciationStatus;
  source: string | null;
  /**
   * 决议为何不能用于音轨：
   * - none：可用
   * - tentative：只有大概读音，待核
   * - no-entry：该身份/线/语境没有任何词表条目
   * - unapproved：存在条目但尚未获本播出线批准（不得把未获准读音放进音轨文案）
   * - drift：词表或屏幕写法与登记的展签原文不一致，疑似把拼读偏差当成书面改名，需重开复核
   * - unidentified：身份无法唯一定位
   * - no-evidence：缺少原展签证据
   */
  block:
    | 'none'
    | 'tentative'
    | 'no-entry'
    | 'unapproved'
    | 'drift'
    | 'unidentified'
    | 'no-evidence';
}

/** 可分段播放材料里的一个语音提示（可跨一个短语）。 */
export interface VoicePrompt {
  id: string;
  section: string;
  passage: string;
  language: Language;
  channel: VoiceChannel;
  /** 提示覆盖的原文区间，半开 UTF-16。 */
  span: Span;
  /** 提示内出现的作品身份；一条提示至多吞进一个作品名，绝不跨过临近另一作品名。 */
  works: string[];
  choices: PronunciationChoice[];
}

/** 一段（可由多段合并的）语音片段。 */
export interface AudioClip {
  id: string;
  section: string;
  language: Language;
  channel: VoiceChannel;
  /** 合并进来的讲述段编号；即使两段合并成一个片段，也保留每段本来的文字对应。 */
  passages: string[];
  /** 该片段在原文上覆盖的区间，逐段给出。 */
  spans: Array<{passage: string; start: number; end: number; quote: string}>;
  prompts: VoicePrompt[];
  eligible: boolean;
  /** 阻断原因（去重），用于复核台。 */
  blockers: string[];
}
