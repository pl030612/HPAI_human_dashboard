import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { read, utils } from 'xlsx';
import { buildPoultry, redactedCsv, CSV_PATH, REDACT_COLUMNS } from './poultry.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const lexDir = join(root, 'lexicon');
const outDir = join(root, 'docs', 'data');
const jsDir = join(root, 'docs', 'js');
mkdirSync(outDir, { recursive: true });

// 每次 build 產生新版本號，用來 cache-bust data/*.json 與 js/css 檔案，
// 避免使用者瀏覽器沿用舊快取看到過期數字（GH Pages 本身也有 CDN 快取延遲）。
const BUILD_VERSION = Date.now().toString(36);
writeFileSync(join(jsDir, 'build-version.js'), `export const BUILD_VERSION = ${JSON.stringify(BUILD_VERSION)};\n`, 'utf8');
for (const htmlFile of ['index.html', 'literature.html']) {
  const p = join(root, 'docs', htmlFile);
  let html = readFileSync(p, 'utf8');
  html = html.replace(/src="js\/(dashboard|literature)\.js(\?v=[^"]*)?"/g, `src="js/$1.js?v=${BUILD_VERSION}"`);
  html = html.replace(/href="css\/style\.css(\?v=[^"]*)?"/g, `href="css/style.css?v=${BUILD_VERSION}"`);
  writeFileSync(p, html, 'utf8');
}

const XLSX_PATH = 'D:/01_Research/115_NTUH_H5N1_human/文獻資料庫_HPAI_H5N1.xlsx';

const lexicon = JSON.parse(readFileSync(join(lexDir, 'lexicon.json'), 'utf8'));
const countryMap = JSON.parse(readFileSync(join(lexDir, 'country-map.json'), 'utf8'));
const sources = JSON.parse(readFileSync(join(lexDir, 'sources.json'), 'utf8'));
const kpi = JSON.parse(readFileSync(join(lexDir, 'surveillance-kpi.json'), 'utf8'));
const cases = JSON.parse(readFileSync(join(lexDir, 'cases-by-country.json'), 'utf8'));
const changelog = JSON.parse(readFileSync(join(lexDir, 'changelog.json'), 'utf8'));
const alertRules = JSON.parse(readFileSync(join(lexDir, 'alert-rules.json'), 'utf8'));
const quarterlyEn = JSON.parse(readFileSync(join(lexDir, 'quarterly-en.json'), 'utf8'));

const resolver = new Map();
for (const t of lexicon.terms) {
  resolver.set(t.zh, t.canonical);
  for (const a of t.aliases) if (!resolver.has(a.trim())) resolver.set(a.trim(), t.canonical);
}
const termOf = c => lexicon.terms.find(t => t.canonical === c);
const resolveTag = s => resolver.get(s.trim()) || null;

const wb = read(readFileSync(XLSX_PATH), { type: 'buffer' });
const litRows = utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });

const papers = [];
const unresolved = new Set();
for (let r = 1; r < litRows.length; r++) {
  const row = litRows[r];
  const title = String(row[1] || '').trim();
  if (!title) continue;
  const tags = [];
  for (const raw of String(row[10] || '').split(';')) {
    const s = raw.trim();
    if (!s) continue;
    const c = resolveTag(s);
    if (!c) { unresolved.add(s); continue; }
    if (!tags.includes(c)) tags.push(c);
  }
  const iso = String(row[11] || '').split(';').map(s => s.trim()).filter(Boolean);
  papers.push({
    id: 'P' + String(r).padStart(3, '0'),
    aspect: String(row[0] || '').trim(),
    title,
    title_en: String(row[13] || '').trim(),
    year: String(row[2] || '').trim(),
    subtype: String(row[3] || '').trim(),
    region_label: String(row[4] || '').trim(),
    study_type: String(row[5] || '').trim(),
    exposure: String(row[6] || '').trim(),
    findings: String(row[7] || '').trim(),
    findings_en: String(row[14] || '').trim(),
    model_param: String(row[8] || '').trim(),
    url: String(row[9] || '').trim(),
    tags,
    iso,
    scope: String(row[12] || '').trim() || 'none'
  });
}

const freq = new Map();
const pair = new Map();
for (const p of papers) {
  for (const c of p.tags) freq.set(c, (freq.get(c) || 0) + 1);
  for (let i = 0; i < p.tags.length; i++)
    for (let j = i + 1; j < p.tags.length; j++) {
      const k = [p.tags[i], p.tags[j]].sort().join('__');
      pair.set(k, (pair.get(k) || 0) + 1);
    }
}
const nodes = [...freq.entries()].map(([c, n]) => {
  const t = termOf(c);
  return { id: c, zh: t.zh, en: t.en, category: t.category, count: n };
});
const edges = [...pair.entries()].map(([k, w]) => {
  const [source, target] = k.split('__');
  return { source, target, weight: w };
});
const network = { nodes, edges };

const geoByIso = {};
const scopeTally = { country: 0, region: 0, global: 0, none: 0 };
for (const p of papers) {
  scopeTally[p.scope] = (scopeTally[p.scope] || 0) + 1;
  if (p.scope === 'country') {
    for (const iso of p.iso) {
      if (!geoByIso[iso]) {
        const entry = Object.values(countryMap.map).find(m => (m.iso || []).includes(iso));
        const idx = entry ? entry.iso.indexOf(iso) : -1;
        const iso_num = entry && entry.iso_num ? entry.iso_num[idx] : null;
        geoByIso[iso] = { iso, iso_num, en: entry ? entry.en : iso, zh: entry ? entry.zh : iso,
          centroid: entry ? entry.centroid : null, paper_count: 0 };
      }
      geoByIso[iso].paper_count++;
    }
  }
}
const geo = {
  by_country: Object.values(geoByIso).sort((a, b) => b.paper_count - a.paper_count),
  scope_tally: scopeTally,
  note: 'paper_count = 文獻密度（scope=country 才落點）；region/global/none 見 scope_tally 另計。人類病例 by-country choropleth 需 WHO 分國資料，尚待結構化。'
};

// xlsx 的日期欄會讀成序號（1899-12-30 起算的天數），前端要顯示就得先轉成 YYYY-MM-DD
const excelDate = n => new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);
const qRows = utils.sheet_to_json(wb.Sheets['季度監測'], { header: 1, defval: '' });
const qHeader = qRows[0].map(h => String(h).trim());
const quarterly = [];
for (let r = 1; r < qRows.length; r++) {
  if (!String(qRows[r][0] || '').trim()) continue;
  const obj = {};
  qHeader.forEach((h, i) => {
    const v = qRows[r][i];
    obj[h] = (h === '出刊日' && typeof v === 'number') ? excelDate(v) : String(v || '').trim();
  });
  quarterly.push(obj);
}
// 季別新→舊排序，前端一律取第 [0] 筆當「本季概況」；
// xlsx 是逐季往下追加（舊在前），不排序會永遠停在最舊那一季。
quarterly.sort((a, b) => String(b['季別']).localeCompare(String(a['季別']), 'en'));
// xlsx 主檔只有中文，英文對照另存 lexicon/quarterly-en.json，於此併入；
// 缺該季翻譯時 en 為空物件，前端回退顯示中文原文（不自動翻譯）。
const missingEn = [];
for (const row of quarterly) {
  const en = quarterlyEn.quarters[row['季別']] || {};
  if (!quarterlyEn.quarters[row['季別']]) missingEn.push(row['季別']);
  row.en = en;
}
// lastUpdated 自動抓 build 當下日期，避免每次手動改資料忘了同步更新畫面上的日期顯示
// （asOf 保留原意＝該季xlsx資料截止/彙整日期，兩者概念不同，不互相覆蓋）
const lastUpdated = new Date().toISOString().slice(0, 10);
const surveillance = { ...kpi, quarterly, _meta: { ...kpi._meta, lastUpdated } };

// 預警狀態：總體等級＝各指標現況等級之最高者，於 build 時計算，
// 避免 lexicon 裡人工維護一個會與各指標脫鉤的總體欄位。
const levelCodes = alertRules.levels.map(l => l.code);
const sourceIds = new Set(sources.sources.map(s => s.id));
const alertIssues = [];
for (const ind of alertRules.indicators) {
  if (!levelCodes.includes(ind.level)) alertIssues.push(`${ind.id} 等級代碼 ${ind.level} 不在 levels 清單`);
  if (ind.sourceId && !sourceIds.has(ind.sourceId)) alertIssues.push(`${ind.id} sourceId ${ind.sourceId} 不存在於 sources.json`);
}
const rank = c => levelCodes.indexOf(c);
const overall = alertRules.indicators.reduce((hi, i) => rank(i.level) > rank(hi) ? i.level : hi, levelCodes[0]);
const alerts = {
  ...alertRules,
  overall,
  overall_triggered_by: alertRules.indicators.filter(i => i.level === overall && overall !== levelCodes[0]).map(i => i.id)
};

// 禽場疫情時間序列：來源是 02_CleanData 的逐案 CSV（非 xlsx），依採樣日期歸月。
// 歸月基準與防檢署按月統計表一致，buildPoultry 內已用官方年度合計自動核對。
const poultryRaw = buildPoultry(CSV_PATH);

// 逐案來源檔納入版控：主檔在 02_CleanData（repo 之外），每次 build 在 repo 內重寫一份
// 去識別的公開版，所以committed 的那份一定對應產出 poultry.json 的那份，不會各走各的。
const srcDir = join(root, 'source-data');
mkdirSync(srcDir, { recursive: true });
const redacted = redactedCsv(CSV_PATH);
writeFileSync(join(srcDir, '2017-2026年全台禽場HPAI陽性案例_公開版.csv'), redacted.text, 'utf8');
const poultry = {
  _meta: {
    purpose: '台灣禽場 HPAI 確診案例之每月時間序列（場數與撲殺隻數），依禽種群組堆疊。',
    source_zh: '農業部動植物防疫檢疫署「各年度確診高病原性禽流感防疫處置表」逐案資料',
    source_en: 'Case-level data from APHIA annual HPAI case-handling tables',
    source_url: 'https://ai.gov.tw/ws.php?id=209',
    basis_zh: '月份依採樣日期歸類，與防檢署按月統計表同口徑；撲殺隻數為該月確診場之撲殺總數。民眾自家飼養家禽與屠宰場案例不列入。',
    basis_en: 'Months follow the sampling date, the same convention as the APHIA monthly table; culled birds are the total for farms confirmed that month. Backyard flocks and slaughterhouse cases are excluded.',
    season_zh: '灰底為每年 10 月至隔年 3 月高風險季。',
    season_en: 'Shaded bands mark the high-risk season, October to March.',
    as_of: kpi.taiwan_poultry.cumulative_as_of,
    ...poultryRaw.meta
  },
  groups: poultryRaw.groups,
  series: poultryRaw.series
};

// 文獻庫更新日期：只有文獻內容真的變動時才換成 build 當天，
// 單純重 build（例如季度 KPI 更新）不會讓文獻頁顯示「剛更新」
const papersStr = JSON.stringify(papers, null, 2);
const papersPath = join(outDir, 'papers.json');
const litMetaPath = join(outDir, 'literature-meta.json');
const prevPapers = existsSync(papersPath) ? readFileSync(papersPath, 'utf8').replace(/\r\n/g, '\n') : null;
const prevLitMeta = existsSync(litMetaPath) ? JSON.parse(readFileSync(litMetaPath, 'utf8')) : null;
const papersChanged = prevPapers !== papersStr;
const litMeta = {
  lastUpdated: (!papersChanged && prevLitMeta?.lastUpdated) || lastUpdated,
  total: papers.length
};

writeFileSync(papersPath, papersStr, 'utf8');
writeFileSync(litMetaPath, JSON.stringify(litMeta, null, 2), 'utf8');
writeFileSync(join(outDir, 'network.json'), JSON.stringify(network, null, 2), 'utf8');
writeFileSync(join(outDir, 'geo.json'), JSON.stringify(geo, null, 2), 'utf8');
writeFileSync(join(outDir, 'surveillance.json'), JSON.stringify(surveillance, null, 2), 'utf8');
writeFileSync(join(outDir, 'sources.json'), JSON.stringify(sources, null, 2), 'utf8');
copyFileSync(join(lexDir, 'lexicon.json'), join(outDir, 'lexicon.json'));
copyFileSync(join(lexDir, 'i18n.json'), join(outDir, 'i18n.json'));
copyFileSync(join(lexDir, 'changelog.json'), join(outDir, 'changelog.json'));
writeFileSync(join(outDir, 'cases.json'), JSON.stringify(cases, null, 2), 'utf8');
writeFileSync(join(outDir, 'alerts.json'), JSON.stringify(alerts, null, 2), 'utf8');
writeFileSync(join(outDir, 'poultry.json'), JSON.stringify(poultry, null, 2), 'utf8');

console.log('\n=== build-all 完成 ===');
console.log(`papers.json      : ${papers.length} 筆文獻（文獻庫更新日期 ${litMeta.lastUpdated}${papersChanged ? '，本次有變動' : '，本次無變動'}）`);
console.log(`network.json     : ${nodes.length} 節點 / ${edges.length} 邊`);
console.log(`geo.json         : ${geo.by_country.length} 國家落點；scope ${JSON.stringify(scopeTally)}`);
console.log(`surveillance.json: KPI + ${quarterly.length} 季${missingEn.length ? `（[!] 缺英文對照：${missingEn.join('、')}）` : '，英文對照齊全'}`);
console.log(`cases.json       : ${cases.rows.length} 國病例（總 ${cases._meta.total_cases}）`);
console.log(`sources.json     : ${sources.sources.length} 來源`);
console.log(`lexicon.json     : ${lexicon.terms.length} 詞條 (複製)`);
console.log(`changelog.json   : ${changelog.entries.length} 筆異動紀錄 (複製)`);
console.log(`alerts.json      : ${alertRules.indicators.length} 項預警指標；總體等級 ${overall}（判定日 ${alertRules._meta.assessed_at}）`);
if (alertIssues.length) for (const m of alertIssues) console.log(`[!] 預警規則: ${m}`);
console.log(`poultry.json     : ${poultryRaw.meta.total_cases} 筆禽場案例／${poultry._meta.last_month} 止，共 ${poultryRaw.series.length} 個月；撲殺 ${poultryRaw.meta.total_culled.toLocaleString('en-US')} 隻`);
if (poultryRaw.issues.length) for (const m of poultryRaw.issues) console.log(`[!] 禽場資料: ${m}`);
else console.log('[OK] 禽場逐案加總與官方年度合計相符');
console.log(`source-data/     : 逐案公開版 CSV ${redacted.rows} 列／${redacted.kept} 欄（已去除 ${REDACT_COLUMNS.join('、')}；另遮罩自由文字欄內嵌的座標／統編 ${redacted.masked} 處）`);
console.log(`build-version.js : ${BUILD_VERSION}（已寫入 index.html/literature.html 的 script/css 版本號）`);
if (unresolved.size) console.log(`[!] 未解析標籤: ${[...unresolved].join(', ')}`);
else console.log('[OK] 全部標籤解析成功');
console.log('輸出 →', outDir, '\n');
