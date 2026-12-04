
import {strict as a} from 'node:assert';
import {spawnSync} from 'node:child_process';
import {copyFile, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {VoiceRelease} from '../src/voice/release.js';
import type {VoiceAnnotation} from '../src/voice/annotate.js';

interface CliResult {
  stdout: string;
  stderr: string;
  status: number | null;
}

const executable = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const root = fileURLToPath(new URL('../..', import.meta.url));
const invoke = (...args: string[]): CliResult =>
  spawnSync(process.execPath, [executable, ...args], {encoding: 'utf8', timeout: 7000});
function run(...args: string[]): string {
  const result = invoke(...args);
  a.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

async function voiceAcceptance() {
  const directory = await mkdtemp(join(tmpdir(), 'voice-accept-'));
  try {
    const path = (name: string) => join(directory, name + '.json');
    const catalogue = path('catalogue');
    const glossary = path('glossary');
    const request = path('request');
    await copyFile(join(root, 'examples/voice-catalogue.json'), catalogue);
    await copyFile(join(root, 'examples/voice-glossary.json'), glossary);
    await copyFile(join(root, 'examples/voice-request.json'), request);

    // 1) 身份标注：同词面 Roland 在作者/作品两身份、两条播出线上分流。
    const summary = JSON.parse(run('voice', catalogue, glossary, path('annotate')));
    a.equal(summary.drift, 1);
    const annotate = JSON.parse(await readFile(path('annotate'), 'utf8')) as VoiceAnnotation;
    const tts = annotate.channels.find(c => c.channel === 'tts')!;
    const vf1 = tts.passages.find(p => p.passage === 'vf1')!;
    const readings = Object.fromEntries(vf1.choices.map(c => [c.entity, c.reading]));
    a.notEqual(readings['roland-work'], readings['roland-person']);
    a.equal(readings['roland-person'], '/ʁɔ.lɑ̃d/');

    // 2) 语音发布：法文闸门 + 中文照常。
    run('voicerelease', catalogue, glossary, request, path('release'));
    const release = JSON.parse(await readFile(path('release'), 'utf8')) as VoiceRelease;
    a.ok(release.blocked.some(c => c.id.endsWith('fr:docent')));
    a.ok(release.clips.every(c => c.language !== 'fr' || c.eligible));
    a.ok(release.clips.some(c => c.language === 'zh'));

    // 3) 重放一致。
    const replay = JSON.parse(run('voicereplay', catalogue, glossary, path('release')));
    a.equal(replay.equal, true);

    // 4) 重开复核：把拼读偏差误当书面改名后，该侧被漂移闸门挡住。
    const revised = JSON.parse(await readFile(catalogue, 'utf8'));
    revised.revision = 2;
    const target = revised.passages.fr.find((p: {id: string}) => p.id === 'vf2');
    target.text = target.text.replace('«Les Aubes»', '«Les Aube»');
    await writeFile(path('catalogue-v2'), JSON.stringify(revised));
    run('voicerelease', path('catalogue-v2'), glossary, request, path('release-v2'));
    const reopened = JSON.parse(await readFile(path('release-v2'), 'utf8')) as VoiceRelease;
    a.ok(reopened.blockers.some(b => b.block === 'drift'));
    return {
      driftEntries: summary.drift,
      sameSurfaceTwoReadings: readings['roland-work'] !== readings['roland-person'],
      replayable: replay.equal,
      reopenedOnDrift: reopened.blockers.some((b: {block: string}) => b.block === 'drift'),
    };
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await voiceAcceptance()));
}

export {voiceAcceptance};
