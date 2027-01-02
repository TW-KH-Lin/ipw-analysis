// The v182 engine owns the data and all calculations. Use its existing controls
// and panel transitions so that changing the layout never copies workbook state.
const $ = id => document.getElementById(id);
const paths = {
  data:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  clean:"M4 20l10-10 4 4-6 6H4zM13 11l5-5m-2 2 3-3M5 4v6M2 7h6m12 9v5m-2-2h4",
  classification:"M3 5h4v4H3zm0 10h4v4H3zm8-8h10m-10 10h10",
  merge:"M4 4v4c0 6 8 3 8 10v3m8-17v4c0 6-8 3-8 10m-4-1 4 4 4-4",
  labels:"M3 4h9l9 9-8 8-10-10zM8 8h.1",
  screen:"M3 5h17M3 11h12M3 17h7",
  change:"M2 19h20M2 15h7V6h13M12 2v20",
  gaussian:"M2 19h20M2 16c7 0 5-12 10-12s3 12 10 12",
  trend:"M3 4v16h18M6 14l4-5 4 3 7-8",
  period:"M3 6h18v15H3zM3 11h18M8 3v6m8-6v6M7 15h2m4 0h3",
  compare:"M2 5h8v14H2zm12 0h8v14h-8zM5 9h2m10 0h2M5 13h2m10 0h2",
  "zone-profile":"M3 21h18M5 17v-6m5 6V3m5 14V8m5 9V5",
  correlation:"M3 3v18h18M7 15h.8m2-5h.8m3.3 2h.8m1-5h.8M19 4h.8M19 10h.8",
  lot:"M10 3a7 7 0 1 0 .1 0M15 15l6 6M7 10l2 2 4-4",
  release:"M12 2l8 3v7c0 4-4 8-8 10-4-2-8-6-8-10V5zM8 11l3 3 5-5",
  export:"M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  menu:"M3 5h18M3 12h18M3 19h18", close:"M5 5l14 14M5 19 19 5",
  external:"M13 3h8v8M21 3 10 14M9 5H4v15h15v-5",
  history:"M3 5v5h5m-5 0a9 9 0 1 1 2 8M12 7v5l3 2",
  plus:"M12 4v16M4 12h16", chevron:"M9 5l7 7-7 7",
  books:"M3 4h5v16H3zm5 0h4v16H8zm6 1 4-1 4 15-4 1z",
  filters:"M3 7h6m4 0h8M3 17h10m4 0h4M9 4v6h4V4zM13 14v6h4v-6z",
  lock:"M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3",
  expand:"M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
  search:"M10 3a7 7 0 1 0 .1 0M15 15l6 6"
};
const groups = {
  Data: ["data", "clean", "classification", "merge", "labels"],
  Analysis: ["gaussian", "screen", "change", "trend", "period", "compare", "zone-profile", "correlation"],
  Quality: ["lot", "release"], Output: ["export"]
};
const tools = {
  data: ["Data overview", "Review lot summaries or inspect a single lot."],
  clean: ["Clean data", "Build Clean_Data or Clean_Data_Cor from Auswertung."],
  classification: ["Lots & classification", "Find lots and edit their classification."],
  merge: ["Merge & import", "Merge new lots or add parameters to existing rows in Auswertung."],
  labels: ["Data labels", "Mark reported problems and review saved labels."],
  screen: ["Parameter screening","Compare two groups using one mean per Lot."],
  change: ["Process change","Track the Lot mean or spread over production time."],
  gaussian: ["Gaussian fit","Compare distributions across lots, groups and worksheets."],
  trend: ["Parameter trend","Track lot means and zone values over time."],
  period: ["Period comparison","Compare time periods or individual lots."],
  compare: ["Compare workbooks","Compare two or three Excel files."],
  "zone-profile": ["Zone profile","Check differences across Zones 1–6."],
  correlation: ["Correlation","Explore relationships between parameters."],
  lot: ["New lot assessment","Review MR values, zone maps and ZM plans."],
  release: ["Lot release","Check a lot against historical or filtered data."],
  export: ["Save & export","Download analysis results and manage your device settings."]
};
const icon = name => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>';
const redraw = () => requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
const small = matchMedia("(max-width: 930px)");
const body = document.body;

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("i[data-icon]").forEach(node => node.outerHTML = icon(node.dataset.icon));
  bindNavigation();
  bindWorkbook();
  bindViews();
  // Keep the investigation integration above the global workbook controls.
  const investigation = document.querySelector("#context > .complaint-context");
  if (investigation) $("context").before(investigation);
});

function bindNavigation() {
  const nav = $("tools");
  nav.innerHTML = '<label class="find">'+icon("search")+'<input id="find-tool" type="search" aria-label="Find a tool" placeholder="Find a tool"></label>';
  for (const [group, ids] of Object.entries(groups)) {
    const section = document.createElement("section");
    section.innerHTML = '<h2>'+group+'</h2>';
    for (const id of ids) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.tool = id;
      button.innerHTML = icon(id)+tools[id][0];
      button.title = tools[id][1];
      section.append(button);
    }
    nav.append(section);
  }
  nav.insertAdjacentHTML("beforeend", '<p hidden id="no-tool">No matching tools</p>');
  const buttons = [...nav.querySelectorAll("[data-tool]")];
  const search = $("find-tool");
  function filterTools() {
    const query = search.value.toLowerCase().trim();
    for (const button of buttons) {
      const terms = tools[button.dataset.tool].join(" ")+" "+button.parentElement.firstChild.textContent;
      button.hidden = !terms.toLowerCase().includes(query);
    }
    nav.querySelectorAll("section").forEach(s => s.hidden = !s.querySelector("button:not([hidden])"));
    $("no-tool").hidden = buttons.some(b => !b.hidden);
  }
  search.addEventListener("input", filterTools);
  search.addEventListener("keydown", event => {
    if (event.key === "Enter") buttons.find(b => !b.hidden)?.click();
  });
  const quick = ["gaussian", "trend", "lot", "compare", "zone-profile", "correlation"];
  $("quick").innerHTML = quick.map(id => '<button type="button" data-tool="'+id+'">'+icon(id)+'<span><b>'+tools[id][0]+'</b>'+tools[id][1]+'</span>'+icon("chevron")+'</button>').join("");
  const heading = $("workspace-screen-title");
  const shell = document.querySelector("main");
  const bar = document.querySelector(".topbar");
  function menu(show) {
    const modal = small.matches && show;
    body.classList.toggle("menu-open", modal);
    body.classList.toggle("collapsed", !small.matches && !show);
    $("menu").setAttribute("aria-expanded", String(show));
    $("rail").inert = !show;
    shell.inert = bar.inert = modal;
    if (modal) $("close-menu").focus();
    if (!show && small.matches && $("rail").contains(document.activeElement)) $("menu").focus();
    redraw();
  }
  small.addEventListener("change", () => menu(!small.matches && !body.classList.contains("focus")));
  menu(!small.matches);
  $("menu").onclick = () => {
    if (body.classList.contains("focus")) {
      $("focus-mode").click();
      if (!small.matches) return;
    }
    menu($("rail").inert || small.matches);
  };
  $("shade").onclick = $("close-menu").onclick = () => menu(false);
  $("focus-mode").onclick = () => {
    const focused = body.classList.toggle("focus");
    $("focus-mode").setAttribute("aria-pressed", String(focused));
    $("focus-mode").querySelector("span").textContent = focused ? "Exit focus" : "Focus view";
    menu(!focused && !small.matches);
  };
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
    if (body.classList.contains("menu-open")) menu(false);
    else if (body.classList.contains("focus")) $("focus-mode").click();
  });
  function go(event) {
    const target = event.target.closest("[data-tool]");
    if (!target) return;
    search.value = ""; filterTools();
    if (small.matches) menu(false);
    document.querySelector('.tab[data-panel="'+target.dataset.tool+'-panel"]').click();
    window.scrollTo(0,0);
  }
  nav.onclick = $("quick").onclick = go;
  function sync() {
    const id = document.querySelector(".panel.is-active").id.replace(/-panel$/, "");
    if (body.dataset.tool !== id) {
      window.scrollTo(0,0);
      if (body.dataset.tool) $("status").hidden = true;
    }
    body.dataset.tool = id;
    for (const b of buttons) {
      if (b.dataset.tool === id) b.setAttribute("aria-current","page");
      else b.removeAttribute("aria-current");
    }
    $("category").textContent = Object.keys(groups).find(key=>groups[key].includes(id));
    heading.textContent = $("crumb").textContent = tools[id][0];
    document.title = tools[id][0]+" · IPW Analysis v184.5";
    $("hint").textContent = body.classList.contains("is-empty") && id !== "data"
      ? "Add a workbook to get started. "+tools[id][1] : tools[id][1];
    redraw();
  }
  const observer = new MutationObserver(sync);
  document.querySelectorAll(".panel").forEach(panel => observer.observe(panel,{attributes:true,attributeFilter:["class"]}));
  window.addEventListener("ipw-investigation-dataset", event => {
    if (event.detail.workbook) {
      body.classList.remove("is-empty");
      sync();
    }
  });
  sync();
}

function bindWorkbook() {
  const file = $("workbook-file");
  const drop = $("drop");
  drop.ondragover = event => {
    event.preventDefault();
    if (!file.disabled) drop.classList.add("dragging");
  };
  drop.ondragleave = () => drop.classList.remove("dragging");
  drop.ondrop = event => {
    event.preventDefault();
    drop.classList.remove("dragging");
    if (file.disabled || !event.dataTransfer.files.length) return;
    if ([...event.dataTransfer.files].some(f=>!(/\.xls[xmb]?$/i.test(f.name)))) {
      $("status").className = "status is-error";
      $("status").textContent = "Choose Excel workbooks (.xlsx, .xlsm, .xls or .xlsb).";
      return;
    }
    file.files = event.dataTransfer.files;
    file.dispatchEvent(new Event("change",{bubbles:true}));
  };
  const drawers = [$("books"),$("dataset-drawer")];
  drawers.forEach((drawer, i) => {
    drawer.open = false;
    drawer.addEventListener("toggle", () => {
      if (drawer.open) drawers[1-i].open = false;
      redraw();
    });
  });
  $("open-workbook-comparison").addEventListener("click", () => {
    $("books").open = false;
    $("compare-panel").querySelector('[data-view="settings"]').click();
  });
  function summarize() {
    const sheet = $("source-sheet").selectedOptions[0]?.textContent;
    const type = $("type-filter");
    const mode = $("filter-mode");
    const filters = [sheet, mode.selectedOptions[0]?.textContent];
    if (mode.value === "lot-range") filters[1] = $("lot-range-group").selectedOptions[0]?.textContent;
    if (mode.value === "lots") {
      const count = $("filter-options").querySelectorAll("input:checked").length;
      filters[1] = count + (count === 1 ? " lot selected" : " lots selected");
    }
    if (type.selectedIndex > 0) filters.push(type.selectedOptions[0].textContent);
    if ($("limit-lot-period").checked) filters.push(($("lot-period-start").value||"Start")+" – "+($("lot-period-end").value||"End"));
    const text = filters.filter(Boolean).join(" · ");
    $("dataset-summary").textContent = $("dataset-summary").title = text;
    $("workbook-tools-summary").title = $("workbook-tools-summary").textContent;
  }
  $("context").addEventListener("change", summarize);
  const observer = new MutationObserver(summarize);
  for (const id of ["workbook-tools-summary","data-metrics","source-sheet","lot-period-status"]) observer.observe($(id),{childList:true});
  summarize();
  new MutationObserver(() => {
    $("status").hidden = false;
    if ($("status").classList.contains("is-error") && $("status").getBoundingClientRect().top < 60)
      $("status").scrollIntoView({block:"start"});
  }).observe($("status"),{childList:true});
}

// Move the original export actions alongside their results. Keep only the
// current view visible, and return to setup when a filter invalidates a run.
function bindViews() {
  const panes = {
    gaussian:["gaussian-result","save-gaussian-snapshot","export-gaussian-extremes"],
    screen:["screen-output"], change:["change-output"], compare:["compare-result","download-comparison-csv"],
    trend:["trend-result"], period:["period-result","save-period-plot"],
    lot:["assessment-result"], release:["release-result","download-release"],
    "zone-profile":["zone-profile-result"], correlation:["correlation-result"]
  };
  for (const [key,[resultId,...exports]] of Object.entries(panes)) {
    const panel = $(key+"-panel"), result = $(resultId);
    // The screening, change and workbook tools have their own settings cards.
    const settings = panel.querySelector(":scope > :is(.analysis-drawer,.lab-card,.foldable-section)");
    settings.classList.add("view-settings");
    if (key === "compare") {
      panel.append(result);
      result.classList.add("lab-card");
    }
    const resultView = () => ["plots","tables"].includes(panel.dataset.view);
    const controls = document.createElement("div");
    controls.className = "views";
    controls.setAttribute("role","group");
    controls.setAttribute("aria-label","Analysis view");
    panel.prepend(controls);
    const guide = panel.querySelector(".correlation-method-guide");
    if (guide) panel.append(guide);
    const views = {settings:"Settings", plots:"Plots", tables:"Tables"};
    if (guide) views.guide = "Method guide";
    if (key === "lot") views.zm = "ZM Plan & Labels";
    const show = view => {
      panel.dataset.view = view;
      for (const b of controls.querySelectorAll("button[data-view]")) b.setAttribute("aria-pressed",String(view===b.dataset.view));
      if (settings.matches("details")) settings.open = view === "settings";
      if (view === "guide") guide.open = true;
      if (view === "zm") {
        panel.querySelector(".zm-label-controls").open = true;
        panel.querySelector(".plan-note").hidden = !$("show-zm-plan").disabled;
      }
      if (resultView() || view === "zm") {
        panel.querySelectorAll(":scope > .foldable-result").forEach(el => {
          if (!el.hidden) el.open = true;
        });
      }
      if (view === "plots" || view === "zm") redraw();
    };
    // A row selection can open a plot, and brushing can open its Lot table.
    panel.addEventListener("result-view", event => {
      show(event.detail);
      const target = controls.querySelector('[data-view="'+event.detail+'"]');
      target.focus({preventScroll:true});
      panel.scrollIntoView({block:"start"});
    });
    for (const [id,label] of Object.entries(views)) {
      const tab = document.createElement("button");
      tab.type = "button"; tab.textContent = label; tab.dataset.view = id;
      tab.onclick = () => {
        const scrolled = panel.getBoundingClientRect().top <= document.querySelector(".topbar").getBoundingClientRect().bottom + 1;
        show(id);
        if (scrolled) panel.scrollIntoView({block:"start"});
      };
      controls.append(tab);
    }
    if (exports.length) {
      const actions = document.createElement("div");
      actions.className = "view-exports";
      actions.append(...exports.map($));
      for (const action of actions.children) action.classList.add(["save-period-plot","save-gaussian-snapshot"].includes(action.id) ? "plots-only" : "tables-only");
      controls.append(actions);
    }
    const empty = document.createElement("p");
    empty.className = "empty-result";
    empty.textContent = "Run the analysis in Settings to see results here.";
    controls.after(empty);
    if (key==="lot") {
      const note = document.createElement("p");
      note.className = "plan-note";
      note.textContent = "In Settings, select one parameter with Zones 1–6, then run the lot assessment. The plan uses the MRs selected in Plots.";
      controls.after(note);
      const plan = $("zm-plan-result").parentElement;
      plan.classList.add("plan-view");
      new MutationObserver(() => { if ($("zm-plan-result").children.length) plan.open=true; })
        .observe($("zm-plan-result"),{childList:true});
    }
    const ranges = new Map();
    function compactRanges() {
      for (const selector of [".gaussian-time-range", ".gaussian-comparison-axis-controls", "#trend-view-start"]) {
        const drawer = result.querySelector(selector)?.closest("details");
        if (!drawer || drawer.dataset.studioRange) continue;
        drawer.dataset.studioRange = selector;
        if (!drawer.dataset.foldRestored) drawer.open = ranges.get(selector) ?? false;
        drawer.addEventListener("toggle", () => ranges.set(selector, drawer.open));
      }
    }
    const refresh = () => {
      const ready = Boolean(result.children.length || result.textContent.trim());
      panel.classList.toggle("has-result", ready);
      if (ready) {
        if (key === "trend" || key === "gaussian") compactRanges();
        // Structured correlation requires choosing a method from the table first.
        if (result.querySelector("#structured-plot-result")) show("tables");
        else if (!resultView()) show("plots");
        else return;
        if (panel.classList.contains("is-active") && panel.getBoundingClientRect().top < 58)
          panel.scrollIntoView({block:"start"});
      } else if (resultView() || panel.dataset.view === "zm") show("settings");
    };
    new MutationObserver(refresh).observe(result,{childList:true});
    if (key === "gaussian") {
      $("gaussian-extremes").parentElement.classList.add("tables-only");
      $("gaussian-snapshots").parentElement.classList.add("tables-only");
    }
    show("settings");
  }
  $("export-panel").querySelector(".analysis-drawer").open = true;
}
