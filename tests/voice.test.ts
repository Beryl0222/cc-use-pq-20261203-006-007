
import {strict as a} from 'node:assert';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {readCatalogue, readRules} from '../src/contract/read.js';
import {edition} from '../src/review/edition.js';
import type {Catalogue} from '../src/contract/model.js';
import {readGlossary, GlossaryIndex, checkSurface} from '../src/voice/glossary.js';
import {LabelEvidence} from '../src/voice/evidence.js';
import {resolveBook, mentionContext} from '../src/voice/resolve.js';
import {buildPrompts} from '../src/voice/prompts.js';
import {buildClips} from '../src/voice/clips.js';
import {buildVoiceRelease, replayVoiceRelease} from '../src/voice/release.js';
import {annotateVoice, driftIssues} from '../src/voice/annotate.js';
import type {VoiceChannel} from '../src/voice/model.js';

function voiceCatalogue(): Catalogue {
  return readCatalogue(JSON.parse(readFileSync(
    new URL('../../examples/voice-catalogue.json', import.meta.url), 'utf8')));
}
function voiceGlossary(catalogue: Catalogue) {
  return readGlossary(JSON.parse(readFileSync(
    new URL('../../examples/voice-glossary.json', import.meta.url), 'utf8')), catalogue);
}
function prepared() {
  const catalogue = voiceCatalogue();
  return {catalogue, glossary: voiceGlossary(catalogue), edition: edition(catalogue, readRules({}))};
}
function resolve(catalogue: Catalogue, glossary: ReturnType<typeof voiceGlossary>) {
  const evidence = new LabelEvidence(catalogue);
  const index = new GlossaryIndex(glossary, catalogue);
  const kinds = new Map(catalogue.entities.map(entity => [entity.id, entity.kind]));
  return {evidence, index, resolved: resolveBook(edition(catalogue, readRules({})).readings, index, evidence, kinds)};
}
const request = {channels: ['docent', 'tts'] as VoiceChannel[], sections: ['hall', 'annex']};

test('同一法文词面在作者与作品两种身份下采用不同读法', () => {
  const {catalogue, glossary} = prepared();
  const {resolved} = resolve(catalogue, glossary);
  const vf1 = resolved.fr.find(row => row.reading.passage.id === 'vf1')!;
  const tts = vf1.choices.tts;
  const work = tts.find(c => c.entity === 'roland-work')!;
  const person = tts.find(c => c.entity === 'roland-person')!;
  a.equal(work.surface, person.surface);
  a.equal(work.context, 'title');
  a.equal(person.context, 'running');
  a.notEqual(work.reading, person.reading);
  a.equal(person.reading, '/ʁɔ.lɑ̃d/');
  a.equal(work.reading, '/ʁɔ.lɑ̃/');
  a.ok(tts.every(c => c.block === 'none'));
});

test('只给一方批准的特别读法不会被另一方借用', () => {
  const {catalogue, glossary} = prepared();
  const {resolved} = resolve(catalogue, glossary);
  const vf1 = resolved.fr.find(row => row.reading.passage.id === 'vf1')!;
  const docentPerson = vf1.choices.docent.find(c => c.entity === 'roland-person')!;
  const ttsPerson = vf1.choices.tts.find(c => c.entity === 'roland-person')!;
  a.equal(docentPerson.block, 'tentative');
  a.equal(ttsPerson.block, 'none');
  a.notEqual(docentPerson.reading, ttsPerson.reading);
});

test('题名拼读与正常连音按语境切换，且保留原文区间', () => {
  const {catalogue, glossary} = prepared();
  const {resolved} = resolve(catalogue, glossary);
  const title = resolved.fr.find(row => row.reading.passage.id === 'vf2')!;
  const running = resolved.fr.find(row => row.reading.passage.id === 'vf3')!;
  const titleChoice = title.choices.tts.find(c => c.entity === 'aubes')!;
  const runningChoice = running.choices.tts.find(c => c.entity === 'aubes')!;
  a.equal(titleChoice.context, 'title');
  a.equal(runningChoice.context, 'running');
  a.equal(titleChoice.reading, '/le ob/');
  a.equal(runningChoice.reading, '/le.z‿ob/');
  const titleText = vfText(catalogue, 'vf2');
  const runningText = vfText(catalogue, 'vf3');
  a.equal(titleText.slice(titleChoice.span.start, titleChoice.span.end), titleChoice.surface);
  a.equal(runningText.slice(runningChoice.span.start, runningChoice.span.end), runningChoice.surface);
});

function vfText(catalogue: Catalogue, id: string): string {
  return catalogue.passages.fr.find(p => p.id === id)!.text;
}

test('提示可跨一个短语但绝不吞进两个作品名', () => {
  const {catalogue, glossary, edition: e} = prepared();
  const {resolved} = resolve(catalogue, glossary);
  const vf2 = resolved.fr.find(row => row.reading.passage.id === 'vf2')!;
  const prompts = buildPrompts(vf2, 'tts');
  a.ok(prompts.length >= 2);
  a.ok(prompts.every(prompt => new Set(prompt.works).size <= 1));
  const withWorks = prompts.filter(prompt => prompt.works.length);
  a.deepEqual(withWorks.map(prompt => prompt.works[0]).sort(), ['aube-vive', 'aubes']);
  // 作品名整体保留，书名号不被切开
  for (const prompt of withWorks) a.ok(prompt.span.quote.includes('«') && prompt.span.quote.includes('»'));
  // 区间可回查原文
  const text = vfText(catalogue, 'vf2');
  for (const prompt of prompts) a.equal(text.slice(prompt.span.start, prompt.span.end), prompt.span.quote);
  void e;
});

test('只有法文读音与原展签证据都可用时才发语音，中文文字读本照常', () => {
  const {glossary, edition: e} = prepared();
  const release = buildVoiceRelease(e, glossary, request);
  const zh = release.clips.filter(clip => clip.language === 'zh');
  a.ok(zh.length > 0);
  a.ok(zh.every(clip => clip.eligible));
  const songe = release.blocked.find(clip => clip.id.includes('vf4:fr:tts'))!;
  a.deepEqual(songe.blockers, ['no-evidence']);
  const docentRoland = release.blocked.find(clip => clip.id === 'hall:vz1:vf1:fr:docent')!;
  a.deepEqual(docentRoland.blockers, ['tentative']);
  // 未获准/待核读音不出现在任何已发片段
  const emitted = release.clips.flatMap(clip => clip.prompts.flatMap(p => p.choices.map(c => c.reading)));
  a.ok(!emitted.includes('/ʁɔ.lɑ̃/（拟）'));
});

test('词表写法与展签原文不一致判为漂移并要求重开复核，而非字符串替换', () => {
  const {catalogue, glossary} = prepared();
  const index = new GlossaryIndex(glossary, catalogue);
  const driftEntry = glossary.entries.find(entry => entry.id === 'aubes-docent-drift')!;
  a.equal(checkSurface(driftEntry, catalogue).drift, true);
  const issues = driftIssues(index);
  a.deepEqual(issues.map(issue => issue.entry), ['aubes-docent-drift']);
  a.equal(issues[0].observed, 'Les Aube');
});

test('稿面被改字时该侧片段被漂移闸门挡住，另一侧按未识别处理', () => {
  const {glossary, edition: e} = prepared();
  const revised = structuredClone(e.catalogue);
  revised.revision = 2;
  revised.passages.fr.find(p => p.id === 'vf2')!.text =
    revised.passages.fr.find(p => p.id === 'vf2')!.text.replace('«Les Aubes»', '«Les Aube»');
  const edition2 = edition(revised, readRules({}));
  const annotation = annotateVoice(edition2, glossary);
  const docent = annotation.channels.find(c => c.channel === 'docent')!;
  const drifted = docent.passages.find(p => p.passage === 'vf2')!.choices.find(c => c.surface === 'Les Aube')!;
  a.equal(drifted.block, 'drift');
  const release = buildVoiceRelease(edition2, glossary, request);
  a.ok(release.blocked.some(clip => clip.id === 'hall:vz2:vf2:fr:docent' && clip.blockers.includes('drift')));
  a.ok(release.blocked.some(clip => clip.id === 'hall:vz2:vf2:fr:tts' && clip.blockers.includes('unidentified')));
});

test('两段合并为一个语音片段时仍能查回每段本来确认的文字对应', () => {
  const {catalogue, glossary, edition: e} = prepared();
  const {resolved} = resolve(catalogue, glossary);
  // 人工构造一对二的合并配对（同展区、连续两段法文合并）。
  const mergedPair = {
    ...e.pairs.find(pair => pair.section === 'hall')!,
    id: 'hall:merge',
    zh: ['vz2'],
    fr: ['vf2', 'vf3'],
  };
  const clips = buildClips(resolved, 'tts', [mergedPair]);
  const fr = clips.find(clip => clip.id === 'hall:merge:fr:tts')!;
  a.deepEqual(fr.passages, ['vf2', 'vf3']);
  a.deepEqual(fr.spans.map(span => span.passage), ['vf2', 'vf3']);
  for (const span of fr.spans) {
    const original = catalogue.passages.fr.find(p => p.id === span.passage)!.text;
    a.equal(original.slice(span.start, span.end), span.quote);
  }
});

test('语音发布内容可由同一输入独立重算，改动会被重放识别', () => {
  const {glossary, edition: e} = prepared();
  const release = buildVoiceRelease(e, glossary, request);
  a.equal(replayVoiceRelease(e, glossary, release).equal, true);
  const tampered = structuredClone(release);
  tampered.clips[0].eligible = !tampered.clips[0].eligible;
  a.equal(replayVoiceRelease(e, glossary, tampered).equal, false);
});

test('语境判定识别题名与行文，引语口径按题名处理', () => {
  const catalogue = voiceCatalogue();
  const titled = catalogue.passages.fr.find(p => p.id === 'vf2')!;
  const titleStart = titled.text.indexOf('Les Aubes');
  a.equal(mentionContext(titled, {
    start: titleStart, end: titleStart + 'Les Aubes'.length, quote: 'Les Aubes',
  }), 'title');
  const running = catalogue.passages.fr.find(p => p.id === 'vf3')!;
  const start = running.text.indexOf('Les Aubes');
  a.equal(mentionContext(running, {start, end: start + 'Les Aubes'.length, quote: 'Les Aubes'}), 'running');
});
