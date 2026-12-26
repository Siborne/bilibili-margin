import {
  BlobSource,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MP4,
  Mp4OutputFormat,
  Output,
  type AudioCodec,
  type InputAudioTrack,
  type InputVideoTrack,
  type Target,
  type VideoCodec,
} from 'mediabunny';

export interface RemuxInputs {
  video?: Blob;
  audio?: Blob;
}

type AudioDecoderConfig = NonNullable<Awaited<ReturnType<InputAudioTrack['getDecoderConfig']>>>;
type VideoDecoderConfig = NonNullable<Awaited<ReturnType<InputVideoTrack['getDecoderConfig']>>>;

interface PlannedVideo {
  input: Input;
  track: InputVideoTrack;
  codec: VideoCodec;
  config: VideoDecoderConfig | null;
  source: EncodedVideoPacketSource;
  bytes: number;
}

interface PlannedAudio {
  input: Input;
  track: InputAudioTrack;
  codec: AudioCodec;
  config: AudioDecoderConfig | null;
  source: EncodedAudioPacketSource;
  bytes: number;
}

export async function remuxToTarget(
  inputs: RemuxInputs,
  target: Target,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!inputs.video && !inputs.audio) throw new Error('没有可合并的音视频轨道');
  signal?.throwIfAborted();
  const opened: Input[] = [];
  let video: PlannedVideo | null = null;
  let audio: PlannedAudio | null = null;

  try {
    if (inputs.video) {
      const input = new Input({ source: new BlobSource(inputs.video), formats: [MP4] });
      opened.push(input);
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw new Error('视频文件中没有可识别的视频轨');
      const codec = await track.getCodec();
      if (!codec) throw new Error('这个视频编码暂不支持无损封装');
      video = {
        input,
        track,
        codec,
        config: await track.getDecoderConfig(),
        source: new EncodedVideoPacketSource(codec),
        bytes: inputs.video.size,
      };
    }

    if (inputs.audio) {
      const input = new Input({ source: new BlobSource(inputs.audio), formats: [MP4] });
      opened.push(input);
      const track = await input.getPrimaryAudioTrack();
      if (!track) throw new Error('音频文件中没有可识别的音频轨');
      const codec = await track.getCodec();
      if (!codec) throw new Error('这个音频编码暂不支持无损封装');
      audio = {
        input,
        track,
        codec,
        config: await track.getDecoderConfig(),
        source: new EncodedAudioPacketSource(codec),
        bytes: inputs.audio.size,
      };
    }

    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: false }),
      target,
    });
    if (video) {
      output.addVideoTrack(video.source, {
        decoderConfig: video.config ?? undefined,
        rotation: await video.track.getRotation(),
        languageCode: 'und',
      });
    }
    if (audio) {
      output.addAudioTrack(audio.source, {
        decoderConfig: audio.config ?? undefined,
      });
    }

    const total = (video?.bytes ?? 0) + (audio?.bytes ?? 0);
    let copied = 0;
    const report = (bytes: number) => {
      copied += bytes;
      if (total > 0) onProgress?.(Math.min(1, copied / total));
    };

    try {
      await output.start();
      const jobs: Promise<void>[] = [];
      if (video) {
        const planned = video;
        jobs.push((async () => {
          for await (const packet of new EncodedPacketSink(planned.track).packets()) {
            signal?.throwIfAborted();
            await planned.source.add(packet);
            report(packet.byteLength);
          }
        })());
      }
      if (audio) {
        const planned = audio;
        jobs.push((async () => {
          for await (const packet of new EncodedPacketSink(planned.track).packets()) {
            signal?.throwIfAborted();
            await planned.source.add(packet);
            report(packet.byteLength);
          }
        })());
      }
      await Promise.all(jobs);
      await output.finalize();
    } catch (error) {
      if (output.state === 'started' || output.state === 'finalizing') await output.cancel().catch(() => {});
      throw error;
    }
  } finally {
    opened.forEach((input) => input.dispose());
  }
}
