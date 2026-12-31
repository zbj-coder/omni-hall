import * as DefaultTHREE from '../vendor/three.module.js';

export const COURT_THEMES = Object.freeze(['open', 'neon', 'campus']);

export const COURT_DIMENSIONS = {
  LENGTH: 13.4,
  HALF_LENGTH: 6.7,
  SINGLES_WIDTH: 5.18,
  HALF_SINGLES_WIDTH: 2.59,
  DOUBLES_WIDTH: 6.1,
  HALF_DOUBLES_WIDTH: 3.05,
  NET_HEIGHT_CENTER: 1.524,
  NET_HEIGHT_POST: 1.55,
  SHORT_SERVICE_LINE: 1.98,
  LONG_SERVICE_DOUBLES: 5.94,
};

function getNetTopY(x) {
  const ratio = Math.min(1, Math.abs(x) / COURT_DIMENSIONS.HALF_DOUBLES_WIDTH);
  return (
    COURT_DIMENSIONS.NET_HEIGHT_CENTER +
    (COURT_DIMENSIONS.NET_HEIGHT_POST - COURT_DIMENSIONS.NET_HEIGHT_CENTER) *
      ratio *
      ratio
  );
}

function createProceduralCanvas(width, height) {
  if (typeof document === 'undefined' || !document.createElement) {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function createSeededRandom(initialSeed) {
  let seed = initialSeed >>> 0 || 1337;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

/**
 * Convert a single-channel [0..1] Float32Array heightmap into a tangent-space normal map CanvasTexture.
 */
function buildNormalTextureFromHeight(THREE, heightData, width, height, strength = 2.0, repeatX = 1, repeatY = 1) {
  const canvas = createProceduralCanvas(width, height);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const out = img.data;

  for (let y = 0; y < height; y++) {
    const ym = (y - 1 + height) % height;
    const yp = (y + 1) % height;
    for (let x = 0; x < width; x++) {
      const xm = (x - 1 + width) % width;
      const xp = (x + 1) % width;

      const hL = heightData[y * width + xm];
      const hR = heightData[y * width + xp];
      const hD = heightData[ym * width + x];
      const hU = heightData[yp * width + x];

      const dx = (hL - hR) * strength;
      const dy = (hD - hU) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * width + x) * 4;
      out[idx] = Math.max(0, Math.min(255, Math.round((dx * invLen * 0.5 + 0.5) * 255)));
      out[idx + 1] = Math.max(0, Math.min(255, Math.round((dy * invLen * 0.5 + 0.5) * 255)));
      out[idx + 2] = Math.max(0, Math.min(255, Math.round((dz * invLen * 0.5 + 0.5) * 255)));
      out[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (THREE.NoColorSpace !== undefined) {
    tex.colorSpace = THREE.NoColorSpace;
  }
  tex.anisotropy = 4;
  return tex;
}

// Neutral PVC grain lets the green and blue rolls share the same embossing.
// Linear R = height, G = roughness. Keep the colour map in sRGB.
function makeCourtMatMaps(THREE) {
  const size = 512;
  const diffuse = createProceduralCanvas(size, size);
  if (!diffuse) return { map: null, grain: null };
  const relief = createProceduralCanvas(size, size);
  const ctx = diffuse.getContext('2d');
  const reliefCtx = relief.getContext('2d');
  const albedo = ctx.createImageData(size, size);
  const grain = reliefCtx.createImageData(size, size);
  const random = createSeededRandom(8841);
  for (let i = 0; i < size * size; i++) {
    const h = (random() + random()) * 0.5;
    const speck = 237 + 17 * h + 9 * (random() - 0.5);
    const offset = i * 4;
    albedo.data[offset] = albedo.data[offset + 1] = albedo.data[offset + 2] = speck;
    albedo.data[offset + 3] = 255;
    grain.data[offset] = 255 * h;
    grain.data[offset + 1] = 249 - 49 * h;
    grain.data[offset + 3] = 255;
  }
  ctx.putImageData(albedo, 0, 0);
  reliefCtx.putImageData(grain, 0, 0);
  const map = new THREE.CanvasTexture(diffuse);
  const surface = new THREE.CanvasTexture(relief);
  map.colorSpace = THREE.SRGBColorSpace;
  for (const texture of [map, surface]) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(6.4, 13.7); // one metre per tile
    texture.anisotropy = 4;
  }
  return { map, grain: surface };
}

/**
 * Procedural collegiate gymnasium stained maple surround floor: diffuse + normal + roughness maps.
 * Satin-matte polyurethane finish tuned to prevent specular glare while preserving warm wood grain.
 */
function makeWoodFloorMaps(THREE) {
  const diffCanvas = createProceduralCanvas(512, 512);
  if (!diffCanvas) return { map: null, normalMap: null, roughnessMap: null };
  const ctx = diffCanvas.getContext('2d');

  const rand = createSeededRandom(4242);
  const plankCols = 24; // authentic narrow sports-gym maple strips (~8.3 cm per strip at 2m tile)
  const plankW = 512 / plankCols;
  const plankMeta = [];

  // Base fill
  ctx.fillStyle = '#7d5432';
  ctx.fillRect(0, 0, 512, 512);

  // Staggered maple hardwood planks
  for (let col = 0; col < plankCols; col++) {
    const x0 = col * plankW;
    const jointOffset = Math.floor(rand() * 210);
    const segLen = 256;
    const joints = [jointOffset, (jointOffset + segLen) % 512];
    const colInfo = { x0, joints, segments: [] };

    for (let s = 0; s < 3; s++) {
      const yStart = s === 0 ? 0 : s === 1 ? Math.min(joints[0], joints[1]) : Math.max(joints[0], joints[1]);
      const yEnd = s === 0 ? Math.min(joints[0], joints[1]) : s === 1 ? Math.max(joints[0], joints[1]) : 512;
      if (yEnd <= yStart) continue;

      // Warm stained gymnasium maple perimeter palette (slightly deeper than court center)
      const toneShift = (rand() - 0.5) * 24;
      const r = Math.max(96, Math.min(154, Math.round(126 + toneShift)));
      const g = Math.max(62, Math.min(108, Math.round(85 + toneShift * 0.72)));
      const b = Math.max(36, Math.min(66, Math.round(50 + toneShift * 0.48)));
      // Satin-matte anti-glare polyurethane roughness per plank (0.66..0.78)
      const sheen = 0.66 + rand() * 0.12;

      colInfo.segments.push({ yStart, yEnd, sheen, grainPhase: rand() * Math.PI * 2 });

      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x0, yStart, plankW, yEnd - yStart);

      // Subtle longitudinal wood grain fibers
      const grainLines = 5;
      for (let gl = 0; gl < grainLines; gl++) {
        const gx = x0 + 1.4 + (gl + rand() * 0.55) * ((plankW - 2.8) / grainLines);
        const isDark = rand() > 0.36;
        ctx.strokeStyle = isDark
          ? `rgba(48, 26, 11, ${0.09 + rand() * 0.10})`
          : `rgba(202, 160, 114, ${0.06 + rand() * 0.08})`;
        ctx.lineWidth = 0.7 + rand() * 0.85;
        ctx.beginPath();
        ctx.moveTo(gx, yStart);
        const waveAmp = 0.55 + rand() * 1.1;
        const waveFreq = 0.015 + rand() * 0.022;
        const phase = rand() * Math.PI * 2;
        for (let py = yStart; py <= yEnd; py += 16) {
          ctx.lineTo(gx + Math.sin(py * waveFreq + phase) * waveAmp, py);
        }
        ctx.stroke();
      }
    }

    // Subtle hairline plank seam grooves
    ctx.fillStyle = 'rgba(36, 20, 9, 0.38)';
    ctx.fillRect(x0, 0, 1.1, 512);
    for (const jy of joints) {
      ctx.fillRect(x0, jy, plankW, 1.2);
    }

    plankMeta.push(colInfo);
  }

  const map = new THREE.CanvasTexture(diffCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(23, 27); // 2.0m x 2.0m per tile across 46m x 54m hall
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  // Heightmap & Roughness map (256x256)
  const size = 256;
  const scale = size / 512;
  const heightData = new Float32Array(size * size);
  const roughCanvas = createProceduralCanvas(size, size);
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);
  const rOut = rImg.data;
  const plankWScaled = plankW * scale;

  for (let y = 0; y < size; y++) {
    const srcY = y / scale;
    for (let x = 0; x < size; x++) {
      const col = Math.min(plankCols - 1, Math.floor(x / plankWScaled));
      const localX = x - col * plankWScaled;
      const meta = plankMeta[col];

      // Find plank segment
      let seg = meta.segments[0];
      for (let s = 0; s < meta.segments.length; s++) {
        if (srcY >= meta.segments[s].yStart && srcY <= meta.segments[s].yEnd) {
          seg = meta.segments[s];
          break;
        }
      }

      const nearSideSeam = localX < 0.85 || localX > plankWScaled - 0.65;
      let nearEndSeam = false;
      for (let j = 0; j < meta.joints.length; j++) {
        if (Math.abs(srcY - meta.joints[j]) < 1.8) {
          nearEndSeam = true;
          break;
        }
      }

      // Wood grain micro-ridge along Y
      const grainRipple =
        Math.sin(localX * 2.4 + Math.sin(y * 0.08 + seg.grainPhase) * 1.2) * 0.045 +
        Math.sin(localX * 5.1 + y * 0.04) * 0.02;

      let h = 0.74 + grainRipple;
      let rough = seg.sheen + grainRipple * 0.08;

      if (nearSideSeam || nearEndSeam) {
        h = 0.28;
        rough = 0.90;
      }

      heightData[y * size + x] = Math.max(0, Math.min(1, h));

      // Satin-matte lacquer planks ~0.66-0.78 -> 168..199, seams ~0.90 -> 230
      const rv = Math.max(156, Math.min(236, Math.round(rough * 255)));
      const idx = (y * size + x) * 4;
      rOut[idx] = rv;
      rOut[idx + 1] = rv;
      rOut[idx + 2] = rv;
      rOut[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);

  const normalMap = buildNormalTextureFromHeight(THREE, heightData, size, size, 1.65, 23, 27);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(23, 27);
  if (THREE.NoColorSpace !== undefined) {
    roughnessMap.colorSpace = THREE.NoColorSpace;
  }
  roughnessMap.anisotropy = 4;

  return { map, normalMap, roughnessMap };
}

function makeBarrierBannerTexture(THREE) {
  const canvas = createProceduralCanvas(2048, 112);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const labels = ['昆仑羽刃', 'BWF WORLD TOUR', 'BADMINTON OPEN'];
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  for (let i = 0; i < labels.length; i++) {
    const x = (i + 0.5) * canvas.width / 3;
    ctx.fillStyle = i === 1 ? '#11283b' : '#0d1b2c';
    ctx.fillRect(Math.floor(x - 342), 0, 684, 112);
    ctx.fillStyle = ['#488e8e', '#c44252', '#5986a9'][i];
    for (let j = 0; j < 3; j++) {
      const left = x - 287 + j * 17;
      ctx.beginPath();
      ctx.moveTo(left, 80);
      ctx.lineTo(left + 20, 34);
      ctx.lineTo(left + 32, 34);
      ctx.lineTo(left + 12, 80);
      ctx.fill();
    }
    ctx.font = 'italic 800 51px system-ui, sans-serif';
    ctx.fillStyle = '#c9d5df';
    ctx.fillText(labels[i], x + 36, 60, 480);
  }
  // Fine LED louvers and seams between replaceable cabinet sections.
  ctx.fillStyle = 'rgba(0, 4, 10, 0.18)';
  for (let y = 0; y < 112; y += 4) ctx.fillRect(0, y, 2048, 1);
  for (let x = 0; x < 2048; x += 2048 / 12) ctx.fillRect(x, 0, 2, 112);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Procedural Tokyo Night Pro Arena physical LED perimeter cabinet texture (2048x112).
 * Matches v1.6 BWF broadcast LED cabinet louvers and modular panel seams with restrained cyan/magenta accents.
 */
function makeNeonBarrierBannerTexture(THREE) {
  const canvas = createProceduralCanvas(2048, 112);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const labels = ['TOKYO NIGHT', 'ARIAKE ARENA', 'PRO FINALS'];
  const chevrons = ['#29b8cc', '#c73a74', '#389eb8'];

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  for (let i = 0; i < labels.length; i++) {
    const x = (i + 0.5) * canvas.width / 3;
    ctx.fillStyle = i === 1 ? '#0e1022' : '#090e18';
    ctx.fillRect(Math.floor(x - 342), 0, 684, 112);

    // Restrained architectural broadcast chevron emblem
    ctx.fillStyle = chevrons[i];
    for (let j = 0; j < 3; j++) {
      const left = x - 287 + j * 17;
      ctx.beginPath();
      ctx.moveTo(left, 80);
      ctx.lineTo(left + 20, 34);
      ctx.lineTo(left + 32, 34);
      ctx.lineTo(left + 12, 80);
      ctx.fill();
    }

    ctx.font = 'italic 800 51px system-ui, sans-serif';
    ctx.fillStyle = '#cdd9e4';
    ctx.fillText(labels[i], x + 36, 60, 480);
  }

  // Thin crisp top cyan and bottom magenta LED accent hairlines
  ctx.fillStyle = 'rgba(41, 184, 204, 0.58)';
  ctx.fillRect(0, 6, 2048, 3);
  ctx.fillStyle = 'rgba(199, 58, 116, 0.52)';
  ctx.fillRect(0, 103, 2048, 3);

  // Fine physical LED louvers and modular cabinet seams
  ctx.fillStyle = 'rgba(0, 4, 10, 0.22)';
  for (let y = 0; y < 112; y += 4) ctx.fillRect(0, y, 2048, 1);
  for (let x = 0; x < 2048; x += 2048 / 12) ctx.fillRect(x, 0, 2, 112);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Procedural Campus Gymnasium satin-matte maple hardwood court surface (diffuse + normal + roughness maps).
 * Calibrated medium-amber maple albedo and anti-glare polyurethane roughness keep white lines & shuttle razor-sharp.
 */
function makeCampusCourtWoodMaps(THREE) {
  const diffCanvas = createProceduralCanvas(512, 512);
  if (!diffCanvas) return { map: null, normalMap: null, roughnessMap: null };
  const ctx = diffCanvas.getContext('2d');

  const rand = createSeededRandom(5519);
  const plankCols = 24;
  const plankW = 512 / plankCols;
  const plankMeta = [];

  ctx.fillStyle = '#96643a';
  ctx.fillRect(0, 0, 512, 512);

  for (let col = 0; col < plankCols; col++) {
    const x0 = col * plankW;
    const jointOffset = Math.floor(rand() * 220);
    const joints = [jointOffset, (jointOffset + 256) % 512];
    const colInfo = { x0, joints, segments: [] };

    for (let s = 0; s < 3; s++) {
      const yStart = s === 0 ? 0 : s === 1 ? Math.min(joints[0], joints[1]) : Math.max(joints[0], joints[1]);
      const yEnd = s === 0 ? Math.min(joints[0], joints[1]) : s === 1 ? Math.max(joints[0], joints[1]) : 512;
      if (yEnd <= yStart) continue;

      // Authentic collegiate gymnasium honey-amber maple (balanced mid-value for strong white shuttle contrast)
      const toneShift = (rand() - 0.5) * 26;
      const r = Math.max(128, Math.min(176, Math.round(152 + toneShift)));
      const g = Math.max(84, Math.min(124, Math.round(104 + toneShift * 0.76)));
      const b = Math.max(46, Math.min(74, Math.round(60 + toneShift * 0.50)));
      // Satin-matte gym polyurethane finish (0.62..0.76) avoids blinding specular hotspots
      const sheen = 0.62 + rand() * 0.14;

      colInfo.segments.push({ yStart, yEnd, sheen, grainPhase: rand() * Math.PI * 2 });

      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x0, yStart, plankW, yEnd - yStart);

      // Delicate natural maple wood grain fibers
      const grainLines = 6;
      for (let gl = 0; gl < grainLines; gl++) {
        const gx = x0 + 1.2 + (gl + rand() * 0.55) * ((plankW - 2.4) / grainLines);
        const isDark = rand() > 0.36;
        ctx.strokeStyle = isDark
          ? `rgba(82, 46, 18, ${0.09 + rand() * 0.10})`
          : `rgba(228, 192, 146, ${0.06 + rand() * 0.08})`;
        ctx.lineWidth = 0.65 + rand() * 0.85;
        ctx.beginPath();
        ctx.moveTo(gx, yStart);
        const waveAmp = 0.55 + rand() * 1.1;
        const waveFreq = 0.014 + rand() * 0.021;
        const phase = rand() * Math.PI * 2;
        for (let py = yStart; py <= yEnd; py += 16) {
          ctx.lineTo(gx + Math.sin(py * waveFreq + phase) * waveAmp, py);
        }
        ctx.stroke();
      }

      // Very subtle edge chamfer luminance
      ctx.fillStyle = 'rgba(255, 232, 196, 0.04)';
      ctx.fillRect(x0 + 1, yStart, 1.5, yEnd - yStart);
    }

    // Crisp hairline maple strip seams
    ctx.fillStyle = 'rgba(54, 30, 12, 0.34)';
    ctx.fillRect(x0, 0, 1.0, 512);
    for (const jy of joints) {
      ctx.fillRect(x0, jy, plankW, 1.1);
    }

    plankMeta.push(colInfo);
  }

  const map = new THREE.CanvasTexture(diffCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3.2, 6.85); // 2.0m x 2.0m per tile matching surround floor strip width
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const size = 256;
  const scale = size / 512;
  const heightData = new Float32Array(size * size);
  const roughCanvas = createProceduralCanvas(size, size);
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);
  const rOut = rImg.data;
  const plankWScaled = plankW * scale;

  for (let y = 0; y < size; y++) {
    const srcY = y / scale;
    for (let x = 0; x < size; x++) {
      const col = Math.min(plankCols - 1, Math.floor(x / plankWScaled));
      const localX = x - col * plankWScaled;
      const meta = plankMeta[col];

      let seg = meta.segments[0];
      for (let s = 0; s < meta.segments.length; s++) {
        if (srcY >= meta.segments[s].yStart && srcY <= meta.segments[s].yEnd) {
          seg = meta.segments[s];
          break;
        }
      }

      const nearSideSeam = localX < 0.85 || localX > plankWScaled - 0.65;
      let nearEndSeam = false;
      for (let j = 0; j < meta.joints.length; j++) {
        if (Math.abs(srcY - meta.joints[j]) < 1.8) {
          nearEndSeam = true;
          break;
        }
      }

      const grainRipple =
        Math.sin(localX * 2.5 + Math.sin(y * 0.08 + seg.grainPhase) * 1.2) * 0.042 +
        Math.sin(localX * 5.2 + y * 0.04) * 0.02;

      let h = 0.74 + grainRipple;
      let rough = seg.sheen + grainRipple * 0.08;
      if (nearSideSeam || nearEndSeam) {
        h = 0.28;
        rough = 0.88;
      }

      heightData[y * size + x] = Math.max(0, Math.min(1, h));
      const rv = Math.max(150, Math.min(232, Math.round(rough * 255)));
      const idx = (y * size + x) * 4;
      rOut[idx] = rv;
      rOut[idx + 1] = rv;
      rOut[idx + 2] = rv;
      rOut[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);

  const normalMap = buildNormalTextureFromHeight(THREE, heightData, size, size, 1.45, 3.2, 6.85);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(3.2, 6.85);
  if (THREE.NoColorSpace !== undefined) {
    roughnessMap.colorSpace = THREE.NoColorSpace;
  }
  roughnessMap.anisotropy = 4;

  return { map, normalMap, roughnessMap };
}

/**
 * Procedural Campus Gymnasium matte collegiate vinyl A-board divider texture (2048x112).
 * Deep collegiate forest-slate panels provide crisp white-shuttlecock contrast at net level.
 */
function makeCampusBarrierBannerTexture(THREE) {
  const canvas = createProceduralCanvas(2048, 112);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const labels = ['CAMPUS GYM', 'COLLEGIATE OPEN', 'BADMINTON CLUB'];
  const chevrons = ['#c69a5c', '#508a6f', '#b88b4e'];

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  for (let i = 0; i < labels.length; i++) {
    const x = (i + 0.5) * canvas.width / 3;
    ctx.fillStyle = i === 1 ? '#1c3429' : '#162921';
    ctx.fillRect(Math.floor(x - 342), 0, 684, 112);

    ctx.fillStyle = chevrons[i];
    for (let j = 0; j < 3; j++) {
      const left = x - 287 + j * 17;
      ctx.beginPath();
      ctx.moveTo(left, 80);
      ctx.lineTo(left + 20, 34);
      ctx.lineTo(left + 32, 34);
      ctx.lineTo(left + 12, 80);
      ctx.fill();
    }

    ctx.font = 'italic 800 50px system-ui, sans-serif';
    ctx.fillStyle = '#ddd4c1';
    ctx.fillText(labels[i], x + 36, 60, 480);
  }

  // Subtle top/bottom warm brass-oak trim & matte vinyl panel seams
  ctx.fillStyle = 'rgba(198, 154, 92, 0.45)';
  ctx.fillRect(0, 6, 2048, 3);
  ctx.fillStyle = 'rgba(80, 138, 111, 0.40)';
  ctx.fillRect(0, 103, 2048, 3);
  ctx.fillStyle = 'rgba(8, 14, 10, 0.22)';
  for (let x = 0; x < 2048; x += 2048 / 12) ctx.fillRect(x, 0, 2, 112);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeVolumetricBeamTexture(THREE) {
  const canvas = createProceduralCanvas(128, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 128, 256);

  // Smooth vertical attenuation: bright near spotlight emitter (top), fading completely to 0 at bottom
  const vGrad = ctx.createLinearGradient(0, 0, 0, 256);
  vGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  vGrad.addColorStop(0.06, 'rgba(235, 248, 255, 0.85)');
  vGrad.addColorStop(0.28, 'rgba(210, 238, 255, 0.45)');
  vGrad.addColorStop(0.65, 'rgba(186, 228, 255, 0.14)');
  vGrad.addColorStop(1.0, 'rgba(186, 228, 255, 0.0)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 128, 256);

  // Subtle soft light-shaft striations around the cone circumference
  for (let i = 0; i < 8; i++) {
    const x = (i / 8) * 128;
    const hGrad = ctx.createLinearGradient(x, 0, x + 16, 0);
    hGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
    hGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.12)');
    hGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = hGrad;
    ctx.fillRect(x, 12, 16, 220);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// A seamless tile of four interlaced knots. Mipmaps average thread coverage
// at broadcast distance without dark fringes or an opaque fallback plane.
function makeNetTexture(THREE) {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.abs((x + y) % 32 - 15.5);
      const dy = Math.abs((x - y + size) % 32 - 15.5);
      const over = (x < 32) === (y < 32);
      const knot = Math.hypot(dx, dy) < 2.4;
      const thread = Math.min(dx, dy) < 1.5;
      const i = (y * size + x) * 4;
      data[i + 1] = knot ? ((over ? dx : dy) < 1 ? 255 : 155) : thread ? 232 : 0;
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(136, 15.5); // ~16 mm between diagonal strands
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function makeRacketStringTexture(THREE) {
  const canvas = createProceduralCanvas(128, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);

  ctx.fillStyle = 'rgba(240, 248, 255, 0.14)';
  ctx.fillRect(0, 0, 128, 128);

  ctx.strokeStyle = 'rgba(245, 250, 255, 0.78)';
  ctx.lineWidth = 1.6;
  for (let i = 8; i < 128; i += 10) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 128);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(128, i);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeContactShadowTexture(THREE) {
  const canvas = createProceduralCanvas(128, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  grad.addColorStop(0, 'rgba(3, 10, 18, 0.58)');
  grad.addColorStop(0.55, 'rgba(3, 10, 18, 0.26)');
  grad.addColorStop(1, 'rgba(3, 10, 18, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

/**
 * Draw the championship 3D LED scoreboard canvas.
 */
function drawScoreboardCanvas(ctx, width, height, nearScore, farScore, rallyCount, themeId = 'open') {
  ctx.clearRect(0, 0, width, height);

  const isNeon = themeId === 'neon';
  const isCampus = themeId === 'campus';

  // Panel base
  const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
  if (isNeon) {
    bgGrad.addColorStop(0, '#070b14');
    bgGrad.addColorStop(0.5, '#0c1120');
    bgGrad.addColorStop(1, '#060912');
  } else if (isCampus) {
    bgGrad.addColorStop(0, '#16231d');
    bgGrad.addColorStop(0.5, '#1c2c24');
    bgGrad.addColorStop(1, '#121d18');
  } else {
    bgGrad.addColorStop(0, '#071122');
    bgGrad.addColorStop(0.5, '#0b182e');
    bgGrad.addColorStop(1, '#060e1c');
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle team-color ambient wash on left and right
  const leftGlow = ctx.createRadialGradient(180, 138, 12, 180, 138, 220);
  leftGlow.addColorStop(0, isNeon ? 'rgba(38, 184, 204, 0.20)' : isCampus ? 'rgba(80, 148, 124, 0.16)' : 'rgba(14, 165, 233, 0.24)');
  leftGlow.addColorStop(1, 'rgba(14, 165, 233, 0)');
  ctx.fillStyle = leftGlow;
  ctx.fillRect(0, 0, width * 0.5, height);

  const rightGlow = ctx.createRadialGradient(width - 180, 138, 12, width - 180, 138, 220);
  rightGlow.addColorStop(0, isNeon ? 'rgba(199, 58, 116, 0.20)' : isCampus ? 'rgba(202, 152, 86, 0.16)' : 'rgba(244, 63, 94, 0.24)');
  rightGlow.addColorStop(1, 'rgba(244, 63, 94, 0)');
  ctx.fillStyle = rightGlow;
  ctx.fillRect(width * 0.5, 0, width * 0.5, height);

  // Outer frame border
  ctx.strokeStyle = isNeon
    ? 'rgba(41, 184, 204, 0.65)'
    : isCampus
      ? 'rgba(204, 162, 98, 0.62)'
      : 'rgba(56, 189, 248, 0.65)';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, width - 16, height - 16);

  // Top header bar
  ctx.fillStyle = isNeon
    ? 'rgba(15, 20, 36, 0.92)'
    : isCampus
      ? 'rgba(34, 46, 38, 0.9)'
      : 'rgba(15, 34, 58, 0.85)';
  ctx.fillRect(12, 12, width - 24, 38);
  ctx.fillStyle = isNeon ? '#8edae6' : isCampus ? '#e8cfa0' : '#7dd3fc';
  ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const headerTitle = isNeon
    ? 'TOKYO NIGHT  •  ARIAKE ARENA'
    : isCampus
      ? 'CAMPUS GYMNASIUM  •  COLLEGIATE OPEN'
      : '昆仑羽刃  •  CHAMPIONSHIP ARENA';
  ctx.fillText(headerTitle, width * 0.5, 31);

  // Left & Right team accent sidebars
  ctx.fillStyle = isNeon ? '#29b8cc' : isCampus ? '#4c8e74' : '#0ea5e9';
  ctx.fillRect(22, 64, 10, 146);
  ctx.fillStyle = isNeon ? '#c73a74' : isCampus ? '#c69554' : '#f43f5e';
  ctx.fillRect(width - 32, 64, 10, 146);

  // Team Labels
  ctx.font = 'bold 44px system-ui, -apple-system, sans-serif';
  ctx.textBaseline = 'middle';

  ctx.textAlign = 'left';
  ctx.fillStyle = isNeon ? '#6dd3e2' : isCampus ? '#93c8b2' : '#38bdf8';
  ctx.fillText('NEAR', 56, 124);

  ctx.textAlign = 'right';
  ctx.fillStyle = isNeon ? '#dd6c9b' : isCampus ? '#dfba84' : '#fb7185';
  ctx.fillText('FAR', width - 56, 124);

  // Large high-contrast LED Score Digits ("NEAR 0 - 0 FAR")
  ctx.font = '900 98px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';

  ctx.shadowColor = isNeon ? 'rgba(41, 184, 204, 0.42)' : 'rgba(56, 189, 248, 0.45)';
  ctx.shadowBlur = isNeon ? 8 : 12;
  ctx.fillStyle = isCampus ? '#f6efe0' : '#f4f8fb';
  ctx.fillText(String(nearScore), width * 0.365, 126);

  ctx.shadowColor = isNeon ? 'rgba(199, 58, 116, 0.42)' : 'rgba(244, 63, 94, 0.45)';
  ctx.fillText(String(farScore), width * 0.635, 126);

  // Center dash divider
  ctx.shadowBlur = 8;
  ctx.shadowColor = 'rgba(148, 163, 184, 0.4)';
  ctx.fillStyle = isCampus ? '#d6c7a9' : '#94a3b8';
  ctx.font = 'bold 68px system-ui, -apple-system, sans-serif';
  ctx.fillText('-', width * 0.5, 122);
  ctx.shadowBlur = 0;

  // Bottom Rally Counter Pill
  const isHotRally = rallyCount >= 6;
  const pillW = 248;
  const pillH = 38;
  const pillX = (width - pillW) * 0.5;
  const pillY = height - 62;

  ctx.fillStyle = isHotRally
    ? 'rgba(245, 158, 11, 0.24)'
    : isNeon
      ? 'rgba(236, 72, 153, 0.22)'
      : isCampus
        ? 'rgba(217, 155, 56, 0.22)'
        : 'rgba(16, 185, 129, 0.18)';
  ctx.strokeStyle = isHotRally
    ? '#fbbf24'
    : isNeon
      ? '#f472b6'
      : isCampus
        ? '#eab308'
        : '#34d399';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(pillX, pillY, pillW, pillH, 10);
  } else {
    ctx.rect(pillX, pillY, pillW, pillH);
  }
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isHotRally
    ? '#fde68a'
    : isNeon
      ? '#fbcfe8'
      : isCampus
        ? '#fef3c7'
        : '#a7f3d0';
  ctx.font = 'bold 23px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`RALLY  ${rallyCount}`, width * 0.5, pillY + pillH * 0.5 + 1);

  // Subtle LED matrix scanline grid overlay for physical display realism
  ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
  for (let y = 0; y < height; y += 4) {
    ctx.fillRect(0, y, width, 1);
  }
}

// Batch the small, rigid components of each fixture by material.
function addFixtureParts(THREE, parent, geometry, material, transforms) {
  const parts = new THREE.InstancedMesh(geometry, material, transforms.length);
  const part = new THREE.Object3D();
  transforms.forEach(([x, y, z, w, h, d, rx = 0, ry = 0, rz = 0], index) => {
    part.position.set(x, y, z);
    part.scale.set(w, h, d);
    part.rotation.set(rx, ry, rz);
    part.updateMatrix();
    parts.setMatrixAt(index, part.matrix);
  });
  parent.add(parts);
}

function buildOfficials(THREE) {
  const officials = new THREE.Group();
  officials.name = 'MatchOfficials';
  const metal = new THREE.MeshStandardMaterial({ color: 0x98a7b1, metalness: 0.58, roughness: 0.39 });
  const cushion = new THREE.MeshStandardMaterial({ color: 0x173456, roughness: 0.82 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x142233, roughness: 0.61 });
  const displayMat = new THREE.MeshBasicMaterial({ color: 0x447487 });
  officials.userData.materials = { metal, cushion, trim, displayMat };
  const box = new THREE.BoxGeometry();
  const tube = new THREE.CylinderGeometry(1, 1, 1, 10);
  // Local +X faces the net. The front legs also serve as ladder rails.
  for (const high of [true, false]) {
    const chair = new THREE.Group();
    chair.name = high ? 'UmpireChair' : 'ServiceJudgeChair';
    chair.position.set(high ? -3.84 : 3.84, 0, 0);
    if (!high) chair.rotation.y = Math.PI;
    const seatY = high ? 1.56 : 0.46;
    const spread = high ? 0.25 : 0.065;
    const bars = [], fittings = [];
    for (const sign of [-1, 1]) {
      const z = sign * 0.24;
      for (const end of [-1, 1]) {
        bars.push([end * (0.2 + spread / 2), seatY / 2, z, 0.019,
          Math.hypot(seatY, spread), 0.019, 0, 0, end * Math.atan2(spread, seatY)]);
        fittings.push([end * (0.2 + spread), 0.018, z, 0.076, 0.036, 0.072]);
      }
      bars.push([-0.21, seatY + 0.23, z, 0.016, 0.5, 0.016, 0, 0, 0.1]);
      bars.push([0, seatY * 0.42, z, 0.016, 0.4 + spread * 1.16, 0.016, 0, 0, Math.PI / 2]);
      if (high) {
        bars.push([0.2, seatY + 0.15, z, 0.017, 0.33, 0.017]);
        bars.push([0.06, seatY + 0.3, z, 0.017, 0.58, 0.017, 0, 0, Math.PI / 2]);
        bars.push([0, 0.76, z, 0.014, 1.22, 0.014, 0, 0, -0.56]);
      }
    }
    if (high) {
      for (let step = 1; step <= 5; step++) {
        const y = step * 0.255;
        bars.push([0.2 + spread * (1 - y / seatY), y, 0, 0.021, 0.51, 0.021, Math.PI / 2]);
      }
      fittings.push([0.33, 1.28, 0, 0.22, 0.035, 0.51]); // footrest
      fittings.push([0.34, 1.89, 0, 0.27, 0.04, 0.62]); // scoring desk
      fittings.push([0.39, 1.975, 0, 0.028, 0.17, 0.27, 0, 0, -0.35]);
      fittings.push([0.37, 2.057, 0, 0.12, 0.015, 0.29]); // display hood
      const display = new THREE.Mesh(new THREE.PlaneGeometry(0.235, 0.128), displayMat);
      display.rotation.order = 'ZYX';
      display.rotation.set(0, -Math.PI / 2, -0.35);
      display.position.set(0.374, 1.981, 0);
      chair.add(display);
    }
    addFixtureParts(THREE, chair, tube, metal, bars);
    addFixtureParts(THREE, chair, box, trim, fittings);
    addFixtureParts(THREE, chair, box, cushion, [
      [0, seatY, 0, 0.48, 0.082, 0.53],
      [0, seatY + 0.045, 0, 0.45, 0.026, 0.49],
      ...(high ? [-0.24, 0.24].map(z => [0.015, seatY + 0.319, z, 0.38, 0.038, 0.064]) : []),
      [-0.223, seatY + 0.32, 0, 0.068, 0.29, 0.51, 0, 0, 0.1],
    ]);
    for (const part of chair.children) part.castShadow = part.receiveShadow = true;
    officials.add(chair);
  }
  return officials;
}

function buildBroadcastRig(THREE) {
  const rig = new THREE.Group();
  rig.name = 'BroadcastLighting';
  const steel = new THREE.MeshStandardMaterial({ color: 0x19222d, metalness: 0.46, roughness: 0.71 });
  const white = 0xfff7ed; // 5600 K after broadcast white balance
  const lens = new THREE.MeshBasicMaterial({ color: white, toneMapped: false });
  rig.userData.materials = { steel, lens };
  const box = new THREE.BoxGeometry();
  const rafters = [[0, 13.65, 0, 42, 0.22, 39]];
  for (const z of [-14, -9.3, -4.65, 0, 4.65, 9.3, 14]) {
    rafters.push([0, 13.38, z, 28, 0.32, 0.25]);
  }
  for (const side of [-1, 1]) {
    rafters.push([5 * side, 13.13, 0, 0.24, 0.24, 20]);
    for (const end of [-1, 1]) {
      const bank = new THREE.Group();
      bank.name = 'MatchLightBank';
      bank.position.set(5 * side, 9.85, 4.65 * end);
      const frame = [[0, 0.135, 0, 1.24, 0.22, 4.58]];
      const panels = [];
      for (const sign of [-1, 1]) {
        frame.push([0, 1.69, 1.84 * sign, 0.035, 2.94, 0.035]);
        frame.push([0.55 * sign, 0.4, 0, 0.048, 0.048, 4.56]);
        for (let i = 0; i < 6; i++) {
          panels.push([0.32 * sign, 0, (i - 2.5) * 0.74, 0.48, 0.07, 0.68]);
          frame.push([0.55 * sign, 0.31, (i - 2.5) * 0.74, 0.025, 0.025, 0.77,
            (i % 2 ? -1 : 1) * 0.25]);
        }
      }
      addFixtureParts(THREE, bank, box, steel, frame);
      addFixtureParts(THREE, bank, box, lens, panels);
      const spot = new THREE.SpotLight(white, 128, 19, 0.58, 0.56, 2);
      spot.target.position.set(side * 1.25, 0, end * 3.9);
      bank.add(spot);
      rig.add(bank, spot.target);
    }
  }
  addFixtureParts(THREE, rig, box, steel, rafters);
  return rig;
}

/** The court owns the visible fixtures. A host may already light the same banks. */
function matchHostLights(court, rig) {
  const hostLights = [];
  for (const sibling of court.parent.children) {
    if (sibling === court) continue;
    sibling.traverse(obj => {
      if (obj.isSpotLight) hostLights.push(obj);
    });
  }
  rig.traverse(obj => {
    if (obj.isSpotLight) {
      obj.visible = !hostLights.some(light => light.position.distanceToSquared(obj.parent.position) < 0.01);
    }
  });
}

export function buildCourtScene(THREE = DefaultTHREE) {
  const group = new THREE.Group();
  group.name = 'BadmintonCourtScene';

  const C = COURT_DIMENSIONS;

  // 1. Continuous blue safety floor. The campus parquet is built on first use.
  const courtMaps = makeCourtMatMaps(THREE);
  const floorGrain = courtMaps.grain?.clone() ?? null;
  floorGrain?.repeat.set(46, 54);
  const arenaFloorMat = new THREE.MeshStandardMaterial({ bumpScale: 0.00055 });
  const arenaFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(46, 54),
    arenaFloorMat
  );
  arenaFloor.rotation.x = -Math.PI / 2;
  arenaFloor.position.y = -0.014;
  arenaFloor.receiveShadow = true;
  group.add(arenaFloor);

  // Recessed trim around the apron
  const borderMat = new THREE.MeshStandardMaterial({
    color: 0x1b293d,
    roughness: 0.45,
    metalness: 0.45,
  });
  const matBorder = new THREE.Mesh(
    new THREE.BoxGeometry(8.78, 0.014, 16.68),
    borderMat
  );
  matBorder.position.y = -0.01;
  matBorder.receiveShadow = true;
  group.add(matBorder);

  // 2. The apron extends beyond both doubles alleys and the baselines.
  const apronMat = new THREE.MeshStandardMaterial({ bumpScale: 0.00055 });
  const matApron = new THREE.Mesh(
    new THREE.BoxGeometry(8.56, 0.016, 16.46),
    apronMat
  );
  matApron.position.y = -0.008;
  matApron.receiveShadow = true;
  group.add(matApron);

  // 3. Matte playing surface; theme materials are initialised together below.
  const courtMat = new THREE.MeshStandardMaterial({ bumpScale: 0.00055 });
  const courtSurface = new THREE.Mesh(
    new THREE.PlaneGeometry(C.DOUBLES_WIDTH + 0.3, C.LENGTH + 0.3),
    courtMat
  );
  courtSurface.name = 'CourtSurface';
  courtSurface.rotation.x = -Math.PI / 2;
  courtSurface.position.y = 0.001;
  courtSurface.receiveShadow = true;
  group.add(courtSurface);

  // 4. Precision BWF white court lines (split outer vs inner for multi-tone neon theming; identical in open/campus)
  const lineGroup = new THREE.Group();
  lineGroup.name = 'CourtLines';
  const lineMat = new THREE.MeshStandardMaterial({
    color: 0xf8fffb,
    emissive: 0x354c43,
    emissiveIntensity: 0.36,
    roughness: 0.4,
    metalness: 0.02,
  });
  const innerLineMat = new THREE.MeshStandardMaterial({
    color: 0xf8fffb,
    emissive: 0x354c43,
    emissiveIntensity: 0.36,
    roughness: 0.4,
    metalness: 0.02,
  });
  const doublesPaint = lineMat.clone();
  let matchFormat = 'singles';
  function setMatchFormat(format) {
    matchFormat = format === 'doubles' ? 'doubles' : 'singles';
    doublesPaint.copy(lineMat);
    if (matchFormat === 'doubles') {
      doublesPaint.emissive.multiplyScalar(lineMat.emissiveIntensity)
        .add(new THREE.Color(0x649887));
      doublesPaint.emissiveIntensity = 1;
    }
  }

  const LW = 0.04; // The outer edge of each 40 mm boundary is in play.
  const LY = 0.0045;

  const addLineX = (z, length, xCenter = 0, mat = lineMat) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(length, LW), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(xCenter, LY, z);
    mesh.receiveShadow = true;
    lineGroup.add(mesh);
  };

  const addLineZ = (x, length, zCenter = 0, mat = lineMat) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(LW, length), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, LY, zCenter);
    mesh.receiveShadow = true;
    lineGroup.add(mesh);
  };

  const inset = LW * 0.5;
  const centerSegLen = C.HALF_LENGTH - C.SHORT_SERVICE_LINE - 2 * LW;
  const centerSegMid = (C.HALF_LENGTH + C.SHORT_SERVICE_LINE) * 0.5;
  for (const sign of [-1, 1]) {
    addLineX(sign * (C.HALF_LENGTH - inset), C.DOUBLES_WIDTH);
    addLineX(sign * (C.LONG_SERVICE_DOUBLES - inset), C.DOUBLES_WIDTH - 2 * LW, 0, innerLineMat);
    addLineX(sign * (C.SHORT_SERVICE_LINE + inset), C.DOUBLES_WIDTH - 2 * LW, 0, innerLineMat);
    addLineZ(sign * (C.HALF_DOUBLES_WIDTH - inset), C.LENGTH - 2 * LW, 0, doublesPaint);
    addLineZ(sign * (C.HALF_SINGLES_WIDTH - inset), C.LENGTH - 2 * LW);
    addLineZ(0, centerSegLen, sign * centerSegMid, innerLineMat);
  }

  // Subtle net center shadow guide on court floor
  const netShadowMat = new THREE.MeshBasicMaterial({
    color: 0x073821,
    transparent: true,
    opacity: 0.44,
  });
  const netShadowStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(C.DOUBLES_WIDTH + 0.1, 0.032),
    netShadowMat
  );
  netShadowStrip.rotation.x = -Math.PI / 2;
  netShadowStrip.position.set(0, 0.003, 0);
  lineGroup.add(netShadowStrip);

  group.add(lineGroup);

  // 5. 3D Net Posts & Physically Rippling Semi-Transparent Net
  const netAssembly = new THREE.Group();
  netAssembly.name = 'NetAssembly';

  const postMat = new THREE.MeshStandardMaterial({
    color: 0x263345,
    roughness: 0.32,
    metalness: 0.78,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe2ecf7,
    roughness: 0.2,
    metalness: 0.9,
  });
  const postBaseMat = new THREE.MeshStandardMaterial({
    color: 0x151e2b,
    roughness: 0.52,
    metalness: 0.5,
  });
  const postAccentMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x059669,
    emissiveIntensity: 0.4,
    roughness: 0.28,
  });

  const postX = C.HALF_DOUBLES_WIDTH;
  for (const sign of [-1, 1]) {
    const px = sign * postX;
    // Main post shaft
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.026, C.NET_HEIGHT_POST, 14),
      postMat
    );
    post.position.set(px, C.NET_HEIGHT_POST * 0.5, 0);
    post.castShadow = true;
    netAssembly.add(post);

    // Chrome top finial & tension pulley wheel
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.031, 0.026, 0.042, 14),
      chromeMat
    );
    cap.position.set(px, C.NET_HEIGHT_POST + 0.015, 0);
    netAssembly.add(cap);

    // Heavy T-base counter-weight (placed outside court)
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.065, 0.36),
      postBaseMat
    );
    base.position.set(px + sign * 0.11, 0.0325, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    netAssembly.add(base);

    // Subtle emerald tournament accent band near top of post
    const accent = new THREE.Mesh(
      new THREE.CylinderGeometry(0.027, 0.027, 0.062, 14),
      postAccentMat
    );
    accent.position.set(px, C.NET_HEIGHT_POST - 0.18, 0);
    netAssembly.add(accent);
  }

  // Higher-resolution subdivided Net Mesh for smooth damped sine wave ripples
  const netWidth = C.DOUBLES_WIDTH - 0.05;
  const tapeHeight = 0.064;
  const netHeight = 0.76 - tapeHeight;
  const segX = 40;
  const segY = 10;
  const netGeo = new THREE.PlaneGeometry(netWidth, netHeight, segX, segY);
  const posAttr = netGeo.attributes.position;
  const netBasePositions = new Float32Array(posAttr.array.length);

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vyNorm = (posAttr.getY(i) + netHeight * 0.5) / netHeight; // 0 bottom -> 1 top
    const topY = getNetTopY(vx) - tapeHeight;
    const bottomY = topY - netHeight;
    const finalY = bottomY + vyNorm * (topY - bottomY);
    posAttr.setXYZ(i, vx, finalY, 0);
    netBasePositions[i * 3] = vx;
    netBasePositions[i * 3 + 1] = finalY;
    netBasePositions[i * 3 + 2] = 0;
  }
  posAttr.needsUpdate = true;
  netGeo.computeVertexNormals();

  const anchors = [];
  for (const sign of [-1, 1]) {
    anchors.push([sign * postX, 0.081, 0, 0.045, 0.032, 0.045]);
    for (const z of [-0.135, 0.135]) {
      anchors.push([sign * (postX + 0.205), 0.069, z, 0.014, 0.009, 0.014]);
    }
  }
  addFixtureParts(THREE, netAssembly, new THREE.CylinderGeometry(1, 1, 1, 12), chromeMat, anchors);
  const netTex = makeNetTexture(THREE);
  const netMat = new THREE.MeshStandardMaterial({
    color: 0xf2f8fc,
    forceSinglePass: true,
    alphaMap: netTex,
    transparent: true,
    opacity: 0.88,
    roughness: 0.62,
    metalness: 0.06,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const netMesh = new THREE.Mesh(netGeo, netMat);
  netMesh.name = 'BadmintonNetMesh';
  netMesh.renderOrder = 2;
  netAssembly.add(netMesh);

  // Crisp White Top Tape (subdivided identically to ripple in lockstep with net cord)
  const tapeGeo = new THREE.BoxGeometry(netWidth, tapeHeight, 0.009, segX, 1, 1);
  const tapePos = tapeGeo.attributes.position;
  const tapeBasePositions = new Float32Array(tapePos.array.length);
  for (let i = 0; i < tapePos.count; i++) {
    const vx = tapePos.getX(i);
    const isTop = tapePos.getY(i) > 0;
    const topY = getNetTopY(vx);
    const finalY = isTop ? topY : topY - tapeHeight;
    tapePos.setY(i, finalY);
    tapeBasePositions[i * 3] = vx;
    tapeBasePositions[i * 3 + 1] = finalY;
    tapeBasePositions[i * 3 + 2] = tapePos.getZ(i);
  }
  tapePos.needsUpdate = true;
  tapeGeo.computeVertexNormals();

  const tapeMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0x3b4d63,
    emissiveIntensity: 0.28,
    roughness: 0.87,
    bumpMap: courtMaps.grain,
    bumpScale: 0.000015,
  });
  const topTapeMesh = new THREE.Mesh(tapeGeo, tapeMat);
  topTapeMesh.castShadow = true;
  netAssembly.add(topTapeMesh);

  // Side white bindings
  const sideBindGeo = new THREE.BoxGeometry(0.021, netHeight + tapeHeight, 0.012);
  for (const sign of [-1, 1]) {
    const bind = new THREE.Mesh(sideBindGeo, tapeMat);
    const bx = sign * (netWidth * 0.5);
    const topY = getNetTopY(bx);
    bind.position.set(bx, topY - (netHeight + tapeHeight) * 0.5, 0);
    netAssembly.add(bind);
  }

  // Tension cable follows the tape's top edge, including the transient impact wave.
  const cableSides = 8;
  const cableGeo = new THREE.CylinderGeometry(0.004, 0.004, netWidth, cableSides, segX, true);
  cableGeo.rotateZ(Math.PI / 2);
  const cablePos = cableGeo.attributes.position;
  const cableRest = cablePos.array.slice();
  function syncCable() {
    for (let i = 0; i < cablePos.count; i++) {
      const x = cableRest[i * 3];
      const col = Math.floor(i / (cableSides + 1));
      cablePos.setXYZ(i, x, getNetTopY(x) - 0.003 + cableRest[i * 3 + 1] +
        posAttr.getY(col) - netBasePositions[col * 3 + 1], cableRest[i * 3 + 2] + posAttr.getZ(col));
    }
    cablePos.needsUpdate = true;
  }
  syncCable();
  netAssembly.add(new THREE.Mesh(cableGeo, tapeMat));
  for (const side of [-1, 1]) {
    const pulley = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.06, 16), chromeMat);
    pulley.rotation.x = Math.PI / 2;
    pulley.position.set(postX * side, C.NET_HEIGHT_POST - 0.022, 0);
    const tie = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.35, 8), tapeMat);
    tie.rotation.z = -side * 0.048;
    tie.position.set(side * (postX + 0.029), C.NET_HEIGHT_POST - 0.18, 0);
    const cleat = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.021, 0.04), chromeMat);
    cleat.position.set(side * postX, C.NET_HEIGHT_POST - 0.35, 0);
    netAssembly.add(pulley, tie, cleat);
  }
  group.add(netAssembly);
  const officials = buildOfficials(THREE);
  group.add(officials);

  // 6. Championship Perimeter LED A-Boards
  const barrierGroup = new THREE.Group();
  barrierGroup.name = 'ArenaBarriers';
  const bannerTex = makeBarrierBannerTexture(THREE);
  const boardBodyMat = new THREE.MeshStandardMaterial({
    color: 0x16243a,
    roughness: 0.48,
    metalness: 0.26,
  });
  const boardFaceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: bannerTex,
    emissive: 0x0b2238,
    emissiveIntensity: 0.42,
    roughness: 0.38,
    metalness: 0.12,
  });
  if (!bannerTex) {
    boardFaceMat.color.setHex(0x16243a);
  }
  const boardCapMat = new THREE.MeshStandardMaterial({
    color: 0x2a405e,
    roughness: 0.36,
    metalness: 0.42,
  });
  const accentStripMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.9,
    roughness: 0.2,
  });
  const emeraldStripMat = new THREE.MeshStandardMaterial({
    color: 0x34d399,
    emissive: 0x10b981,
    emissiveIntensity: 0.8,
    roughness: 0.2,
  });

  const addBarrier = (x, z, length, rotY, stripMat) => {
    const b = new THREE.Group();
    const panel = new THREE.Mesh(
      new THREE.BoxGeometry(length, 0.72, 0.14),
      [boardBodyMat, boardBodyMat, boardCapMat, boardBodyMat, boardFaceMat, boardFaceMat]
    );
    panel.position.y = 0.36;
    panel.castShadow = true;
    panel.receiveShadow = true;
    b.add(panel);

    const topCap = new THREE.Mesh(
      new THREE.BoxGeometry(length + 0.04, 0.048, 0.18),
      boardCapMat
    );
    topCap.position.y = 0.73;
    b.add(topCap);

    // Crisp luminous top trim rail
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(length - 0.12, 0.028, 0.165),
      stripMat
    );
    strip.position.y = 0.68;
    b.add(strip);

    b.position.set(x, 0, z);
    b.rotation.y = rotY;
    barrierGroup.add(b);
  };

  addBarrier(0, -9.6, 13.0, 0, accentStripMat);
  addBarrier(-6.45, 0, 18.8, Math.PI / 2, emeraldStripMat);
  addBarrier(6.45, 0, 18.8, Math.PI / 2, emeraldStripMat);
  addBarrier(0, 10.6, 13.0, 0, accentStripMat);

  group.add(barrierGroup);

  // 7. Multi-Tier 3D Stadium Stands & 200+ Instanced Dynamic Audience Silhouettes
  const standsGroup = new THREE.Group();
  standsGroup.name = 'StadiumStands';

  const tierMat = new THREE.MeshStandardMaterial({
    color: 0x111b2c,
    roughness: 0.84,
    metalness: 0.14,
  });
  const seatBankMat = new THREE.MeshStandardMaterial({
    color: 0x1b2d4a,
    roughness: 0.66,
    metalness: 0.16,
  });
  const seatHighlightMat = new THREE.MeshStandardMaterial({
    color: 0x203c66,
    roughness: 0.58,
    metalness: 0.18,
  });
  const handrailMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.3,
    metalness: 0.78,
  });
  const aisleGlowMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.52,
  });
  const pillarMat = new THREE.MeshStandardMaterial({
    color: 0x18253a,
    roughness: 0.58,
    metalness: 0.4,
  });

  // Collect audience spawn descriptors while building stands
  const audienceData = [];
  const crowdRand = createSeededRandom(2026);
  const jerseyPalette = [
    0x0ea5e9, // sky cyan
    0xef4444, // crimson red
    0xf59e0b, // amber gold
    0x10b981, // emerald green
    0x3b82f6, // royal blue
    0xf1f5f9, // crisp white
    0xf97316, // vibrant orange
    0xec4899, // magenta pink
    0x14b8a6, // teal
    0x8b5cf6, // violet
    0xfacc15, // bright yellow
    0x38bdf8, // ice blue
  ];
  const skinPalette = [0xf1c7a4, 0xe0b08b, 0xc9936d, 0xf6d5b8, 0x9a6949];

  const pushSpectator = (x, seatY, z, facingY) => {
    const jitterX = (crowdRand() - 0.5) * 0.08;
    const jitterZ = (crowdRand() - 0.5) * 0.1;
    const sx = x + jitterX;
    const sz = z + jitterZ;
    // Sweeping wave delay around the stadium bowl
    const angle = Math.atan2(sz + 2.0, sx); // -PI..PI
    const waveNorm = (angle + Math.PI) / (Math.PI * 2); // 0..1
    const rowDelay = Math.max(0, Math.min(0.14, (seatY - 0.6) * 0.035));
    audienceData.push({
      x: sx,
      y: seatY,
      z: sz,
      facingY: facingY + (crowdRand() - 0.5) * 0.24,
      scale: 0.88 + crowdRand() * 0.24,
      jerseyColor: jerseyPalette[Math.floor(crowdRand() * jerseyPalette.length)],
      skinColor: skinPalette[Math.floor(crowdRand() * skinPalette.length)],
      phase: crowdRand() * Math.PI * 2,
      bounceFreq: 2.2 + crowdRand() * 0.7,
      waveDelay: (waveNorm * 0.36 + rowDelay) % 0.44,
    });
  };

  // Far end lower bowl (4 crisp tiers framing behind far court & beneath LED scoreboard)
  const farLowerTiers = 4;
  for (let t = 0; t < farLowerTiers; t++) {
    const tierH = 0.58;
    const tierD = 1.18;
    const y = (t + 0.5) * tierH + 0.42;
    const z = -10.8 - t * tierD;
    const width = 23 + t * 1.4;

    const riser = new THREE.Mesh(
      new THREE.BoxGeometry(width, tierH, tierD),
      tierMat
    );
    riser.position.set(0, y, z);
    standsGroup.add(riser);

    const seatTopY = y + tierH * 0.5;
    const seats = new THREE.Mesh(
      new THREE.BoxGeometry(width - 1.2, 0.22, 0.46),
      t % 2 === 0 ? seatBankMat : seatHighlightMat
    );
    seats.position.set(0, seatTopY + 0.11, z + 0.14);
    standsGroup.add(seats);

    // Subtle aisle LED step lights
    for (const ax of [-4.6, 4.6]) {
      const stepGlow = new THREE.Mesh(
        new THREE.BoxGeometry(0.46, 0.032, 0.07),
        aisleGlowMat
      );
      stepGlow.position.set(ax, seatTopY + 0.02, z + tierD * 0.5 + 0.02);
      standsGroup.add(stepGlow);
    }

    // Populate far lower tiers with colorful athletic spectators
    for (let sx = -10.2 + (t % 2) * 0.31; sx <= 10.21; sx += 0.635) {
      // Leave stair aisles clear
      if (Math.abs(sx - -4.6) < 0.62 || Math.abs(sx - 4.6) < 0.62) continue;
      // Keep media bay directly in front of the 3D LED scoreboard unobstructed on top lower tier
      if (t === farLowerTiers - 1 && Math.abs(sx) < 3.65) continue;
      if (crowdRand() < 0.1) continue; // natural sparse empty seats
      pushSpectator(sx, seatTopY + 0.22, z + 0.12, 0);
    }
  }

  // Front metallic safety balustrade along far lower bowl
  const farRail = new THREE.Mesh(
    new THREE.BoxGeometry(22.4, 0.045, 0.045),
    handrailMat
  );
  farRail.position.set(0, 1.04, -10.22);
  standsGroup.add(farRail);

  // Far upper deck (2 elevated tiers behind & flanking the 3D LED scoreboard)
  for (let u = 0; u < 2; u++) {
    const tierH = 0.64;
    const tierD = 1.25;
    const y = 3.05 + u * tierH;
    const z = -16.15 - u * tierD;
    const width = 30 + u * 1.6;

    const riser = new THREE.Mesh(
      new THREE.BoxGeometry(width, tierH, tierD),
      tierMat
    );
    riser.position.set(0, y, z);
    standsGroup.add(riser);

    const seatTopY = y + tierH * 0.5;
    const seats = new THREE.Mesh(
      new THREE.BoxGeometry(width - 1.4, 0.22, 0.46),
      u % 2 === 0 ? seatHighlightMat : seatBankMat
    );
    seats.position.set(0, seatTopY + 0.11, z + 0.14);
    standsGroup.add(seats);

    // Populate upper deck flanking the scoreboard (plus upper row)
    for (let sx = -12.2; sx <= 12.21; sx += 0.66) {
      if (u === 0 && Math.abs(sx) < 3.7) continue; // behind scoreboard housing
      if (Math.abs(sx - -6.4) < 0.6 || Math.abs(sx - 6.4) < 0.6) continue;
      if (crowdRand() < 0.15) continue;
      pushSpectator(sx, seatTopY + 0.22, z + 0.12, 0);
    }
  }

  // Far upper arena wall / dark matte architectural backdrop (preserves crisp white shuttle contrast)
  const backWallMat = new THREE.MeshStandardMaterial({
    color: 0x0a111f,
    roughness: 0.92,
    metalness: 0.06,
  });
  const backWall = new THREE.Mesh(
    new THREE.PlaneGeometry(46, 18),
    backWallMat
  );
  backWall.position.set(0, 9.0, -19.2);
  standsGroup.add(backWall);

  // Architectural luminous LED ribbon fascia across far stadium wall
  const fasciaStripMat = new THREE.MeshBasicMaterial({
    color: 0x2574a9,
    transparent: true,
    opacity: 0.72,
  });
  const fasciaStrip = new THREE.Mesh(
    new THREE.BoxGeometry(34, 0.085, 0.1),
    fasciaStripMat
  );
  fasciaStrip.position.set(0, 4.95, -18.85);
  standsGroup.add(fasciaStrip);

  // Left & Right multi-tier side stands + spectators + balustrades + pillars
  const sideTiers = 4;
  for (const sideSign of [-1, 1]) {
    for (let t = 0; t < sideTiers; t++) {
      const tierH = 0.6;
      const tierW = 1.24;
      const y = (t + 0.5) * tierH + 0.44;
      const x = sideSign * (8.3 + t * tierW);

      const riser = new THREE.Mesh(
        new THREE.BoxGeometry(tierW, tierH, 23.8),
        tierMat
      );
      riser.position.set(x, y, -1.2);
      standsGroup.add(riser);

      const seatTopY = y + tierH * 0.5;
      const seats = new THREE.Mesh(
        new THREE.BoxGeometry(0.44, 0.22, 22.6),
        t % 2 === 0 ? seatBankMat : seatHighlightMat
      );
      seats.position.set(x - sideSign * 0.14, seatTopY + 0.11, -1.2);
      standsGroup.add(seats);

      // Subtle stair aisle accents along side stands
      for (const az of [-6.4, 2.8]) {
        const sideGlow = new THREE.Mesh(
          new THREE.BoxGeometry(0.07, 0.032, 0.48),
          aisleGlowMat
        );
        sideGlow.position.set(x - sideSign * (tierW * 0.5 + 0.02), seatTopY + 0.02, az);
        standsGroup.add(sideGlow);
      }

      // Populate side stands with colorful spectators facing inward toward court
      const facing = sideSign < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      for (let sz = -9.6 + (t % 2) * 0.32; sz <= 7.8; sz += 0.65) {
        if (Math.abs(sz - -6.4) < 0.6 || Math.abs(sz - 2.8) < 0.6) continue;
        if (crowdRand() < 0.16) continue;
        pushSpectator(x - sideSign * 0.14, seatTopY + 0.22, sz, facing);
      }
    }

    // Front side metallic balustrade rail
    const sideRail = new THREE.Mesh(
      new THREE.BoxGeometry(0.045, 0.045, 22.8),
      handrailMat
    );
    sideRail.position.set(sideSign * 7.7, 1.06, -1.2);
    standsGroup.add(sideRail);

    // Structural stadium pillars along outer flanks
    for (const pz of [-11.5, -4.0, 3.5, 11.0]) {
      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, 13.5, 0.56),
        pillarMat
      );
      pillar.position.set(sideSign * 13.7, 6.75, pz);
      standsGroup.add(pillar);
    }
  }

  // Rounded shoulders and a shaded hairline in four instanced draws.
  const audienceCount = audienceData.length;
  const audienceGroup = new THREE.Group();
  audienceGroup.name = 'StadiumAudience';

  const torsoGeo = new THREE.LatheGeometry([
    new THREE.Vector2(0.16, -0.24),
    new THREE.Vector2(0.2, 0.12),
    new THREE.Vector2(0.18, 0.19),
    new THREE.Vector2(0.072, 0.235),
    new THREE.Vector2(0.06, 0.27),
  ], 8);
  torsoGeo.scale(1.1, 1, 0.67);
  const torsoMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0.06,
  });
  const torsoInstanced = new THREE.InstancedMesh(torsoGeo, torsoMat, audienceCount);
  torsoInstanced.frustumCulled = false;

  const headGeo = new THREE.SphereGeometry(0.124, 8, 6);
  headGeo.scale(0.89, 1.12, 1);
  const headPos = headGeo.attributes.position;
  const headColors = new THREE.BufferAttribute(new Float32Array(headPos.count * 3), 3);
  for (let i = 0; i < headPos.count; i++) {
    const hair = headPos.getY(i) > 0.85 * headPos.getZ(i) - 0.015;
    const value = hair ? 0.095 : 1;
    headColors.setXYZ(i, value, value, value);
  }
  headGeo.setAttribute('color', headColors);
  const headMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffffff,
    roughness: 0.68,
    metalness: 0.04,
  });
  const headInstanced = new THREE.InstancedMesh(headGeo, headMat, audienceCount);
  headInstanced.frustumCulled = false;

  // Arm geometry pivoted around the shoulder joint (origin at top of arm, extending down along -Y)
  const armGeo = new THREE.CylinderGeometry(0.046, 0.038, 0.34, 6);
  armGeo.translate(0, -0.15, 0);
  const armMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.64,
    metalness: 0.05,
  });
  const leftArmInstanced = new THREE.InstancedMesh(armGeo, armMat, audienceCount);
  leftArmInstanced.frustumCulled = false;
  const rightArmInstanced = new THREE.InstancedMesh(armGeo, armMat, audienceCount);
  rightArmInstanced.frustumCulled = false;

  function setAudienceColors(themeId) {
    const desat = themeId === 'neon' ? 0.80 : themeId === 'campus' ? 0.58 : 0.75;
    const scalar = themeId === 'neon' ? 0.14 : themeId === 'campus' ? 0.36 : 0.16;
    const color = new THREE.Color();
    const grey = new THREE.Color();
    const shade = (hex) => {
      color.setHex(hex);
      const luminance = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
      color.lerp(grey.setScalar(luminance), desat);
      return color;
    };
    for (let i = 0; i < audienceCount; i++) {
      const sp = audienceData[i];
      torsoInstanced.setColorAt(i, shade(sp.jerseyColor));
      leftArmInstanced.setColorAt(i, color);
      rightArmInstanced.setColorAt(i, color);
      headInstanced.setColorAt(i, shade(sp.skinColor));
    }
    for (const part of [torsoInstanced, headInstanced, leftArmInstanced, rightArmInstanced]) {
      part.material.color.setScalar(scalar);
      part.instanceColor.needsUpdate = true;
    }
  }

  audienceGroup.add(torsoInstanced, headInstanced, leftArmInstanced, rightArmInstanced);
  standsGroup.add(audienceGroup);
  group.add(standsGroup);

  // Reusable math objects for zero-allocation per-frame audience updates
  const instPos = new THREE.Vector3();
  const instQuat = new THREE.Quaternion();
  const instScale = new THREE.Vector3();
  const instEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const instMat = new THREE.Matrix4();

  function updateAudienceMatrices(idleClock, cheerActive, cheerElapsed, cheerIntensity) {
    const activeSpan = 1.38;
    for (let i = 0; i < audienceCount; i++) {
      const sp = audienceData[i];
      const sc = sp.scale;

      // Subtle living idle motion + energetic stadium wave jump when cheering
      let jumpY = Math.sin(idleClock * 1.9 + sp.phase) * 0.014;
      let swayZ = Math.sin(idleClock * 1.3 + sp.phase * 1.3) * 0.04;
      let armLift = 0.08 + Math.sin(idleClock * 1.6 + sp.phase) * 0.04;
      let armWave = 0;

      if (cheerActive) {
        const localT = cheerElapsed - sp.waveDelay;
        if (localT > 0 && localT < activeSpan) {
          const u = localT / activeSpan; // 0 -> 1
          const env = Math.sin(u * Math.PI); // smooth rise & settle back to 0
          const hop = Math.abs(Math.sin(u * Math.PI * sp.bounceFreq + sp.phase * 0.3));
          jumpY += hop * 0.36 * cheerIntensity * env;
          armLift = Math.min(2.75, 0.25 + (2.38 * env * Math.min(1.25, cheerIntensity)));
          armWave = Math.sin(localT * 18 + sp.phase) * 0.24 * env;
          swayZ = Math.sin(localT * 10 + sp.phase) * 0.1 * env;
        }
      }

      const baseY = sp.y + jumpY;
      const cosF = Math.cos(sp.facingY);
      const sinF = Math.sin(sp.facingY);

      // Torso
      instPos.set(sp.x, baseY + 0.24 * sc, sp.z);
      instEuler.set(0, sp.facingY, swayZ);
      instQuat.setFromEuler(instEuler);
      instScale.set(sc, sc, sc);
      instMat.compose(instPos, instQuat, instScale);
      torsoInstanced.setMatrixAt(i, instMat);

      // Head
      instPos.set(sp.x + sinF * 0.04, baseY + 0.59 * sc, sp.z + cosF * 0.04);
      instEuler.set(0, sp.facingY, swayZ * 0.6);
      instQuat.setFromEuler(instEuler);
      instMat.compose(instPos, instQuat, instScale);
      headInstanced.setMatrixAt(i, instMat);

      // Left & right shoulder world offsets (local X = ±0.23 * sc rotated by facingY)
      const shOffset = 0.23 * sc;
      const shY = baseY + 0.41 * sc;

      // Left arm (local -X -> world (-cosF, 0, sinF))
      instPos.set(sp.x - cosF * shOffset, shY, sp.z + sinF * shOffset);
      instEuler.set(-armLift * 0.18, sp.facingY, -(armLift + armWave));
      instQuat.setFromEuler(instEuler);
      instMat.compose(instPos, instQuat, instScale);
      leftArmInstanced.setMatrixAt(i, instMat);

      // Right arm (local +X -> world (cosF, 0, -sinF))
      instPos.set(sp.x + cosF * shOffset, shY, sp.z - sinF * shOffset);
      instEuler.set(-armLift * 0.18, sp.facingY, armLift - armWave);
      instQuat.setFromEuler(instEuler);
      instMat.compose(instPos, instQuat, instScale);
      rightArmInstanced.setMatrixAt(i, instMat);
    }

    torsoInstanced.instanceMatrix.needsUpdate = true;
    headInstanced.instanceMatrix.needsUpdate = true;
    leftArmInstanced.instanceMatrix.needsUpdate = true;
    rightArmInstanced.instanceMatrix.needsUpdate = true;
  }

  // Initial pose population
  updateAudienceMatrices(0, false, 0, 0);

  // 8. 3D LED Championship Scoreboard above Far Stands (CanvasTexture with dirty-check caching)
  const scoreboardGroup = new THREE.Group();
  scoreboardGroup.name = 'LEDScoreboard';

  const sbWidth = 6.4;
  const sbHeight = 1.42;
  const sbCanvas = createProceduralCanvas(1024, 256);
  const sbCtx = sbCanvas ? sbCanvas.getContext('2d') : null;
  let sbTex = null;

  let cachedNearScore = 0;
  let cachedFarScore = 0;
  let cachedRallyCount = 0;
  let sbPulseTimer = 0;

  if (sbCanvas && sbCtx) {
    sbTex = new THREE.CanvasTexture(sbCanvas);
    sbTex.colorSpace = THREE.SRGBColorSpace;
    sbTex.anisotropy = 4;
    officials.userData.materials.displayMat.map = sbTex;
  }

  // Dark metallic jumbotron chassis & recessed screen frame
  const sbHousingMat = new THREE.MeshStandardMaterial({
    color: 0x0f1a2b,
    roughness: 0.42,
    metalness: 0.65,
  });
  const sbBezelAccentMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.85,
    roughness: 0.2,
  });

  const sbChassis = new THREE.Mesh(
    new THREE.BoxGeometry(sbWidth + 0.3, sbHeight + 0.24, 0.32),
    sbHousingMat
  );
  scoreboardGroup.add(sbChassis);

  // Top & bottom glowing neon trim bars on scoreboard chassis
  const sbTopBar = new THREE.Mesh(
    new THREE.BoxGeometry(sbWidth + 0.34, 0.055, 0.35),
    sbBezelAccentMat
  );
  sbTopBar.position.y = (sbHeight + 0.24) * 0.5 + 0.01;
  scoreboardGroup.add(sbTopBar);

  const sbBotBar = new THREE.Mesh(
    new THREE.BoxGeometry(sbWidth + 0.34, 0.055, 0.35),
    sbBezelAccentMat
  );
  sbBotBar.position.y = -(sbHeight + 0.24) * 0.5 - 0.01;
  scoreboardGroup.add(sbBotBar);

  // Twin structural support pylons anchoring scoreboard into upper far stands
  const pylonGeo = new THREE.BoxGeometry(0.24, 1.85, 0.24);
  for (const px of [-2.15, 2.15]) {
    const pylon = new THREE.Mesh(pylonGeo, sbHousingMat);
    pylon.position.set(px, -sbHeight * 0.5 - 0.85, -0.08);
    scoreboardGroup.add(pylon);
  }

  // Luminous front LED screen face
  const sbScreenMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    map: sbTex,
  });
  if (!sbTex) {
    sbScreenMat.color.setHex(0x0b182e);
  }
  const sbScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(sbWidth, sbHeight),
    sbScreenMat
  );
  sbScreen.position.z = 0.168;
  scoreboardGroup.add(sbScreen);

  // Positioned cleanly above the far stands media bay, completely unobstructed by spectators or HUD
  scoreboardGroup.position.set(0, 3.46, -14.88);
  scoreboardGroup.rotation.x = 0.13;
  group.add(scoreboardGroup);

  function setScoreboard(nearScore = 0, farScore = 0, rallyCount = 0) {
    const n = Math.max(0, Math.floor(Number(nearScore) || 0));
    const f = Math.max(0, Math.floor(Number(farScore) || 0));
    const r = Math.max(0, Math.floor(Number(rallyCount) || 0));

    // Only redraw CanvasTexture when values actually change
    if (n === cachedNearScore && f === cachedFarScore && r === cachedRallyCount) {
      return;
    }

    const scoreChanged = n !== cachedNearScore || f !== cachedFarScore;
    cachedNearScore = n;
    cachedFarScore = f;
    cachedRallyCount = r;

    if (sbCtx && sbTex) {
      drawScoreboardCanvas(sbCtx, 1024, 256, n, f, r, currentTheme);
      sbTex.needsUpdate = true;
    }
    if (scoreChanged) {
      sbPulseTimer = 0.65;
    }
  }

  // 9. Overhead Stadium Lighting Trusses, Spotlights & Soft Volumetric Light Cones
  const lightsGroup = new THREE.Group();
  lightsGroup.name = 'OverheadLightStrips';

  const trussMat = new THREE.MeshStandardMaterial({
    color: 0x1a263a,
    roughness: 0.46,
    metalness: 0.72,
  });
  const fixtureHousingMat = new THREE.MeshStandardMaterial({
    color: 0x121b29,
    roughness: 0.4,
    metalness: 0.75,
  });
  const ledStripMat = new THREE.MeshBasicMaterial({
    color: 0xf4fbff,
  });
  const ledGlowMat = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.34,
  });

  const rigY = 10.0;
  // Twin parallel light gantries flanking the court (authentic BWF anti-glare layout)
  for (const gx of [-5.0, 5.0]) {
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.24, 21),
      trussMat
    );
    beam.position.set(gx, rigY, -0.8);
    lightsGroup.add(beam);

    // Segmented luminous LED fixtures along the gantry
    for (const lz of [-7.2, -3.6, 0, 3.6, 7.2]) {
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.08, 2.2),
        ledStripMat
      );
      lamp.position.set(gx, rigY - 0.14, lz);
      lightsGroup.add(lamp);

      const halo = new THREE.Mesh(
        new THREE.BoxGeometry(0.76, 0.04, 2.48),
        ledGlowMat
      );
      halo.position.set(gx, rigY - 0.18, lz);
      lightsGroup.add(halo);
    }
  }

  // Cross-truss rafters connecting the twin gantries (including far stadium truss)
  for (const cz of [-10.8, -6.2, -1.6, 3.0, 7.6]) {
    const crossBeam = new THREE.Mesh(
      new THREE.BoxGeometry(12.2, 0.18, 0.22),
      trussMat
    );
    crossBeam.position.set(0, rigY + 0.18, cz);
    lightsGroup.add(crossBeam);
  }

  // Soft Volumetric Spotlight Cones (ConeGeometry + additive gradient texture, low opacity)
  const beamTex = makeVolumetricBeamTexture(THREE);
  const volumetricBeams = [];
  const lampBodyGeo = new THREE.CylinderGeometry(0.18, 0.26, 0.34, 12);
  const lampLensGeo = new THREE.CircleGeometry(0.23, 12);

  const addVolumetricSpotlight = (
    originX,
    originY,
    originZ,
    targetX,
    targetY,
    targetZ,
    coneRadius,
    coneLength,
    baseOpacity,
    tintHex,
    phaseOffset
  ) => {
    const pod = new THREE.Group();
    pod.position.set(originX, originY, originZ);

    // Orient pod's -Y axis toward target
    const dir = new THREE.Vector3(
      targetX - originX,
      targetY - originY,
      targetZ - originZ
    ).normalize();
    const downAxis = new THREE.Vector3(0, -1, 0);
    pod.quaternion.setFromUnitVectors(downAxis, dir);

    // Spotlight metallic housing + luminous lens
    const housing = new THREE.Mesh(lampBodyGeo, fixtureHousingMat);
    housing.position.y = -0.14;
    pod.add(housing);

    const lens = new THREE.Mesh(lampLensGeo, ledStripMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.y = -0.315;
    pod.add(lens);

    // Soft additive volumetric cone (open-ended so there's no harsh bottom disc)
    const coneGeo = new THREE.ConeGeometry(coneRadius, coneLength, 22, 1, true);
    // Cone apex starts at y = +coneLength/2; translate so apex starts just at lens
    coneGeo.translate(0, -coneLength * 0.5 - 0.15, 0);

    const coneMat = new THREE.MeshBasicMaterial({
      color: tintHex,
      map: beamTex,
      transparent: true,
      opacity: baseOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.renderOrder = 1;
    pod.add(cone);

    lightsGroup.add(pod);
    volumetricBeams.push({ mat: coneMat, baseOpacity, phase: phaseOffset });
  };

  // Flanking stadium spotlights casting gentle diagonal light shafts across the arena flanks
  const sideBeamSpots = [
    [-5.2, 9.7, -6.8, -3.1, 0.8, -5.6, 2.35, 9.4, 0.082, 0xd8f0ff, 0.0],
    [5.2, 9.7, -6.8, 3.1, 0.8, -5.6, 2.35, 9.4, 0.082, 0xd8f0ff, 1.1],
    [-5.2, 9.7, -1.2, -3.3, 0.8, -0.8, 2.45, 9.5, 0.076, 0xe0f2fe, 2.2],
    [5.2, 9.7, -1.2, 3.3, 0.8, -0.8, 2.45, 9.5, 0.076, 0xe0f2fe, 3.3],
    [-5.2, 9.7, 4.4, -3.4, 0.8, 3.8, 2.35, 9.4, 0.068, 0xd8f0ff, 4.4],
    [5.2, 9.7, 4.4, 3.4, 0.8, 3.8, 2.35, 9.4, 0.068, 0xd8f0ff, 5.5],
  ];
  for (const cfg of sideBeamSpots) {
    addVolumetricSpotlight(...cfg);
  }

  // Upper far-bowl accent spotlights illuminating the far stands & framing the scoreboard
  addVolumetricSpotlight(-6.8, 8.8, -10.8, -5.6, 1.5, -13.2, 2.4, 8.5, 0.088, 0xbae6fd, 0.7);
  addVolumetricSpotlight(6.8, 8.8, -10.8, 5.6, 1.5, -13.2, 2.4, 8.5, 0.088, 0xbae6fd, 2.5);

  group.add(lightsGroup);
  const broadcastRig = buildBroadcastRig(THREE);
  group.add(broadcastRig);
  group.addEventListener('added', () => matchHostLights(group, broadcastRig));

  // 10. Theme-Specific Atmospheric Accents (toggled in place, zero scene rebuild)
  // 10A. Tokyo Night architectural recessed column LED strips & subtle upper-wall fascia
  const neonAccentGroup = new THREE.Group();
  neonAccentGroup.name = 'NeonThemeAccents';
  neonAccentGroup.visible = false;

  const neonHousingMat = new THREE.MeshStandardMaterial({
    color: 0x0b101b,
    roughness: 0.62,
    metalness: 0.45,
  });
  const neonCyanTubeMat = new THREE.MeshBasicMaterial({
    color: 0x26b7cc,
    transparent: true,
    opacity: 0.72,
  });
  const neonMagentaTubeMat = new THREE.MeshBasicMaterial({
    color: 0xc43b78,
    transparent: true,
    opacity: 0.68,
  });
  const neonFarCyanMat = new THREE.MeshBasicMaterial({
    color: 0x1e8fa3,
    transparent: true,
    opacity: 0.42,
  });
  const neonFarMagentaMat = new THREE.MeshBasicMaterial({
    color: 0x9c3062,
    transparent: true,
    opacity: 0.34,
  });

  // Slim recessed vertical LED diffusers mounted along the inner face of stadium pillars
  const pillarChannelGeo = new THREE.BoxGeometry(0.085, 9.75, 0.11);
  const pillarNeonGeo = new THREE.BoxGeometry(0.042, 9.5, 0.045);
  const neonPillarZ = [-11.5, -4.0, 3.5, 11.0];
  for (const sideSign of [-1, 1]) {
    for (let i = 0; i < neonPillarZ.length; i++) {
      const channel = new THREE.Mesh(pillarChannelGeo, neonHousingMat);
      channel.position.set(sideSign * 13.42, 5.75, neonPillarZ[i]);
      neonAccentGroup.add(channel);

      const strip = new THREE.Mesh(
        pillarNeonGeo,
        i % 2 === 0 ? neonCyanTubeMat : neonMagentaTubeMat
      );
      strip.position.set(sideSign * 13.385, 5.75, neonPillarZ[i]);
      neonAccentGroup.add(strip);
    }
  }

  // Subtle far-wall upper architectural LED lines well above shuttle flight line
  const farNeonTop = new THREE.Mesh(
    new THREE.BoxGeometry(30, 0.055, 0.06),
    neonFarCyanMat
  );
  farNeonTop.position.set(0, 6.25, -18.88);
  neonAccentGroup.add(farNeonTop);

  const farNeonUpper = new THREE.Mesh(
    new THREE.BoxGeometry(24, 0.048, 0.06),
    neonFarMagentaMat
  );
  farNeonUpper.position.set(0, 7.45, -18.88);
  neonAccentGroup.add(farNeonUpper);
  group.add(neonAccentGroup);

  // 10B. Campus Gymnasium afternoon clerestory windows & delicate natural sunbeams
  const campusSunGroup = new THREE.Group();
  campusSunGroup.name = 'CampusSunAccents';
  campusSunGroup.visible = false;

  const windowGlassMat = new THREE.MeshBasicMaterial({
    color: 0xf2dfb8,
    transparent: true,
    opacity: 0.54,
  });
  const windowFrameMat = new THREE.MeshStandardMaterial({
    color: 0x4e3927,
    roughness: 0.78,
    metalness: 0.04,
  });

  const addClerestoryWindow = (x, y, z, width, height, rotY) => {
    const win = new THREE.Group();
    const pane = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      windowGlassMat
    );
    win.add(pane);

    // Outer frame bars
    const hFrameGeo = new THREE.BoxGeometry(width + 0.16, 0.11, 0.1);
    const vFrameGeo = new THREE.BoxGeometry(0.11, height + 0.16, 0.1);
    const topBar = new THREE.Mesh(hFrameGeo, windowFrameMat);
    topBar.position.y = height * 0.5;
    const botBar = new THREE.Mesh(hFrameGeo, windowFrameMat);
    botBar.position.y = -height * 0.5;
    const leftBar = new THREE.Mesh(vFrameGeo, windowFrameMat);
    leftBar.position.x = -width * 0.5;
    const rightBar = new THREE.Mesh(vFrameGeo, windowFrameMat);
    rightBar.position.x = width * 0.5;
    win.add(topBar, botBar, leftBar, rightBar);

    // Classic school-gym wooden mullion crossbars
    const midH = new THREE.Mesh(new THREE.BoxGeometry(width, 0.06, 0.08), windowFrameMat);
    win.add(midH);
    for (const mx of [-width * 0.25, 0, width * 0.25]) {
      const midV = new THREE.Mesh(new THREE.BoxGeometry(0.06, height, 0.08), windowFrameMat);
      midV.position.x = mx;
      win.add(midV);
    }

    win.position.set(x, y, z);
    win.rotation.y = rotY;
    campusSunGroup.add(win);
  };

  // High sunlit clerestory windows on far upper gym wall & left upper flank
  for (const wx of [-12.0, -6.0, 0, 6.0, 12.0]) {
    addClerestoryWindow(wx, 8.9, -19.0, 4.4, 2.35, 0);
  }
  for (const wz of [-8.8, -2.8, 3.2, 9.2]) {
    addClerestoryWindow(-13.35, 8.6, wz, 4.2, 2.4, Math.PI * 0.5);
  }

  // Diagonal afternoon golden sunbeam shafts slanting from upper-left clerestory windows toward the maple court
  const campusSunBeams = [];
  const addSunShaft = (ox, oy, oz, tx, ty, tz, radius, length, baseOpacity, phase) => {
    const shaft = new THREE.Group();
    shaft.position.set(ox, oy, oz);
    const dir = new THREE.Vector3(tx - ox, ty - oy, tz - oz).normalize();
    shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);

    const coneGeo = new THREE.ConeGeometry(radius, length, 20, 1, true);
    coneGeo.translate(0, -length * 0.5, 0);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xffdfa0,
      map: beamTex,
      transparent: true,
      opacity: baseOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.renderOrder = 1;
    shaft.add(cone);
    campusSunGroup.add(shaft);
    campusSunBeams.push({ mat: coneMat, baseOpacity, phase });
  };

  // Soft afternoon daylight shafts kept intentionally subtle so they never wash out shuttle visibility
  addSunShaft(-12.9, 8.7, -8.2, -2.2, 0.2, -5.8, 2.55, 13.8, 0.028, 0.3);
  addSunShaft(-12.9, 8.7, -2.5, -1.6, 0.2, -0.4, 2.75, 14.0, 0.032, 1.7);
  addSunShaft(-12.9, 8.7, 3.2, -1.8, 0.2, 4.8, 2.6, 13.8, 0.026, 3.1);
  addSunShaft(-11.8, 8.8, -18.5, -5.2, 0.8, -9.8, 2.6, 12.6, 0.024, 4.4);
  addSunShaft(-5.8, 8.8, -18.5, 0.8, 0.8, -9.4, 2.65, 12.8, 0.024, 5.6);
  group.add(campusSunGroup);

  // --- Theme Switching (Instant, In-Place, Zero Material/Texture Leaks) ---
  let currentTheme = 'open';
  const themeTextures = {
    open: {
      courtMap: courtMaps.map,
      courtNormal: null,
      courtRough: courtMaps.grain,
      apronMap: null,
      apronNormal: null,
      apronRough: courtMaps.grain,
      floorMap: null,
      floorNormal: null,
      floorRough: floorGrain,
      bannerTex,
    },
    neon: null,
    campus: null,
  };

  function cloneRepeatTexture(tex, rx, ry) {
    if (!tex) return null;
    const cloned = tex.clone();
    cloned.repeat.set(rx, ry);
    cloned.needsUpdate = true;
    return cloned;
  }

  function getOrCreateThemeTextures(themeId) {
    if (themeTextures[themeId]) return themeTextures[themeId];
    if (themeId === 'neon') {
      // Share fine-grain anti-slip PVC embossing so neon court matches BWF tournament realism.
      themeTextures.neon = {
        courtMap: courtMaps.map,
        courtNormal: null,
        courtRough: courtMaps.grain,
        apronMap: null,
        apronNormal: null,
        apronRough: courtMaps.grain,
        floorMap: null,
        floorNormal: null,
        floorRough: floorGrain,
        bannerTex: makeNeonBarrierBannerTexture(THREE),
      };
      return themeTextures.neon;
    }
    if (themeId === 'campus') {
      const woodMaps = makeWoodFloorMaps(THREE);
      const campusCourt = makeCampusCourtWoodMaps(THREE);
      themeTextures.campus = {
        courtMap: campusCourt.map,
        courtNormal: campusCourt.normalMap,
        courtRough: campusCourt.roughnessMap,
        apronMap: cloneRepeatTexture(campusCourt.map, 4.28, 8.23),
        apronNormal: cloneRepeatTexture(campusCourt.normalMap, 4.28, 8.23),
        apronRough: cloneRepeatTexture(campusCourt.roughnessMap, 4.28, 8.23),
        floorMap: woodMaps.map,
        floorNormal: woodMaps.normalMap,
        floorRough: woodMaps.roughnessMap,
        bannerTex: makeCampusBarrierBannerTexture(THREE),
      };
      return themeTextures.campus;
    }
    return themeTextures.open;
  }

  function normalizeThemeId(themeId) {
    return COURT_THEMES.includes(themeId) ? themeId : 'open';
  }

  function applyTheme(themeId) {
    const id = normalizeThemeId(themeId);
    const tex = getOrCreateThemeTextures(id);
    currentTheme = id;

    const isCampus = id === 'campus';
    const isNeon = id === 'neon';
    const hasLedBoards = !isCampus;

    // All three themes share the v1.6 realistic broadcast gantry and tournament officials.
    broadcastRig.visible = true;
    officials.visible = true;
    lightsGroup.visible = false;
    setAudienceColors(id);

    // Match overhead gantry & umpire chair finishes to each venue
    const rigMats = broadcastRig.userData.materials;
    if (rigMats) {
      rigMats.steel.color.setHex(isNeon ? 0x101420 : isCampus ? 0x3b3127 : 0x19222d);
      rigMats.lens.color.setHex(isNeon ? 0xedf5ff : isCampus ? 0xfff0d4 : 0xfff7ed);
    }
    const offMats = officials.userData.materials;
    if (offMats) {
      offMats.metal.color.setHex(isNeon ? 0x6f7f91 : isCampus ? 0x8e928c : 0x98a7b1);
      offMats.cushion.color.setHex(isNeon ? 0x141d2e : isCampus ? 0x243b30 : 0x173456);
      offMats.trim.color.setHex(isNeon ? 0x0e1422 : isCampus ? 0x232422 : 0x142233);
      offMats.displayMat.color.setHex(sbTex ? 0xffffff : isNeon ? 0x2d8a9c : isCampus ? 0x4b7464 : 0x447487);
    }

    sbScreenMat.color.setHex(
      sbTex ? (isNeon ? 0xbac4ce : isCampus ? 0xbfc4bc : 0xbfc8cd) : 0x0b182e
    );

    // 1. Floor, Apron & Court Surface Maps
    arenaFloorMat.map = tex.floorMap;
    arenaFloorMat.normalMap = tex.floorNormal;
    arenaFloorMat.roughnessMap = tex.floorRough;
    arenaFloorMat.bumpMap = isCampus ? null : floorGrain;
    arenaFloorMat.needsUpdate = true;

    courtMat.map = tex.courtMap;
    courtMat.normalMap = tex.courtNormal;
    courtMat.roughnessMap = tex.courtRough;
    courtMat.bumpMap = isCampus ? null : courtMaps.grain;
    courtMat.needsUpdate = true;

    apronMat.map = tex.apronMap;
    apronMat.normalMap = tex.apronNormal;
    apronMat.roughnessMap = tex.apronRough;
    apronMat.bumpMap = isCampus ? null : courtMaps.grain;
    apronMat.needsUpdate = true;

    boardFaceMat.map = tex.bannerTex;
    boardFaceMat.emissiveMap = hasLedBoards ? tex.bannerTex : null;
    boardFaceMat.roughness = isCampus ? 0.88 : isNeon ? 0.80 : 0.82;
    boardFaceMat.metalness = 0;
    boardFaceMat.needsUpdate = true;

    if (isNeon) {
      // --- 'neon': Realistic Tokyo Night E-Sports / Tournament Pro Arena ---
      arenaFloorMat.color.setHex(0x0b111b);
      arenaFloorMat.roughness = 0.95;
      arenaFloorMat.metalness = 0.02;

      borderMat.color.setHex(0x101824);
      borderMat.roughness = 0.86;
      borderMat.metalness = 0.06;

      apronMat.color.setHex(0x0e2028);
      apronMat.emissive.setHex(0x000000);
      apronMat.emissiveIntensity = 0;
      apronMat.roughness = 0.95;
      apronMat.metalness = 0;

      // Deep charcoal-teal anti-slip matte PVC playing surface (extreme contrast for white shuttle)
      courtMat.color.setHex(0x142f39);
      courtMat.roughness = 0.88;
      courtMat.metalness = 0;
      courtMat.emissive.setHex(0x000000);
      courtMat.emissiveIntensity = 0;

      // Crisp tournament cool-white court tape (zero cheap glowing neon lines)
      lineMat.color.setHex(0xf4f9fc);
      lineMat.emissive.setHex(0x263842);
      lineMat.emissiveIntensity = 0.24;
      lineMat.roughness = 0.78;
      lineMat.metalness = 0;

      innerLineMat.color.setHex(0xe5f0f5);
      innerLineMat.emissive.setHex(0x20303a);
      innerLineMat.emissiveIntensity = 0.20;
      innerLineMat.roughness = 0.80;
      innerLineMat.metalness = 0;

      netShadowMat.color.setHex(0x06141a);
      netShadowMat.opacity = 0.22;

      postMat.color.setHex(0x1b2330);
      postBaseMat.color.setHex(0x101622);
      postAccentMat.color.setHex(0x1b96ab);
      postAccentMat.emissive.setHex(0x0e5e6e);
      postAccentMat.emissiveIntensity = 0.35;

      netMat.color.setHex(0xedf5fa);
      netMat.opacity = 0.88;
      tapeMat.color.setHex(0xffffff);
      tapeMat.emissive.setHex(0x2b3c4a);
      tapeMat.emissiveIntensity = 0.24;

      // Physical dark LED cabinet perimeter boards with restrained cyan/magenta LED rail trim
      boardBodyMat.color.setHex(0x0b101a);
      boardFaceMat.color.setHex(tex.bannerTex ? 0xaab4c0 : 0x101624);
      boardFaceMat.emissive.setHex(tex.bannerTex ? 0xffffff : 0x0e1422);
      boardFaceMat.emissiveIntensity = 0.62;
      boardCapMat.color.setHex(0x1c2536);

      accentStripMat.color.setHex(0x25b2c7);
      accentStripMat.emissive.setHex(0x127b8f);
      accentStripMat.emissiveIntensity = 0.62;
      accentStripMat.roughness = 0.32;
      emeraldStripMat.color.setHex(0xc23c77);
      emeraldStripMat.emissive.setHex(0x871f4e);
      emeraldStripMat.emissiveIntensity = 0.56;
      emeraldStripMat.roughness = 0.32;

      // Moody dark stadium stands & subtle architectural cyan/magenta accents
      tierMat.color.setHex(0x0a0e16);
      seatBankMat.color.setHex(0x141a26);
      seatHighlightMat.color.setHex(0x191d2d);
      handrailMat.color.setHex(0x455264);
      aisleGlowMat.color.setHex(0x2299ad);
      aisleGlowMat.opacity = 0.42;
      pillarMat.color.setHex(0x0e131e);
      backWallMat.color.setHex(0x050810);
      fasciaStripMat.color.setHex(0xb83b72);
      fasciaStripMat.opacity = 0.40;

      sbHousingMat.color.setHex(0x0e131e);
      sbBezelAccentMat.color.setHex(0x249fb3);
      sbBezelAccentMat.emissive.setHex(0x13697a);
      sbBezelAccentMat.emissiveIntensity = 0.38;

      neonAccentGroup.visible = true;
      campusSunGroup.visible = false;
    } else if (isCampus) {
      // --- 'campus': Realistic Collegiate Maple Hardwood Gymnasium ---
      arenaFloorMat.color.setHex(tex.floorMap ? 0xc4aa8e : 0x7d5432);
      arenaFloorMat.normalScale.set(0.28, 0.28);
      arenaFloorMat.roughness = 0.94;
      arenaFloorMat.metalness = 0;

      borderMat.color.setHex(0x4d3623);
      borderMat.roughness = 0.78;
      borderMat.metalness = 0;

      apronMat.color.setHex(tex.apronMap ? 0xd6bfa2 : 0x8b5d36);
      apronMat.normalScale.set(0.22, 0.22);
      apronMat.emissive.setHex(0x000000);
      apronMat.emissiveIntensity = 0;
      apronMat.roughness = 0.92;
      apronMat.metalness = 0;

      // Authentic satin-matte maple hardwood playing court (zero glare, strong white shuttle contrast)
      courtMat.color.setHex(tex.courtMap ? 0xebd9c3 : 0x96643a);
      courtMat.normalScale.set(0.20, 0.20);
      courtMat.roughness = 0.88;
      courtMat.metalness = 0;
      courtMat.emissive.setHex(0x000000);
      courtMat.emissiveIntensity = 0;

      // Crisp painted matte white gymnasium court lines
      for (const paint of [lineMat, innerLineMat]) {
        paint.color.setHex(0xf8faf6);
        paint.emissive.setHex(0x2e2d28);
        paint.emissiveIntensity = 0.16;
        paint.roughness = 0.72;
        paint.metalness = 0;
      }

      netShadowMat.color.setHex(0x3d2612);
      netShadowMat.opacity = 0.24;

      postMat.color.setHex(0x2f3a44);
      postBaseMat.color.setHex(0x22282e);
      postAccentMat.color.setHex(0xb47b32);
      postAccentMat.emissive.setHex(0x6b4514);
      postAccentMat.emissiveIntensity = 0.16;

      netMat.color.setHex(0xf3f0e8);
      netMat.opacity = 0.89;
      tapeMat.color.setHex(0xffffff);
      tapeMat.emissive.setHex(0x3b362d);
      tapeMat.emissiveIntensity = 0.20;

      // Non-emissive matte collegiate forest-slate vinyl A-board dividers
      boardBodyMat.color.setHex(0x1b2822);
      boardFaceMat.color.setHex(tex.bannerTex ? 0xd2d6d0 : 0x1c3429);
      boardFaceMat.emissive.setHex(0x000000);
      boardFaceMat.emissiveIntensity = 0;
      boardCapMat.color.setHex(0x3a4a40);

      accentStripMat.color.setHex(0x8f6b43);
      accentStripMat.emissive.setHex(0x1a120a);
      accentStripMat.emissiveIntensity = 0.06;
      accentStripMat.roughness = 0.72;
      emeraldStripMat.color.setHex(0x2c5240);
      emeraldStripMat.emissive.setHex(0x0a1610);
      emeraldStripMat.emissiveIntensity = 0.06;
      emeraldStripMat.roughness = 0.72;

      // Warm walnut bleachers & deep charcoal-umber upper gym wall keep white shuttle sharp
      tierMat.color.setHex(0x2e241b);
      seatBankMat.color.setHex(0x4b3828);
      seatHighlightMat.color.setHex(0x3f2f21);
      handrailMat.color.setHex(0x7b756c);
      aisleGlowMat.color.setHex(0xd49b4a);
      aisleGlowMat.opacity = 0.26;
      pillarMat.color.setHex(0x382c21);
      backWallMat.color.setHex(0x231d18);
      fasciaStripMat.color.setHex(0x9c7648);
      fasciaStripMat.opacity = 0.34;

      sbHousingMat.color.setHex(0x241d17);
      sbBezelAccentMat.color.setHex(0xa67c46);
      sbBezelAccentMat.emissive.setHex(0x5c4220);
      sbBezelAccentMat.emissiveIntensity = 0.20;

      neonAccentGroup.visible = false;
      campusSunGroup.visible = true;
    } else {
      // --- 'open': Classic BWF Championship Emerald Broadcast Arena ---
      arenaFloorMat.color.setHex(0x123759);
      arenaFloorMat.roughness = 0.96;
      arenaFloorMat.metalness = 0;

      borderMat.color.setHex(0x102d49);
      borderMat.roughness = 0.90;
      borderMat.metalness = 0;

      apronMat.color.setHex(0x145f47);
      apronMat.emissive.setHex(0x000000);
      apronMat.emissiveIntensity = 0;
      apronMat.roughness = 0.95;
      apronMat.metalness = 0;

      // Fine-grain deep emerald matte PVC with gentle overhead light reflection
      courtMat.color.setHex(0x197652);
      courtMat.roughness = 0.88;
      courtMat.metalness = 0;
      courtMat.emissive.setHex(0x000000);
      courtMat.emissiveIntensity = 0;

      for (const paint of [lineMat, innerLineMat]) {
        paint.color.setHex(0xffffff);
        paint.emissive.setHex(0x383e3b);
        paint.emissiveIntensity = 0.24;
        paint.roughness = 0.78;
        paint.metalness = 0;
      }
      netShadowMat.color.setHex(0x06291e);
      netShadowMat.opacity = 0.18;

      postMat.color.setHex(0x263345);
      postBaseMat.color.setHex(0x151e2b);
      postAccentMat.color.setHex(0x10b981);
      postAccentMat.emissive.setHex(0x059669);
      postAccentMat.emissiveIntensity = 0.4;

      netMat.color.setHex(0xf2f8fc);
      netMat.opacity = 0.88;
      tapeMat.color.setHex(0xffffff);
      tapeMat.emissive.setHex(0x3b4d63);
      tapeMat.emissiveIntensity = 0.28;

      boardBodyMat.color.setHex(0x101a26);
      boardFaceMat.color.setHex(tex.bannerTex ? 0xadb7bf : 0x142234);
      boardFaceMat.emissive.setHex(tex.bannerTex ? 0xffffff : 0x111b29);
      boardFaceMat.emissiveIntensity = 0.55;
      boardCapMat.color.setHex(0x24313c);
      for (const strip of [accentStripMat, emeraldStripMat]) {
        strip.color.setHex(0x344958);
        strip.emissive.setHex(0x263946);
        strip.emissiveIntensity = 0.24;
        strip.roughness = 0.35;
      }

      tierMat.color.setHex(0x10151d);
      seatBankMat.color.setHex(0x1b2530);
      seatHighlightMat.color.setHex(0x232d38);
      handrailMat.color.setHex(0x4b5660);
      aisleGlowMat.color.setHex(0xa1abab);
      aisleGlowMat.opacity = 0.32;
      pillarMat.color.setHex(0x101822);
      backWallMat.color.setHex(0x080e17);
      fasciaStripMat.color.setHex(0x506074);
      fasciaStripMat.opacity = 0.32;

      sbHousingMat.color.setHex(0x121a21);
      sbBezelAccentMat.color.setHex(0x29384a);
      sbBezelAccentMat.emissive.setHex(0x61788d);
      sbBezelAccentMat.emissiveIntensity = 0.22;

      neonAccentGroup.visible = false;
      campusSunGroup.visible = false;
    }

    // Refresh LED scoreboard styling for the active theme
    if (sbCtx && sbTex) {
      drawScoreboardCanvas(
        sbCtx,
        1024,
        256,
        cachedNearScore,
        cachedFarScore,
        cachedRallyCount,
        currentTheme
      );
      sbTex.needsUpdate = true;
    }

    setMatchFormat(matchFormat);
    return currentTheme;
  }

  applyTheme('open');

  function setTheme(themeId) {
    const normalized = normalizeThemeId(themeId);
    if (normalized === currentTheme) return currentTheme;
    return applyTheme(normalized);
  }

  function getTheme() {
    return currentTheme;
  }

  function dispose() {
    const textures = new Set([netTex]);
    for (const bundle of Object.values(themeTextures)) {
      if (!bundle) continue;
      for (const value of Object.values(bundle)) {
        if (value?.isTexture) textures.add(value);
      }
    }
    for (const tex of textures) {
      tex.dispose();
    }
  }

  // --- Animation States ---
  // 1) Physical wave-ripple net vibration state
  let netShakeAmp = 0;
  let netShakeTime = 0;
  let netImpactX = 0;

  function triggerNetShake(intensity = 0.6, impactX = 0) {
    const clamped = Math.max(0.15, Math.min(2.2, Number(intensity) || 0.6));
    netShakeAmp = Math.min(0.28, Math.max(netShakeAmp * 0.75, clamped * 0.145));
    netShakeTime = 0;
    const halfW = netWidth * 0.5;
    netImpactX = Math.max(-halfW * 0.85, Math.min(halfW * 0.85, Number(impactX) || 0));
  }

  // 2) Audience cheer wave state (~1.8s smooth wave & return to rest)
  const CHEER_DURATION = 1.82;
  let cheerActive = false;
  let cheerElapsed = 0;
  let cheerIntensity = 1.0;

  function triggerAudienceCheer(intensity = 1) {
    const clamped = Math.max(0.25, Math.min(2.2, Number(intensity) || 1));
    cheerActive = true;
    cheerElapsed = 0;
    cheerIntensity = clamped;
  }

  let sceneClock = 0;
  let idleCrowdAccum = 0;

  function update(dt = 0) {
    const safeDt = Math.min(0.05, Math.max(0, dt || 0));
    sceneClock += safeDt;

    // A. Physical damped sine-wave ripple net vibration
    if (netShakeAmp > 0.0005) {
      netShakeTime += safeDt;
      netShakeAmp *= Math.exp(-safeDt * 3.85);

      const halfW = netWidth * 0.5;
      const travelPhase = netShakeTime * 36;
      const standPhase1 = netShakeTime * 27;
      const standPhase2 = netShakeTime * 47;

      for (let i = 0; i < posAttr.count; i++) {
        const bx = netBasePositions[i * 3];
        const by = netBasePositions[i * 3 + 1];
        const xNorm = bx / halfW;
        const edgeFade = Math.cos(xNorm * (Math.PI * 0.5));
        const heightNorm = netGeo.attributes.uv.getY(i);
        const distFromHit = Math.abs(bx - netImpactX);

        // Outward-traveling damped wave from impact point + fundamental & 2nd-harmonic modes
        const phaseLag = (1 - heightNorm) * 0.95;
        const travelingWave =
          Math.sin(travelPhase - distFromHit * 3.2 - phaseLag) *
          Math.exp(-distFromHit * 0.34);
        const standingWave =
          Math.sin(standPhase1 - phaseLag * 0.6) * 0.62 +
          Math.sin(standPhase2) * Math.sin(xNorm * Math.PI) * 0.24;

        const zDisp =
          (travelingWave * 0.68 + standingWave * 0.42) *
          netShakeAmp *
          edgeFade *
          (0.32 + 0.68 * heightNorm);

        // Subtle vertical tension sag ripple
        const yDisp =
          Math.sin(standPhase1 * 1.15 - distFromHit * 2.2) *
          netShakeAmp *
          0.14 *
          edgeFade *
          heightNorm;

        posAttr.setXYZ(i, bx, by + yDisp, zDisp);
      }
      posAttr.needsUpdate = true;

      for (let i = 0; i < tapePos.count; i++) {
        const bx = tapeBasePositions[i * 3];
        const by = tapeBasePositions[i * 3 + 1];
        const xNorm = bx / halfW;
        const edgeFade = Math.cos(xNorm * (Math.PI * 0.5));
        const distFromHit = Math.abs(bx - netImpactX);

        const travelingWave =
          Math.sin(travelPhase - distFromHit * 3.2) * Math.exp(-distFromHit * 0.34);
        const standingWave =
          Math.sin(standPhase1) * 0.62 +
          Math.sin(standPhase2) * Math.sin(xNorm * Math.PI) * 0.24;

        const zDisp = (travelingWave * 0.68 + standingWave * 0.42) * netShakeAmp * edgeFade;
        const yDisp = Math.sin(standPhase1 * 1.15 - distFromHit * 2.2) * netShakeAmp * 0.14 * edgeFade;
        tapePos.setXYZ(i, bx, by + yDisp, tapeBasePositions[i * 3 + 2] + zDisp);
      }
      tapePos.needsUpdate = true;
      syncCable();
    } else if (netShakeAmp > 0) {
      // Snap cleanly back to exact resting catenary positions
      netShakeAmp = 0;
      for (let i = 0; i < posAttr.count; i++) {
        posAttr.setXYZ(
          i,
          netBasePositions[i * 3],
          netBasePositions[i * 3 + 1],
          0
        );
      }
      posAttr.needsUpdate = true;
      for (let i = 0; i < tapePos.count; i++) {
        tapePos.setXYZ(
          i,
          tapeBasePositions[i * 3],
          tapeBasePositions[i * 3 + 1],
          tapeBasePositions[i * 3 + 2]
        );
      }
      tapePos.needsUpdate = true;
      syncCable();
    }

    // B. Dynamic audience cheer wave & subtle idle life
    if (cheerActive) {
      cheerElapsed += safeDt;
      if (cheerElapsed >= CHEER_DURATION) {
        cheerActive = false;
        cheerElapsed = 0;
        updateAudienceMatrices(sceneClock, false, 0, 0);
      } else {
        updateAudienceMatrices(sceneClock, true, cheerElapsed, cheerIntensity);
      }
    } else {
      // Lightweight ~20Hz gentle idle breathing update when not cheering
      idleCrowdAccum += safeDt;
      if (idleCrowdAccum >= 0.05) {
        idleCrowdAccum = 0;
        updateAudienceMatrices(sceneClock, false, 0, 0);
      }
    }

    // C. Soft breathing shimmer on volumetric spotlight cones & campus afternoon sunbeams
    if (lightsGroup.visible) {
      for (const b of volumetricBeams) {
        b.mat.opacity = b.baseOpacity * (0.93 + Math.sin(sceneClock * 1.15 + b.phase) * 0.07);
      }
    }
    if (campusSunGroup.visible) {
      for (let i = 0; i < campusSunBeams.length; i++) {
        const sb = campusSunBeams[i];
        sb.mat.opacity = sb.baseOpacity * (0.92 + Math.sin(sceneClock * 0.85 + sb.phase) * 0.08);
      }
    }

    // D. Brief LED scoreboard bezel highlight pulse when score changes
    const baseBezelIntensity = currentTheme === 'neon' ? 0.38 : currentTheme === 'campus' ? 0.20 : 0.22;
    if (sbPulseTimer > 0) {
      sbPulseTimer = Math.max(0, sbPulseTimer - safeDt);
      const glowBoost = Math.sin((sbPulseTimer / 0.65) * Math.PI);
      sbBezelAccentMat.emissiveIntensity = baseBezelIntensity + glowBoost * 0.72;
    } else {
      sbBezelAccentMat.emissiveIntensity = baseBezelIntensity;
    }
  }

  return {
    group,
    netMesh,
    triggerNetShake,
    triggerAudienceCheer,
    setScoreboard,
    setMatchFormat,
    setTheme,
    getTheme,
    update,
    dispose,
  };
}

/**
 * Build a modern low-poly athletic 3D badminton player with articulated legs, arms, and racket.
 * Local model forward faces +Z; 'near' rotates PI to face -Z (toward net), 'far' faces +Z.
 */
export function buildPlayerMesh(THREE = DefaultTHREE, options = {}) {
  const side = options.side === 'far' ? 'far' : 'near';
  const defaultPrimary = side === 'near' ? 0x0ea5e9 : 0xe11d48;
  const defaultAccent = 0xf8fafc;
  const defaultShorts = side === 'near' ? 0x132238 : 0x261421;

  const primaryColor = new THREE.Color(
    options.primaryColor !== undefined ? options.primaryColor : defaultPrimary
  );
  const accentColor = new THREE.Color(
    options.accentColor !== undefined ? options.accentColor : defaultAccent
  );

  const group = new THREE.Group();
  group.name = `Player_${side}`;

  // Ground contact shadow + subtle athletic indicator ring
  const shadowTex = makeContactShadowTexture(THREE);
  const shadowDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(1.18, 1.18),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      color: 0x000000,
      transparent: true,
      opacity: shadowTex ? 0.85 : 0.3,
      depthWrite: false,
    })
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.009;
  group.add(shadowDisc);

  const ringMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.38, 0.44, 32),
    new THREE.MeshBasicMaterial({
      color: primaryColor,
      transparent: true,
      opacity: side === 'near' ? 0.42 : 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.011;
  group.add(ringMesh);

  // Materials
  const jerseyMat = new THREE.MeshStandardMaterial({
    color: primaryColor,
    roughness: 0.48,
    metalness: 0.05,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    roughness: 0.42,
    metalness: 0.05,
  });
  const shortsMat = new THREE.MeshStandardMaterial({
    color: defaultShorts,
    roughness: 0.62,
    metalness: 0.05,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xf1c29b,
    roughness: 0.65,
    metalness: 0.02,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: side === 'near' ? 0x1b2330 : 0x241920,
    roughness: 0.72,
    metalness: 0.06,
  });
  const shoeSoleMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.5,
  });

  // Character orientation pivot (handles facing + body tilt)
  const rigRoot = new THREE.Group();
  group.add(rigRoot);

  // Body root (handles crouch bob and jump arc on smashes)
  const bodyRoot = new THREE.Group();
  bodyRoot.position.y = 0.88;
  rigRoot.add(bodyRoot);

  // Pelvis / Hips
  const hips = new THREE.Mesh(
    new THREE.BoxGeometry(0.34, 0.16, 0.22),
    shortsMat
  );
  hips.position.y = 0.02;
  hips.castShadow = true;
  bodyRoot.add(hips);

  // Torso pivot (for dynamic swing twist and forward lean)
  const torsoPivot = new THREE.Group();
  torsoPivot.position.y = 0.08;
  bodyRoot.add(torsoPivot);

  // Athletic V-tapered torso
  const torsoMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.225, 0.165, 0.48, 8),
    jerseyMat
  );
  torsoMesh.scale.set(1.08, 1, 0.68);
  torsoMesh.position.y = 0.25;
  torsoMesh.castShadow = true;
  torsoPivot.add(torsoMesh);

  // Crisp white shoulder yoke & side racing stripes
  const chestStripe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.232, 0.195, 0.14, 8),
    accentMat
  );
  chestStripe.scale.set(1.09, 1, 0.71);
  chestStripe.position.y = 0.39;
  torsoPivot.add(chestStripe);

  // Back athletic chevron stripe (very readable on near player viewed from behind!)
  const backStripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.26, 0.02),
    accentMat
  );
  backStripe.position.set(0, 0.23, -0.135);
  torsoPivot.add(backStripe);

  const backCore = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.2, 0.024),
    jerseyMat
  );
  backCore.position.set(0, 0.23, -0.138);
  torsoPivot.add(backCore);

  // Neck & Head
  const neck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.065, 0.09, 8),
    skinMat
  );
  neck.position.y = 0.52;
  torsoPivot.add(neck);

  const headGroup = new THREE.Group();
  headGroup.position.y = 0.66;
  torsoPivot.add(headGroup);

  const head = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.135, 1),
    skinMat
  );
  head.scale.set(0.92, 1.05, 0.96);
  head.castShadow = true;
  headGroup.add(head);

  // Stylized sport hair cap
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.142, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hairMat
  );
  hair.scale.set(0.96, 1.02, 1.02);
  hair.position.set(0, 0.025, -0.015);
  hair.castShadow = true;
  headGroup.add(hair);

  // Athletic headband in team primary color
  const headband = new THREE.Mesh(
    new THREE.TorusGeometry(0.128, 0.018, 6, 16),
    jerseyMat
  );
  headband.rotation.x = Math.PI / 2 - 0.14;
  headband.position.set(0, 0.045, 0.005);
  headGroup.add(headband);

  // Helper to construct articulated legs
  function createLeg(xOffset) {
    const hipPivot = new THREE.Group();
    hipPivot.position.set(xOffset, -0.02, 0);
    bodyRoot.add(hipPivot);

    // Shorts leg
    const shortLeg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.088, 0.08, 0.24, 8),
      shortsMat
    );
    shortLeg.position.y = -0.11;
    shortLeg.castShadow = true;
    hipPivot.add(shortLeg);

    // Thigh
    const thigh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.062, 0.18, 4, 8),
      skinMat
    );
    thigh.position.y = -0.27;
    thigh.castShadow = true;
    hipPivot.add(thigh);

    // Knee pivot
    const kneePivot = new THREE.Group();
    kneePivot.position.y = -0.4;
    hipPivot.add(kneePivot);

    // Calf
    const calf = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.052, 0.22, 4, 8),
      skinMat
    );
    calf.position.y = -0.14;
    calf.castShadow = true;
    kneePivot.add(calf);

    // White athletic sock
    const sock = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.048, 0.14, 8),
      accentMat
    );
    sock.position.y = -0.32;
    kneePivot.add(sock);

    // Stylized badminton sneaker
    const shoeUpper = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.08, 0.23),
      jerseyMat
    );
    shoeUpper.position.set(0, -0.41, 0.045);
    shoeUpper.castShadow = true;
    kneePivot.add(shoeUpper);

    const shoeSole = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.032, 0.25),
      shoeSoleMat
    );
    shoeSole.position.set(0, -0.45, 0.045);
    kneePivot.add(shoeSole);

    return { hipPivot, kneePivot };
  }

  const leftLeg = createLeg(-0.11);
  const rightLeg = createLeg(0.11);

  // Left (non-racket) balance arm
  const leftShoulder = new THREE.Group();
  leftShoulder.position.set(-0.27, 0.43, 0);
  torsoPivot.add(leftShoulder);

  const lSleeve = new THREE.Mesh(
    new THREE.CylinderGeometry(0.068, 0.058, 0.14, 8),
    jerseyMat
  );
  lSleeve.position.y = -0.05;
  leftShoulder.add(lSleeve);

  const lUpperArm = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.048, 0.18, 4, 8),
    skinMat
  );
  lUpperArm.position.y = -0.18;
  lUpperArm.castShadow = true;
  leftShoulder.add(lUpperArm);

  const leftElbow = new THREE.Group();
  leftElbow.position.y = -0.29;
  leftShoulder.add(leftElbow);

  const lForearm = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.042, 0.18, 4, 8),
    skinMat
  );
  lForearm.position.y = -0.12;
  lForearm.castShadow = true;
  leftElbow.add(lForearm);

  const lWristband = new THREE.Mesh(
    new THREE.CylinderGeometry(0.046, 0.044, 0.05, 8),
    accentMat
  );
  lWristband.position.y = -0.21;
  leftElbow.add(lWristband);

  // Right (racket) arm
  const rightShoulder = new THREE.Group();
  rightShoulder.position.set(0.27, 0.43, 0);
  torsoPivot.add(rightShoulder);

  const rSleeve = new THREE.Mesh(
    new THREE.CylinderGeometry(0.068, 0.058, 0.14, 8),
    jerseyMat
  );
  rSleeve.position.y = -0.05;
  rightShoulder.add(rSleeve);

  const rUpperArm = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.048, 0.18, 4, 8),
    skinMat
  );
  rUpperArm.position.y = -0.18;
  rUpperArm.castShadow = true;
  rightShoulder.add(rUpperArm);

  const rightElbow = new THREE.Group();
  rightElbow.position.y = -0.29;
  rightShoulder.add(rightElbow);

  const rForearm = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.042, 0.18, 4, 8),
    skinMat
  );
  rForearm.position.y = -0.12;
  rForearm.castShadow = true;
  rightElbow.add(rForearm);

  const rWristband = new THREE.Mesh(
    new THREE.CylinderGeometry(0.046, 0.044, 0.055, 8),
    jerseyMat
  );
  rWristband.position.y = -0.21;
  rightElbow.add(rWristband);

  // 3D Badminton Racket mounted to right wrist
  const racketPivot = new THREE.Group();
  racketPivot.position.set(0, -0.25, 0.02);
  // Default racket extends outward along local +Y of racketPivot (pointing forward/up from wrist)
  racketPivot.rotation.set(Math.PI * 0.42, 0, 0);
  rightElbow.add(racketPivot);

  const gripMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.75,
  });
  const shaftMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.25,
    metalness: 0.75,
  });
  const frameMat = new THREE.MeshStandardMaterial({
    color: primaryColor,
    emissive: primaryColor,
    emissiveIntensity: 0.18,
    roughness: 0.28,
    metalness: 0.55,
  });

  // Handle grip
  const grip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.021, 0.18, 8),
    gripMat
  );
  grip.position.y = 0.07;
  racketPivot.add(grip);

  // Carbon shaft
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.006, 0.007, 0.26, 8),
    shaftMat
  );
  shaft.position.y = 0.28;
  racketPivot.add(shaft);

  // Isometric oval racket head frame (radius ~0.125 stretched to 0.24 x 0.29m for crisp 3D readability)
  const headCenterY = 0.54;
  const frame = new THREE.Mesh(
    new THREE.TorusGeometry(0.125, 0.011, 8, 24),
    frameMat
  );
  frame.scale.set(0.92, 1.18, 0.85);
  frame.position.y = headCenterY;
  frame.castShadow = true;
  racketPivot.add(frame);

  // String bed
  const stringTex = makeRacketStringTexture(THREE);
  const stringBed = new THREE.Mesh(
    new THREE.CircleGeometry(0.12, 20),
    new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      map: stringTex,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  stringBed.scale.set(0.9, 1.15, 1);
  stringBed.position.y = headCenterY;
  racketPivot.add(stringBed);

  // Dynamic racket slash flash arc (visible briefly during impact phase of swings)
  const slashMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const slashArc = new THREE.Mesh(
    new THREE.RingGeometry(0.24, 0.72, 18, 1, -Math.PI * 0.35, Math.PI * 0.75),
    slashMat
  );
  slashArc.position.set(0.18, 0.45, 0.28);
  slashArc.rotation.set(0.2, Math.PI * 0.42, 0);
  torsoPivot.add(slashArc);

  // Base facing: 'near' faces -Z (PI), 'far' faces +Z (0)
  const baseYaw = side === 'near' ? Math.PI : 0;
  rigRoot.rotation.y = baseYaw;

  // Animation state
  let runPhase = 0;
  let idleTime = side === 'near' ? 0 : 1.7;
  let swingActive = false;
  let swingElapsed = 0;
  let swingDuration = 0.36;
  let currentSwingType = 'clear';
  let currentQuality = 'good';
  let lastStateSwingTimer = 0;

  function triggerSwing(shotType = 'clear', quality = 'good') {
    swingActive = true;
    swingElapsed = 0;
    currentSwingType = shotType || 'clear';
    currentQuality = quality || 'good';

    if (currentSwingType === 'smash') {
      swingDuration = 0.44;
    } else if (currentSwingType === 'drive') {
      swingDuration = 0.30;
    } else if (currentSwingType === 'drop') {
      swingDuration = 0.34;
    } else if (currentSwingType === 'serve') {
      swingDuration = 0.38;
    } else {
      swingDuration = 0.38;
    }

    // Configure slash flash color by hit quality
    if (currentQuality === 'parry') {
      slashMat.color.setHex(0x67e8f9);
    } else if (currentQuality === 'perfect') {
      slashMat.color.setHex(0xfde047);
    } else if (currentSwingType === 'smash') {
      slashMat.color.setHex(0xfdba74);
    } else {
      slashMat.color.setHex(0xe0f2fe);
    }
  }

  function update(dt = 0, playerState = null) {
    const safeDt = Math.min(0.05, Math.max(0, dt || 0));
    idleTime += safeDt;

    let vx = 0;
    let vz = 0;
    if (playerState) {
      if (Number.isFinite(playerState.x) && Number.isFinite(playerState.z)) {
        group.position.set(playerState.x, 0, playerState.z);
      }
      vx = Number.isFinite(playerState.vx) ? playerState.vx : 0;
      vz = Number.isFinite(playerState.vz) ? playerState.vz : 0;

      // Fallback trigger if caller updates playerState.swingTimer directly
      const st = Number(playerState.swingTimer) || 0;
      if (st > lastStateSwingTimer + 0.04 && !swingActive) {
        triggerSwing(playerState.swingType || 'clear', 'good');
      }
      lastStateSwingTimer = st;
    }

    const speed = Math.hypot(vx, vz);
    const moveRatio = Math.min(1, speed / 4.8);

    // Local velocity relative to player's facing direction
    const forwardSign = side === 'near' ? -1 : 1;
    const localForwardVel = vz * forwardSign;
    const localRightVel = vx * (side === 'near' ? -1 : 1);

    // Smooth torso lean into movement & subtle yaw turn while keeping eyes on net
    const targetYaw = baseYaw - Math.max(-0.34, Math.min(0.34, localRightVel * 0.065));
    rigRoot.rotation.y += (targetYaw - rigRoot.rotation.y) * Math.min(1, safeDt * 12);

    // Leg running animation
    if (moveRatio > 0.06) {
      runPhase += safeDt * (7.5 + moveRatio * 6.5);
    } else {
      // Smoothly return legs to athletic ready stance
      runPhase *= Math.max(0, 1 - safeDt * 8);
    }

    const stride = Math.sin(runPhase) * 0.68 * moveRatio;
    const kneeFlexL = Math.max(0, Math.cos(runPhase)) * 0.58 * moveRatio + 0.14;
    const kneeFlexR = Math.max(0, -Math.cos(runPhase)) * 0.58 * moveRatio + 0.14;

    leftLeg.hipPivot.rotation.x = stride - 0.12;
    leftLeg.kneePivot.rotation.x = kneeFlexL;
    rightLeg.hipPivot.rotation.x = -stride - 0.12;
    rightLeg.kneePivot.rotation.x = kneeFlexR;

    // Vertical body bob (running bounce + subtle breathing idle)
    let jumpOffset = 0;
    const runBounce = Math.abs(Math.sin(runPhase)) * 0.065 * moveRatio;
    const breathBob = Math.sin(idleTime * 3.1) * 0.015 * (1 - moveRatio);

    // Default athletic ready poses for torso & arms
    let torsoPitch = 0.14 + Math.max(-0.12, Math.min(0.18, localForwardVel * 0.03));
    let torsoTwist = 0.12;
    let torsoRoll = -Math.max(-0.18, Math.min(0.18, localRightVel * 0.035));

    let lShX = -0.35 - stride * 0.45;
    let lShZ = -0.25;
    let lElX = -0.65;

    let rShX = -0.78 + Math.sin(idleTime * 3.1) * 0.05;
    let rShY = 0.12;
    let rShZ = 0.24;
    let rElX = -0.92;
    let racketPitch = Math.PI * 0.36;
    let racketRoll = 0.15;

    let slashOpacity = 0;

    if (swingActive) {
      swingElapsed += safeDt;
      const t = Math.min(1, swingElapsed / swingDuration);
      if (t >= 1) {
        swingActive = false;
      }

      if (currentSwingType === 'smash') {
        // Explosive jump smash: windup -> leap & whip down -> follow-through
        const jumpArc = Math.sin(Math.min(1, t * 1.15) * Math.PI);
        const jumpPeak = currentQuality === 'perfect' ? 0.46 : 0.34;
        jumpOffset = Math.max(0, jumpArc) * jumpPeak;

        if (t < 0.28) {
          const p = t / 0.28;
          torsoPitch = 0.14 - 0.38 * p;
          torsoTwist = -0.68 * p;
          rShX = -0.78 - 2.35 * p;
          rShZ = 0.24 + 0.38 * p;
          rElX = -0.92 - 0.55 * p;
          lShX = -0.35 - 1.45 * p;
          lShZ = -0.38;
        } else if (t < 0.58) {
          const p = (t - 0.28) / 0.3;
          const whip = 1 - Math.pow(1 - p, 3);
          torsoPitch = -0.24 + 0.66 * whip;
          torsoTwist = -0.68 + 1.48 * whip;
          rShX = -3.13 + 3.25 * whip;
          rShZ = 0.62 - 0.85 * whip;
          rElX = -1.47 + 1.28 * whip;
          racketPitch = Math.PI * (0.28 + 0.32 * whip);
          lShX = -1.8 + 1.9 * whip;
          slashOpacity = Math.sin(p * Math.PI) * (currentQuality === 'perfect' ? 0.92 : 0.62);
          slashArc.rotation.set(0.35 - p * 1.4, Math.PI * 0.48, -0.25);
        } else {
          const p = (t - 0.58) / 0.42;
          const ease = 1 - p;
          torsoPitch = 0.14 + 0.28 * ease;
          torsoTwist = 0.12 + 0.68 * ease;
          rShX = -0.78 + 0.9 * ease;
          rShZ = 0.24 - 0.47 * ease;
          rElX = -0.92 + 0.73 * ease;
          lShX = -0.35 + 0.45 * ease;
        }
      } else if (currentSwingType === 'clear') {
        // High sweeping overhead clear
        jumpOffset = Math.sin(t * Math.PI) * 0.14;
        if (t < 0.3) {
          const p = t / 0.3;
          torsoPitch = 0.12 - 0.3 * p;
          torsoTwist = -0.58 * p;
          rShX = -0.78 - 2.2 * p;
          rShZ = 0.24 + 0.35 * p;
          rElX = -1.2;
          lShX = -0.35 - 1.2 * p;
        } else if (t < 0.65) {
          const p = (t - 0.3) / 0.35;
          const ease = 1 - Math.pow(1 - p, 2);
          torsoPitch = -0.18 + 0.36 * ease;
          torsoTwist = -0.58 + 1.2 * ease;
          rShX = -2.98 + 2.65 * ease;
          rShZ = 0.59 - 0.72 * ease;
          rElX = -1.2 + 0.9 * ease;
          lShX = -1.55 + 1.4 * ease;
          slashOpacity = Math.sin(p * Math.PI) * 0.42;
          slashArc.rotation.set(-0.2 - p * 1.1, Math.PI * 0.45, -0.15);
        } else {
          const p = (t - 0.65) / 0.35;
          const ease = 1 - p;
          torsoTwist = 0.12 + 0.5 * ease;
          rShX = -0.78 + 0.45 * ease;
          rShZ = 0.24 - 0.37 * ease;
          rElX = -0.92 + 0.62 * ease;
        }
      } else if (currentSwingType === 'drive') {
        // Crisp horizontal flat drive sweep
        if (t < 0.26) {
          const p = t / 0.26;
          torsoTwist = -0.72 * p;
          rShX = -0.85 - 0.35 * p;
          rShY = -0.95 * p;
          rShZ = 0.85 * p + 0.24;
          rElX = -0.65;
          racketRoll = 0.85 * p;
        } else if (t < 0.62) {
          const p = (t - 0.26) / 0.36;
          const whip = 1 - Math.pow(1 - p, 3);
          torsoTwist = -0.72 + 1.56 * whip;
          rShX = -1.2 + 0.32 * whip;
          rShY = -0.95 + 2.05 * whip;
          rShZ = 1.09 - 1.15 * whip;
          rElX = -0.65 + 0.35 * whip;
          racketRoll = 0.85 - 1.2 * whip;
          slashOpacity = Math.sin(p * Math.PI) * (currentQuality === 'parry' ? 0.9 : 0.56);
          slashArc.rotation.set(Math.PI * 0.45, 0.2, -0.6 + p * 1.4);
        } else {
          const p = (t - 0.62) / 0.38;
          const ease = 1 - p;
          torsoTwist = 0.12 + 0.72 * ease;
          rShY = 0.12 + 0.98 * ease;
          rShZ = 0.24 - 0.3 * ease;
          rElX = -0.92 + 0.62 * ease;
        }
      } else {
        // 'drop' (net slice/lift) or 'serve' (low underhand flick)
        const isServe = currentSwingType === 'serve';
        if (t < 0.32) {
          const p = t / 0.32;
          torsoPitch = 0.14 + (isServe ? 0.18 : 0.28) * p;
          torsoTwist = -0.35 * p;
          rShX = -0.78 + 1.12 * p; // draw arm down/back
          rShZ = 0.24 + 0.18 * p;
          rElX = -0.45;
          racketPitch = Math.PI * (0.36 + 0.24 * p);
        } else if (t < 0.68) {
          const p = (t - 0.32) / 0.36;
          const ease = 1 - Math.pow(1 - p, 2);
          torsoPitch = (isServe ? 0.32 : 0.42) - 0.22 * ease;
          torsoTwist = -0.35 + 0.72 * ease;
          rShX = 0.34 - 1.75 * ease; // smooth upward scoop/flick
          rShZ = 0.42 - 0.35 * ease;
          rElX = -0.45 - 0.42 * ease;
          racketPitch = Math.PI * (0.6 - 0.32 * ease);
          slashOpacity = Math.sin(p * Math.PI) * 0.32;
          slashArc.rotation.set(0.65 - p * 0.9, Math.PI * 0.44, 0.1);
        } else {
          const p = (t - 0.68) / 0.32;
          const ease = 1 - p;
          torsoPitch = 0.14 + 0.08 * ease;
          torsoTwist = 0.12 + 0.25 * ease;
          rShX = -0.78 - 0.63 * ease;
          rShZ = 0.24 - 0.17 * ease;
        }
      }
    }

    // Apply transforms
    bodyRoot.position.y = 0.86 + runBounce + breathBob + jumpOffset;
    torsoPivot.rotation.set(torsoPitch, torsoTwist, torsoRoll);

    leftShoulder.rotation.set(lShX, 0, lShZ);
    leftElbow.rotation.x = lElX;

    rightShoulder.rotation.set(rShX, rShY, rShZ);
    rightElbow.rotation.x = rElX;
    racketPivot.rotation.set(racketPitch, 0, racketRoll);

    slashMat.opacity = slashOpacity;
    slashArc.visible = slashOpacity > 0.02;

    // Contact shadow shrinks slightly while jumping
    const shadowScale = Math.max(0.55, 1 - jumpOffset * 0.65);
    shadowDisc.scale.set(shadowScale, shadowScale, 1);
  }

  return {
    group,
    triggerSwing,
    update,
  };
}

// A single curved vane, with the leading edge tucked under the adjacent feather.
// Distances are in metres, measured from the back of the cork toward local -Z.
function makeFeatherVane(THREE) {
  const geometry = new THREE.BufferGeometry();
  const positions = [], uvs = [], indices = [];
  const profile = [
    // distance along skirt, half-width
    [0.021, 0.0005], [0.026, 0.0038], [0.032, 0.0058],
    [0.045, 0.0071], [0.055, 0.0074], [0.061, 0.0068],
    [0.064, 0.0052], [0.066, 0.0026], [0.0665, 0.0003],
  ];
  const columns = 5;
  for (let row = 0; row < profile.length; row++) {
    const [d, width] = profile[row];
    for (let col = 0; col < columns; col++) {
      const u = col / (columns - 1);
      const side = 2 * u - 1;
      const y = width * side * (1 + 0.12 * side);
      const x = quillRadius(d) - 0.00085 * side * side + y * 0.31;
      positions.push(x, y, 0.008 - d + y * 0.09);
      uvs.push(u, (d - 0.021) / 0.0455);
      if (row && col) {
        const i = row * columns + col;
        indices.push(i - columns - 1, i - 1, i, i - columns - 1, i, i - columns);
      }
    }
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function quillRadius(distance) {
  return 0.0105 + distance * 0.34;
}

function makeVaneTexture(THREE) {
  const canvas = createProceduralCanvas(128, 384);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const wash = ctx.createLinearGradient(0, 0, 128, 0);
  wash.addColorStop(0, '#ffffff');
  wash.addColorStop(0.09, '#becbd5');
  wash.addColorStop(0.45, '#f4f6f5');
  wash.addColorStop(0.55, '#ffffff');
  wash.addColorStop(0.91, '#e0e8ec');
  wash.addColorStop(1, '#ffffff');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, 128, 384);
  ctx.strokeStyle = 'rgba(99, 119, 133, 0.24)';
  for (let y = 0; y < 470; y += 5) {
    ctx.beginPath();
    ctx.moveTo(0, y - 76);
    ctx.lineTo(64, y);
    ctx.lineTo(128, y - 62);
    ctx.stroke();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

/** Local +Z is the cork nose. Only the child spins, so roll never changes aim. */
export function buildShuttleMesh(THREE = DefaultTHREE) {
  const group = new THREE.Group();
  group.name = 'Shuttlecock';
  const body = new THREE.Group();
  body.name = 'SpinningBody';
  body.scale.setScalar(2.45); // Preserve the game's mobile visibility scale.
  group.add(body);

  // One packed map for cork grain (red) and matte variation (green).
  const random = createSeededRandom(34016);
  const pores = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < pores.length; i += 4) {
    const grain = random();
    pores[i] = 255 * grain;
    pores[i + 1] = 202 + 53 * grain;
    pores[i + 3] = 255;
  }
  const corkMap = new THREE.DataTexture(pores, 64, 64);
  corkMap.magFilter = THREE.LinearFilter;
  corkMap.minFilter = THREE.LinearMipmapLinearFilter;
  corkMap.generateMipmaps = corkMap.needsUpdate = true;
  const corkMat = new THREE.MeshStandardMaterial({
    color: 0xffedd1, roughness: 0.85, roughnessMap: corkMap,
    bumpMap: corkMap, bumpScale: 0.000045,
  });
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.013, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    corkMat
  );
  dome.rotation.x = Math.PI / 2;
  dome.position.z = 0.020;
  body.add(dome);

  function collar(radius, length, z, material) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 32), material);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.z = z;
    body.add(mesh);
  }
  collar(0.013, 0.012, 0.014, corkMat);
  collar(0.01335, 0.0026, 0.0117, new THREE.MeshStandardMaterial({ color: 0xba2139, roughness: 0.38 }));
  collar(0.01328, 0.0016, 0.0091, new THREE.MeshStandardMaterial({ color: 0x086455, roughness: 0.41 }));

  const count = 16;
  const featherMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, map: makeVaneTexture(THREE), roughness: 0.63,
    transparent: true, opacity: 0.94, forceSinglePass: true,
    side: THREE.DoubleSide, emissive: 0x323639,
  });
  const threadMat = new THREE.MeshStandardMaterial({ color: 0xfaf8ee, roughness: 0.78 });
  const feathers = new THREE.InstancedMesh(makeFeatherVane(THREE), featherMat, count);
  feathers.renderOrder = 1;
  feathers.name = 'Feathers';
  const start = new THREE.Vector3(quillRadius(0), 0, 0.008);
  const end = new THREE.Vector3(quillRadius(0.065), 0, -0.057);
  const shaft = new THREE.CylinderGeometry(0.00026, 0.00091, start.distanceTo(end), 8);
  shaft.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize()
  ));
  const midpoint = start.lerp(end, 0.5);
  shaft.translate(midpoint.x, midpoint.y, midpoint.z);
  const quills = new THREE.InstancedMesh(shaft, threadMat, count);
  quills.name = 'Quills';
  const turn = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    turn.makeRotationZ(i * 2 * Math.PI / count);
    feathers.setMatrixAt(i, turn);
    quills.setMatrixAt(i, turn);
  }
  body.add(feathers, quills);
  for (const d of [0.009, 0.019]) {
    const cord = new THREE.Mesh(
      new THREE.TorusGeometry(quillRadius(d) + 0.00062, 0.00059, 6, 64), threadMat
    );
    cord.name = 'BindingCord';
    cord.position.z = 0.008 - d;
    body.add(cord);
  }

  // Retain shot feedback without a translucent shell obscuring the cork and vanes.
  const glowMat = new THREE.MeshBasicMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const glowCore = new THREE.Mesh(new THREE.SphereGeometry(0.043, 12, 10), glowMat);
  glowCore.visible = false;
  body.add(glowCore);

  const axis = new THREE.Vector3();
  const restQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.65, 0, 0));
  let previousTime = null;

  function update(shuttleState) {
    if (!shuttleState) return;
    const { pos, vel, inFlight, quality, shotType } = shuttleState;
    if (pos) group.position.set(Number(pos.x) || 0, Number(pos.y) || 0, Number(pos.z) || 0);

    const now = (globalThis.performance?.now() ?? Date.now()) * 0.001;
    const elapsed = previousTime === null ? 1 / 60 : now - previousTime;
    previousTime = now;
    const dt = Math.max(0, Math.min(0.1, Number.isFinite(shuttleState.dt) ? shuttleState.dt : elapsed));
    if (inFlight) {
      const vx = Number(vel?.x ?? shuttleState.vx) || 0;
      const vy = Number(vel?.y ?? shuttleState.vy) || 0;
      const vz = Number(vel?.z ?? shuttleState.vz) || 0;
      const radial = Math.hypot(vx, vy);
      const speed = Math.hypot(radial, vz);
      if (speed > 0 && Number.isFinite(speed)) {
        // atan2 remains accurate even for nearly antiparallel velocities.
        if (radial > 0) axis.set(-vy / radial, vx / radial, 0);
        else axis.set(1, 0, 0);
        group.quaternion.setFromAxisAngle(axis, Math.atan2(radial, vz));
        const radiansPerSecond = Math.min(185, speed * 5.8);
        body.rotation.z = (body.rotation.z + radiansPerSecond * dt) % (2 * Math.PI);
      }
    } else {
      group.quaternion.slerp(restQuat, 1 - Math.exp(-17 * dt));
    }

    glowCore.visible = Boolean(inFlight && (quality === 'parry' || quality === 'perfect' || shotType === 'smash'));
    if (glowCore.visible) {
      glowMat.color.setHex(quality === 'parry' ? 0x67e8f9 : quality === 'perfect' ? 0xfde047 : 0xfdba74);
      glowMat.opacity = shotType === 'smash' ? 0.14 : 0.19;
    }
  }

  return { group, update };
}
