import editDistance from 'damerau-levenshtein';

export type ChemicalElement = {
  readonly code: string;
  readonly name: string;
  readonly number: number;
  readonly symbol: string;
  readonly aliases: readonly string[];
};

// IUPAC periodic table (4 May 2022), in atomic-number order. Alternate English spellings follow the name.
// https://iupac.org/what-we-do/periodic-table-of-elements/
const rows: readonly (readonly [symbol: string, name: string, ...aliases: string[]])[] = [
  ['H', 'Hydrogen'],
  ['He', 'Helium'],
  ['Li', 'Lithium'],
  ['Be', 'Beryllium'],
  ['B', 'Boron'],
  ['C', 'Carbon'],
  ['N', 'Nitrogen'],
  ['O', 'Oxygen'],
  ['F', 'Fluorine'],
  ['Ne', 'Neon'],
  ['Na', 'Sodium'],
  ['Mg', 'Magnesium'],
  ['Al', 'Aluminium', 'Aluminum'],
  ['Si', 'Silicon'],
  ['P', 'Phosphorus'],
  ['S', 'Sulfur', 'Sulphur'],
  ['Cl', 'Chlorine'],
  ['Ar', 'Argon'],
  ['K', 'Potassium'],
  ['Ca', 'Calcium'],
  ['Sc', 'Scandium'],
  ['Ti', 'Titanium'],
  ['V', 'Vanadium'],
  ['Cr', 'Chromium'],
  ['Mn', 'Manganese'],
  ['Fe', 'Iron'],
  ['Co', 'Cobalt'],
  ['Ni', 'Nickel'],
  ['Cu', 'Copper'],
  ['Zn', 'Zinc'],
  ['Ga', 'Gallium'],
  ['Ge', 'Germanium'],
  ['As', 'Arsenic'],
  ['Se', 'Selenium'],
  ['Br', 'Bromine'],
  ['Kr', 'Krypton'],
  ['Rb', 'Rubidium'],
  ['Sr', 'Strontium'],
  ['Y', 'Yttrium'],
  ['Zr', 'Zirconium'],
  ['Nb', 'Niobium'],
  ['Mo', 'Molybdenum'],
  ['Tc', 'Technetium'],
  ['Ru', 'Ruthenium'],
  ['Rh', 'Rhodium'],
  ['Pd', 'Palladium'],
  ['Ag', 'Silver'],
  ['Cd', 'Cadmium'],
  ['In', 'Indium'],
  ['Sn', 'Tin'],
  ['Sb', 'Antimony'],
  ['Te', 'Tellurium'],
  ['I', 'Iodine'],
  ['Xe', 'Xenon'],
  ['Cs', 'Caesium', 'Cesium'],
  ['Ba', 'Barium'],
  ['La', 'Lanthanum'],
  ['Ce', 'Cerium'],
  ['Pr', 'Praseodymium'],
  ['Nd', 'Neodymium'],
  ['Pm', 'Promethium'],
  ['Sm', 'Samarium'],
  ['Eu', 'Europium'],
  ['Gd', 'Gadolinium'],
  ['Tb', 'Terbium'],
  ['Dy', 'Dysprosium'],
  ['Ho', 'Holmium'],
  ['Er', 'Erbium'],
  ['Tm', 'Thulium'],
  ['Yb', 'Ytterbium'],
  ['Lu', 'Lutetium'],
  ['Hf', 'Hafnium'],
  ['Ta', 'Tantalum'],
  ['W', 'Tungsten'],
  ['Re', 'Rhenium'],
  ['Os', 'Osmium'],
  ['Ir', 'Iridium'],
  ['Pt', 'Platinum'],
  ['Au', 'Gold'],
  ['Hg', 'Mercury'],
  ['Tl', 'Thallium'],
  ['Pb', 'Lead'],
  ['Bi', 'Bismuth'],
  ['Po', 'Polonium'],
  ['At', 'Astatine'],
  ['Rn', 'Radon'],
  ['Fr', 'Francium'],
  ['Ra', 'Radium'],
  ['Ac', 'Actinium'],
  ['Th', 'Thorium'],
  ['Pa', 'Protactinium'],
  ['U', 'Uranium'],
  ['Np', 'Neptunium'],
  ['Pu', 'Plutonium'],
  ['Am', 'Americium'],
  ['Cm', 'Curium'],
  ['Bk', 'Berkelium'],
  ['Cf', 'Californium'],
  ['Es', 'Einsteinium'],
  ['Fm', 'Fermium'],
  ['Md', 'Mendelevium'],
  ['No', 'Nobelium'],
  ['Lr', 'Lawrencium'],
  ['Rf', 'Rutherfordium'],
  ['Db', 'Dubnium'],
  ['Sg', 'Seaborgium'],
  ['Bh', 'Bohrium'],
  ['Hs', 'Hassium'],
  ['Mt', 'Meitnerium'],
  ['Ds', 'Darmstadtium'],
  ['Rg', 'Roentgenium'],
  ['Cn', 'Copernicium'],
  ['Nh', 'Nihonium'],
  ['Fl', 'Flerovium'],
  ['Mc', 'Moscovium'],
  ['Lv', 'Livermorium'],
  ['Ts', 'Tennessine'],
  ['Og', 'Oganesson'],
];

export const elements: readonly ChemicalElement[] = Object.freeze(rows.map(([symbol, name, ...aliases], i) =>
  Object.freeze({ code: name.toLowerCase(), name, number: i + 1, symbol, aliases: Object.freeze(aliases) }),
));

// Name matching adapted from Will Lynas's Counties and flag-practice (MIT).
function normalize(text: string) {
  const folded = text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '');
  if (!/[\p{L}\p{N}]/u.test(folded)) return '';
  const normalized = folded
    .replace(/['‘’ʼ]/gu, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return /^(?:[a-z] ){1,}[a-z]$/u.test(normalized) ? normalized.replaceAll(' ', '') : normalized;
}

const searchIndex = elements.map(element => ({
  element,
  name: normalize(element.name),
  aliases: element.aliases.map(normalize),
}));

function queryKey(query: unknown) {
  return typeof query === 'string' ? normalize(query) : '';
}

export function resolveElement(query: unknown): ChemicalElement | null {
  const needle = queryKey(query);
  if (!needle) return null;
  const matches = searchIndex.filter(({ name, aliases }) => name === needle || aliases.includes(needle));
  return matches.length === 1 ? matches[0].element : null;
}

function matchRank(text: string, query: string) {
  if (text === query) return 0;
  if (text.startsWith(query)) return 2;
  if (text.includes(` ${query}`)) return 4;
  if (text.includes(query)) return 6;
  return Infinity;
}

export function searchElements(query: unknown): { elements: ChemicalElement[]; typoOnly: boolean } {
  const needle = queryKey(query);
  if (!needle) return { elements: [], typoOnly: false };

  const matches = [];
  for (const { element, name, aliases } of searchIndex) {
    let rank = matchRank(name, needle);
    for (const alias of aliases) rank = Math.min(rank, matchRank(alias, needle) + 1);
    if (Number.isFinite(rank)) matches.push({ element, rank });
  }
  matches.sort((a, b) => a.rank - b.rank || a.element.number - b.element.number);
  if (matches.length) return { elements: matches.map(({ element }) => element), typoOnly: false };

  const similar = typoSuggestions(needle);
  return { elements: similar, typoOnly: similar.length > 0 };
}

function typoSuggestions(needle: string): ChemicalElement[] {
  const letters = needle.replaceAll(' ', '').length;
  if (letters < 4 || !/^[\p{L} ]+$/u.test(needle)) return [];

  const matches = [];
  for (const { element, name, aliases } of searchIndex) {
    let distance = Infinity;
    for (const text of [name, ...aliases]) {
      if (text.length < 4) continue;
      const limit = letters >= 8 && text.length >= 8 ? 2 : 1;
      if (Math.abs(text.length - needle.length) > limit) continue;
      const { steps } = editDistance(needle, text);
      if (steps <= limit) distance = Math.min(distance, steps);
    }
    if (Number.isFinite(distance)) matches.push({ element, distance });
  }
  matches.sort((a, b) => a.distance - b.distance || a.element.number - b.element.number);
  return matches.map(({ element }) => element);
}
