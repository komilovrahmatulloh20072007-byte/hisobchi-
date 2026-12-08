import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../src/parse.js';

const like = (text, expected) => {
  const p = parse(text);
  for (const [k, v] of Object.entries(expected)) assert.deepEqual(p?.[k], v, `${text} → ${k}: ${JSON.stringify(p)}`);
};

test('kirim/chiqim', () => {
  like('25k taksi', { kind: 'tx', type: null, amount: 25000, note: 'taksi' });
  like('-25 000 ovqat', { kind: 'tx', type: 'expense', amount: 25000 });
  like('+300$ freelance', { kind: 'tx', type: 'income', amount: 300, currency: 'USD' });
  like('1.2mln telefon', { kind: 'tx', amount: 1200000 });
});

test('qarz: ism va sabab', () => {
  like("qarz oldim Temur 200000 yo'l kira uchun", { kind: 'debt', action: 'take', person: 'Temur', reason: "yo'l kira", amount: 200000 });
  like("qarz oldim Temurdan 200000, yo'l kira", { person: 'Temur', reason: "yo'l kira" });
  like('qarz oldim Aziz aka 500k telefon uchun', { person: 'Aziz aka', reason: 'telefon', amount: 500000 });
  like('qarz oldim Aziz Karimov 500000', { person: 'Aziz Karimov', reason: '' });
  like('qarz berdim Sardorga 300k 20-dek', { action: 'give', person: 'Sardor', amount: 300000 });
  assert.match(parse('qarz berdim Sardorga 300k 20-dek').due, /^\d{4}-12-20$/);
  like('qaytardim Aziz 200000', { action: 'repay', person: 'Aziz', amount: 200000 });
  like('qaytdi Sardor 100000', { action: 'return', person: 'Sardor' });
});

test('/edit va "oxirgisini ... qil"', () => {
  like('/edit 30000', { kind: 'edit', amount: 30000, category: null });
  like('/edit ovqat', { kind: 'edit', amount: null, category: 'ovqat' });
  like('/edit', { kind: 'edit', amount: null, category: null });
  like('oxirgisini 30000 qil', { kind: 'edit', amount: 30000 });
  like('oxirgisini ovqat qil', { kind: 'edit', category: 'ovqat' });
  like('oxirgi marta 25000 taksi', { kind: 'tx' }); // "qil"siz — oddiy yozuv
});

test('maqsad (va eski xazna buyruqlari)', () => {
  like('maqsad 200000', { kind: 'goal', dir: 'in', amount: 200000 });
  like('maqsadga 1mln', { kind: 'goal', dir: 'in', amount: 1000000 });
  like('maqsaddan 100000', { kind: 'goal', dir: 'out', amount: 100000 });
  like('xaznaga 200k', { kind: 'goal', dir: 'in', amount: 200000 });
  like('xaznadan 50k', { kind: 'goal', dir: 'out' });
  like('maqsad', { kind: 'error' });
});

test('oylik', () => {
  like('oylik 3500000', { kind: 'salary', amount: 3500000, note: '' });
  like('+3.5mln oylik', { kind: 'salary', amount: 3500000 });
  like('oylik tushdi 3 350 000 (jarima bor)', { kind: 'salary', amount: 3350000, note: 'jarima bor' });
  like('maosh 4mln', { kind: 'salary', amount: 4000000 });
  like('-50000 oylik obuna', { kind: 'tx', type: 'expense' }); // minus — chiqim
});
