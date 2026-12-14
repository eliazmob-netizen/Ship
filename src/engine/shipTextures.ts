import * as THREE from 'three';

export interface ShipTextureBundle {
  woodMap: THREE.CanvasTexture;
  woodBump: THREE.CanvasTexture;
  woodRoughness: THREE.CanvasTexture;
  deckMap: THREE.CanvasTexture;
  deckBump: THREE.CanvasTexture;
  deckRoughness: THREE.CanvasTexture;
  mastMap: THREE.CanvasTexture;
  mastBump: THREE.CanvasTexture;
  brassMap: THREE.CanvasTexture;
  brassBump: THREE.CanvasTexture;
  brassRoughness: THREE.CanvasTexture;
  ironMap: THREE.CanvasTexture;
  ironBump: THREE.CanvasTexture;
  sailMap: THREE.CanvasTexture;
  galleonSailMap: THREE.CanvasTexture;
  sailBump: THREE.CanvasTexture;
  sailRoughness: THREE.CanvasTexture;
  cabinWindowMap: THREE.CanvasTexture;
  flagFrigateMap: THREE.CanvasTexture;
  flagGalleonMap: THREE.CanvasTexture;
  setAnisotropy: (value: number) => void;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  repeatX = 1,
  repeatY = 1,
  clamp = false,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function drawOakPlanks(
  w: number,
  h: number,
  rows: number,
  options: {
    baseR: number;
    baseG: number;
    baseB: number;
    vertical?: boolean;
    bleached?: boolean;
  },
): [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement] {
  const [albedoC, aCtx] = makeCanvas(w, h);
  const [bumpC, bCtx] = makeCanvas(w, h);
  const [roughC, rCtx] = makeCanvas(w, h);

  aCtx.fillStyle = `rgb(${options.baseR},${options.baseG},${options.baseB})`;
  aCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#9a9a9a';
  bCtx.fillRect(0, 0, w, h);
  rCtx.fillStyle = options.bleached ? '#c4c4c4' : '#a8a8a8';
  rCtx.fillRect(0, 0, w, h);

  if (options.vertical) {
    aCtx.save();
    bCtx.save();
    rCtx.save();
    aCtx.translate(w, 0);
    aCtx.rotate(Math.PI * 0.5);
    bCtx.translate(w, 0);
    bCtx.rotate(Math.PI * 0.5);
    rCtx.translate(w, 0);
    rCtx.rotate(Math.PI * 0.5);
  }

  const rowH = h / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH;
    const toneShift = Math.sin(r * 2.37 + 0.6) * 14 + Math.cos(r * 4.7) * 8;
    const pr = Math.max(20, Math.min(245, Math.round(options.baseR + toneShift)));
    const pg = Math.max(20, Math.min(245, Math.round(options.baseG + toneShift * 0.84)));
    const pb = Math.max(20, Math.min(245, Math.round(options.baseB + toneShift * 0.65)));

    aCtx.fillStyle = `rgb(${pr},${pg},${pb})`;
    aCtx.fillRect(0, y0, w, rowH);

    const plankRough = Math.round((options.bleached ? 186 : 158) + Math.sin(r * 3.1) * 20);
    rCtx.fillStyle = `rgb(${plankRough},${plankRough},${plankRough})`;
    rCtx.fillRect(0, y0, w, rowH);

    // Subtle oak / teak sinusoidal fibers + salt weathering streaks
    const fibers = Math.max(10, Math.round(rowH * 0.42));
    for (let g = 0; g < fibers; g++) {
      const gy = y0 + (g + 0.5) * (rowH / fibers);
      const wave = Math.sin(r * 6.3 + g * 1.7);
      const alpha = 0.045 + 0.065 * Math.abs(wave);
      aCtx.fillStyle =
        g % 2 === 0
          ? `rgba(34,20,11,${alpha})`
          : `rgba(232,202,166,${alpha * (options.bleached ? 0.8 : 0.55)})`;
      aCtx.beginPath();
      aCtx.moveTo(0, gy);
      for (let x = 32; x <= w; x += 32) {
        aCtx.lineTo(x, gy + Math.sin(x * 0.028 + r * 2.1 + g) * 1.4);
      }
      aCtx.lineWidth = 1.3;
      aCtx.strokeStyle = aCtx.fillStyle;
      aCtx.stroke();

      bCtx.strokeStyle =
        g % 2 === 0 ? 'rgba(84,84,84,0.34)' : 'rgba(212,212,212,0.26)';
      bCtx.lineWidth = 1.2;
      bCtx.stroke();
    }

    // Occasional timber knot
    if (r % 3 === 1) {
      const kx = ((r * 139 + 96) % (w - 80)) + 40;
      const ky = y0 + rowH * (0.35 + ((r * 29) % 30) * 0.01);
      const kg = aCtx.createRadialGradient(kx, ky, 1, kx, ky, rowH * 0.28);
      kg.addColorStop(0, 'rgba(38,22,12,0.55)');
      kg.addColorStop(0.55, 'rgba(58,34,18,0.22)');
      kg.addColorStop(1, 'rgba(58,34,18,0)');
      aCtx.fillStyle = kg;
      aCtx.beginPath();
      aCtx.ellipse(kx, ky, rowH * 0.34, rowH * 0.16, 0.08, 0, Math.PI * 2);
      aCtx.fill();
    }

    // Tarred oakum seam
    aCtx.fillStyle = options.bleached ? 'rgba(32,24,18,0.74)' : 'rgba(22,14,9,0.72)';
    aCtx.fillRect(0, y0, w, 2.2);
    bCtx.fillStyle = '#242424';
    bCtx.fillRect(0, y0, w, 2.6);
    rCtx.fillStyle = '#e8e8e8';
    rCtx.fillRect(0, y0, w, 2.6);

    // Staggered plank butt joint + bronze/wooden treenails
    const buttX = ((r * 173 + 72) % (w - 64)) + 32;
    aCtx.fillRect(buttX, y0, 2.0, rowH);
    bCtx.fillRect(buttX, y0, 2.4, rowH);
    rCtx.fillRect(buttX, y0, 2.4, rowH);

    aCtx.fillStyle = options.bleached ? 'rgba(55,40,26,0.58)' : 'rgba(30,18,10,0.58)';
    for (const dx of [-7, 7]) {
      aCtx.beginPath();
      aCtx.arc((buttX + dx + w) % w, y0 + rowH * 0.3, 1.7, 0, Math.PI * 2);
      aCtx.arc((buttX + dx + w) % w, y0 + rowH * 0.7, 1.7, 0, Math.PI * 2);
      aCtx.fill();
    }
  }

  if (options.vertical) {
    aCtx.restore();
    bCtx.restore();
    rCtx.restore();
  }

  return [albedoC, bumpC, roughC];
}

function drawSailCanvas(withCrest: boolean): [
  HTMLCanvasElement,
  HTMLCanvasElement,
  HTMLCanvasElement,
] {
  const [sailC, sCtx] = makeCanvas(512, 512);
  const [sbC, sbCtx] = makeCanvas(512, 512);
  const [srC, srCtx] = makeCanvas(512, 512);

  const grad = sCtx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#eee0c6');
  grad.addColorStop(0.48, '#f7efe1');
  grad.addColorStop(1, '#dfc9a6');
  sCtx.fillStyle = grad;
  sCtx.fillRect(0, 0, 512, 512);

  sbCtx.fillStyle = '#9c9c9c';
  sbCtx.fillRect(0, 0, 512, 512);

  srCtx.fillStyle = '#dedede';
  srCtx.fillRect(0, 0, 512, 512);

  // Subtle sun-bleached blotches & salt tide stain along lower roach
  const blotch = sCtx.createRadialGradient(256, 230, 30, 256, 230, 260);
  blotch.addColorStop(0, 'rgba(255,250,242,0.22)');
  blotch.addColorStop(1, 'rgba(155,122,82,0.10)');
  sCtx.fillStyle = blotch;
  sCtx.fillRect(0, 0, 512, 512);

  // Fine twill linen weave
  sCtx.fillStyle = 'rgba(128, 104, 72, 0.05)';
  sbCtx.fillStyle = 'rgba(195, 195, 195, 0.24)';
  srCtx.fillStyle = 'rgba(245, 245, 245, 0.25)';
  for (let i = 0; i < 512; i += 3) {
    sCtx.fillRect(i, 0, 1, 512);
    sCtx.fillRect(0, i, 512, 1);
    sbCtx.fillRect(i, 0, 1.3, 512);
    srCtx.fillRect(0, i, 512, 1.2);
  }

  // Vertical stitched canvas cloth panels (7 panels) with triple-stitch ticks
  for (let p = 1; p < 7; p++) {
    const px = (p * 512) / 7;
    sCtx.fillStyle = 'rgba(92, 72, 48, 0.28)';
    sCtx.fillRect(px - 1.5, 0, 2.6, 512);
    sCtx.fillStyle = 'rgba(255, 250, 240, 0.38)';
    sCtx.fillRect(px + 1.5, 0, 1.6, 512);

    sbCtx.fillStyle = '#dadada';
    sbCtx.fillRect(px - 1.5, 0, 3.2, 512);
    srCtx.fillStyle = '#eaeaea';
    srCtx.fillRect(px - 1.5, 0, 3, 512);

    sCtx.fillStyle = 'rgba(72, 54, 36, 0.24)';
    for (let sy = 8; sy < 512; sy += 12) {
      sCtx.fillRect(px - 4, sy, 2, 1.2);
      sCtx.fillRect(px + 2.5, sy + 6, 2, 1.2);
    }
  }

  // Horizontal reefing bands with hemp gaskets / reef points
  for (const ry of [124, 262, 386]) {
    sCtx.fillStyle = 'rgba(112, 88, 60, 0.24)';
    sCtx.fillRect(0, ry - 3.5, 512, 7);
    sbCtx.fillStyle = '#cfcfcf';
    sbCtx.fillRect(0, ry - 2.5, 512, 5);
    for (let tx = 36; tx < 512; tx += 73) {
      sCtx.fillStyle = 'rgba(68, 50, 34, 0.58)';
      sCtx.fillRect(tx - 1.2, ry, 2.4, 15);
      sbCtx.fillStyle = '#e6e6e6';
      sbCtx.fillRect(tx - 1, ry, 2, 14);
    }
  }

  // Optional heraldic compass-sun emblem on Galleon sails
  if (withCrest) {
    sCtx.save();
    sCtx.translate(256, 245);
    sCtx.strokeStyle = 'rgba(148, 36, 32, 0.62)';
    sCtx.fillStyle = 'rgba(148, 36, 32, 0.56)';
    sCtx.lineWidth = 5;
    sCtx.beginPath();
    sCtx.arc(0, 0, 74, 0, Math.PI * 2);
    sCtx.stroke();

    for (let a = 0; a < 8; a++) {
      sCtx.save();
      sCtx.rotate((a * Math.PI) / 4);
      sCtx.beginPath();
      sCtx.moveTo(0, a % 2 === 0 ? -92 : -68);
      sCtx.lineTo(11, -18);
      sCtx.lineTo(0, -24);
      sCtx.lineTo(-11, -18);
      sCtx.closePath();
      sCtx.fill();
      sCtx.restore();
    }

    sCtx.fillStyle = 'rgba(198, 134, 42, 0.64)';
    sCtx.beginPath();
    sCtx.arc(0, 0, 24, 0, Math.PI * 2);
    sCtx.fill();
    sCtx.restore();
  }

  // Heavy tarred bolt-rope border + reinforced corner cringles
  sCtx.strokeStyle = 'rgba(104, 78, 48, 0.52)';
  sCtx.lineWidth = 11;
  sCtx.strokeRect(5.5, 5.5, 501, 501);
  sbCtx.strokeStyle = '#dcdcdc';
  sbCtx.lineWidth = 9;
  sbCtx.strokeRect(4.5, 4.5, 503, 503);

  return [sailC, sbC, srC];
}

export function createShipTextures(): ShipTextureBundle {
  // 1. Weathered Oak Hull Planks
  const [woodC, woodBC, woodRC] = drawOakPlanks(512, 512, 12, {
    baseR: 152,
    baseG: 116,
    baseB: 86,
  });
  const woodMap = finalizeTexture(woodC, THREE.SRGBColorSpace, 2, 2);
  const woodBump = finalizeTexture(woodBC, THREE.NoColorSpace, 2, 2);
  const woodRoughness = finalizeTexture(woodRC, THREE.NoColorSpace, 2, 2);

  // 2. Bleached Salt-washed Teak Deck Planking (narrow planks oriented fore-to-aft)
  const [deckC, deckBC, deckRC] = drawOakPlanks(512, 512, 18, {
    baseR: 176,
    baseG: 146,
    baseB: 108,
    vertical: true,
    bleached: true,
  });
  const deckMap = finalizeTexture(deckC, THREE.SRGBColorSpace, 3, 5);
  const deckBump = finalizeTexture(deckBC, THREE.NoColorSpace, 3, 5);
  const deckRoughness = finalizeTexture(deckRC, THREE.NoColorSpace, 3, 5);

  // 3. Spruce Masts & Yards with Tarred Rope Woolding Bands
  const [mastC, mCtx] = makeCanvas(256, 512);
  const [mastBC, mbCtx] = makeCanvas(256, 512);
  mCtx.fillStyle = '#8b623f';
  mCtx.fillRect(0, 0, 256, 512);
  mbCtx.fillStyle = '#999999';
  mbCtx.fillRect(0, 0, 256, 512);
  for (let x = 0; x < 256; x += 4) {
    const shade = Math.sin(x * 0.25) * 10;
    mCtx.fillStyle = `rgb(${Math.round(138 + shade)},${Math.round(96 + shade * 0.7)},${Math.round(62 + shade * 0.5)})`;
    mCtx.fillRect(x, 0, 3, 512);
    mbCtx.fillStyle = x % 8 === 0 ? '#787878' : '#b2b2b2';
    mbCtx.fillRect(x, 0, 2, 512);
  }
  for (const bandY of [78, 178, 290, 405]) {
    mCtx.fillStyle = '#251a12';
    mCtx.fillRect(0, bandY, 256, 18);
    mbCtx.fillStyle = '#dcdcdc';
    for (let wy = bandY + 2; wy < bandY + 17; wy += 4) {
      mbCtx.fillRect(0, wy, 256, 2);
      mCtx.fillStyle = 'rgba(210,165,110,0.16)';
      mCtx.fillRect(0, wy, 256, 1.5);
    }
  }
  const mastMap = finalizeTexture(mastC, THREE.SRGBColorSpace, 1, 2);
  const mastBump = finalizeTexture(mastBC, THREE.NoColorSpace, 1, 2);

  // 4. Brushed Maritime Brass / Bronze + Patina
  const [brassC, brCtx] = makeCanvas(256, 256);
  const [brassBC, brbCtx] = makeCanvas(256, 256);
  const [brassRC, brrCtx] = makeCanvas(256, 256);
  brCtx.fillStyle = '#cf9e42';
  brCtx.fillRect(0, 0, 256, 256);
  brbCtx.fillStyle = '#9a9a9a';
  brbCtx.fillRect(0, 0, 256, 256);
  brrCtx.fillStyle = '#525252';
  brrCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 256; i += 2) {
    const v = Math.sin(i * 0.37) * 14;
    brCtx.fillStyle = `rgb(${Math.round(208 + v)},${Math.round(158 + v * 0.85)},${Math.round(66 + v * 0.5)})`;
    brCtx.fillRect(0, i, 256, 1.5);
    brbCtx.fillStyle = i % 4 === 0 ? '#858585' : '#adadad';
    brbCtx.fillRect(0, i, 256, 1.2);
    brrCtx.fillStyle = i % 6 === 0 ? '#686868' : '#444444';
    brrCtx.fillRect(0, i, 256, 1.5);
  }
  const brassMap = finalizeTexture(brassC, THREE.SRGBColorSpace, 2, 2);
  const brassBump = finalizeTexture(brassBC, THREE.NoColorSpace, 2, 2);
  const brassRoughness = finalizeTexture(brassRC, THREE.NoColorSpace, 2, 2);

  // 5. Hammered Wrought Iron (Cannons, Anchors, Gratings)
  const [ironC, irCtx] = makeCanvas(256, 256);
  const [ironBC, irbCtx] = makeCanvas(256, 256);
  irCtx.fillStyle = '#383d45';
  irCtx.fillRect(0, 0, 256, 256);
  irbCtx.fillStyle = '#8e8e8e';
  irbCtx.fillRect(0, 0, 256, 256);
  for (let p = 0; p < 340; p++) {
    const px = (p * 73) % 256;
    const py = (p * 137) % 256;
    const rad = 1.5 + (p % 4);
    irCtx.fillStyle = p % 2 === 0 ? 'rgba(22,25,30,0.45)' : 'rgba(92,102,114,0.28)';
    irCtx.beginPath();
    irCtx.arc(px, py, rad, 0, Math.PI * 2);
    irCtx.fill();
    irbCtx.fillStyle = p % 2 === 0 ? '#5a5a5a' : '#b8b8b8';
    irbCtx.beginPath();
    irbCtx.arc(px, py, rad, 0, Math.PI * 2);
    irbCtx.fill();
  }
  const ironMap = finalizeTexture(ironC, THREE.SRGBColorSpace, 2, 2);
  const ironBump = finalizeTexture(ironBC, THREE.NoColorSpace, 2, 2);

  // 6. Stitched Sail Canvas (Frigate clean + Galleon crested)
  const [sailC, sbC, srC] = drawSailCanvas(false);
  const [galleonSailC] = drawSailCanvas(true);
  const sailMap = finalizeTexture(sailC, THREE.SRGBColorSpace, 1, 1);
  const galleonSailMap = finalizeTexture(galleonSailC, THREE.SRGBColorSpace, 1, 1);
  const sailBump = finalizeTexture(sbC, THREE.NoColorSpace, 1, 1);
  const sailRoughness = finalizeTexture(srC, THREE.NoColorSpace, 1, 1);

  // 7. Mullioned Glowing Stern Cabin Windows
  const [winC, winCtx] = makeCanvas(256, 128);
  const wGrad = winCtx.createRadialGradient(128, 64, 10, 128, 64, 145);
  wGrad.addColorStop(0, '#ffeba3');
  wGrad.addColorStop(0.55, '#ffb74a');
  wGrad.addColorStop(1, '#c46a16');
  winCtx.fillStyle = wGrad;
  winCtx.fillRect(0, 0, 256, 128);

  winCtx.strokeStyle = '#24140b';
  winCtx.lineWidth = 8;
  winCtx.strokeRect(4, 4, 248, 120);
  for (let x = 42; x < 240; x += 42) {
    winCtx.beginPath();
    winCtx.moveTo(x, 0);
    winCtx.lineTo(x, 128);
    winCtx.stroke();
  }
  winCtx.lineWidth = 5;
  winCtx.beginPath();
  winCtx.moveTo(0, 64);
  winCtx.lineTo(256, 64);
  winCtx.stroke();
  const cabinWindowMap = finalizeTexture(winC, THREE.SRGBColorSpace, 1, 1, true);

  // 8. Woven Maritime Flags
  const makeFlag = (c1: string, c2: string, stripe: string) => {
    const [fc, fCtx] = makeCanvas(256, 128);
    const fg = fCtx.createLinearGradient(0, 0, 256, 0);
    fg.addColorStop(0, c1);
    fg.addColorStop(1, c2);
    fCtx.fillStyle = fg;
    fCtx.fillRect(0, 0, 256, 128);
    fCtx.fillStyle = stripe;
    fCtx.fillRect(0, 50, 256, 28);
    fCtx.fillStyle = 'rgba(0,0,0,0.08)';
    for (let x = 0; x < 256; x += 3) {
      fCtx.fillRect(x, 0, 1, 128);
    }
    fCtx.strokeStyle = 'rgba(245, 205, 110, 0.8)';
    fCtx.lineWidth = 6;
    fCtx.strokeRect(3, 3, 250, 122);
    return finalizeTexture(fc, THREE.SRGBColorSpace, 1, 1, true);
  };

  const flagFrigateMap = makeFlag('#8e1b1b', '#c63628', '#e8ba4c');
  const flagGalleonMap = makeFlag('#4f1426', '#911f35', '#f2c14e');

  const allTextures = [
    woodMap,
    woodBump,
    woodRoughness,
    deckMap,
    deckBump,
    deckRoughness,
    mastMap,
    mastBump,
    brassMap,
    brassBump,
    brassRoughness,
    ironMap,
    ironBump,
    sailMap,
    galleonSailMap,
    sailBump,
    sailRoughness,
    cabinWindowMap,
    flagFrigateMap,
    flagGalleonMap,
  ];

  return {
    woodMap,
    woodBump,
    woodRoughness,
    deckMap,
    deckBump,
    deckRoughness,
    mastMap,
    mastBump,
    brassMap,
    brassBump,
    brassRoughness,
    ironMap,
    ironBump,
    sailMap,
    galleonSailMap,
    sailBump,
    sailRoughness,
    cabinWindowMap,
    flagFrigateMap,
    flagGalleonMap,
    setAnisotropy: (value: number) => {
      const clamped = Math.max(1, value);
      for (const tex of allTextures) {
        if (tex.anisotropy !== clamped) {
          tex.anisotropy = clamped;
          tex.needsUpdate = true;
        }
      }
    },
    dispose: () => {
      for (const tex of allTextures) {
        tex.dispose();
      }
    },
  };
}
