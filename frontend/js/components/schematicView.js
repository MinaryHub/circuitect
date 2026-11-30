/** View 04: Interactive Multi-Sheet IEC 61082 SVG Schematic Viewer & Terminal Strip */

import { api } from "../api.js";
import { getLang, t } from "../i18n.js";
import { esc, won } from "../util.js";

let activeSheetIndex = 0;
let currentZoom = 1.0;

export function renderSchematicView(container, design) {
  const { project, schematic_sheets: sheets, terminals } = design;
  if (activeSheetIndex >= sheets.length) activeSheetIndex = 0;
  const activeSheet = sheets[activeSheetIndex];
  const isKo = getLang() === "ko";

  const tabsHtml = sheets
    .map(
      (sh, i) =>
        `<button type="button" class="sheet-tab ${i === activeSheetIndex ? "active" : ""}" data-sheet-idx="${i}">
          ${esc(sh.code)}: ${esc(sh.title)}
        </button>`
    )
    .join("");

  const termRows = terminals
    .map(
      (tr) => `
      <tr>
        <td class="mono" style="font-weight:700">${esc(tr.strip)}:${String(tr.terminal_no).padStart(3, "0")}</td>
        <td class="mono">${esc(tr.wire_number)}</td>
        <td class="num">${esc(tr.wire_sq)} SQ</td>
        <td class="mono">${esc(tr.wire_color)}</td>
        <td>${esc(tr.from_device)}</td>
        <td>${esc(tr.to_device)}</td>
        <td>${esc(tr.signal)}</td>
      </tr>`
    )
    .join("");

  container.innerHTML = `
    <div class="stack-gap">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">${t("v4Title")}</h2>
            <p class="panel-subtitle">${t("v4Sub")}</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <div class="zoom-group" title="${esc(t("zoomHint"))}">
              <button id="btnZoomOut" class="btn btn-secondary btn-sm" type="button" aria-label="Zoom out">−</button>
              <button id="btnZoomReset" class="btn btn-secondary btn-sm mono" type="button" aria-label="Reset zoom">${Math.round(currentZoom * 100)}%</button>
              <button id="btnZoomIn" class="btn btn-secondary btn-sm" type="button" aria-label="Zoom in">+</button>
            </div>
            <a class="btn btn-secondary btn-sm" href="${api.exportUrl(project.id, "svg", { sheet: activeSheet.sheet_no })}">SVG</a>
            <a class="btn btn-secondary btn-sm" href="${api.exportUrl(project.id, "eplan_aml")}">EPLAN AML</a>
            <a class="btn btn-primary btn-sm" href="${api.exportUrl(project.id, "dxf")}">AutoCAD DXF</a>
          </div>
        </div>
        <div class="panel-body stack-gap">
          <div class="sheet-tabs">${tabsHtml}</div>
          <div class="inspector-bar" id="deviceInspector">
            <span><strong>${isKo ? "심볼 인스펙터:" : "Symbol Inspector:"}</strong> ${t("v4InspectorHint")}</span>
            <span class="mono" style="color:var(--accent-blue)">${activeSheet.code} (${activeSheet.sheet_no}/${sheets.length})</span>
          </div>
          <div class="schematic-stage" id="schematicStage">${activeSheet.svg}</div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">${t("v4TermTitle")}</h2>
            <p class="panel-subtitle">${esc(t("terminalsShowing", { n: terminals.length }))}</p>
          </div>
          <a class="btn btn-secondary btn-sm" href="${api.exportUrl(project.id, "terminals_csv")}">${t("btnTermCsv")}</a>
        </div>
        <div class="table-wrap sticky-head" style="max-height:420px;overflow-y:auto" data-keep-scroll="terminals">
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
            <tbody>${termRows}</tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  // Zoom by resizing the SVG (not CSS transform) so the scroll area grows with
  // the drawing instead of clipping it.
  const stage = container.querySelector("#schematicStage");
  const applyZoom = () => {
    const svg = container.querySelector(".schematic-svg");
    if (svg) {
      svg.style.transform = "";
      svg.style.width = `${currentZoom * 100}%`;
      svg.style.maxWidth = "none";
    }
    container.querySelector("#btnZoomReset").textContent = `${Math.round(currentZoom * 100)}%`;
  };
  applyZoom();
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

  container.querySelectorAll("[data-sheet-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeSheetIndex = Number(btn.dataset.sheetIdx);
      renderSchematicView(container, design);
      container.querySelector(`[data-sheet-idx="${activeSheetIndex}"]`)?.focus();
    });
  });

  const inspector = container.querySelector("#deviceInspector");
  container.querySelectorAll(".sch-device").forEach((el) => {
    el.addEventListener("click", () => {
      const dev = el.getAttribute("data-device") || "";
      const desc = el.getAttribute("data-desc") || "";
      inspector.innerHTML = `
        <span><strong class="mono" style="color:var(--accent-blue)">${esc(dev)}</strong> — ${esc(desc)}</span>
        <span class="tag-pill">SSOT Synced</span>
      `;
    });
  });
}
