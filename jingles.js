// Built-in jingles registry.
// To add a new built-in jingle:
// 1. Place the audio file (.mp3, .wav, .ogg, .m4a, etc.) in assets/jingles/.
// 2. Add an entry below with `label` (string or {ru, en}) and `preview` (path relative to index.html).
//    Optional `mp4` (5s AAC .m4a) and `webm` (5s Opus .opus) skip browser re-encoding when jingleStart is 0.
const builtinJingles = {
  'rtr-classic': {
    label: {ru: 'РТР (оригинал)', en: 'RTR (original)'},
    preview: 'assets/sound-dual-mono.wav',
    mp4: 'assets/soundtrack.m4a',
    webm: 'assets/soundtrack.opus',
  },
  // Example built-in entry (place your audio file in assets/jingles/ and uncomment):
  // 'rainy-t-christmas': {
  //   label: {ru: 'Rainy T — Christmas Time', en: 'Rainy T — Christmas Time'},
  //   preview: 'assets/jingles/rainy-t-christmas.mp3',
  // },
};

const defaultJingleId = 'rtr-classic';
