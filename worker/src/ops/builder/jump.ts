/** One whole website has cost about CA$12 and one build pauses at about CA$22 (spend.ts), so a day under this is ordinary use. */
export const DAY_CAD = 25;
/** This many times a usual day is a jump. */
export const TIMES = 3;
/** Canadian dollars a day, the newest first. A usual day is the average of the others. */
export const jumped = (days: number[], least = DAY_CAD) => {
  const rest = days.slice(1), usual = rest.reduce((a, b) => a + b, 0) / Math.max(1, rest.length);
  return { usual, jump: days[0] >= least && days[0] >= TIMES * usual };
};
