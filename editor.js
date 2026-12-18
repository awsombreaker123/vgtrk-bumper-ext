'use strict';

const element = (id) => document.getElementById(id);
const fps = 25;
const frameCount = 125;
const editorBuildQuery = new URL(document.currentScript.src).search;
const defaults = Object.freeze({
  title: 'РОССИЯ', compressText: false, logo: 'rtr-cyr', customSvg: '',
  jingle: defaultJingleId, customAudio: '', customAudioName: '', jingleStart: 0,
  blue: '#0054d8', red: '#ce0820', textColor: '#ffffff', markColor: '#ffffff',
  backgroundColor: '#101e38', lightColor: '#437aff', sound: true,
  fontFamily: 'Russia', customFont: null, fontWeight: 700, fontSpacing: 0.52, fontScale: 100, fontStroke: 0,
});
const fontWeights = [400, 500, 700, 900];
const fontMimes = ['font/ttf', 'font/otf', 'font/woff', 'font/woff2'];
const fontFamilyPattern = /^[a-zA-Z0-9_-]{1,48}$/;
const base64Pattern = /^[A-Za-z0-9+/]+={0,2}$/;
const maxFontBytes = 15 * 1024 * 1024;
const maxFontBase64 = 21 * 1024 * 1024;
const maxAudioDataUrl = 15 * 1024 * 1024;
const colorKeys = ['blue', 'red', 'textColor', 'markColor', 'backgroundColor', 'lightColor'];
const colorPattern = /^#[0-9a-f]{6}$/i;
const stage = element('stage');
const viewport = element('viewport');
const audio = element('audio');
const background = element('background');
const plaqueCrop = element('plaqueCrop');
const wordmark = element('wordmark');
const projected = [element('projectedA'), element('projectedB')];
const cube = element('cube');
const cubeVolume = element('cubeVolume');
const exporting = new URLSearchParams(location.search).has('export');
let current = {...defaults};
let frame = 0;
let running = false;
let start = 0;
let activeAnimation = 0;

if (exporting) document.documentElement.classList.add('export');
const fontLoading = document.fonts.load('700 29px Russia');
new ResizeObserver(() => {
  stage.style.transform = `scale(${viewport.clientWidth / 960})`;
}).observe(viewport);

// Map the four corners of a 1100 × 1100 face using a planar homography.
function quadMatrix([x0, y0, x1, y1, x2, y2, x3, y3]) {
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy3 = y0 - y1 + y2 - y3;
  const determinant = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / determinant;
  const h = (dx1 * dy3 - dx3 * dy1) / determinant;
  return [x1-x0+g*x1,y1-y0+g*y1,g,x3-x0+h*x3,y3-y0+h*y3,h,x0,y0];
}

function projectQuad([ax,ay,g,bx,by,h,ox,oy]) {
  const size = 1100;
  return `matrix3d(${[
    ax/size,ay/size,0,g/size,bx/size,by/size,0,h/size,0,0,1,0,ox,oy,0,1,
  ].join(',')})`;
}

const backdropContext = background.getContext('2d', {alpha:false});
const backdropPixels = backdropContext.createImageData(background.width, background.height);
const backdropBasis = backdropLights.map(([cx,cy,sx,sy]) => {
  return Float32Array.from({length:background.width*background.height}, (_, index) => {
    const x = index%background.width/(background.width-1);
    const y = Math.floor(index/background.width)/(background.height-1);
    return Math.exp(-.5*(((x-cx)/sx)**2+((y-cy)/sy)**2));
  });
});
const backdropCache = new Map();
let backdropCacheColor = defaults.backgroundColor;
const particleContext = element('particles').getContext('2d');

function hexToRgb(hex) {
  return hex.slice(1).match(/../g).map((value) => parseInt(value, 16));
}

function drawBackdrop(index) {
  if (backdropCacheColor !== current.backgroundColor) {
    backdropCache.clear();
    backdropCacheColor = current.backgroundColor;
  }
  if (!backdropCache.has(index)) {
    const coeffs = backdropTrack[index];
    const buffer = backdropPixels.data;
    const isDefaultBg = current.backgroundColor === defaults.backgroundColor;
    const targetBg = isDefaultBg ? null : hexToRgb(current.backgroundColor);
    const defaultBg = isDefaultBg ? null : hexToRgb(defaults.backgroundColor);
    const defaultLuma = isDefaultBg ? 0 : 0.2126 * defaultBg[0] + 0.7152 * defaultBg[1] + 0.0722 * defaultBg[2];
    const targetLuma = isDefaultBg ? 0 : 0.2126 * targetBg[0] + 0.7152 * targetBg[1] + 0.0722 * targetBg[2];
    for (let i=0; i<buffer.length/4; i++) {
      let r=coeffs[0], g=coeffs[1], b=coeffs[2];
      for (let j=0; j<backdropBasis.length; j++) {
        const weight = backdropBasis[j][i];
        r += weight*coeffs[j*3+3];
        g += weight*coeffs[j*3+4];
        b += weight*coeffs[j*3+5];
      }
      const noise = ((Math.imul(i+1,169787) ^ Math.imul(index+1,917117)) >>> 11)%11/11-.5;
      if (isDefaultBg) {
        buffer[i*4] = r+noise;
        buffer[i*4+1] = g+noise;
        buffer[i*4+2] = b+noise;
      } else {
        const pixelLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const delta = pixelLuma - defaultLuma;
        // Preserve vignette and ambient modulation while honoring very dark or light custom backgrounds.
        const shadeScale = targetLuma > 180 ? 0.35 : 0.75;
        const gain = delta >= 0
          ? delta * (1 - targetLuma / 320)
          : delta * Math.min(1, targetLuma / Math.max(1, defaultLuma)) * shadeScale;
        buffer[i*4] = targetBg[0] + gain + noise;
        buffer[i*4+1] = targetBg[1] + gain + noise;
        buffer[i*4+2] = targetBg[2] + gain + noise;
      }
      buffer[i*4+3] = 255;
    }
    backdropCache.set(index,new ImageData(new Uint8ClampedArray(buffer),background.width,background.height));
  }
  backdropContext.putImageData(backdropCache.get(index),0,0);
}

function drawParticles(index) {
  particleContext.clearRect(0,0,960,540);
  const isDefaultLight = current.lightColor === defaults.lightColor;
  const [lr, lg, lb] = isDefaultLight ? [194, 215, 255] : hexToRgb(current.lightColor);
  const coreRgb = isDefaultLight
    ? '194,215,255'
    : `${Math.round(lr + (255 - lr) * 0.55)},${Math.round(lg + (255 - lg) * 0.55)},${Math.round(lb + (255 - lb) * 0.55)}`;
  const midRgb = isDefaultLight
    ? '117,160,241'
    : `${Math.round(lr + (255 - lr) * 0.22)},${Math.round(lg + (255 - lg) * 0.22)},${Math.round(lb + (255 - lb) * 0.22)}`;
  const edgeRgb = isDefaultLight ? '108,155,255' : `${lr},${lg},${lb}`;
  for (const [x,y,radius,alpha] of sparkTrack[index] ?? []) {
    const glow = particleContext.createRadialGradient(x,y,0,x,y,radius);
    glow.addColorStop(0,`rgba(${coreRgb},${alpha})`);
    glow.addColorStop(.42,`rgba(${midRgb},${alpha*.49})`);
    glow.addColorStop(1,`rgba(${edgeRgb},0)`);
    particleContext.fillStyle = glow;
    particleContext.fillRect(x-radius,y-radius,radius*2,radius*2);
  }
}

// Coordinates in cube space, fixed to each physical side throughout the turn.
const reliefArtwork = {centerU:.511,centerV:.504,width:.936,height:1.006,depth:.016};

// Lens registration of the reflected vector, in the 320 × 180 camera grid.
// Center and size register the image from the refracted inner face. The last
// two values control transmitted contrast and diffusion through the glass.
const throughGlassImage = {
  7:[204.73,83.73,59.69,121.78,.26,7],
  8:[189.24,85.45,65.25,95.73,.34,6],
  9:[177.11,85.78,65.01,80.25,.43,6],
  10:[169.66,85.98,60.08,68.63,.30,8],
  11:[163.5,86.3,50.2,57.35,.19,11],
  12:[155.02,86.39,25.35,50.97,.22,9],
  13:[152.83,86.85,26.67,44.64,.19,11],
};
const artworkCorners = [[0,0],[1,0],[1,1],[0,1]];

function surfaceArtworkMatrix(mesh, centerU, centerV, width, height, depth) {
  return quadMatrix(artworkCorners.flatMap(([u,v])=>mesh.projectSurface(
    centerU+(u-.5)*width,centerV+(v-.5)*height,depth
  ).map(coordinate=>coordinate*3)));
}

function reflectedArtworkMatrix(inner, [x,y,width,height]) {
  const [centerX,centerY] = inner.project(.5,.5);
  const scaleX = width/(inner.project(1,.5)[0]-inner.project(0,.5)[0]);
  const scaleY = height/(inner.project(.5,1)[1]-inner.project(.5,0)[1]);
  return quadMatrix(artworkCorners.flatMap(([u,v])=>{
    const [px,py] = inner.project(u,v);
    return [(x+(px-centerX)*scaleX)*3,(y+(py-centerY)*scaleY)*3];
  }));
}

function drawLetters(index) {
  for (let faceIndex=0; faceIndex<projected.length; faceIndex++) {
    const plane = projected[faceIndex];
    const wrapper = plane.parentElement;
    const face = selectCubeFace(index,faceIndex);
    wrapper.hidden = !face || face.opacity <= 0;
    if (wrapper.hidden) continue;
    wrapper.style.clipPath = face.clipped;
    const reflection = wrapper.querySelector('.optical-image');
    const aperture = reflection.parentElement;
    const inner = face.opticalPlane && cubeScene(index)?.innerFaces.find(surface=>surface.face===face.mesh);
    const refracted = inner && throughGlassImage[index];
    aperture.hidden = !refracted;
    if (refracted) {
      aperture.style.clipPath = `polygon(${face.mesh.corners.map(([x,y])=>`${x/3.2}% ${y/1.8}%`).join(',')})`;
      reflection.style.transform = projectQuad(reflectedArtworkMatrix(inner,refracted));
      reflection.style.opacity = Math.min(1,refracted[4]/face.opacity);
      reflection.style.filter = `blur(${refracted[5]}px)`;
      reflection.classList.toggle('falloff', index>=11);
    }
    plane.style.opacity = refracted ? .028 : 1;
    const artwork = faceIndex===0 && index>=19 ? redArtworkTrack[index-19] : null;
    const planar = index>=firstRevealFrame;
    let matrix;
    let projectRelief;
    if (face.mesh) {
      const {centerU,centerV,width,height,depth} = reliefArtwork;
      const inWorld = (u,v,z) => face.mesh.projectSurface(
        centerU+(u-.5)*width,centerV+(v-.5)*height,z
      ).map(coordinate=>coordinate*3);
      matrix = surfaceArtworkMatrix(face.mesh,centerU,centerV,width,height,depth);
      projectRelief = (u,v,z=0) => inWorld(u,v,depth*(1-z));
      plane.dataset.cubeFace = face.mesh.n.join(',');
    } else {
      matrix = quadMatrix(face.corners);
      delete plane.dataset.cubeFace;
      if (planar && artwork) {
        const [ax,ay,g,bx,by,h,ox,oy] = matrix;
        const [centerX,centerY,scaleX,scaleY] = artwork;
        const x = centerX-scaleX/2;
        const y = centerY-scaleY/2;
        const w = 1+g*x+h*y;
        matrix = [ax*scaleX/w,ay*scaleX/w,g*scaleX/w,bx*scaleY/w,by*scaleY/w,h*scaleY/w,
          (ox+ax*x+bx*y)/w,(oy+ay*x+by*y)/w];
      }
    }
    plane.style.transform = projectQuad(matrix);
    wrapper.style.opacity = face.opacity;
    plane.classList.toggle('near-reflection', index === 7 && faceIndex === 0);
    plane.style.setProperty('--face-tint', `${index === 6 ? 45 : 19*(1-cubeFacing(index))}%`);
    plane.classList.toggle('planar-artwork', Boolean(artwork));
    if (artwork) {
      const phase = Math.min(1,(index-18)/4);
      const [r,g,b] = artwork.slice(4).map(value => Math.round(phase*(value-255)));
      plane.style.setProperty('--artwork-light', `rgb(from var(--mark-color) calc(r + ${r}) calc(g + ${g}) calc(b + ${b}))`);
    }
    wrapper.style.filter = index===11 && faceIndex===1 ? 'blur(1.3px)'
      : artwork ? `blur(${index<29 ? .28 : .22}px)` : '';
    const walls = wrapper.querySelector('.letter-walls');
    walls.style.opacity = refracted ? .025 : 1;
    walls.innerHTML = planar ? '' : reliefShape(matrix,index,faceIndex,projectRelief);
  }
}

const plaqueLight = element('plaqueLight').getContext('2d');
const plaquePixels = plaqueLight.createImageData(270,84);
const bloomSurface = element('logoBloom');
const bloomContext = bloomSurface.getContext('2d');
const bloomPixels = bloomContext.createImageData(960,37);

function palettesDelta(a,b) {
  const channels = (hex) => hex.slice(1).match(/../g).map(value=>parseInt(value,16));
  return channels(a).map((value,index)=>value-channels(b)[index]);
}

// Custom colours: rebuild a measured pixel from its luminance (plaque) or glow
// intensity (bloom) instead of adding RGB offsets to the stock blue optics.
const baseBlueLuma = .2126*0+.7152*84+.0722*216;
function plaqueRecolor(targetHex) {
  const target = hexToRgb(targetHex);
  const targetLuma = (.2126*target[0]+.7152*target[1]+.0722*target[2])/255;
  // Light panels keep the highlight shape without washing out to flat white.
  const highlightGain = 1-.35*targetLuma;
  return (c0, c1, c2, data, level) => {
    const luma = .2126*c0+.7152*c1+.0722*c2;
    if (luma <= baseBlueLuma) {
      const shade = luma/baseBlueLuma;
      data[level]=target[0]*shade; data[level+1]=target[1]*shade; data[level+2]=target[2]*shade;
    } else {
      const lift = Math.pow(Math.min(1,(luma-baseBlueLuma)/(255-baseBlueLuma)),1.1)*highlightGain;
      data[level]=target[0]+(255-target[0])*lift;
      data[level+1]=target[1]+(255-target[1])*lift;
      data[level+2]=target[2]+(255-target[2])*lift;
    }
  };
}
function bloomRecolor(targetHex) {
  const target = hexToRgb(targetHex);
  return (c0, c1, c2, data, level) => {
    const peak = Math.max(c0,c1,c2)/255;
    const whiteCore = Math.min(c0,c1,c2)/255;
    for (let channel=0; channel<3; channel++) {
      const glow = target[channel]*peak;
      data[level+channel] = Math.max(0,Math.min(255,glow+(255-glow)*whiteCore));
    }
  };
}

function drawOpticalProfile(target, profiles, rows, step, tint, clearEdge, xCoordinates, recolor = null) {
  const {width,height,data} = target;
  const xScale = (profiles[0].length-1)/(width-1);
  let y0 = 0;
  for (let y=0; y<height; y++) {
    const offset = y*step;
    while (y0<rows.length-2 && rows[y0+1]<offset) y0++;
    const yBlend = Math.max(0,Math.min(1,(offset-rows[y0])/(rows[y0+1]-rows[y0])));
    const top = profiles[y0];
    const bottom = profiles[y0+1];
    for (let x=0; x<width; x++) {
      const pos=xCoordinates ? xCoordinates[x] : x*xScale;
      const level = (y*width+x)*4;
      if (pos < 0 || pos > top.length-1) {
        data[level+3]=0;
        continue;
      }
      const left=Math.min(top.length-2,Math.floor(pos));
      const t=pos-left;
      const c0=(top[left][0]*(1-t)+top[left+1][0]*t)*(1-yBlend)+(bottom[left][0]*(1-t)+bottom[left+1][0]*t)*yBlend;
      const c1=(top[left][1]*(1-t)+top[left+1][1]*t)*(1-yBlend)+(bottom[left][1]*(1-t)+bottom[left+1][1]*t)*yBlend;
      const c2=(top[left][2]*(1-t)+top[left+1][2]*t)*(1-yBlend)+(bottom[left][2]*(1-t)+bottom[left+1][2]*t)*yBlend;
      if (recolor) recolor(c0,c1,c2,data,level);
      else {
        const material = clearEdge ? 0 : 1-Math.min(c0,c1,c2)/255;
        data[level]=c0+tint[0]*(clearEdge ? c0/255 : material);
        data[level+1]=c1+tint[1]*(clearEdge ? c1/255 : material);
        data[level+2]=c2+tint[2]*(clearEdge ? c2/255 : material);
      }
      data[level+3]=clearEdge ? Math.round(255*Math.min(1,(offset+1)/3,(height-y)/4)) : 255;
    }
  }
}

function drawLogoLights(index) {
  const at = index-firstRevealFrame;
  bloomSurface.hidden = at<0;
  if (at<0) return;
  drawOpticalProfile(plaquePixels,blueLightProfiles[at],blueLightRows,1,palettesDelta(current.blue,defaults.blue),false,undefined,
    current.blue === defaults.blue ? null : plaqueRecolor(current.blue));
  plaqueLight.putImageData(plaquePixels,0,0);
  const [originalLeft,,originalRed] = revealPose(index,referencePlaqueWidth);
  const [left,,red] = revealPose(index);
  const sourceScale = (bloomProfiles[at][0].length-1)/499.5;
  const xCoordinates = Float32Array.from({length:bloomPixels.width}, (_,x) => {
    const original = x<left ? originalLeft+(x-left)
      : x>=red ? originalRed+(x-red)
      : originalLeft+(x-left)*(originalRed-originalLeft)/(red-left);
    return (original-230)*sourceScale;
  });
  drawOpticalProfile(bloomPixels,bloomProfiles[at],bloomLightRows,2,palettesDelta(current.lightColor,defaults.lightColor),true,xCoordinates,
    current.lightColor === defaults.lightColor ? null : bloomRecolor(current.lightColor));
  bloomContext.putImageData(bloomPixels,0,0);
}

// Optical softness measured at the moving cube edges, in stage pixels.
const rotationBlur = [2.8,3.1,2.7,1.55,1.35,1.35,1.2,.82,.67,.44,.41,.42,.47,.42,.42];

function renderFrame(index) {
  frame = Math.max(0, Math.min(frameCount - 1, Math.round(index)));
  drawBackdrop(frame);
  drawParticles(frame);
  const blur = rotationBlur[frame-firstCameraFrame];
  cubeVolume.style.filter = blur ? `blur(${blur}px)` : '';
  drawCube(cube,frame,current.red===defaults.red,current.red);
  drawLetters(frame);
  plaqueCrop.hidden = frame < firstRevealFrame;
  if (!plaqueCrop.hidden) {
    const [left,blueRight,,,typeOffset] = revealPose(frame);
    Object.assign(plaqueCrop.style, {left: `${left}px`, top: '244px', width: `${blueRight-left}px`});
    stage.style.setProperty('--word-offset', `${typeOffset}px`);
  }
  drawLogoLights(frame);
  element('position').value = frame;
  element('time').value = uiSeconds(frame / fps);
}

function parseSvgLength(value) {
  if (typeof value !== 'string') return NaN;
  const match = value.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(px|pt|pc|mm|cm|in)?$/i);
  if (!match) return NaN;
  const unitScale = {px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96};
  const unit = (match[2] ?? 'px').toLowerCase();
  return Number(match[1]) * unitScale[unit];
}

function checkSvg(source) {
  if (typeof source !== 'string' || !source.trim() || source.length > 400000) {
    throw new InterfaceError('uploadLimit');
  }
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || doc.querySelector('parsererror')) throw new InterfaceError('invalidSvg');
  if (!root.hasAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const viewBox = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (!viewBox || viewBox.length !== 4 || viewBox.some((part) => !Number.isFinite(part)) || viewBox[2] <= 0 || viewBox[3] <= 0) {
    const width = parseSvgLength(root.getAttribute('width'));
    const height = parseSvgLength(root.getAttribute('height'));
    if (!(width > 0 && height > 0)) throw new InterfaceError('svgSize');
    root.setAttribute('viewBox', `0 0 ${width} ${height}`);
  }
  root.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  root.removeAttribute('width');
  root.removeAttribute('height');
  return new XMLSerializer().serializeToString(root);
}

function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InterfaceError('invalidSettings');
  const next = {...defaults};
  if (input.title != null) {
    if (typeof input.title !== 'string' || input.title.length > 100) throw new InterfaceError('titleLimit');
    next.title = input.title;
  }
  if (typeof input.compressText === 'boolean') next.compressText = input.compressText;
  if (input.logo != null) {
    if (input.logo !== 'custom' && !Object.hasOwn(builtinMarks, input.logo)) throw new InterfaceError('unknownEmblem');
    next.logo = input.logo;
  }
  if (input.jingle != null) {
    if (input.jingle !== 'custom' && input.jingle !== 'none' && !Object.hasOwn(builtinJingles, input.jingle)) {
      throw new InterfaceError('unknownJingle');
    }
    next.jingle = input.jingle;
  }
  if (input.customAudio != null && input.customAudio !== '') {
    if (typeof input.customAudio !== 'string' || input.customAudio.length > maxAudioDataUrl) throw new InterfaceError('audioUploadLimit');
    if (!/^data:(?:audio\/[a-z0-9.+-]+|application\/ogg);base64,/i.test(input.customAudio)) {
      throw new InterfaceError('audioReadFailed');
    }
    next.customAudio = input.customAudio;
  }
  if (typeof input.customAudioName === 'string') next.customAudioName = input.customAudioName.slice(0, 120);
  if (next.jingle === 'custom' && !next.customAudio) throw new InterfaceError('missingAudio');
  if (input.jingleStart != null && input.jingleStart !== '') {
    const startSec = Number(input.jingleStart);
    if (!Number.isFinite(startSec) || startSec < 0 || startSec > 86400) throw new InterfaceError('invalidJingleStart');
    next.jingleStart = startSec;
  }
  for (const key of colorKeys) {
    if (input[key] == null) continue;
    if (!colorPattern.test(input[key])) throw new InterfaceError('invalidColor', key);
    next[key] = input[key].toLowerCase();
  }
  if (input.customSvg) next.customSvg = checkSvg(input.customSvg);
  if (next.logo === 'custom' && !next.customSvg) throw new InterfaceError('missingSvg');
  if (typeof input.sound === 'boolean') next.sound = input.sound;
  if (input.customFont != null) {
    const font = input.customFont;
    if (typeof font !== 'object' || Array.isArray(font)
      || typeof font.family !== 'string' || !fontFamilyPattern.test(font.family)
      || !fontMimes.includes(font.mime)
      || typeof font.data !== 'string' || font.data.length > maxFontBase64 || !base64Pattern.test(font.data)) {
      throw new InterfaceError('invalidFontSettings');
    }
    next.customFont = {family: font.family, name: String(font.name ?? font.family).slice(0, 80), mime: font.mime, data: font.data};
  }
  if (input.fontFamily != null) {
    if (input.fontFamily !== 'Russia' && input.fontFamily !== next.customFont?.family) throw new InterfaceError('invalidFontSettings');
    next.fontFamily = input.fontFamily;
  } else if (next.customFont) next.fontFamily = next.customFont.family;
  if (next.fontFamily === 'Russia') next.customFont = null;
  const fontNumber = (key, min, max) => {
    if (input[key] == null || input[key] === '') return;
    const value = Number(input[key]);
    if (!Number.isFinite(value) || value < min || value > max) throw new InterfaceError('invalidFontSettings');
    next[key] = value;
  };
  fontNumber('fontSpacing', -5, 20);
  fontNumber('fontScale', 50, 150);
  fontNumber('fontStroke', 0, 4);
  if (input.fontWeight != null) {
    const weight = Number(input.fontWeight);
    if (!fontWeights.includes(weight)) throw new InterfaceError('invalidFontSettings');
    next.fontWeight = weight;
  }
  return next;
}

const textMeasure = document.createElement('canvas').getContext('2d');
const maxPlaqueWidth = 867;
function defaultTitleFont(settings = current) {
  return settings.fontFamily === defaults.fontFamily && settings.fontWeight === defaults.fontWeight
    && settings.fontSpacing === defaults.fontSpacing && settings.fontScale === defaults.fontScale
    && settings.fontStroke === defaults.fontStroke;
}
function standardWordmark(settings = current) {
  return settings.title === defaults.title && defaultTitleFont(settings);
}
function applyTitleFont() {
  if (defaultTitleFont()) {
    for (const property of ['font-family', 'font-weight', 'letter-spacing', '-webkit-text-stroke', 'paint-order']) {
      wordmark.style.removeProperty(property);
    }
    return;
  }
  wordmark.style.fontFamily = current.fontFamily === 'Russia' ? 'Russia' : `"${current.fontFamily}", Russia, sans-serif`;
  wordmark.style.fontWeight = String(current.fontWeight);
  wordmark.style.letterSpacing = `${current.fontSpacing}px`;
  if (current.fontStroke > 0) {
    wordmark.style.setProperty('-webkit-text-stroke', `${current.fontStroke}px #000000`);
    wordmark.style.setProperty('paint-order', 'stroke fill');
  } else {
    wordmark.style.removeProperty('-webkit-text-stroke');
    wordmark.style.removeProperty('paint-order');
  }
}
function fitWordmark() {
  if (!defaultTitleFont()) return fitCustomWordmark();
  textMeasure.font = '700 29px Russia';
  textMeasure.letterSpacing = '.522px';
  const reference = textMeasure.measureText(defaults.title);
  const metrics = textMeasure.measureText(current.title);
  // Ink bounds of the stock vector in the 135 × 42 plate coordinates.
  const leftPadding = 12.675;
  const rightPadding = 12.674;
  const referenceInk = referencePlaqueWidth-leftPadding-rightPadding;
  let scaleX = referenceInk / Math.max(1,reference.actualBoundingBoxLeft+reference.actualBoundingBoxRight);
  let scaleY = 22.488 / Math.max(1,reference.actualBoundingBoxAscent+reference.actualBoundingBoxDescent);
  let inkWidth = Math.max(0,metrics.actualBoundingBoxLeft+metrics.actualBoundingBoxRight)*scaleX;
  const textBaseline = (29+reference.fontBoundingBoxAscent-reference.fontBoundingBoxDescent)/2;
  const stockInkCenter = textBaseline+(reference.actualBoundingBoxDescent-reference.actualBoundingBoxAscent)/2;
  let rawPlaqueWidth = leftPadding+inkWidth+rightPadding;
  if (current.compressText && current.title !== defaults.title && rawPlaqueWidth > maxPlaqueWidth) {
    const maxInk = maxPlaqueWidth - leftPadding - rightPadding;
    const fitRatio = maxInk / Math.max(1, inkWidth);
    // Condense horizontally first to preserve bumper height, then scale proportionally if still too wide.
    const condense = Math.max(0.65, fitRatio);
    const uniform = fitRatio / condense;
    scaleX *= fitRatio;
    scaleY *= uniform;
    inkWidth = maxInk;
    rawPlaqueWidth = maxPlaqueWidth;
  }
  const verticalOffset = scaleY*(14.5-stockInkCenter);
  plaqueWidth = current.title === defaults.title ? referencePlaqueWidth : rawPlaqueWidth;
  stage.style.setProperty('--plaque-width', `${plaqueWidth}px`);
  wordmark.style.setProperty('--ink-left', `${leftPadding+metrics.actualBoundingBoxLeft*scaleX}px`);
  wordmark.style.transform = `translateY(calc(-50% + ${verticalOffset}px)) scale(${scaleX}, ${scaleY})`;
}

// Same plate geometry as fitWordmark(), measured with the selected face and parameters.
function fitCustomWordmark() {
  textMeasure.font = '700 29px Russia';
  textMeasure.letterSpacing = '.522px';
  const reference = textMeasure.measureText(defaults.title);
  const style = getComputedStyle(wordmark);
  const size = parseFloat(style.fontSize) || 29;
  textMeasure.font = `${style.fontStyle || 'normal'} ${current.fontWeight} ${size}px ${style.fontFamily || 'Russia'}`;
  textMeasure.letterSpacing = `${current.fontSpacing}px`;
  const metrics = textMeasure.measureText(current.title || ' ');
  const stroke = current.fontStroke;
  const leftPadding = 12.675;
  const rightPadding = 12.674;
  const referenceInk = referencePlaqueWidth-leftPadding-rightPadding;
  const referenceScaleX = referenceInk / Math.max(1,reference.actualBoundingBoxLeft+reference.actualBoundingBoxRight);
  const referenceScaleY = 22.488 / Math.max(1,reference.actualBoundingBoxAscent+reference.actualBoundingBoxDescent);
  const ascent = Number(metrics.actualBoundingBoxAscent) || size*.72;
  const descent = Number(metrics.actualBoundingBoxDescent) || size*.2;
  const targetInkHeight = 22.488 * (current.fontScale / 100);
  let scaleY = targetInkHeight / Math.max(1, ascent+descent+stroke);
  let scaleX = scaleY * referenceScaleX / referenceScaleY;
  let inkWidth = Math.max(0,metrics.actualBoundingBoxLeft+metrics.actualBoundingBoxRight+stroke)*scaleX;
  const fontAscent = Number(metrics.fontBoundingBoxAscent) || size*.8;
  const fontDescent = Number(metrics.fontBoundingBoxDescent) || size*.2;
  const textBaseline = (size+fontAscent-fontDescent)/2;
  const inkCenter = textBaseline+(descent-ascent)/2;
  let rawPlaqueWidth = leftPadding+inkWidth+rightPadding;
  if (current.compressText && rawPlaqueWidth > maxPlaqueWidth) {
    const maxInk = maxPlaqueWidth - leftPadding - rightPadding;
    const fitRatio = maxInk / Math.max(1, inkWidth);
    const condense = Math.max(0.65, fitRatio);
    scaleX *= fitRatio;
    scaleY *= fitRatio / condense;
    inkWidth = maxInk;
    rawPlaqueWidth = maxPlaqueWidth;
  }
  const verticalOffset = scaleY*(14.5-inkCenter);
  plaqueWidth = rawPlaqueWidth;
  stage.style.setProperty('--plaque-width', `${plaqueWidth}px`);
  wordmark.style.setProperty('--ink-left', `${leftPadding+(metrics.actualBoundingBoxLeft+stroke/2)*scaleX}px`);
  wordmark.style.transform = `translateY(calc(-50% + ${verticalOffset}px)) scale(${scaleX}, ${scaleY})`;
}

let preparedMark;
let outlineReady = Promise.resolve();
let loadedAudioSource;

function jingleLabel(id) {
  if (id === 'none') return uiText('noSound');
  if (id === 'custom') {
    return current.customAudioName ? `${uiText('customAudio')} (${current.customAudioName})` : uiText('customAudio');
  }
  const entry = builtinJingles[id];
  if (!entry) return id;
  if (typeof entry.label === 'string') return entry.label;
  return entry.label?.[interfaceLanguage] ?? entry.label?.ru ?? entry.label?.en ?? id;
}

function syncJingleOptions() {
  const select = element('jingle');
  const fragment = document.createDocumentFragment();
  for (const id of Object.keys(builtinJingles)) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = jingleLabel(id);
    fragment.append(option);
  }
  const customOption = document.createElement('option');
  customOption.value = 'custom';
  customOption.textContent = jingleLabel('custom');
  customOption.disabled = !current.customAudio;
  fragment.append(customOption);
  const noneOption = document.createElement('option');
  noneOption.value = 'none';
  noneOption.textContent = jingleLabel('none');
  fragment.append(noneOption);
  select.replaceChildren(fragment);
  select.value = current.jingle;
}

function resolveAudioSource() {
  if (current.jingle === 'none') return '';
  if (current.jingle === 'custom') return current.customAudio;
  return builtinJingles[current.jingle]?.preview ?? '';
}

function updateAppearance() {
  const svg = current.logo === 'custom' ? current.customSvg : builtinMarks[current.logo];
  const uri = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  const image = `url("${uri}")`;
  if (preparedMark !== uri) {
    preparedMark = uri;
    outlineReady = prepareLetterOutline(uri)
      .then(() => drawLetters(frame))
      .catch(() => {
        if (preparedMark === uri) preparedMark = '';
        uiStatus('status', 'logoLoadFailed');
      });
  }
  stage.style.setProperty('--mark-image', image);
  stage.style.setProperty('--mark-color', current.markColor);
  stage.style.setProperty('--blue', current.blue);
  stage.style.setProperty('--red', current.red);
  const isDefaultRed = current.red === defaults.red;
  stage.style.setProperty('--cube-light', isDefaultRed ? '#ef080e' : `color-mix(in srgb,${current.red},#fff 13%)`);
  stage.style.setProperty('--cube-mid', isDefaultRed ? '#ce0714' : current.red);
  stage.style.setProperty('--cube-hot', isDefaultRed ? '#f01213' : `color-mix(in srgb,${current.red},#fff 21%)`);
  stage.style.setProperty('--cube-deep', isDefaultRed ? '#67060c' : `color-mix(in srgb,${current.red},#10040b 62%)`);
  stage.style.setProperty('--text', current.textColor);
  stage.classList.toggle('custom-blue', current.blue !== defaults.blue);
  const tones = isDefaultRed ? null : cubeToneVariables(current.red);
  for (const name of Object.keys(cubeToneDefaults)) {
    if (tones) stage.style.setProperty(name, tones[name]);
    else stage.style.removeProperty(name);
  }
  element('backgroundTint').style.opacity = 0;
  wordmark.textContent = current.title;
  wordmark.parentElement.classList.toggle('has-standard-wordmark', standardWordmark());
  applyTitleFont();
  wordmark.style.transform = 'none';
  fitWordmark();
  renderFrame(frame);
  audio.muted = !current.sound || current.jingle === 'none';
  if (!exporting) {
    const nextAudioSource = resolveAudioSource();
    if (loadedAudioSource !== nextAudioSource) {
      loadedAudioSource = nextAudioSource;
      if (!nextAudioSource) {
        if (!audio.paused) audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } else {
        audio.src = nextAudioSource;
        audio.load();
      }
    }
  }
  element('logo').querySelector('[value=custom]').disabled = !current.customSvg;
  syncJingleOptions();
  element('jingleStart').disabled = current.jingle === 'none';
  return outlineReady;
}

const loadedFontFaces = new Map();
async function loadCustomFont(font) {
  const key = `${font.family}:${font.data.length}`;
  if (!loadedFontFaces.has(key)) {
    const face = new FontFace(font.family, `url("data:${font.mime};base64,${font.data}")`, {weight: '100 900'});
    loadedFontFaces.set(key, face.load().then(() => { document.fonts.add(face); return face; }));
  }
  try { await loadedFontFaces.get(key); }
  catch (error) {
    loadedFontFaces.delete(key);
    console.warn('Custom font could not be loaded', error);
    throw new InterfaceError('customFontFailed');
  }
  await document.fonts.load(`${'normal'} 700 29px "${font.family}"`, ' ').catch(() => {});
}

async function setSettings(props) {
  const next = validate(props);
  if (next.customFont) await loadCustomFont(next.customFont);
  current = next;
  rememberFont(current.customFont);
  for (const key of ['title', 'logo', ...colorKeys]) element(key).value = current[key];
  syncFontControls();
  element('compressText').checked = current.compressText;
  element('jingleStart').value = String(current.jingleStart);
  element('sound').checked = current.sound;
  return updateAppearance();
}

function stop() {
  running = false;
  cancelAnimationFrame(activeAnimation);
  if (!audio.paused) audio.pause();
  element('play').setAttribute('aria-label', uiText('play'));
  element('play').setAttribute('aria-pressed', 'false');
}

function syncAudioPosition() {
  if (!loadedAudioSource || current.jingle === 'none') {
    if (!audio.paused) audio.pause();
    return false;
  }
  const targetTime = Math.max(0, current.jingleStart + frame / fps);
  if (audio.readyState > 0) {
    if (Number.isFinite(audio.duration) && targetTime >= audio.duration) {
      if (!audio.paused) audio.pause();
      return false;
    }
    audio.currentTime = targetTime;
  }
  return true;
}

function seek(value) {
  renderFrame(value);
  syncAudioPosition();
}

function tick(now) {
  if (!running) return;
  const time = (now-start)/1000;
  if (time >= frameCount / fps) {
    renderFrame(frameCount - 1);
    stop();
    return;
  }
  const nextFrame = Math.floor(time * fps);
  if (nextFrame !== frame) renderFrame(nextFrame);
  activeAnimation = requestAnimationFrame(tick);
}

function play() {
  if (frame === frameCount - 1) seek(0);
  running = true;
  start = performance.now() - frame*1000/fps;
  element('play').setAttribute('aria-label', uiText('pause'));
  element('play').setAttribute('aria-pressed', 'true');
  if (syncAudioPosition()) {
    audio.play().catch(() => {});
  }
  activeAnimation = requestAnimationFrame(tick);
}

element('play').addEventListener('click', () => {
  if (running) stop();
  else play();
});
element('replay').addEventListener('click', () => {
  stop();
  seek(0);
  play();
});
element('position').addEventListener('input', (event) => {
  stop();
  seek(Number(event.currentTarget.value));
});
element('controls').addEventListener('submit', (event) => event.preventDefault());
for (const key of ['title', 'logo', ...colorKeys]) {
  element(key).addEventListener('input', (event) => {
    current[key] = event.currentTarget.value;
    clearDownload();
    updateAppearance();
  });
}
element('compressText').addEventListener('input', (event) => {
  current.compressText = event.currentTarget.checked;
  clearDownload();
  updateAppearance();
});
element('jingle').addEventListener('change', (event) => {
  current.jingle = event.currentTarget.value;
  clearDownload();
  updateAppearance();
  if (running) {
    if (syncAudioPosition()) audio.play().catch(() => {});
  }
});
element('jingleStart').addEventListener('input', (event) => {
  const raw = event.currentTarget.value.trim();
  const parsed = raw === '' ? 0 : Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 86400) return;
  current.jingleStart = parsed;
  clearDownload();
  if (running) {
    if (syncAudioPosition()) audio.play().catch(() => {});
  } else {
    syncAudioPosition();
  }
});
element('sound').addEventListener('input', (event) => {
  current.sound = event.currentTarget.checked;
  audio.muted = !current.sound || current.jingle === 'none';
});
element('uploadAudio').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 10 * 1024 * 1024) throw new InterfaceError('audioUploadLimit');
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    if (!/^data:(?:audio\/[a-z0-9.+-]+|application\/ogg);base64,/i.test(dataUrl)) {
      throw new InterfaceError('audioReadFailed');
    }
    await setSettings({...current, jingle: 'custom', customAudio: dataUrl, customAudioName: file.name, jingleStart: 0});
    clearDownload();
    uiStatus('status', 'uploaded', file.name);
  } catch (error) { uiErrorStatus('status', error, 'audioReadFailed'); }
  event.target.value = '';
});
element('upload').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 400000) throw new InterfaceError('uploadLimit');
    await setSettings({...current, customSvg: await file.text(), logo:'custom'});
    clearDownload();
    uiStatus('status', 'uploaded', file.name);
  } catch (error) { uiErrorStatus('status', error, 'svgReadFailed'); }
  event.target.value = '';
});
element('save').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(current, null, 2)], {type: 'application/json'});
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), {href:url, download:uiText('settingsFile')});
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  uiStatus('status', 'settingsSaved');
});
element('open').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    await setSettings(JSON.parse(await file.text()));
    clearDownload();
    uiStatus('status', 'settingsLoaded');
  }
  catch (error) { uiErrorStatus('status', error, 'invalidSettings'); }
  event.target.value = '';
});
element('reset').addEventListener('click', () => {
  clearDownload();
  setSettings(defaults);
  uiStatus('status', 'settingsReset');
});

// Title font library: uploaded faces stay in this browser's IndexedDB. Storage
// failures (private mode, file://, headless) only disable persistence.
let fontLibrary = [];
const fontDb = new Promise((resolve, reject) => {
  try {
    const request = indexedDB.open('vgtrk-font-library', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('fonts', {keyPath: 'family'});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  } catch (error) { reject(error); }
});
fontDb.catch(() => {});
async function fontStore(mode, action) {
  try {
    const db = await fontDb;
    return await new Promise((resolve, reject) => {
      const request = action(db.transaction('fonts', mode).objectStore('fonts'));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    console.warn('Font library unavailable', error);
    return undefined;
  }
}
function rememberFont(font) {
  if (!font || fontLibrary.some(entry => entry.family === font.family)) return;
  fontLibrary.push({...font});
  fontStore('readwrite', store => store.put({...font}));
  refreshFontList();
}
function syncFontControls() {
  element('fontFamily').value = current.fontFamily;
  element('fontWeight').value = String(current.fontWeight);
  element('fontSpacing').value = String(current.fontSpacing);
  element('fontScale').value = String(current.fontScale);
  element('fontStroke').value = String(current.fontStroke);
}
function refreshFontList() {
  const select = element('fontFamily');
  const list = element('fontList');
  select.querySelectorAll('option[data-custom]').forEach(option => option.remove());
  list.replaceChildren();
  for (const font of fontLibrary) {
    const option = new Option(font.name, font.family);
    option.dataset.custom = '';
    select.add(option);
    const row = document.createElement('div');
    row.className = 'font-row';
    const meta = document.createElement('div');
    meta.className = 'font-meta';
    const name = document.createElement('span');
    name.className = 'font-name';
    name.textContent = font.name;
    const sample = document.createElement('span');
    sample.className = 'font-sample';
    sample.style.fontFamily = `"${font.family}", sans-serif`;
    sample.textContent = uiText('fontSample');
    meta.append(name, sample);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = uiText('deleteFont');
    remove.setAttribute('aria-label', `${uiText('deleteFont')}: ${font.name}`);
    remove.addEventListener('click', async () => {
      fontLibrary = fontLibrary.filter(entry => entry.family !== font.family);
      await fontStore('readwrite', store => store.delete(font.family));
      if (current.fontFamily === font.family) {
        await setSettings({...current, fontFamily: 'Russia', customFont: null});
        clearDownload();
      }
      refreshFontList();
    });
    row.append(meta, remove);
    list.append(row);
  }
  if (current) select.value = current.fontFamily;
}
document.addEventListener('interface-language', () => { if (fontLibrary.length) refreshFontList(); });
if (!exporting) {
  fontStore('readonly', store => store.getAll()).then(async fonts => {
    if (!Array.isArray(fonts)) return;
    for (const font of fonts) {
      if (!font || !fontFamilyPattern.test(font.family) || !fontMimes.includes(font.mime) || typeof font.data !== 'string') continue;
      if (fontLibrary.some(entry => entry.family === font.family)) continue;
      fontLibrary.push({family: font.family, name: String(font.name || font.family).slice(0, 80), mime: font.mime, data: font.data});
      loadCustomFont(font).catch(() => {});
    }
    refreshFontList();
  });
}

function fontSignature(bytes) {
  const tag = String.fromCharCode(...bytes.subarray(0, 4));
  if (tag === 'wOFF') return 'font/woff';
  if (tag === 'wOF2') return 'font/woff2';
  if (tag === 'OTTO') return 'font/otf';
  if (tag === '\x00\x01\x00\x00' || tag === 'true') return 'font/ttf';
  return '';
}
function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}
element('fontUpload').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > maxFontBytes || !/\.(?:ttf|otf|woff2?)$/i.test(file.name)) throw new InterfaceError('fontUploadLimit');
    let buffer;
    try { buffer = await file.arrayBuffer(); } catch { throw new InterfaceError('fontReadFailed'); }
    const mime = fontSignature(new Uint8Array(buffer));
    if (!mime) throw new InterfaceError('invalidFont');
    const family = `UserFont-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 80) || family;
    const font = {family, name, mime, data: bytesToBase64(buffer)};
    await setSettings({...current, fontFamily: family, customFont: font});
    clearDownload();
    uiStatus('status', 'fontLoaded', name);
  } catch (error) { uiErrorStatus('status', error, 'fontReadFailed'); }
  event.target.value = '';
});
element('fontFamily').addEventListener('change', async (event) => {
  const family = event.target.value;
  const font = family === 'Russia' ? null : fontLibrary.find(entry => entry.family === family);
  try {
    await setSettings({...current, fontFamily: font ? family : 'Russia', customFont: font ?? null});
    clearDownload();
  } catch (error) {
    uiErrorStatus('status', error, 'customFontFailed');
    syncFontControls();
  }
});
for (const key of ['fontWeight', 'fontSpacing', 'fontScale', 'fontStroke']) {
  element(key).addEventListener('change', async (event) => {
    try {
      await setSettings({...current, [key]: Number(event.target.value)});
      clearDownload();
    } catch (error) {
      uiErrorStatus('status', error, 'invalidFontSettings');
      syncFontControls();
    }
  });
}

// Metadata may arrive after play()/seek(): apply jingleStart + frame/fps once it does.
audio.addEventListener('loadedmetadata', () => {
  if (!loadedAudioSource || current.jingle === 'none') return;
  const targetTime = Math.max(0, current.jingleStart + frame / fps);
  if (!running && Math.abs(audio.currentTime - targetTime) < 1 / fps) return;
  if (syncAudioPosition() && running && audio.paused) audio.play().catch(() => {});
});

const exportButton = element('exportVideo');
const exportFormat = element('exportFormat');
const download = element('downloadVideo');
let downloadedFormat;
let activeExport;
let downloadUrl;
function clearDownload() {
  if (downloadUrl) {
    URL.revokeObjectURL(downloadUrl);
    downloadUrl = undefined;
  }
  downloadedFormat = undefined;
  download.removeAttribute('href');
  download.hidden = true;
}
exportFormat.addEventListener('change', () => {
  element('exportExtension').textContent = exportFormat.selectedOptions[0].textContent;
  download.hidden = downloadedFormat !== exportFormat.value;
});
document.addEventListener('interface-language', () => {
  element('play').setAttribute('aria-label', uiText(running ? 'pause' : 'play'));
  element('time').value = uiSeconds(frame / fps);
  syncJingleOptions();
  if (downloadedFormat) download.download = `${uiText('exportFile')}.${downloadedFormat}`;
});
exportButton.addEventListener('click', async () => {
  if (activeExport) return;
  const settings = {...current};
  const format = exportFormat.value;
  const formatLabel = exportFormat.selectedOptions[0].textContent;
  const controller = new AbortController();
  const progress = element('progress');
  const progressRow = element('exportProgress');
  activeExport = controller;
  exportButton.disabled = exportFormat.disabled = true;
  progress.value = 0;
  progressRow.hidden = false;
  uiStatus('exportStatus', 'exportPreparing');

  try {
    if (location.protocol === 'file:') throw new InterfaceError('exportFileProtocol');
    const {exportVideo} = await import('./export-video.js' + editorBuildQuery);
    let software = false;
    const blob = await exportVideo(settings, {
      format,
      signal: controller.signal,
      onFallback: () => {
        software = true;
        progress.value = 0;
        uiStatus('exportStatus', 'exportSoftware');
      },
      onRetry: () => {
        progress.value = 0;
        uiStatus('exportStatus', 'exportRendering');
      },
      onProgress: value => {
        if (value === 1 && !software) uiStatus('exportStatus', 'exportRendering');
        if (value === frameCount) uiStatus('exportStatus', 'exportAssembly', formatLabel);
        progress.value = value;
      },
    });
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = URL.createObjectURL(blob);
    download.href = downloadUrl;
    downloadedFormat = format;
    download.download = `${uiText('exportFile')}.${downloadedFormat}`;
    download.hidden = false;
    download.click();
    uiStatus('exportStatus', 'exportReady', formatLabel);
  } catch (error) {
    if (controller.signal.aborted) uiStatus('exportStatus', 'exportCanceled');
    else {
      console.error('Video export', error);
      uiErrorStatus('exportStatus', error, 'exportFailed');
    }
  } finally {
    activeExport = undefined;
    exportButton.disabled = exportFormat.disabled = false;
    progressRow.hidden = true;
  }
});
element('cancelExport').addEventListener('click', () => activeExport?.abort());
window.addEventListener('pagehide', () => activeExport?.abort());

window.rtrTemplate = {
  ready: fontLoading.then(() => {
    if (!document.fonts.check('700 29px Russia')) throw new InterfaceError('fontFailed');
    return updateAppearance();
  }),
  jingles: builtinJingles,
  setSettings,
  renderFrame,
};
element('play').setAttribute('aria-label', uiText('play'));
setSettings(defaults);
renderFrame(exporting ? 0 : frameCount-1);
