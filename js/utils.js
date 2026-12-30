/**
 * utils.js — общие помощники: безопасный вывод, логотипы, уведомления, диалоги, хранилище.
 */
window.FC27 = window.FC27 || {};

FC27.utils = (() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  /** Все данные из таблицы проходят через esc() перед вставкой в HTML. */
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

  /** plural(5, 'матч', 'матча', 'матчей') → 'матчей' */
  function plural(n, one, few, many) {
    const d = Math.abs(n) % 100;
    if (d > 10 && d < 20) return many;
    if (d % 10 === 1) return one;
    if (d % 10 > 1 && d % 10 < 5) return few;
    return many;
  }

  /* ---------- Логотипы ---------- */

  /** Разрешены https-ссылки и файлы из папки assets проекта. */
  const isSafeLogo = (url) => /^https:\/\/\S+$/i.test(url) || /^assets\/[\w\-./]+$/.test(url);

  const initials = (name) => {
    const words = String(name).split(/[\s.]+/).filter((w) => /\p{L}/u.test(w));
    return (words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] || '?')).slice(0, 3).toUpperCase();
  };

  /** team: { name, logo } или null. size: s | m | l | xl */
  function crest(team, size = 'm') {
    if (!team) return `<span class="crest crest--${size} crest--none" aria-hidden="true">?</span>`;
    const code = esc(initials(team.name));
    if (!isSafeLogo(team.logo)) {
      return `<span class="crest crest--${size} crest--fallback" aria-hidden="true">${code}</span>`;
    }
    return `<span class="crest crest--${size}" data-code="${code}" aria-hidden="true">` +
      `<img src="${esc(team.logo)}" alt="" loading="lazy" decoding="async"></span>`;
  }

  // Если картинка не загрузилась, вместо неё показываются инициалы клуба.
  document.addEventListener('error', (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.parentElement?.classList.contains('crest')) return;
    const box = img.parentElement;
    box.classList.add('crest--fallback');
    box.textContent = box.dataset.code || '?';
  }, true);

  /* ---------- Уведомления ---------- */

  function toast(message, type = 'info') {
    let host = $('#toasts');
    if (!host) {
      host = document.createElement('div');
      host.id = 'toasts';
      host.setAttribute('role', 'status');
      document.body.append(host);
    }
    const item = document.createElement('p');
    item.className = `toast toast--${type}`;
    item.textContent = message;
    host.append(item);
    while (host.children.length > 2) host.firstElementChild.remove();
    setTimeout(() => item.remove(), type === 'error' ? 7000 : 3500);
  }

  /* ---------- Диалог подтверждения ---------- */

  /**
   * Возвращает true/false, а если передан input — введённую строку или null.
   * dialog({ title, text, confirmText, cancelText, danger, input: { label, value, ... } })
   * input.groups — выпадающий список: [{ label, options: [[значение, подпись]] }]
   */
  function dialog({ title, text = '', confirmText, cancelText = 'Отмена', danger = false, input = null }) {
    return new Promise((resolve) => {
      const box = document.createElement('dialog');
      box.className = 'dialog';
      box.setAttribute('aria-labelledby', 'dialog-title');
      box.innerHTML = `
        <form method="dialog">
          <h2 id="dialog-title">${esc(title)}</h2>
          ${text ? `<p>${esc(text)}</p>` : ''}
          ${input ? `<label class="field"><span>${esc(input.label)}</span>
            ${input.groups ? `<select name="value" required>${input.groups.map((group) =>
              `<optgroup label="${esc(group.label)}">${group.options.map(([value, label]) =>
                `<option value="${esc(value)}">${esc(label)}</option>`).join('')}</optgroup>`).join('')}</select>` : `
            <input name="value" value="${esc(input.value)}" autocomplete="off" required
              ${input.type === 'number' ? `type="number" inputmode="numeric" min="${input.min}" max="${input.max}" step="1"` : `maxlength="${input.maxLength}"`}>`}</label>` : ''}
          <div class="dialog__actions">
            <button type="button" class="btn btn--ghost" data-cancel>${esc(cancelText)}</button>
            <button type="submit" value="ok" class="btn ${danger ? 'btn--danger' : 'btn--primary'}">${esc(confirmText)}</button>
          </div>
        </form>`;
      document.body.append(box);
      box.addEventListener('close', () => {
        const ok = box.returnValue === 'ok';
        const value = input ? $('[name="value"]', box).value.trim() : null;
        box.remove();
        resolve(input ? (ok ? value : null) : ok);
      });
      $('[data-cancel]', box).addEventListener('click', () => box.close(''));
      box.showModal();
      if (input) {
        const field = $('[name="value"]', box);
        field.focus();
        field.select?.();
      }
      else $('[data-cancel]', box).focus();
    });
  }

  /* ---------- Прочее ---------- */

  /** Блокирует кнопку на время запроса, чтобы исключить повторную отправку. */
  async function withBusy(button, task) {
    if (button?.disabled) return undefined;
    if (button) {
      button.disabled = true;
      button.classList.add('is-busy');
    }
    try {
      return await task();
    } finally {
      if (button) {
        button.disabled = false;
        button.classList.remove('is-busy');
      }
    }
  }

  /** localStorage/sessionStorage могут быть недоступны (приватный режим) — тогда хранит в памяти. */
  function storage(kind) {
    const memory = {};
    return {
      get(key) {
        try { return window[kind].getItem(key) ?? memory[key] ?? null; } catch { return memory[key] ?? null; }
      },
      set(key, value) {
        memory[key] = value;
        try { window[kind].setItem(key, value); } catch { /* остаётся в памяти */ }
      },
      remove(key) {
        delete memory[key];
        try { window[kind].removeItem(key); } catch { /* нечего удалять */ }
      }
    };
  }

  function randomToken() {
    const bytes = crypto.getRandomValues(new Uint8Array(20));
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Меняет HTML, только если он действительно изменился: анимации и фокус не сбрасываются. */
  function render(element, html) {
    if (element.renderedHtml === html) return false;
    element.renderedHtml = html;
    element.innerHTML = html;
    return true;
  }

  return {
    $, $$, esc, plural, crest, toast, dialog, withBusy, randomToken, reducedMotion, render,
    local: storage('localStorage'),
    session: storage('sessionStorage')
  };
})();
