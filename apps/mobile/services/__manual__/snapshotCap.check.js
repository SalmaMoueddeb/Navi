/**
 * Run: node services/__manual__/snapshotCap.check.js
 */

const assert = require('assert');
const {
  capElementsForPlan,
  rankElementsForPlan,
  elementPlanScore,
  MAX_ELEMENTS_TO_SEND,
} = require('../calculations/snapshotCap');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('cap keeps in-viewport elements first among plain links', () => {
  const elements = [];
  for (let i = 0; i < 100; i += 1) {
    elements.push({ ref: String(i), tag: 'a', href: `/p/${i}`, inViewport: i >= 90 });
  }
  const capped = capElementsForPlan(elements, 20);
  assert.strictEqual(capped.length, 20);
  assert.ok(capped.slice(0, 10).every((e) => e.inViewport));
});

check('search + submit survive among 100 footer links', () => {
  const elements = [];
  for (let i = 0; i < 100; i += 1) {
    elements.push({
      ref: String(i),
      tag: 'a',
      href: `https://shop.example/footer/${i}`,
      label: `Mentions légales ${i}`,
      inViewport: false,
    });
  }
  elements.push({
    ref: '200',
    tag: 'input',
    type: 'search',
    role: 'searchbox',
    label: 'Rechercher un produit',
    placeholder: 'Recherche',
    inViewport: true,
  });
  elements.push({
    ref: '201',
    tag: 'button',
    type: 'submit',
    label: 'Rechercher',
    inViewport: true,
  });

  const capped = capElementsForPlan(elements, 80);
  const refs = capped.map((e) => String(e.ref));
  assert.ok(refs.includes('200'), 'search field kept');
  assert.ok(refs.includes('201'), 'submit kept');
  assert.ok(elementPlanScore(elements[100]) > elementPlanScore(elements[0]));
});

check('rank is stable under the limit', () => {
  const elements = [
    { ref: '1', tag: 'a', href: '/x', label: 'Footer cookie' },
    { ref: '2', tag: 'input', type: 'search', role: 'searchbox', label: 'Recherche', inViewport: true },
  ];
  const ranked = rankElementsForPlan(elements);
  assert.strictEqual(String(ranked[0].ref), '2');
  assert.strictEqual(capElementsForPlan(elements).length, 2);
  assert.ok(MAX_ELEMENTS_TO_SEND >= 60);
});

check('Afficher les N résultats survives among 100 chrome links', () => {
  const elements = [];
  for (let i = 0; i < 100; i += 1) {
    elements.push({
      ref: String(i),
      tag: 'a',
      href: `/footer/${i}`,
      label: `Lien footer ${i}`,
      inViewport: true,
    });
  }
  elements.push({
    ref: 'apply',
    tag: 'bl-button',
    label: 'Afficher les 838 résultats',
    className: 'facets-popin__btn-search',
    inViewport: true,
  });
  const capped = capElementsForPlan(elements, 80);
  const refs = capped.map((e) => String(e.ref));
  assert.ok(refs.includes('apply'), 'apply filter button must survive cap');
  assert.ok(
    elementPlanScore(elements[100]) > elementPlanScore(elements[0]),
    'apply scores above plain footer links'
  );
});

check('Marque summary and brand checkbox survive the plan cap', () => {
  const elements = [];
  for (let i = 0; i < 100; i += 1) {
    elements.push({
      ref: String(i),
      tag: 'a',
      href: `https://shop.example/p/${i}`,
      label: `Produit ${i}`,
      inViewport: true,
    });
  }
  elements.push({
    ref: 'marque',
    tag: 'summary',
    label: 'Marque',
    inViewport: true,
  });
  elements.push({
    ref: 'bako',
    tag: 'div',
    role: 'checkbox',
    label: 'Bako',
    ariaChecked: 'false',
    inViewport: true,
  });
  const capped = capElementsForPlan(elements, 80);
  const refs = capped.map((e) => String(e.ref));
  assert.ok(refs.includes('marque'), 'Marque opener must survive cap');
  assert.ok(refs.includes('bako'), 'brand checkbox must survive cap');
});

console.log(`\n${checks} checks passed`);
