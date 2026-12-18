import {
  AudioBufferSource, BufferSource, BufferTarget, CanvasSource, EncodedAudioPacketSource,
  EncodedPacketSink, EncodedVideoPacketSource, Input, MP4, Mp4OutputFormat, OGG, Output, WebMOutputFormat,
  canEncodeVideo, getFirstEncodableAudioCodec,
} from './vendor/mediabunny.min.mjs';

const width = 1920;
const height = 1080;
const fps = 25;
const frameCount = 125;
const duration = frameCount / fps;
const bitrate = 16_000_000;
const buildQuery = new URL(import.meta.url).search;

// Older editors import this exporter without loading the translation script.
class ExportError extends Error {
  constructor(key, value) {
    super('Не удалось создать видео.');
    this.interfaceMessage = {key, value};
  }
}

async function fetchAsset(path, signal) {
  const url = new URL(path, import.meta.url);
  url.search = buildQuery;
  const response = await fetch(url, {signal});
  if (!response.ok) throw new ExportError('exportAssets');
  return response;
}

async function captureStyle(signal, settings) {
  const [stylesheet, font] = await Promise.all([
    fetchAsset('style.css', signal).then(response => response.text()),
    fetchAsset('assets/Russia-Bold.ttf', signal).then(response => response.blob()),
  ]);
  const fontUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(font);
  });
  let embedded = stylesheet.replace('assets/Russia-Bold.ttf', fontUrl);
  const customFont = settings?.customFont;
  if (customFont && /^[a-zA-Z0-9_-]{1,48}$/.test(customFont.family)
    && ['font/ttf', 'font/otf', 'font/woff', 'font/woff2'].includes(customFont.mime)
    && /^[A-Za-z0-9+/]+={0,2}$/.test(customFont.data)) {
    embedded += `\n@font-face{font-family:"${customFont.family}";src:url("data:${customFont.mime};base64,${customFont.data}");font-weight:100 900;font-display:block}\n`;
  }
  return embedded;
}

async function prepareRenderer(iframe, settings, signal) {
  const loaded = new Promise((resolve, reject) => {
    iframe.addEventListener('load', resolve, {once: true, signal});
    signal.addEventListener('abort', () => reject(signal.reason), {once: true});
  });
  document.body.append(iframe);
  await loaded;
  signal.throwIfAborted();
  const renderer = iframe.contentWindow.rtrTemplate;
  if (!renderer) throw new ExportError('exportSceneFailed');
  await renderer.ready;
  await renderer.setSettings(settings);
  await iframe.contentDocument.fonts?.ready;
  return renderer;
}

function createFrameCapture(stage, stylesheet, canvas) {
  const drawing = canvas.getContext('2d', {alpha: false});
  const surfaces = [...stage.querySelectorAll('canvas')];
  const serializer = new XMLSerializer();
  const viewWidth = width / 2;
  const viewHeight = height / 2;

  return async () => {
    // Snapshot the same DOM/SVG layers as the preview, including its canvases.
    const snapshot = stage.cloneNode(true);
    snapshot.style.transform = 'none';
    snapshot.querySelectorAll('canvas').forEach((element, index) => {
      const bitmap = document.createElement('img');
      for (const {name, value} of element.attributes) bitmap.setAttribute(name, value);
      bitmap.src = surfaces[index].toDataURL();
      element.replaceWith(bitmap);
    });
    const style = document.createElement('style');
    style.textContent = stylesheet;
    snapshot.prepend(style);
    const drawingMarkup = serializer.serializeToString(snapshot);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${viewWidth} ${viewHeight}"><foreignObject width="${viewWidth}" height="${viewHeight}">${drawingMarkup}</foreignObject></svg>`;
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    drawing.drawImage(image, 0, 0);
  };
}

async function copyPackets(track, source, signal, trimPrimingFromDuration = false) {
  const decoderConfig = await track.getDecoderConfig();
  let timestampOffset;
  for await (const packet of new EncodedPacketSink(track).packets()) {
    signal.throwIfAborted();
    if (packet.timestamp >= duration) break;
    timestampOffset ??= trimPrimingFromDuration ? Math.max(0, -packet.timestamp) : 0;
    // WebM writes priming as a track delay but counts it in the segment duration.
    const remaining = duration - packet.timestamp - timestampOffset;
    const sample = trimPrimingFromDuration && remaining < packet.duration
      ? packet.clone({duration: Math.max(0, remaining)}) : packet;
    await source.add(sample, {decoderConfig});
  }
  source.close();
}

async function decodeFittedAudioBuffer(arrayBuffer, startSeconds) {
  const sampleRate = 48000;
  const targetFrames = Math.round(duration * sampleRate);
  const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioCtx || !globalThis.OfflineAudioContext) throw new ExportError('exportAudio');
  const audioCtx = new AudioCtx();
  let decoded;
  try {
    decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
  } catch {
    throw new ExportError('exportAudio');
  } finally {
    await audioCtx.close().catch(() => {});
  }
  const offline = new OfflineAudioContext(2, targetFrames, sampleRate);
  const offset = Math.max(0, Number(startSeconds) || 0);
  if (offset < decoded.duration) {
    const source = offline.createBufferSource();
    source.buffer = decoded;
    const available = decoded.duration - offset;
    const playLen = Math.min(duration, available);
    const gain = offline.createGain();
    if (available > duration) {
      gain.gain.setValueAtTime(1, Math.max(0, duration - 0.005));
      gain.gain.linearRampToValueAtTime(0, duration);
    }
    source.connect(gain);
    gain.connect(offline.destination);
    source.start(0, offset, playLen);
  }
  return await offline.startRendering();
}

async function prepareExportAudio(settings, jingles, webm, signal) {
  const jingleId = settings?.jingle ?? 'rtr-classic';
  if (jingleId === 'none') return {kind: 'none', dispose() {}};
  const startSeconds = Math.max(0, Number(settings?.jingleStart) || 0);
  const entry = jingles && Object.hasOwn(jingles, jingleId) ? jingles[jingleId] : null;

  // Fast path: pre-encoded 5-second asset with zero start offset (no re-encoding).
  const preencodedPath = entry ? (webm ? entry.webm : entry.mp4) : null;
  if (preencodedPath && startSeconds === 0) {
    const audioBytes = await fetchAsset(preencodedPath, signal).then(response => response.arrayBuffer());
    signal.throwIfAborted();
    const audioInput = new Input({formats: [webm ? OGG : MP4], source: new BufferSource(audioBytes)});
    const soundtrack = await audioInput.getPrimaryAudioTrack();
    const expectedCodec = webm ? 'opus' : 'aac';
    if (!soundtrack || await soundtrack.getCodec() !== expectedCodec) {
      audioInput.dispose();
      throw new ExportError('exportAudio');
    }
    return {
      kind: 'packets',
      track: soundtrack,
      codec: expectedCodec,
      dispose: () => audioInput.dispose(),
    };
  }

  // Generic path: built-in single-file jingle, shifted start offset, or uploaded custom audio.
  let rawBytes;
  if (jingleId === 'custom') {
    if (!settings?.customAudio) throw new ExportError('exportAudio');
    const response = await fetch(settings.customAudio, {signal});
    if (!response.ok) throw new ExportError('exportAudio');
    rawBytes = await response.arrayBuffer();
  } else if (entry?.preview) {
    rawBytes = await fetchAsset(entry.preview, signal).then(response => response.arrayBuffer());
  } else {
    throw new ExportError('exportAudio');
  }
  signal.throwIfAborted();
  const fittedBuffer = await decodeFittedAudioBuffer(rawBytes, startSeconds);
  signal.throwIfAborted();
  const candidates = webm ? ['opus', 'vorbis'] : ['aac', 'opus', 'pcm-s16'];
  const codec = await getFirstEncodableAudioCodec(candidates, {
    numberOfChannels: fittedBuffer.numberOfChannels,
    sampleRate: fittedBuffer.sampleRate,
    bitrate: 192_000,
  });
  if (!codec) throw new ExportError('exportAudioCodec');
  return {kind: 'buffer', buffer: fittedBuffer, codec, dispose() {}};
}

async function writeVideoFile(format, video, audioSpec, writeVideo, signal) {
  const target = new BufferTarget();
  const output = new Output({format, target});
  output.addVideoTrack(video, {frameRate: fps});
  let soundSource = null;
  if (audioSpec.kind === 'packets') {
    soundSource = new EncodedAudioPacketSource(audioSpec.codec);
    output.addAudioTrack(soundSource);
  } else if (audioSpec.kind === 'buffer') {
    const audioConfig = audioSpec.codec.startsWith('pcm-')
      ? {codec: audioSpec.codec}
      : {codec: audioSpec.codec, bitrate: 192_000};
    soundSource = new AudioBufferSource(audioConfig);
    output.addAudioTrack(soundSource);
  }

  try {
    await output.start();
    if (audioSpec.kind === 'packets') {
      await copyPackets(audioSpec.track, soundSource, signal, audioSpec.codec === 'opus');
    } else if (audioSpec.kind === 'buffer') {
      await soundSource.add(audioSpec.buffer);
      soundSource.close();
    }
    await writeVideo();
    signal.throwIfAborted();
    video.close();
    await output.finalize();
    signal.throwIfAborted();
    return new Blob([target.buffer], {type: format.mimeType});
  } catch (error) {
    if (output.state === 'started' || output.state === 'pending') {
      await output.cancel().catch(cleanupError => console.warn('Video export cleanup', cleanupError));
    }
    throw error;
  }
}

async function loadSoftwareEncoder(signal) {
  if (!globalThis.HME) {
    const script = document.createElement('script');
    script.src = new URL('vendor/h264-mp4-encoder.web.js', import.meta.url);
    try {
      await new Promise((resolve, reject) => {
        script.addEventListener('load', resolve, {once: true, signal});
        script.addEventListener('error', () => reject(new ExportError('exportAssets')), {once: true, signal});
        signal.addEventListener('abort', () => reject(signal.reason), {once: true});
        document.head.append(script);
      });
    } finally {
      script.remove();
    }
  }
  signal.throwIfAborted();
  return globalThis.HME.createH264MP4Encoder();
}

async function encodeInSoftware(canvas, renderFrames, audioSpec, signal) {
  const encoder = await loadSoftwareEncoder(signal);
  let encodedVideo;
  try {
    signal.throwIfAborted();
    Object.assign(encoder, {width, height, frameRate: fps, kbps: bitrate / 1000, speed: 5, groupOfPictures: fps});
    encoder.initialize();
    const drawing = canvas.getContext('2d');
    await renderFrames(() => encoder.addFrameRgba(drawing.getImageData(0, 0, width, height).data));
    encoder.finalize();
    encodedVideo = encoder.FS.readFile(encoder.outputFilename);
  } finally {
    encoder.delete();
  }

  const input = new Input({formats: [MP4], source: new BufferSource(encodedVideo)});
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || await track.getCodec() !== 'avc') throw new ExportError('exportCodec');
    const video = new EncodedVideoPacketSource('avc');
    return await writeVideoFile(new Mp4OutputFormat({fastStart: 'in-memory'}), video, audioSpec,
      () => copyPackets(track, video, signal), signal);
  } finally {
    input.dispose();
  }
}

async function encodeWebm(canvas, renderFrames, audioSpec, signal, onRetry) {
  const config = {width, height, frameRate: fps, bitrate: 10_000_000};
  for (const codec of ['vp9', 'vp8']) {
    signal.throwIfAborted();
    if (!await canEncodeVideo(codec, config)) continue;
    try {
      const video = new CanvasSource(canvas, {codec, bitrate: config.bitrate, keyFrameInterval: 1});
      return await writeVideoFile(new WebMOutputFormat(), video, audioSpec,
        () => renderFrames(frame => video.add(frame / fps, 1 / fps, {keyFrame: frame % fps === 0})), signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error.interfaceMessage) throw error;
      console.warn(`${codec} WebM encoding failed`, error);
      onRetry?.();
    }
  }
  throw new ExportError('exportWebmCodec');
}

export async function exportVideo(settings, {format, signal, onProgress, onFallback, onRetry}) {
  signal.throwIfAborted();

  const iframe = document.createElement('iframe');
  const iframeUrl = new URL('index.html', import.meta.url);
  iframeUrl.search = buildQuery;
  iframeUrl.searchParams.set('export', '');
  iframe.src = iframeUrl.href;
  iframe.className = 'export-frame';
  iframe.title = 'Export scene';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  let audioSpec;
  const webm = format === 'webm';

  try {
    const [renderer, stylesheet] = await Promise.all([
      prepareRenderer(iframe, settings, signal),
      captureStyle(signal, settings),
    ]);
    signal.throwIfAborted();
    audioSpec = await prepareExportAudio(settings, renderer.jingles, webm, signal);
    signal.throwIfAborted();

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const captureFrame = createFrameCapture(iframe.contentDocument.getElementById('stage'), stylesheet, canvas);
    const renderFrames = async (writeFrame) => {
      for (let frame = 0; frame < frameCount; frame++) {
        signal.throwIfAborted();
        try {
          renderer.renderFrame(frame);
          await captureFrame();
        } catch (cause) {
          console.error('Video frame capture', frame + 1, cause);
          throw new ExportError('exportFrameFailed', frame + 1);
        }
        await writeFrame(frame);
        onProgress(frame + 1);
        if (frame % 4 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
    };

    if (webm) return await encodeWebm(canvas, renderFrames, audioSpec, signal, onRetry);

    try {
      if (globalThis.VideoEncoder && await canEncodeVideo('avc', {width, height, frameRate: fps, bitrate})) {
        const video = new CanvasSource(canvas, {codec: 'avc', bitrate, keyFrameInterval: 1});
        return await writeVideoFile(new Mp4OutputFormat({fastStart: 'in-memory'}), video, audioSpec, () => renderFrames(
          frame => video.add(frame / fps, 1 / fps, {keyFrame: frame % fps === 0}),
        ), signal);
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error.interfaceMessage) throw error;
      console.warn('Browser H.264 encoder failed; switching to software encoding', error);
    }
    signal.throwIfAborted();
    onFallback?.();
    try {
      return await encodeInSoftware(canvas, renderFrames, audioSpec, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error.interfaceMessage) throw error;
      console.error('Software H.264 export', error);
      throw new ExportError('exportCodec');
    }
  } finally {
    audioSpec?.dispose();
    iframe.remove();
  }
}
