// 側欄章節導覽：平滑捲動 + 高亮目前章節（interaction.navigation）
// 兩頁共用；只處理帶 data-sec 的連結，頁面切換連結不受影響。
// 高亮用幾何判定（取捲動線以上最後一個章節），不用 intersectionRatio：
// 後者會讓短章節的比例贏過長章節，造成高亮落在上一節。
export function wireNav() {
  const links = [...document.querySelectorAll('.side-nav a[data-sec]')];
  if (!links.length) return;
  const sections = links.map(a => document.getElementById(a.dataset.sec)).filter(Boolean);
  if (!sections.length) return;

  links.forEach(a => a.addEventListener('click', ev => {
    const el = document.getElementById(a.dataset.sec);
    if (!el) return;
    ev.preventDefault();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    history.replaceState(null, '', '#' + a.dataset.sec);
  }));

  const setActive = id => links.forEach(a => a.classList.toggle('active', a.dataset.sec === id));
  const topOf = el => el.getBoundingClientRect().top + window.scrollY;

  const update = () => {
    const line = window.scrollY + 90;
    // body 是 flex 容器，高度不含全部內容，底部判定要用 documentElement
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
    let cur = sections[0];
    if (atBottom) cur = sections[sections.length - 1];
    else for (const s of sections) if (topOf(s) <= line) cur = s;
    setActive(cur.id);
  };

  let ticking = false;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { update(); ticking = false; });
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  update();
}
