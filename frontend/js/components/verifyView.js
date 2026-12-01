/** View 06: Deterministic ERC/DRC Verification & Knowledge-Base AI Review */

import { api } from "../api.js";
import { getLang, t } from "../i18n.js";
import { esc } from "../util.js";

const SEV_ORDER = { ERROR: 0, WARNING: 1, INFO: 2 };
// PROJECT / SYSTEM findings are project-wide and have nothing specific to jump to.
const isNavigable = (target) => Boolean(target) && !/^(PROJECT|SYSTEM)$/i.test(String(target).trim());
let activeFilter = "ALL";

export function renderVerifyView(container, design, onNavigate = null) {
  const { project, rule_checks: rawRules } = design;
  const rules = [...rawRules].sort((a, b) => (SEV_ORDER[a.severity] ?? 3) - (SEV_ORDER[b.severity] ?? 3));
  const errCnt = rules.filter((r) => r.severity === "ERROR").length;
  const warnCnt = rules.filter((r) => r.severity === "WARNING").length;
  const infoCnt = rules.filter((r) => r.severity === "INFO").length;
  const aiCnt = rules.filter((r) => r.category === "AI_REVIEW").length;
  const isKo = getLang() === "ko";

  const filters = [
    ["ALL", `${t("filterAll")} (${rules.length})`, ""],
    ["ERROR", `ERROR (${errCnt})`, "sev-ERROR"],
    ["WARNING", `WARNING (${warnCnt})`, "sev-WARNING"],
    ["INFO", `INFO (${infoCnt})`, "sev-INFO"],
    ["AI_REVIEW", `${isKo ? "AI 리뷰" : "AI Review"} (${aiCnt})`, ""],
  ];
  if (!filters.some(([k]) => k === activeFilter)) activeFilter = "ALL";

  const visible = rules.filter((r) =>
    activeFilter === "ALL" ? true : activeFilter === "AI_REVIEW" ? r.category === "AI_REVIEW" : r.severity === activeFilter
  );

  const cardsHtml = visible.length
    ? visible
        .map(
          (r) => `
      <article class="rule-row rule-${esc(r.severity)}">
        <div class="rule-row-top">
          <span class="sev-badge sev-${esc(r.severity)}">${esc(r.severity)}</span>
          <span class="tag-pill">${esc(r.rule_id)}</span>
          <span class="tag-pill">${esc(r.category)}</span>
          <span class="rule-title">${esc(r.title)}</span>
          <span class="rule-ref">${esc(r.standard_ref)} · ${isKo ? "대상" : "Target"}: ${
            onNavigate && isNavigable(r.target_tag)
              ? `<button type="button" class="target-link mono" data-goto-target="${esc(r.target_tag)}" title="${isKo ? "해당 위치로 이동" : "Go to this item"}">${esc(r.target_tag)} ↗</button>`
              : `<span class="mono">${esc(r.target_tag)}</span>`
          }</span>
        </div>
        <p class="rule-detail">${esc(r.detail)}</p>
        <p class="rule-rec">${esc(t("lblAction"))}: ${esc(r.recommendation)}</p>
      </article>`
        )
        .join("")
    : `<div class="empty-state">${esc(t("verifyEmpty"))}</div>`;

  container.innerHTML = `
    <div class="stack-gap">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">${esc(t("v6Title"))}</h2>
            <p class="panel-subtitle">${esc(t("v6Sub"))} · ${isKo ? "규격" : "Standard"}: ${esc(project.settings.standard_profile)}</p>
          </div>
          <a class="btn btn-primary btn-sm" href="${esc(api.exportUrl(project.id, "fat_md"))}">${esc(t("btnFatDownload"))}</a>
        </div>
        <div class="panel-body stack-gap">
          <div class="filter-chips" role="tablist" aria-label="Filter">
            ${filters
              .map(
                ([k, label, cls]) =>
                  `<button type="button" role="tab" aria-selected="${k === activeFilter}" class="chip-btn ${k === activeFilter ? "active" : ""}" data-filter="${k}"><span class="chip-dot ${cls}"></span>${esc(label)}</button>`
              )
              .join("")}
          </div>
          <div class="rule-list">${cardsHtml}</div>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeFilter = btn.dataset.filter;
      renderVerifyView(container, design, onNavigate);
      container.querySelector(`[data-filter="${activeFilter}"]`)?.focus();
    });
  });

  container.querySelectorAll("[data-goto-target]").forEach((btn) => {
    btn.addEventListener("click", () => onNavigate?.(btn.dataset.gotoTarget));
  });
}
