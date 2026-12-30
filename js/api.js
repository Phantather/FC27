/**
 * api.js — связь с Google Apps Script.
 *
 * Вставьте сюда адрес веб-приложения (Развернуть → Новое развёртывание → Веб-приложение).
 * Это публичный адрес, пароля в нём нет.
 */
window.FC27 = window.FC27 || {};

FC27.API_URL = 'https://script.google.com/macros/s/AKfycbxglIRCKwzt0qW8pCUEwE1C7dIFKoo04LlMAKF7BVdc2-TLQr3zzVjEQnoVwaz3uOFe/exec';

FC27.ApiError = class ApiError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.code = code;
    this.details = details;
  }
};

FC27.api = (() => {
  const TIMEOUT_MS = 45000;
  const isConfigured = () => /^https?:\/\//.test(FC27.API_URL);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function send(body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let result;
    try {
      const response = await fetch(FC27.API_URL, {
        method: 'POST',
        // text/plain — «простой» запрос без CORS preflight, который Apps Script не поддерживает.
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'follow',
        signal: controller.signal
      });
      result = await response.json();
    } catch {
      // Обрыв сети, таймаут или HTML-страница ошибки Google вместо JSON.
      throw new FC27.ApiError('NETWORK', 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.');
    } finally {
      clearTimeout(timer);
    }
    if (!result || !result.ok) {
      const error = result?.error || {};
      throw new FC27.ApiError(error.code || 'INTERNAL', error.message || 'Неизвестная ошибка сервера.', error.details);
    }
    return result.data;
  }

  /** retries — только для действий, которые безопасно повторять. */
  async function call(action, payload = {}, { retries = 0 } = {}) {
    if (!isConfigured()) {
      throw new FC27.ApiError('NOT_CONFIGURED', 'Сайт ещё не подключён к Google Sheets: укажите адрес веб-приложения в js/api.js.');
    }
    for (let attempt = 0; ; attempt++) {
      try {
        return await send({ ...payload, action });
      } catch (error) {
        if (attempt >= retries || !['NETWORK', 'BUSY'].includes(error.code)) throw error;
        await wait(1000 + Math.random() * 2000);
      }
    }
  }

  return {
    getState: () => call('state', {}, { retries: 1 }),
    // Повтор безопасен: сервер узнаёт участника по clientToken и не создаст вторую запись.
    register: (name, skill, clientToken) => call('register', { name, skill, clientToken }, { retries: 2 }),
    login: (password) => call('admin.login', { password }),
    admin: (action, token, payload) => call(`admin.${action}`, { ...payload, token })
  };
})();
