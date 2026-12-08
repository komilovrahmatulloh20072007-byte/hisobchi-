import ExcelJS from 'exceljs';
import { db } from './db.js';
import { listDebts, goalInfo, goalMoves, TYPE_META, SIGN } from './finance.js';
import { monthLabel } from './util.js';

export async function exportXlsx() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Hisobchi';
  const head = (ws) => {
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16A34A' } };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  };

  const ws = wb.addWorksheet('Yozuvlar');
  ws.columns = [
    { header: 'Sana', key: 'date', width: 20 },
    { header: 'Tur', key: 'type', width: 18 },
    { header: 'Kategoriya', key: 'cat', width: 18 },
    { header: 'Summa', key: 'amount', width: 14 },
    { header: 'Valyuta', key: 'cur', width: 9 },
    { header: "So'mda", key: 'uzs', width: 14 },
    { header: 'Izoh', key: 'note', width: 30 },
  ];
  (await db.all(`SELECT t.*, c.name cat FROM transactions t
    LEFT JOIN categories c ON c.id=t.category_id ORDER BY t.created_at DESC`)).forEach((t) => ws.addRow({
    date: t.created_at, type: TYPE_META[t.type]?.[0] || t.type, cat: t.cat || '',
    amount: t.amount * (SIGN[t.type] || 1), cur: t.currency, uzs: t.amount_uzs * (SIGN[t.type] || 1),
    note: t.note,
  }));
  ws.getColumn('amount').numFmt = '#,##0.##';
  ws.getColumn('uzs').numFmt = '#,##0';
  head(ws);

  const wd = wb.addWorksheet('Qarzlar');
  wd.columns = [
    { header: 'Kim', key: 'person', width: 18 }, { header: 'Yo\'nalish', key: 'dir', width: 14 },
    { header: 'Summa', key: 'amount', width: 14 }, { header: 'Qaytgan', key: 'paid', width: 14 },
    { header: 'Qoldi', key: 'remaining', width: 14 }, { header: 'Muddat', key: 'due', width: 12 },
    { header: 'Holat', key: 'status', width: 10 }, { header: 'Sabab', key: 'reason', width: 26 },
  ];
  (await listDebts()).forEach((d) => wd.addRow({
    person: d.person, dir: d.direction === 'took' ? 'Men oldim' : 'Men berdim', amount: d.amount,
    paid: d.paid, remaining: d.remaining, due: d.due_date || '', status: d.remaining > 0 ? 'Ochiq' : 'Yopilgan', reason: d.reason || '',
  }));
  head(wd);

  const wsal = wb.addWorksheet('Oyliklar');
  wsal.columns = [{ header: 'Oy', key: 'm', width: 16 }, { header: 'Summa', key: 'a', width: 14 }, { header: 'Izoh', key: 'n', width: 30 }];
  (await db.all('SELECT * FROM salaries ORDER BY month DESC')).forEach((x) => wsal.addRow({ m: monthLabel(x.month), a: x.amount, n: x.note || '' }));
  wsal.getColumn('a').numFmt = '#,##0';
  head(wsal);

  const wg = wb.addWorksheet('Maqsad');
  const g = await goalInfo();
  wg.columns = [{ header: 'Sana', key: 'd', width: 14 }, { header: 'Amal', key: 't', width: 16 }, { header: 'Summa', key: 'a', width: 14 }, { header: 'Izoh', key: 'n', width: 30 }];
  if (g) {
    (await goalMoves()).forEach((m) => wg.addRow({ d: m.date, t: m.dir === 'in' ? "Qo'shildi" : 'Olindi', a: m.dir === 'in' ? m.amount : -m.amount, n: m.note || '' }));
    wg.addRow({});
    wg.addRow({ d: `${g.icon} ${g.name}`, t: 'Jami', a: g.balance, n: g.target ? `Maqsad: ${g.target} (${g.pct}%)` : '' });
  }
  wg.getColumn('a').numFmt = '#,##0';
  head(wg);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
