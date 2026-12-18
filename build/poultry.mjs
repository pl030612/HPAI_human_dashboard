// 禽場疫情：讀 02_CleanData 的逐案 CSV，依採樣日期歸月、依禽種歸群，產出每月場數與撲殺隻數。
// 歸月基準與防檢署「按月統計表」一致（採樣日期），兩邊數字必須對得起來。
import { readFileSync } from 'node:fs';

export const CSV_PATH = 'D:/01_Research/115_NTUH_H5N1_human/02_CleanData/2017-2026年全台禽場HPAI陽性案例.csv';

// 禽種群組：與對外圖表圖例一致。判定順序即優先序，先命中先歸類。
export const GROUPS = [
  { id: 'layer',    zh: '蛋雞(含蛋中雞)',       en: 'Layers (incl. pullets)',        color: '#4A7FB5' },
  { id: 'native',   zh: '土雞',                 en: 'Native chicken',                color: '#D96B3A' },
  { id: 'quail',    zh: '鵪鶉',                 en: 'Quail',                         color: '#3FA98A' },
  { id: 'broiler',  zh: '白肉種雞',             en: 'Broiler breeders',              color: '#E2A93B' },
  { id: 'waterfowl',zh: '水禽(鴨鵝)',           en: 'Waterfowl (duck/goose)',        color: '#E48CBE' },
  { id: 'other',    zh: '其他(火雞/珍珠雞/混養)', en: 'Other (turkey/guinea fowl/mixed)', color: '#2F6B3C' }
];

// 官方年度合計（場數／撲殺隻數），取自「115年確診高病原性禽流感防疫處置表」備註欄與各年度按月統計表。
// build 時用來核對 CSV 加總，對不上就印警告——這是防止逐案檔漏案或重複的唯一自動關卡。
export const OFFICIAL_YEARLY = {
  2017: [182, 1712530], 2018: [98, 690801], 2019: [84, 986658], 2020: [58, 632539],
  2021: [25, 239179], 2022: [51, 563762], 2023: [50, 887752], 2024: [41, 573552],
  2025: [23, 748946], 2026: [20, 607328]
};

const hasChicken = s => /雞/.test(s);
const hasWater = s => /鴨|鵝/.test(s);

export function classify(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'other';
  // 1) 明寫混養，或同時出現雞與鴨鵝 → 其他
  if (/混養/.test(s)) return 'other';
  if (hasChicken(s) && hasWater(s)) return 'other';
  // 2) 單一禽種的特別類別
  if (/鵪鶉/.test(s)) return 'quail';
  if (/白肉種雞/.test(s)) return 'broiler';
  if (/火雞|珍珠雞/.test(s)) return 'other';
  // 3) 水禽（蛋鴨要先被這條抓到，不可落到蛋雞）
  if (hasWater(s)) return 'waterfowl';
  // 4) 蛋雞系
  if (/蛋雞|蛋中雞|蛋種雞/.test(s)) return 'layer';
  // 5) 其餘有「雞」者歸土雞（紅羽/黑羽/皇金/烏骨/古早/鬥雞/文昌/鹿野…）
  if (hasChicken(s)) return 'native';
  return 'other';
}

// 逐字元解析，欄位內可能含引號與逗號
function parseCsv(txt) {
  const rows = [];
  let field = '', row = [], inQuotes = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (inQuotes) {
      if (c === '"') { if (txt[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); field = ''; rows.push(row); row = []; }
    else if (c !== '\r') field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// 公開版 CSV 要拿掉的欄位：防疫統編與座標不在官方公開 PDF 裡，是另一份內部檔補值而來，
// 等於個別禽場的身分與精確位置（小數 6 位約 0.1 公尺），不進公開 repo。
// 其餘欄位（日期、縣市、鄉鎮、禽種、亞型、撲殺數…）本來就在官方 PDF 公開。
export const REDACT_COLUMNS = ['防疫統編', '緯度', '經度', '緯度_原始', '經度_原始'];

const csvCell = v => /[",\r\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : v;

// 砍掉結構化欄位還不夠：自由文字欄（資料註記、補值來源…）會把座標與統編寫在句子裡，
// 例如「座標依畜牧場清單…(〔統編〕，某鄉肉鴨場)更正；原〔緯度〕,〔經度〕為…」。
// 因此保留欄位的內容還要再過一次遮罩。（本檔註解一律不寫出真實值，否則等於另一個外洩點。）
const COORD_RE = /\b(?:1[12][0-9]|2[0-9])\.[0-9]{4,}\b/g;   // 緯度 21–26 / 經度 119–123，小數 4 位以上
const FARMID_RE = /\b[A-Z][0-9]{5}\b/g;                     // 防疫統編／畜牧場編號：大寫字母＋5 位數字
const maskCell = v => String(v ?? '')
  .replace(COORD_RE, '〔座標已移除〕')
  .replace(FARMID_RE, '〔統編已移除〕');

/** 產生去識別後的 CSV 文字（UTF-8 BOM + CRLF，與來源檔同格式）。 */
export function redactedCsv(csvPath = CSV_PATH) {
  const rows = parseCsv(readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, ''));
  const head = rows[0].map(h => h.trim());
  const keep = head.map((h, i) => REDACT_COLUMNS.includes(h) ? -1 : i).filter(i => i >= 0);
  let masked = 0;
  const out = rows
    .filter(r => r.length >= head.length)
    .map((r, ri) => keep.map(i => {
      const raw = r[i] ?? '';
      if (ri === 0) return csvCell(raw);           // 表頭不遮
      const m = maskCell(raw);
      if (m !== raw) masked++;
      return csvCell(m);
    }).join(','));
  return {
    text: '\uFEFF' + out.join('\r\n') + '\r\n',
    rows: out.length - 1, dropped: REDACT_COLUMNS, kept: keep.length, masked
  };
}

export function buildPoultry(csvPath = CSV_PATH) {
  const rows = parseCsv(readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, ''));
  const head = rows[0].map(h => h.trim());
  const col = name => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`CSV 缺欄位「${name}」`);
    return i;
  };
  const cId = col('案例序號'), cDate = col('採樣日期_西元'), cSpec = col('禽種'),
        cCull = col('撲殺隻數'), cCounty = col('縣市'), cTown = col('鄉鎮'), cYear = col('西元年');

  const cases = [];
  const issues = [];
  for (const r of rows.slice(1)) {
    if (r.length < head.length || !r[cId]) continue;
    const ymd = r[cDate].trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) { issues.push(`案例 ${r[cId]} 採樣日期格式異常：${ymd}`); continue; }
    const culled = Number(String(r[cCull]).replace(/,/g, ''));
    if (!Number.isFinite(culled)) { issues.push(`案例 ${r[cId]} 撲殺隻數非數字：${r[cCull]}`); continue; }
    cases.push({
      ym: ymd.slice(0, 7), year: Number(r[cYear]), group: classify(r[cSpec]),
      species: r[cSpec].trim(), county: r[cCounty].trim(), town: r[cTown].trim(), culled
    });
  }

  // 連續月份序列，中間沒有案例的月份也要留空格，否則時間軸會被壓縮
  const sorted = cases.map(c => c.ym).sort();
  const [y0, m0] = sorted[0].split('-').map(Number);
  const [y1, m1] = sorted[sorted.length - 1].split('-').map(Number);
  const months = [];
  for (let y = y0, m = m0; y < y1 || (y === y1 && m <= m1); m++) {
    if (m > 12) { m = 1; y++; }
    months.push(`${y}-${String(m).padStart(2, '0')}`);
  }

  const gids = GROUPS.map(g => g.id);
  const zero = () => Object.fromEntries(gids.map(g => [g, 0]));
  const series = months.map(ym => ({ ym, cases: zero(), culled: zero() }));
  const byYm = new Map(series.map(s => [s.ym, s]));
  for (const c of cases) {
    const s = byYm.get(c.ym);
    s.cases[c.group]++;
    s.culled[c.group] += c.culled;
  }

  const byYear = {};
  const culledByYear = {};
  for (const c of cases) {
    byYear[c.year] = (byYear[c.year] || 0) + 1;
    culledByYear[c.year] = (culledByYear[c.year] || 0) + c.culled;
  }
  for (const [y, [n, k]] of Object.entries(OFFICIAL_YEARLY)) {
    if ((byYear[y] || 0) !== n) issues.push(`${y} 年場數 ${byYear[y] || 0} 與官方 ${n} 不符`);
    if ((culledByYear[y] || 0) !== k) issues.push(`${y} 年撲殺隻數 ${culledByYear[y] || 0} 與官方 ${k} 不符`);
  }

  // 頭條 KPI 用的「當年度」合計：以曆年為範圍，與官方年度合計同口徑，
  // 前端不自己加總，避免卡片數字與圖表、與官方表三者各走各的。
  const latestYear = Math.max(...Object.keys(byYear).map(Number));
  const latestMonths = months.filter(m => m.startsWith(String(latestYear)));

  return {
    meta: {
      total_cases: cases.length,
      first_month: months[0],
      last_month: months[months.length - 1],
      by_year: byYear,
      total_culled: cases.reduce((a, c) => a + c.culled, 0),
      latest_year: {
        year: latestYear,
        cases: byYear[latestYear] || 0,
        culled: culledByYear[latestYear] || 0,
        from: latestMonths[0],
        to: latestMonths[latestMonths.length - 1]
      }
    },
    groups: GROUPS,
    series,
    issues
  };
}
