// Metres, kg/m³ and accelerated scene seconds. Tuned for the scene, not a burn-time reference.
export const FUELS = {
  twig: { label: '小枝', hint: '火つきが早く、短く燃える', radius: 0.016, length: 0.29, density: 440, ignition: 0.45, duration: 24, material: 0 },
  pine: { label: '針葉樹', hint: '軽く、勢いよく燃える', radius: 0.038, length: 0.40, density: 420, ignition: 1.4, duration: 76, material: 1 },
  oak:  { label: '広葉樹', hint: '重く、ゆっくり燃える', radius: 0.046, length: 0.43, density: 720, ignition: 3.8, duration: 134, material: 2 },
  round: { label: '丸太', hint: '太く、火持ちが長い', radius: 0.065, length: 0.49, density: 630, ignition: 6.2, duration: 186, material: 3 },
};

// Shared perimeter hearth stones (mirrors mapHearthStones in shaders/wood.js).
export const STONES = [
  { center: [-0.34, -0.032, -0.26], radii: [0.064, 0.026, 0.048] },
  { center: [ 0.28, -0.033, -0.24], radii: [0.058, 0.024, 0.042] },
  { center: [-0.43, -0.034,  0.08], radii: [0.048, 0.022, 0.038] },
  { center: [ 0.42, -0.035,  0.14], radii: [0.056, 0.023, 0.045] },
];

// Natural foreground beach firewood stock slots (one per species).
// Adapts smoothly between wide desktop shores and narrow portrait phone screens
// so all 4 species stay comfortably within reach without crowding the fire.
export function getStockLayout(aspect = 1.6) {
  if (aspect < 0.85) {
    // Portrait phone: compact staggered foreground rows that stay sharp in focus and inside frame
    return [
      { slot: 0, kind: 'twig',  x: -0.23, z: -0.54, yaw:  0.22 },
      { slot: 1, kind: 'pine',  x:  0.21, z: -0.52, yaw: -0.26 },
      { slot: 2, kind: 'oak',   x: -0.20, z: -0.70, yaw:  0.14 },
      { slot: 3, kind: 'round', x:  0.08, z: -0.85, yaw: -0.08 },
    ];
  }
  // Landscape / desktop: cleanly separated left/right pairs in perspective with generous sand margins
  const side = Math.min(0.86, Math.max(0.68, aspect * 0.52));
  return [
    { slot: 0, kind: 'twig',  x: -side * 0.84, z: -0.48, yaw:  0.16 },
    { slot: 1, kind: 'pine',  x: -side * 0.96, z: -0.06, yaw:  0.24 },
    { slot: 2, kind: 'oak',   x:  side * 0.98, z: -0.04, yaw: -0.26 },
    { slot: 3, kind: 'round', x:  side * 0.88, z: -0.52, yaw: -0.14 },
  ];
}

// Loose crib over the coal bed, with leaning side pieces and kindling.
// The solver settles this once before the first frame. No pinned endpoints.
export const PILE = [
  // species, first end, second end, radius, consumed fraction
  ['oak', [-0.18, 0.066,-0.24], [-0.14, 0.066, 0.24], 0.052, 0.22],
  ['pine',[ 0.16, 0.065,-0.22], [ 0.19, 0.065, 0.25], 0.049, 0.40],
  ['pine',[-0.26, 0.17,-0.12], [ 0.25, 0.17,-0.15], 0.043, 0.32],
  ['oak', [-0.24, 0.17, 0.13], [ 0.23, 0.17, 0.11], 0.047, 0.15],
  ['pine',[-0.10, 0.25,-0.18], [-0.075,0.25, 0.22], 0.042, 0.43],
  ['oak', [ 0.11, 0.25,-0.19], [ 0.076,0.25, 0.21], 0.046, 0.18],
  ['pine',[-0.21, 0.34, 0.04], [ 0.17, 0.34,-0.05], 0.038, 0.21],
  ['oak', [-0.49, 0.06,-0.10], [-0.18, 0.34,-0.025], 0.051, 0.12],
  ['pine',[ 0.48, 0.06,-0.16], [ 0.17, 0.34, 0.03], 0.044, 0.24],
  ['twig',[-0.23, 0.40,-0.11], [ 0.13, 0.40,-0.08], 0.020, 0.33],
  ['twig',[-0.12, 0.45,-0.13], [ 0.15, 0.45, 0.11], 0.017, 0.24],
  ['twig',[-0.14, 0.49, 0.08], [ 0.16, 0.49,-0.04], 0.015, 0.42],
  ['twig',[-0.28, 0.055,-0.33],[-0.07, 0.31,-0.14], 0.022, 0.14],
  ['twig',[ 0.32, 0.055,-0.34],[ 0.08, 0.30,-0.19], 0.018, 0.11],
];
