const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const source = fs.readFileSync(path.join(__dirname, '..', 'billing-settlements.js'), 'utf8');
const instrumented = source.replace('})();', 'globalThis.__test = { setDraft: value => { draft = value; }, emailDraft, emailWorkLines, documentHtml };})();');

test('az elszámoló e-mail napi bontásban jeleníti meg a tételeket asztali és mobil küldéskor', async () => {
  let gmail;
  let shared;
  const context = {
    BillingMath: require('../billing-math.js'),
    startOfOfficeWeek: value => value,
    document: { getElementById: () => ({ addEventListener() {}, classList: { toggle() {} } }) },
    window: { addEventListener() {}, open(url) { gmail = new URL(url); return {}; } },
    navigator: { userAgent: 'Desktop', async share(message) { shared = message; } },
    customerDirectory: [],
    worksheets: [],
    loadOfficeWorksheets: async () => true,
    formatHungarianDate: date => date
  };
  vm.runInNewContext(instrumented, context);
  const work = (worksheetId, date, description) => ({ worksheetId, date, address: 'Teszt utca', data: { description, referrerNames: 'Belső ajánló' } });
  const item = (label, unitPrice, sourceWorksheetId, sourceDate) => ({ label, unitPrice, quantity: 1, unit: 'db', divisor: 1, sourceWorksheetId, sourceDate });
  const sources = [
    work('later', '2026-12-08', 'Földmunka'),
    work('early', '2026-11-05', 'Kertkarbantartás'),
    work('same-day', '2026-11-05', 'Fuvarozás')
  ];
  context.__test.setDraft({
    updated_at: '2026-12-08T12:00:00Z', customer_name: 'Teszt ügyfél',
    period_start: '2026-11-05', period_end: '2026-12-08',
    discount_type: 'amount', discount_value: 150,
    source_snapshots: sources, items: [
      item('Föld elszállítás', 8000, 'later'),
      item('Zöldhulladék', 1300, 'early', '2026-12-08'),
      item('Kiegészítő munka', 1100),
      item('Napi kiegészítés', 1000, null, '2026-11-05'),
      item('Fuvar', 10000, 'same-day'),
      item('Régi tétel dátummal', 1200, null, '2026-12-08')
    ]
  });
  await context.__test.emailDraft();
  const body = gmail.searchParams.get('body');
  assert.match(body, /2026-11-05 – Kertkarbantartás\r\nHelyszín: Teszt utca\r\n• Zöldhulladék:[^\r]+\r\n\r\nFuvarozás\r\nHelyszín: Teszt utca\r\n• Fuvar:/);
  assert.match(body, /A nap közös tételei\r\n• Napi kiegészítés:[^\r]+\r\n\r\n2026-12-08 – Földmunka\r\nHelyszín: Teszt utca\r\n• Föld elszállítás:[^\r]+\r\n• Régi tétel dátummal:/);
  assert.match(body, /KIEGÉSZÍTŐ TÉTELEK\r\n• Kiegészítő munka:/);
  assert.match(body, /FIZETENDŐ ÖSSZESEN: 22\s450\sFt/);
  assert.doesNotMatch(body, /Belső ajánló|\r\nTÉTELEK\r\n/);
  assert.equal((body.match(/2026-11-05 – Kertkarbantartás/g) || []).length, 1);
  assert.equal((body.match(/\r\n• /g) || []).length, 6);

  context.navigator.userAgent = 'Android';
  await context.__test.emailDraft();
  assert.equal(shared.text, body);

  const singleDay = context.__test.emailWorkLines([sources[1]], [item('Régi tétel dátum nélkül', 100)]);
  assert.match(singleDay.join('\n'), /Helyszín: Teszt utca\n• Régi tétel dátum nélkül:/);
});

test('a PDF a munkalapok tételeit nap szerint, HTML-escape használatával rendezi', () => {
  const print = { innerHTML: '', hidden: true };
  const context = {
    BillingMath: require('../billing-math.js'),
    startOfOfficeWeek: value => value,
    document: {
      getElementById: id => id === 'printSettlement' ? print : { addEventListener() {} },
      querySelector: () => null
    },
    window: { addEventListener() {} },
    customerDirectory: [],
    formatHungarianDate: date => date.replaceAll('-', '. ') + '.',
    escapeHTML: value => String(value).replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character])
  };
  vm.runInNewContext(instrumented, context);
  const sources = ['A','B','C','D','E','F','G'].map((id, i) => ({
    worksheetId: id, date: '2026-12-0' + (i + 1), address: 'Teszt utca 1.',
    data: { description: 'Kertkarbantartás ' + id + ' <bejárat>', referrerNames: 'Belső ajánló' }
  }));
  const item = (label, sourceWorksheetId = '') => ({ sourceWorksheetId, label, quantity: 1, unit: 'db', unitPrice: 1000, divisor: 1 });
  const items = [...sources].reverse().flatMap(({worksheetId}) => Array.from({length: 9}, (_, i) =>
    item('Anyag ' + worksheetId + '-' + (i + 1), worksheetId)
  ));
  items.push(item('Közös költség'));
  context.__test.setDraft({
    customer_name: 'Teszt ügyfél', period_start: '2026-12-01', period_end: '2026-12-07',
    source_snapshots: sources, items, discount_type: 'amount', discount_value: 1000
  });
  context.__test.documentHtml();
  assert.match(print.innerHTML, /2026\. 12\. 01\.<\/h3>[\s\S]*?Kertkarbantartás A &lt;bejárat&gt;[\s\S]*?Anyag A-1[\s\S]*?2026\. 12\. 02\.<\/h3>[\s\S]*?Anyag B-1/);
  assert.match(print.innerHTML, /Kiegészítő tételek[\s\S]*?Közös költség[\s\S]*?Fizetendő összesen[\s\S]*?63\s000\sFt/);
  assert.doesNotMatch(print.innerHTML, /Belső ajánló|<bejárat>/);

  const fixtureDirectory = process.env.MUNKALAP_PDF_TEST_DIR;
  if (fixtureDirectory) {
    const base = pathToFileURL(path.resolve(__dirname, '..') + path.sep).href;
    fs.writeFileSync(path.join(fixtureDirectory, 'settlement.html'),
      `<!doctype html><html lang="hu"><head><meta charset="utf-8"><base href="${base}"><link rel="stylesheet" href="styles.css"><link rel="stylesheet" href="app-shell.css"></head><body class="print-budget"><main id="printSettlement" class="print-settlement">${print.innerHTML}</main></body></html>`);
  }
});
