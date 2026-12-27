/* v3.5 主页分页导航与作品全屏 */
(function () {
  'use strict';

  const links = [
    ['creator-story', '创作线'],
    ['sec-games', '游戏'],
    ['sec-exhibits', '展馆'],
    ['sec-study', '学习']
  ];

  function initDock() {
    if (document.getElementById('sectionDock')) return;
    const dock = document.createElement('nav');
    dock.id = 'sectionDock';
    dock.className = 'section-dock';
    dock.setAttribute('aria-label', '主页分页导航');
    dock.innerHTML = links.map(([id, label]) => `<a href="#${id}" data-target="${id}">${label}</a>`).join('');
    document.body.appendChild(dock);

    const byId = new Map(links.map(([id]) => [id, document.getElementById(id)]));
    const dockLinks = [...dock.querySelectorAll('a')];

    function setActive(id) {
      dockLinks.forEach(a => a.classList.toggle('active', a.dataset.target === id));
    }

    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(entries => {
        const visible = entries
          .filter(e => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) setActive(visible.target.id);
      }, { rootMargin: '-18% 0px -58% 0px', threshold: [0.08, 0.22, 0.4] });
      byId.forEach(el => el && observer.observe(el));
    }

    function onScroll() {
      dock.classList.toggle('show', window.scrollY > window.innerHeight * 0.72);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  function initStageFullscreen() {
    const stage = document.getElementById('stage');
    const btn = document.getElementById('stageFsBtn');
    if (!stage || !btn) return;

    btn.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else if (stage.requestFullscreen) await stage.requestFullscreen();
      } catch (_) {
        btn.title = '当前浏览器或内嵌页面不允许全屏，可使用 F11';
      }
    });

    document.addEventListener('fullscreenchange', () => {
      btn.classList.toggle('active', document.fullscreenElement === stage);
      btn.textContent = document.fullscreenElement === stage ? '×' : '⛶';
      btn.title = document.fullscreenElement === stage ? '退出全屏' : '全屏当前作品';
    });

    new MutationObserver(() => {
      if (!stage.classList.contains('open') && document.fullscreenElement === stage) {
        document.exitFullscreen?.().catch(() => {});
      }
    }).observe(stage, { attributes: true, attributeFilter: ['class'] });
  }

  function init() {
    initDock();
    initStageFullscreen();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
