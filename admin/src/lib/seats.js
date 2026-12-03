const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** The order people count in: F2 before F10, Screen 2 before Screen 10. */
export const byNumber = (a, b) => collator.compare(a, b);

/** The row letters of a seat number ("S1-F12" and "F12" are in row "F"); empty for a name without that shape. */
export const rowOf = (number) => /([A-Za-z]+)[\s-]*\d+$/.exec(String(number))?.[1].toUpperCase() ?? '';

/** Whether an area's name reads like a screen ("Screen 2", "Audi 1"), not one left over from tables ("Indoor"). */
export const isScreenName = (name) => /^(screen|audi|hall)\b/i.test(name);

/** The screen to show first: the first that reads like one. */
export const firstScreen = (screens) => screens.find(isScreenName) ?? screens[0] ?? '';

/** Whether an area's name reads like a wing of a building ("Wing A", "Main wing"). */
export const isWingName = (name) => /\bwing\b/i.test(name);

export const firstWing = (wings) => wings.find(isWingName) ?? wings[0] ?? '';

/** Floors in the order people count them: ground first, then 1, 2 … 10; offices with a name of their own last. */
export const byFloor = (a, b) => {
  const rank = (floor) => (floor === 'G' ? 0 : floor === '' ? Infinity : Number(floor));
  return rank(a) - rank(b);
};
