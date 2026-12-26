import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BufferTarget } from 'mediabunny';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { remuxToTarget } from '../../src/download/remux';

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
let directory = '';
let videoPath = '';
let audioPath = '';

function ffmpeg(args: string[]): void {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'pipe' });
}

beforeAll(() => {
  if (!hasFfmpeg) return;
  directory = mkdtempSync(join(tmpdir(), 'margin-download-'));
  const video = join(directory, 'video.m4s');
  const audio = join(directory, 'audio.m4s');
  ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=24:d=1',
    '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4', video,
  ]);
  ffmpeg([
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
    '-vn', '-c:a', 'aac', '-b:a', '96k', '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4', audio,
  ]);
  videoPath = video;
  audioPath = audio;
});

afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

it.skipIf(!hasFfmpeg)('copies separate DASH video and audio tracks into one MP4 without re-encoding', async () => {
  const target = new BufferTarget();
  await remuxToTarget({
    video: new Blob([readFileSync(videoPath)], { type: 'video/mp4' }),
    audio: new Blob([readFileSync(audioPath)], { type: 'audio/mp4' }),
  }, target);
  expect(target.buffer).toBeInstanceOf(ArrayBuffer);
  const output = join(directory, 'merged.mp4');
  writeFileSync(output, Buffer.from(target.buffer!));
  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_name,codec_type:format=duration',
    '-of', 'json', output,
  ], { encoding: 'utf8' })) as { streams: { codec_name: string; codec_type: string }[]; format: { duration: string } };
  expect(probe.streams.map((stream) => stream.codec_type).sort()).toEqual(['audio', 'video']);
  expect(probe.streams.find((stream) => stream.codec_type === 'video')?.codec_name).toBe('h264');
  expect(probe.streams.find((stream) => stream.codec_type === 'audio')?.codec_name).toBe('aac');
  expect(Number(probe.format.duration)).toBeGreaterThan(0.9);
});

it.skipIf(!hasFfmpeg)('writes a video-only MP4 without requiring an audio track', async () => {
  const target = new BufferTarget();
  await remuxToTarget({ video: new Blob([readFileSync(videoPath)], { type: 'video/mp4' }) }, target);
  const output = join(directory, 'video-only.mp4');
  writeFileSync(output, Buffer.from(target.buffer!));
  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_name,codec_type', '-of', 'json', output,
  ], { encoding: 'utf8' })) as { streams: { codec_name: string; codec_type: string }[] };
  expect(probe.streams).toHaveLength(1);
  expect(probe.streams[0]).toMatchObject({ codec_name: 'h264', codec_type: 'video' });
});
