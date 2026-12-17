import { initI18n, applyStatic, wireLangToggle, t, trMap, pick, getLang } from './i18n.js';
import { BUILD_VERSION } from './build-version.js';
import { wireNav } from './nav.js';

const d3 = window.d3, topojson = window.topojson;
const load = f => fetch('data/' + f + '?v=' + BUILD_VERSION).then(r => r.json());
const nf = new Intl.NumberFormat('en-US');

// 取色一律讀 CSS variables（theme.colors 的單一真實來源在 style.css）
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const C = {
  primary: cssVar('--primary'), primaryDark: cssVar('--primary-dark'),
  secondary: cssVar('--secondary'), accent: cssVar('--accent'),
  inkMuted: cssVar('--ink-muted'), gridline: cssVar('--gridline'),
  surface: cssVar('--surface'), surfaceMuted: cssVar('--surface-muted'),
  low: cssVar('--risk-low'), moderate: cssVar('--risk-moderate'),
  high: cssVar('--risk-high'), critical: cssVar('--risk-critical'), info: cssVar('--info')
};
// 病例數 choropleth 用的暖色序列（由淺砂到深赭），與風險色系同家族
const MAP_RAMP = ['#EFE9DB', '#D7C38C', '#C77D68', '#9E5148'];
// 狀態色直接當文字色對比不足（WCAG AA），文字一律取同色加深版；色塊、圓點才用原色
const inkOf = c => `color-mix(in srgb, ${c} 55%, ${cssVar('--ink')})`;
// 標題去掉括號補述（欄位全名仍保留在資料裡），讓索引與摺疊標題一行讀完
const shortName = s => String(s).replace(/[（(][^）)]*[）)]/g, '').replace(/[,，]\s*$/, '').trim();

await initI18n();
// 文獻面向分布圖已移至文獻情報頁（關鍵字網絡下方），本頁不再需要 papers/geo
const [surv, sources, cases, changelog, alerts] = await Promise.all([
  load('surveillance.json'), load('sources.json'), load('cases.json'),
  load('changelog.json'), load('alerts.json')
]);
// 季度深報固定在 1/4/7/10 月初：取更新日期之後的下一個季度月
const nextQuarterly = asOf => {
  const [y, m] = asOf.split('-').map(Number);
  const nm = [1, 4, 7, 10].find(q => q > m);
  return nm ? `${y}-${String(nm).padStart(2, '0')}` : `${y + 1}-01`;
};

function renderText() {
  const en = getLang() === 'en';
  // 英文版時隱藏標題下方的英文副標與側欄英文副標，避免同一行出現兩次英文
  document.body.classList.toggle('lang-en', en);
  document.getElementById('freshness').textContent = t('freshness', { asOf: surv._meta.lastUpdated, next: nextQuarterly(surv._meta.lastUpdated) });
  document.getElementById('footer-meta').textContent = t('footer_meta', { asOf: surv._meta.lastUpdated });
  document.getElementById('data-status').innerHTML = `<span class="dot-ok"></span>${t('data_status_ok')}`;

  const kpi = ({ label, value, sub, accent }) => `<div class="col-6 col-md-4 col-xl">
    <div class="kpi-card ${accent ? 'accent-' + accent : ''}">
      <div class="kpi-label">${label}</div><div class="kpi-value">${value}</div>
      <div class="kpi-sub">${sub}</div></div></div>`;
  document.getElementById('kpi-row').innerHTML = [
    kpi({ label: t('kpi_global'), value: nf.format(surv.global.cumulative_human_cases), sub: t('kpi_global_sub', { y: surv.global.since_year, cfr: Math.round(surv.global.cfr * 100) }) }),
    kpi({ label: t('kpi_tw_h5n1'), value: surv.taiwan.h5n1_local, sub: t('kpi_tw_h5n1_sub'), accent: 'success' }),
    kpi({ label: t('kpi_tw_local'), value: surv.taiwan.all_subtype_local, sub: t('kpi_tw_local_sub'), accent: 'warning' }),
    kpi({ label: t('kpi_tw_cum'), value: surv.taiwan.cumulative_incl_imported, sub: t('kpi_tw_cum_sub', { imp: surv.taiwan.cumulative_incl_imported - surv.taiwan.all_subtype_local, y: surv.taiwan.since_year }) }),
    kpi({ label: t('kpi_tw_poultry'), value: surv.taiwan_poultry.cumulative_outbreaks, sub: t('kpi_tw_poultry_sub', { since: surv.taiwan_poultry.since, asOf: surv.taiwan_poultry.cumulative_as_of }), accent: 'danger' }),
    kpi({ label: t('kpi_tw_poultry_season'), value: surv.taiwan_poultry.season_outbreaks, sub: t('kpi_tw_poultry_season_sub', { label: pick(surv.taiwan_poultry, 'season_label') }), accent: 'danger' })
  ].join('');

  renderAlerts();

  const statusStyle = { new: C.critical, detected: C.high, monitoring: C.inkMuted, not_crossed: C.low };
  document.getElementById('mutation-board').innerHTML = surv.mutation_watch.map(m => {
    const c = statusStyle[m.status] || C.inkMuted;
    return `<div class="mut-row"><span class="mut-name">${m.zh}</span>
      <span class="mut-status" style="color:${inkOf(c)}"><span class="dot" style="background:${c}"></span>${en ? m.status_en : m.status_zh}</span></div>`;
  }).join('');

  const axisColor = { clade_2321: C.info, clade_2344b: C.high };
  document.getElementById('clade-axes').innerHTML = surv.clade_axes.map(a =>
    `<div class="axis-card" style="border-left-color:${axisColor[a.id] || C.secondary}">
      <h4>${en ? a.en : a.zh} <span class="alt">${en ? a.zh : a.en}</span></h4>
      <div class="meta">${t('clade_region')}：${pick(a, 'region')}<br>${t('clade_severity')}：${pick(a, 'severity')}</div></div>`).join('');

  // 季度監測分頁已由 build 依季別排序（新→舊），取第一列即為最新一季；
  // 下一季要等季度深報產出後才會有資料，不在此推估。
  const q = surv.quarterly[0] || {};
  // 英文內容來自 lexicon/quarterly-en.json（人工翻譯）；該季未翻譯時回退中文原文並標註
  const qText = k => (en && q.en && q.en[k]) ? q.en[k] : q[k];
  // 只看畫面上這五欄；出刊日、主要來源等欄位不在英文對照表內屬正常，不該觸發提示
  const qFields = ['新增人類個案(國別/年齡/暴露源/亞型/結局)', '全球累計', '關鍵突變', '地理擴散事件', '對本土參數的意涵']
    .filter(k => q[k]);
  const qUntranslated = en && qFields.some(k => !(q.en && q.en[k]));
  document.getElementById('quarter-brief').innerHTML = qFields.map((k, i) =>
    `<details class="acc"${i === 0 ? ' open' : ''}>
      <summary><span class="acc-title">${shortName(trMap('quarter_field', k))}</span><span class="acc-mark" aria-hidden="true"></span></summary>
      <div class="acc-body"><div class="tl-sum">${qText(k)}${(en && q.en && !q.en[k]) ? ` <span class="zh-flag">${t('zh_original')}</span>` : ''}</div></div>
    </details>`
  ).join('');
  document.getElementById('quarter-note').textContent =
    t('quarter_note', { q: q['季別'] || '—', issued: q['出刊日'] || '—', next: nextQuarterly(surv._meta.lastUpdated) })
    + (qUntranslated ? ' ' + t('quarter_zh_note') : '');

  document.querySelector('#sources-table tbody').innerHTML = sources.sources.map(s =>
    `<tr><td class="src-name">${en ? s.title_en : s.title_zh}</td>
      <td class="small text-secondary">${en ? s.org : s.org_zh}</td>
      <td><span class="tag-badge">${pick(s, 'cadence')}</span></td>
      <td class="small text-secondary">${pick(s, 'method')}</td>
      <td class="small text-secondary">${s.verifiedAt || '—'}</td>
      <td><a href="${s.url}" target="_blank" rel="noopener" class="small">${t('src_link')}</a></td></tr>`).join('');

  // 版本紀錄採手風琴：預設只展開最新一筆，其餘收合，避免長文佔滿畫面
  const repoBase = changelog._meta.repo_url;
  document.getElementById('changelog-list').innerHTML = changelog.entries.map((e, i) => {
    const fieldLine = e.field_zh
      ? `<div class="tl-field">${pick(e, 'field')}：${pick(e, 'before')} → <b>${pick(e, 'after')}</b></div>`
      : '';
    const title = e.field_zh ? pick(e, 'field') : pick(e, 'summary').slice(0, 28) + '…';
    return `<details class="acc"${i === 0 ? ' open' : ''}>
      <summary>
        <span class="acc-date">${e.date}</span>
        <span class="acc-title">${title}</span>
        <span class="acc-mark" aria-hidden="true"></span>
      </summary>
      <div class="acc-body">
        ${fieldLine}
        <div class="tl-sum">${pick(e, 'summary')}</div>
        <a href="${repoBase}${e.hash}" target="_blank" rel="noopener" class="tl-hash">#${e.hash} →</a>
      </div>
    </details>`;
  }).join('');

  renderMapSide();
}

// 地圖側欄：數字全部取自 cases.json / surveillance.json，不另行推算
function renderMapSide() {
  const en = getLang() === 'en';
  const topC = cases.rows[0];
  const rows = [
    [t('stat_total_cases'), nf.format(cases._meta.total_cases), t('unit_case')],
    [t('stat_deaths'), nf.format(cases._meta.total_deaths), t('unit_case')],
    [t('stat_cfr'), Math.round(surv.global.cfr * 100) + '%', ''],
    [t('stat_countries'), cases.rows.length, t('unit_country')],
    [t('stat_top'), (en ? topC.en : topC.zh) + ' ' + nf.format(topC.cases), t('unit_case')]
  ];
  document.getElementById('map-stats').innerHTML = rows.map(([k, v, u]) =>
    `<div class="stat-row"><span class="k">${k}</span><span class="v">${v}${u ? `<small>${u}</small>` : ''}</span></div>`).join('');

  document.getElementById('map-scale').style.background = `linear-gradient(90deg, ${MAP_RAMP.join(',')})`;
  document.getElementById('map-scale-lo').textContent = t('scale_low');
  document.getElementById('map-scale-hi').textContent = t('scale_high', { max: nf.format(topC.cases) });
  document.getElementById('map-note').textContent = t('map_note', {
    total: nf.format(cases._meta.total_cases), deaths: cases._meta.total_deaths, n: cases.rows.length,
    top: en ? topC.en : topC.zh, max: topC.cases, asOf: cases._meta.as_of
  });
}

// 預警面板：總體等級由 build 依「各指標最高者」算出，前端只負責呈現，
// 不在畫面上重算，避免兩邊規則不一致。
function renderAlerts() {
  const en = getLang() === 'en';
  const levelOf = code => alerts.levels.find(l => l.code === code) || alerts.levels[0];
  const urlOf = id => (sources.sources.find(s => s.id === id) || {}).url;
  const baseline = alerts.levels[0].code;
  const pill = (code, withLabel = true) => {
    const l = levelOf(code);
    const text = withLabel ? `${code} ${en ? l.en : l.zh}` : code;
    return `<span class="alert-pill" style="color:${inkOf(l.color)}; border-color:${l.color}59; background:${l.color}1a">${text}</span>`;
  };

  const ov = levelOf(alerts.overall);
  document.getElementById('alert-overall').innerHTML =
    `<div class="alert-overall" style="border-color:${ov.color}59; background:${ov.color}12">
       ${pill(alerts.overall, false)}
       <span class="lvl" style="color:${inkOf(ov.color)}">${en ? ov.en : ov.zh}</span>
     </div>
     <div class="ew-assessed">${t('alert_assessed', { date: alerts._meta.assessed_at })}</div>
     <div class="ew-action">${pick(ov, 'action')}</div>
     <div class="lvl-legend">${alerts.levels.map(l =>
       `<span><span class="dot" style="background:${l.color}"></span><b>${l.code}</b> ${en ? l.en : l.zh}</span>`).join('')}</div>`;

  // 左欄索引：只留指標主幹名稱
  document.getElementById('alert-index').innerHTML = alerts.indicators.map(ind => {
    const l = levelOf(ind.level);
    return `<a href="#ew-${ind.id}" class="ew-index-item" data-ind="${ind.id}">
      <span class="dot" style="background:${l.color}"></span>
      <span class="nm">${shortName(en ? ind.en : ind.zh)}</span>
      <span class="lv" style="color:${inkOf(l.color)}">${ind.level}</span>
    </a>`;
  }).join('');

  // 右欄：現況是卡片主角，門檻條文與訂定依據收進卡內的收合區，
  // 否則有底色的門檻方塊會比純文字的現況更搶眼。
  document.getElementById('alert-cards').innerHTML = alerts.indicators.map(ind => {
    const l = levelOf(ind.level);
    const u = urlOf(ind.sourceId);
    return `<article class="ew-card${ind.level !== baseline ? ' is-triggered' : ''}" id="ew-${ind.id}" style="border-left-color:${l.color}">
      <header class="ew-card-head">
        <div class="ew-title">
          <h3 class="ew-name">${en ? ind.en : ind.zh}</h3>
          <span class="ew-scope">${pick(ind, 'scope')}</span>
        </div>
        <span class="sp"></span>
        ${pill(ind.level)}
      </header>
      <p class="ew-current">${pick(ind, 'current')}</p>
      <p class="ew-basis">${pick(ind, 'basis')}</p>
      <details class="ew-more">
        <summary><span class="ew-more-t">${t('ew_more')}</span><span class="acc-mark" aria-hidden="true"></span></summary>
        <div class="ew-more-body">
          <div class="crit-row"><span class="lvtag">L2</span><span>${pick(ind, 'l2')}</span></div>
          <div class="crit-row"><span class="lvtag">L3</span><span>${pick(ind, 'l3')}</span></div>
          <p class="crit-rule"><strong>${t('rule_label')}</strong>：${pick(ind, 'rule')}</p>
          ${u ? `<a href="${u}" target="_blank" rel="noopener" class="ew-src">${t('src_link')}</a>` : ''}
        </div>
      </details>
    </article>`;
  }).join('');

  document.getElementById('criteria-note').textContent = en ? alerts._meta.criteria_en : alerts._meta.criteria_zh;
  refreshAlertIndex();   // 索引是重繪出來的，切語言後要重算一次高亮

  document.getElementById('alert-watch').innerHTML =
    `<strong>${t('alert_watch_label')}</strong>：${en ? alerts.watch_note.en : alerts.watch_note.zh}`;
  document.getElementById('alert-backtest').innerHTML =
    `<strong>${t('alert_backtest_label')}</strong>（${pick(alerts.backtest, 'case')}）：${pick(alerts.backtest, 'result')}`;
  document.getElementById('alert-note').textContent = t('alert_note');
}

// 左欄索引 ↔ 右欄卡片：點了捲過去，捲動時索引跟著反白目前那張卡
let refreshAlertIndex = () => {};
function wireAlertIndex() {
  const idx = document.getElementById('alert-index');
  if (!idx) return;

  idx.addEventListener('click', ev => {
    const a = ev.target.closest('a[data-ind]');
    if (!a) return;
    const el = document.getElementById('ew-' + a.dataset.ind);
    if (!el) return;
    ev.preventDefault();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 用 start 對齊（卡片有 scroll-margin-top），捲完後高亮線才會落在這張卡上；
    // block:'center' 會讓上一張卡仍壓在高亮線上，索引反白錯位。
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    idx.querySelectorAll('a[data-ind]').forEach(x => x.classList.toggle('active', x === a));
  });

  const update = () => {
    const cards = [...document.querySelectorAll('.ew-card')];
    if (!cards.length) return;
    const line = window.scrollY + window.innerHeight * 0.35;
    let cur = cards[0];
    for (const c of cards) if (c.getBoundingClientRect().top + window.scrollY <= line) cur = c;
    const id = cur.id.replace(/^ew-/, '');
    idx.querySelectorAll('a[data-ind]').forEach(a => a.classList.toggle('active', a.dataset.ind === id));
  };
  let ticking = false;
  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { update(); ticking = false; });
  }, { passive: true });
  window.addEventListener('resize', update);
  refreshAlertIndex = update;
  update();
}

applyStatic();
renderText();
wireAlertIndex();
drawMap();
wireNav();
wireLangToggle(() => { renderText(); });

async function drawMap() {
  const el = document.getElementById('map');
  const W = 960, H = 480;
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`);
  const tip = d3.select(el).style('position', 'relative').append('div').attr('class', 'map-tooltip');
  const byNum = new Map();
  for (const c of cases.rows) if (c.iso_num) byNum.set(String(+c.iso_num), c);
  const max = d3.max(cases.rows, c => c.cases) || 1;
  const color = d3.scaleSequential(d3.interpolateRgbBasis(MAP_RAMP)).domain([0, Math.sqrt(max)]);
  const noData = C.surfaceMuted;
  const world = await d3.json('https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json');
  const countries = topojson.feature(world, world.objects.countries).features;
  const path = d3.geoPath(d3.geoNaturalEarth1().fitSize([W, H], { type: 'FeatureCollection', features: countries }));
  svg.selectAll('path').data(countries).join('path').attr('class', 'country').attr('d', path)
    .attr('fill', d => { const c = byNum.get(String(+d.id)); return c ? color(Math.sqrt(c.cases)) : noData; })
    .on('mousemove', (ev, d) => { const c = byNum.get(String(+d.id)); const [x, y] = d3.pointer(ev, el);
      const en = getLang() === 'en';
      tip.style('opacity', 1).style('left', (x + 12) + 'px').style('top', (y + 12) + 'px')
        .html(c ? `<strong>${en ? c.en : c.zh}</strong><br>${en ? 'cases' : '病例'} ${c.cases} · ${en ? 'deaths' : '死亡'} ${c.deaths}` : (d.properties.name || '')); })
    .on('mouseleave', () => tip.style('opacity', 0));
}
