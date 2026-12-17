import { initI18n, applyStatic, wireLangToggle, t, trMap, pick, catLabel, getLang } from './i18n.js';
import { BUILD_VERSION } from './build-version.js';
import { wireNav } from './nav.js';

const d3 = window.d3, topojson = window.topojson, Chart = window.Chart;
const load = f => fetch('data/' + f + '?v=' + BUILD_VERSION).then(r => r.json());
await initI18n();
const [papers, net, lexicon, geo, litMeta] = await Promise.all([
  load('papers.json'), load('network.json'), load('lexicon.json'), load('geo.json'),
  load('literature-meta.json').catch(() => null)
]);
// 季度增補排程固定在 1/4/7/10 月初
const nextQuarterly = asOf => {
  const [y, m] = asOf.split('-').map(Number);
  const nm = [1, 4, 7, 10].find(q => q > m);
  return nm ? `${y}-${String(nm).padStart(2, '0')}` : `${y + 1}-01`;
};

const term = new Map(lexicon.terms.map(t => [t.canonical, t]));
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const C = {
  primary: cssVar('--primary'), primaryDark: cssVar('--primary-dark'), secondary: cssVar('--secondary'),
  surface: cssVar('--surface'), surfaceMuted: cssVar('--surface-muted'), inkMuted: cssVar('--ink-muted')
};
// 七類詞條用同一暖色家族內可區辨的色相，與 theme.colors 一致
const catColor = {
  subtype: '#596449', clade: '#4E6A7D', mutation: '#9E5148', host: '#6F8F6A',
  exposure: '#C6A66A', method: '#8C8A7E', theme: '#9B6B86'
};
const softPill = (c, inner, attrs = '') =>
  `<span class="pill-soft" ${attrs} style="background:${c}1f;border-color:${c}59"><span class="dot" style="background:${c}"></span>${inner}</span>`;
const labelOf = c => { const tm = term.get(c); return tm ? (getLang() === 'en' ? tm.en : tm.zh) : c; };
const state = { q: '', scope: 'all', tags: new Set(), aspect: '', country: '' };

function buildSelects() {
  const asp = document.getElementById('aspect-filter');
  asp.innerHTML = `<option value="">${t('aspect_all')}</option>` +
    [...new Set(papers.map(p => p.aspect).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh'))
      .map(a => `<option value="${a}"${a === state.aspect ? ' selected' : ''}>${trMap('aspect', a)}</option>`).join('');
  const cty = document.getElementById('country-filter');
  cty.innerHTML = `<option value="">${t('country_all')}</option>` +
    geo.by_country.map(c => `<option value="${c.iso}"${c.iso === state.country ? ' selected' : ''}>${getLang() === 'en' ? c.en : c.zh}（${c.paper_count}）</option>`).join('');
}

function matchText(p) {
  if (!state.q) return true;
  const needle = state.q.toLowerCase();
  const inField = v => String(v || '').toLowerCase().includes(needle);
  if (state.scope === 'all') {
    const tagText = p.tags.map(c => (term.get(c)?.zh || '') + ' ' + (term.get(c)?.en || '')).join(' ').toLowerCase();
    return ['title', 'title_en', 'subtype', 'region_label', 'study_type', 'exposure', 'findings', 'findings_en']
      .some(f => inField(p[f])) || tagText.includes(needle);
  }
  return inField(p[state.scope]);
}
const filtered = () => papers.filter(p =>
  matchText(p) && [...state.tags].every(x => p.tags.includes(x)) &&
  (!state.aspect || p.aspect === state.aspect) && (!state.country || p.iso.includes(state.country)));

function applyLangClass() { document.body.classList.toggle('lang-en', getLang() === 'en'); }

function renderChips() {
  const box = document.getElementById('active-chips');
  const chips = [];
  if (state.q) chips.push(['q', `「${state.q}」`]);
  if (state.aspect) chips.push(['aspect', trMap('aspect', state.aspect)]);
  if (state.country) { const c = geo.by_country.find(x => x.iso === state.country); chips.push(['country', c ? (getLang() === 'en' ? c.en : c.zh) : state.country]); }
  [...state.tags].forEach(x => chips.push(['tag:' + x, labelOf(x), catColor[term.get(x)?.category]]));
  box.innerHTML = chips.length
    ? chips.map(([k, label, color]) => softPill(color || C.secondary, `${label} ✕`, `role="button" data-clear="${k}"`)).join('')
      + `<button class="btn btn-sm btn-link text-decoration-none py-0" id="clear-all">${t('clear_all')}</button>`
    : `<span class="text-secondary small">${t('chips_empty')}</span>`;
}

function renderResults() {
  const list = filtered();
  document.getElementById('lit-count').textContent = t('litcount', { n: list.length, total: papers.length });
  document.getElementById('lit-count-footer').textContent = t('litcount_footer', { n: list.length, total: papers.length });
  if (litMeta) {
    document.getElementById('lit-freshness').textContent = t('lit_freshness', { asOf: litMeta.lastUpdated });
    document.getElementById('lit-freshness-footer').textContent = t('lit_freshness_footer', { asOf: litMeta.lastUpdated, next: nextQuarterly(litMeta.lastUpdated) });
  }
  const el = document.getElementById('results');
  if (!list.length) { el.innerHTML = `<div class="card"><div class="card-body foot-note mb-0">${t('results_empty')}</div></div>`; return; }
  el.innerHTML = list.map(p => `
    <div class="result-card">
      <div class="d-flex justify-content-between gap-2">
        <a href="${p.url}" target="_blank" rel="noopener" class="ttl">${pick(p, 'title')}</a>
        <span class="meta text-nowrap">${p.year}</span>
      </div>
      <div class="meta">${trMap('aspect', p.aspect)}　·　${p.subtype || '—'}　·　${trMap('region', p.region_label)}　·　${trMap('study_type', p.study_type)}</div>
      <div class="find">${pick(p, 'findings')}</div>
      <div class="d-flex flex-wrap gap-1">${p.tags.map(c =>
        softPill(catColor[term.get(c)?.category] || C.secondary, labelOf(c), `role="button" data-tag="${c}"`)).join('')}</div>
    </div>`).join('');
  el.onclick = ev => {
    const b = ev.target.closest('[data-tag]');
    if (!b) return;
    state.tags.add(b.dataset.tag);
    rerender();
  };
}

// 研究面向分布：跟著目前篩選走（本頁所有視覺都連動），
// 分母與篩選後篇數顯示在標題旁，避免讀者誤讀為全庫分布。
let aspectChart = null;
function renderDomains() {
  const list = filtered();
  const cnt = {};
  for (const p of papers) { const a = p.aspect || '—'; if (a) cnt[a] = 0; }
  for (const p of list) { const a = p.aspect || '—'; cnt[a] = (cnt[a] || 0) + 1; }
  const rows = Object.entries(cnt).sort((a, b) => a[0].localeCompare(b[0], 'zh'));
  document.getElementById('domains-hint').textContent = t('domains_hint', { n: list.length, total: papers.length });

  const labels = rows.map(r => trMap('aspect', r[0]));
  const values = rows.map(r => r[1]);
  const canvas = document.getElementById('aspectChart');
  if (aspectChart) {
    aspectChart.data.labels = labels;
    aspectChart.data.datasets[0].data = values;
    aspectChart.update();
    return;
  }
  const whenSized = (el, cb, n = 30) => (el.clientWidth > 0 || n <= 0) ? cb() : requestAnimationFrame(() => whenSized(el, cb, n - 1));
  whenSized(canvas.parentElement, () => {
    aspectChart = new Chart(canvas, {
      type: 'bar',
      data: { labels, datasets: [{ data: values, backgroundColor: C.primary, hoverBackgroundColor: cssVar('--accent'), borderRadius: 4, barPercentage: .78 }] },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { backgroundColor: C.primaryDark, cornerRadius: 8, padding: 10, displayColors: false }
        },
        scales: {
          x: { beginAtZero: true, ticks: { precision: 0, color: C.inkMuted, font: { size: 11 } }, grid: { color: cssVar('--gridline') } },
          y: { ticks: { color: C.inkMuted, font: { size: 11 } }, grid: { display: false } }
        }
      }
    });
  });
}

function renderLegend() {
  document.getElementById('net-legend').innerHTML = Object.keys(catColor).map(k =>
    `<span><span class="dot" style="background:${catColor[k]}"></span>${catLabel(k)}</span>`).join('');
}

let netUpdate = () => {}, netLabelUpdate = () => {}, netMapUpdate = () => {};
function rerender() { renderChips(); renderResults(); renderDomains(); netUpdate(); netMapUpdate(); }

document.getElementById('q').oninput = e => { state.q = e.target.value.trim(); rerender(); };
document.getElementById('scope').onchange = e => { state.scope = e.target.value; rerender(); };
document.getElementById('aspect-filter').onchange = e => { state.aspect = e.target.value; rerender(); };
document.getElementById('country-filter').onchange = e => { state.country = e.target.value; rerender(); };
document.getElementById('active-chips').onclick = e => {
  const c = (e.target.closest('[data-clear]') || {}).dataset?.clear;
  if (e.target.id === 'clear-all') { state.q = ''; state.tags.clear(); state.aspect = ''; state.country = ''; document.getElementById('q').value = ''; document.getElementById('aspect-filter').value = ''; document.getElementById('country-filter').value = ''; rerender(); }
  else if (c === 'q') { state.q = ''; document.getElementById('q').value = ''; rerender(); }
  else if (c === 'aspect') { state.aspect = ''; document.getElementById('aspect-filter').value = ''; rerender(); }
  else if (c === 'country') { state.country = ''; document.getElementById('country-filter').value = ''; rerender(); }
  else if (c && c.startsWith('tag:')) { state.tags.delete(c.slice(4)); rerender(); }
};

applyStatic();
applyLangClass();
buildSelects();
renderLegend();
drawNetwork();
drawMap();
rerender();
wireNav();
wireLangToggle(() => { applyLangClass(); buildSelects(); renderLegend(); netLabelUpdate(); rerender(); });

function drawNetwork() {
  const el = document.getElementById('network');
  const W = 680, H = 420;
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).style('width', '100%');
  const linkG = svg.append('g').attr('stroke', C.secondary);
  const nodeG = svg.append('g');
  const nodes = net.nodes.map(n => ({ ...n }));
  const links = net.edges.map(e => ({ ...e }));
  const sim = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links).id(d => d.id).distance(d => 70 - Math.min(d.weight * 4, 40)).strength(0.25))
    .force('charge', d3.forceManyBody().strength(-140))
    .force('center', d3.forceCenter(W / 2, H / 2))
    .force('collide', d3.forceCollide(d => 6 + Math.sqrt(d.count) * 2.4 + 4));
  const link = linkG.selectAll('line').data(links).join('line')
    .attr('stroke-width', d => Math.min(Math.sqrt(d.weight), 3)).attr('stroke-opacity', 0.35);
  const node = nodeG.selectAll('g').data(nodes).join('g').style('cursor', 'pointer')
    .on('click', (ev, d) => { state.tags.has(d.id) ? state.tags.delete(d.id) : state.tags.add(d.id); rerender(); })
    .call(d3.drag()
      .on('start', (ev, d) => { if (!ev.active) sim.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
      .on('drag', (ev, d) => { d.fx = ev.x; d.fy = ev.y; })
      .on('end', (ev, d) => { if (!ev.active) sim.alphaTarget(0); d.fx = null; d.fy = null; }));
  node.append('circle').attr('r', d => 5 + Math.sqrt(d.count) * 2.4)
    .attr('fill', d => catColor[d.category] || C.secondary).attr('stroke', C.surface).attr('stroke-width', 1.2);
  node.append('text').attr('x', d => 7 + Math.sqrt(d.count) * 2.4).attr('y', 4)
    .attr('font-size', d => d.count >= 4 ? 11 : 9).attr('fill', 'var(--bs-body-color)').style('pointer-events', 'none');
  sim.on('tick', () => {
    link.attr('x1', d => d.source.x).attr('y1', d => d.source.y).attr('x2', d => d.target.x).attr('y2', d => d.target.y);
    node.attr('transform', d => `translate(${d.x},${d.y})`);
  });
  netLabelUpdate = () => node.select('text').text(d => labelOf(d.id));
  netLabelUpdate();
  netUpdate = () => {
    const active = state.tags;
    node.select('circle').attr('stroke', d => active.has(d.id) ? C.primaryDark : C.surface)
      .attr('stroke-width', d => active.has(d.id) ? 2.5 : 1.2)
      .attr('opacity', d => active.size && !active.has(d.id) ? 0.35 : 1);
    node.select('text').style('display', d => (active.has(d.id) || d.count >= 3) ? null : 'none')
      .attr('opacity', d => active.size && !active.has(d.id) ? 0.4 : 1);
    link.attr('stroke-opacity', d => !active.size ? 0.35 : ((active.has(d.source.id) || active.has(d.target.id)) ? 0.55 : 0.08));
  };
}

async function drawMap() {
  const el = document.getElementById('map');
  const W = 680, H = 340;
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).style('width', '100%');
  const tip = d3.select(el).style('position', 'relative').append('div').attr('class', 'map-tooltip');
  const byNum = new Map();
  for (const c of geo.by_country) if (c.iso_num) byNum.set(String(+c.iso_num), c);
  const max = d3.max(geo.by_country, c => c.paper_count) || 1;
  const color = d3.scaleSequential(d3.interpolateRgbBasis(['#EFEEE4', '#A7AA91', '#596449'])).domain([0, max]);
  const noData = C.surfaceMuted;
  const world = await d3.json('https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json');
  const countries = topojson.feature(world, world.objects.countries).features;
  const path = d3.geoPath(d3.geoNaturalEarth1().fitSize([W, H], { type: 'FeatureCollection', features: countries }));
  const paths = svg.selectAll('path').data(countries).join('path').attr('class', 'country').attr('d', path)
    .attr('fill', d => { const c = byNum.get(String(+d.id)); return c ? color(c.paper_count) : noData; })
    .style('cursor', d => byNum.get(String(+d.id)) ? 'pointer' : 'default')
    .on('click', (ev, d) => { const c = byNum.get(String(+d.id)); if (!c) return; state.country = state.country === c.iso ? '' : c.iso; document.getElementById('country-filter').value = state.country; rerender(); })
    .on('mousemove', (ev, d) => { const c = byNum.get(String(+d.id)); const [x, y] = d3.pointer(ev, el);
      tip.style('opacity', 1).style('left', (x + 12) + 'px').style('top', (y + 12) + 'px')
        .html(c ? `<strong>${getLang() === 'en' ? c.en : c.zh}</strong><br>${c.paper_count} ${getLang() === 'en' ? 'papers' : '篇'}` : (d.properties.name || '')); })
    .on('mouseleave', () => tip.style('opacity', 0));
  netMapUpdate = () => paths.attr('stroke', d => { const c = byNum.get(String(+d.id)); return (c && c.iso === state.country) ? C.primaryDark : C.surface; })
    .attr('stroke-width', d => { const c = byNum.get(String(+d.id)); return (c && c.iso === state.country) ? 2 : 0.4; });
}
