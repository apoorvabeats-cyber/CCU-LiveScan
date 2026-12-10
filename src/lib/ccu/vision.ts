import type { VisionSignal } from "./types.ts";

export type Frame = {
  data: Uint8ClampedArray;
  width: number;
  height: number;
};

export type RegionBox = {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

/** Normalized boxes. Sides are frame sides, not anatomical left and right. */
export const REGION_BOXES: RegionBox[] = [
  { id: "face", label: "Face", x: 0.3, y: 0.02, w: 0.4, h: 0.16 },
  { id: "chest", label: "Chest", x: 0.25, y: 0.2, w: 0.5, h: 0.18 },
  { id: "abdomen", label: "Abdomen", x: 0.28, y: 0.4, w: 0.44, h: 0.14 },
  { id: "armL", label: "Frame-left arm", x: 0.02, y: 0.22, w: 0.2, h: 0.32 },
  { id: "armR", label: "Frame-right arm", x: 0.78, y: 0.22, w: 0.2, h: 0.32 },
  { id: "legL", label: "Frame-left lower limb", x: 0.16, y: 0.58, w: 0.3, h: 0.4 },
  { id: "legR", label: "Frame-right lower limb", x: 0.54, y: 0.58, w: 0.3, h: 0.4 },
];

type RegionStat = {
  box: RegionBox;
  count: number;
  redFraction: number;
  blueFraction: number;
  yellowFraction: number;
};

function isRed(r: number, g: number, b: number): boolean {
  return r > 120 && g < 130 && b < 130 && r > g + 50 && r > b + 50;
}

function isBlue(r: number, g: number, b: number): boolean {
  return b > 70 && r > 25 && b > r * 1.15 && b > g * 1.05;
}

function isYellow(r: number, g: number, b: number): boolean {
  return r > 90 && g > 75 && g > b + 28 && b < g * 0.78 && r < g * 1.4;
}

function statsFor(frame: Frame): { regions: RegionStat[]; sampled: number } {
  const { data, width, height } = frame;
  const regions: RegionStat[] = REGION_BOXES.map((box) => ({
    box,
    count: 0,
    redFraction: 0,
    blueFraction: 0,
    yellowFraction: 0,
  }));
  const reds = regions.map(() => 0);
  const blues = regions.map(() => 0);
  const yellows = regions.map(() => 0);
  let sampled = 0;
  const step = 2;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const nx = x / width;
      const ny = y / height;
      const i = (y * width + x) * 4;
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      sampled += 1;
      for (let k = 0; k < regions.length; k += 1) {
        const box = regions[k].box;
        if (nx < box.x || ny < box.y || nx >= box.x + box.w || ny >= box.y + box.h) continue;
        regions[k].count += 1;
        if (isRed(r, g, b)) reds[k] += 1;
        if (isBlue(r, g, b)) blues[k] += 1;
        if (isYellow(r, g, b)) yellows[k] += 1;
      }
    }
  }
  regions.forEach((region, k) => {
    const n = Math.max(1, region.count);
    region.redFraction = reds[k] / n;
    region.blueFraction = blues[k] / n;
    region.yellowFraction = yellows[k] / n;
  });
  return { regions, sampled };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * On-device frame classifier. It reports color signals only.
 * It never names a disease and it never reports swelling.
 */
export function classifyFrame(frame: Frame): { signals: VisionSignal[]; latencyMs: number; sampledPixels: number } {
  const started = performance.now();
  const { regions, sampled } = statsFor(frame);
  const signals: VisionSignal[] = [];
  const redFractions = regions.map((region) => region.redFraction);
  const redMedian = median(redFractions);
  const redHits = regions.filter((region) => region.redFraction > 0.45);
  const globalRed = redHits.length >= 5;
  if (!globalRed) {
    for (const region of regions) {
      if (region.redFraction > 0.45 && region.redFraction > redMedian + 0.22) {
        signals.push({
          key: `vision.erythema.${region.box.id}`,
          label: "Possible erythema",
          detail: `Red-dominant color in the ${region.box.label.toLowerCase()} region. Color is not a diagnosis of infection.`,
          region: region.box.label,
          strength: Math.round(region.redFraction * 100) / 100,
          urgent: false,
        });
      }
    }
    const legL = regions.find((region) => region.box.id === "legL");
    const legR = regions.find((region) => region.box.id === "legR");
    if (legL && legR) {
      const delta = Math.abs(legL.redFraction - legR.redFraction);
      const hotter = legL.redFraction > legR.redFraction ? legL : legR;
      if (delta > 0.28 && hotter.redFraction > 0.45) {
        signals.push({
          key: "vision.asymmetry.legs",
          label: "Unilateral color difference",
          detail: `The ${hotter.box.label.toLowerCase()} is redder than the opposite side of the frame. This is not a measurement of swelling, and frame-left is not anatomical left.`,
          region: hotter.box.label,
          strength: Math.round(delta * 100) / 100,
          urgent: false,
        });
      }
    }
  }

  const blueHits = regions.filter((region) => region.blueFraction > 0.35);
  const face = regions.find((region) => region.box.id === "face");
  const chest = regions.find((region) => region.box.id === "chest");
  if (face && chest && blueHits.length < 4 && face.blueFraction > 0.4 && chest.blueFraction < 0.15) {
    signals.push({
      key: "vision.cyanosis.face",
      label: "Possible central cyanosis",
      detail: "The face region is blue-dominant compared with the chest. Light, clothing, and a screen can mimic this. It is suspected, not confirmed.",
      region: "Face",
      strength: Math.round(face.blueFraction * 100) / 100,
      urgent: true,
    });
  }

  const yellowHits = regions.filter((region) => region.yellowFraction > 0.4);
  if (
    face &&
    chest &&
    yellowHits.length < 5 &&
    face.yellowFraction > 0.4 &&
    chest.yellowFraction > 0.3
  ) {
    signals.push({
      key: "vision.jaundice.skin",
      label: "Possible jaundice",
      detail: "Yellow-dominant color over face and chest. Warm light can mimic this. It is suspected, not confirmed.",
      region: "Face and chest",
      strength: Math.round(face.yellowFraction * 100) / 100,
      urgent: false,
    });
  }

  const latencyMs = Math.round((performance.now() - started) * 10) / 10;
  return { signals, latencyMs, sampledPixels: sampled };
}
