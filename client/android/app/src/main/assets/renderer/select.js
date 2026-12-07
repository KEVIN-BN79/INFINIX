/*
 * Custom dropdown that replaces the look of every native <select> with a design-system component.
 * The native <select> stays in the DOM (hidden) and remains the source of truth: app code keeps using
 * select.value / 'change' events. Keyboard: Enter/Space/Alt+Down open, Up/Down/Home/End move, Esc closes,
 * typing jumps to the first matching option.
 */
(function () {
  const nativeValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  let openInstance = null;
  let uid = 0;

  function enhance(select) {
    if (select.dataset.enhanced) return;
    select.dataset.enhanced = '1';
    const id = select.id || `sel-${++uid}`;

    const wrap = document.createElement('div');
    wrap.className = ['dd', ...select.classList].filter((c) => c !== 'input').join(' ');
    select.className = 'dd-native';
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dd-btn';
    btn.id = `${id}-dd`;
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    const label = document.createElement('span');
    label.className = 'dd-label';
    const caret = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    caret.setAttribute('viewBox', '0 0 24 24');
    caret.setAttribute('class', 'dd-caret');
    caret.setAttribute('aria-hidden', 'true');
    caret.innerHTML = '<polyline points="6 9 12 15 18 9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>';
    btn.append(label, caret);

    const list = document.createElement('ul');
    list.className = 'dd-list';
    list.setAttribute('role', 'listbox');
    list.id = `${id}-dd-list`;
    list.tabIndex = -1;
    btn.setAttribute('aria-controls', list.id);

    select.parentNode.insertBefore(wrap, select);
    wrap.append(select, btn, list);

    // labels pointing at the native select now point at the button
    document.querySelectorAll(`label[for="${CSS.escape(id)}"]`).forEach((l) => l.setAttribute('for', btn.id));
    const aria = select.getAttribute('aria-label');
    if (aria) btn.setAttribute('aria-label', aria);

    let active = -1;
    let typed = '';
    let typedTimer = null;

    function options() {
      return Array.from(select.options);
    }

    function sync() {
      const opt = select.options[select.selectedIndex];
      label.textContent = opt ? opt.textContent : '';
      Array.from(list.children).forEach((li, i) => {
        const sel = i === select.selectedIndex;
        li.setAttribute('aria-selected', sel ? 'true' : 'false');
        li.classList.toggle('is-selected', sel);
      });
      wrap.hidden = select.style.display === 'none' || select.hidden;
      btn.disabled = select.disabled;
    }

    function build() {
      list.textContent = '';
      options().forEach((opt, i) => {
        const li = document.createElement('li');
        li.className = 'dd-option';
        li.id = `${list.id}-${i}`;
        li.setAttribute('role', 'option');
        li.textContent = opt.textContent;
        if (opt.disabled) li.setAttribute('aria-disabled', 'true');
        li.addEventListener('mousedown', (e) => e.preventDefault());
        li.addEventListener('click', () => choose(i));
        li.addEventListener('mousemove', () => setActive(i, false));
        list.appendChild(li);
      });
      sync();
    }

    function setActive(i, scroll = true) {
      const items = list.children;
      if (!items.length) return;
      active = Math.max(0, Math.min(items.length - 1, i));
      Array.from(items).forEach((li, k) => li.classList.toggle('is-active', k === active));
      btn.setAttribute('aria-activedescendant', items[active].id);
      if (scroll) items[active].scrollIntoView({ block: 'nearest' });
    }

    function open() {
      if (btn.disabled || !select.options.length) return;
      if (openInstance && openInstance !== api) openInstance.close();
      openInstance = api;
      wrap.classList.add('is-open');
      btn.setAttribute('aria-expanded', 'true');
      // open upwards if there is no room below
      const r = btn.getBoundingClientRect();
      wrap.classList.toggle('dd-up', window.innerHeight - r.bottom < 260 && r.top > window.innerHeight - r.bottom);
      setActive(select.selectedIndex);
    }

    function close() {
      wrap.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
      btn.removeAttribute('aria-activedescendant');
      if (openInstance === api) openInstance = null;
    }

    function choose(i) {
      const opt = select.options[i];
      if (!opt || opt.disabled) return;
      const changed = select.selectedIndex !== i;
      select.selectedIndex = i;
      sync();
      close();
      btn.focus();
      if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    btn.addEventListener('click', () => (wrap.classList.contains('is-open') ? close() : open()));
    btn.addEventListener('keydown', (e) => {
      const isOpen = wrap.classList.contains('is-open');
      const n = select.options.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen) return open();
        setActive(active + (e.key === 'ArrowDown' ? 1 : -1));
      } else if (e.key === 'Home' || e.key === 'End') {
        if (!isOpen) return;
        e.preventDefault();
        setActive(e.key === 'Home' ? 0 : n - 1);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (isOpen) choose(active);
        else open();
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        if (isOpen) {
          if (e.key === 'Escape') e.stopPropagation();
          close();
        }
      } else if (e.key.length === 1 && /\S/.test(e.key)) {
        typed += e.key.toLowerCase();
        clearTimeout(typedTimer);
        typedTimer = setTimeout(() => (typed = ''), 600);
        const idx = options().findIndex((o) => o.textContent.trim().toLowerCase().startsWith(typed));
        if (idx >= 0) (isOpen ? setActive(idx) : choose(idx));
      }
    });
    btn.addEventListener('blur', () => setTimeout(() => !wrap.contains(document.activeElement) && close(), 0));

    // keep the custom UI in sync when app code sets select.value programmatically
    Object.defineProperty(select, 'value', {
      configurable: true,
      get() {
        return nativeValue.get.call(this);
      },
      set(v) {
        nativeValue.set.call(this, v);
        sync();
      }
    });
    select.addEventListener('change', sync);
    new MutationObserver(build).observe(select, { childList: true, subtree: true, characterData: true });
    new MutationObserver(sync).observe(select, { attributes: true, attributeFilter: ['style', 'hidden', 'disabled'] });

    const api = { close };
    build();
  }

  document.addEventListener('mousedown', (e) => {
    if (openInstance && !e.target.closest('.dd.is-open')) openInstance.close();
  });
  window.addEventListener('blur', () => openInstance && openInstance.close());

  function enhanceAll(root = document) {
    root.querySelectorAll('select').forEach(enhance);
  }
  window.enhanceSelects = enhanceAll;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => enhanceAll());
  else enhanceAll();
})();
