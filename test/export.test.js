import { test } from 'node:test';
import assert from 'node:assert/strict';
import { F, reset } from './helpers.js';

test('Excel eksport: v2 varaqlar (Yozuvlar, Qarzlar, Oyliklar, Maqsad)', async () => {
  await reset();
  const { exportXlsx } = await import('../src/export.js');
  const ExcelJS = (await import('exceljs')).default;
  await F.setSalary('2026-11', 3500000, '');
  await F.saveGoal({ name: 'PC', target: 1000000 });
  await F.addGoalMove({ dir: 'in', amount: 200000, date: '2026-11-20' });
  await F.createDebt({ person: 'Temur', direction: 'took', amount: 100000, reason: "Yo'l" });
  await F.addTx({ type: 'expense', amount: 25000, category_id: (await F.fallbackCategory('expense')).id, note: 'test' });
  const buf = await exportXlsx();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Yozuvlar', 'Qarzlar', 'Oyliklar', 'Maqsad']);
  assert.equal(wb.getWorksheet('Oyliklar').getRow(2).getCell(2).value, 3500000);
  assert.equal(wb.getWorksheet('Qarzlar').getRow(2).getCell(8).value, "Yo'l");
});
