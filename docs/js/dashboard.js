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
const [surv, sources, cases, changelog, alerts, poultry] = await Promise.all([
  load('surveillance.json'), load('sources.json'), load('cases.json'),
  load('changelog.json'), load('alerts.json'), load('poultry.json')
]);
const ymSlash = ym => String(ym).replace('-', '/');
// 動物端頭條卡用的當年度合計，由 build 從逐案 CSV 算出並經官方年度合計核對
const PY = poultry._meta.latest_year;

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
  // 兩個日期意義不同，必須分開顯示：
  //   dataAsOf = _meta.asOf，這批 KPI 數字對應的官方資料截止日（人工，隨季報更新）
  //   built    = _meta.lastUpdated，build 跑的日期（自動）
  // 先前兩處都顯示 lastUpdated 並標成「更新日期」，只重跑 build 就會讓畫面日期前進，
  // 看起來像數字更新了，實則資料未動。
  const dates = { dataAsOf: surv._meta.asOf, built: surv._meta.lastUpdated };
  document.getElementById('freshness').textContent = t('freshness', { ...dates, next: nextQuarterly(surv._meta.lastUpdated) });
  document.getElementById('footer-meta').textContent = t('footer_meta', dates);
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
    // 動物端兩張卡以「曆年」為範圍，與官方年度合計同口徑；數字由 build 從逐案 CSV 算出
    // （poultry._meta.latest_year），與下方禽場疫情圖表同一份資料，不另外加總。
    kpi({ label: t('kpi_tw_poultry_pos'), value: nf.format(PY.cases), sub: t('kpi_poultry_range', { from: ymSlash(PY.from), to: ymSlash(PY.to) }), accent: 'danger' }),
    kpi({ label: t('kpi_tw_poultry_culled'), value: nf.format(PY.culled), sub: t('kpi_poultry_range', { from: ymSlash(PY.from), to: ymSlash(PY.to) }), accent: 'danger' })
  ].join('');

  renderPoultry();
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
  // 只看畫面上這四欄；出刊日、主要來源等欄位不在英文對照表內屬正常，不該觸發提示。
  // 「對本土參數的意涵」是對內的建模備註，不對外顯示；該欄仍保留在 xlsx 與 surveillance.json，
  // 供季度深報與參數修訂使用，只是不出現在這個區塊。
  const qFields = ['新增人類個案(國別/年齡/暴露源/亞型/結局)', '全球累計', '關鍵突變', '地理擴散事件']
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

  // 版本紀錄只列最近三筆（手風琴，預設展開最新一筆），其餘請讀者走下方的完整 commit 紀錄；
  // 每筆摘要都是長文，全列出來會把整頁撐開，而完整歷史在 GitHub 上本來就查得到。
  const repoBase = changelog._meta.repo_url;
  const CHANGELOG_SHOWN = 3;
  document.getElementById('changelog-hint').textContent =
    t('changelog_hint') + ' ' + t('changelog_shown', { n: Math.min(CHANGELOG_SHOWN, changelog.entries.length), total: changelog.entries.length });
  document.getElementById('changelog-list').innerHTML = changelog.entries.slice(0, CHANGELOG_SHOWN).map((e, i) => {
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
        ${e.hash ? `<a href="${repoBase}${e.hash}" target="_blank" rel="noopener" class="tl-hash">#${e.hash} →</a>` : ''}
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
// 禽場疫情：每月場數與撲殺隻數的堆疊長條。資料已由 build 依採樣日期歸月（與防檢署按月統計表同口徑），
// 前端只負責畫，不做任何再彙總，避免兩邊數字對不起來。
const ptHidden = new Set();          // 被圖例關掉的群組；切語言重繪時要保留使用者的選擇
function renderPoultry() {
  const en = getLang() === 'en';
  const S = poultry.series, G = poultry.groups;
  const shown = () => G.filter(g => !ptHidden.has(g.id));
  const sumOf = (row, key) => shown().reduce((a, g) => a + row[key][g.id], 0);
  const WAN = 10000;

  const fmtYm = ymSlash;
  document.getElementById('poultry-range').textContent = t('poultry_range', {
    from: fmtYm(poultry._meta.first_month), to: fmtYm(poultry._meta.last_month),
    n: nf.format(poultry._meta.total_cases),
    k: nf.format(Math.round(poultry._meta.total_culled / WAN)),   // 中文用「萬隻」
    kraw: nf.format(poultry._meta.total_culled)                   // 英文沒有「萬」這個單位，直接給原數
  });

  const lg = document.getElementById('poultry-legend');
  lg.innerHTML = G.map(g =>
    `<button type="button" class="pt-key${ptHidden.has(g.id) ? ' off' : ''}" data-g="${g.id}" aria-pressed="${!ptHidden.has(g.id)}">
       <span class="sw" style="background:${g.color}"></span>${en ? g.en : g.zh}</button>`).join('');
  lg.onclick = ev => {
    const b = ev.target.closest('button[data-g]');
    if (!b) return;
    const id = b.dataset.g;
    // 最後一個不準關掉，否則兩張圖都變空白
    if (!ptHidden.has(id) && shown().length === 1) return;
    ptHidden.has(id) ? ptHidden.delete(id) : ptHidden.add(id);
    renderPoultry();
  };

  document.getElementById('poultry-note').textContent =
    [pick(poultry._meta, 'basis'), pick(poultry._meta, 'season'), t('poultry_hint')].join(' ');

  const draw = (elId, key, scaleDiv) => {
    const el = document.getElementById(elId);
    el.innerHTML = '';
    const W = 960, H = 250, ml = 46, mr = 8, mt = 10, mb = 24;
    const iw = W - ml - mr, ih = H - mt - mb;
    const x = d3.scaleBand().domain(S.map(d => d.ym)).range([ml, W - mr]).paddingInner(0.25);
    const max = d3.max(S, d => sumOf(d, key)) / scaleDiv || 1;
    const y = d3.scaleLinear().domain([0, max]).nice().range([H - mb, mt]);

    const svg = d3.select(el).append('svg')
      .attr('viewBox', `0 0 ${W} ${H}`).attr('class', 'pt-svg')
      .attr('role', 'img').attr('aria-label', elId === 'poultry-cases' ? t('poultry_chart_cases') : t('poultry_chart_culled'));

    // 高風險季（10 月～隔年 3 月）灰底：逐月畫，跨年自然連成一段
    svg.append('g').selectAll('rect').data(S.filter(d => {
      const m = +d.ym.slice(5);
      return m >= 10 || m <= 3;
    })).join('rect')
      .attr('x', d => x(d.ym) - x.step() * x.paddingInner() / 2)
      .attr('y', mt).attr('width', x.step()).attr('height', ih)
      .attr('fill', C.surfaceMuted).attr('opacity', 0.75);

    const yAxis = svg.append('g').attr('transform', `translate(${ml},0)`)
      .call(d3.axisLeft(y).ticks(5).tickSize(-iw).tickFormat(d3.format('~s')));
    yAxis.select('.domain').remove();
    yAxis.selectAll('line').attr('stroke', C.gridline);
    yAxis.selectAll('text').attr('fill', C.inkMuted).attr('font-size', 11);

    // x 軸只在每年 1 月標年份，120 個月全標會糊成一片
    const ticks = S.filter(d => d.ym.endsWith('-01')).map(d => d.ym);
    svg.append('g').attr('transform', `translate(0,${H - mb})`)
      .call(d3.axisBottom(x).tickValues(ticks).tickFormat(v => v.slice(0, 4)).tickSize(4))
      .call(g => g.select('.domain').attr('stroke', C.gridline))
      .call(g => g.selectAll('line').attr('stroke', C.gridline))
      .call(g => g.selectAll('text').attr('fill', C.inkMuted).attr('font-size', 11));

    const tip = d3.select(el).style('position', 'relative').append('div').attr('class', 'pt-tip');
    const bw = Math.max(2, x.bandwidth());
    for (const d of S) {
      let acc = 0;
      const g = svg.append('g');
      for (const grp of shown()) {
        const v = d[key][grp.id] / scaleDiv;
        if (!v) continue;
        g.append('rect')
          .attr('x', x(d.ym)).attr('width', bw)
          .attr('y', y(acc + v)).attr('height', Math.max(0.8, y(acc) - y(acc + v)))
          .attr('fill', grp.color);
        acc += v;
      }
      // 透明的整欄熱區：單月只有一場時長條只有 2px 高，直接對長條做 hover 幾乎點不到
      g.append('rect')
        .attr('x', x(d.ym) - x.step() * x.paddingInner() / 2).attr('y', mt)
        .attr('width', x.step()).attr('height', ih).attr('fill', 'transparent')
        .style('cursor', 'crosshair')
        .on('mousemove', ev => {
          const rows = shown().map(grp => [grp, d[key][grp.id]]).filter(([, v]) => v);
          const unit = scaleDiv === 1 ? t('poultry_unit_farm') : t('poultry_unit_wan');
          const fmtV = v => scaleDiv === 1 ? nf.format(v) : (v / WAN).toFixed(v / WAN < 10 ? 2 : 1);
          const total = rows.reduce((a, [, v]) => a + v, 0);
          tip.style('opacity', 1).html(
            `<b>${fmtYm(d.ym)}</b>` +
            (rows.length
              ? rows.map(([grp, v]) => `<span class="r"><i style="background:${grp.color}"></i>${en ? grp.en : grp.zh}<em>${fmtV(v)}</em></span>`).join('') +
                `<span class="r tot">${t('poultry_total')}<em>${fmtV(total)} ${unit}</em></span>`
              : `<span class="r">${t('poultry_none')}</span>`)
          );
          const [px, py] = d3.pointer(ev, el);
          const box = el.getBoundingClientRect();
          tip.style('left', Math.min(px + 14, box.width - 190) + 'px').style('top', Math.max(4, py - 10) + 'px');
        })
        .on('mouseleave', () => tip.style('opacity', 0));
    }
  };

  draw('poultry-cases', 'cases', 1);
  draw('poultry-culled', 'culled', WAN);
}

// 不在畫面上重算，避免兩邊規則不一致。
function renderAlerts() {
  const en = getLang() === 'en';
  const levelOf = code => alerts.levels.find(l => l.code === code) || alerts.levels[0];
  const urlOf = id => (sources.sources.find(s => s.id === id) || {}).url;
  const baseline = alerts.levels[0].code;
  const sep = en ? ': ' : '：';   // 全形冒號只在中文版用，英文版用半形＋空格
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
          <p class="crit-rule"><strong>${t('window_label')}</strong>${sep}${pick(ind, 'window')}</p>
          <p class="crit-rule"><strong>${t('deescalate_label')}</strong>${sep}${pick(ind, 'deescalate')}</p>
          <p class="crit-rule"><strong>${t('rule_label')}</strong>${sep}${pick(ind, 'rule')}</p>
          ${u ? `<a href="${u}" target="_blank" rel="noopener" class="ew-src">${t('src_link')}</a>` : ''}
        </div>
      </details>
    </article>`;
  }).join('');

  document.getElementById('criteria-note').textContent = en ? alerts._meta.criteria_en : alerts._meta.criteria_zh;
  document.getElementById('windows-note').textContent = en ? alerts._meta.windows_en : alerts._meta.windows_zh;
  document.getElementById('deescalation-note').textContent = en ? alerts._meta.deescalation_en : alerts._meta.deescalation_zh;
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
