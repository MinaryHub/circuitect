/** View 01: Project Settings, Load Schedule Editor, Excel/CSV & Company Catalog Importers, EPLAN Macro Library */

import { api } from "../api.js";
import { getLang, t } from "../i18n.js";
import { confirmDialog, esc, withBusy } from "../util.js";

const LOAD_TYPE_KEYS = ["motor_inv", "motor_dol", "servo", "heater", "solenoid_group", "sensor_group", "safety_circuit"];
const DETAILS_KEY = "circuitect_details_open";

// The standard macro library is static for the lifetime of the backend; fetch it once.
let standardMacrosPromise = null;
function getStandardMacros() {
  if (!standardMacrosPromise) {
    standardMacrosPromise = api.listMacros().catch((err) => {
      standardMacrosPromise = null;
      throw err;
    });
  }
  return standardMacrosPromise;
}

// Company catalog and company .ema macros only change through this view, so cache them
// per organization and refetch only after this view mutates them (not on every edit).
const tenantDataCache = new Map();
function getTenantData(tenantId) {
  if (!tenantDataCache.has(tenantId)) {
    const p = Promise.all([api.listCustomCatalog(tenantId), api.listCustomMacros(tenantId)]).then(([catalog, macros]) => ({
      catalog,
      macros,
    }));
    p.catch(() => tenantDataCache.delete(tenantId));
    tenantDataCache.set(tenantId, p);
  }
  return tenantDataCache.get(tenantId);
}
function invalidateTenantData(tenantId) {
  tenantDataCache.delete(tenantId);
}

// Large load lists are paged (and searchable) so an edit re-renders ~100 rows, not 400+.
const PAGINATE_AT = 150;
const PAGE_SIZE = 100;
const loadsView = { projectId: null, page: 0, query: "", revealId: null };

/** Make sure a load row is rendered (clear the filter, jump to its page) — used by "go to target". */
export function revealLoad(loadId) {
  loadsView.query = "";
  loadsView.revealId = loadId;
}

// Client-side limits mirror the backend model (backend/models.py LoadUnit).
const MAX_QTY = 1000;
function validateCell(field, raw) {
  const n = Number(raw);
  const isKo = getLang() === "ko";
  if (field === "quantity") {
    if (String(raw).trim() === "" || !Number.isInteger(n) || n < 1 || n > MAX_QTY)
      return isKo ? `수량은 1~${MAX_QTY} 사이의 정수여야 합니다.` : `Quantity must be a whole number from 1 to ${MAX_QTY}.`;
  } else if (field === "power_kw") {
    if (String(raw).trim() === "" || !Number.isFinite(n) || n < 0 || n > 10000)
      return isKo ? "용량(kW)은 0~10000 사이여야 합니다." : "Power must be between 0 and 10,000 kW.";
  } else if (field === "cable_length_m") {
    if (String(raw).trim() === "" || !Number.isFinite(n) || n < 1 || n > 2000)
      return isKo ? "케이블 길이는 1~2000 m 사이여야 합니다." : "Cable length must be between 1 and 2,000 m.";
  } else if (field === "tag") {
    if (!String(raw).trim()) return isKo ? "태그를 입력하세요." : "Tag cannot be empty.";
  }
  return null;
}

function readDetailsState() {
  try {
    return JSON.parse(localStorage.getItem(DETAILS_KEY) || "{}");
  } catch {
    return {};
  }
}
function writeDetailsState(id, open) {
  try {
    const st = readDetailsState();
    st[id] = open;
    localStorage.setItem(DETAILS_KEY, JSON.stringify(st));
  } catch {
    // ignore
  }
}

/** Next free tag like INV_3 that is not already used in the project. */
function nextFreeTag(loads, prefix) {
  const used = new Set(loads.map((l) => String(l.tag).toUpperCase()));
  for (let i = 1; i < 1000; i++) {
    const tag = `${prefix}_${String(i).padStart(2, "0")}`;
    if (!used.has(tag)) return tag;
  }
  return `${prefix}_${Date.now().toString(36).toUpperCase()}`;
}

function wireDropzone(zone, input) {
  if (!zone || !input) return;
  ["dragenter", "dragover"].forEach((ev) =>
    zone.addEventListener(ev, (e) => {
      e.preventDefault();
      zone.classList.add("drag-over");
    })
  );
  ["dragleave", "drop"].forEach((ev) => zone.addEventListener(ev, () => zone.classList.remove("drag-over")));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    if (e.dataTransfer?.files?.length) {
      input.files = e.dataTransfer.files;
      input.dispatchEvent(new Event("change"));
    }
  });
}

export async function renderLoadsView(container, design, onUpdateProject, onReloadDesign, showToast, isCurrent = () => true) {
  const { project, load_calculations } = design;
  const calcMap = new Map(load_calculations.map((c) => [c.unit_id, c]));
  const [{ catalog: customCatalog, macros: customMacros }, macros] = await Promise.all([
    getTenantData(project.tenant_id),
    getStandardMacros(),
  ]);
  if (!isCurrent()) return;
  const isKo = getLang() === "ko";
  const isUL = project.settings.standard_profile === "UL 508A";
  const detailsOpen = readDetailsState();

  const rowHtml = (u) => {
      const id = esc(u.id);
      const calc = calcMap.get(u.id);
      const isPower = ["motor_dol", "motor_inv", "servo", "heater"].includes(u.load_type);
      const isSafety = u.load_type === "safety_circuit";
      const isSol = u.load_type === "solenoid_group";
      const isInv = u.load_type === "motor_inv";
      const fieldAttrs = (field) => `data-field="${field}" data-idx="${id}"`;

      let optCell = '<span class="muted">-</span>';
      if (isSafety) {
        optCell = `
          <select class="input-inline mono" ${fieldAttrs("safety_level")} aria-label="Safety PL">
            ${["PLc", "PLd", "PLe"].map((pl) => `<option value="${pl}" ${(u.safety_level || "PLd") === pl ? "selected" : ""}>${pl}</option>`).join("")}
          </select>`;
      } else if (isInv) {
        optCell = `
          <label class="check-inline">
            <input type="checkbox" ${fieldAttrs("has_emi_filter")} ${u.has_emi_filter ? "checked" : ""}/>
            ${esc(t("optEmi"))}
          </label>`;
      } else if (isSol) {
        optCell = `
          <label class="check-inline">
            <input type="checkbox" ${fieldAttrs("has_surge_suppressor")} ${u.has_surge_suppressor ? "checked" : ""}/>
            ${esc(t("optSurge"))}
          </label>`;
      }

      return `
        <tr data-row="${id}">
          <td><input class="input-inline mono" ${fieldAttrs("tag")} value="${esc(u.tag)}" style="width:105px;font-weight:700" aria-label="${esc(t("thTag"))}" spellcheck="false" /></td>
          <td><input class="input-inline" ${fieldAttrs("name")} value="${esc(u.name)}" style="min-width:170px" aria-label="${esc(t("thName"))}" /></td>
          <td>
            <select class="input-inline" ${fieldAttrs("load_type")} style="min-width:140px" aria-label="${esc(t("thType"))}">
              ${LOAD_TYPE_KEYS.map((k) => `<option value="${k}" ${u.load_type === k ? "selected" : ""}>${esc(t("lt_" + k))}</option>`).join("")}
            </select>
          </td>
          <td class="num">
            ${
              isPower
                ? `<input class="input-inline num" type="number" step="0.1" min="0" ${fieldAttrs("power_kw")} value="${esc(u.power_kw)}" style="width:72px" aria-label="${esc(t("thKw"))}" />`
                : '<span class="muted">DC24V</span>'
            }
          </td>
          <td class="num"><input class="input-inline num" type="number" min="1" max="1000" step="1" ${fieldAttrs("quantity")} value="${esc(u.quantity)}" style="width:58px" aria-label="${esc(t("thQty"))}" /></td>
          <td class="num"><input class="input-inline num" type="number" min="1" max="2000" ${fieldAttrs("cable_length_m")} value="${esc(u.cable_length_m)}" style="width:60px" aria-label="${esc(t("thCable"))}" /></td>
          <td>${optCell}</td>
          <td class="num">${calc ? `${esc(calc.rated_current_a)} A` : "-"}</td>
          <td class="num">${calc ? (isUL ? `${esc(calc.wire_sq)}SQ / ${esc(calc.wire_awg)}` : `${esc(calc.wire_sq)} SQ`) : "-"}</td>
          <td class="num" title="${esc(calc?.formula_trace || "")}">${calc ? `${esc(calc.breaker_rating_a)}A` : "-"}</td>
          <td><button class="btn-icon btn-row-delete" data-remove="${id}" type="button" aria-label="${esc(t("btnDelete"))} ${esc(u.tag)}" title="${esc(t("btnDelete"))}">✕</button></td>
        </tr>`;
  };

  if (loadsView.projectId !== project.id) Object.assign(loadsView, { projectId: project.id, page: 0, query: "", revealId: loadsView.revealId });
  const paged = project.loads.length > PAGINATE_AT;
  const LT_LABEL = Object.fromEntries(LOAD_TYPE_KEYS.map((k) => [k, t("lt_" + k).toLowerCase()]));

  const catalogListHtml = customCatalog.length
    ? `
      <div class="table-wrap" style="margin-top:10px;max-height:190px;overflow-y:auto" data-keep-scroll="catalog">
        <table class="data-table">
          <thead>
            <tr>
              <th>${isKo ? "분류" : "Category"}</th>
              <th>${isKo ? "제조사" : "Manufacturer"}</th>
              <th>${isKo ? "사내 표준 파트넘버" : "Part Number"}</th>
              <th class="num">${isKo ? "정격" : "Rating"}</th>
              <th>${isKo ? "사양" : "Spec"}</th>
              <th class="num">${isKo ? "단가" : "Unit Price"}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${customCatalog
              .map(
                (it) => `
              <tr>
                <td><span class="tag-pill">${esc(it.category)}</span></td>
                <td>${esc(it.manufacturer)}</td>
                <td class="mono" style="font-weight:700;color:var(--ok-green)">${esc(it.part_number)}</td>
                <td class="num">${esc(it.rated_value)} ${it.category === "INVERTER" || it.category === "SERVO" ? "kW" : "A"}</td>
                <td>${esc(it.spec)}</td>
                <td class="num">₩${Number(it.unit_price_krw).toLocaleString()}</td>
                <td><button class="btn-icon btn-row-delete" data-del-cat="${esc(it.id)}" type="button" aria-label="${esc(t("btnDelete"))}" title="${esc(t("btnDelete"))}">✕</button></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>`
    : `<p class="hint-text">${esc(t("catEmpty"))}</p>`;

  const customMacrosHtml = customMacros.length
    ? `
      <div class="table-wrap" style="margin-top:10px">
        <table class="data-table">
          <thead>
            <tr>
              <th>${isKo ? "코드" : "Code"}</th>
              <th>${isKo ? "적용 부하유형" : "Target Load Type"}</th>
              <th>EPLAN .ema ${isKo ? "파일 경로" : "Path"}</th>
              <th>${isKo ? "변형/유형" : "Variant / Type"}</th>
              <th>${isKo ? "설명" : "Template Name"}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${customMacros
              .map(
                (cm) => `
              <tr>
                <td class="mono" style="font-weight:700">${esc(cm.macro_code)}</td>
                <td><span class="tag-pill">${esc(t("lt_" + cm.target_load_type))}</span></td>
                <td class="mono" style="font-size:11.5px;color:var(--accent-blue)">${esc(cm.eplan_file)}</td>
                <td class="mono">Var ${esc(cm.variant)} · ${esc(cm.representation_type)}</td>
                <td>${esc(cm.name)}</td>
                <td style="white-space:nowrap">
                  <a class="btn btn-secondary btn-sm" href="${esc(api.exportEmaUrl(project.id, cm.eplan_file))}" style="margin-right:4px">.ema XML</a>
                  <button class="btn-icon btn-row-delete" data-del-macro="${esc(cm.id)}" type="button" aria-label="${esc(t("btnDelete"))}" title="${esc(t("btnDelete"))}">✕</button>
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>`
    : `<p class="hint-text">${isKo ? "등록된 사내 커스텀 .ema 매크로가 없습니다. 위에서 등록하면 해당 부하유형의 EPLAN AML / 회로도 / .ema XML에 자동 매핑됩니다." : "No company custom .ema overrides yet. Add one above to override default EPLAN macro mappings across AML, schematics, and .ema XML exports."}</p>`;

  const totalKw = project.loads.reduce((acc, l) => acc + (Number(l.power_kw) || 0) * (Number(l.quantity) || 0), 0);

  container.innerHTML = `
    <div class="stack-gap">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">${esc(t("v1ProfileTitle"))}</h2>
            <p class="panel-subtitle">${esc(t("v1ProfileSub"))}</p>
          </div>
          <span class="tag-pill">${esc(project.id)}</span>
        </div>
        <div class="panel-body">
          <div class="settings-grid">
            <div class="field-group">
              <label class="field-label" for="inpProjName">${esc(t("lblProjectName"))}</label>
              <input id="inpProjName" class="input" value="${esc(project.name)}" />
            </div>
            <div class="field-group">
              <label class="field-label" for="inpClient">${esc(t("lblClient"))}</label>
              <input id="inpClient" class="input" value="${esc(project.client)}" />
            </div>
            <div class="field-group">
              <label class="field-label" for="selStandard">${esc(t("lblStandard"))}</label>
              <select id="selStandard" class="input">
                ${["IEC 60204-1", "KS C IEC 60364", "UL 508A"]
                  .map((s) => `<option value="${s}" ${project.settings.standard_profile === s ? "selected" : ""}>${s}</option>`)
                  .join("")}
              </select>
            </div>
            <div class="field-group">
              <label class="field-label" for="selPowerSys">${esc(t("lblPowerSys"))}</label>
              <select id="selPowerSys" class="input">
                ${[
                  ["3P_380V_60Hz", "3P 380V 60Hz"],
                  ["3P_440V_60Hz", "3P 440V 60Hz"],
                  ["3P_480V_60Hz", "3P 480V 60Hz (UL 508A)"],
                  ["3P_220V_60Hz", "3P 220V 60Hz"],
                  ["1P_220V_60Hz", "1P 220V 60Hz"],
                ]
                  .map(([v, l]) => `<option value="${v}" ${project.settings.power_system === v ? "selected" : ""}>${l}</option>`)
                  .join("")}
              </select>
            </div>
            <div class="field-group">
              <label class="field-label" for="selVendor">${esc(t("vendor"))}</label>
              <select id="selVendor" class="input">
                ${[...document.querySelectorAll("#quickVendorSelect option")]
                  .map((o) => `<option value="${esc(o.value)}" ${project.settings.preferred_vendor === o.value ? "selected" : ""}>${esc(o.textContent)}</option>`)
                  .join("")}
              </select>
            </div>
            <div class="field-group">
              <label class="field-label" for="selPlc">${esc(t("plc"))}</label>
              <select id="selPlc" class="input">
                ${[...document.querySelectorAll("#quickPlcSelect option")]
                  .map((o) => `<option value="${esc(o.value)}" ${project.settings.plc_vendor === o.value ? "selected" : ""}>${esc(o.textContent)}</option>`)
                  .join("")}
              </select>
            </div>
            <div class="field-group">
              <label class="field-label" for="inpAmbient">${esc(t("lblAmbient"))}</label>
              <input id="inpAmbient" class="input mono" type="number" min="15" max="50" value="${esc(project.settings.ambient_temp_c)}" />
            </div>
            <div class="field-group">
              <label class="field-label" for="inpSpare">${esc(t("lblSpare"))}</label>
              <input id="inpSpare" class="input mono" type="number" min="0" max="50" step="5" value="${Math.round(project.settings.io_spare_ratio * 100)}" />
            </div>
            <div class="field-group">
              <label class="field-label" for="inpTxKva">${isKo ? "수전 변압기 (kVA · IEC 60909)" : "Supply Tx (kVA · IEC 60909)"}</label>
              <input id="inpTxKva" class="input mono" type="number" min="50" max="5000" step="50" value="${esc(project.settings.supply_transformer_kva || 500)}" />
            </div>
            <div class="field-group">
              <label class="field-label" for="inpTxZ">${isKo ? "변압기 %Z / 간선(m)" : "Tx %Z / Feeder (m)"}</label>
              <div style="display:flex;gap:6px">
                <input id="inpTxZ" class="input mono" type="number" min="2" max="12" step="0.5" value="${esc(project.settings.supply_impedance_pct || 4.5)}" style="width:50%" title="${isKo ? "변압기 %Z" : "Transformer %Z"}" aria-label="${isKo ? "변압기 %Z" : "Transformer %Z"}" />
                <input id="inpFeederM" class="input mono" type="number" min="1" max="500" step="5" value="${esc(project.settings.feeder_length_m || 25)}" style="width:50%" title="${isKo ? "간선 길이 (m)" : "Main feeder length (m)"}" aria-label="${isKo ? "간선 길이 (m)" : "Main feeder length (m)"}" />
              </div>
            </div>
            <div class="field-group">
              <label class="field-label" for="selInstallType">${isKo ? "외함 설치형태 (IEC 60890)" : "Enclosure Install (IEC 60890)"}</label>
              <select id="selInstallType" class="input">
                ${[
                  ["freestanding_all_open", isKo ? "자립형 (사방 개방)" : "Freestanding (All Sides Open)"],
                  ["wall_mounted", isKo ? "벽부형 (후면 밀착)" : "Wall-Mounted (Rear Covered)"],
                  ["bayed_side_by_side", isKo ? "열반 연립형 (측면 밀착)" : "Bayed Side-by-Side"],
                ]
                  .map(([v, l]) => `<option value="${v}" ${(project.settings.enclosure_install_type || "freestanding_all_open") === v ? "selected" : ""}>${l}</option>`)
                  .join("")}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">${esc(t("v1LoadListTitle"))} <span class="count-pill">${esc(t("unitsCount", { n: project.loads.length }))} · ${totalKw.toFixed(1)} kW</span></h2>
            <p class="panel-subtitle">${esc(t("v1LoadListSub"))}</p>
          </div>
          <div class="btn-row">
            <button data-add="motor_inv" class="btn btn-secondary btn-sm" type="button">${esc(t("btnAddInv"))}</button>
            <button data-add="servo" class="btn btn-secondary btn-sm" type="button">${esc(t("btnAddServo"))}</button>
            <button data-add="heater" class="btn btn-secondary btn-sm" type="button">${esc(t("btnAddHeater"))}</button>
            <button data-add="solenoid_group" class="btn btn-secondary btn-sm" type="button">${esc(t("btnAddSol"))}</button>
            <button data-add="safety_circuit" class="btn btn-secondary btn-sm" type="button">${esc(t("btnAddSafety"))}</button>
          </div>
        </div>
        ${
          project.loads.length
            ? `${
                paged
                  ? `<div class="loads-toolbar">
              <input id="loadsSearch" class="input" type="search" value="${esc(loadsView.query)}" placeholder="${isKo ? "태그·이름·유형 검색…" : "Search tag, name, type…"}" aria-label="${isKo ? "부하 검색" : "Search loads"}" />
              <div class="pager" role="navigation" aria-label="${isKo ? "페이지" : "Pages"}">
                <button type="button" class="btn btn-secondary btn-sm" data-page-step="-1" aria-label="${isKo ? "이전 페이지" : "Previous page"}">‹</button>
                <span id="loadsPageInfo" class="muted mono"></span>
                <button type="button" class="btn btn-secondary btn-sm" data-page-step="1" aria-label="${isKo ? "다음 페이지" : "Next page"}">›</button>
              </div>
            </div>`
                  : ""
              }<div class="table-wrap" data-keep-scroll="loads">
          <table class="data-table load-table">
            <thead>
              <tr>
                <th>${esc(t("thTag"))}</th>
                <th>${esc(t("thName"))}</th>
                <th>${esc(t("thType"))}</th>
                <th class="num">${esc(t("thKw"))}</th>
                <th class="num">${esc(t("thQty"))}</th>
                <th class="num">${esc(t("thCable"))}</th>
                <th>${esc(t("thOptions"))}</th>
                <th class="num">${esc(t("thRatedA"))}</th>
                <th class="num">${esc(t("thWireSq"))}</th>
                <th class="num">${esc(t("thBreaker"))}</th>
                <th><span class="sr-only">${esc(t("btnDelete"))}</span></th>
              </tr>
            </thead>
            <tbody id="loadsBody"></tbody>
          </table>
        </div>`
            : `<div class="empty-state">${esc(t("loadsEmpty"))}</div>`
        }
      </div>

      <div class="grid-2">
        <div class="panel dropzone" id="dzLoads">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">${esc(t("v1ImportLoadsTitle"))}</h2>
              <p class="panel-subtitle">${esc(t("v1ImportLoadsSub"))}</p>
            </div>
            <a class="btn btn-secondary btn-sm" href="${esc(api.templateUrl("loads_csv"))}">${esc(t("btnLoadTpl"))}</a>
          </div>
          <div class="panel-body">
            <div class="file-row">
              <input id="inpLoadsFile" class="file-input" type="file" accept=".xlsx,.csv" aria-label="${esc(t("v1ImportLoadsTitle"))}" />
              <select id="selImportMode" class="input" style="width:130px" aria-label="Import mode">
                <option value="replace">${esc(t("optReplace"))}</option>
                <option value="append">${esc(t("optAppend"))}</option>
              </select>
              <button id="btnUploadLoads" class="btn btn-primary btn-sm" type="button">${esc(t("btnImportLoads"))}</button>
            </div>
            <p class="hint-text">.xlsx / .csv — ${esc(t("dropFileHint"))}</p>
          </div>
        </div>

        <div class="panel dropzone" id="dzCatalog">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">${esc(t("v1CatalogTitle"))}</h2>
              <p class="panel-subtitle">${esc(t("v1CatalogSubPrefix"))} <strong>${customCatalog.length}</strong> (MCCB · MC · VFD · Servo · SMPS)</p>
            </div>
            <div class="btn-row">
              <a class="btn btn-secondary btn-sm" href="${esc(api.templateUrl("catalog_csv"))}">${esc(t("btnCatTpl"))}</a>
              ${customCatalog.length ? `<button id="btnClearCatalog" class="btn btn-danger-ghost" type="button">${esc(t("btnReset"))}</button>` : ""}
            </div>
          </div>
          <div class="panel-body">
            <div class="file-row">
              <input id="inpCatalogFile" class="file-input" type="file" accept=".xlsx,.csv" aria-label="${esc(t("v1CatalogTitle"))}" />
              <button id="btnUploadCatalog" class="btn btn-primary btn-sm" type="button">${esc(t("btnImportCat"))}</button>
            </div>
            ${catalogListHtml}
          </div>
        </div>
      </div>

      <details class="panel panel-collapsible" data-details="macros" ${detailsOpen.macros !== false ? "open" : ""}>
        <summary class="panel-header">
          <div>
            <h2 class="panel-title">${isKo ? "표준 EPLAN 회로 매크로 라이브러리 (1-Click 모듈 조립)" : "Standard EPLAN Circuit Macro Library (1-Click Module Assembly)"}</h2>
            <p class="panel-subtitle">${isKo ? "검증된 표준 전장·제어 모듈(.ema)을 클릭해 부하·I/O·BOM·회로도를 즉시 조립합니다." : "Insert standardized EPLAN circuit macros (.ema) with pre-configured protection, I/O, and BOM specs."}</p>
          </div>
          <span class="tag-pill">${macros.length} ${isKo ? "개 표준 매크로" : "Standard Macros"}</span>
        </summary>
        <div class="panel-body">
          <div class="macro-grid">
            ${macros
              .map(
                (m) => `
              <div class="macro-card">
                <div class="macro-card-top">
                  <span class="tag-pill">${esc(m.category)}</span>
                  <span class="mono macro-file">${esc(m.eplan_file)}</span>
                </div>
                <strong style="font-size:13px">${esc(isKo ? m.name_ko : m.name_en)}</strong>
                <span class="macro-desc">${esc(isKo ? m.description_ko : m.description_en)}</span>
                <button class="btn btn-secondary btn-sm" data-apply-macro="${esc(m.macro_id)}" type="button">+ ${isKo ? "프로젝트에 삽입" : "Insert Macro"}</button>
              </div>`
              )
              .join("")}
          </div>
        </div>
      </details>

      <details class="panel panel-collapsible" data-details="customMacros" ${detailsOpen.customMacros ? "open" : ""}>
        <summary class="panel-header">
          <div>
            <h2 class="panel-title">${isKo ? "사내 EPLAN Electric P8 .ema 매크로 템플릿 에디터" : "Company EPLAN Electric P8 .ema Macro Library Editor"} <span class="count-pill">${customMacros.length}</span></h2>
            <p class="panel-subtitle">${isKo ? "제조사/조직별 사내 표준 .ema 파일 경로, Variant(A~P), Placeholder 변수 매핑을 관리하고 EPLAN용 .ema XML을 즉시 생성합니다." : "Map company-standard .ema macro paths, Variants (A–P), and Placeholder variables for EPLAN AML & .ema XML generation."}</p>
          </div>
          <a class="btn btn-secondary btn-sm" href="${esc(api.exportEmaUrl(project.id))}">${isKo ? "현재 프로젝트 .ema 다운로드" : "Download .ema XML"}</a>
        </summary>
        <div class="panel-body">
          <div class="ema-form">
            <div class="field-group">
              <label class="field-label" for="emaCode">${isKo ? "매크로 코드" : "Macro Code"}</label>
              <input id="emaCode" class="input mono" placeholder="STD-VFD-01" />
            </div>
            <div class="field-group">
              <label class="field-label" for="emaLoadType">${isKo ? "대상 부하유형" : "Load Type"}</label>
              <select id="emaLoadType" class="input">
                ${LOAD_TYPE_KEYS.map((k) => `<option value="${k}">${esc(t("lt_" + k))}</option>`).join("")}
              </select>
            </div>
            <div class="field-group">
              <label class="field-label" for="emaFile">EPLAN .ema ${isKo ? "파일명/경로" : "File Path"}</label>
              <input id="emaFile" class="input mono" placeholder="$(MD_MACROS)\\Company\\VFD_3P_v2.ema" />
            </div>
            <div class="field-group">
              <label class="field-label" for="emaVar">Variant</label>
              <select id="emaVar" class="input mono">
                ${"ABCDEFGHIJKLMNOP".split("").map((v) => `<option value="${v}">${v}</option>`).join("")}
              </select>
            </div>
            <div class="field-group">
              <label class="field-label" for="emaName">${isKo ? "템플릿명" : "Template Name"}</label>
              <input id="emaName" class="input" placeholder="Company VFD Standard" />
            </div>
            <button id="btnSaveCustomMacro" class="btn btn-primary btn-sm" type="button">${isKo ? "매크로 저장" : "Save .ema"}</button>
          </div>
          ${customMacrosHtml}
        </div>
      </details>
    </div>
  `;

  container.querySelectorAll("details[data-details]").forEach((d) => {
    d.addEventListener("toggle", () => writeDetailsState(d.dataset.details, d.open));
    // Clicking a link inside <summary> must not toggle the section.
    d.querySelectorAll("summary a").forEach((a) => a.addEventListener("click", (e) => e.stopPropagation()));
  });

  // --- Project settings ---
  const val = (sel) => container.querySelector(sel).value;
  const clamp = (n, lo, hi, dflt) => {
    const x = Number(n);
    return Number.isFinite(x) && String(n).trim() !== "" ? Math.max(lo, Math.min(hi, x)) : dflt;
  };
  const commitSettings = () => {
    const name = val("#inpProjName").trim();
    const client = val("#inpClient").trim();
    const settings = {
      standard_profile: val("#selStandard"),
      power_system: val("#selPowerSys"),
      ambient_temp_c: clamp(val("#inpAmbient"), 15, 50, 35),
      io_spare_ratio: clamp(val("#inpSpare"), 0, 50, 20) / 100,
      supply_transformer_kva: clamp(val("#inpTxKva"), 50, 5000, 500),
      supply_impedance_pct: clamp(val("#inpTxZ"), 2, 12, 4.5),
      feeder_length_m: clamp(val("#inpFeederM"), 1, 500, 25),
      enclosure_install_type: val("#selInstallType"),
      preferred_vendor: val("#selVendor"),
      plc_vendor: val("#selPlc"),
    };
    onUpdateProject((p) => {
      if (name) p.name = name;
      p.client = client;
      Object.assign(p.settings, settings);
    });
  };

  ["#inpProjName", "#inpClient", "#selStandard", "#selPowerSys", "#inpAmbient", "#inpSpare", "#inpTxKva", "#inpTxZ", "#inpFeederM", "#selInstallType", "#selVendor", "#selPlc"].forEach((sel) => {
    container.querySelector(sel).addEventListener("change", commitSettings);
  });

  // --- Company .ema macros ---
  container.querySelector("#btnSaveCustomMacro").addEventListener("click", (e) =>
    withBusy(e.currentTarget, async () => {
      const macro_code = val("#emaCode").trim();
      const eplan_file = val("#emaFile").trim();
      const target_load_type = val("#emaLoadType");
      const variant = val("#emaVar");
      const name = val("#emaName").trim() || `${macro_code} (${target_load_type})`;
      if (!macro_code || !eplan_file) {
        showToast(isKo ? "매크로 코드와 .ema 파일 경로를 입력하세요." : "Enter both Macro Code and EPLAN .ema file path.", "error");
        return;
      }
      try {
        invalidateTenantData(project.tenant_id);
        await api.saveCustomMacro({
          tenant_id: project.tenant_id,
          macro_code,
          eplan_file,
          variant,
          representation_type: "Multi-line",
          target_load_type,
          name,
          description: `Company template mapped to ${target_load_type}`,
          placeholder_vars: {
            "<DeviceTag>": "{iec_device_tag}",
            "<MCCB_Part>": "{breaker_part}",
            "<Drive_or_MC>": "{drive_or_mc}",
            "<Wire_SQ>": "{wire_sq}",
          },
        });
        showToast(isKo ? `사내 EPLAN 매크로 ${macro_code} 저장 완료` : `Saved company EPLAN macro ${macro_code} (Var ${variant})`, "success");
        await onReloadDesign();
      } catch (err) {
        showToast(err.message, "error");
      }
    })
  );

  container.querySelectorAll("[data-del-macro]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!(await confirmDialog(t("confirmDeleteMacro"), { okLabel: t("btnDelete"), danger: true }))) return;
      try {
        invalidateTenantData(project.tenant_id);
        await api.deleteCustomMacro(btn.dataset.delMacro);
        showToast(isKo ? "사내 매크로 매핑을 삭제했습니다." : "Deleted custom EPLAN macro mapping.", "success");
        await onReloadDesign();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  // --- Importers (with drag & drop) ---
  const inpLoadsFile = container.querySelector("#inpLoadsFile");
  const inpCatalogFile = container.querySelector("#inpCatalogFile");
  wireDropzone(container.querySelector("#dzLoads"), inpLoadsFile);
  wireDropzone(container.querySelector("#dzCatalog"), inpCatalogFile);

  container.querySelector("#btnUploadLoads").addEventListener("click", (e) =>
    withBusy(e.currentTarget, async () => {
      const file = inpLoadsFile.files?.[0];
      if (!file) {
        showToast(isKo ? "Excel(.xlsx) 또는 CSV 부하표 파일을 선택하세요." : "Please select an Excel (.xlsx) or CSV load schedule file.", "error");
        return;
      }
      try {
        const res = await api.importLoadsFile(project.id, file, val("#selImportMode"));
        showToast(isKo ? `부하표 임포트 완료 (${res.imported_count}개 유닛)` : `Imported ${res.imported_count} load units.`, "success");
        await onReloadDesign(res.design);
      } catch (err) {
        showToast(err.message, "error");
      }
    })
  );

  container.querySelector("#btnUploadCatalog").addEventListener("click", (e) =>
    withBusy(e.currentTarget, async () => {
      const file = inpCatalogFile.files?.[0];
      if (!file) {
        showToast(isKo ? "사내 부품 DB(.xlsx/.csv) 파일을 선택하세요." : "Please select a company catalog (.xlsx/.csv) file.", "error");
        return;
      }
      try {
        invalidateTenantData(project.tenant_id);
        const res = await api.importCatalogFile(file, project.tenant_id);
        showToast(isKo ? `사내 부품 DB ${res.imported_count}건 등록 완료` : `Registered ${res.imported_count} custom catalog items.`, "success");
        await onReloadDesign();
      } catch (err) {
        showToast(err.message, "error");
      }
    })
  );

  const btnClear = container.querySelector("#btnClearCatalog");
  if (btnClear) {
    btnClear.addEventListener("click", async () => {
      if (!(await confirmDialog(t("confirmClearCatalog"), { okLabel: t("btnReset"), danger: true }))) return;
      try {
        invalidateTenantData(project.tenant_id);
        await api.deleteCustomCatalogItem("__ALL__", project.tenant_id);
        showToast(isKo ? "사내 부품 DB를 초기화했습니다." : "Cleared custom company catalog.", "success");
        await onReloadDesign();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  container.querySelectorAll("[data-del-cat]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        // Pass tenant scope explicitly so deletes never hit another org's catalog.
        invalidateTenantData(project.tenant_id);
        await api.deleteCustomCatalogItem(btn.dataset.delCat, project.tenant_id);
        await onReloadDesign();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  // --- 1-Click Standard EPLAN Macro insertion ---
  container.querySelectorAll("[data-apply-macro]").forEach((btn) => {
    btn.addEventListener("click", () =>
      withBusy(btn, async () => {
        const macroId = btn.dataset.applyMacro;
        try {
          const updatedDesign = await api.applyMacro(project.id, macroId);
          showToast(isKo ? `표준 매크로 ${macroId} 삽입 완료 (회로도·BOM·I/O 자동 갱신)` : `Inserted macro ${macroId} — BOM, I/O & schematics updated.`, "success");
          await onReloadDesign(updatedDesign);
        } catch (err) {
          showToast(err.message, "error");
        }
      })
    );
  });

  // --- Load rows: painted per page/filter; events are delegated so repaints keep working ---
  const tbody = container.querySelector("#loadsBody");
  const pageInfo = container.querySelector("#loadsPageInfo");
  const visibleLoads = () => {
    const q = loadsView.query.trim().toLowerCase();
    if (!q) return project.loads;
    return project.loads.filter(
      (u) => u.tag.toLowerCase().includes(q) || u.name.toLowerCase().includes(q) || (LT_LABEL[u.load_type] || "").includes(q)
    );
  };
  const paintRows = () => {
    if (!tbody) return;
    const rows = visibleLoads();
    if (!paged) {
      tbody.innerHTML = rows.map(rowHtml).join("");
      return;
    }
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    if (loadsView.revealId) {
      const i = rows.findIndex((u) => u.id === loadsView.revealId);
      if (i >= 0) loadsView.page = Math.floor(i / PAGE_SIZE);
      loadsView.revealId = null;
    }
    loadsView.page = Math.min(Math.max(0, loadsView.page), pages - 1);
    const from = loadsView.page * PAGE_SIZE;
    const slice = rows.slice(from, from + PAGE_SIZE);
    tbody.innerHTML = slice.length
      ? slice.map(rowHtml).join("")
      : `<tr><td colspan="11" class="empty-cell">${isKo ? "검색 결과가 없습니다." : "No matching loads."}</td></tr>`;
    if (pageInfo) pageInfo.textContent = rows.length ? `${from + 1}–${from + slice.length} / ${rows.length}` : "0 / 0";
    container.querySelector('[data-page-step="-1"]').disabled = loadsView.page === 0;
    container.querySelector('[data-page-step="1"]').disabled = loadsView.page >= pages - 1;
  };
  paintRows();

  const searchInput = container.querySelector("#loadsSearch");
  let searchTimer = null;
  searchInput?.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      loadsView.query = searchInput.value;
      loadsView.page = 0;
      paintRows();
    }, 150);
  });
  container.querySelectorAll("[data-page-step]").forEach((btn) =>
    btn.addEventListener("click", () => {
      loadsView.page += Number(btn.dataset.pageStep);
      paintRows();
    })
  );

  // Inline load editing (mutations are keyed by load id, never by row index)
  tbody?.addEventListener("change", (e) => {
    const el = e.target.closest("[data-field]");
    if (!el) return;
    const loadId = el.dataset.idx;
    const field = el.dataset.field;
    const raw = el.type === "checkbox" ? el.checked : el.value;
    if (typeof raw !== "boolean") {
      const problem = validateCell(field, raw);
      el.classList.toggle("is-invalid", Boolean(problem));
      el.setAttribute("aria-invalid", problem ? "true" : "false");
      if (problem) {
        el.title = problem;
        const tag = project.loads.find((l) => l.id === loadId)?.tag || "";
        showToast(`${tag ? tag + " · " : ""}${problem}`, "error");
        return; // keep the user's value in the cell so they can correct it
      }
      el.removeAttribute("title");
    }
    onUpdateProject(
      (p) => {
        const item = p.loads.find((l) => l.id === loadId);
        if (!item) return;
        if (typeof raw === "boolean") item[field] = raw;
        else if (field === "power_kw" || field === "cable_length_m") item[field] = Math.max(0, Number(raw) || 0);
        else if (field === "quantity") item[field] = Math.max(1, parseInt(raw, 10) || 1);
        else if (field === "tag") item[field] = String(raw).trim() || item.tag;
        else {
          item[field] = raw;
          if (field === "load_type") {
            if (["solenoid_group", "sensor_group", "safety_circuit"].includes(raw)) {
              item.power_kw = 0;
              item.voltage = 24;
              item.phases = 0;
              if (raw === "safety_circuit" && !item.safety_level) item.safety_level = "PLd";
            } else if (raw === "servo") {
              item.power_kw = item.power_kw || 0.75;
              item.voltage = 220;
              item.phases = 1;
            } else {
              item.power_kw = item.power_kw || 1.5;
              item.voltage = 380;
              item.phases = 3;
            }
          }
        }
      },
      { silent: true }
    );
  });

  // Enter in a text/number cell commits and moves to the same column on the next row.
  tbody?.addEventListener("keydown", (e) => {
    const el = e.target.closest("input.input-inline");
    if (!el || el.type === "checkbox" || e.key !== "Enter") return;
    e.preventDefault();
    const nextInput = el.closest("tr")?.nextElementSibling?.querySelector(`[data-field="${el.dataset.field}"]`);
    if (nextInput) nextInput.focus();
    else el.blur();
  });

  tbody?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove]");
    if (!btn) return;
    const loadId = btn.dataset.remove;
    const idx = project.loads.findIndex((l) => l.id === loadId);
    const removed = project.loads[idx];
    if (!removed) return;
    btn.closest("tr")?.classList.add("row-removing");
    onUpdateProject((p) => {
      p.loads = p.loads.filter((l) => l.id !== loadId);
    }, { silent: true }).then(() => {
      showToast(t("toastLoadRemoved", { tag: removed.tag }), {
        type: "info",
        actionLabel: t("btnUndo"),
        onAction: () =>
          onUpdateProject((p) => {
            if (!p.loads.some((l) => l.id === loadId)) p.loads.splice(Math.min(idx, p.loads.length), 0, removed);
          }),
      });
    });
  });

  const PRESETS = {
    motor_inv: { prefix: "INV", name: isKo ? "신규 컨베이어 인버터" : "Conveyor VFD Motor", power_kw: 1.5, quantity: 1, voltage: 380, phases: 3 },
    servo: { prefix: "SRV", name: isKo ? "신규 AC 서보 축" : "AC Servo Axis", power_kw: 0.75, quantity: 1, voltage: 220, phases: 1 },
    heater: { prefix: "HTR", name: isKo ? "신규 공정 히터" : "Process Heater Zone", power_kw: 3.0, quantity: 1, voltage: 380, phases: 3, power_factor: 1.0, efficiency: 1.0 },
    solenoid_group: { prefix: "SOL", name: isKo ? "신규 솔레노이드 그룹" : "Pneumatic Solenoid Group", power_kw: 0, quantity: 8, voltage: 24, phases: 0 },
    safety_circuit: { prefix: "SAFETY", name: isKo ? "비상정지 안전 회로" : "E-Stop Safety Circuit", power_kw: 0, quantity: 2, voltage: 24, phases: 0, safety_level: "PLd" },
  };

  container.querySelectorAll("[data-add]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const load_type = btn.dataset.add;
      loadsView.query = "";
      loadsView.page = Number.MAX_SAFE_INTEGER; // clamped to the last page on repaint
      const { prefix, ...preset } = PRESETS[load_type];
      let addedTag = "";
      onUpdateProject(
        (p) => {
          addedTag = nextFreeTag(p.loads, prefix);
          p.loads.push({
            id: `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            cable_length_m: 15,
            power_factor: 0.85,
            efficiency: 0.88,
            demand_factor: 0.85,
            has_surge_suppressor: true,
            has_emi_filter: true,
            notes: "",
            ...preset,
            tag: addedTag,
            load_type,
          });
        },
        { silent: true }
      ).then(() => {
        showToast(t("toastLoadAdded", { tag: addedTag }), "success");
        // Focus the name of the freshly added row so the user can type right away.
        const rows = document.querySelectorAll(".load-table tbody tr");
        const last = rows[rows.length - 1];
        const nameInput = last?.querySelector('[data-field="name"]');
        if (nameInput) {
          nameInput.focus();
          nameInput.select();
          last.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
      });
    });
  });
}
