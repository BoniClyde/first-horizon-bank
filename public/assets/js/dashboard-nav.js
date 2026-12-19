(function () {
  const sidebar = document.getElementById('dashboard-sidebar');
  const button = document.getElementById('mobile-menu-btn');
  const shade = document.getElementById('nav-shade');
  const mobile = window.matchMedia('(max-width:760px)');
  const main = document.querySelector('main');
  const tabs = document.querySelector('.dashboard-tabs');
  const path = location.pathname.replace(/\.html$/, '').replace(/\/index$/, '').replace(/\/$/, '') || '/';
  document.querySelectorAll('.dashboard-sidebar a, .dashboard-tabs a').forEach(link => {
    const active = link.getAttribute('href') === path;
    link.classList.toggle('on', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  function closeNav(restoreFocus = true) {
    document.body.classList.remove('nav-open');
    button.setAttribute('aria-expanded', 'false');
    sidebar.inert = mobile.matches;
    main.inert = false;
    tabs.inert = false;
    if (restoreFocus && mobile.matches) button.focus();
  }
  function openNav() {
    if (!mobile.matches) return;
    sidebar.inert = false;
    document.body.classList.add('nav-open');
    button.setAttribute('aria-expanded', 'true');
    sidebar.querySelector('.dashboard-nav-close').focus();
    main.inert = true;
    tabs.inert = true;
  }
  button.addEventListener('click', openNav);
  shade.addEventListener('click', () => closeNav());
  sidebar.querySelector('.dashboard-nav-close').addEventListener('click', () => closeNav());
  mobile.addEventListener('change', () => closeNav(false));
  document.addEventListener('keydown', event => {
    if (!document.body.classList.contains('nav-open')) return;
    if (event.key === 'Escape') closeNav();
    if (event.key === 'Tab') {
      const controls = [...sidebar.querySelectorAll('a, button')].filter(el => el.getClientRects().length && !el.disabled);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  sidebar.querySelectorAll('a').forEach(link => link.addEventListener('click', () => closeNav(false)));
  document.getElementById('sidebar-logout').addEventListener('click', async function () {
    this.disabled = true;
    try {
      await Bank.api('/auth/logout', { method: 'POST' });
      location.href = '/login';
    } catch (error) {
      this.disabled = false;
      this.textContent = 'Sign out failed — retry';
    }
  });
  closeNav(false);
})();
