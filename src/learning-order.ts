import { elements } from './elements.ts';

// JetPunk “Name All 118 Elements” answer stats, retrieved 2026-12-30.
// Descending correct rate; ties retain the source's displayed order. See ATTRIBUTIONS.md.
const rankedAtomicNumbers = [
  1, 8, 2, 6, 79, 7, 47, 26, 3, 10, 11, 19, 29, 12, 5,
  18, 13, 4, 17, 20, 9, 16, 92, 30, 15, 14, 54, 22, 82, 50,
  25, 80, 28, 27, 53, 36, 94, 99, 78, 86, 35, 32, 88, 33, 87,
  24, 31, 74, 56, 34, 23, 55, 98, 21, 37, 39, 95, 46, 84, 38,
  96, 48, 49, 93, 40, 51, 83, 77, 45, 85, 42, 104, 76, 81, 90,
  107, 63, 89, 72, 57, 41, 118, 52, 70, 101, 43, 58, 44, 97, 103,
  115, 102, 75, 117, 68, 60, 73, 116, 106, 112, 100, 59, 61, 62, 65,
  69, 110, 105, 64, 108, 67, 71, 113, 91, 66, 114, 109, 111,
];

export const learningOrder = Object.freeze(rankedAtomicNumbers.map(number => elements[number - 1].code));
