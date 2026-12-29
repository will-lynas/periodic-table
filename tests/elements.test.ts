import assert from 'node:assert/strict';
import test from 'node:test';
import { elements, resolveElement, searchElements } from '../src/elements.ts';

const codesFor = (query: unknown) => searchElements(query).elements.map(({ code }) => code);

// Read independently in atomic-number order from the IUPAC periodic table (4 May 2022).
const symbols = `H He
Li Be B C N O F Ne
Na Mg Al Si P S Cl Ar
K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr
Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe
Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn
Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og`.split(/\s+/u);

test('all 118 distinct elements have the correct numbers, symbols and name codes', () => {
  assert.equal(elements.length, 118);
  assert.deepEqual(elements.map(({ number }) => number), Array.from({ length: 118 }, (_, i) => i + 1));
  assert.deepEqual(elements.map(({ symbol }) => symbol), symbols);
  assert.equal(new Set(elements.map(({ code }) => code)).size, 118);
  for (const element of elements) {
    assert.match(element.name, /^[A-Z][a-z]+$/u);
    assert.equal(element.code, element.name.toLowerCase());
    for (const spelling of [element.code, element.name, ...element.aliases]) {
      assert.strictEqual(resolveElement(spelling), element, spelling);
      const result = searchElements(spelling);
      assert.strictEqual(result.elements[0], element, spelling);
      assert.equal(result.typoOnly, false, spelling);
      assert.equal(new Set(result.elements).size, result.elements.length, spelling);
    }
  }
});

test('resolves case, accents, punctuation and UK/US spellings to canonical names', () => {
  for (const [query, name, number] of [
    ['  ＨＹＤＲＯＧＥＮ! ', 'Hydrogen', 1], ['Áluminum', 'Aluminium', 13],
    [' SULPHUR. ', 'Sulfur', 16], ['CESIUM', 'Caesium', 55], ['oganesson', 'Oganesson', 118],
  ] as const) {
    assert.equal(resolveElement(query)?.name, name, query);
    assert.equal(resolveElement(query)?.number, number, query);
  }
});

test('symbols, numbers and partial names do not resolve as answers', () => {
  for (const { number, symbol } of elements) {
    assert.equal(resolveElement(symbol), null, symbol);
    assert.equal(resolveElement(number), null, String(number));
    assert.equal(resolveElement(String(number)), null, String(number));
    assert.deepEqual(searchElements(String(number)), { elements: [], typoOnly: false });
  }
  for (const query of ['hydr', 'alumini', 'H1', '26 Fe', '??', '', null, undefined, {}]) {
    assert.equal(resolveElement(query), null, String(query));
  }
});

test('orders exact matches, then prefixes, then infixes with a stable catalogue order', () => {
  assert.deepEqual(codesFor('tin'), ['tin', 'platinum', 'astatine', 'actinium', 'protactinium']);
  assert.deepEqual(codesFor('rad'), ['radon', 'radium']);
  assert.deepEqual(codesFor('alu'), ['aluminium', 'tantalum']);
  // A symbol can coincide with a name fragment, but never indexes its own element.
  assert.deepEqual(codesFor('Fe'), ['fermium']);
  assert.equal(searchElements('rad').typoOnly, false);
});

test('one- and two-edit typo suggestions never resolve', () => {
  for (const [query, code] of [
    ['hydorgen', 'hydrogen'], ['almunium', 'aluminium'], ['ognaesosn', 'oganesson'], ['sulhpur', 'sulfur'],
  ]) {
    assert.equal(codesFor(query)[0], code, query);
    assert.equal(searchElements(query).typoOnly, true, query);
    assert.equal(resolveElement(query), null, query);
  }
  for (const query of ['Zn', 'Xz', 'f3rrum', '… --', '&', '    ', 26, null, {}, 'a'.repeat(1_000)]) {
    assert.deepEqual(searchElements(query), { elements: [], typoOnly: false }, String(query));
  }
});
