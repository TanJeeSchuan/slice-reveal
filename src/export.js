import {
  AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output,
  canEncodeAudio, getFirstEncodableVideoCodec,
} from 'mediabunny';

function slice(buffer, from, to) {
  const start = Math.round(from * buffer.sampleRate);
  const end = Math.min(buffer.length, Math.round(to * buffer.sampleRate));
  const part = new AudioBuffer({
    length: Math.max(1, end - start), numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate,
  });
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    part.copyToChannel(buffer.getChannelData(c).subarray(start, end), c);
  }
  return part;
}

/** Renders every frame and returns { blob, codec }. */
export async function exportVideo({ stage, duration, fps, audio, signal, onProgress }) {
  const { width, height } = stage.canvas;
  const bitrate = Math.round(width * height * fps * 0.11);
  // H.264 first: it is what social sites accept.
  const codec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width, height, bitrate });
  if (!codec) throw new Error('This browser cannot encode video. Try a current Chrome, Edge or Safari.');

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const video = new CanvasSource(stage.canvas, { codec, bitrate });
  output.addVideoTrack(video, { frameRate: fps });
  let sound;
  if (audio) {
    if (!(await canEncodeAudio('aac'))) (await import('@mediabunny/aac-encoder')).registerAacEncoder();
    sound = new AudioBufferSource({ codec: 'aac', bitrate: 160_000 });
    output.addAudioTrack(sound);
  }

  try {
    await output.start();
    const frames = Math.round(duration * fps);
    for (let i = 0; i < frames; i++) {
      signal?.throwIfAborted();
      // Feed sound a second at a time, in step with the picture.
      if (sound && i % fps === 0) await sound.add(slice(audio, i / fps, Math.min(i / fps + 1, duration)));
      stage.render(i / fps);
      await video.add(i / fps, 1 / fps);
      if (i % 10 === 0) {
        onProgress?.(i / frames);
        await new Promise((r) => setTimeout(r)); // let the page repaint and Cancel work
      }
    }
    await output.finalize();
  } catch (err) {
    if (output.state !== 'finalized') await output.cancel().catch(() => {});
    throw err;
  }
  return { blob: new Blob([output.target.buffer], { type: 'video/mp4' }), codec };
}
