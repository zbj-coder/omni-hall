import { allPlayers } from './profile.js';
const PI = Math.PI;
const TAU = PI * 2;
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const mix = (a, b, t) => a + (b - a) * t;
function smooth(a, b, t) {
  const x = clamp((t - a) / (b - a));
  return x * x * (3 - 2 * x);
}

const SKIN_PRESETS = {
  fair: 0xeac0a2,
  light: 0xe3b18e,
  medium: 0xd8a07a,
  warm: 0xcf946c,
  tan: 0xc2845b,
  olive: 0xc99670,
  brown: 0x9b6645,
  deep: 0x6f4630,
};

function resolveColor(T, value, fallbackHex) {
  if (value == null) return new T.Color(fallbackHex);
  if (value.isColor) return value.clone();
  try {
    return new T.Color(value);
  } catch {
    return new T.Color(fallbackHex);
  }
}

function resolveSkinColor(T, skinTone, fallbackHex) {
  if (typeof skinTone === 'string') {
    const key = skinTone.trim().toLowerCase();
    if (SKIN_PRESETS[key] !== undefined) return new T.Color(SKIN_PRESETS[key]);
  }
  return resolveColor(T, skinTone, fallbackHex);
}

function rgbStr(color, alpha = 1) {
  // Three stores linear RGB. Canvas albedo is sampled as sRGB.
  color = color.clone().convertLinearToSRGB();
  const r = Math.round(clamp(color.r) * 255);
  const g = Math.round(clamp(color.g) * 255);
  const b = Math.round(clamp(color.b) * 255);
  return alpha < 1 ? `rgba(${r},${g},${b},${alpha})` : `rgb(${r},${g},${b})`;
}

function shadeColor(T, color, targetHex, amount) {
  return color.clone().lerp(new T.Color(targetHex), amount);
}

function createCanvasTexture(T, w, h, paint, options = {}) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx) return null;
  paint(ctx, w, h);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = options.linear ? T.NoColorSpace : T.SRGBColorSpace;
  tex.anisotropy = options.anisotropy ?? 4;
  if (options.repeat) {
    tex.wrapS = T.RepeatWrapping;
    tex.wrapT = T.RepeatWrapping;
    tex.repeat.set(options.repeat[0], options.repeat[1]);
  } else if (options.wrapS) {
    tex.wrapS = T.RepeatWrapping;
    tex.wrapT = T.ClampToEdgeWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

// Deterministic pseudo-random helper for subtle fabric/skin micro-grain.
function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Procedural 512x512 realistic athlete face & cranial skin texture.
 * UV convention (frontCenter = true): u = 0.5 is nose/face midline (-Z),
 * u = 0 / 1 is back of skull (+Z) hidden under hair.
 * v = 1 (canvas y = 0) is skull crown, v = 0 (canvas y = 512) is chin.
 */
function createFaceSkinTexture(T, skinColor, hairColor) {
  return createCanvasTexture(T, 512, 512, (ctx, w, h) => {
    const base = skinColor.clone();
    const light = shadeColor(T, base, 0xfff0e4, 0.2);
    const warm = shadeColor(T, base, 0xc8644e, 0.22);
    const shadow = shadeColor(T, base, 0x4e2e24, 0.34);
    const deepShadow = shadeColor(T, base, 0x2c1a16, 0.55);
    const lipBase = shadeColor(T, base, 0xa84d4b, 0.44);
    const lipLine = shadeColor(T, base, 0x5c2628, 0.58);
    const browTone = hairColor.clone().lerp(new T.Color(0x1f1918), 0.35);

    // Base skin gradient (slightly warmer mid-face, cooler shadow under jaw/neck)
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, rgbStr(shadeColor(T, base, 0x3b261e, 0.14)));
    bg.addColorStop(0.28, rgbStr(light));
    bg.addColorStop(0.62, rgbStr(base));
    bg.addColorStop(0.88, rgbStr(shadeColor(T, base, 0x573428, 0.18)));
    bg.addColorStop(1, rgbStr(shadow));
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle organic skin pore / complexion micro-variation
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        const n = hash2(x, y);
        if (n > 0.62) {
          ctx.fillStyle = `rgba(255,244,232,${(n - 0.62) * 0.06})`;
          ctx.fillRect(x, y, 4, 4);
        } else if (n < 0.36) {
          ctx.fillStyle = `rgba(92,48,34,${(0.36 - n) * 0.065})`;
          ctx.fillRect(x, y, 4, 4);
        }
      }
    }

    const cx = w * 0.5;
    // Exact Loomis proportions matching buildHeadGeometry (yMin=-0.102, yMax=+0.130, span=0.232):
    // Hairline ~0.27, Eyebrows ~0.414, Eyes ~0.500, Cheekbones ~0.586, Nose tip ~0.681, Lips ~0.793
    // Soft cheek & nose subsurface warmth
    for (const sign of [-1, 1]) {
      const gx = cx + sign * 40;
      const gy = h * 0.605;
      const cheek = ctx.createRadialGradient(gx, gy, 4, gx, gy, 44);
      cheek.addColorStop(0, rgbStr(warm, 0.22));
      cheek.addColorStop(1, rgbStr(warm, 0));
      ctx.fillStyle = cheek;
      ctx.fillRect(gx - 46, gy - 46, 92, 92);

      // Subtle cheekbone highlight
      const hl = ctx.createRadialGradient(cx + sign * 44, h * 0.575, 2, cx + sign * 44, h * 0.575, 26);
      hl.addColorStop(0, rgbStr(light, 0.22));
      hl.addColorStop(1, rgbStr(light, 0));
      ctx.fillStyle = hl;
      ctx.fillRect(cx + sign * 44 - 28, h * 0.575 - 28, 56, 56);

      // Subtle hollow under cheekbone / jaw contour
      const jaw = ctx.createRadialGradient(cx + sign * 56, h * 0.745, 6, cx + sign * 56, h * 0.745, 42);
      jaw.addColorStop(0, rgbStr(shadow, 0.24));
      jaw.addColorStop(1, rgbStr(shadow, 0));
      ctx.fillStyle = jaw;
      ctx.fillRect(cx + sign * 56 - 44, h * 0.745 - 44, 88, 88);
    }

    // Forehead & T-zone soft natural highlight
    const forehead = ctx.createRadialGradient(cx, h * 0.355, 8, cx, h * 0.355, 58);
    forehead.addColorStop(0, rgbStr(light, 0.24));
    forehead.addColorStop(1, rgbStr(light, 0));
    ctx.fillStyle = forehead;
    ctx.fillRect(cx - 60, h * 0.355 - 60, 120, 120);

    // Nose bridge highlight & soft side planes (brow y=0.44 down to nose tip y=0.68)
    const noseGrad = ctx.createLinearGradient(cx - 17, 0, cx + 17, 0);
    noseGrad.addColorStop(0, rgbStr(shadow, 0));
    noseGrad.addColorStop(0.24, rgbStr(shadow, 0.26));
    noseGrad.addColorStop(0.5, rgbStr(light, 0.32));
    noseGrad.addColorStop(0.76, rgbStr(shadow, 0.26));
    noseGrad.addColorStop(1, rgbStr(shadow, 0));
    ctx.fillStyle = noseGrad;
    ctx.fillRect(cx - 17, h * 0.46, 34, h * 0.22);

    // Nose tip underside shadow & delicate nostrils (aligned with 3D nasal tip at fy=0.681)
    const noseUnder = ctx.createRadialGradient(cx, h * 0.692, 2, cx, h * 0.692, 17);
    noseUnder.addColorStop(0, rgbStr(shadow, 0.42));
    noseUnder.addColorStop(1, rgbStr(shadow, 0));
    ctx.fillStyle = noseUnder;
    ctx.fillRect(cx - 18, h * 0.665, 36, 26);

    ctx.fillStyle = rgbStr(deepShadow, 0.52);
    for (const sign of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + sign * 6.5, h * 0.688, 3.5, 1.8, sign * 0.28, 0, TAU);
      ctx.fill();
    }

    // Philtrum subtle shading
    ctx.fillStyle = rgbStr(shadow, 0.16);
    ctx.fillRect(cx - 3.5, h * 0.712, 7, 18);

    // Realistic almond eyes (aligned with 3D orbital sockets at fy=0.500, u=0.5±0.0555)
    const eyeY = h * 0.500;
    const eyeOffsetX = 28.5;
    for (const sign of [-1, 1]) {
      const ex = cx + sign * eyeOffsetX;

      // Soft orbital socket shading
      const orb = ctx.createRadialGradient(ex, eyeY - 3, 4, ex, eyeY - 1, 23);
      orb.addColorStop(0, rgbStr(shadow, 0.32));
      orb.addColorStop(1, rgbStr(shadow, 0));
      ctx.fillStyle = orb;
      ctx.fillRect(ex - 24, eyeY - 24, 48, 42);

      // Upper eyelid crease
      ctx.strokeStyle = rgbStr(shadow, 0.45);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(ex - sign * 13, eyeY - 5);
      ctx.quadraticCurveTo(ex, eyeY - 11.2, ex + sign * 14, eyeY - 4);
      ctx.stroke();

      // Almond eye aperture clip
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(ex - sign * 12.8, eyeY + 1.4);
      ctx.quadraticCurveTo(ex - sign * 1.8, eyeY - 8.8, ex + sign * 12.8, eyeY + 0.4);
      ctx.quadraticCurveTo(ex, eyeY + 7.4, ex - sign * 12.8, eyeY + 1.4);
      ctx.closePath();
      ctx.clip();

      // Warm shaded sclera (never flat neon white)
      const sclera = ctx.createRadialGradient(ex, eyeY, 2, ex, eyeY, 14);
      sclera.addColorStop(0, '#efe9e4');
      sclera.addColorStop(0.75, '#ddd2ca');
      sclera.addColorStop(1, '#c3afa6');
      ctx.fillStyle = sclera;
      ctx.fillRect(ex - 15, eyeY - 9, 30, 18);

      // Subtle inner caruncle hint
      ctx.fillStyle = 'rgba(182,110,104,0.38)';
      ctx.beginPath();
      ctx.arc(ex - sign * 10.8, eyeY + 1.1, 2.6, 0, TAU);
      ctx.fill();

      // Natural dark hazel-brown iris + limbal ring
      const irisX = ex;
      const irisY = eyeY - 0.3;
      const irisGrad = ctx.createRadialGradient(irisX, irisY, 1.1, irisX, irisY, 5.1);
      irisGrad.addColorStop(0, '#18100d');
      irisGrad.addColorStop(0.42, '#4a2e20');
      irisGrad.addColorStop(0.8, '#321e16');
      irisGrad.addColorStop(1, '#1a110e');
      ctx.fillStyle = irisGrad;
      ctx.beginPath();
      ctx.arc(irisX, irisY, 5.1, 0, TAU);
      ctx.fill();

      // Pupil
      ctx.fillStyle = '#0e0908';
      ctx.beginPath();
      ctx.arc(irisX, irisY, 2.2, 0, TAU);
      ctx.fill();

      // Upper lid cast shadow across top of sclera/iris
      const lidShadow = ctx.createLinearGradient(0, eyeY - 6, 0, eyeY + 1);
      lidShadow.addColorStop(0, 'rgba(32,18,14,0.45)');
      lidShadow.addColorStop(1, 'rgba(32,18,14,0)');
      ctx.fillStyle = lidShadow;
      ctx.fillRect(ex - 15, eyeY - 7, 30, 8);

      // Tiny crisp stadium catchlight
      ctx.fillStyle = 'rgba(255,252,248,0.82)';
      ctx.beginPath();
      ctx.arc(irisX - 1.4, irisY - 1.2, 1.45, 0, TAU);
      ctx.fill();
      ctx.restore();

      // Upper lash line (subtle tapered dark brown/black)
      ctx.strokeStyle = 'rgba(32,20,17,0.84)';
      ctx.lineWidth = 2.0;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - sign * 11.8, eyeY + 1.0);
      ctx.quadraticCurveTo(ex - sign * 1.4, eyeY - 8.7, ex + sign * 13.0, eyeY + 0.3);
      ctx.stroke();

      // Delicate lower lid rim
      ctx.strokeStyle = rgbStr(shadow, 0.38);
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(ex - sign * 10.5, eyeY + 2.0);
      ctx.quadraticCurveTo(ex, eyeY + 7.6, ex + sign * 11.5, eyeY + 1.2);
      ctx.stroke();

      // Feathered natural eyebrows (aligned with 3D brow ridge at fy=0.418)
      const browY = h * 0.422;
      ctx.strokeStyle = rgbStr(browTone, 0.78);
      ctx.lineCap = 'round';
      for (let s = 0; s < 21; s++) {
        const t = s / 20;
        const bx = ex - sign * 13 + sign * t * 29;
        const arch = Math.sin(t * PI) * 4.4 - t * 1.4;
        const len = (1 - Math.abs(t - 0.38) * 0.85) * 4.4;
        ctx.lineWidth = 1.25 + (1 - t) * 0.75;
        ctx.beginPath();
        ctx.moveTo(bx, browY - arch + len * 0.45);
        ctx.lineTo(bx + sign * 2.2, browY - arch - len * 0.55);
        ctx.stroke();
      }
    }

    // Natural athletic lips (aligned with 3D lip plane at fy=0.793)
    const mouthY = h * 0.792;
    // Upper lip (subtle cupid's bow)
    ctx.fillStyle = rgbStr(lipBase, 0.62);
    ctx.beginPath();
    ctx.moveTo(cx - 20, mouthY + 1);
    ctx.quadraticCurveTo(cx - 8.5, mouthY - 5.0, cx, mouthY - 2.5);
    ctx.quadraticCurveTo(cx + 8.5, mouthY - 5.0, cx + 20, mouthY + 1);
    ctx.quadraticCurveTo(cx, mouthY + 2.3, cx - 20, mouthY + 1);
    ctx.fill();

    // Lower lip fullness + subtle sheen
    ctx.fillStyle = rgbStr(lipBase, 0.52);
    ctx.beginPath();
    ctx.moveTo(cx - 18, mouthY + 1.4);
    ctx.quadraticCurveTo(cx, mouthY + 10.0, cx + 18, mouthY + 1.4);
    ctx.quadraticCurveTo(cx, mouthY + 2.9, cx - 18, mouthY + 1.4);
    ctx.fill();

    ctx.fillStyle = rgbStr(light, 0.16);
    ctx.beginPath();
    ctx.ellipse(cx, mouthY + 5.0, 8.0, 2.1, 0, 0, TAU);
    ctx.fill();

    // Lip parting line
    ctx.strokeStyle = rgbStr(lipLine, 0.72);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - 20, mouthY + 1.1);
    ctx.quadraticCurveTo(cx, mouthY + 3.0, cx + 20, mouthY + 1.1);
    ctx.stroke();

    // Subtle chin hollow shadow below lower lip
    const chinShadow = ctx.createRadialGradient(cx, mouthY + 15, 2, cx, mouthY + 15, 17);
    chinShadow.addColorStop(0, rgbStr(shadow, 0.25));
    chinShadow.addColorStop(1, rgbStr(shadow, 0));
    ctx.fillStyle = chinShadow;
    ctx.fillRect(cx - 19, mouthY + 5, 38, 22);

    // Soft scalp / hairline undertone at crown and back of head so hair transitions seamlessly
    const scalp = ctx.createLinearGradient(0, 0, 0, h * 0.28);
    scalp.addColorStop(0, rgbStr(hairColor, 0.92));
    scalp.addColorStop(0.7, rgbStr(hairColor, 0.45));
    scalp.addColorStop(1, rgbStr(hairColor, 0));
    ctx.fillStyle = scalp;
    ctx.fillRect(0, 0, w, h * 0.28);

    // Back-of-head hairline shade (left & right UV borders wrap to +Z back)
    const backHairL = ctx.createLinearGradient(0, 0, w * 0.24, 0);
    backHairL.addColorStop(0, rgbStr(hairColor, 0.88));
    backHairL.addColorStop(0.65, rgbStr(hairColor, 0.4));
    backHairL.addColorStop(1, rgbStr(hairColor, 0));
    ctx.fillStyle = backHairL;
    ctx.fillRect(0, 0, w * 0.24, h * 0.72);

    const backHairR = ctx.createLinearGradient(w, 0, w * 0.76, 0);
    backHairR.addColorStop(0, rgbStr(hairColor, 0.88));
    backHairR.addColorStop(0.65, rgbStr(hairColor, 0.4));
    backHairR.addColorStop(1, rgbStr(hairColor, 0));
    ctx.fillStyle = backHairR;
    ctx.fillRect(w * 0.76, 0, w * 0.24, h * 0.72);
  });
}

function createSkinMicroTexture(T, skinColor) {
  return createCanvasTexture(T, 256, 256, (ctx, w, h) => {
    const base = skinColor.clone();
    const warm = shadeColor(T, base, 0xc97352, 0.14);
    const cool = shadeColor(T, base, 0x5c3a2d, 0.12);
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, rgbStr(base));
    grad.addColorStop(0.5, rgbStr(warm));
    grad.addColorStop(1, rgbStr(cool));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        const n = hash2(x * 1.3, y * 1.3);
        ctx.fillStyle = n > 0.5
          ? `rgba(255,245,235,${(n - 0.5) * 0.055})`
          : `rgba(80,42,28,${(0.5 - n) * 0.06})`;
        ctx.fillRect(x, y, 4, 4);
      }
    }
  });
}

function createHairTexture(T, hairColor) {
  return createCanvasTexture(T, 256, 256, (ctx, w, h) => {
    const dark = shadeColor(T, hairColor, 0x050608, 0.42);
    const hi = shadeColor(T, hairColor, 0x8e8076, 0.26);
    ctx.fillStyle = rgbStr(hairColor);
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 2) {
      const n = hash2(x, 7.1);
      ctx.strokeStyle = n > 0.56 ? rgbStr(hi, 0.34) : rgbStr(dark, 0.45);
      ctx.lineWidth = 1 + n * 1.4;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + (n - 0.5) * 8, h * 0.35, x - (n - 0.5) * 8, h * 0.7, x, h);
      ctx.stroke();
    }
    // Subtle sheen band
    const sheen = ctx.createLinearGradient(0, h * 0.25, 0, h * 0.55);
    sheen.addColorStop(0, 'rgba(255,255,255,0)');
    sheen.addColorStop(0.5, 'rgba(255,248,240,0.09)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, h * 0.25, w, h * 0.3);
  }, { wrapS: true });
}

/**
 * Pro competition quick-dry jersey albedo (1024x512) + breathable mesh bump map (256x256).
 * UV convention (frontCenter = false): u = 0.5 is BACK center (+Z), u = 0 / 1 is FRONT center (-Z).
 */
function createJerseyTextures(T, primary, accent, shortsColor, numberText, characterId, reuseBump = false) {
  const darkPanel = primary.clone().lerp(shortsColor, 0.62);
  const deepTone = shadeColor(T, primary, 0x0b1220, 0.34);
  const lightTone = shadeColor(T, primary, 0xffffff, 0.16);
  const trimCol = accent.clone();

  const map = createCanvasTexture(T, 1024, 512, (ctx, w, h) => {
    // Base vertical athletic gradient
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, rgbStr(lightTone));
    g.addColorStop(0.28, rgbStr(primary));
    g.addColorStop(0.76, rgbStr(primary));
    g.addColorStop(1, rgbStr(deepTone));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Symmetric athletic paneling (front halves at x=0..256 & 768..1024, back at x=256..768)
    for (const flip of [1, -1]) {
      ctx.save();
      if (flip < 0) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }

      // Breathable dark mesh side ventilation gusset (underarm to hem around x=240)
      ctx.fillStyle = rgbStr(darkPanel, 0.94);
      ctx.beginPath();
      ctx.moveTo(196, 130);
      ctx.lineTo(298, 120);
      ctx.lineTo(286, h);
      ctx.lineTo(212, h);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = 'rgba(5,14,26,0.28)';
      for (let y = 164; y < h - 22; y += 8) {
        for (let x = 222 + (y % 16) / 2; x < 278; x += 8) ctx.fillRect(x, y, 3, 4);
      }

      // Crisp diagonal raglan shoulder splice (world-tour pro kit styling)
      ctx.fillStyle = rgbStr(darkPanel, 0.92);
      ctx.beginPath();
      ctx.moveTo(118, 0);
      ctx.lineTo(356, 0);
      ctx.lineTo(296, 178);
      ctx.lineTo(188, 152);
      ctx.closePath();
      ctx.fill();

      // Diagonal contrast accent piping along shoulder seam
      ctx.fillStyle = rgbStr(trimCol, 0.95);
      ctx.beginPath();
      ctx.moveTo(112, 0);
      ctx.lineTo(132, 0);
      ctx.lineTo(198, 156);
      ctx.lineTo(182, 156);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(342, 0);
      ctx.lineTo(362, 0);
      ctx.lineTo(304, 176);
      ctx.lineTo(288, 172);
      ctx.closePath();
      ctx.fill();

      // Tonal front chest diagonal speed-stripes (subtle, high-fashion athletic look)
      ctx.fillStyle = rgbStr(lightTone, 0.24);
      for (let i = 0; i < 4; i++) {
        const y0 = 128 + i * 38;
        ctx.beginPath();
        ctx.moveTo(0, y0);
        ctx.lineTo(176, y0 - 44);
        ctx.lineTo(176, y0 - 26);
        ctx.lineTo(0, y0 + 18);
        ctx.closePath();
        ctx.fill();
      }

      // Slim vertical accent side trim
      ctx.fillStyle = rgbStr(trimCol, 0.85);
      ctx.fillRect(210, 168, 7, h - 180);

      // Stitched bottom hem accent line
      ctx.fillStyle = rgbStr(trimCol, 0.65);
      ctx.fillRect(0, h - 22, w * 0.5, 5);
      ctx.restore();
    }

    // Fine breathable birdseye athletic mesh pattern across whole jersey
    ctx.fillStyle = 'rgba(0,0,0,0.085)';
    for (let y = 2; y < h; y += 6) {
      const shift = ((y / 6) % 2) * 3;
      for (let x = shift; x < w; x += 6) {
        ctx.fillRect(x, y, 2, 2);
      }
    }
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    for (let y = 5; y < h; y += 6) {
      const shift = (((y - 3) / 6) % 2) * 3;
      for (let x = shift; x < w; x += 6) {
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }

    // Subtle chest geometric tour emblem (on player's left chest, near x=80..115)
    ctx.save();
    ctx.strokeStyle = rgbStr(trimCol, 0.88);
    ctx.fillStyle = rgbStr(trimCol, 0.88);
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(86, 152);
    ctx.lineTo(104, 134);
    ctx.lineTo(118, 148);
    ctx.lineTo(100, 166);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(96, 152);
    ctx.lineTo(104, 144);
    ctx.lineTo(109, 149);
    ctx.lineTo(101, 157);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Subtle back upper yoke bar & crisp competition number centered at u = 0.5 (x = 512)
    ctx.fillStyle = rgbStr(trimCol, 0.78);
    ctx.fillRect(454, 108, 116, 6);

    const name = { xulei: 'XU LEI', lindan: 'LIN DAN', leechongwei: 'LEE CHONG WEI', liyan: 'LI YAN', huanglingsheng: 'HUANG LINGSHENG', zhangli: 'ZHANG LI' }[characterId] ?? allPlayers().find(c => c.id === characterId)?.name ?? 'KUNLUN';
    if (name) {
      ctx.textAlign = 'center';
      ctx.font = 'bold 32px Arial, sans-serif';
      ctx.fillStyle = '#f5f4eb';
      ctx.strokeStyle = rgbStr(darkPanel);
      ctx.lineWidth = 3;
      ctx.strokeText(name, 512, 94, 260);
      ctx.fillText(name, 512, 94, 260);
    }
    if (characterId) {
      // Narrow woven national colours on the opposite chest.
      const stripes = characterId === 'leechongwei'
        ? ['#143578', '#ffffff', '#cf2334'] : ['#df1828', '#ffd351', '#df1828'];
      stripes.forEach((color, i) => {
        ctx.fillStyle = color;
        ctx.fillRect(892, 136 + 9 * i, 52, 9);
      });
    }
    const numStr = String(numberText ?? '7').slice(0, 3);
    const fontSize = numStr.length >= 2 ? 190 : 226;
    ctx.font = `900 ${fontSize}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 14;
    ctx.strokeStyle = rgbStr(darkPanel, 0.92);
    ctx.strokeText(numStr, 512, 294, 240);
    ctx.fillStyle = rgbStr(trimCol, 0.98);
    ctx.fillText(numStr, 512, 294, 240);

    // Subtle dark stitched hem shadow along collar and bottom
    const collarGrad = ctx.createLinearGradient(0, 0, 0, 36);
    collarGrad.addColorStop(0, 'rgba(0,0,0,0.22)');
    collarGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = collarGrad;
    ctx.fillRect(0, 0, w, 36);
  });

  const bumpMap = reuseBump ? null : createCanvasTexture(T, 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      const off = ((y / 4) % 2) * 2;
      for (let x = off; x < w; x += 4) {
        ctx.fillStyle = '#525252';
        ctx.fillRect(x, y, 2, 2);
        ctx.fillStyle = '#a4a4a4';
        ctx.fillRect(x + 2, y + 1, 1.5, 1.5);
      }
    }
  }, { linear: true, repeat: [10, 8] });

  return { map, bumpMap };
}

function createShortsTexture(T, shortsColor, accent, primary) {
  return createCanvasTexture(T, 512, 256, (ctx, w, h) => {
    const base = shortsColor.clone();
    const dark = shadeColor(T, base, 0x05080f, 0.3);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, rgbStr(dark));
    g.addColorStop(0.18, rgbStr(base));
    g.addColorStop(1, rgbStr(shadeColor(T, base, 0x070a12, 0.16)));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Subtle woven athletic fabric texture
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);

    // Elastic waistband ribs
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, 28, w, 3);
    ctx.fillRect(0, 42, w, 2);

    // Side seam accent piping (left/right sides at u=0.25 and u=0.75)
    for (const sx of [w * 0.25, w * 0.75]) {
      ctx.fillStyle = rgbStr(primary, 0.85);
      ctx.fillRect(sx - 12, 46, 24, h - 46);
      ctx.fillStyle = rgbStr(accent);
      ctx.fillRect(sx + 14, 46, 3, h - 46);
      ctx.fillStyle = rgbStr(accent, 0.92);
      ctx.fillRect(sx - 2.5, 46, 5, h - 46);
    }

    // Bottom hem trim
    ctx.fillStyle = rgbStr(accent, 0.55);
    ctx.fillRect(0, h - 14, w, 4);
  });
}

function createTerryTexture(T, baseColor, stripeColor, reuseBump = false) {
  const map = createCanvasTexture(T, 256, 128, (ctx, w, h) => {
    ctx.fillStyle = rgbStr(baseColor);
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 3) {
      for (let x = 0; x < w; x += 3) {
        const n = hash2(x, y);
        ctx.fillStyle = n > 0.5 ? `rgba(255,255,255,${(n - 0.5) * 0.22})` : `rgba(0,0,0,${(0.5 - n) * 0.25})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
    if (stripeColor) {
      ctx.fillStyle = rgbStr(stripeColor, 0.88);
      ctx.fillRect(0, h * 0.43, w, h * 0.14);
    }
  }, { wrapS: true });
  const bumpMap = reuseBump ? null : createCanvasTexture(T, 128, 64, (ctx, w, h) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const v = Math.round(70 + hash2(x * 1.7, y * 1.7) * 120);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
  }, { linear: true, repeat: [2, 1] });
  return { map, bumpMap };
}

function createSockTexture(T, primary, accent) {
  return createCanvasTexture(T, 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#eef2f6';
    ctx.fillRect(0, 0, w, h);
    // Vertical ribbed knit texture
    for (let x = 0; x < w; x += 6) {
      ctx.fillStyle = 'rgba(20,30,45,0.08)';
      ctx.fillRect(x, 0, 2, h);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(x + 2, 0, 2, h);
    }
    // Classic pro badminton double-stripe cuff near top
    ctx.fillStyle = rgbStr(primary, 0.92);
    ctx.fillRect(0, 26, w, 16);
    ctx.fillStyle = rgbStr(shadeColor(T, primary, 0x0b1220, 0.45), 0.9);
    ctx.fillRect(0, 51, w, 12);
    // Subtle ankle compression knit band
    ctx.fillStyle = 'rgba(30,45,65,0.09)';
    ctx.fillRect(0, 170, w, 34);
  }, { wrapS: true });
}

function createShoeUpperTexture(T, primary, accent, darkColor) {
  return createCanvasTexture(T, 512, 256, (ctx, w, h) => {
    const base = primary.clone();
    const dark = shadeColor(T, darkColor, 0x0b111c, 0.28);
    const light = accent.clone();

    // Base synthetic mesh upper
    ctx.fillStyle = rgbStr(light);
    ctx.fillRect(0, 0, w, h);

    // Breathable engineered forefoot mesh pattern
    ctx.fillStyle = 'rgba(20,32,48,0.08)';
    for (let y = 0; y < h; y += 6) {
      for (let x = ((y / 6) % 2) * 3; x < w; x += 6) {
        ctx.fillRect(x, y, 2.5, 2.5);
      }
    }

    // Dynamic TPU lateral/medial stability overlays (u=0.5 is toe, u=0/1 is heel)
    for (const flip of [1, -1]) {
      ctx.save();
      if (flip < 0) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      // Heel stabilizer counter
      ctx.fillStyle = rgbStr(dark, 0.94);
      ctx.beginPath();
      ctx.moveTo(0, 26);
      ctx.lineTo(94, 48);
      ctx.lineTo(118, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      // Team color aerodynamic midfoot saddle & diagonal speed blades
      ctx.fillStyle = rgbStr(base, 0.96);
      ctx.beginPath();
      ctx.moveTo(76, 62);
      ctx.lineTo(208, 128);
      ctx.lineTo(186, h);
      ctx.lineTo(92, h);
      ctx.closePath();
      ctx.fill();

      // Sleek forward claw stripe
      ctx.fillStyle = rgbStr(dark, 0.82);
      ctx.beginPath();
      ctx.moveTo(138, 110);
      ctx.lineTo(222, 162);
      ctx.lineTo(212, 184);
      ctx.lineTo(126, 134);
      ctx.closePath();
      ctx.fill();

      // Accent speed line
      ctx.strokeStyle = rgbStr(light, 0.92);
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(86, 108);
      ctx.lineTo(192, 174);
      ctx.stroke();

      // Reinforced toe-drag bumper guard
      ctx.fillStyle = rgbStr(dark, 0.52);
      ctx.fillRect(216, h - 56, 42, 56);
      ctx.restore();
    }

    // Ankle collar dark padded lining
    ctx.fillStyle = rgbStr(dark, 0.95);
    ctx.fillRect(0, 0, w, 34);

    // Tongue & criss-cross athletic shoelaces along top-front center (x=256)
    ctx.fillStyle = rgbStr(dark, 0.88);
    ctx.fillRect(228, 18, 56, 138);
    // Cross-lacing over the instep, centred on the dorsal UV meridian.
    ctx.lineCap = 'round';
    for (let row = 0; row < 5; row++) {
      const y = 44 + row * 20;
      const width = 38 - row * 3;
      for (const sign of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(w / 2 + sign * width, y);
        ctx.lineTo(w / 2 - sign * width, y + 18);
        ctx.strokeStyle = 'rgba(12,22,38,.6)';
        ctx.lineWidth = 8;
        ctx.stroke();
        ctx.strokeStyle = '#f4f6f9';
        ctx.lineWidth = 5;
        ctx.stroke();
      }
    }
  });
}

function createGripTexture(T, gripColor) {
  const map = createCanvasTexture(T, 256, 256, (ctx, w, h) => {
    ctx.fillStyle = rgbStr(gripColor);
    ctx.fillRect(0, 0, w, h);
    // Diagonal spiral overgrip wrap seams
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 4;
    for (let i = -h; i < w + h; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + h * 0.65, h);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(i + 4, 0);
      ctx.lineTo(i + 4 + h * 0.65, h);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      ctx.lineWidth = 4;
    }
    // Micro anti-slip perforations
    ctx.fillStyle = 'rgba(0,0,0,0.14)';
    for (let y = 6; y < h; y += 12) {
      for (let x = 6; x < w; x += 12) {
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, TAU);
        ctx.fill();
      }
    }
  }, { repeat: [1, 3] });
  const bumpMap = createCanvasTexture(T, 128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#909090';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#383838';
    ctx.lineWidth = 3;
    for (let i = -h; i < w + h; i += 16) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + h * 0.65, h);
      ctx.stroke();
    }
  }, { linear: true, repeat: [1, 3] });
  return { map, bumpMap };
}

function createCarbonTexture(T) {
  return createCanvasTexture(T, 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#eeeeee';
    ctx.fillRect(0, 0, w, h);
    // Subtle diagonal 3K twill carbon weave
    for (let y = 0; y < h; y += 8) {
      for (let x = 0; x < w; x += 8) {
        const alt = ((x + y) / 8) % 2 === 0;
        ctx.fillStyle = alt ? '#ffffff' : '#b9bec5';
        ctx.fillRect(x, y, 4, 4);
        ctx.fillRect(x + 4, y + 4, 4, 4);
      }
    }
    ctx.fillStyle = '#747982';
    for (const u of [0.15, 0.18, 0.69, 0.72]) ctx.fillRect(w * u, 0, 3, h);
  }, { wrapS: true });
}

function createRacketStringTexture(T) {
  return createCanvasTexture(T, 512, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    // Ultra-subtle translucent bed tint for readability against dark arena backdrop
    ctx.fillStyle = 'rgba(236,246,255,0.08)';
    ctx.fillRect(0, 0, w, h);

    // 22 main vertical strings & 21 cross horizontal strings (crisp white multi-filament)
    const mains = 22;
    const crosses = 21;
    ctx.lineCap = 'butt';

    // Subtle dark edge shadow for string depth
    ctx.strokeStyle = 'rgba(15,24,38,0.28)';
    ctx.lineWidth = 3.2;
    for (let i = 1; i < mains; i++) {
      const x = (i / mains) * w;
      ctx.beginPath();
      ctx.moveTo(x + 1, 0);
      ctx.lineTo(x + 1, h);
      ctx.stroke();
    }
    for (let j = 1; j < crosses; j++) {
      const y = (j / crosses) * h;
      ctx.beginPath();
      ctx.moveTo(0, y + 1);
      ctx.lineTo(w, y + 1);
      ctx.stroke();
    }

    // Crisp bright white fine badminton strings
    ctx.strokeStyle = 'rgba(248,252,255,0.92)';
    ctx.lineWidth = 2.0;
    for (let i = 1; i < mains; i++) {
      const x = (i / mains) * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let j = 1; j < crosses; j++) {
      const y = (j / crosses) * h;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Print only on the strings, keeping the holes transparent.
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = 'rgba(207,48,54,.68)';
    ctx.fillRect(189, 237, 134, 38);
    ctx.fillRect(237, 189, 38, 134);
    ctx.globalCompositeOperation = 'source-over';
    // Subtle woven intersection highlights
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    for (let i = 1; i < mains; i++) {
      const x = (i / mains) * w;
      for (let j = 1; j < crosses; j++) {
        const y = (j / crosses) * h;
        ctx.fillRect(x - 1.1, y - 1.1, 2.2, 2.2);
      }
    }
  });
}

/**
 * Smooth anatomical loft geometry builder.
 * Each ring: { y, rx, rz, rzFront?, rzBack?, x?, z?, shape?(angle, sin, cos) }
 * frontCenter = false -> u=0.5 is +Z (back, ideal for jersey back number)
 * frontCenter = true  -> u=0.5 is -Z (front, ideal for realistic face & shoes)
 * Rows must be ordered bottom-to-top (increasing y) for outward normals.
 */
function sculptContour(T, rings, segments = 24, options = {}) {
  const frontCenter = Boolean(options.frontCenter);
  const positions = [];
  const uv = [];
  const index = [];
  const yMin = rings[0].y;
  const ySpan = Math.max(1e-5, rings[rings.length - 1].y - yMin);
  const stride = segments + 1;

  for (let row = 0; row < rings.length; row++) {
    const r = rings[row];
    const rx = r.rx ?? 0;
    const rzF = r.rzFront ?? r.rz ?? rx;
    const rzB = r.rzBack ?? r.rz ?? rx;
    const ox = r.x ?? 0;
    const oz = r.z ?? 0;
    const v = (r.y - yMin) / ySpan;

    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      const angle = frontCenter ? u * TAU : (u - 0.5) * TAU;
      const s = Math.sin(angle);
      const c = Math.cos(angle);
      const rz = c < 0 ? rzF : rzB;
      let px = ox + rx * s;
      let pz = oz + rz * c;
      let py = r.y;

      if (r.shape) {
        const mod = r.shape(angle, s, c);
        if (typeof mod === 'number') {
          px = ox + rx * s * mod;
          pz = oz + rz * c * mod;
        } else if (mod) {
          if (mod.dx) px += mod.dx;
          if (mod.dy) py += mod.dy;
          if (mod.dz) pz += mod.dz;
          if (mod.scale && mod.scale !== 1) {
            px = ox + (px - ox) * mod.scale;
            pz = oz + (pz - oz) * mod.scale;
          }
        }
      }

      positions.push(px, py, pz);
      uv.push(u, v);

      if (i > 0 && row > 0) {
        const k = row * stride + i;
        const j = k - stride;
        index.push(j - 1, j, k, j - 1, k, k - 1);
      }
    }
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();

  // Seamlessly weld normals across u=0 / u=1 seam and cleanly smooth pole caps.
  const n = geo.attributes.normal;
  const a = new T.Vector3();
  const b = new T.Vector3();
  for (let row = 0; row < rings.length; row++) {
    const start = row * stride;
    const ring = rings[row];
    const isPole = (ring.rx ?? 0) < 1e-4 && (ring.rz ?? ring.rzFront ?? 0) < 1e-4;
    if (isPole) {
      const ny = row === 0 ? -1 : 1;
      for (let i = 0; i <= segments; i++) n.setXYZ(start + i, 0, ny, 0);
    } else {
      a.fromBufferAttribute(n, start).add(b.fromBufferAttribute(n, start + segments));
      if (a.lengthSq() > 1e-8) a.normalize();
      n.setXYZ(start, a.x, a.y, a.z);
      n.setXYZ(start + segments, a.x, a.y, a.z);
    }
  }
  n.needsUpdate = true;
  return geo;
}

/**
 * Anatomically sculpted 7.5-head adult cranium, jawline, cheekbones, brow & nose bridge.
 * Height: y = -0.102 (chin) to +0.130 (crown) => 0.232m.
 * Width: ~0.150m, Depth: ~0.188m.
 */
function buildHeadGeometry(T) {
  const gauss = (val, center, width) => {
    const d = (val - center) / width;
    return Math.exp(-d * d);
  };

  // Sculpted front facial planes modulated smoothly onto the cranial loft.
  function faceMod(y) {
    return (angle, s, c) => {
      const front = clamp(-c); // 1 at exact front (-Z), 0 at sides/back
      let dz = 0;
      let dx = 0;

      // Subtle brow ridge protrusion (fy=0.418 -> y=0.033)
      const brow = gauss(y, 0.033, 0.014) * Math.pow(front, 2.2);
      dz -= 0.007 * brow * (0.5 + gauss(Math.abs(s), 0.35, 0.25));

      // Gentle orbital eye socket recess (fy=0.500 -> y=0.014)
      const eyeY = gauss(y, 0.014, 0.013);
      const eyeX = gauss(Math.abs(s), 0.34, 0.18) * Math.pow(front, 2.4);
      dz += 0.0060 * eyeY * eyeX;

      // Sculpted nose bridge & nasal tip (fy=0.681 -> y=-0.028)
      const noseCenter = Math.pow(front, 16) * gauss(s, 0, 0.15);
      const noseBridge = gauss(y, -0.008, 0.022) * noseCenter;
      const noseTip = gauss(y, -0.028, 0.011) * noseCenter;
      dz -= 0.012 * noseBridge + 0.014 * noseTip;

      // Subtle cheekbones (zygomatic fullness, fy=0.586 -> y=-0.006)
      const cheek = gauss(y, -0.006, 0.022) * gauss(Math.abs(s), 0.56, 0.22) * Math.pow(front, 1.1);
      dx += Math.sign(s) * 0.005 * cheek;
      dz -= 0.003 * cheek;

      // Natural lip plane fullness (fy=0.793 -> y=-0.054) & gentle chin projection
      const lips = gauss(y, -0.054, 0.011) * Math.pow(front, 7);
      const chin = gauss(y, -0.090, 0.015) * Math.pow(front, 5);
      dz -= (0.006 - 0.002 * gauss(y, -0.054, 0.002)) * lips + 0.0055 * chin;

      return { dx, dz };
    };
  }

  const rings = [
    { y: -0.102, rx: 0, rz: 0, z: -0.044 },
    { y: -0.096, rx: 0.027, rzFront: 0.036, rzBack: 0.028, z: -0.036, shape: faceMod(-0.096) },
    { y: -0.082, rx: 0.047, rzFront: 0.062, rzBack: 0.045, z: -0.022, shape: faceMod(-0.082) },
    { y: -0.062, rx: 0.060, rzFront: 0.079, rzBack: 0.062, z: -0.010, shape: faceMod(-0.062) },
    { y: -0.058, rx: 0.062, rzFront: 0.081, rzBack: 0.065, z: -0.009, shape: faceMod(-0.058) },
    { y: -0.054, rx: 0.063, rzFront: 0.083, rzBack: 0.068, z: -0.007, shape: faceMod(-0.054) },
    { y: -0.051, rx: 0.064, rzFront: 0.084, rzBack: 0.071, z: -0.006, shape: faceMod(-0.051) },
    { y: -0.038, rx: 0.068, rzFront: 0.088, rzBack: 0.078, z: -0.002, shape: faceMod(-0.038) },
    { y: -0.028, rx: 0.071, rzFront: 0.09, rzBack: 0.084, z: 0, shape: faceMod(-0.028) },
    { y: -0.014, rx: 0.073, rzFront: 0.091, rzBack: 0.091, z: 0.002, shape: faceMod(-0.014) },
    { y: -0.006, rx: 0.074, rzFront: 0.091, rzBack: 0.093, z: 0.003, shape: faceMod(-0.006) },
    { y: 0.008, rx: 0.074, rzFront: 0.090, rzBack: 0.097, z: 0.004, shape: faceMod(0.008) },
    { y: 0.014, rx: 0.075, rzFront: 0.09, rzBack: 0.098, z: 0.004, shape: faceMod(0.014) },
    { y: 0.030, rx: 0.075, rzFront: 0.091, rzBack: 0.100, z: 0.005, shape: faceMod(0.030) },
    { y: 0.056, rx: 0.075, rzFront: 0.086, rzBack: 0.098, z: 0.005 },
    { y: 0.082, rx: 0.070, rzFront: 0.078, rzBack: 0.091, z: 0.005 },
    { y: 0.105, rx: 0.057, rzFront: 0.063, rzBack: 0.075, z: 0.004 },
    { y: 0.121, rx: 0.036, rzFront: 0.040, rzBack: 0.048, z: 0.002 },
    { y: 0.130, rx: 0, rz: 0, z: 0.002 },
  ];
  return sculptContour(T, rings, 56, { frontCenter: true });
}

function buildEarGeometry(T) {
  return sculptContour(T, [
    { y: -0.025, rx: 0, rz: 0, z: 0.002 },
    { y: -0.021, rx: 0.006, rzFront: 0.009, rzBack: 0.010, z: 0.002 },
    { y: -0.008, rx: 0.008, rzFront: 0.012, rzBack: 0.014, z: 0.003 },
    { y: 0.010, rx: 0.009, rzFront: 0.013, rzBack: 0.015, z: 0.004 },
    { y: 0.023, rx: 0.006, rzFront: 0.010, rzBack: 0.011, z: 0.004 },
    { y: 0.027, rx: 0, rz: 0, z: 0.003 },
  ].map(r => ({ ...r, shape: (a, s, c) => ({
    dx: -0.004 * s ** 6 * Math.exp(-((r.y / 0.015) ** 2)),
  }) })), 16);
}

/**
 * Build realistic athletic hair ('short', 'ponytail', or 'undercut').
 * Returns { tailPivot } so ponytail gets responsive secondary motion.
 */
function buildHairSystem(T, head, hairStyle, hairMat, trimMat, accentMat) {
  const style = (hairStyle || 'short').toLowerCase();
  const group = new T.Group();
  group.name = 'Hair';
  head.add(group);

  const addMesh = (geo, mat, x = 0, y = 0, z = 0) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    group.add(m);
    return m;
  };

  // Fitted cranial hair base cap (sculpted closely to skull, receding properly above face!)
  const capShape = (frontLift, backDrop) => (angle, s, c) => {
    const front = clamp(-c);
    const side = Math.abs(s);
    // Lift hairline cleanly over forehead/temples and sweep lower down the occiput/nape
    return {
      dy: front * frontLift - clamp(c) * backDrop + (1 - Math.abs(c)) * 0.004 * (1 - side * 0.3),
    };
  };

  const isPonytail = style === 'ponytail';
  const isUndercut = style === 'undercut' || style === 'fade';
  const capRings = [
    {
      y: isPonytail ? 0.014 : 0.022,
      rx: 0.0755,
      rzFront: 0.088,
      rzBack: 0.101,
      z: 0.006,
      shape: capShape(isPonytail ? 0.052 : 0.044, isPonytail ? 0.064 : 0.086),
    },
    {
      y: 0.052,
      rx: isUndercut ? 0.077 : 0.0795,
      rzFront: 0.089,
      rzBack: 0.104,
      z: 0.006,
      shape: capShape(0.014, 0.026),
    },
    {
      y: 0.084,
      rx: isPonytail ? 0.074 : 0.078,
      rzFront: 0.084,
      rzBack: 0.097,
      z: 0.005,
    },
    {
      y: 0.112,
      rx: isPonytail ? 0.058 : 0.064,
      rzFront: 0.066,
      rzBack: 0.076,
      z: 0.003,
    },
    {
      y: 0.130,
      rx: isPonytail ? 0.034 : 0.040,
      rzFront: 0.040,
      rzBack: 0.046,
      z: 0.001,
    },
    { y: isPonytail ? 0.136 : 0.141, rx: 0, rz: 0, z: 0.001 },
  ];
  addMesh(sculptContour(T, capRings, 28, { frontCenter: true }), hairMat);

  let tailPivot = null;

  if (isPonytail) {
    // Sleek pulled-back hair tie at high occiput
    const tiePos = new T.Vector3(0, 0.072, 0.098);
    const tie = addMesh(new T.TorusGeometry(0.024, 0.007, 10, 20), accentMat, tiePos.x, tiePos.y, tiePos.z);
    tie.rotation.x = PI * 0.44;

    // Animated high athletic ponytail (multiple layered tapered locks)
    tailPivot = new T.Group();
    tailPivot.name = 'Ponytail';
    tailPivot.position.copy(tiePos);
    group.add(tailPivot);

    const makeLock = (pts, baseR, tipR, segs = 12) => {
      const curve = new T.CatmullRomCurve3(pts.map(([x, y, z]) => new T.Vector3(x, y, z)));
      const geo = new T.TubeGeometry(curve, segs, baseR, 8, false);
      const pos = geo.attributes.position;
      const v = new T.Vector3();
      const cPt = new T.Vector3();
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        curve.getPointAt(t, cPt);
        // Natural slight swell right past the tie, then sleek athletic taper to tip
        const factor = (Math.sin(t * PI * 0.78) * 0.35 + (1 - t) * 0.85) * (1 - t * (1 - tipR / baseR));
        const scale = Math.max(0.12, factor);
        for (let j = 0; j <= 8; j++) {
          const idx = i * 9 + j;
          v.fromBufferAttribute(pos, idx).sub(cPt).multiplyScalar(scale).add(cPt);
          pos.setXYZ(idx, v.x, v.y, v.z);
        }
      }
      geo.computeVertexNormals();
      const m = new T.Mesh(geo, hairMat);
      m.castShadow = true;
      tailPivot.add(m);
      return m;
    };

    // Core ponytail volume + 4 layered flowing strands
    makeLock([[0, 0, 0], [0, 0.015, 0.048], [0, -0.048, 0.095], [0, -0.145, 0.114], [0, -0.228, 0.096]], 0.029, 0.005, 14);
    makeLock([[0.009, 0.004, 0.002], [0.020, 0.010, 0.050], [0.024, -0.058, 0.092], [0.018, -0.152, 0.105], [0.010, -0.214, 0.088]], 0.017, 0.004, 12);
    makeLock([[-0.009, 0.004, 0.002], [-0.020, 0.010, 0.050], [-0.024, -0.058, 0.092], [-0.018, -0.152, 0.105], [-0.010, -0.214, 0.088]], 0.017, 0.004, 12);
    makeLock([[0, 0.010, 0.002], [0.004, 0.026, 0.054], [0.006, -0.036, 0.108], [0.004, -0.132, 0.128], [0, -0.205, 0.114]], 0.018, 0.004, 12);
    makeLock([[0, -0.008, 0.004], [-0.005, -0.018, 0.040], [-0.008, -0.090, 0.078], [-0.004, -0.175, 0.086]], 0.016, 0.004, 10);

    // Slim low-profile athletic hairband (kept under Headband name for compatibility)
    const headband = new T.Group();
    headband.name = 'Headband';
    headband.position.set(0, 0.054, 0.003);
    headband.rotation.x = -0.085;
    head.add(headband);
    const bandGeo = sculptContour(T, [
      { y: -0.006, rx: 0.0785, rzFront: 0.090, rzBack: 0.103 },
      { y: 0.006, rx: 0.0775, rzFront: 0.088, rzBack: 0.101 },
    ], 28);
    const bandMesh = new T.Mesh(bandGeo, trimMat);
    bandMesh.castShadow = true;
    headband.add(bandMesh);
  } else {
    // Realistic pro short layered athletic haircut (swept top strands + tapered nape)
    // Static locks share one indexed mesh and a single shadow submission.
    const tuftPositions = [], tuftUVs = [], tuftIndices = [];
    const makeTuft = (pts, r) => {
      const curve = new T.CatmullRomCurve3(pts.map(([x, y, z]) => new T.Vector3(x, y, z)));
      const segs = 9;
      const geo = new T.TubeGeometry(curve, segs, r, 7, false);
      const pos = geo.attributes.position;
      const v = new T.Vector3();
      const cPt = new T.Vector3();
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        curve.getPointAt(t, cPt);
        const taper = Math.sin(t * PI) * 0.72 + (1 - t) * 0.42;
        for (let j = 0; j <= 7; j++) {
          const idx = i * 8 + j;
          v.fromBufferAttribute(pos, idx).sub(cPt);
          v.y *= 0.65; // flatten slightly into natural layered hair ribbons
          v.multiplyScalar(Math.max(0.18, taper)).add(cPt);
          pos.setXYZ(idx, v.x, v.y, v.z);
        }
      }
      const offset = tuftPositions.length / 3;
      tuftPositions.push(...pos.array);
      tuftUVs.push(...geo.attributes.uv.array);
      for (const index of geo.index.array) tuftIndices.push(offset + index);
    };

    const topLift = isUndercut ? 0.011 : 0.005;
    // Layered textured swept crown & front athletic fringe
    const strands = [
      [[0.012, 0.130 + topLift, 0.032], [0.004, 0.139 + topLift, -0.022], [-0.018, 0.114 + topLift, -0.078], [-0.036, 0.078, -0.095]],
      [[-0.018, 0.128 + topLift, 0.035], [-0.026, 0.136 + topLift, -0.018], [-0.044, 0.110 + topLift, -0.072], [-0.056, 0.074, -0.086]],
      [[0.036, 0.122 + topLift, 0.024], [0.028, 0.131 + topLift, -0.028], [0.006, 0.106 + topLift, -0.082], [-0.010, 0.073, -0.097]],
      [[0.052, 0.108, 0.012], [0.048, 0.116, -0.035], [0.030, 0.096, -0.080], [0.016, 0.068, -0.092]],
      [[-0.046, 0.110, 0.014], [-0.054, 0.112, -0.030], [-0.064, 0.088, -0.066]],
      [[0.0, 0.125, 0.048], [0.0, 0.115, 0.088], [0.0, 0.068, 0.105], [0.0, 0.004, 0.094]],
      [[0.034, 0.116, 0.042], [0.046, 0.102, 0.078], [0.048, 0.054, 0.092], [0.036, 0.004, 0.080]],
      [[-0.034, 0.116, 0.042], [-0.046, 0.102, 0.078], [-0.048, 0.054, 0.092], [-0.036, 0.004, 0.080]],
    ];
    for (const pts of strands) makeTuft(pts, isUndercut ? 0.016 : 0.0185);
    makeTuft([[0.025, 0.124, -0.041], [0.017, 0.102, -0.086], [-0.004, 0.064, -0.094]], 0.007);
    makeTuft([[-0.011, 0.123, -0.046], [-0.036, 0.097, -0.084], [-0.047, 0.069, -0.082]], 0.006);
    const locks = new T.BufferGeometry();
    locks.setAttribute('position', new T.Float32BufferAttribute(tuftPositions, 3));
    locks.setAttribute('uv', new T.Float32BufferAttribute(tuftUVs, 2));
    locks.setIndex(tuftIndices);
    locks.computeVertexNormals();
    addMesh(locks, hairMat);

    // Subtle sleek low-profile knit sweatband (kept thin & realistic, never chunky)
    const headband = new T.Group();
    headband.name = 'Headband';
    headband.position.set(0, 0.058, 0.004);
    headband.rotation.x = isUndercut ? -0.055 : -0.085;
    headband.scale.y = isUndercut ? 0.72 : 0.94;
    head.add(headband);
    const bandGeo = sculptContour(T, [
      { y: -0.012, rx: 0.079, rzFront: 0.091, rzBack: 0.104 },
      { y: 0.0, rx: 0.080, rzFront: 0.092, rzBack: 0.105 },
      { y: 0.012, rx: 0.0785, rzFront: 0.090, rzBack: 0.103 },
    ], 28);
    const hbMain = new T.Mesh(bandGeo, trimMat);
    hbMain.castShadow = true;
    headband.add(hbMain);
    const hbStripe = new T.Mesh(sculptContour(T, [
      { y: -0.0025, rx: 0.0808, rzFront: 0.0928, rzBack: 0.1058 },
      { y: 0.0025, rx: 0.0808, rzFront: 0.0928, rzBack: 0.1058 },
    ], 28), accentMat);
    headband.add(hbStripe);
  }

  return { tailPivot };
}

/**
 * Sculpted anatomical hand:
 * - gripping = true: palm & 4 curled segmented fingers + opposable thumb wrapping the racket handle.
 * - gripping = false: relaxed semi-open athletic balance hand.
 */
function buildHandGroup(T, skinMat, sideSign, gripping) {
  const hand = new T.Group();
  hand.name = gripping ? 'GripHand' : 'BalanceHand';

  const fingerGeo = new T.CapsuleGeometry(0.0072, 0.022, 4, 8);
  const tipGeo = new T.CapsuleGeometry(0.0062, 0.018, 4, 8);
  const thumbGeo = new T.CapsuleGeometry(0.0085, 0.020, 4, 8);

  if (gripping) {
    // Oriented in racket local space: grip handle runs along +Y around y = 0..0.06
    // Palm rests along the -Z / side of the handle, fingers curl around handle cleanly.
    const palmGeo = sculptContour(T, [
      { y: -0.036, rx: 0.024, rz: 0.014, z: 0.008 },
      { y: -0.012, rx: 0.033, rz: 0.015, z: 0.014 },
      { y: 0.022, rx: 0.035, rz: 0.014, z: 0.015 },
      { y: 0.044, rx: 0.031, rz: 0.012, z: 0.012 },
      { y: 0.050, rx: 0, rz: 0, z: 0.008 },
    ], 14);
    const palm = new T.Mesh(palmGeo, skinMat);
    palm.castShadow = true;
    hand.add(palm);

    // 4 curled fingers wrapping across the handle
    const fingerYs = [0.036, 0.018, 0.0, -0.017];
    const fingerScales = [0.95, 1.03, 0.98, 0.84];
    for (let i = 0; i < 4; i++) {
      const f = new T.Group();
      f.position.set(sideSign * 0.018, fingerYs[i], 0.006);
      const prox = new T.Mesh(fingerGeo, skinMat);
      prox.position.set(0, 0, -0.012);
      prox.rotation.set(PI * 0.5, 0, sideSign * 0.22);
      prox.scale.setScalar(fingerScales[i]);
      prox.castShadow = true;
      f.add(prox);

      const dist = new T.Mesh(tipGeo, skinMat);
      dist.position.set(-sideSign * 0.016, -0.003, -0.018);
      dist.rotation.set(PI * 0.12, 0, PI * 0.48 * sideSign);
      dist.scale.setScalar(fingerScales[i]);
      dist.castShadow = true;
      f.add(dist);
      hand.add(f);
    }

    // Opposable thumb wrapping diagonally upward on the front bevel (forehand V-grip)
    const thumb = new T.Mesh(thumbGeo, skinMat);
    thumb.position.set(-sideSign * 0.018, 0.022, -0.010);
    thumb.rotation.set(0.32, 0, -sideSign * 0.62);
    thumb.castShadow = true;
    hand.add(thumb);
    const thumbTip = new T.Mesh(tipGeo, skinMat);
    thumbTip.position.set(-sideSign * 0.004, 0.044, -0.016);
    thumbTip.rotation.set(0.45, 0, -sideSign * 1.05);
    thumbTip.castShadow = true;
    hand.add(thumbTip);
  } else {
    // Open athletic balance hand extending along -Y from wrist
    const palmGeo = sculptContour(T, [
      { y: -0.086, rx: 0, rz: 0 },
      { y: -0.080, rx: 0.032, rz: 0.012 },
      { y: -0.046, rx: 0.035, rz: 0.014 },
      { y: -0.012, rx: 0.028, rz: 0.015 },
      { y: 0.006, rx: 0.023, rz: 0.016 },
    ], 14);
    const palm = new T.Mesh(palmGeo, skinMat);
    palm.castShadow = true;
    hand.add(palm);

    const offsets = [-0.024, -0.008, 0.008, 0.023];
    const lengths = [0.92, 1.04, 0.98, 0.80];
    for (let i = 0; i < 4; i++) {
      const f = new T.Group();
      f.position.set(offsets[i] * sideSign, -0.078, 0);
      f.rotation.x = 0.28 + i * 0.05;
      const prox = new T.Mesh(fingerGeo, skinMat);
      prox.position.y = -0.016 * lengths[i];
      prox.scale.set(0.92, lengths[i], 0.92);
      prox.castShadow = true;
      f.add(prox);
      const dist = new T.Mesh(tipGeo, skinMat);
      dist.position.set(0, -0.036 * lengths[i], 0.006);
      dist.rotation.x = 0.42;
      dist.scale.set(0.88, lengths[i], 0.88);
      dist.castShadow = true;
      f.add(dist);
      hand.add(f);
    }

    const thumb = new T.Mesh(thumbGeo, skinMat);
    thumb.position.set(-sideSign * 0.034, -0.044, -0.008);
    thumb.rotation.set(-0.22, 0, -sideSign * 0.56);
    thumb.castShadow = true;
    hand.add(thumb);
  }

  return hand;
}

/**
 * Authentic BWF Isometric carbon badminton racket head + fine crossed white string bed.
 * Centered at y = 0, spans y in [-0.122, +0.122], x in [-0.099, +0.099].
 */
function buildIsometricHead(T, frameMat, stringMat, accentMat) {
  const head = new T.Group();
  head.name = 'RacketHead';

  // Superellipse-blended isometric badminton head curve (slightly squared upper shoulders, sleek tapered throat)
  const pts3 = [];
  const pts2 = [];
  const samples = 44;
  const rx = 0.099;
  const ry = 0.122;
  for (let i = 0; i < samples; i++) {
    const theta = (i / samples) * TAU;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    // Isometric top-shoulder squareness + tapered throat bottom
    const upper = clamp(s);
    const lower = clamp(-s);
    const iso = 1 + 0.085 * upper * (1 - Math.abs(c) * 0.35) - 0.11 * lower * lower;
    const x = rx * c * iso;
    const y = ry * s * (1 + 0.025 * upper * c * c);
    pts3.push(new T.Vector3(x, y, 0));
    pts2.push(new T.Vector2(x * 0.96, y * 0.96));
  }

  const curve = new T.CatmullRomCurve3(pts3, true, 'centripetal');
  // Aerodynamic slim graphite frame cross-section
  const tubeGeo = new T.TubeGeometry(curve, 56, 0.0058, 8, true);
  // Subtle aerodynamic flattening (thicker front-to-back along Z than radial width)
  tubeGeo.scale(1, 1, 1.25);
  const frameMesh = new T.Mesh(tubeGeo, frameMat);
  frameMesh.castShadow = true;
  head.add(frameMesh);

  // Subtle metallic/accent frame graphics at 3 & 9 o'clock + top crown
  for (const center of [0, PI, PI / 2]) {
    const patchPts = [];
    for (let k = -3; k <= 3; k++) {
      patchPts.push(curve.getPoint((center / TAU + k * 0.018 + 1) % 1));
    }
    const pCurve = new T.CatmullRomCurve3(patchPts);
    const pGeo = new T.TubeGeometry(pCurve, 10, 0.0064, 6, false);
    pGeo.scale(1, 1, 1.28);
    head.add(new T.Mesh(pGeo, accentMat));
  }

  // Radial string guides seated in the inner edge of the hoop.
  const guides = new T.InstancedMesh(new T.CylinderGeometry(0.0016, 0.002, 0.004, 6), accentMat, samples);
  const guide = new T.Object3D();
  pts3.forEach((point, i) => {
    guide.position.copy(point).addScaledVector(point.clone().normalize(), -0.006);
    guide.rotation.z = Math.atan2(point.y, point.x) - PI / 2;
    guide.updateMatrix();
    guides.setMatrixAt(i, guide.matrix);
  });
  head.add(guides);

  // Isometric shaped string bed with normalized planar UVs so string grid stays perfectly orthogonal
  const shape = new T.Shape(pts2);
  const stringGeo = new T.ShapeGeometry(shape, 1);
  const pos = stringGeo.attributes.position;
  const uv = stringGeo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    uv.setXY(i, (px / (rx * 2)) + 0.5, (py / (ry * 2)) + 0.5);
  }
  uv.needsUpdate = true;
  const strings = new T.Mesh(stringGeo, stringMat);
  strings.name = 'RacketStrings';
  head.add(strings);

  return head;
}

function makeGround(T, group, primary, near = true) {
  const map = createCanvasTexture(T, 128, 128, ctx => {
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    g.addColorStop(0, '#071421');
    g.addColorStop(0.52, 'rgba(4,12,22,.52)');
    g.addColorStop(1, 'rgba(4,12,22,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  });
  function flat(name, geometry, color, y, alphaMap = null) {
    const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({
      color, map: alphaMap, transparent: true, depthWrite: false,
    }));
    mesh.name = name;
    mesh.rotation.x = -PI / 2;
    mesh.position.y = y;
    group.add(mesh);
    return mesh;
  }
  const circle = new T.CircleGeometry(1, 40);
  const shadow = flat('ContactShadow', circle, map ? 0xffffff : 0x081322, 0.006, map);
  const contacts = [-1, 1].map(() => flat('FootShadow', circle, 0x091322, 0.007, map));

  // v1.7 Ground Semi-Transparent Arc Stamina Ring (y = 0.015, crisp SDF shader, Node-safe).
  // Oriented toward camera for both near & far players, outside the shoe footprint (r ~ 0.468..0.542m).
  const arcHalf = (128 * PI) / 180; // 256-degree open athletic horseshoe arc
  const centerAngle = near ? -PI / 2 : PI / 2;
  const staminaUniforms = {
    uStamina: { value: 1.0 },
    uColor: { value: new T.Color(0x1ee68a) },
    uTime: { value: 0.0 },
    uLowAlert: { value: 0.0 },
    uAirborne: { value: 0.0 },
    uCenterAngle: { value: centerAngle },
    uArcHalf: { value: arcHalf },
  };
  const staminaMat = new T.ShaderMaterial({
    uniforms: staminaUniforms,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec2 vPos;
      void main() {
        vPos = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uStamina;
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uLowAlert;
      uniform float uAirborne;
      uniform float uCenterAngle;
      uniform float uArcHalf;
      varying vec2 vPos;

      const float PI_VAL = 3.14159265;
      const float TAU_VAL = 6.28318530;

      float arcSdf(vec2 p, float dAng, float a0, float a1, float midR, float halfW) {
        if (a1 <= a0) return 1.0;
        float clamped = clamp(dAng, a0, a1);
        float absAng = uCenterAngle + clamped;
        vec2 closest = vec2(cos(absAng), sin(absAng)) * midR;
        return length(p - closest) - halfW;
      }

      void main() {
        float r = length(vPos);
        if (r < 0.36 || r > 0.69) discard;

        float rawAngle = atan(vPos.y, vPos.x);
        float dAng = mod(rawAngle - uCenterAngle + PI_VAL, TAU_VAL) - PI_VAL;
        float arcSpan = uArcHalf * 2.0;
        float aa = 0.0052;
        float midR = 0.506;
        float trackHalfW = 0.036;
        float fillHalfW = 0.032;

        // Translucent dark smoky-glass backing track with rounded caps
        float dTrack = arcSdf(vPos, dAng, -uArcHalf, uArcHalf, midR, trackHalfW);
        float trackMask = 1.0 - smoothstep(-aa, aa, dTrack);
        float trackRim = smoothstep(-0.011, -0.003, dTrack) * (1.0 - smoothstep(-0.001, aa * 1.1, dTrack));

        // Active stamina progress arc (sweeps left-to-right smoothly)
        float s = clamp(uStamina, 0.0, 1.0);
        float aStart = -uArcHalf;
        float aEnd = aStart + arcSpan * s;
        float fillVis = smoothstep(0.002, 0.024, s);
        float dFill = arcSdf(vPos, dAng, aStart, aEnd, midR, fillHalfW);
        float fillMask = (1.0 - smoothstep(-aa, aa, dFill)) * fillVis;

        // Subtle threshold tick notches at 28% and 55% on the backing groove
        float uProg = clamp((dAng - aStart) / arcSpan, 0.0, 1.0);
        float tick28 = 1.0 - smoothstep(0.004, 0.011, abs(uProg - 0.28));
        float tick55 = 1.0 - smoothstep(0.004, 0.011, abs(uProg - 0.55));
        float ticks = max(tick28, tick55) * trackMask * 0.34;

        // Radial luminous center highlight & subtle leading-edge tip gleam
        float radialCore = 1.0 - smoothstep(0.0, fillHalfW * 0.92, abs(r - midR));
        float tipDist = abs(dAng - aEnd);
        float tipGleam = (1.0 - smoothstep(0.0, 0.16, tipDist)) * fillMask * smoothstep(0.04, 0.14, s);

        // Low-stamina (<28%) crimson pulsing warning glow & subtle outer pulse ripple
        float pulse = 0.5 + 0.5 * sin(uTime * 11.5);
        float alertGlow = uLowAlert * (0.45 + 0.55 * pulse);
        float outerHalo = exp(-max(0.0, dTrack) * 26.0) * smoothstep(0.12, 0.0, max(0.0, dTrack)) * alertGlow * 0.52;
        float rippleR = midR + 0.036 + fract(uTime * 1.45) * 0.125;
        float rippleBand = (1.0 - smoothstep(0.0, 0.022, abs(r - rippleR)))
          * (1.0 - fract(uTime * 1.45))
          * smoothstep(uArcHalf + 0.18, uArcHalf - 0.06, abs(dAng))
          * uLowAlert * 0.48;

        // Compose translucent layers cleanly (linear working space -> sRGB via colorspace_fragment)
        vec3 trackCol = vec3(0.008, 0.020, 0.038);
        vec3 rimCol = mix(vec3(0.58, 0.82, 0.92), vec3(1.0, 0.12, 0.14), alertGlow * 0.85);
        float airFade = 1.0 - 0.24 * uAirborne;

        vec3 col = trackCol * (1.0 - ticks * 0.5);
        float alpha = trackMask * (0.34 - ticks * 0.10) * airFade;

        // Delicate track outline highlight
        float rimAlpha = trackRim * (0.20 + 0.18 * alertGlow) * airFade;
        col = mix(col, rimCol, clamp(rimAlpha * 2.2, 0.0, 1.0));
        alpha = max(alpha, rimAlpha);

        // Active colored stamina bar (semi-transparent, rich luminous core)
        vec3 fillCol = mix(uColor, vec3(1.0, 0.95, 0.86), 0.22 * radialCore + 0.30 * tipGleam + 0.18 * alertGlow);
        float fillAlpha = fillMask * (0.68 + 0.12 * radialCore + 0.14 * alertGlow) * airFade;
        col = mix(col, fillCol, clamp(fillMask, 0.0, 1.0));
        alpha = max(alpha, fillAlpha);

        // Add crimson low-stamina warning halo & pulse ripple outside track
        float warnAdd = (outerHalo + rippleBand) * airFade;
        if (warnAdd > 0.001) {
          vec3 warnCol = vec3(1.0, 0.06, 0.09);
          col = mix(col, warnCol, clamp(warnAdd / max(alpha + warnAdd, 0.001), 0.0, 1.0));
          alpha = clamp(alpha + warnAdd, 0.0, 0.94);
        }

        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
  });

  const ring = new T.Mesh(new T.PlaneGeometry(1.42, 1.42), staminaMat);
  ring.name = 'Stamina';
  ring.rotation.x = -PI / 2;
  ring.position.y = 0.015;
  ring.renderOrder = 2;
  group.add(ring);

  const lowCol = new T.Color(0xff3848);  // < 28% crimson warning
  const midCol = new T.Color(0xf7b928);  // 28% ~ 55% warm amber
  const highCol = new T.Color(0x1ee68a); // > 55% crisp emerald green

  return (stamina, airborne, pelvis, legs, time = 0, diveAmt = 0) => {
    const s = clamp(stamina);
    staminaUniforms.uStamina.value = s;
    staminaUniforms.uTime.value = time;
    staminaUniforms.uAirborne.value = airborne;
    // Smooth color transitions anchored at 28% and 55%: emerald (>55%) -> amber (28%~55%) -> crimson (<28%)
    staminaUniforms.uColor.value
      .copy(lowCol)
      .lerp(midCol, smooth(0.24, 0.32, s))
      .lerp(highCol, smooth(0.51, 0.59, s));
    staminaUniforms.uLowAlert.value = s < 0.28 ? mix(0.42, 1.0, smooth(0.28, 0.08, s)) : 0.0;

    // Anchor subtly beneath torso during dives/lunges while staying grounded at y = 0.015
    ring.position.x = pelvis.position.x * 0.45;
    ring.position.z = pelvis.position.z * 0.45;

    const scale = 1 - 0.36 * airborne;
    const diveStretch = 1 + 0.42 * diveAmt;
    shadow.scale.set(0.58 * scale * (1 + 0.18 * diveAmt), 0.38 * scale * diveStretch, 1);
    shadow.position.x = pelvis.position.x * (0.65 + 0.18 * diveAmt);
    shadow.position.z = pelvis.position.z * (0.65 + 0.18 * diveAmt);
    shadow.material.opacity = (map ? 0.58 : 0.20) * (1 - 0.70 * airborne);
    for (let i = 0; i < 2; i++) {
      const foot = legs[i].target;
      const contact = contacts[i];
      contact.position.x = foot.x;
      contact.position.z = foot.z - 0.055;
      contact.scale.set(0.115, 0.20, 1);
      contact.material.opacity = (map ? 0.78 : 0.28) * (1 - smooth(0.08, 0.26, foot.y));
    }
  };
}

/**
 * v1.7 Full-Energy Golden Heatwave Airflow Aura & Ascending Micro-Spark Particles.
 * Smoothly activates when energy is full (100% / >= 1) and fades out cleanly otherwise.
 * Pure procedural shaders & BufferGeometry — 100% Node-safe without DOM/Canvas.
 */
function makeEnergyAura(T, group) {
  const auraGroup = new T.Group();
  auraGroup.name = 'EnergyAura';
  auraGroup.visible = false;
  group.add(auraGroup);

  const shared = {
    uTime: { value: 0.0 },
    uAlpha: { value: 0.0 },
  };

  // 1. Ground golden heatwave ripple ring (y = 0.017, frames outer edge without covering shoes)
  const groundMat = new T.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uAlpha: shared.uAlpha,
    },
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec2 vPos;
      void main() {
        vPos = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uAlpha;
      varying vec2 vPos;

      void main() {
        float r = length(vPos);
        if (r < 0.28 || r > 0.78) discard;

        float ang = atan(vPos.y, vPos.x);
        float swirl1 = 0.5 + 0.5 * sin(ang * 4.0 - uTime * 3.4 + r * 9.0);
        float swirl2 = 0.5 + 0.5 * sin(ang * 7.0 + uTime * 2.2 - r * 14.0);
        float baseBand = smoothstep(0.32, 0.46, r) * (1.0 - smoothstep(0.56, 0.76, r));

        // Dual expanding subtle golden thermal waves
        float p1 = fract(uTime * 0.78);
        float p2 = fract(uTime * 0.78 + 0.5);
        float w1 = (1.0 - smoothstep(0.0, 0.055, abs(r - (0.38 + p1 * 0.36)))) * (1.0 - p1);
        float w2 = (1.0 - smoothstep(0.0, 0.055, abs(r - (0.38 + p2 * 0.36)))) * (1.0 - p2);

        float intensity = baseBand * (0.20 + 0.26 * swirl1 * swirl2) + (w1 + w2) * 0.36;
        vec3 col = mix(vec3(1.0, 0.68, 0.14), vec3(1.0, 0.94, 0.62), clamp(swirl1 * 0.55 + (w1 + w2) * 0.5, 0.0, 1.0));
        float a = clamp(intensity * uAlpha * 0.78, 0.0, 0.85);
        if (a < 0.004) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const groundWave = new T.Mesh(new T.PlaneGeometry(1.58, 1.58), groundMat);
  groundWave.name = 'EnergyGroundWave';
  groundWave.rotation.x = -PI / 2;
  groundWave.position.y = 0.017;
  groundWave.renderOrder = 2;
  auraGroup.add(groundWave);

  // 2. Body rising heatwave airflow vortex shell (silhouette Fresnel rim bias keeps athlete crisp)
  const bodyAura = new T.Group();
  bodyAura.name = 'EnergyBodyAura';
  auraGroup.add(bodyAura);

  const shellMat = new T.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uAlpha: shared.uAlpha,
    },
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      uniform float uTime;
      void main() {
        vUv = uv;
        vec3 p = position;
        // Subtle organic heat-shimmer radial undulation as airflow rises
        float ang = uv.x * 6.2831853;
        float wave = sin(uv.y * 10.0 - uTime * 5.2 + ang * 2.0) * 0.022
                   + cos(uv.y * 15.0 - uTime * 7.4 - ang * 3.0) * 0.012;
        p.xz += normalize(p.xz + vec2(1e-5)) * wave * smoothstep(0.0, 0.25, uv.y);
        vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uAlpha;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        float y = vUv.y;
        float ang = vUv.x * 6.2831853;
        // Counter-spiraling upward heatwave airflow streams
        float s1 = sin(ang * 3.0 - y * 9.5 + uTime * 4.4);
        float s2 = sin(ang * 5.0 + y * 13.0 - uTime * 6.2);
        float s3 = cos(ang * 2.0 - y * 6.0 + uTime * 3.1);
        float ribbons = pow(clamp(0.5 + 0.5 * (s1 * 0.52 + s2 * 0.30 + s3 * 0.18), 0.0, 1.0), 2.3);

        // Edge/silhouette Fresnel glow so athlete center remains crisp
        float ndv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float rim = pow(clamp(1.0 - ndv, 0.0, 1.0), 1.35);

        float vFade = smoothstep(0.0, 0.16, y) * (1.0 - smoothstep(0.48, 1.0, y));
        float intensity = vFade * (0.20 + 0.80 * rim) * (0.18 + 0.82 * ribbons);

        vec3 col = mix(vec3(1.0, 0.62, 0.10), vec3(1.0, 0.94, 0.64), clamp(ribbons * 0.72 + y * 0.25, 0.0, 1.0));
        float a = clamp(intensity * uAlpha * 0.52, 0.0, 0.62);
        if (a < 0.004) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const shellGeo = new T.CylinderGeometry(0.46, 0.36, 1.62, 40, 18, true);
  const shellMesh = new T.Mesh(shellGeo, shellMat);
  shellMesh.name = 'EnergyHeatShell';
  shellMesh.position.y = 0.86;
  shellMesh.renderOrder = 3;
  bodyAura.add(shellMesh);

  // 3. Dual rising slender golden airflow rings cycling smoothly bottom-to-top
  const risingRingGeo = new T.TorusGeometry(0.42, 0.009, 8, 48);
  const risingRings = [0, 1].map((idx) => {
    const mat = new T.MeshBasicMaterial({
      color: idx === 0 ? 0xfcd34d : 0xfbbf24,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: T.AdditiveBlending,
      toneMapped: false,
    });
    const m = new T.Mesh(risingRingGeo, mat);
    m.name = idx === 0 ? 'EnergyRisingRingA' : 'EnergyRisingRingB';
    m.rotation.x = PI / 2;
    m.renderOrder = 3;
    bodyAura.add(m);
    return m;
  });

  // 4. 36 ascending golden micro-spark particles (GPU-animated Points shader, zero per-frame JS loops)
  const sparkCount = 36;
  const sparkPositions = new Float32Array(sparkCount * 3);
  const sparkPhase = new Float32Array(sparkCount);
  const sparkSpeed = new Float32Array(sparkCount);
  const sparkRadius = new Float32Array(sparkCount);
  const sparkSize = new Float32Array(sparkCount);
  const sparkMix = new Float32Array(sparkCount);
  for (let i = 0; i < sparkCount; i++) {
    const h1 = hash2(i * 3.17, 1.37);
    const h2 = hash2(i * 7.53, 4.91);
    const h3 = hash2(i * 11.21, 8.63);
    sparkPositions[i * 3] = 0;
    sparkPositions[i * 3 + 1] = 0;
    sparkPositions[i * 3 + 2] = 0;
    sparkPhase[i] = (i / sparkCount) + h1 * 0.14;
    sparkSpeed[i] = 0.42 + h2 * 0.44;
    sparkRadius[i] = 0.30 + h3 * 0.30;
    sparkSize[i] = 4.5 + h1 * 6.0;
    sparkMix[i] = h2;
  }
  const sparkGeo = new T.BufferGeometry();
  sparkGeo.setAttribute('position', new T.BufferAttribute(sparkPositions, 3));
  sparkGeo.setAttribute('aPhase', new T.BufferAttribute(sparkPhase, 1));
  sparkGeo.setAttribute('aSpeed', new T.BufferAttribute(sparkSpeed, 1));
  sparkGeo.setAttribute('aRadius', new T.BufferAttribute(sparkRadius, 1));
  sparkGeo.setAttribute('aSize', new T.BufferAttribute(sparkSize, 1));
  sparkGeo.setAttribute('aColorMix', new T.BufferAttribute(sparkMix, 1));

  const sparkMat = new T.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uAlpha: shared.uAlpha,
    },
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    toneMapped: false,
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSpeed;
      attribute float aRadius;
      attribute float aSize;
      attribute float aColorMix;
      uniform float uTime;
      uniform float uAlpha;
      varying float vLife;
      varying float vMix;
      void main() {
        float life = fract(aPhase + uTime * aSpeed);
        vLife = life;
        vMix = aColorMix;
        float theta = aPhase * 25.1327 + life * 4.4 + uTime * 0.9;
        float rad = aRadius * (0.92 + 0.24 * sin(life * 3.14159)) + 0.04 * sin(uTime * 3.5 + aPhase * 12.0);
        vec3 pos = vec3(
          cos(theta) * rad,
          0.08 + life * 1.82,
          sin(theta) * rad
        );
        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        float pulse = 0.72 + 0.28 * sin(uTime * 9.0 + aPhase * 31.4);
        float env = smoothstep(0.0, 0.16, life) * (1.0 - smoothstep(0.68, 1.0, life));
        gl_PointSize = clamp((aSize * (18.0 / max(1.0, -mvPos.z))) * pulse * env * (0.4 + 0.6 * uAlpha), 1.5, 22.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha;
      varying float vLife;
      varying float vMix;
      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float d = length(c);
        if (d > 0.5) discard;
        float core = smoothstep(0.24, 0.0, d);
        float halo = pow(clamp(1.0 - d * 2.0, 0.0, 1.0), 1.9);
        float env = smoothstep(0.0, 0.16, vLife) * (1.0 - smoothstep(0.68, 1.0, vLife));
        vec3 warm = mix(vec3(1.0, 0.74, 0.18), vec3(1.0, 0.95, 0.68), vMix);
        vec3 col = mix(warm, vec3(1.0, 0.99, 0.92), core * 0.75);
        float a = clamp((halo * 0.75 + core * 0.45) * env * uAlpha, 0.0, 0.95);
        if (a < 0.004) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const sparks = new T.Points(sparkGeo, sparkMat);
  sparks.name = 'EnergySparks';
  sparks.frustumCulled = false;
  sparks.renderOrder = 4;
  bodyAura.add(sparks);

  let auraAlpha = 0;

  return (dt, energyFull, time, pelvis, airborne) => {
    const target = energyFull ? 1 : 0;
    const rate = target > auraAlpha ? 5.8 : 4.2;
    const alphaStep = dt > 0 ? 1 - Math.exp(-dt * rate) : 0;
    auraAlpha = dt > 0 ? mix(auraAlpha, target, alphaStep) : target;
    if (auraAlpha < 0.003 && target === 0) auraAlpha = 0;

    auraGroup.visible = auraAlpha > 0.003;
    if (!auraGroup.visible) return;

    shared.uTime.value = time;
    shared.uAlpha.value = auraAlpha;

    // Ground wave stays flush on floor tracking pelvis horizontally
    groundWave.position.x = pelvis.position.x * 0.55;
    groundWave.position.z = pelvis.position.z * 0.55;
    groundWave.scale.setScalar(1 - 0.14 * airborne);

    // Body vortex & micro-sparks follow athlete seamlessly even during jump smashes
    bodyAura.position.set(
      pelvis.position.x * 0.75,
      Math.max(0, pelvis.position.y - 0.896) * 0.88,
      pelvis.position.z * 0.75
    );

    // Animate dual rising golden airflow rings
    for (let i = 0; i < risingRings.length; i++) {
      const m = risingRings[i];
      const cycle = (time * 0.82 + i * 0.5) % 1;
      const env = smooth(0.0, 0.18, cycle) * (1 - smooth(0.62, 1.0, cycle));
      const radScale = 0.86 + cycle * 0.34 + 0.04 * Math.sin(time * 5.0 + i * 2.1);
      m.position.y = 0.10 + cycle * 1.50;
      m.scale.set(radScale, radScale, 1);
      m.rotation.z = time * (i === 0 ? 1.8 : -1.5);
      m.material.opacity = env * auraAlpha * 0.44;
    }
  };
}

// Store recent racket sweeps in court coordinates so running doesn't drag old light along.
function makeTrail(T, group, racket) {
  const capacity = 26;
  const lifetime = 0.16;
  // Aligned precisely with the realistic carbon racket shaft-to-tip span (y = 0.26 .. 0.63).
  const radii = [0.26, 0.42, 0.52, 0.59, 0.635];
  const alpha = [0, 0.28, 0.58, 1.0, 0];
  const offsets = [-0.105, -0.052, 0, 0.052, 0.105];
  const glow = [0, 0.42, 0.66, 0.42, 0];
  const width = radii.length + offsets.length;
  const geo = new T.BufferGeometry();
  const positions = new T.BufferAttribute(new Float32Array(capacity * width * 3), 3);
  const colors = new T.BufferAttribute(new Float32Array(capacity * width * 4), 4);
  geo.setAttribute('position', positions.setUsage(T.DynamicDrawUsage));
  geo.setAttribute('color', colors.setUsage(T.DynamicDrawUsage));
  const index = [];
  for (let row = 1; row < capacity; row++) {
    for (let col = 1; col < width; col++) {
      if (col === radii.length) continue;
      const k = row * width + col;
      index.push(k - width - 1, k - width, k, k - width - 1, k, k - 1);
    }
  }
  geo.setIndex(index);
  const mat = new T.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    toneMapped: false,
  });
  mat.forceSinglePass = true;
  const trail = new T.Mesh(geo, mat);
  trail.name = 'SwingTrail';
  trail.visible = false;
  trail.frustumCulled = false;
  trail.renderOrder = 3;
  group.add(trail);

  const history = Array.from({ length: capacity }, () => ({
    base: new T.Vector3(),
    axis: new T.Vector3(),
    across: new T.Vector3(),
    time: 0,
    strength: 0,
  }));
  const inner = new T.Color();
  const edge = new T.Color();
  const color = new T.Color();
  const inverse = new T.Matrix4();
  const point = new T.Vector3();
  let count = 0;
  let head = 0;

  function reset(quality, style) {
    count = 0;
    trail.visible = false;
    if (style === 'burst' || quality === 'burst') {
      inner.setHex(0xff6b00);
      edge.setHex(0xfff7a8);
    } else if (style === 'dive_save' || style === true) {
      inner.setHex(0x8b5cf6);
      edge.setHex(0x38f9ff);
    } else if (style === 'net_kill') {
      inner.setHex(0x06b6d4);
      edge.setHex(0xe0fcff);
    } else if (quality === 'perfect') {
      inner.setHex(0xff9b12);
      edge.setHex(0xfff078);
    } else if (style === 'jump_smash') {
      inner.setHex(0xff4a0e);
      edge.setHex(0xffba38);
    } else {
      inner.setHex(0x6bb8ff);
      edge.setHex(0xe4f7ff);
    }
  }

  function sample(time, strength) {
    while (count && time - history[(head + capacity - count + 1) % capacity].time >= lifetime) {
      count--;
    }
    if (strength > 0) {
      racket.updateWorldMatrix(true, false);
      head = (head + 1) % capacity;
      const p = history[head];
      p.base.setFromMatrixPosition(racket.matrixWorld);
      p.axis.setFromMatrixColumn(racket.matrixWorld, 1);
      p.across.setFromMatrixColumn(racket.matrixWorld, 0);
      p.time = time;
      p.strength = strength;
      count = Math.min(count + 1, capacity);
    }
  }

  function draw(time) {
    trail.visible = count >= 2;
    if (!trail.visible) return;
    group.updateWorldMatrix(true, false);
    inverse.copy(group.matrixWorld).invert();
    for (let row = 0; row < count; row++) {
      const p = history[(head + capacity - row) % capacity];
      const fade = p.strength * (1 - smooth(0, lifetime, time - p.time));
      for (let j = 0; j < radii.length; j++) {
        const k = row * width + j;
        point.copy(p.base).addScaledVector(p.axis, radii[j]).applyMatrix4(inverse);
        positions.setXYZ(k, point.x, point.y, point.z);
        color.copy(inner).lerp(edge, clamp(j / (radii.length - 2)));
        colors.setXYZW(k, color.r, color.g, color.b, Math.min(1, alpha[j] * fade));
      }
      for (let j = 0; j < offsets.length; j++) {
        const k = row * width + radii.length + j;
        point.copy(p.base).addScaledVector(p.axis, 0.50).addScaledVector(p.across, offsets[j]);
        point.applyMatrix4(inverse);
        positions.setXYZ(k, point.x, point.y, point.z);
        color.copy(inner).lerp(edge, j / (offsets.length - 1));
        colors.setXYZW(k, color.r, color.g, color.b, Math.min(1, glow[j] * fade));
      }
    }
    geo.setDrawRange(0, (count - 1) * (width - 2) * 6);
    positions.needsUpdate = colors.needsUpdate = true;
  }

  return { reset, sample, draw };
}

/**
 * v1.7 Realistic 7.5-Head Adult Pro Badminton Athlete
 * Signature Jump Smash, Net Kill, Horizontal Dive Save & Blade Burst + Ground Stamina Arc & Full-Energy Aura.
 * Local -Z faces the net and +X is the player's anatomical right.
 *
 * @param {object} THREE
 * @param {object} options - { side, primaryColor, accentColor, characterId?, skinTone?, hairStyle?, number?, handedness?, palette? }
 * @returns {{ group, triggerSwing(shotType, quality, poseHint, strokeHand), setAppearance(options), update(dt, playerState) }}
 */
export function buildPlayerMesh(THREE, options = {}) {
  const T = THREE;
  const near = options.side !== 'far';
  const facing = near ? 1 : -1;
  let characterId = options.characterId;
  const character = allPlayers().find(c => c.id === characterId);
  let domSign = (options.handedness ?? character?.handedness) === 'left' ? -1 : 1;
  const palette = options.palette ?? {};

  const primary = resolveColor(T, options.primaryColor ?? palette.primary ?? character?.primaryColor, near ? 0x0ea5e9 : 0xe11d48);
  const accent = resolveColor(T, options.accentColor ?? palette.accent ?? character?.accentColor, 0xf8fafc);
  const shortsColor = resolveColor(T, palette.shorts, character ? 0x101521 : near ? 0x132036 : 0x261524);
  const skinColor = resolveSkinColor(T, options.skinTone ?? palette.skin, near ? 0xd9a17c : 0xe3b18e);
  const hairPreset = {
    lindan: [0x151416, 'fade'], leechongwei: [0x30211d, 'undercut'],
    xulei: [0x1b1921, 'short'], liyan: [0x392420, 'ponytail'],
    huanglingsheng: [0x241c18, 'short'], zhangli: [0x21191b, 'fade'],
  }[characterId];
  const hairColor = resolveColor(T, palette.hair, hairPreset?.[0] ?? (near ? 0x191a21 : 0x241918));
  const shoePrimary = resolveColor(T, palette.shoes, primary.getHex());
  const numberText = options.number ?? (near ? '7' : '9');
  const hairStyle = options.hairStyle ?? hairPreset?.[1] ?? (near || character ? 'short' : 'ponytail');

  // --- Materials (Physically-based matte athletic fabrics & natural skin, ZERO plastic shine) ---
  function fabricMat(color, opts = {}) {
    const c = color.isColor ? color : new T.Color(color);
    const sheenTint = c.clone().lerp(new T.Color(0xffffff), 0.35);
    return new T.MeshPhysicalMaterial({
      color: opts.map ? 0xffffff : c,
      map: opts.map ?? null,
      bumpMap: opts.bumpMap ?? null,
      bumpScale: opts.bumpScale ?? 0.002,
      roughness: opts.roughness ?? 0.83,
      metalness: 0.0,
      sheen: opts.sheen ?? 0.22,
      sheenRoughness: opts.sheenRoughness ?? 0.86,
      sheenColor: sheenTint,
      clearcoat: 0.0,
      envMapIntensity: 0.35,
    });
  }

  const skinTex = createSkinMicroTexture(T, skinColor);
  const faceTex = createFaceSkinTexture(T, skinColor, hairColor);
  const hairTex = createHairTexture(T, hairColor);
  const jerseyTextures = createJerseyTextures(T, primary, accent, shortsColor, numberText, characterId);
  const shortsTex = createShortsTexture(T, shortsColor, accent, primary);
  const terryTextures = createTerryTexture(T, accent, primary);
  const sockTex = createSockTexture(T, primary, accent);
  const shoeUpperTex = createShoeUpperTexture(T, shoePrimary, accent, shortsColor);
  const gripTextures = createGripTexture(T, new T.Color(0xf1f5f9));
  const carbonTex = createCarbonTexture(T);
  const stringTex = createRacketStringTexture(T);

  const skinMat = new T.MeshPhysicalMaterial({
    color: skinTex ? 0xffffff : skinColor,
    map: skinTex,
    roughness: 0.52,
    metalness: 0.04,
    sheen: 0.14,
    sheenRoughness: 0.74,
    sheenColor: shadeColor(T, skinColor, 0xffd7c2, 0.35),
    clearcoat: 0.0,
    envMapIntensity: 0.42,
  });

  const faceMat = new T.MeshPhysicalMaterial({
    color: faceTex ? 0xffffff : skinColor,
    map: faceTex,
    roughness: 0.52,
    metalness: 0.04,
    sheen: 0.14,
    sheenRoughness: 0.72,
    sheenColor: shadeColor(T, skinColor, 0xffd7c2, 0.35),
    clearcoat: 0.0,
    envMapIntensity: 0.42,
  });

  const hairMat = new T.MeshPhysicalMaterial({
    color: hairTex ? 0xffffff : hairColor,
    map: hairTex,
    roughness: 0.74,
    metalness: 0.03,
    sheen: 0.24,
    sheenRoughness: 0.66,
    sheenColor: shadeColor(T, hairColor, 0x9b8c80, 0.32),
    envMapIntensity: 0.50,
  });

  const jerseyMat = fabricMat(primary, {
    map: jerseyTextures.map,
    bumpMap: jerseyTextures.bumpMap,
    bumpScale: 0.0022,
    roughness: 0.82,
    sheen: 0.20,
    sheenRoughness: 0.85,
  });
  const sleeveMat = fabricMat(primary.clone().lerp(shortsColor, 0.48), {
    bumpMap: jerseyTextures.bumpMap,
    bumpScale: 0.002,
    roughness: 0.83,
    sheen: 0.20,
  });
  const trimMat = fabricMat(accent, { roughness: 0.84, sheen: 0.22 });
  const primaryTrimMat = fabricMat(primary, { roughness: 0.82, sheen: 0.20 });
  const shortsMat = fabricMat(shortsColor, {
    map: shortsTex,
    bumpMap: jerseyTextures.bumpMap,
    bumpScale: 0.0016,
    roughness: 0.84,
    sheen: 0.22,
  });
  const shortsInnerMat = fabricMat(shadeColor(T, shortsColor, 0x05070c, 0.55), {
    roughness: 0.90,
    sheen: 0.10,
  });
  const terryMat = fabricMat(accent, {
    map: terryTextures.map,
    bumpMap: terryTextures.bumpMap,
    bumpScale: 0.0045,
    roughness: 0.90,
    sheen: 0.30,
    sheenRoughness: 0.92,
  });
  const sockMat = fabricMat(0xeef2f6, {
    map: sockTex,
    roughness: 0.88,
    sheen: 0.26,
    sheenRoughness: 0.90,
  });

  // Low-top badminton shoe materials (gum rubber outsole + EVA midsole + mesh/TPU upper)
  const gumRubberMat = new T.MeshStandardMaterial({
    color: 0xc58b49,
    roughness: 0.76,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });
  const midsoleMat = new T.MeshStandardMaterial({
    color: 0xf1f4f8,
    roughness: 0.78,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });
  const shoeUpperMat = new T.MeshPhysicalMaterial({
    color: shoeUpperTex ? 0xffffff : shoePrimary,
    map: shoeUpperTex,
    roughness: 0.76,
    metalness: 0.04,
    sheen: 0.16,
    sheenRoughness: 0.82,
    envMapIntensity: 0.44,
  });

  // Carbon fiber badminton racket materials
  const carbonMat = new T.MeshPhysicalMaterial({
    color: 0x202938,
    map: carbonTex,
    roughness: 0.32,
    metalness: 0.24,
    clearcoat: 0.40,
    clearcoatRoughness: 0.24,
    envMapIntensity: 0.85,
  });
  const graphiteMat = new T.MeshPhysicalMaterial({
    color: 0x181f2c,
    roughness: 0.28,
    metalness: 0.28,
    clearcoat: 0.45,
    clearcoatRoughness: 0.20,
    envMapIntensity: 0.90,
  });
  const racketAccentMat = new T.MeshPhysicalMaterial({
    color: primary,
    roughness: 0.34,
    metalness: 0.20,
    clearcoat: 0.36,
    clearcoatRoughness: 0.26,
    envMapIntensity: 0.75,
  });
  const gripMat = fabricMat(0xf1f5f9, {
    map: gripTextures.map,
    bumpMap: gripTextures.bumpMap,
    bumpScale: 0.0035,
    roughness: 0.84,
    sheen: 0.18,
  });
  const stringMat = new T.MeshBasicMaterial({
    map: stringTex,
    color: 0xf4f9ff,
    transparent: true,
    opacity: stringTex ? 0.92 : 0.35,
    alphaTest: 0.04,
    side: T.DoubleSide,
    depthWrite: false,
  });

  // --- Scene graph helpers ---
  function joint(parent, name, x = 0, y = 0, z = 0) {
    const node = new T.Group();
    node.name = name;
    node.position.set(x, y, z);
    parent.add(node);
    return node;
  }
  function addMesh(parent, geometry, material, x = 0, y = 0, z = 0) {
    const node = new T.Mesh(geometry, material);
    node.position.set(x, y, z);
    node.castShadow = !material.transparent;
    node.receiveShadow = true;
    parent.add(node);
    return node;
  }

  // --- Root & Rig (7.5-head realistic proportions: total standing height ~1.78m) ---
  const group = new T.Group();
  group.name = near ? 'Player_near' : 'Player_far';
  const rig = joint(group, 'Facing');
  rig.rotation.y = near ? 0 : PI;

  // Pelvis (standing upright y = 0.946m, athletic ready stance y = 0.896m)
  const pelvis = joint(rig, 'Pelvis', 0, 0.90, 0);

  // Sculpted athletic pelvis & shorts waistband (hip width ~0.336m, slim & athletic)
  const pelvisGeo = sculptContour(T, [
    { y: -0.092, rx: 0, rz: 0, z: 0.005 },
    { y: -0.084, rx: 0.132, rzFront: 0.092, rzBack: 0.104, z: 0.004 },
    { y: -0.042, rx: 0.168, rzFront: 0.104, rzBack: 0.122, z: 0.005 },
    { y: 0.012, rx: 0.166, rzFront: 0.102, rzBack: 0.114, z: 0.003 },
    { y: 0.068, rx: 0.152, rzFront: 0.096, rzBack: 0.100, z: 0.001 },
    { y: 0.090, rx: 0.146, rzFront: 0.094, rzBack: 0.096, z: 0.0 },
  ], 26);
  addMesh(pelvis, pelvisGeo, shortsMat);

  // Torso (V-taper athletic ribcage, sculpted chest/lats, trapezius slope, slim waist)
  const torso = joint(pelvis, 'Torso', 0, 0.045, 0);

  const chestShape = (pecAmp, spineAmp) => (angle, s, c) => {
    const front = clamp(-c);
    const back = clamp(c);
    const pec = Math.sin(clamp(Math.abs(s)) * PI) * Math.pow(front, 1.8) * pecAmp;
    const spine = Math.pow(back, 5) * spineAmp;
    return { dz: -pec - spine };
  };

  const torsoGeo = sculptContour(T, [
    { y: -0.036, rx: 0.144, rzFront: 0.096, rzBack: 0.100, z: 0.0 },
    { y: 0.004, rx: 0.148, rzFront: 0.100, rzBack: 0.104, z: 0.0 },
    { y: 0.072, rx: 0.138, rzFront: 0.094, rzBack: 0.096, z: -0.002 },
    { y: 0.165, rx: 0.154, rzFront: 0.104, rzBack: 0.104, z: -0.004, shape: chestShape(0.004, 0.005) },
    { y: 0.275, rx: 0.172, rzFront: 0.114, rzBack: 0.112, z: -0.008, shape: chestShape(0.010, 0.006) },
    { y: 0.375, rx: 0.184, rzFront: 0.115, rzBack: 0.110, z: -0.010, shape: chestShape(0.011, 0.006) },
    { y: 0.442, rx: 0.178, rzFront: 0.096, rzBack: 0.095, z: -0.006, shape: chestShape(0.004, 0.004) },
    { y: 0.486, rx: 0.124, rzFront: 0.076, rzBack: 0.078, z: -0.004 },
    { y: 0.514, rx: 0.070, rzFront: 0.063, rzBack: 0.066, z: -0.004 },
  ], 36);
  const shirt = addMesh(torso, torsoGeo, jerseyMat);
  shirt.name = 'Jersey';

  // Sculpted athletic V-neck / crew collar piping (LatheGeometry + subtle front V-dip)
  const collarGeo = sculptContour(T, [
    { y: 0.502, rx: 0.075, rzFront: 0.068, rzBack: 0.070, z: -0.004, shape: (a, s, c) => ({ dy: -0.018 * Math.pow(clamp(-c), 3) }) },
    { y: 0.520, rx: 0.066, rzFront: 0.062, rzBack: 0.064, z: -0.004, shape: (a, s, c) => ({ dy: -0.016 * Math.pow(clamp(-c), 3) }) },
    { y: 0.524, rx: 0.056, rzFront: 0.055, rzBack: 0.057, z: -0.004, shape: (a, s, c) => ({ dy: -0.012 * Math.pow(clamp(-c), 3) }) },
  ], 24);
  addMesh(shirt, collarGeo, trimMat);
  const neckline = new T.CurvePath();
  for (const sign of [-1, 1]) {
    const edge = new T.CatmullRomCurve3([
      new T.Vector3(sign * 0.057, 0.512, -0.047),
      new T.Vector3(sign * 0.035, 0.484, -0.082),
      new T.Vector3(0, 0.444, -0.108),
    ]);
    if (sign > 0) edge.points.reverse();
    neckline.add(edge);
  }
  addMesh(shirt, new T.TubeGeometry(neckline, 16, 0.006, 6), trimMat);

  // Sculpted anatomical neck & upper trapezius insertion (natural slender cervical cylinder)
  const neckGeo = sculptContour(T, [
    { y: 0.495, rx: 0.072, rzFront: 0.062, rzBack: 0.065, z: -0.003 },
    { y: 0.532, rx: 0.055, rzFront: 0.052, rzBack: 0.055, z: -0.005 },
    { y: 0.578, rx: 0.049, rzFront: 0.049, rzBack: 0.051, z: -0.008 },
    { y: 0.625, rx: 0.050, rzFront: 0.052, rzBack: 0.052, z: -0.010 },
  ], 20);
  addMesh(torso, neckGeo, skinMat);

  // Scale the entire head rig together, including hair and ears.
  const head = joint(torso, 'Head', 0, 0.653, -0.010);
  head.scale.setScalar(1.78 / (7.5 * 0.232));
  const headMesh = addMesh(head, buildHeadGeometry(T), faceMat);
  headMesh.name = 'HeadMesh';

  const earGeo = buildEarGeometry(T);
  for (const sign of [-1, 1]) {
    const ear = addMesh(head, earGeo, skinMat, sign * 0.074, -0.008, 0.005);
    ear.rotation.set(0.08, -sign * 0.26, -sign * 0.14);
  }

  const { tailPivot } = buildHairSystem(T, head, hairStyle, hairMat, trimMat, primaryTrimMat);

  // --- Legs (thigh 0.444m, shin 0.430m, ankle height 0.076m => floor-to-hip 0.950m) ---
  const thighLength = 0.444;
  const shinLength = 0.430;
  const ankleHeight = 0.076;

  // Low-top pro badminton shoe geometries (anatomical last, gum rubber sole, EVA midsole, engineered upper)
  function buildShoeGeometries(sideSign) {
    // Subtle medial/lateral anatomical foot asymmetry (wider lateral stability flange)
    const footShape = (a, s, c) => {
      const front = clamp(-c);
      const outer = clamp(s * sideSign);
      return {
        dx: sideSign * (0.004 * front + 0.005 * outer * front),
      };
    };

    // Non-marking gum rubber outsole (bottom at y = -0.076 -> flush with floor y = 0!)
    const outsoleGeo = sculptContour(T, [
      { y: -ankleHeight, rx: 0, rz: 0, z: -0.048 },
      { y: -ankleHeight, rx: 0.046, rzFront: 0.132, rzBack: 0.076, z: -0.036, shape: footShape },
      { y: -0.066, rx: 0.053, rzFront: 0.144, rzBack: 0.082, z: -0.038, shape: footShape },
      { y: -0.058, rx: 0.052, rzFront: 0.145, rzBack: 0.080, z: -0.038, shape: footShape },
      { y: -0.056, rx: 0, rz: 0, z: -0.040 },
    ], 24, { frontCenter: true });

    // Sculpted cushioning EVA midsole
    const midsoleGeo = sculptContour(T, [
      { y: -0.060, rx: 0.051, rzFront: 0.141, rzBack: 0.079, z: -0.038, shape: footShape },
      { y: -0.048, rx: 0.052, rzFront: 0.142, rzBack: 0.080, z: -0.038, shape: footShape },
      { y: -0.038, rx: 0.049, rzFront: 0.136, rzBack: 0.076, z: -0.036, shape: footShape },
    ], 24, { frontCenter: true });

    // Low-top engineered badminton shoe upper (dips below ankle bone, tapered athletic toe box)
    const upperGeo = sculptContour(T, [
      { y: -0.042, rx: 0.049, rzFront: 0.137, rzBack: 0.075, z: -0.036, shape: footShape },
      { y: -0.024, rx: 0.047, rzFront: 0.128, rzBack: 0.070, z: -0.033, shape: footShape },
      { y: -0.006, rx: 0.043, rzFront: 0.098, rzBack: 0.060, z: -0.022, shape: footShape },
      {
        y: 0.016,
        rx: 0.039,
        rzFront: 0.062,
        rzBack: 0.052,
        z: -0.006,
        shape: (a, s, c) => ({ dy: -0.012 * Math.abs(s) + 0.008 * clamp(-c) }),
      },
      { y: 0.022, rx: 0.032, rzFront: 0.044, rzBack: 0.042, z: -0.003 },
    ], 26, { frontCenter: true });

    return { outsoleGeo, midsoleGeo, upperGeo };
  }

  function makeLeg(sign, name) {
    const hip = joint(pelvis, name + 'Hip', sign * 0.094, -0.018, 0.004);
    const knee = joint(hip, name + 'Knee', 0, -thighLength, 0);
    const foot = joint(knee, name + 'Foot', 0, -shinLength, 0);

    // Tailored athletic shorts leg (tapered, clean hem, dark inner cap)
    const shortLegGeo = sculptContour(T, [
      { y: -0.215, rx: 0.088, rzFront: 0.092, rzBack: 0.096, z: 0.002 },
      { y: -0.140, rx: 0.092, rzFront: 0.096, rzBack: 0.102, z: 0.002 },
      { y: -0.055, rx: 0.095, rzFront: 0.098, rzBack: 0.106, z: 0.002 },
      { y: 0.022, rx: 0.094, rzFront: 0.095, rzBack: 0.104, z: 0.001 },
    ], 20);
    addMesh(hip, shortLegGeo, shortsMat);
    // Clean shorts hem accent stripe & inner cuff
    addMesh(hip, sculptContour(T, [
      { y: -0.217, rx: 0.087, rzFront: 0.091, rzBack: 0.095, z: 0.002 },
      { y: -0.205, rx: 0.089, rzFront: 0.093, rzBack: 0.097, z: 0.002 },
    ], 20), trimMat);
    addMesh(hip, new T.CircleGeometry(0.086, 16), shortsInnerMat, 0, -0.213, 0.002).rotation.x = PI / 2;

    // Sculpted anatomical thigh (quadriceps anterior sweep + vastus medialis + hamstring contour)
    const thighGeo = sculptContour(T, [
      { y: -thighLength - 0.012, rx: 0.051, rzFront: 0.052, rzBack: 0.048, z: -0.002 },
      { y: -0.378, rx: 0.058, rzFront: 0.062, rzBack: 0.054, z: -0.003 },
      { y: -0.292, rx: 0.069, rzFront: 0.075, rzBack: 0.069, z: -0.002 },
      { y: -0.195, rx: 0.079, rzFront: 0.083, rzBack: 0.083, z: 0.001 },
      { y: -0.085, rx: 0.085, rzFront: 0.086, rzBack: 0.092, z: 0.002 },
    ], 22);
    addMesh(hip, thighGeo, skinMat);

    // Subtle knee cap / patella contour bridging thigh-to-shin seamlessly
    const kneeCapGeo = sculptContour(T, [
      { y: -0.036, rx: 0.049, rzFront: 0.048, rzBack: 0.046 },
      { y: -0.008, rx: 0.052, rzFront: 0.055, rzBack: 0.048, z: -0.003 },
      { y: 0.022, rx: 0.051, rzFront: 0.051, rzBack: 0.048 },
    ], 18);
    addMesh(knee, kneeCapGeo, skinMat);

    // Sculpted lower leg (athletic gastrocnemius calf muscle belly + sleek Achilles taper)
    const calfGeo = sculptContour(T, [
      { y: -shinLength + 0.012, rx: 0.033, rzFront: 0.035, rzBack: 0.037, z: 0.001 },
      { y: -0.355, rx: 0.034, rzFront: 0.036, rzBack: 0.039, z: 0.002 },
      { y: -0.270, rx: 0.043, rzFront: 0.042, rzBack: 0.052, z: 0.005 },
      { y: -0.175, rx: 0.054, rzFront: 0.048, rzBack: 0.066, z: 0.010 },
      { y: -0.105, rx: 0.055, rzFront: 0.049, rzBack: 0.064, z: 0.009 },
      { y: -0.045, rx: 0.049, rzFront: 0.048, rzBack: 0.050, z: 0.002 },
      { y: 0.012, rx: 0.050, rzFront: 0.050, rzBack: 0.047, z: -0.001 },
    ], 22);
    addMesh(knee, calfGeo, skinMat);

    // Ribbed mid-calf athletic badminton sock (smoothly hugging lower calf & ankle)
    const sockGeo = sculptContour(T, [
      { y: -shinLength - 0.008, rx: 0.036, rzFront: 0.039, rzBack: 0.041, z: 0.001 },
      { y: -0.365, rx: 0.0365, rzFront: 0.0385, rzBack: 0.0415, z: 0.002 },
      { y: -0.295, rx: 0.0435, rzFront: 0.0425, rzBack: 0.051, z: 0.004 },
      { y: -0.242, rx: 0.0485, rzFront: 0.0465, rzBack: 0.057, z: 0.006 },
      { y: -0.236, rx: 0.0475, rzFront: 0.0455, rzBack: 0.056, z: 0.006 },
    ], 22);
    addMesh(knee, sockGeo, sockMat);

    // Low-top pro badminton shoe
    const { outsoleGeo, midsoleGeo, upperGeo } = buildShoeGeometries(sign);
    addMesh(foot, outsoleGeo, gumRubberMat);
    addMesh(foot, midsoleGeo, midsoleMat);
    addMesh(foot, upperGeo, shoeUpperMat);

    return { sign, hip, knee, foot, target: new T.Vector3() };
  }

  const legs = [makeLeg(-1, 'Left'), makeLeg(1, 'Right')];

  // --- Arms (anatomical deltoid, biceps/triceps, sculpted forearm, terry wristband, realistic hand) ---
  const upperArmLength = 0.304;
  const forearmLength = 0.266;

  function makeArm(sign, name, isDominant) {
    // Shoulder pivot at x = ±0.175m -> outer deltoid reaches ±0.218m (~0.436m athletic shoulder width!)
    const shoulder = joint(torso, name + 'Shoulder', sign * 0.175, 0.432, -0.002);
    const elbow = joint(shoulder, name + 'Elbow', 0, -upperArmLength, 0);
    const wrist = joint(elbow, name + 'Wrist', 0, -forearmLength, 0);

    // Raglan jersey short sleeve seamlessly wrapping the deltoid
    const sleeveGeo = sculptContour(T, [
      { y: -0.156, rx: 0.049, rzFront: 0.052, rzBack: 0.054 },
      { y: -0.092, rx: 0.053, rzFront: 0.056, rzBack: 0.058 },
      { y: -0.022, rx: 0.053, rzFront: 0.058, rzBack: 0.059, x: -sign * 0.010 },
      { y: 0.026, rx: 0.048, rzFront: 0.053, rzBack: 0.054, x: -sign * 0.018 },
      { y: 0.050, rx: 0.028, rzFront: 0.034, rzBack: 0.034, x: -sign * 0.028 },
      { y: 0.056, rx: 0, rz: 0, x: -sign * 0.030 },
    ], 20);
    addMesh(shoulder, sleeveGeo, sleeveMat);

    // Crisp sleeve cuff piping
    addMesh(shoulder, sculptContour(T, [
      { y: -0.159, rx: 0.0485, rzFront: 0.0515, rzBack: 0.0535 },
      { y: -0.147, rx: 0.050, rzFront: 0.053, rzBack: 0.055 },
    ], 20), trimMat);

    // Sculpted upper arm (biceps/triceps contour tapering cleanly into elbow)
    const upperArmGeo = sculptContour(T, [
      { y: -upperArmLength - 0.010, rx: 0.035, rzFront: 0.035, rzBack: 0.037 },
      { y: -0.258, rx: 0.038, rzFront: 0.039, rzBack: 0.040 },
      { y: -0.195, rx: 0.044, rzFront: 0.047, rzBack: 0.048 },
      { y: -0.132, rx: 0.047, rzFront: 0.049, rzBack: 0.050 },
      { y: -0.060, rx: 0.046, rzFront: 0.048, rzBack: 0.049 },
    ], 18);
    addMesh(shoulder, upperArmGeo, skinMat);

    // Smooth elbow bridge + sculpted athletic forearm (brachioradialis fullness tapering to slender oval wrist)
    const forearmGeo = sculptContour(T, [
      { y: -forearmLength - 0.008, rx: 0.027, rzFront: 0.021, rzBack: 0.021 },
      { y: -0.220, rx: 0.029, rzFront: 0.024, rzBack: 0.025 },
      { y: -0.148, rx: 0.037, rzFront: 0.034, rzBack: 0.035 },
      { y: -0.068, rx: 0.043, rzFront: 0.041, rzBack: 0.042 },
      { y: -0.016, rx: 0.040, rzFront: 0.039, rzBack: 0.040 },
      { y: 0.016, rx: 0.036, rzFront: 0.035, rzBack: 0.037 },
      { y: 0.026, rx: 0, rz: 0 },
    ], 18);
    addMesh(elbow, forearmGeo, skinMat);

    // Pro terry-cloth athletic wristband (fuller terry band on dominant arm, slim band on off-arm)
    const wbTop = isDominant ? -0.175 : -0.195;
    const wbBot = -0.244;
    const wbPoints = [
      new T.Vector2(0.029, wbBot),
      new T.Vector2(0.0355, wbBot + 0.005),
      new T.Vector2(0.0375, (wbBot + wbTop) * 0.5),
      new T.Vector2(0.038, wbTop - 0.005),
      new T.Vector2(0.033, wbTop),
    ];
    const wbMesh = addMesh(elbow, new T.LatheGeometry(wbPoints, 20), terryMat);
    wbMesh.scale.z = 0.88;

    // Smooth wrist carpal joint bridge
    addMesh(wrist, new T.SphereGeometry(0.024, 12, 10), skinMat).scale.set(1.08, 0.9, 0.85);

    const openHand = buildHandGroup(T, skinMat, sign, false);
    openHand.visible = !isDominant;
    wrist.add(openHand);
    return { shoulder, elbow, wrist, sign, openHand, wbMesh };
  }

  const rightArm = makeArm(1, 'Right', domSign > 0);
  const leftArm = makeArm(-1, 'Left', domSign < 0);
  let domArm = domSign > 0 ? rightArm : leftArm;
  let offArm = domSign > 0 ? leftArm : rightArm;

  // --- Realistic Carbon-Fiber Badminton Racket (mounted on dominant wrist with sculpted gripping hand) ---
  const racket = joint(domArm.wrist, 'Racket', 0, -0.012, 0);

  // Sculpted hand gripping the handle authentically through every swing!
  const gripHand = buildHandGroup(T, skinMat, domSign, true);
  gripHand.position.set(0, 0.012, 0);
  racket.add(gripHand);

  // Butt cap (LatheGeometry)
  const buttGeo = new T.LatheGeometry([
    new T.Vector2(0.001, -0.078),
    new T.Vector2(0.0145, -0.078),
    new T.Vector2(0.0155, -0.070),
    new T.Vector2(0.0140, -0.062),
  ], 16);
  const buttCap = addMesh(racket, buttGeo, graphiteMat);
  buttCap.scale.set(0.92, 1, 1.06);

  // Spiral-wrapped non-slip athletic overgrip handle (y = -0.064 to +0.112)
  const handleGeo = new T.CylinderGeometry(0.0128, 0.0142, 0.176, 16);
  const handleMesh = addMesh(racket, handleGeo, gripMat, 0, 0.024, 0);
  handleMesh.scale.set(0.90, 1, 1.08);

  // Black finishing tape collar at top of overgrip
  const tapeMesh = addMesh(racket, new T.CylinderGeometry(0.0132, 0.0134, 0.012, 16), graphiteMat, 0, 0.112, 0);
  tapeMesh.scale.set(0.90, 1, 1.08);

  // Conical graphite front cap / ferrule (LatheGeometry, y = 0.116 to 0.156)
  const coneGeo = new T.LatheGeometry([
    new T.Vector2(0.0130, 0.116),
    new T.Vector2(0.0122, 0.125),
    new T.Vector2(0.0068, 0.148),
    new T.Vector2(0.0046, 0.158),
  ], 16);
  addMesh(racket, coneGeo, graphiteMat);
  addMesh(racket, new T.CylinderGeometry(0.0092, 0.0112, 0.009, 16), racketAccentMat, 0, 0.132, 0);

  // Slender high-modulus carbon graphite shaft (7.4mm realistic diameter, y = 0.156 to 0.376)
  addMesh(racket, new T.CylinderGeometry(0.0036, 0.0039, 0.220, 12), graphiteMat, 0, 0.266, 0);
  // Subtle metallic shaft graphic band
  addMesh(racket, new T.CylinderGeometry(0.0040, 0.0040, 0.026, 12), racketAccentMat, 0, 0.298, 0);

  // Built-in sculpted T-joint merging shaft cleanly into isometric throat
  const tJointGeo = new T.LatheGeometry([
    new T.Vector2(0.0038, 0.366),
    new T.Vector2(0.0052, 0.376),
    new T.Vector2(0.0095, 0.384),
    new T.Vector2(0.0065, 0.389),
  ], 14);
  const tJoint = addMesh(racket, tJointGeo, graphiteMat);
  tJoint.scale.set(1.55, 1, 0.82);

  // Standard isometric oval carbon frame + visible fine white string grid (center y = 0.504, tip y = 0.626)
  const racketHead = buildIsometricHead(T, carbonMat, stringMat, racketAccentMat);
  racketHead.position.y = 0.504;
  racket.add(racketHead);

  let paint = {};
  function applyRacketVisual(spec = {}) {
    paint = spec && typeof spec === 'object' ? spec : {};
    carbonMat.color.copy(resolveColor(T, paint.frameColor, 0x202938));
    graphiteMat.color.copy(carbonMat.color).multiplyScalar(0.72);
    racketAccentMat.color.copy(resolveColor(T, paint.accentColor, primary.getHex()));
    gripMat.color.copy(resolveColor(T, paint.gripColor, 0xffffff));
  }
  applyRacketVisual(options.racket);

  // --- Ground Shadows, Stamina Arc, Full-Energy Aura & Swing Trail ---
  const ground = makeGround(T, rig, primary, near);
  const aura = makeEnergyAura(T, rig);
  const trail = makeTrail(T, group, racket);

  // --- Analytic 2-Bone Leg IK (keeps gum-rubber outsole flush on court floor) ---
  const down = new T.Vector3(0, -1, 0);
  const axis = new T.Vector3();
  const bend = new T.Vector3();
  const lower = new T.Vector3();
  const orientation = new T.Quaternion();
  const angles = new T.Euler();

  function plant({ hip, knee, foot, target, sign }, lift, jump, dive, lunge) {
    axis.copy(target).sub(pelvis.position).sub(hip.position);
    const len = axis.length();
    const distance = Math.max(0.08, Math.min(len, thighLength + shinLength - 0.0015));
    if (len > 1e-5) axis.divideScalar(len);
    else axis.set(0, -1, 0);
    const along = (thighLength * thighLength - shinLength * shinLength + distance * distance) / (2 * distance);
    // Natural outward knee tracking upright; smoothly transitions to prone knee pole during dive_save.
    bend.set(
      sign * mix(0.28, 0.26, dive),
      mix(0.0, -0.92, dive),
      mix(-1.0, -0.25, dive)
    );
    bend.addScaledVector(axis, -bend.dot(axis));
    if (bend.lengthSq() < 1e-6) bend.set(sign * 0.3, 0, -1);
    bend.normalize();
    bend.multiplyScalar(Math.sqrt(Math.max(0, thighLength * thighLength - along * along))).addScaledVector(axis, along);
    lower.copy(axis).multiplyScalar(distance).sub(bend).normalize();
    hip.quaternion.setFromUnitVectors(down, bend.normalize());
    orientation.setFromUnitVectors(down, lower);
    knee.quaternion.copy(hip.quaternion).invert().multiply(orientation);
    // Plantarflex toes during airborne leaps, dives, and trailing net-kill toe drag
    const trailDrag = lunge * (sign * domSign < 0 ? 0.42 : 0);
    angles.set(-0.28 * lift - 0.56 * jump - 0.92 * dive - trailDrag, -sign * 0.15, 0, 'YXZ');
    foot.quaternion.copy(orientation).invert().multiply(orientation.setFromEuler(angles));
  }

  // Absolute facing-space arm targeting keeps wrist snap crisp and independent of torso twist.
  const orientationTwist = new T.Quaternion();
  function aimArm(arm, upperPitch, upperOut, forePitch, foreOut) {
    orientation.setFromEuler(angles.set(upperPitch, 0, upperOut, 'YXZ'));
    arm.shoulder.quaternion.copy(torso.quaternion).invert().multiply(orientation);
    arm.elbow.quaternion.copy(orientation).invert();
    orientation.setFromEuler(angles.set(forePitch, 0, foreOut, 'YXZ'));
    arm.elbow.quaternion.multiply(orientation);
    if (arm === domArm) {
      arm.elbow.rotateY(pose.twist);
      orientation.multiply(orientationTwist.setFromAxisAngle(down, -pose.twist));
    }
    arm.wrist.quaternion.copy(orientation).invert();
  }

  // --- Locomotion & Pro Stroke Pose Machine (v1.7 Signature Actions) ---
  let time = 0;
  let phase = 0;
  let lateral = 0;
  let forward = 0;
  let lastTimer = 0;
  let action = '';
  let duration = 0;
  let elapsed = 0;
  let perfect = false;
  let diveSide = domSign;
  let backhand = false;
  let shuffle = 0, stumble = 0;
  let lastStep, stepAge = 0, stride = 0, fatigue = 0;
  let tailSwingX = 0;
  let tailSwingZ = 0;

  const pose = {};
  const start = {};

  const initialSign = domSign;
  function switchHand(sign) {
    if (sign === domSign) return;
    domSign = sign;
    [domArm, offArm] = [offArm, domArm];
    domArm.openHand.visible = false;
    offArm.openHand.visible = true;
    [domArm.wbMesh.geometry, offArm.wbMesh.geometry] = [offArm.wbMesh.geometry, domArm.wbMesh.geometry];
    domArm.wbMesh.material = terryMat;
    offArm.wbMesh.material = terryMat;
    domArm.wrist.add(racket);
    gripHand.scale.x = sign * initialSign;
    for (const key of ['yaw', 'roll', 'out', 'reach', 'tilt', 'turn', 'spread', 'leftReach']) {
      if (key in start) start[key] *= -1;
    }
    trail.reset();
  }

  function setAppearance(next = {}) {
    const id = next.characterId === undefined ? characterId : next.characterId;
    const preset = allPlayers().find(c => c.id === id);
    const hand = next.handedness ?? (next.characterId !== undefined ? preset?.handedness : undefined);
    if (hand) switchHand(hand === 'left' ? -1 : 1);
    const base = resolveColor(T, next.primaryColor ?? (id !== characterId ? preset?.primaryColor : null), primary.getHex());
    const edge = resolveColor(T, next.accentColor ?? (id !== characterId ? preset?.accentColor : null), accent.getHex());
    if (id !== characterId || !base.equals(primary) || !edge.equals(accent)) {
      characterId = id;
      primary.copy(base);
      accent.copy(edge);
      if (palette.shorts == null) shortsColor.setHex(preset ? 0x101521 : near ? 0x132036 : 0x261524);
      if (palette.shoes == null) shoePrimary.copy(primary);
      // The weave bump maps are colour-independent and shared by several garments.
      const jersey = createJerseyTextures(T, primary, accent, shortsColor, numberText, id, true);
      const band = createTerryTexture(T, accent, primary, true);
      function repaint(mat, map, color) {
        mat.map?.dispose();
        mat.map = map;
        mat.color.set(map ? 0xffffff : color);
        mat.sheenColor?.copy(color).lerp(new T.Color(0xffffff), 0.35);
        mat.needsUpdate = true;
      }
      repaint(jerseyMat, jersey.map, primary);
      repaint(shortsMat, createShortsTexture(T, shortsColor, accent, primary), shortsColor);
      repaint(terryMat, band.map, accent);
      repaint(sockMat, createSockTexture(T, primary, accent), new T.Color(0xeef2f6));
      repaint(shoeUpperMat, createShoeUpperTexture(T, shoePrimary, accent, shortsColor), shoePrimary);
      repaint(trimMat, null, accent);
      repaint(primaryTrimMat, null, primary);
      repaint(sleeveMat, null, primary.clone().lerp(shortsColor, 0.48));
      repaint(shortsInnerMat, null, shadeColor(T, shortsColor, 0x05070c, 0.55));
    }
    applyRacketVisual(next.racket === undefined ? paint : next.racket);
    animate(0, 0, 0, 1, { footworkState: lastStep });
  }

  function triggerSwing(shotType = 'clear', quality = 'good', poseHint, strokeHand = 'forehand') {
    backhand = strokeHand === 'backhand';
    const rawHint = typeof poseHint === 'string'
      ? poseHint
      : (typeof poseHint?.pose === 'string' ? poseHint.pose : '');
    const hint = rawHint.toLowerCase();
    const shot = typeof shotType === 'string' ? shotType.toLowerCase() : 'clear';

    const isBurst = shot === 'burst' || quality === 'burst' || hint === 'burst';
    const isDive = !isBurst && (hint === 'dive_save' || hint === 'dive' || shot === 'dive_save' || shot === 'dive' || quality === 'parry');
    const isNetKill = !isBurst && !isDive && (hint === 'net_kill' || shot === 'net_kill');
    const isJumpSmash = !isBurst && !isDive && !isNetKill && (hint === 'jump_smash' || shot === 'jump_smash' || shot === 'smash');

    perfect = quality === 'perfect' || isBurst;
    action = isBurst ? 'burst'
      : isDive ? 'dive_save'
      : isNetKill ? 'net_kill'
      : isJumpSmash ? 'jump_smash'
      : shot === 'whiff' ? (hint || 'drive') : shot;

    duration = action === 'burst' ? 0.82
      : action === 'dive_save' ? 0.76
      : action === 'jump_smash' ? 0.68
      : action === 'net_kill' ? 0.36
      : action === 'feint' ? 0.48
      : action === 'drive' ? 0.32
      : action === 'serve' ? 0.40
      : action === 'clear' ? 0.44
      : 0.38;
    elapsed = 0;

    if (poseHint && typeof poseHint === 'object' && Number.isFinite(poseHint.dirX) && Math.abs(poseHint.dirX) > 0.04) {
      diveSide = Math.sign(poseHint.dirX * facing);
    } else {
      diveSide = Math.abs(lateral) > 0.06 ? Math.sign(lateral) : domSign;
    }

    Object.assign(start, pose);
    trail.reset(quality, action);
  }

  function animate(dt, vx, vz, jumpScale, state) {
    time += dt;
    const response = 1 - Math.exp(-16 * dt);
    lateral = mix(lateral, (vx * facing) / 5.4, response);
    forward = mix(forward, (-vz * facing) / 5.4, response);
    const speed = clamp(Math.hypot(lateral, forward));
    phase = (phase + dt * (7.6 + 8.2 * speed) * smooth(0, 0.2, speed)) % TAU;
    const step = Math.sin(phase);
    const beat = Math.cos(phase);
    const breath = Math.sin(time * 3.1 + (near ? 0 : 1.7));
    const sway = step * speed;
    const d = domSign; // Mirrors lateral channels cleanly for left-handed athletes

    const p = pose;
    // Athletic badminton ready stance (relaxed knee flex, slight forward torso lean, racket up)
    p.pitch = -0.15 - 0.19 * forward;
    p.yaw = d * 0.14 - 0.25 * lateral + 0.11 * sway;
    p.roll = -0.20 * lateral;
    p.height = 0.896 + 0.009 * breath * (1 - speed) - speed * (0.062 + 0.026 * step * step);
    p.jump = 0;
    p.dive = 0;
    p.diveFwd = 0;
    p.lunge = 0;
    p.scissor = 0;
    p.twist = 0;

    // Dominant (racket) arm ready pose
    p.upper = 0.44 + 0.26 * sway;
    p.out = d * (0.40 + 0.12 * speed);
    p.fore = 1.88 + 0.18 * sway;
    p.reach = d * (0.04 + 0.07 * breath);
    p.racket = 2.58 + 0.055 * breath + 0.14 * sway;
    p.tilt = d * (0.40 + 0.045 * breath);
    p.turn = -d * 0.28;

    // Non-racket balance arm ready pose
    p.left = 0.28 - 0.54 * sway;
    p.spread = -d * (0.42 + 0.24 * speed);
    p.balance = 1.42 - 0.48 * sway;
    p.leftReach = d * 0.15;

    let light = 0;
    let divePop = 0;
    if (action) {
      elapsed += dt;
      const t = clamp(elapsed / duration);
      const isBurst = action === 'burst';
      const isJumpSmash = action === 'jump_smash';
      const isNetKill = action === 'net_kill';
      const isDive = action === 'dive_save';
      const isClear = action === 'clear' || action === 'drop';
      const isServe = action === 'serve';
      const drive = action === 'drive';

      const recover = smooth(
        drive || isDive ? 0.56 : isBurst ? 0.72 : isJumpSmash ? 0.68 : isNetKill ? 0.54 : 0.63,
        1,
        t
      );
      const load = smooth(0, isNetKill ? 0.17 : isDive ? 0.26 : 0.24, t);
      const hit = smooth(
        isBurst ? 0.37 : isJumpSmash ? 0.32 : isNetKill ? 0.18 : 0.26,
        isBurst ? 0.60 : isJumpSmash ? 0.56 : isNetKill ? 0.44 : 0.62,
        t
      );
      const snap = smooth(
        drive ? 0.27 : isBurst ? 0.40 : isJumpSmash ? 0.36 : isNetKill ? 0.21 : isDive ? 0.22 : 0.34,
        drive ? 0.47 : isBurst ? 0.59 : isJumpSmash ? 0.55 : isNetKill ? 0.42 : isDive ? 0.48 : 0.61,
        t
      );

      function channel(key, windup, finish = windup, progress = hit) {
        const target = mix(windup, finish, progress);
        p[key] = mix(mix(start[key] ?? p[key], target, load), p[key], recover);
      }

      if (isBurst || isJumpSmash) {
        // 1 & 4. Jump Smash (起跳重杀 ~0.55m) & Blade Burst (羽刃必杀 ~0.68m hang-time super cleave)
        const flightStart = 0.13;
        const flightDur = isBurst ? 0.62 : 0.59;
        const flight = clamp((t - flightStart) / flightDur);
        const rawArc = flight > 0 && flight < 1 ? 4 * flight * (1 - flight) : 0;
        const arc = rawArc > 0 ? Math.pow(rawArc, isBurst ? 0.70 : 0.88) : 0;
        const peakJump = isBurst ? 0.68 : (perfect ? 0.58 : 0.55);

        const crouch = smooth(0, 0.09, t) * (1 - smooth(0.09, 0.17, t));
        const landStart = isBurst ? 0.72 : 0.69;
        const landPeak = isBurst ? 0.81 : 0.78;
        const land = smooth(landStart, landPeak, t) * (1 - smooth(landPeak, 1.0, t));

        p.jump = mix(start.jump ?? 0, arc * peakJump * jumpScale, smooth(0, 0.11, t));
        p.height = mix(start.height ?? p.height, p.height, load)
          - (isBurst ? 0.155 : 0.135) * crouch
          - (isBurst ? 0.185 : 0.165) * land;
        p.scissor = mix(-1, 1, smooth(isBurst ? 0.34 : 0.30, isBurst ? 0.64 : 0.60, t))
          * clamp(p.jump / 0.22) * (isBurst ? 1.2 : 1.0);

        channel('dive', 0);
        channel('diveFwd', 0);
        channel('lunge', 0);
        // Dramatic airborne reverse-bow arch -> explosive pike crunch
        channel('pitch', isBurst ? 0.60 : 0.50, isBurst ? -0.80 : -0.68);
        channel('yaw', -d * (isBurst ? 1.12 : 0.94), d * (isBurst ? 1.14 : 0.96));
        channel('roll', d * (isBurst ? 0.34 : 0.28), -d * (isBurst ? 0.28 : 0.22));
        // Deep trophy backswing -> violent steep downward slash
        channel('upper', isBurst ? 3.15 : 3.00, isBurst ? 0.88 : 1.00, smooth(isBurst ? 0.39 : 0.34, isBurst ? 0.62 : 0.58, t));
        channel('out', d * (isBurst ? 0.88 : 0.82), -d * (isBurst ? 0.36 : 0.30));
        channel('fore', isBurst ? 4.42 : 4.22, isBurst ? 0.94 : 1.08, smooth(isBurst ? 0.35 : 0.30, isBurst ? 0.60 : 0.56, t));
        channel('reach', d * 0.18, -d * (isBurst ? 0.58 : 0.52));
        channel('racket', isBurst ? 4.86 : 4.68, isBurst ? 0.48 : 0.62, snap);
        channel('tilt', d * (isBurst ? 0.52 : 0.46), -d * (isBurst ? 0.66 : 0.58), snap);
        channel('turn', -d * 0.28, d * 0.36);
        // Off-arm aims skyward in the bow, then snaps sharply into ribs for torque
        channel('left', isBurst ? 2.65 : 2.46, isBurst ? -0.78 : -0.64);
        channel('spread', -d * 0.30, -d * 0.74);
        channel('balance', isBurst ? 2.86 : 2.74, 0.36);
        channel('leftReach', d * 0.24, -d * 0.28);

        light = (isBurst ? 1.35 : 1.05) * smooth(isBurst ? 0.32 : 0.27, isBurst ? 0.44 : 0.39, t)
          * (1 - smooth(isBurst ? 0.58 : 0.55, isBurst ? 0.76 : 0.72, t));
      } else if (isNetKill) {
        // 2. Net Kill (网前扑球): explosive forward lunge + compact high rapid downward wrist tap
        const lungeEnv = smooth(0.0, 0.20, t) * (1 - smooth(0.52, 1.0, t));
        const hop = smooth(0.02, 0.13, t) * (1 - smooth(0.13, 0.26, t));
        p.lunge = mix(start.lunge ?? 0, 1, lungeEnv);
        p.diveFwd = mix(start.diveFwd ?? 0, 0.40, lungeEnv);
        p.jump = mix(start.jump ?? 0, hop * 0.065, smooth(0, 0.10, t));
        p.height = mix(mix(start.height ?? p.height, 0.72, smooth(0, 0.20, t)), p.height, recover);

        channel('dive', 0);
        channel('pitch', -0.24, -0.52);
        channel('yaw', -d * 0.42, d * 0.56);
        channel('roll', d * 0.16, -d * 0.14);
        // High front-of-head punch & blistering crisp downward wrist-whip
        channel('upper', 2.22, 1.60, smooth(0.17, 0.44, t));
        channel('out', d * 0.38, -d * 0.08);
        channel('fore', 2.66, 1.46, smooth(0.18, 0.43, t));
        channel('reach', d * 0.14, -d * 0.24);
        channel('racket', 3.60, 1.24, snap);
        channel('tilt', d * 0.28, -d * 0.40, snap);
        channel('turn', -d * 0.18, d * 0.32);
        // Off-arm sweeps cleanly behind for fast front-court lunge balance
        channel('left', -0.34, -0.80);
        channel('spread', -d * 0.56, -d * 0.86);
        channel('balance', 0.62, 0.14);
        channel('leftReach', -d * 0.24, -d * 0.42);

        light = 1.05 * smooth(0.14, 0.25, t) * (1 - smooth(0.42, 0.58, t));
      } else if (isDive) {
        // 3. Dive Save (远距鱼跃扑救): full horizontal flight + max reach + floor brace push-up
        if (t < 0.08 && Math.abs(lateral) > 0.06) diveSide = Math.sign(lateral);
        const ds = diveSide;
        const launch = smooth(0.0, 0.28, t);
        const diveEnv = launch * (1 - recover);
        divePop = smooth(0.04, 0.17, t) * (1 - smooth(0.17, 0.46, t));
        const brace = smooth(0.42, 0.58, t) * (1 - smooth(0.68, 0.96, t));

        p.dive = mix(start.dive ?? 0, ds, launch) * (1 - recover);
        p.diveFwd = mix(start.diveFwd ?? 0, 0.48, launch) * (1 - recover);
        p.jump = mix(start.jump ?? 0, divePop * 0.14, smooth(0, 0.10, t));
        p.height = mix(mix(start.height ?? p.height, 0.33 - 0.04 * brace, launch), p.height, recover);
        p.lunge = 0;

        // Near-horizontal torso pitch (~-72°) + athletic dive roll
        channel('pitch', -1.26, -1.04);
        channel('yaw', ds * d > 0 ? -d * 0.26 : d * 0.88, ds * d > 0 ? -d * 0.12 : d * 0.96);
        channel('roll', -ds * 0.58, -ds * 0.44);
        // Full-extension horizontal reaching racket arm + last-millisecond scoop flick
        channel('upper', 1.64, 1.48);
        channel('out', ds * 0.34, ds * 0.22);
        channel('fore', 1.60, 1.50);
        channel('reach', ds * 0.24, ds * 0.44);
        channel('racket', 0.96, 1.90, snap);
        channel('tilt', ds * 0.84, ds * 0.22, snap);
        channel('turn', 0.08, -0.38 * ds);
        // Off-arm balances mid-flight then braces floor to push athlete smoothly back up
        channel('left', -0.46, 0.44, brace);
        channel('spread', -d * 0.78, -d * 0.52, brace);
        channel('balance', 0.22, 0.12, brace);
        channel('leftReach', -d * 0.48, -d * 0.16, brace);

        light = 1.0 * smooth(0.18, 0.34, t) * (1 - smooth(0.50, 0.68, t));
      } else if (isClear) {
        const flight = clamp((t - 0.12) / 0.58);
        const arc = 4 * flight * (1 - flight);
        const crouch = smooth(0, 0.10, t) * (1 - smooth(0.10, 0.24, t));
        const land = smooth(0.68, 0.78, t) * (1 - smooth(0.78, 1, t));
        p.jump = mix(start.jump ?? 0, arc * (action === 'drop' ? 0.035 : 0.11), smooth(0, 0.12, t));
        p.height = mix(start.height ?? p.height, p.height, load) - (0.042 * crouch + 0.056 * land);
        channel('dive', 0);
        channel('pitch', 0.32, -0.30);
        channel('yaw', -d * 0.72, d * 0.82);
        channel('roll', d * 0.20, -d * 0.14);
        channel('upper', 2.76, 1.18, smooth(0.26, 0.56, t));
        channel('out', d * 0.72, -d * 0.22);
        channel('fore', 3.84, 1.24, smooth(0.34, 0.62, t));
        channel('reach', d * 0.12, -d * 0.40);
        channel('racket', 4.40, action === 'drop' ? 2.12 : 1.56, snap);
        channel('tilt', d * 0.40, -d * 0.48, snap);
        channel('turn', -d * 0.22, d * 0.24);
        channel('left', 2.12, -0.46);
        channel('spread', -d * 0.36, -d * 0.64);
        channel('balance', 2.40, 0.50);
        channel('leftReach', d * 0.18, -d * 0.16);
        light = smooth(0.21, 0.39, t) * (1 - smooth(0.55, 0.73, t));
      } else if (isServe) {
        channel('jump', 0);
        channel('dive', 0);
        channel('height', 0.84, 0.88);
        channel('pitch', -0.22, -0.14);
        channel('yaw', -d * 0.34, d * 0.38);
        channel('roll', -d * 0.06, d * 0.05);
        channel('upper', 0.16, 0.92);
        channel('out', d * 0.34, -d * 0.12);
        channel('fore', 1.18, 1.92);
        channel('reach', -d * 0.12, -d * 0.28);
        channel('racket', 1.48, 2.38, snap);
        channel('tilt', d * 0.58, -d * 0.34, snap);
        channel('turn', -d * 0.42, d * 0.24);
        channel('left', 0.95, 0.22);
        channel('spread', -d * 0.18, -d * 0.48);
        channel('balance', 1.56, 0.95);
        channel('leftReach', d * 0.36, d * 0.05);
        light = smooth(0.21, 0.39, t) * (1 - smooth(0.55, 0.73, t));
      } else if (action === 'net' || action === 'feint') {
        // Same preparation, but delay the wrist flick for a disguised return.
        const feint = action === 'feint';
        const flick = feint ? smooth(0.25, 0.315, elapsed) : snap;
        const check = feint ? Math.sin(TAU * clamp((elapsed - 0.11) / 0.14)) : 0;
        channel('height', 0.79, 0.805, flick);
        channel('pitch', -0.32, -0.26);
        channel('yaw', -d * 0.32, d * 0.23, flick);
        channel('upper', 1.12, 1.42, flick);
        channel('out', d * 0.42, d * 0.12);
        channel('fore', 1.52, 1.68, flick);
        channel('reach', d * 0.36, -d * 0.12, flick);
        channel('racket', 1.48 + 0.21 * check, feint ? 2.16 : 1.75, flick);
        channel('tilt', d * (0.34 + 0.24 * check), -d * (feint ? 0.82 : 0.12), flick);
        channel('turn', -d * 0.26, d * 0.46, flick);
        light = flick * (1 - recover);
      } else if (drive) {
        // Lead with the elbow, then pronate through a level chest-high arc.
        const lead = smooth(0.19, 0.49, t);
        channel('height', 0.848, 0.866, lead);
        channel('pitch', -0.14, -0.19);
        channel('yaw', -d * 0.38, d * 0.46, lead);
        channel('upper', 1.12, 1.36, lead);
        channel('out', d * 0.76, -d * 0.12, lead);
        channel('fore', 1.83, 1.69, lead);
        channel('reach', d * 0.56, -d * 0.45, lead);
        channel('racket', 1.91, 1.59, snap);
        channel('tilt', d * 1.19, -d * 0.84, snap);
        channel('turn', -d * 0.32, d * 0.43, snap);
        channel('left', 0.63, 0.19);
        channel('spread', -d * 0.46, -d * 0.66);
        channel('balance', 1.34, 0.91);
        light = smooth(0.20, 0.34, t) * (1 - smooth(0.45, 0.59, t));
      } else {
        channel('jump', 0);
        channel('dive', 0);
        channel('height', 0.81, 0.875);
        channel('pitch', -0.38, -0.20);
        channel('yaw', -d * 0.68, d * 0.72);
        channel('roll', -d * 0.14, d * 0.08);
        channel('upper', -0.40, 1.22);
        channel('out', d * 0.80, -d * 0.19);
        channel('fore', 0.50, 1.82);
        channel('reach', d * 0.72, -d * 0.34);
        channel('racket', 0.60, 2.26, snap);
        channel('tilt', d * 0.58, -d * 0.62, snap);
        channel('turn', -d * 0.54, d * 0.40);
        channel('left', 0.86, -0.52);
        channel('spread', -d * 0.50, -d * 0.82);
        channel('balance', 1.38, 0.34);
        channel('leftReach', d * 0.16, -d * 0.50);
        light = smooth(0.21, 0.39, t) * (1 - smooth(0.55, 0.73, t));
      }

      const blend = load * (1 - recover);
      const soft = action === 'net' || action === 'feint' || isServe;
      const release = action === 'feint' ? smooth(0.25, 0.315, elapsed) : snap;
      if (backhand && !isDive) {
        // Turn the racket shoulder forward first, then unfold the forearm across the body.
        const lead = action === 'feint' ? release : smooth(0.22, 0.49, t);
        p.yaw = mix(p.yaw, d * (drive ? 0.82 : soft ? 1.1 : 1.95) * (1 - 0.86 * lead), blend);
        p.upper = mix(p.upper, isClear || isJumpSmash ? 2.18 : 1.36, blend * (1 - lead));
        p.out = mix(p.out, d * (-0.36 + 0.78 * lead), blend);
        p.reach = mix(p.reach, d * (-0.91 + 1.23 * release), blend);
        p.tilt *= 1 - 2 * blend;
        p.turn = mix(p.turn, d * (0.68 - 1.32 * release), blend);
      }
      if (!isDive) p.twist = d * (backhand ? -1 : 1) * (drive ? 1.12 : soft ? 0.32 : 0.92)
        * (2 * release - 1) * blend;
      if (t >= 1) action = '';
    }

    const stepState = state?.footworkState;
    if (lastStep !== stepState) {
      lastStep = stepState;
      stepAge = 0;
    }
    stepAge += dt;
    stride = mix(stride, stepState === 'lunge' ? 1 : 0, response);
    fatigue = mix(fatigue, state?.isExhausted ? 1 : 0, response);
    shuffle = mix(shuffle, stepState === 'chasse' ? 1 : 0, response);
    stumble = mix(stumble, clamp((state?.staggerTimer || 0) * 8), response);
    const shufflePhase = time * 17;
    const split = stepState === 'split' ? Math.sin(PI * clamp(stepAge / 0.23)) : 0;
    const landing = stepState === 'split' ? Math.sin(PI * clamp((stepAge - 0.17) / 0.18)) : 0;
    if (!p.dive && !p.jump && !p.lunge) {
      p.lunge = stride;
      p.height = mix(p.height, 0.662, stride) - 0.075 * landing - 0.035 * shuffle;
      p.pitch -= 0.26 * stride;
      p.jump = 0.075 * split;
    }
    // Use the higher flight arc when a retreat overlaps an overhead stroke.
    if (stepState === 'jump_back' && !p.dive && action !== 'jump_smash' && action !== 'burst') {
      const u = clamp(stepAge / 0.46);
      const arc = 4 * u * (1 - u);
      p.scissor = (2 * smooth(0.27, 0.72, u) - 1) * arc;
      p.jump = Math.max(p.jump, 0.29 * arc * jumpScale);
      p.yaw += d * 0.94 * p.scissor * (action ? 0.35 : 1);
    }
    p.roll += 0.22 * Math.sin(time * 21) * stumble;
    p.pitch -= 0.13 * stumble + fatigue * (0.12 + 0.035 * breath);
    p.height -= fatigue * (0.032 - 0.012 * breath) * (1 - stride);
    rightArm.shoulder.position.y = leftArm.shoulder.position.y = 0.432 - fatigue * (0.02 - 0.008 * breath);

    const diveAmt = Math.abs(p.dive);
    const lungeAmt = clamp(p.lunge);
    const air = clamp(p.jump / 0.55);
    const gait = clamp(1 - Math.max(diveAmt, air, lungeAmt));

    pelvis.position.set(
      p.dive * 0.54 + d * 0.04 * lungeAmt + 0.036 * sway * gait,
      p.height + p.jump,
      -Math.max(p.diveFwd, 0.275 * lungeAmt)
    );
    torso.rotation.set(p.pitch, p.yaw, p.roll, 'ZXY');
    shirt.scale.z = 1 + (0.022 + 0.046 * fatigue) * breath;
    head.rotation.set(
      clamp(-0.68 * p.pitch, -0.52, 0.90),
      clamp(-0.72 * p.yaw, -0.88, 0.88),
      clamp(-0.52 * p.roll, -0.55, 0.55),
      'YXZ'
    );

    // Secondary motion for athletic ponytail
    if (tailPivot) {
      const spring = 1 - Math.exp(-10 * dt);
      const targetX = clamp(0.18 * forward + 0.65 * air - 0.36 * p.pitch + 0.25 * diveAmt + 0.14 * Math.abs(sway), -0.35, 0.95);
      const targetZ = clamp(-0.42 * lateral - 0.38 * p.yaw - 0.28 * p.dive + 0.18 * sway, -0.70, 0.70);
      tailSwingX = mix(tailSwingX, targetX, spring);
      tailSwingZ = mix(tailSwingZ, targetZ, spring);
      tailPivot.rotation.set(tailSwingX, 0, tailSwingZ);
    }

    for (const leg of legs) {
      const s = leg.sign;
      const isDomLeg = s * d > 0;
      const lift = mix(Math.max(0, s * beat) * speed,
        Math.max(0, s * Math.cos(shufflePhase)) * 0.63, shuffle) * gait;

      // Base athletic gait & jump-smash mid-air tucked scissor-kick targets
      const tuckLift = air * (isDomLeg ? 0.16 : 0.10) + air * Math.abs(p.scissor) * 0.04;
      const scissorZ = p.scissor * (isDomLeg ? -0.24 : 0.24);
      let tx = s * (0.228 + 0.050 * speed * gait + 0.11 * split + 0.065 * landing + shuffle * 0.113 * Math.sin(shufflePhase)) + s * 0.185 * step * lateral * gait;
      let ty = ankleHeight + lift * 0.145 + p.jump + tuckLift;
      let tz = s * (d * 0.062 - 0.315 * step * forward * gait) + air * 0.16 + scissorZ;

      // Net-kill explosive front-court lunge (dominant shoe planted far forward, rear toe dragging behind)
      if (lungeAmt > 0.001) {
        const lungeX = isDomLeg ? d * 0.24 : -d * 0.25;
        const lungeY = ankleHeight + (isDomLeg ? 0 : 0.065);
        const lungeZ = isDomLeg ? -0.66 : 0.41;
        tx = mix(tx, lungeX, lungeAmt);
        ty = mix(ty, lungeY, lungeAmt);
        tz = mix(tz, lungeZ, lungeAmt);
      }

      // Dive-save trailing horizontally extended airborne legs
      if (diveAmt > 0.001) {
        const diveLegX = p.dive * 0.16 + s * 0.14;
        const diveLegY = ankleHeight + 0.085 * diveAmt + 0.18 * divePop;
        const diveLegZ = 0.24 + (s * Math.sign(p.dive || d) < 0 ? 0.11 : 0.0);
        tx = mix(tx, diveLegX, diveAmt);
        ty = mix(ty, diveLegY, diveAmt);
        tz = mix(tz, diveLegZ, diveAmt);
      }

      leg.target.set(tx, ty, tz);
      plant(leg, lift, air, diveAmt, lungeAmt);
    }

    aimArm(offArm, p.left, p.spread, p.balance, p.leftReach);
    aimArm(domArm, p.upper, p.out, p.fore, p.reach);
    racket.rotation.set(p.racket - PI, p.turn, -p.tilt, 'YXZ');

    if (dt > 0) trail.sample(time, light);
  }

  function update(dt = 0, playerState = null) {
    const delta = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    const state = playerState;
    if (state?.handedness) switchHand(state.handedness === 'left' ? -1 : 1);
    const timer = Number(state?.swingTimer) || 0;
    if (!action && timer > lastTimer + 0.04) {
      triggerSwing(state.shotType ?? state.swingType ?? 'clear', state.quality, state.poseHint, state.strokeHand);
    }
    lastTimer = timer;
    const vx = Number.isFinite(state?.vx) ? state.vx : 0;
    const vz = Number.isFinite(state?.vz) ? state.vz : 0;
    const norm = Math.max(1, Math.hypot(vx, vz) / 5.4);
    const x = group.position.x;
    const z = group.position.z;
    const tx = Number.isFinite(state?.x) ? state.x : x;
    const tz = Number.isFinite(state?.z) ? state.z : z;
    // Subsample fast arcs even at 30 fps; bound work after a suspended browser tab.
    const steps = action ? Math.max(1, Math.ceil(Math.min(delta, 1) * 120)) : 1;
    for (let i = 1; i <= steps; i++) {
      group.position.set(mix(x, tx, i / steps), 0, mix(z, tz, i / steps));
      animate(delta / steps, vx / norm, vz / norm, state?.jumpHeightScale ?? 1, state);
    }
    const rawStamina = Number(state?.stamina);
    const staminaVal = Number.isFinite(rawStamina)
      ? (rawStamina > 1.5 ? rawStamina / 100 : rawStamina)
      : 1;
    const rawEnergy = Number(state?.energy);
    // Compatible with both normalized 0..1 (>= 1 = 100% full) and physics.js 0..100 (>= 100 = full).
    const energyFull = Number.isFinite(rawEnergy) && (
      rawEnergy >= 99.5 || (rawEnergy >= 0.995 && rawEnergy <= 10.0)
    );
    const airborne = clamp(pose.jump / 0.55);
    ground(staminaVal, airborne, pelvis, legs, time, Math.abs(pose.dive));
    aura(delta, energyFull, time, pelvis, airborne);
    trail.draw(time);
  }

  update();
  return { group, triggerSwing, update, setAppearance, applyRacketVisual };
}
