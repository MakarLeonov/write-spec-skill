(() => {
  const links = [...document.querySelectorAll('nav .links a')];
  const sections = links.map(link => document.getElementById(link.getAttribute('href').slice(1)));
  const details = document.querySelector('nav details');
  if (details) {
    const compact = matchMedia('(max-width: 900px)');
    const resize = () => { details.open = !compact.matches; };
    resize();
    compact.addEventListener('change', resize);
    details.addEventListener('click', event => {
      if (compact.matches && event.target.closest('a')) details.open = false;
    });
    let current;
    function highlight() {
      const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
      const index = sections.findLastIndex(section => section.getBoundingClientRect().top <= 96);
      const target = document.querySelector(':target');
      const selected = sections.findLastIndex(section => section === target ||
        (target && section.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING));
      const anchored = selected >= 0 && target.getBoundingClientRect().top >= 0;
      const next = links[atEnd && anchored ? selected : atEnd && scrollY > 0 ? links.length - 1 : Math.max(0, index)];
      if (current === next) return;
      current?.removeAttribute('aria-current');
      current = next;
      current.setAttribute('aria-current', 'location');
      if (!compact.matches) {
        const box = current.parentElement;
        const y = current.getBoundingClientRect().top - box.getBoundingClientRect().top;
        if (y < 0 || y + current.offsetHeight > box.clientHeight) box.scrollTop += y - box.clientHeight / 2;
      }
    }
    addEventListener('scroll', highlight, { passive: true });
    addEventListener('resize', highlight);
    addEventListener('load', highlight);
    addEventListener('hashchange', highlight);
    highlight();
  }

  const feedback = document.querySelector('[role=status]');
  const ru = document.documentElement.lang === 'ru';
  let timeout;
  document.addEventListener('click', async event => {
    const button = event.target.closest('button[data-copy]');
    if (!button) return;
    const url = new URL(location.href);
    url.hash = button.dataset.copy;
    try {
      await navigator.clipboard.writeText(url.href);
      feedback.textContent = ru ? 'Ссылка скопирована' : 'Link copied';
      clearTimeout(timeout);
      timeout = setTimeout(() => { feedback.textContent = ''; }, 2200);
    } catch {
      prompt(ru ? 'Скопируйте ссылку' : 'Copy this link', url.href);
    }
  });
})();
