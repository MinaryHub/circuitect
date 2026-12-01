/** View 04: Interactive Multi-Sheet IEC 61082 SVG Schematic Viewer & Terminal Strip */

import { api } from "../api.js";
import { getLang, t } from "../i18n.js";
import { esc, getDrawingSvg, virtualTable } from "../util.js";

let activeSheetIndex = 0;
let currentZoom = 1.0;
const MAX_SHEET_TABS = 12; // beyond this, a picker replaces the row of tab buttons

export function renderSchematicView(container, design) {
  const { project, schematic_sheets: sheets, terminals } = design;
  if (activeSheetIndex >= sheets.length) activeSheetIndex = 0;
  const activeSheet = sheets[activeSheetIndex];
  const isKo = getLang() === "ko";
  const sheetUrl = activeSheet ? api.exportUrl(project.id, "svg", { sheet: activeSheetIndex + 1 }) : null;
  const sheetLabel = (sh) => `${sh.code}: ${sh.title}`;

  const sheetNavHtml =
    sheets.length <= MAX_SHEET_TABS
      ? `<div class="sheet-tabs">${sheets
          .map(
            (sh, i) =>
              `<button type="button" class="sheet-tab ${i === activeSheetIndex ? "active" : ""}" data-sheet-idx="${i}">${esc(sheetLabel(sh))}</button>`
          )
          .join("")}</div>`
      : `<div class="sheet-picker">
          <button type="button" class="btn btn-secondary btn-sm" data-sheet-step="-1" ${activeSheetIndex === 0 ? "disabled" : ""} aria-label="${isKo ? "이전 시트" : "Previous sheet"}">‹</button>
          <select id="sheetSelect" class="input" aria-label="${isKo ? "시트 선택" : "Select sheet"}">
            ${sheets.map((sh, i) => `<option value="${i}" ${i === activeSheetIndex ? "selected" : ""}>${esc(sheetLabel(sh))}</option>`).join("")}
          </select>
          <button type="button" class="btn btn-secondary btn-sm" data-sheet-step="1" ${activeSheetIndex === sheets.length - 1 ? "disabled" : ""} aria-label="${isKo ? "다음 시트" : "Next sheet"}">›</button>
          <span class="muted mono">${activeSheetIndex + 1} / ${sheets.length}</span>
        </div>`;

  container.innerHTML = `
    <div class="stack-gap">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">${esc(t("v4Title"))}</h2>
            <p class="panel-subtitle">${esc(t("v4Sub"))}</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <div class="zoom-group" title="${esc(t("zoomHint"))}">
              <button id="btnZoomOut" class="btn btn-secondary btn-sm" type="button" aria-label="Zoom out">−</button>
              <button id="btnZoomReset" class="btn btn-secondary btn-sm mono" type="button" aria-label="Reset zoom">${Math.round(currentZoom * 100)}%</button>
              <button id="btnZoomIn" class="btn btn-secondary btn-sm" type="button" aria-label="Zoom in">+</button>
            </div>
            ${sheetUrl ? `<a class="btn btn-secondary btn-sm" href="${esc(sheetUrl)}">SVG</a>` : ""}
            <a class="btn btn-secondary btn-sm" href="${esc(api.exportUrl(project.id, "eplan_aml"))}">EPLAN AML</a>
            <a class="btn btn-primary btn-sm" href="${esc(api.exportUrl(project.id, "dxf"))}">AutoCAD DXF</a>
          </div>
        </div>
        <div class="panel-body stack-gap">
          ${sheetNavHtml}
          <div class="inspector-bar" id="deviceInspector">
            <span><strong>${isKo ? "심볼 인스펙터:" : "Symbol Inspector:"}</strong> ${esc(t("v4InspectorHint"))}</span>
            <span class="mono" style="color:var(--accent-blue)">${activeSheet ? `${esc(activeSheet.code)} (${activeSheetIndex + 1}/${sheets.length})` : ""}</span>
          </div>
          <div class="schematic-stage" id="schematicStage" aria-busy="true">
            <div class="drawing-loading">${isKo ? "도면 불러오는 중…" : "Loading drawing…"}</div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">${esc(t("v4TermTitle"))}</h2>
            <p class="panel-subtitle">${esc(t("terminalsShowing", { n: terminals.length }))}</p>
          </div>
          <a class="btn btn-secondary btn-sm" href="${esc(api.exportUrl(project.id, "terminals_csv"))}">${esc(t("btnTermCsv"))}</a>
        </div>
        <div class="table-wrap sticky-head" style="max-height:420px;overflow-y:auto" id="termWrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${isKo ? "단자대" : "Terminal"}</th>
                <th>${isKo ? "와이어 번호" : "Wire No."}</th>
                <th class="num">${isKo ? "굵기" : "SQ"}</th>
                <th>${isKo ? "색상" : "Color"}</th>
                <th>${isKo ? "From (판넬 내부)" : "From (Internal)"}</th>
                <th>${isKo ? "To (현장 기기)" : "To (Field)"}</th>
                <th>${isKo ? "신호 설명" : "Signal"}</th>
              </tr>
            </thead>
            <tbody id="termBody"></tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  // --- Terminal strip (virtualized for large projects) ---
  virtualTable({
    wrap: container.querySelector("#termWrap"),
    tbody: container.querySelector("#termBody"),
    rows: terminals,
    colSpan: 7,
    renderRow: (tr) => `
      <tr>
        <td class="mono" style="font-weight:700">${esc(tr.strip)}:${String(tr.terminal_no).padStart(3, "0")}</td>
        <td class="mono">${esc(tr.wire_number)}</td>
        <td class="num">${esc(tr.wire_sq)} SQ</td>
        <td class="mono">${esc(tr.wire_color)}</td>
        <td>${esc(tr.from_device)}</td>
        <td>${esc(tr.to_device)}</td>
        <td>${esc(tr.signal)}</td>
      </tr>`,
  });

  // --- Zoom (resize the SVG so the scroll area grows instead of clipping) ---
  const stage = container.querySelector("#schematicStage");
  const applyZoom = () => {
    const svg = stage.querySelector(".schematic-svg");
    if (svg) {
      svg.style.transform = "";
      svg.style.width = `${currentZoom * 100}%`;
      svg.style.maxWidth = "none";
    }
    container.querySelector("#btnZoomReset").textContent = `${Math.round(currentZoom * 100)}%`;
  };
  const setZoom = (z) => {
    currentZoom = Math.min(3.0, Math.max(0.5, +z.toFixed(2)));
    applyZoom();
  };
  container.querySelector("#btnZoomIn").addEventListener("click", () => setZoom(currentZoom + 0.15));
  container.querySelector("#btnZoomOut").addEventListener("click", () => setZoom(currentZoom - 0.15));
  container.querySelector("#btnZoomReset").addEventListener("click", () => setZoom(1.0));
  stage.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom(currentZoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    },
    { passive: false }
  );

  // --- Sheet navigation ---
  const goSheet = (idx, focusSel) => {
    activeSheetIndex = Math.max(0, Math.min(sheets.length - 1, idx));
    renderSchematicView(container, design);
    if (focusSel) container.querySelector(focusSel)?.focus();
  };
  container.querySelectorAll("[data-sheet-idx]").forEach((btn) => {
    btn.addEventListener("click", () => goSheet(Number(btn.dataset.sheetIdx), `[data-sheet-idx="${btn.dataset.sheetIdx}"]`));
  });
  container.querySelector("#sheetSelect")?.addEventListener("change", (e) => goSheet(Number(e.target.value), "#sheetSelect"));
  container.querySelectorAll("[data-sheet-step]").forEach((btn) => {
    btn.addEventListener("click", () => goSheet(activeSheetIndex + Number(btn.dataset.sheetStep), `[data-sheet-step="${btn.dataset.sheetStep}"]`));
  });

  // --- Load only the visible sheet's drawing ---
  if (!activeSheet) {
    stage.innerHTML = "";
    stage.removeAttribute("aria-busy");
    return;
  }
  const inspector = container.querySelector("#deviceInspector");
  const showSvg = (svgText) => {
    if (!stage.isConnected) return; // view was re-rendered meanwhile
    stage.innerHTML = svgText;
    stage.removeAttribute("aria-busy");
    applyZoom();
    stage.querySelectorAll(".sch-device").forEach((el) => {
      el.addEventListener("click", () => {
        const dev = el.getAttribute("data-device") || "";
        const desc = el.getAttribute("data-desc") || "";
        inspector.innerHTML = `
          <span><strong class="mono" style="color:var(--accent-blue)">${esc(dev)}</strong> — ${esc(desc)}</span>
          <span class="tag-pill">SSOT Synced</span>
        `;
      });
    });
  };
  if (activeSheet.svg) showSvg(activeSheet.svg); // full (non-lite) designs still embed it
  else
    getDrawingSvg(design, sheetUrl)
      .then(showSvg)
      .catch((err) => {
        if (stage.isConnected) stage.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      });
}
