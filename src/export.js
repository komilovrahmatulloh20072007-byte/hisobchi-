import ExcelJS from 'exceljs';
import { db } from './db.js';
import { listDebts, walletBalances, xaznaBalance, TYPE_META, SIGN } from './finance.js';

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
    { header: 'Hamyon', key: 'wallet', width: 12 },
    { header: 'Izoh', key: 'note', width: 30 },
  ];
  (await db.all(`SELECT t.*, c.name cat, w.name wallet FROM transactions t
    LEFT JOIN categories c ON c.id=t.category_id LEFT JOIN wallets w ON w.id=t.wallet_id
    ORDER BY t.created_at DESC`)).forEach((t) => ws.addRow({
    date: t.created_at, type: TYPE_META[t.type]?.[0] || t.type, cat: t.cat || '',
    amount: t.amount * (SIGN[t.type] || 1), cur: t.currency, uzs: t.amount_uzs * (SIGN[t.type] || 1),
    wallet: t.wallet || '', note: t.note,
  }));
  ws.getColumn('amount').numFmt = '#,##0.##';
  ws.getColumn('uzs').numFmt = '#,##0';
  head(ws);

  const wd = wb.addWorksheet('Qarzlar');
  wd.columns = [
    { header: 'Kim', key: 'person', width: 18 }, { header: 'Yo\'nalish', key: 'dir', width: 14 },
    { header: 'Summa', key: 'amount', width: 14 }, { header: 'Qaytgan', key: 'paid', width: 14 },
    { header: 'Qoldi', key: 'remaining', width: 14 }, { header: 'Muddat', key: 'due', width: 12 },
    { header: 'Holat', key: 'status', width: 10 },
  ];
  (await listDebts()).forEach((d) => wd.addRow({
    person: d.person, dir: d.direction === 'took' ? 'Men oldim' : 'Men berdim', amount: d.amount,
    paid: d.paid, remaining: d.remaining, due: d.due_date || '', status: d.closed ? 'Yopilgan' : 'Ochiq',
  }));
  head(wd);

  const wh = wb.addWorksheet('Hamyonlar');
  wh.columns = [{ header: 'Hamyon', key: 'name', width: 16 }, { header: 'Qoldiq', key: 'b', width: 14 }, { header: 'Valyuta', key: 'c', width: 9 }, { header: "So'mda", key: 'u', width: 14 }];
  (await walletBalances()).forEach((w) => wh.addRow({ name: w.name, b: w.balance, c: w.currency, u: w.balance_uzs }));
  const xb = await xaznaBalance();
  wh.addRow({ name: 'Xazna', b: xb, c: 'UZS', u: xb });
  head(wh);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
