import { icon, notify, t } from './ui.js';
import { roomError } from './connection.js';

// Load the third-party challenge only when someone actually opens a public room.
let loading;
function loadWidget() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!loading) loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timeout);
      loading = null;
      script.remove();
      reject(new Error('verification'));
    };
    const timeout = setTimeout(fail, 15000);
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onerror = fail;
    script.onload = () => {
      clearTimeout(timeout);
      if (window.turnstile) resolve(window.turnstile);
      else fail();
    };
    document.head.append(script);
  });
  return loading;
}

// A fresh dialog owns each attempt. Closing it always discards pending
// callbacks and any in-flight request, including when the page goes away.
export async function requestTicket() {
  const modal = document.createElement('dialog');
  modal.className = 'room-check';
  modal.setAttribute('aria-labelledby', 'room-check-title');
  modal.innerHTML = `<div class="row">
    <h2 id="room-check-title">${t('Open room', '建立房間')}</h2>
    <button type="button" class="plain" aria-label="${t('Cancel', '取消')}">${icon('close')}</button>
    </div><p role="status">${t('Checking your connection…', '正在檢查連線…')}</p><div class="challenge"></div>`;
  document.body.append(modal);
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort();
  modal.querySelector('button').onclick = cancel;
  modal.oncancel = cancel;
  window.addEventListener('pagehide', cancel);
  let widget;
  const deadline = setTimeout(() => controller.abort(new Error('verification')), 120000);
  try {
    modal.showModal();
    const config = await window.fetch('/api/rooms/config', { signal, cache: 'no-store' });
    if (!config.ok) throw new Error('failed');
    const { siteKey } = await config.json();
    if (!siteKey) {
      notify(t('Public hosting is paused. Choose Use host key if you have one.',
        '暫停公開開房。如有房主密碼，請選擇「使用房主密碼」。'));
      return;
    }
    if (signal.aborted) throw signal.reason;
    const cancelled = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const api = await Promise.race([loadWidget(), cancelled]);
    const box = modal.querySelector('.challenge');
    const status = modal.querySelector('p');
    status.textContent = t('Verify to open your room.', '完成驗證即可建立房間。');
    const challenge = new Promise((resolve, reject) => {
      const failed = () => reject(new Error('verification'));
      widget = api.render(box, {
        sitekey: siteKey, action: 'create_room', theme: 'light', language: t('en', 'zh-tw'),
        size: box.clientWidth >= 300 ? 'flexible' : 'compact',
        callback: resolve, 'expired-callback': failed, 'error-callback': failed, 'timeout-callback': failed
      });
    });
    const response = await Promise.race([challenge, cancelled]);
    status.textContent = t('Opening room…', '正在建立房間…');
    const result = await window.fetch('/api/rooms/ticket', {
      method: 'POST', signal, body: response, cache: 'no-store'
    });
    const data = await result.json();
    if (!result.ok || !data.ticket) throw new Error(data.reason || 'verification');
    if (!signal.aborted) return data.ticket;
  } catch (error) {
    if (error.name !== 'AbortError') notify(roomError(error.message));
  } finally {
    clearTimeout(deadline);
    window.removeEventListener('pagehide', cancel);
    if (widget != null) window.turnstile.remove(widget);
    modal.close();
    modal.remove();
  }
}
