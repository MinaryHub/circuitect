/** Shared UI helpers: HTML escaping, currency, confirm dialog, focus/scroll preservation. */

import { t } from "./i18n.js";

/** Escape a value for safe interpolation into HTML text or attribute context. */
export function esc(val) {
  return String(val ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function won(n) {
  return `₩${Number(n || 0).toLocaleString()}`;
}

/**
 * Accessible promise-based confirm dialog (replaces window.confirm, which is
 * blocked in some embedded WebViews and cannot be translated/styled).
 */
export function confirmDialog(message, { okLabel, danger = false } = {}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.setAttribute("role", "alertdialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.innerHTML = `
      <div class="modal-panel" style="max-width:420px">
        <div class="modal-body"><p style="margin:0;font-size:14px;line-height:1.55">${esc(message)}</p></div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-act="cancel">${esc(t("btnCancel"))}</button>
          <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"}" data-act="ok">${esc(okLabel || t("btnConfirm"))}</button>
        </div>
      </div>`;
    const prevFocus = document.activeElement;
    const close = (result) => {
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      if (prevFocus && typeof prevFocus.focus === "function") prevFocus.focus();
      resolve(result);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        close(true);
      }
    };
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close(false);
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (act) close(act === "ok");
    });
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(backdrop);
    backdrop.querySelector('[data-act="ok"]').focus();
  });
}

/**
 * Capture which inline field had focus (by its stable selector) plus scroll
 * positions, so a full view re-render does not throw the user's cursor away
 * when they Tab between cells of an editable table.
 */
export function captureViewState(container) {
  const active = document.activeElement;
  let focusSel = null;
  let selStart = null;
  let selEnd = null;
  if (active && container.contains(active)) {
    if (active.id) focusSel = `#${CSS.escape(active.id)}`;
    else if (active.dataset.field && active.dataset.idx !== undefined)
      focusSel = `[data-field="${CSS.escape(active.dataset.field)}"][data-idx="${CSS.escape(active.dataset.idx)}"]`;
    try {
      selStart = active.selectionStart;
      selEnd = active.selectionEnd;
    } catch {
      // number inputs throw on selectionStart access
    }
  }
  const scrollers = [...container.querySelectorAll("[data-keep-scroll]")].map((el) => [
    el.dataset.keepScroll,
    el.scrollTop,
    el.scrollLeft,
  ]);
  return { focusSel, selStart, selEnd, scrollers, winY: window.scrollY };
}

export function restoreViewState(container, st) {
  if (!st) return;
  for (const [key, top, left] of st.scrollers) {
    const el = container.querySelector(`[data-keep-scroll="${CSS.escape(key)}"]`);
    if (el) {
      el.scrollTop = top;
      el.scrollLeft = left;
    }
  }
  if (st.focusSel) {
    const el = container.querySelector(st.focusSel);
    if (el) {
      el.focus({ preventScroll: true });
      if (st.selStart !== null && typeof el.setSelectionRange === "function") {
        try {
          el.setSelectionRange(st.selStart, st.selEnd);
        } catch {
          // ignore
        }
      }
    }
  }
  window.scrollTo({ top: st.winY });
}

/** Run an async action with a button disabled + busy state; returns the action's result. */
export async function withBusy(btn, fn) {
  if (!btn) return fn();
  if (btn.dataset.busy === "1") return undefined;
  btn.dataset.busy = "1";
  btn.disabled = true;
  btn.classList.add("is-busy");
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.classList.remove("is-busy");
    delete btn.dataset.busy;
  }
}
