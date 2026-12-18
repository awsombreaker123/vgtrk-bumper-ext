// Built-in jingles registry.
// To add a new built-in jingle:
// 1. Place the audio file (.mp3, .wav, .ogg, .m4a, etc.) in assets/jingles/.
// 2. Add an entry below with `label` (string or {ru, en}) and `preview` (path relative to index.html).
//    Optional `mp4` (5s AAC .m4a) and `webm` (5s Opus .opus) skip browser re-encoding when jingleStart is 0.
const builtinJingles = {
  'rtr-2010': {
    label: {ru: 'РТР (оригинал)', en: 'RTR (original)'},
    preview: 'assets/sound-dual-mono.wav',
    mp4: 'assets/soundtrack.m4a',
    webm: 'assets/soundtrack.opus',
  },
  'rtr-2008': {
   label: {ru: 'Россия (2008)', en: 'RTR (2008)'},
   preview: 'assets/jingles/2008.wav',
  },
  'rtr-2012': {
   label: {ru: 'Россия-1 (2012-)', en: 'RTR Bumper (2012)'},
   preview: 'assets/jingles/2012.wav',
  },
  // Example built-in entry (place your audio file in assets/jingles/ and uncomment):
  // 'example': {
  //   label: {ru: 'ПРИМЕР', en: 'EXAMPLE'},
  //   preview: 'assets/jingles/example.mp3',
  // },
};

const defaultJingleId = 'rtr-2010';
