const toggleBtn = document.getElementById('sidebarToggle');
const root = document.body;
const storageKey = 'ggm_sidebar_collapsed';
const mobileQuery = window.matchMedia('(max-width: 1024px)');

const isMobileLayout = () => mobileQuery.matches;

const applyState = (collapsed) => {
  const nextCollapsed = isMobileLayout() ? false : collapsed;
  root.classList.toggle('sidebar-collapsed', nextCollapsed);
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-label', nextCollapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên');
  }
};

const initial = (() => {
  try {
    return localStorage.getItem(storageKey) === '1';
  } catch (_) {
    return false;
  }
})();

applyState(initial);

if (toggleBtn) {
  toggleBtn.addEventListener('click', () => {
    const next = !root.classList.contains('sidebar-collapsed');
    applyState(next);
    try {
      localStorage.setItem(storageKey, next ? '1' : '0');
    } catch (_) {
      // ignore
    }
  });
}

if (mobileQuery?.addEventListener) {
  mobileQuery.addEventListener('change', () => {
    applyState(root.classList.contains('sidebar-collapsed'));
  });
} else if (mobileQuery?.addListener) {
  mobileQuery.addListener(() => {
    applyState(root.classList.contains('sidebar-collapsed'));
  });
}
