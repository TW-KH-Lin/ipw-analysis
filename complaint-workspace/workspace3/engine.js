import {buildValueBandCorrelation,bandTable} from "./value-band.js?v=184.2";
import {installLab} from "./lab.js?v=184.4";
// Dedicated v184.4 entry point based on the frozen v182 engine (ce1e083).
import { installPlots, renderEdited, exportEdited } from './plots.js?v=184.2';
import { productFamily } from '../workspace2/report-import/report-parser.js?v=3';
import { machineForRegion } from '../workspace2/complaint-region.js?v=4';
import { renderLabelTableView } from '../workspace2/label-table-view.js?v=1';
import { mergeProblemLabels, problemValuesTable, candidateLabel, resolveComplaintWorkbook } from "../workspace2/complaint-import-core.js?v=8";
import { buildCombinedDataset, commonRegionalParameters, compareRegionalWorkbooks, comparisonCsvRows } from '../workspace2/workbook-comparison.js?v=2';
import { readPreference, writePreference, clearPreferences, setRememberSettings, rememberSettingsEnabled, datasetPreferenceKey } from "../local-preferences.js?v=1";
import {
  buildCorrelation,
  buildLotAssessment,
  buildOriginExport,
  buildOriginExportWide,
  buildParameterTrend,
  buildTrendDateLookup,
  findZonedHeaderRow,
  filterLotsByPeriod,
  gaussianFitWithOptions,
  gaussianExtremeSnapshot,
  gaussianOverlapCoefficient,
  gaussianSigmaCounts,
  getLotValues,
  getRegionalParameters,
  getTrendParameters,
  headerIndex,
  isNumeric,
  meanAndSigma,
  number,
  numericCutoffGroupIndex,
  parseNumericCutoffs,
  recommendGaussianSettings,
  text,
  trendDateForRow,
  zoneColumns
} from "../analysis.js?v=22";
import {
  buildCleanDataFromAuswertung,
  buildFullSummary,
  classificationMaps,
  correctCleanData
} from "../clean-data.js?v=6";
import {
  buildDataLabel,
  buildDataLabelsTable,
  buildDataLabelValuesTable,
  dataLabelCellCoordinates,
  findDataLabel,
  findRawHeaderRow,
  getMasterRollWidths,
  getMasterRollZone,
  mergeAuswertungTables,
  analyzeAuswertungParameterImport,
  applyAuswertungParameterImport,
  parseDataLabels,
  removeDataLabel,
  upsertDataLabel
} from "../data-management.js?v=7";
import {
  assessmentBatchIndexes,
  buildLotReleaseSummary,
  buildPeriodComparison,
  buildV90LotAssessment,
  buildCustomZmPlanSpecification,
  getZmMachineWidth,
  getV90Parameters,
  integerChartAxis,
  getZmPlanSpecification
} from "../v90-analysis.js?v=7";

import { classificationIncludesKeyword, updateWorkbookClassifications } from "../lot-classification.js?v=2";
import { buildStructuredCorrelation, structuredParameters, replayStructuredExclusions, structuredConclusions } from "../structured-correlation.js?v=10";
import { buildZoneProfile } from "../workspace2/zone-profile.js?v=1";

const state = {
  workbook: null,
  originalData: null,
  workbookName: "",
  sheets: [],
  generatedSources: new Map(),
  newLotImport: null,
  parameterImport: null,
  dataLabels: [],
  source: "",
  headers: [],
  rows: [],
  sourceLocations: new Map(),
  sourceColumns: [],
  parameters: [],
  structuredParameters: [],
  trendParameters: [],
  v90Parameters: [],
  lots: [],
  types: [],
  lotClassifications: new Map(),
  classificationEdits: new Map(),
  classificationsUnsaved: false,
  filterSelections: { lots: new Set(), classification: new Set() },
  filterInitialized: { lots: false, classification: false },
  generatedClean: false,
  lastBuild: null,
  lastGaussian: null,
  gaussianSnapshots: [],
  gaussianExtremeExports: [],
  trendDateLookup: null,
  periodFilterLoading: false,
  periodFilterError: "",
  lastTrend: null,
  lastPeriod: null,
  lastCorrelation: null,
  lastStructuredCorrelation: null,
  lastAssessment: null,
  assessmentBatchQuery: "",
  assessmentSecondaryBatchQuery: "",
  summaryMeanCutoffs: [],
  meanGroupParameter: "",
  summaryMeanSelectedGroups: new Set(),
  summaryMeanGroups: [],
  equalReferenceLots: new Set(),
  lastRelease: null,
  lastZoneProfile: null,
  lastZmPlan: null
};

const ALL = "__all__";
const UNCLASSIFIED = "__unclassified__";
const GENERATED_CLEAN = "Generated Clean_Data";
const GENERATED_CORRECTED = "Generated Clean_Data_Cor";
const ZONES = [1, 2, 3, 4, 5, 6];
const TREND_COLORS = ["#195d8d", "#2e7d4f", "#a86a00", "#b3261e", "#7656a1", "#00838f"];
let pendingWorkbookDownload = null;
const lotRangeGroupsByDataset = new Map();
const lotNumberCollator = new Intl.Collator(undefined, { numeric: true });

document.addEventListener("DOMContentLoaded", () => {
  bindEvents();
  bindRememberedSettings();
  configureLocalWorkbookButton();
  registerOfflineApp();
  renderZoneChoices("gaussian-zones", "gaussian-zone");
  renderZoneChoices("export-zones", "export-zone");
  drawEmptyState();
  document.documentElement.dataset.xlsxReady = window.XLSX ? "true" : "false";
  if (!window.XLSX) setStatus("Workbook parser did not load. Reload this page.", true);
});

function configureLocalWorkbookButton() {
  const host = window.location.hostname;
  const privateHost = host === "localhost" || host === "127.0.0.1" || host === "::1" ||
    /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(?:1[6-9]|2\d|3[01])\./.test(host);
  byId("load-local-workbook").closest(".local-workbook-action").hidden = !privateHost;
}

function registerOfflineApp() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  let hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    document.documentElement.dataset.offlineReady = "true";
    if (hadController) byId("app-update").hidden = false;
    hadController = true;
  });
  byId("app-update").addEventListener("click", () => {
    if (state.workbook && !window.confirm("Updating reloads the app. Save any workbook changes first. Update now?")) return;
    window.location.reload();
  });
  navigator.serviceWorker.register("./service-worker.js", { scope: "./", updateViaCache: "none" })
    .then(async (registration) => {
      if (registration.active) document.documentElement.dataset.offlineReady = "true";
      await registration.update();
      registration.waiting?.postMessage({ type: "SKIP_WAITING" });
    })
    .catch((error) => {
      console.warn("Offline cache registration failed.", error);
    });
}

const REMEMBERED_CONTROLS = [
  "correlation-analysis", "correlation-band-method", "correlation-band-axis", "correlation-band-width", "correlation-band-min-lots", "correlation-method", "correlation-compare", "correlation-min-n", "correlation-coverage", "correlation-min-regions", "correlation-expected-regions",
  "reference-temperature", "reference-humidity",
  "summary-parameter", "mean-group-parameter", "gaussian-worksheet", "gaussian-compare-worksheet", "gaussian-data-scope", "gaussian-compare-data-scope", "gaussian-compare2-data-scope", "gaussian-parameter", "gaussian-compare-parameter", "gaussian-method", "gaussian-bin-width", "gaussian-start", "gaussian-end", "gaussian-compare-bin-width", "gaussian-compare-start", "gaussian-compare-end", "gaussian-initial-means", "gaussian-compare-initial-means", "gaussian-compare2-initial-means", "gaussian-extreme-sigma", "gaussian-extreme-side", "gaussian-zone-distributions",
  "trend-parameter", "period-parameter", "period-mode", "period-plot", "period-lot", "period-lot-b",
  "zone-profile-data-scope", "zone-profile-parameter-a", "zone-profile-parameter-b",
  "period-a-start", "period-a-end", "period-b-start", "period-b-end", "period-c-start", "period-c-end",
  "assessment-lot", "assessment-parameter", "assessment-reference", "assessment-reference-lot",
  "assessment-granularity", "assessment-monitor", "assessment-outlier", "assessment-mu", "assessment-sigma",
  "release-lot", "release-reference", "release-monitor", "release-not-ok", "zm-layout", "zm-custom-machine", "zm-custom-roll-width",
  "correlation-x", "correlation-y", "correlation-scope", "correlation-outliers", "correlation-removal", "export-parameter"
];

function bindRememberedSettings() {
  byId("remember-settings").checked = rememberSettingsEnabled();
  byId("remember-settings").addEventListener("change", () => {
    setRememberSettings(byId("remember-settings").checked);
    byId("remember-settings").checked = rememberSettingsEnabled();
    if (rememberSettingsEnabled()) {
      saveAnalysisSettings();
      for (const [key, groups] of lotRangeGroupsByDataset) writePreference(key, groups);
    }
  });
  byId("clear-saved-settings").addEventListener("click", () => {
    clearPreferences();
    setStatus("Saved device settings cleared. Current workbook and analysis are unchanged.", false, true);
  });
  const save = (event) => {
    if (REMEMBERED_CONTROLS.includes(event.target.id) || event.target.closest("#assessment-equal-options, #gaussian-zones, #export-zones")) {
      saveAnalysisSettings();
    }
  };
  document.addEventListener("change", save);
  document.addEventListener("input", save);
  ["assessment-equal-all", "assessment-equal-clear"].forEach((id) => byId(id).addEventListener("click", saveAnalysisSettings));
}

function saveAnalysisSettings() {
  if (!state.workbook || !state.headers.length) return;
  const controls = {};
  REMEMBERED_CONTROLS.forEach((id) => {
    const input = byId(id);
    if (input) controls[id] = input.value;
  });
  const zones = {};
  ["gaussian-zones", "export-zones"].forEach((id) => {
    zones[id] = [...byId(id).querySelectorAll("input:checked")].map((input) => input.value);
  });
  writePreference(datasetPreferenceKey(state.workbookName, state.source, state.headers), {
    controls, zones, referenceLots: [...state.equalReferenceLots]
  });
}

function restoreAnalysisSettings() {
  const saved = readPreference(datasetPreferenceKey(state.workbookName, state.source, state.headers));
  if (!saved || typeof saved !== "object" || !saved.controls || typeof saved.controls !== "object") return;
  const applyControls = () => REMEMBERED_CONTROLS.forEach((id) => {
    const input = byId(id);
    const value = saved.controls[id];
    if (!input || typeof value !== "string") return;
    if (input.tagName === "SELECT" && ![...input.options].some((option) => option.value === value)) return;
    input.value = value;
  });
  applyControls();
  syncStructuredCorrelationControls();
  syncAssessmentReferenceLots();
  syncPeriodLots();
  applyControls();
  syncStructuredCorrelationControls(false);
  const available = new Set(availableEqualReferenceLots().map(assessmentLotKey));
  state.equalReferenceLots = new Set((Array.isArray(saved.referenceLots) ? saved.referenceLots : [])
    .filter((lot) => typeof lot === "string" && available.has(lot)));
  renderEqualReferenceChoices();
  syncAssessmentReferenceMode();
  syncPeriodMode();
  syncGaussianComparisonParameter();
  syncGaussianMethod();
  syncGaussianWorksheetChoices();
  syncGaussianZoneChoices();
  syncZoneChoices("export-zones", byId("export-parameter").value);
  syncCorrelationZones();
  syncCorrelationRemovalInput();
  if (typeof saved.controls["correlation-removal"] === "string") byId("correlation-removal").value = saved.controls["correlation-removal"];
  ["gaussian-zones", "export-zones"].forEach((id) => {
    if (!Array.isArray(saved.zones?.[id])) return;
    byId(id).querySelectorAll("input").forEach((input) => { input.checked = saved.zones[id].includes(input.value); });
  });
}

function bindEvents() {
  byId("workbook-file").addEventListener("change", (event) => {
    const files=[...event.target.files];
    runAction(()=>byId("active-workbook") ? addWorkbooks(files) : openWorkbook(files[0]));
  });
  byId('library-lot-find')?.addEventListener('click',lookupLibraryLot);
  byId('library-lot-query')?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();lookupLibraryLot();}});
  byId("active-workbook")?.addEventListener("change",event=>runAction(()=>activateWorkbook(event.target.value)));
  byId('open-workbook-comparison')?.addEventListener('click',()=>{setComparisonMode(true);openPanel('compare-panel');});
  byId('compare-enabled')?.addEventListener('change',event=>event.target.checked ? setComparisonMode(true) : runAction(returnToSingleWorkbook));
  byId('activate-combined-analysis')?.addEventListener('click',()=>runAction(activateCombinedAnalysis));
  byId('return-single-workbook')?.addEventListener('click',()=>runAction(returnToSingleWorkbook));
  byId('compare-file-options')?.addEventListener('change',event=>{
    if(!event.target.matches('input[type="checkbox"]'))return;
    const id=event.target.value;
    if(event.target.checked){
      if(comparisonState.selectedIds.size>=3){event.target.checked=false;byId('compare-status').textContent='Choose no more than 3 workbooks.';return;}
      comparisonState.selectedIds.add(id);
    } else comparisonState.selectedIds.delete(id);
    invalidateWorkbookComparison();renderComparisonControls();
  });
  byId('compare-parameter')?.addEventListener('change',invalidateWorkbookComparison);
  byId('compare-lot')?.addEventListener('input',invalidateWorkbookComparison);
  byId('run-comparison')?.addEventListener('click',()=>runAction(createWorkbookComparison));
  byId('download-comparison-csv')?.addEventListener('click',downloadWorkbookComparisonCsv);
  byId('remove-active-workbook')?.addEventListener('click',()=>runAction(async()=>{
    if(switchingWorkbook || !activeWorkbookId || workbookLibrary.size<2)return;
    if(!window.confirm('Remove this workbook from this session? Download its changes first. Its complaint matches will need to be checked again.'))return;
    const removed=activeWorkbookId;const next=[...workbookLibrary.keys()].find(id=>id!==removed);
    await activateWorkbook(next);workbookLibrary.delete(removed);libraryUndo=null;libraryControls();
    window.dispatchEvent(new CustomEvent('ipw-complaint-session',{detail:{action:'removed',id:removed}}));
  }));
  byId("load-local-workbook").addEventListener("click", () => runAction(loadLocalWorkbook));
  byId("new-lot-file").addEventListener("change", (event) => runAction(() => openNewLotWorkbook(event.target.files[0])));
  byId("merge-new-lots").addEventListener("click", () => runAction(mergeNewLots));
  byId("parameter-import-file").addEventListener("change",event=>runAction(()=>openParameterImportWorkbook(event.target.files[0])));
  byId("parameter-import-sheet").addEventListener("change",()=>runAction(()=>selectParameterImportSheet(byId("parameter-import-sheet").value)));
  byId("parameter-import-preview").addEventListener("change",event=>{if(event.target.matches('input[data-parameter-import]'))updateParameterImportAction();});
  byId("import-selected-parameters").addEventListener("click",()=>runAction(importSelectedParameters));
  byId("workbook-save-as")?.addEventListener("click",()=>runAction(savePendingWorkbookAs));
  byId("source-sheet").addEventListener("change", () => {invalidateWorkbookComparison();runAction(() => selectSource(byId("source-sheet").value));});
  byId("filter-mode").addEventListener("change", () => {
    const mode = byId("filter-mode").value;
    if (mode !== "lots") resetMeanGroupLotFilter();
    if (mode === "lot-range") byId("lot-range-panel").open = true;
    invalidateAnalyses();
    renderFilterOptions();
    renderCurrentData();
  });
  byId("save-lot-range").addEventListener("click", () => runAction(saveLotRange));
  byId("apply-lot-range").addEventListener("click", applyLotRange);
  byId("delete-lot-range").addEventListener("click", deleteLotRange);
  byId("lot-range-group").addEventListener("change", () => {
    if (byId("filter-mode").value === "lot-range") applyLotRange();
    else syncLotRangeControls();
  });
  for (const id of ["lot-range-start", "lot-range-end"]) {
    byId(id).addEventListener("change", syncLotRangeControls);
  }
  byId("type-filter").addEventListener("change", () => {
    invalidateAnalyses();
    renderCurrentData();
  });
  byId("classification-keyword").addEventListener("input", () => {
    invalidateAnalyses();
    renderCurrentData();
  });
  ["limit-lot-period", "lot-period-start", "lot-period-end"].forEach(id => {
    byId(id).addEventListener("change", () => runAction(updateLotPeriodFilter));
  });
  byId("filter-options").addEventListener("change", handleFilterOptionChange);
  byId("select-all-filters").addEventListener("click", () => setAllFilterOptions(true));
  byId("clear-all-filters").addEventListener("click", () => setAllFilterOptions(false));
  byId("clean-output").addEventListener("change", syncCorrectionInputs);
  byId("build-clean-data").addEventListener("click", () => runAction(buildCleanData));
  byId("classification-lot").addEventListener("change", syncClassificationInput);
  byId("classification-search").addEventListener("input", renderClassificationTable);
  byId("save-classifications").addEventListener("click", () => runAction(saveClassifications));
  byId("classification-table").addEventListener("change", (event) => {
    const input = event.target.closest("input[data-lot]");
    if (input) runAction(() => applyLotClassification(input.dataset.lot, input.value));
  });
  byId("apply-classification").addEventListener("click", () => runAction(applyLotClassification));
  byId("classification-value").addEventListener("keydown", (event) => {
    if (event.key === "Enter") runAction(applyLotClassification);
  });
  byId("label-lot").addEventListener("change", () => {
    syncLabelBatches();
    syncLabelEditor();
  });
  byId("label-batch").addEventListener("change", syncLabelEditor);
  byId("label-zone").addEventListener("change", syncLabelEditor);
  byId("label-machine").addEventListener("change", syncMasterRollControls);
  byId("label-roll-width").addEventListener("change", updateMasterRollZone);
  byId("label-roll-number").addEventListener("input", updateMasterRollZone);
  byId("label-parameters").addEventListener("change", renderLabelSelectionPreview);
  byId("save-data-label").addEventListener("click", () => runAction(saveDataLabel));
  byId("remove-data-label").addEventListener("click", () => runAction(removeSelectedDataLabel));
  byId("trend-data-scope").addEventListener("change",invalidateAnalyses);
  byId("lab-corr-group").addEventListener("change",invalidateCorrelation);
  byId("correlation-data-scope").addEventListener("change",()=>{syncCorrelationComparisonControls();invalidateCorrelation();});
  byId("correlation-lot").addEventListener("change",()=>{syncCorrelationComparisonControls();invalidateCorrelation();});
  byId("correlation-compare-lot").addEventListener("change",invalidateCorrelation);
  byId("correlation-source").addEventListener("change",()=>{syncCorrelationSourceChoices();syncCorrelationComparisonControls();invalidateCorrelation();});
  byId("correlation-compare-source").addEventListener("change",()=>{syncCorrelationComparisonControls();invalidateCorrelation();});
  byId("zone-profile-data-scope").addEventListener("change",()=>{syncZoneProfileLots();invalidateZoneProfile();});
  byId("zone-profile-lot").addEventListener("change",invalidateZoneProfile);
  byId("zone-profile-source").addEventListener("change",()=>{syncZoneProfileLots();invalidateZoneProfile();});
  byId("zone-profile-parameter-a").addEventListener("change",invalidateZoneProfile);
  byId("zone-profile-parameter-b").addEventListener("change",invalidateZoneProfile);
  byId("run-zone-profile").addEventListener("click",()=>runAction(createZoneProfile));
  byId('gaussian-data-scope').addEventListener('change',()=>{syncGaussianLotChoices();syncGaussianMethod();invalidateGaussian();});
  byId('gaussian-compare-data-scope').addEventListener('change',()=>{
    if(byId('gaussian-compare-data-scope').value==='none'){
      byId('gaussian-compare-parameter').value='';
      byId('gaussian-compare-worksheet').value='';
      if(byId('gaussian-compare-source'))byId('gaussian-compare-source').value='';
      byId('gaussian-compare2-data-scope').value='none';
      byId('gaussian-compare2-source').value='';
      syncGaussianComparisonParameter();
    }
    syncGaussianLotChoices();syncGaussianZoneChoices();syncGaussianMethod();invalidateGaussian();
  });
  byId('gaussian-compare2-data-scope').addEventListener('change',()=>{syncGaussianLotChoices();syncGaussianMethod();invalidateGaussian();});
  byId('gaussian-lot').addEventListener('change',()=>{syncGaussianLotChoices();syncGaussianMethod();invalidateGaussian();});
  byId('gaussian-compare-lot').addEventListener('change',()=>{syncGaussianLotChoices();syncGaussianMethod();invalidateGaussian();});
  byId('gaussian-compare2-lot').addEventListener('change',()=>{syncGaussianMethod();invalidateGaussian();});
  ["period-data-scope", "period-parameter", "period-plot"].forEach((id) => byId(id).addEventListener("change", invalidatePeriod));
  ["period-a-start", "period-a-end", "period-b-start", "period-b-end", "period-c-start", "period-c-end"]
    .forEach((id) => byId(id).addEventListener("input", invalidatePeriod));
  byId("period-lot").addEventListener("change", () => {
    syncPeriodLots();
    invalidatePeriod();
  });
  byId("period-lot-b").addEventListener("change", invalidatePeriod);
  byId("period-mode").addEventListener("change", () => {
    syncPeriodMode();
    invalidatePeriod();
  });
  byId("release-lot").addEventListener("change", invalidateRelease);
  byId("release-reference").addEventListener("change", invalidateRelease);
  byId("release-monitor").addEventListener("input", invalidateRelease);
  byId("release-not-ok").addEventListener("input", invalidateRelease);
  byId("assessment-lot").addEventListener("change", () => {
    state.assessmentBatchQuery = "";
    state.assessmentSecondaryBatchQuery = "";
    syncAssessmentReferenceLots();
    syncAssessmentCompareLots();
    invalidateAssessment();
  });
  byId('assessment-compare-lot').addEventListener('change',()=>{state.assessmentSecondaryBatchQuery="";invalidateAssessment();});
  byId("assessment-parameter").addEventListener("change", () => {
    syncAssessmentReferenceMode();
    invalidateAssessment();
  });
  byId("assessment-reference").addEventListener("change", () => {
    syncAssessmentReferenceMode();
    invalidateAssessment();
  });
  byId("assessment-reference-lot").addEventListener("change", invalidateAssessment);
  byId("assessment-result").addEventListener("click", (event) => {
    const button = event.target.closest(".assessment-value-button");
    if (button) showEqualLotDetails(Number(button.dataset.row), Number(button.dataset.column), Boolean(button.closest("#assessment-secondary-table")));
    const clear = event.target.closest(".assessment-range-clear");
    if (clear) clearAssessmentHighlight(clear.dataset.plot);
  });
  byId("assessment-result").addEventListener("change", (event) => {
    if (event.target.id === "assessment-shared-highlight") {
      state.lastAssessment.sharedHighlightOnly = event.target.checked;
      renderAssessmentBatchTables();
      return;
    }
    if(event.target.id==='assessment-zone-display'){
      state.lastAssessment.zoneDisplayMode=event.target.value==='paired'?'paired':'individual';
      state.lastAssessment.sharedHighlightOnly=false;renderAssessmentBatchTables();return;
    }
    if (event.target.id === "assessment-secondary-parameter") {updateSecondaryAssessment(event.target.value);return;}
    if (event.target.id === 'assessment-secondary-lot') updateSecondaryLotAssessment(event.target.value);
  });
  byId("assessment-result").addEventListener("input", (event) => {
    if (event.target.classList.contains("assessment-secondary-manual-input")) {
      updateSecondaryManualReference(event.target);
      return;
    }
    if (event.target.classList.contains("assessment-range-input")) {
      updateAssessmentHighlight(event.target);
      return;
    }
    if (event.target.id !== "assessment-batch-filter" && event.target.id !== "assessment-secondary-batch-filter") return;
    if (event.target.id === "assessment-batch-filter") {
      state.assessmentBatchQuery = event.target.value;
    } else state.assessmentSecondaryBatchQuery = event.target.value;
    renderAssessmentBatchTables();
    if (event.target.id === "assessment-batch-filter") syncZmMeasurementsFromAssessmentFilter();
  });
  byId("assessment-equal-search").addEventListener("input", renderEqualReferenceChoices);
  byId("assessment-equal-options").addEventListener("change", (event) => {
    const input = event.target.closest("input[type=checkbox]");
    if (!input) return;
    if (input.checked) state.equalReferenceLots.add(input.value);
    else state.equalReferenceLots.delete(input.value);
    updateEqualReferenceCount();
    invalidateAssessment();
  });
  byId("assessment-equal-all").addEventListener("click", () => {
    state.equalReferenceLots = new Set(availableEqualReferenceLots().map(assessmentLotKey));
    renderEqualReferenceChoices();
    invalidateAssessment();
  });
  byId("assessment-equal-clear").addEventListener("click", () => {
    state.equalReferenceLots.clear();
    renderEqualReferenceChoices();
    invalidateAssessment();
  });
  byId("assessment-granularity").addEventListener("change", invalidateAssessment);
  ["assessment-monitor", "assessment-outlier", "assessment-mu", "assessment-sigma"].forEach((id) => {
    byId(id).addEventListener("input", invalidateAssessment);
  });
  byId("summary-parameter").addEventListener("change", renderSummaryTable);
  byId("mean-group-parameter").addEventListener("change", syncMeanDraft);
  byId("summary-mean-cutoffs").addEventListener("input", syncMeanDraft);
  byId("save-mean-selection").addEventListener("click",()=>runAction(saveMeanSelection));
  byId("apply-summary-mean-groups").addEventListener("click",()=>runAction(applySummaryMeanGroups));
  byId("clear-summary-mean-groups").addEventListener("click",clearSummaryMeanGroups);
  byId("summary-mean-cutoffs").addEventListener("keydown",event=>{if(event.key==='Enter'){event.preventDefault();runAction(applySummaryMeanGroups);}});
  ["preview-lot", "preview-parameter"].forEach(id => byId(id).addEventListener("change", renderPreviewTable));
  byId("generated-summary-parameter").addEventListener("change", renderGeneratedSummaryTable);
  byId("gaussian-parameter").addEventListener("change", () => {
    invalidateGaussian();
    syncGaussianComparisonParameter();
    syncGaussianLotChoices();
    syncGaussianMethod();
    syncGaussianZoneChoices();
  });
  byId("gaussian-compare-parameter").addEventListener("change",()=>{activateGaussianComparisonScope();syncGaussianComparisonParameter();syncGaussianLotChoices();syncGaussianZoneChoices();syncGaussianMethod();invalidateGaussian();});
  byId("gaussian-worksheet").addEventListener("change",()=>{syncGaussianWorksheetChoices();syncGaussianMethod();invalidateGaussian();});
  byId("gaussian-compare-worksheet").addEventListener("change",()=>{activateGaussianComparisonScope();syncGaussianWorksheetChoices();syncGaussianMethod();invalidateGaussian();});
  ["gaussian-compare-bin-width","gaussian-compare-start","gaussian-compare-end"].forEach(id=>byId(id).addEventListener("input",invalidateGaussian));
  byId('gaussian-source')?.addEventListener('change',()=>{syncGaussianSourceChoices();syncGaussianLotChoices();syncGaussianMethod();invalidateGaussian();});
  byId('gaussian-compare-source')?.addEventListener('change',()=>{activateGaussianComparisonScope();syncGaussianSourceChoices();syncGaussianMethod();invalidateGaussian();});
  byId('gaussian-compare2-source')?.addEventListener('change',()=>{activateGaussianComparison2Scope();syncGaussianLotChoices();syncGaussianMethod();invalidateGaussian();});
  byId("gaussian-method").addEventListener("change",()=>{syncGaussianMethod();invalidateGaussian();});
  byId("gaussian-visible-rows").addEventListener("change", invalidateGaussian);
  byId("gaussian-zone-distributions").addEventListener("change", invalidateGaussian);
  byId("gaussian-full-range").addEventListener("click", () => {
    ["gaussian-start", "gaussian-end", "gaussian-bin-width", "gaussian-compare-start", "gaussian-compare-end", "gaussian-compare-bin-width"].forEach(id => { byId(id).value = ""; });
    invalidateGaussian();
    saveAnalysisSettings();
    setStatus("Gaussian range reset to all numeric values in the selected data scope.", false, true);
  });
  ["gaussian-bin-width", "gaussian-start", "gaussian-end", "gaussian-extreme-sigma"].forEach((id) => {
    byId(id).addEventListener("input", invalidateGaussian);
  });
  ["gaussian-initial-means","gaussian-compare-initial-means"].forEach(id=>byId(id).addEventListener("input",invalidateGaussian));
  ["trend-parameter", "trend-start", "trend-end", "trend-window"].forEach((id) => {
    byId(id).addEventListener(id === "trend-parameter" ? "change" : "input", invalidateTrend);
  });
  byId("correlation-y").addEventListener("change", () => {
    syncCorrelationZones();
    invalidateCorrelation();
  });
  byId("correlation-x").addEventListener("change", () => {
    syncCorrelationZones();
    invalidateCorrelation();
  });
  byId("correlation-scope").addEventListener("change", invalidateCorrelation);
  byId("correlation-outliers").addEventListener("change", () => {
    syncCorrelationRemovalInput();
    invalidateCorrelation();
  });
  byId("correlation-removal").addEventListener("input", invalidateCorrelation);
  byId("correlation-analysis").addEventListener("change", () => {
    syncStructuredCorrelationControls();
    syncCorrelationComparisonControls();
    invalidateCorrelation();
  });
  ["correlation-band-method","correlation-band-axis","correlation-band-width","correlation-band-min-lots"].forEach(id=>byId(id).addEventListener("input",invalidateCorrelation));
  ["correlation-method", "correlation-compare", "correlation-min-n", "correlation-coverage", "correlation-min-regions", "correlation-expected-regions"].forEach(id => {
    byId(id).addEventListener("input", () => {
      syncStructuredCorrelationControls(false);
      invalidateCorrelation();
    });
  });
  byId("export-parameter").addEventListener("change", () => {
    syncZoneChoices("export-zones", byId("export-parameter").value);
    renderExportNote();
  });
  byId("recommend-gaussian").addEventListener("click", () => runAction(recommendGaussian));
  byId("run-gaussian").addEventListener("click", () => runAction(createGaussian));
  byId("save-gaussian-snapshot").addEventListener("click", () => runAction(saveGaussianSnapshot));
  byId("export-gaussian-extremes").addEventListener("click", () => runAction(exportGaussianExtremes));
  byId("gaussian-extreme-side").addEventListener("change", renderGaussianExtremes);
  byId("run-trend").addEventListener("click", () => runAction(createTrend));
  byId("run-period").addEventListener("click", () => runAction(createPeriodComparison));
  byId("save-period-plot").addEventListener("click", () => runAction(savePeriodPlot));
  byId("run-assessment").addEventListener("click", () => runAction(createAssessment));
  byId("show-zm-plan").addEventListener("click", () => runAction(showZmPlan));
  byId('save-zm-coordinate-preset').addEventListener('click',()=>runAction(saveZmCoordinatePreset));
  byId('load-zm-coordinate-preset').addEventListener('click',()=>runAction(loadZmCoordinatePreset));
  byId('delete-zm-coordinate-preset').addEventListener('click',()=>runAction(deleteZmCoordinatePreset));
  byId('zm-coordinate-preset').addEventListener('change',syncZmCoordinatePresetButtons);
  byId("save-zm-plan-png").addEventListener("click", () => runAction(saveFullZmPlanPng));
  byId("apply-zm-label").addEventListener("click", () => runAction(() => updateZmPlanLabel(false)));
  byId("remove-zm-label").addEventListener("click", () => runAction(() => updateZmPlanLabel(true)));
  byId("zm-layout").addEventListener("change",()=>{syncCustomZmControls();invalidateZmPlan();});
  ["zm-custom-machine","zm-custom-roll-width"].forEach(id=>byId(id).addEventListener("input",()=>{syncCustomZmControls();invalidateZmPlan();}));
  byId("zm-coordinates").addEventListener("input", invalidateZmPlan);
  byId("run-release").addEventListener("click", () => runAction(createReleaseSummary));
  byId("download-release").addEventListener("click", () => runAction(downloadReleaseSummary));
  byId("run-correlation").addEventListener("click", () => runAction(createCorrelation));
  byId("download-summary").addEventListener("click", () => runAction(downloadSummaryCsv));
  byId("download-origin").addEventListener("click", () => runAction(downloadOriginCsv));
  byId("download-workbook").addEventListener("click", () => runAction(downloadAnalysisWorkbook));
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => openPanel(tab.dataset.panel));
  });
  window.addEventListener("resize", debounce(redrawCharts, 120));
}

const workbookLibrary=new Map();
let activeWorkbookId=null, switchingWorkbook=false, workbookSequence=0;
let libraryUndo=null;
const comparisonState={enabled:false,selectedIds:new Set(),lastResult:null};
const combinedContext={active:false,selectedIds:[],origins:new Map()};
const sessionFields=['originalData','workbookName','dataLabels','generatedSources','lotClassifications','classificationEdits','classificationsUnsaved','source'];
function libraryControls() {
  const select=byId('active-workbook');if(!select)return;
  select.replaceChildren();
  for(const [id,entry] of workbookLibrary) select.add(new Option(`${entry.file.name} · ${id}`,id));
  select.value=activeWorkbookId || '';select.disabled=switchingWorkbook || !workbookLibrary.size || combinedContext.active;
  byId('workbook-file').disabled=switchingWorkbook || combinedContext.active;
  byId('remove-active-workbook').disabled=switchingWorkbook || workbookLibrary.size<2 || combinedContext.active;
  const comparisonButton=byId('open-workbook-comparison');
  comparisonButton.disabled=switchingWorkbook || (!combinedContext.active && workbookLibrary.size<2);
  comparisonButton.classList.toggle('is-active',combinedContext.active);
  byId('workbook-compare-action-label').textContent=combinedContext.active?'Manage comparison':'Compare workbooks';
  byId('workbook-compare-action-hint').textContent=combinedContext.active
    ? `${combinedContext.selectedIds.length} workbooks active · open controls`
    : workbookLibrary.size<2?'Add another workbook first':'Choose 2 or 3 loaded files';
  const modeBadge=byId('workbook-mode-badge');
  modeBadge.textContent=combinedContext.active?`Combined · ${combinedContext.selectedIds.length}`:'Single workbook';
  modeBadge.classList.toggle('is-combined',combinedContext.active);
  byId('workbook-library-status').textContent=combinedContext.active
    ? `${combinedContext.selectedIds.length} workbooks are active as one read-only comparison dataset. Analysis and Quality use their common columns; Source Workbook, Source Worksheet, and Source Machine remain attached to every row.`
    : `${workbookLibrary.size} workbook(s) available locally. Complaint matching searches all files. Gaussian, Correlation and QC use the active workbook unless Combined analysis is enabled. Download changes before closing or reloading this tab.`;
  const summary=byId('workbook-tools-summary');
  if(summary)summary.textContent=combinedContext.active
    ? `Combined · ${combinedContext.selectedIds.length} workbooks`
    : activeWorkbookId
    ? `${workbookLibrary.size} workbook(s) · ${workbookLibrary.get(activeWorkbookId)?.file.name || 'Active workbook'}`
    : workbookLibrary.size ? `${workbookLibrary.size} workbook(s) loading` : 'No workbook loaded';
  renderComparisonControls();
}
function setComparisonMode(enabled) {
  comparisonState.enabled=enabled;
  if(enabled && comparisonState.selectedIds.size<2){
    comparisonState.selectedIds=new Set([activeWorkbookId,...workbookLibrary.keys()].filter(Boolean).slice(0,2));
  }
  if(!enabled)invalidateWorkbookComparison();
  renderComparisonControls();
}
function invalidateWorkbookComparison() {
  comparisonState.lastResult=null;
  byId('download-comparison-csv').disabled=true;
  byId('compare-result').replaceChildren();
}
function renderComparisonControls() {
  const host=byId('compare-file-options');if(!host)return;
  for(const id of [...comparisonState.selectedIds])if(!workbookLibrary.has(id)){comparisonState.selectedIds.delete(id);invalidateWorkbookComparison();}
  const previous=byId('compare-parameter').value;
  host.replaceChildren();
  for(const [id,entry] of workbookLibrary){
    const label=document.createElement('label');label.className='compare-file-choice';
    const input=document.createElement('input');input.type='checkbox';input.value=id;input.checked=comparisonState.selectedIds.has(id);input.disabled=combinedContext.active;
    const name=document.createElement('span');name.textContent=`${entry.file.name} · ${id}${entry.index?.source ? ` · ${entry.index.source}` : ''}`;
    label.append(input,name);host.append(label);
  }
  byId('compare-enabled').checked=comparisonState.enabled;
  byId('compare-controls').hidden=!comparisonState.enabled;
  const selected=[...comparisonState.selectedIds].map(id=>workbookLibrary.get(id)).filter(entry=>entry?.index);
  const parameters=commonRegionalParameters(selected.map(entry=>entry.index));
  const select=byId('compare-parameter');select.replaceChildren();
  for(const parameter of parameters)select.add(new Option(parameter,parameter));
  if(parameters.includes(previous))select.value=previous;
  select.disabled=parameters.length===0;
  byId('run-comparison').disabled=!comparisonState.enabled || comparisonState.selectedIds.size<2 || selected.length!==comparisonState.selectedIds.size || !parameters.length || switchingWorkbook;
  byId('activate-combined-analysis').disabled=!comparisonState.enabled || comparisonState.selectedIds.size<2 || selected.length!==comparisonState.selectedIds.size || !parameters.length || switchingWorkbook || combinedContext.active;
  byId('return-single-workbook').disabled=!combinedContext.active;
  if(combinedContext.active)byId('compare-status').textContent=`Combined analysis is active: ${combinedContext.selectedIds.length} workbooks. Analysis and Quality screens use the combined local dataset.`;
  else if(!comparisonState.enabled)byId('compare-status').textContent='Single-workbook analysis is active.';
  else if(comparisonState.selectedIds.size<2)byId('compare-status').textContent='Select at least 2 workbooks.';
  else if(!parameters.length)byId('compare-status').textContent='No common parameter with all six Zones was found in these workbooks.';
  else byId('compare-status').textContent=`${comparisonState.selectedIds.size} workbooks selected · ${parameters.length} common Zone parameters.`;
}
// Include zero and use one scale across all groups, even with missing or negative means.
function resultBars(groups, digits) {
  const values = groups.flatMap(group => group.rows.map(row => row.value)).filter(Number.isFinite);
  const min = Math.min(0,...values), span = Math.max(0,...values) - min || 1;
  const zero = -100 * min / span;
  return groups.map(({title,rows,color}) => `<section class="result-bars plots-only">
    <h3>${escapeHtml(title)}</h3>
    ${rows.map(row => {
      const valid = Number.isFinite(row.value);
      const width = valid ? 100 * row.value / span : 0;
      return `<div class="result-bar"><span>${escapeHtml(row.label)}</span>
        <span class="result-bar-track" style="--zero:${zero}%"><i style="background:${row.color || color};left:${zero+Math.min(width,0)}%;width:${Math.abs(width)}%"></i></span>
        <b>${valid ? formatNumber(row.value,digits) : "—"}</b></div>`;
    }).join("")}</section>`).join("");
}

function createWorkbookComparison() {
  if(!comparisonState.enabled)throw new Error('Enable comparison mode first.');
  indexActiveWorkbook();
  const sources=[...comparisonState.selectedIds].map(id=>{
    const entry=workbookLibrary.get(id);
    if(!entry?.index)throw new Error('One selected workbook has not finished loading.');
    return {id,name:entry.file.name,...entry.index};
  });
  const result=compareRegionalWorkbooks(sources,byId('compare-parameter').value,byId('compare-lot').value);
  comparisonState.lastResult=result;
  const summary=[['Workbook','Sheet','Machine','Rows','Lots','Values N','Mean','SD','Min','Max','Δ vs first'],
    ...result.workbooks.map(book=>[book.name,book.source,book.machine,book.rowCount,book.lotCount,book.overall.n,book.overall.mean,book.overall.sigma,book.overall.min,book.overall.max,book.delta])];
  const zones=[['Zone',...result.workbooks.flatMap(book=>[`${book.name} · Mean`,`${book.name} · N`,`${book.name} · Δ`])],
    ...Array.from({length:6},(_,index)=>[index+1,...result.workbooks.flatMap((book,bookIndex)=>[
      book.zones[index].mean,book.zones[index].n,bookIndex===0 || book.zones[index].mean==null || result.workbooks[0].zones[index].mean==null ? null : book.zones[index].mean-result.workbooks[0].zones[index].mean])])];
  const profiles=result.workbooks.map((book,index)=>({
    title:book.name+" · "+book.source, color:["#195f98","#ce591e","#61b780"][index],
    rows:book.zones.map((zone,i)=>({label:"Zone "+(i+1),value:zone.n?zone.mean:null}))
  }));
  byId('compare-result').innerHTML=`<h3>${escapeHtml(result.parameter)} · ${result.exactLot?"Lot "+escapeHtml(result.exactLot):"All lots"}</h3>
    <p class="plots-only">Mean by Zone · shared scale</p>${resultBars(profiles,2)}
    <div class="tables-only"><h3>Workbook summary</h3><div class="table-wrap">${renderTable(summary)}</div><h3>Zone profile · ${escapeHtml(result.parameter)}</h3><p>Δ compares each workbook with the first selected workbook. A blank value means no numeric data.</p><div class="table-wrap">${renderTable(zones)}</div></div>`;
  byId('download-comparison-csv').disabled=false;
  byId('compare-status').textContent=`Comparison complete: ${result.workbooks.length} workbooks · ${result.parameter}${result.exactLot ? ` · Lot ${result.exactLot}` : ' · all lots'}.`;
}
function downloadWorkbookComparisonCsv() {
  const result=comparisonState.lastResult;if(!result)return;
  downloadText(`IPW_${safeFilePart(result.parameter)}_workbook_comparison.csv`,toCsv(comparisonCsvRows(result)),'text/csv;charset=utf-8');
}
async function activateCombinedAnalysis() {
  if(combinedContext.active)return;
  indexActiveWorkbook();captureWorkbookSession();
  const ids=[...comparisonState.selectedIds];
  if(ids.length<2 || ids.length>3)throw new Error('Select 2 or 3 workbooks.');
  const entries=ids.map(id=>workbookLibrary.get(id));
  if(entries.some(entry=>!entry?.index))throw new Error('One selected workbook has not finished loading.');
  const sources=entries.map((entry,index)=>({id:ids[index],name:entry.file.name,entry,...entry.index}));
  const {headers,rows,origins}=buildCombinedDataset(sources);
  combinedContext.active=true;combinedContext.selectedIds=ids;combinedContext.origins=origins;
  state.workbookName=`Combined_${entries.map(entry=>entry.file.name.replace(/\.[^.]+$/,'')).join('_')}`;
  resetMeanGrouping();
  resetLotRangeSelection();
  state.source='Combined comparison';state.headers=headers;state.rows=rows;state.sourceLocations=new Map();state.sourceColumns=[];state.generatedClean=false;
  state.dataLabels=[];state.newLotImport=null;state.lastBuild=null;
  state.lotClassifications=new Map();state.classificationEdits=new Map();state.classificationsUnsaved=false;
  state.filterSelections={lots:new Set(),classification:new Set()};state.filterInitialized={lots:false,classification:false};
  state.equalReferenceLots.clear();state.assessmentBatchQuery='';state.assessmentSecondaryBatchQuery='';state.trendDateLookup=null;
  state.parameters=getRegionalParameters(headers);state.structuredParameters=structuredParameters(headers,rows);
  state.trendParameters=getTrendParameters(headers);state.v90Parameters=getV90Parameters(headers);
  state.lots=getLotValues(dataRows(),headerIndex(headers,'Lot'));state.types=getTypeValues();
  fillSelect(byId('source-sheet'),['Combined comparison'],'Combined comparison');byId('source-sheet').disabled=true;
  populateWorkbookControls();invalidateAnalyses();renderCurrentData();applyCombinedControlState();libraryControls();
  openPanel('gaussian-panel');
  setStatus(`Combined analysis active: ${formatInteger(rows.length)} rows from ${entries.length} workbooks. Analysis and Quality now use this dataset.`,false,true);
}
async function returnToSingleWorkbook() {
  if(!combinedContext.active){setComparisonMode(false);openPanel('data-panel');return;}
  const id=activeWorkbookId;await activateWorkbook(id,true);comparisonState.enabled=false;renderComparisonControls();openPanel('data-panel');
  setStatus(`Single-workbook analysis restored: ${workbookLibrary.get(id)?.file.name || 'Active workbook'}.`,false,true);
}
function applyCombinedControlState() {
  if(!combinedContext.active)return;
  byId('gaussian-visible-rows').checked=false;
  ['gaussian-visible-rows','build-clean-data','new-lot-file','merge-new-lots','parameter-import-file','import-selected-parameters','classification-lot','classification-value','apply-classification','save-classifications','label-lot','label-batch','label-machine','label-roll-width','label-roll-number','label-zone','label-text','label-comment','label-notes','save-data-label','download-workbook'].forEach(id=>{const control=byId(id);if(control)control.disabled=true;});
  byId('classification-save-status').textContent='Combined analysis is read-only; switch back to edit a workbook.';
  syncGaussianSourceChoices();
  syncCorrelationSourceChoices();
  syncCorrelationComparisonControls();
  syncZoneProfileSourceChoices();
  syncZoneProfileLots();
}
function syncGaussianSourceChoices() {
  byId('gaussian-lot-row').classList.toggle('combined',combinedContext.active);
  const primary=byId('gaussian-source'),secondary=byId('gaussian-compare-source'),tertiary=byId('gaussian-compare2-source');
  if(!combinedContext.active){fillSelect(primary,["all"],"all");fillSelect(secondary,[""],"");fillSelect(tertiary,[""],"");syncGaussianWorksheetChoices();return;}
  const choices=[['all','Combined selected workbooks'],...combinedContext.selectedIds.map(id=>{const entry=workbookLibrary.get(id);return [id,`Workbook · ${entry?.file.name || id} · ${entry?.index?.source || ''}`];})];
  const prior=choices.some(([value])=>value===primary.value)?primary.value:'all';
  primary.replaceChildren(...choices.map(([value,label])=>new Option(label,value)));primary.value=prior;
  const compareChoices=[['','Use primary'],...choices.filter(([value])=>value!==primary.value)];
  const comparePrior=compareChoices.some(([value])=>value===secondary.value)?secondary.value:'';
  secondary.replaceChildren(...compareChoices.map(([value,label])=>new Option(label,value)));secondary.value=comparePrior;
  const compare2Choices=[['','Use primary'],...choices.filter(([value])=>value!==primary.value&&value!==secondary.value)];
  const compare2Prior=compare2Choices.some(([value])=>value===tertiary.value)?tertiary.value:'';
  tertiary.replaceChildren(...compare2Choices.map(([value,label])=>new Option(label,value)));tertiary.value=compare2Prior;
  syncGaussianWorksheetChoices();
  syncGaussianLotChoices();
}

function syncCorrelationSourceChoices() {
  const host=byId('correlation-source-controls');if(!host)return;
  const structured=byId('correlation-analysis').value==='structured',valueBand=byId('correlation-analysis').value==='value-band';
  host.hidden=!combinedContext.active||structured;
  const primary=byId('correlation-source'),secondary=byId('correlation-compare-source');
  secondary.closest('label').hidden=valueBand;
  if(!combinedContext.active){fillSelect(primary,['all'],'all');fillSelect(secondary,[''],'');return;}
  const choices=[['all','Combined selected workbooks'],...combinedContext.selectedIds.map(id=>{const entry=workbookLibrary.get(id);return [id,`Workbook · ${entry?.file.name||id} · ${entry?.index?.source||''}`];})];
  const prior=choices.some(([value])=>value===primary.value)?primary.value:'all';
  primary.replaceChildren(...choices.map(([value,label])=>new Option(label,value)));primary.value=prior;
  const compareChoices=[['','No separate dataset'],...choices.filter(([value])=>value!==primary.value)];
  const comparePrior=compareChoices.some(([value])=>value===secondary.value)?secondary.value:'';
  secondary.replaceChildren(...compareChoices.map(([value,label])=>new Option(label,value)));secondary.value=comparePrior;
}

function syncCorrelationComparisonControls() {
  const structured=byId('correlation-analysis').value==='structured',valueBand=byId('correlation-analysis').value==='value-band';
  const single=byId('correlation-data-scope').value==='single'&&!structured;
  const canCompareGroup=!structured&&!valueBand&&isLotGroupScope(byId("correlation-data-scope").value)&&!byId("correlation-compare-source").value;
  byId("lab-corr-field").hidden=!canCompareGroup;
  if(!canCompareGroup)byId("lab-corr-group").value="";
  const primarySource=byId('correlation-source').value||'all',comparisonSource=byId('correlation-compare-source').value||'';
  const primaryLots=gaussianLotsForSource(primarySource,state.source),primaryValue=byId('correlation-lot').value;
  fillSelect(byId('correlation-lot'),primaryLots,primaryLots.includes(primaryValue)?primaryValue:primaryLots[0]);
  byId('correlation-lot-field').hidden=!single;byId('correlation-lot').disabled=!single||!primaryLots.length;
  const effectiveSource=comparisonSource||primarySource,sameSource=!comparisonSource||comparisonSource===primarySource;
  const comparisonLots=gaussianLotsForSource(effectiveSource,state.source).filter(lot=>!sameSource||!sameDataValue(lot,byId('correlation-lot').value));
  const previous=byId('correlation-compare-lot').value;
  const selected=comparisonLots.some(lot=>sameDataValue(lot,previous))?previous:comparisonSource?comparisonLots[0]:'';
  fillSelect(byId('correlation-compare-lot'),['',...comparisonLots],selected,value=>value||'One lot');
  byId('correlation-compare-lot-field').hidden=!single;byId('correlation-compare-lot').disabled=!single||!comparisonLots.length;
  byId('correlation-source-controls').hidden=!combinedContext.active||structured;
  byId('correlation-compare-source').closest('label').hidden=valueBand;
}

function syncZoneProfileSourceChoices() {
  const host=byId('zone-profile-source-controls');if(!host)return;
  host.hidden=!combinedContext.active;
  const select=byId('zone-profile-source');
  if(!combinedContext.active){fillSelect(select,['all'],'all');return;}
  const choices=[['all','Combined selected workbooks'],...combinedContext.selectedIds.map(id=>{const entry=workbookLibrary.get(id);return [id,`Workbook · ${entry?.file.name||id} · ${entry?.index?.source||''}`];})];
  const prior=choices.some(([value])=>value===select.value)?select.value:'all';
  select.replaceChildren(...choices.map(([value,label])=>new Option(label,value)));select.value=prior;
}

function syncZoneProfileLots() {
  const single=byId('zone-profile-data-scope')?.value==='single';
  const sourceId=byId('zone-profile-source')?.value||'all';
  const lots=gaussianLotsForSource(sourceId),control=byId('zone-profile-lot');
  if(!control)return;
  const prior=lots.some(lot=>sameDataValue(lot,control.value))?control.value:lots[0];
  fillSelect(control,lots,prior);
  byId('zone-profile-lot-field').hidden=!single;
  control.disabled=!single||!lots.length;
}
function captureWorkbookSession() {
  if(combinedContext.active || !activeWorkbookId || !state.workbook)return;
  indexActiveWorkbook();
  workbookLibrary.get(activeWorkbookId).saved={state:structuredClone(Object.fromEntries(sessionFields.map(key=>[key,state[key]])))};
}
async function activateWorkbook(id,force=false) {
  if(switchingWorkbook || id===activeWorkbookId && !force && !combinedContext.active)return;
  const target=workbookLibrary.get(id);if(!target)return;
  const guard={action:'can-switch',busy:false};window.dispatchEvent(new CustomEvent('ipw-complaint-session',{detail:guard}));
  if(guard.busy){libraryControls();throw new Error('Wait for complaint processing to finish before switching workbooks.');}
  const wasCombined=combinedContext.active;
  if(!wasCombined)captureWorkbookSession();
  combinedContext.active=false;combinedContext.selectedIds=[];combinedContext.origins.clear();
  const previous=activeWorkbookId;
  switchingWorkbook=true;libraryControls();
  async function load(entry) {
    const saved=entry.saved;
    await parseWorkbook(saved?.state.originalData || await entry.file.arrayBuffer(),saved?.state.workbookName || entry.file.name);
    if(saved){
      for(const key of sessionFields) if(key!=='source')state[key]=structuredClone(saved.state[key]);
      refreshSourceSelect(saved.state.source);await selectSource(saved.state.source);

    }
  }
  try {await load(target);activeWorkbookId=id;indexActiveWorkbook();}
  catch(error){if(previous)await load(workbookLibrary.get(previous));throw error;}
  finally {switchingWorkbook=false;libraryControls();}
}
async function addWorkbooks(files) {
  if(switchingWorkbook)return;
  const guard={action:'can-switch',busy:false};window.dispatchEvent(new CustomEvent('ipw-complaint-session',{detail:guard}));
  if(guard.busy)throw new Error('Wait for complaint processing to finish before adding workbooks.');
  const added=[];
  for(const file of files){const id=String(++workbookSequence);workbookLibrary.set(id,{file,saved:null});added.push(id);}
  byId('workbook-file').value='';libraryControls();
  const selected=activeWorkbookId || added[0];
  const failures=[];
  for(const id of added) {try {await activateWorkbook(id);captureWorkbookSession();} catch(error){failures.push(workbookLibrary.get(id).file.name+': '+error.message);workbookLibrary.delete(id);}}
  if(selected && workbookLibrary.get(selected)?.index) await activateWorkbook(selected);
  libraryControls();
  if(failures.length) setStatus(`Could not read ${failures.join(', ')}. These files were not added; matching can only use successfully loaded workbooks.`,true);
}

function lookupLibraryLot() {
  const query=byId('library-lot-query').value.trim(),host=byId('library-lot-results');host.replaceChildren();
  if(!query){host.textContent='Enter an exact Lot number.';return;}
  indexActiveWorkbook();let found=0;
  for(const [id,entry] of workbookLibrary) {
    const d=entry.index;if(!d)continue;
    const lot=d.headers.indexOf('Lot'),mr=d.headers.indexOf('N');
    const rows=d.rows.filter(row=>String(row[lot]).trim()===query);if(!rows.length)continue;found++;
    const machines=[...new Set(rows.flatMap(row=>machineForRegion(d.rawMachineTable,query,row[mr])))];
    const membrane=entry.file.name.match(/(?:^|[^a-z])CN[ _-]?(95|110|140|180)(ub)?(?=[^0-9]|$)/i);
    const rawHeader=d.rawMachineTable.findIndex(row=>row.includes('ChargenNr') && row.includes('FiltertypNr'));
    const rawTypes=rawHeader<0?[]:[...new Set(d.rawMachineTable.slice(rawHeader+1).filter(row=>String(row[d.rawMachineTable[rawHeader].indexOf('ChargenNr')]).trim()===query).map(row=>row[d.rawMachineTable[rawHeader].indexOf('FiltertypNr')]).filter(Boolean))];
    const evidence={action:'lot-products',lot:query,products:[]};window.dispatchEvent(new CustomEvent('ipw-complaint-session',{detail:evidence}));
    const families=[...new Set(evidence.products.map(productFamily).filter(Boolean))];
    const membraneName=families.length?families.join(', '):membrane?'CN'+membrane[1]+(membrane[2] || ''):rawTypes.length?'Filter type '+rawTypes.join(', '):'Membrane unconfirmed';
    const card=document.createElement('div');card.className='lot-lookup-card';
    const title=document.createElement('strong');title.textContent=`Lot ${query} · ${membraneName}`;
    const info=document.createElement('p');info.textContent=`Machine: ${machines.join(', ') || 'Not found in IPW raw data'} · ${rows.length} IPW row(s)`;
    const source=document.createElement('p');source.textContent=`Workbook: ${entry.file.name} [${id}]${families.length?' · Membrane from complaint product code.':membrane?' · Membrane inferred from filename; verify product identity.':rawTypes.length?' · Internal filter code from IPW; commercial membrane name not confirmed.':''}`;
    const open=document.createElement('button');open.type='button';open.textContent='Use this workbook for analysis';open.addEventListener('click',()=>runAction(()=>activateWorkbook(id)));
    card.append(title,info,source,open);host.append(card);
  }
  if(!found)host.textContent='No exact Lot match in the loaded workbooks.';
}

function indexActiveWorkbook() {
  if(combinedContext.active || !activeWorkbookId)return;
  const headers=state.headers, rows=dataRows(), source=state.source, locations=new Map(state.sourceLocations), columns=[...state.sourceColumns], workbook=state.workbook;
  workbookLibrary.get(activeWorkbookId).index={headers,rows,source,rawMachineTable:complaintMachines(),
    locate:(row,column)=>{const address=locations.get(row),c=columns[column];return {row:address?.row,cell:address && c!=null ? getXlsx().utils.encode_cell({r:address.row-1,c}) : ''};},
    isError:(row,column)=>{const address=locations.get(row),c=columns[column];return address && c!=null && workbook.Sheets[source]?.[getXlsx().utils.encode_cell({r:address.row-1,c})]?.t==='e';}};
}
function matchLibraryComplaints(items) {
  indexActiveWorkbook();
  const unreadable=[...workbookLibrary.values()].filter(entry=>!entry.index);
  if(unreadable.length)throw new Error('Some Excel files could not be read. Remove them from the workbook list before matching.');
  const before=new Map([...workbookLibrary].map(([id,entry])=>[id,structuredClone(id===activeWorkbookId?state.dataLabels:entry.saved.state.dataLabels)]));
  let added=0;
  for(const item of items.filter(item=>!item.done)) {
    try {
      const {id,entry,label}=resolveComplaintWorkbook(item,workbookLibrary);
      const labels=id===activeWorkbookId?state.dataLabels:entry.saved.state.dataLabels;
      const merged=mergeProblemLabels(labels,[label]);
      if(id===activeWorkbookId)state.dataLabels=merged.labels;else entry.saved.state.dataLabels=merged.labels;
      added+=merged.added;item.workbookId=id;item.sourceWorkbook=entry.file.name;item.sourceSheet=entry.index.source;
      item.done=true;item.result='Marked or already present in Data labels';
    } catch(error){item.result=error.message;}
  }
  if(added>0)libraryUndo={before,after:new Map([...workbookLibrary].map(([id,entry])=>[id,JSON.stringify(id===activeWorkbookId?state.dataLabels:entry.saved.state.dataLabels)]))};
  refreshProblemLabels();return added;
}
function undoLibraryComplaints() {
  if(!libraryUndo)throw new Error('No import batch is available to undo.');
  for(const [id,after] of libraryUndo.after) {
    const entry=workbookLibrary.get(id);
    if(!entry || JSON.stringify(id===activeWorkbookId?state.dataLabels:entry.saved.state.dataLabels)!==after)throw new Error('Labels changed after import. Review those changes before undoing.');
  }
  for(const [id,labels] of libraryUndo.before){if(id===activeWorkbookId)state.dataLabels=labels;else workbookLibrary.get(id).saved.state.dataLabels=labels;}
  libraryUndo=null;refreshProblemLabels();
}
function libraryProblemValues(review) {
  indexActiveWorkbook();const tables=[];
  for(const [id,entry] of workbookLibrary) {
    const items=review.filter(item=>item.workbookId===id && item.done);
    if(!items.length || !entry.index)continue;
    const table=problemValuesTable(items,entry.index);table[0].push('Source workbook');table.slice(1).forEach(row=>row.push(entry.file.name));tables.push(table);
  }
  if(!tables.length)return [['Complaint','Lot','MR','FR','Zone','Complaint reason','Source workbook']];
  const headers=[...new Set(tables.flatMap(table=>table[0]))];
  return [headers,...tables.flatMap(table=>table.slice(1).map(row=>headers.map(h=>row[table[0].indexOf(h)] ?? '')))];
}

async function openWorkbook(file) {
  if (!file) return;
  setStatus(`Checking ${file.name}...`);
  const data = await file.arrayBuffer();
  await parseWorkbook(data, file.name);
}

async function loadLocalWorkbook() {
  setStatus("Loading Test.xlsx from this Mac...");
  const response = await fetch("./data/Test.xlsx", { cache: "no-store" });
  if (!response.ok) throw new Error("Test.xlsx is not available from this Mac.");
  await parseWorkbook(await response.arrayBuffer(), "Test.xlsx");
}

async function parseWorkbook(data, fileName) {
  if (document.querySelector('.complaint-context')) window.dispatchEvent(new CustomEvent('ipw-investigation-dataset', { detail: { preserveComplaintReview: Boolean(byId('active-workbook')), workbook: '', source: '', lots: [], parameters: [], headers: [], rows: [] } }));
  const XLSX = getXlsx();
  invalidateGaussian();
  state.sourceLocations.clear();
  byId("gaussian-visible-rows").checked = false;
  resetLotRangeSelection();
  state.workbookName = fileName;
  state.originalData = data.slice(0);
  state.generatedSources = new Map();
  state.newLotImport = null;
  state.parameterImport = null;
  byId("new-lot-file").value = "";
  byId("parameter-import-file").value = "";
  byId("parameter-import-rebuild-derived").checked = false;
  byId("parameter-import-controls").hidden=true;
  byId("parameter-import-preview").innerHTML='<p class="empty-state">No parameter workbook selected.</p>';
  byId("import-selected-parameters").disabled=true;
  state.dataLabels = [];
  lastComplaintImport=null; complaintMachineTable=null;
  state.lotClassifications = new Map();
  state.classificationEdits = new Map();
  state.classificationsUnsaved = false;
  byId("classification-search").value = "";
  byId("classification-keyword").value = "";
  state.filterSelections = { lots: new Set(), classification: new Set() };
  state.filterInitialized = { lots: false, classification: false };
  state.equalReferenceLots.clear();
  state.assessmentBatchQuery = "";
  state.assessmentSecondaryBatchQuery = "";
  resetMeanGrouping();
  state.lastBuild = null;
  state.gaussianSnapshots = [];
  state.gaussianExtremeExports = [];
  state.trendDateLookup = null;
  state.periodFilterLoading = false;
  state.periodFilterError = "";
  byId("limit-lot-period").checked = false;
  byId("lot-period-start").value = "";
  byId("lot-period-end").value = "";
  syncLotPeriodControls();
  state.lastTrend = null;
  state.lastPeriod = null;
  state.lastRelease = null;
  state.lastZmPlan = null;
  setStatus("Reading workbook data...");
  await yieldToBrowser();
  state.workbook = XLSX.read(data, {
    type: "array",
    cellDates: true,
    cellFormula: true,
    cellStyles: true,
    cellHTML: false,
    cellText: true,
    dense: false,
    sheets: ["Clean_Data", "Clean_Data_Cor", "Data_Labels"]
  });
  state.sheets = ["Clean_Data", "Clean_Data_Cor"].filter((name) => state.workbook.Sheets[name]);
  state.dataLabels = parseDataLabels(readWorkbookSheet(state.workbook, "Data_Labels"));
  let sourceName;
  let generatedFromAuswertung = null;
  if (state.sheets.length) {
    sourceName = chooseCleanSource(state.sheets);
  } else {
    setStatus("No Clean_Data sheet found. Building it from Auswertung...");
    await yieldToBrowser();
    const rawTable = readAuswertungTable(data);
    const clean = buildCleanDataFromAuswertung(rawTable);
    const summary = buildFullSummary(clean.headers, clean.rows);
    state.generatedSources.set(GENERATED_CLEAN, [clean.headers, ...clean.rows]);
    state.lastBuild = {
      sourceName: GENERATED_CLEAN,
      rows: clean.rows.length,
      lots: getLotValues(clean.rows, headerIndex(clean.headers, "Lot")).length,
      parameters: getRegionalParameters(clean.headers).length,
      summaryRows: summary.rows.length,
      removedProbeRows: clean.removedProbeRows,
      removedVeRows: clean.removedVeRows,
      removedVeLots: clean.removedVeLots,
      corrected: false
    };
    sourceName = GENERATED_CLEAN;
    generatedFromAuswertung = clean;
  }
  refreshSourceSelect(sourceName);
  await selectSource(sourceName);
  if (generatedFromAuswertung) {
    setStatus(
      `No Clean_Data sheet was present. Generated ${formatInteger(generatedFromAuswertung.rows.length)} rows from Auswertung in the browser.`,
      false,
      true
    );
  }
}

async function selectSource(sheetName) {
  if (!state.workbook) return;
  setStatus(`Reading ${sheetName}...`);
  const source = prepareSource(sheetName);
  if (state.source !== sheetName) {
    resetLotRangeSelection();
    resetMeanGrouping();
    state.assessmentBatchQuery = "";
    state.assessmentSecondaryBatchQuery = "";
    state.equalReferenceLots.clear();
    byId("assessment-equal-search").value = "";
  }
  state.source = sheetName;
  state.headers = source.headers;
  state.rows = source.rows;
  state.sourceLocations = new Map(state.rows.map((row, index) => [row, { row: source.rowNumbers[index], column: source.columnOffset }]));
  state.sourceColumns = state.headers.map((_, index) => source.columnOffset + index);
  state.generatedClean = source.generatedClean;
  if (headerIndex(state.headers, "Classification") < 0) {
    const nIndex = headerIndex(state.headers, "N");
    state.sourceColumns.splice(nIndex >= 0 ? nIndex : 0, 0, null);
  }
  ensureClassificationColumn(state.headers, state.rows);
  seedLotClassifications(state.headers, state.rows);
  applyClassificationOverrides(state.headers, state.rows);
  state.parameters = getRegionalParameters(state.headers);
  state.structuredParameters = structuredParameters(state.headers, state.rows);
  state.trendParameters = getTrendParameters(state.headers);
  state.v90Parameters = getV90Parameters(state.headers);
  if (!state.parameters.length && !state.structuredParameters.length) throw new Error("Clean_Data has no named numeric parameters.");
  if (!state.parameters.length) byId("correlation-analysis").value = "structured";
  const lotColumn = headerIndex(state.headers, "Lot");
  state.lots = lotColumn >= 0 ? getLotValues(dataRows(), lotColumn) : [];
  state.types = getTypeValues();
  populateWorkbookControls();
  syncLotRangeControls();
  syncGaussianLotChoices();
  restoreAnalysisSettings();
  state.lastGaussian = null;
  state.lastTrend = null;
  state.lastPeriod = null;
  state.lastCorrelation = null;
  state.lastStructuredCorrelation = null;
  state.lastZoneProfile = null;
  state.lastAssessment = null;
  state.lastRelease = null;
  state.lastZmPlan = null;
  byId("show-zm-plan").disabled = true;
  state.newLotImport = null;
  renderCurrentData();
  setStatus(`loaded: ${formatInteger(dataRows().length)} data rows, ${formatInteger(state.parameters.length)} parameters.`, false, true);
}

function prepareSource(sheetName) {
  const layout = {};
  const generated = state.generatedSources.get(sheetName);
  const table = generated || readWorkbookSheet(state.workbook, sheetName, layout);
  if (!table.length) throw new Error(`${sheetName} has no readable rows.`);
  const headerRow = findZonedHeaderRow(table) || (() => {
    const index = table.slice(0, 30).findIndex(row => headerIndex(row, "Lot") >= 0 && headerIndex(row, "N") >= 0);
    return index >= 0 ? { index, headers: table[index].map(text) } : null;
  })();
  if (!headerRow) throw new Error(`${state.workbookName}: ${sheetName} has no named headers such as Thick_1 through Thick_6.`);
  const headers = headerRow.headers;
  const rows = normalizeRows(table.slice(headerRow.index + 1), headers.length);
  const rowNumbers = generated ? table.map((_, index) => index + 1) : layout.rowNumbers;
  return { headers, rows, rowNumbers: rowNumbers.slice(headerRow.index + 1), columnOffset: layout.columnOffset || 0, generatedClean: state.generatedSources.has(sheetName) };
}

function readSheet(sheetName) {
  return readWorkbookSheet(state.workbook, sheetName);
}

function readWorkbookSheet(workbook, sheetName, layout = null) {
  const XLSX = getXlsx();
  const sheet = workbook?.Sheets?.[sheetName];
  if (!sheet) return [];
  let table;
  if (layout) {
    const range = XLSX.utils.decode_range(sheet["!ref"] || "A1");
    const columns = Array.from({ length: range.e.c - range.s.c + 1 }, (_, index) => String(index));
    // SheetJS retains physical row numbers on object rows without allocating blank rows.
    const sourceRows = XLSX.utils.sheet_to_json(sheet, { header: columns, raw: true, defval: "", blankrows: false });
    table = sourceRows.map(row => columns.map(column => row[column]));
    layout.columnOffset = range.s.c;
    layout.rowNumbers = table.flatMap((row, index) => isEmptyRow(normalizeRow(row)) ? [] : [sourceRows[index].__rowNum__ + 1]);
  } else table = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "", blankrows: false });
  // The wrapper prevents Array.map from passing the row index as normalizeRow's width.
  const trimmed = table.map((row) => normalizeRow(row)).filter((row) => !isEmptyRow(row));
  const width = trimmed.reduce((max, row) => Math.max(max, row.length), 0);
  return trimmed.map((row) => normalizeRow(row, width));
}

async function openNewLotWorkbook(file) {
  if (!file) return;
  if (!state.originalData) throw new Error("Open the workbook that contains Auswertung first.");
  setStatus(`Checking ${file.name}...`);
  await yieldToBrowser();
  const XLSX = getXlsx();
  const importData = await file.arrayBuffer();
  const importWorkbook = XLSX.read(importData, {
    type: "array",
    cellDates: true,
    cellFormula: true,
    cellHTML: false,
    cellText: true,
    dense: false
  });
  const sourceSheet = ["Auswertung", ...importWorkbook.SheetNames.filter((name) => name !== "Auswertung")]
    .find((name) => findRawHeaderRow(readWorkbookSheet(importWorkbook, name)));
  if (!sourceSheet) throw new Error("The new-lot workbook has no sheet with ChargenNr and Nummer headers.");
  const importTable = readWorkbookSheet(importWorkbook, sourceSheet);
  const existingTable = readAuswertungTable(state.originalData);
  const preview = mergeAuswertungTables(existingTable, importTable);
  state.newLotImport = { fileName: file.name, sourceSheet, importTable, preview };
  renderMergePreview();
  byId("merge-new-lots").disabled = Boolean(preview.missingHeaders.length || !preview.addedRows);
  if (preview.missingHeaders.length) {
    setStatus(`New-lot workbook is missing ${preview.missingHeaders.length} Auswertung headers.`, true);
  } else {
    setStatus(
      `${file.name}: ${formatInteger(preview.addedRows)} new rows ready, ${formatInteger(preview.duplicateRows)} duplicates skipped.`,
      false,
      true
    );
  }
}

function readAuswertungTable(data) {
  const XLSX = getXlsx();
  const workbook = XLSX.read(data.slice(0), {
    type: "array",
    cellDates: true,
    cellFormula: true,
    cellHTML: false,
    cellText: true,
    dense: false,
    sheets: ["Auswertung"]
  });
  const table = readWorkbookSheet(workbook, "Auswertung");
  if (!table.length) throw new Error("The current workbook does not contain a readable Auswertung sheet.");
  return table;
}

function readWorkbookSheetWithBlankRows(workbook,sheetName) {
  const XLSX=getXlsx(),sheet=workbook?.Sheets?.[sheetName];if(!sheet)return [];
  const table=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:"",blankrows:true});
  const width=table.reduce((maximum,row)=>Math.max(maximum,row.length),0);
  return table.map(row=>normalizeRow(row,width));
}

async function openParameterImportWorkbook(file) {
  if(!file)return;
  if(!state.originalData)throw new Error("Open the existing workbook that contains Auswertung first.");
  pendingWorkbookDownload=null;
  byId("workbook-save-as").disabled=true;
  byId("workbook-ready-status").textContent="Add parameters before saving.";
  setStatus(`Checking parameter workbook ${file.name}...`);await yieldToBrowser();
  const XLSX=getXlsx(),data=await file.arrayBuffer();
  const workbook=XLSX.read(data,{type:"array",cellDates:true,cellFormula:true,cellHTML:false,cellText:true,cellStyles:true,bookVBA:true,dense:false});
  const targetWorkbook=XLSX.read(state.originalData.slice(0),{type:"array",cellDates:true,cellFormula:true,cellHTML:false,cellText:true,dense:false,sheets:["Auswertung"]});
  const existingTable=readWorkbookSheetWithBlankRows(targetWorkbook,"Auswertung");
  const sheets=[];
  for(const name of workbook.SheetNames){
    const table=readWorkbookSheetWithBlankRows(workbook,name);
    if(!findRawHeaderRow(table))continue;
    try{sheets.push({name,table,preview:analyzeAuswertungParameterImport(existingTable,table)});}catch{/* Ignore sheets without the three matching keys. */}
  }
  if(!sheets.length)throw new Error("No source worksheet contains ChargenNr, Nummer and Probentyp (Probe Type).");
  sheets.sort((a,b)=>b.preview.matchedRows-a.preview.matchedRows||a.name.localeCompare(b.name,undefined,{numeric:true}));
  state.parameterImport={fileName:file.name,workbook,sheets,sourceSheet:sheets[0].name,existingTable};
  fillSelect(byId("parameter-import-sheet"),sheets.map(item=>item.name),sheets[0].name);
  byId("parameter-import-controls").hidden=false;
  renderParameterImportPreview();
  setStatus(`${file.name}: ${sheets[0].name} matched ${formatInteger(sheets[0].preview.matchedRows)} Auswertung rows. Select parameters to import.`,false,true);
}

function selectParameterImportSheet(name) {
  if(!state.parameterImport)return;
  state.parameterImport.sourceSheet=name;renderParameterImportPreview();
  const current=state.parameterImport.sheets.find(item=>item.name===name);
  setStatus(`${name}: ${formatInteger(current?.preview.matchedRows||0)} matching Auswertung rows.`,false,true);
}

function selectedParameterImportHeaders() {
  return [...byId("parameter-import-preview").querySelectorAll('input[data-parameter-import]:checked')].map(input=>input.value);
}

function updateParameterImportAction() {
  const ready=Boolean(state.parameterImport&&selectedParameterImportHeaders().length);
  byId("import-selected-parameters").disabled=!ready;
  const count=byId("parameter-import-selected-count");if(count)count.textContent=`${formatInteger(selectedParameterImportHeaders().length)} selected`;
}

function renderParameterImportPreview() {
  const container=byId("parameter-import-preview"),session=state.parameterImport;
  if(!session){container.innerHTML='<p class="empty-state">No parameter workbook selected.</p>';byId("parameter-import-controls").hidden=true;byId("import-selected-parameters").disabled=true;return;}
  const current=session.sheets.find(item=>item.name===session.sourceSheet)||session.sheets[0],preview=current.preview;
  const usable=preview.parameters.filter(parameter=>parameter.sourceValues>0&&parameter.matchedValues>parameter.targetValues);
  const identifiers=new Set(["messungid","probenzeit","nummer","probentyp","probetype","type","ziehmaschinenname","chargennr","ziehart","filtertypnr"]);
  const headerKey=value=>text(value).normalize("NFKC").toLowerCase().replace(/[\s._-]+/g,"");
  const existingParameters=preview.existingHeaders.map(text).filter(name=>name&&!identifiers.has(headerKey(name)));
  const existingKeys=new Set(existingParameters.map(headerKey)),lastAdded=session.lastAddedParameters||[];
  const verifiedAdded=lastAdded.filter(name=>existingKeys.has(headerKey(name)));
  container.innerHTML=`
    <div class="metric-grid">
      ${metric("File",session.fileName)}${metric("Source sheet",current.name)}${metric("Matched rows",formatInteger(preview.matchedRows))}
      ${metric("Source keys",formatInteger(preview.sourceKeys))}${metric("Unmatched source rows",formatInteger(preview.unmatchedSourceKeys))}${metric("Duplicate source keys",formatInteger(preview.duplicateSourceKeys))}
    </div>
    <div class="compact-actions parameter-import-actions"><button id="parameter-import-refresh" class="command" type="button">Refresh Parameter Tables</button><span>${lastAdded.length?`${formatInteger(verifiedAdded.length)} of ${formatInteger(lastAdded.length)} added parameters verified in Auswertung`:'Read directly from the current Auswertung worksheet'}</span></div>
    <div class="parameter-list-tabs" role="tablist" aria-label="Parameter lists">
      <button type="button" role="tab" data-parameter-list-tab="current" aria-selected="true">Current Auswertung Parameters <span>${formatInteger(existingParameters.length)}</span></button>
      <button type="button" role="tab" data-parameter-list-tab="incoming" aria-selected="false">Parameters to Add <span>${formatInteger(preview.parameters.length)}</span></button>
    </div>
    <div data-parameter-list-panel="current" role="tabpanel">
      <div class="table-wrap compact-table parameter-import-table"><table><thead><tr><th>#</th><th>Current parameter</th></tr></thead><tbody>${existingParameters.map((name,index)=>`<tr><td>${index+1}</td><td>${escapeHtml(name)}</td></tr>`).join('')}</tbody></table></div>
    </div>
    <div data-parameter-list-panel="incoming" role="tabpanel" hidden>
      <div class="compact-actions parameter-import-actions"><button id="parameter-import-select-all" class="command" type="button">Select available</button><button id="parameter-import-clear" class="command" type="button">Clear</button><span id="parameter-import-selected-count"></span></div>
      <div class="table-wrap compact-table parameter-import-table"><table><thead><tr><th>Import</th><th>Parameter</th><th>Target column</th><th>Source values</th><th>Matched values</th><th>Existing target values</th><th>Different values</th></tr></thead><tbody>
        ${preview.parameters.map(parameter=>`<tr><td><input type="checkbox" data-parameter-import value="${escapeHtml(parameter.name)}" ${usable.includes(parameter)?'checked':''} ${parameter.matchedValues?'':'disabled'}></td><td>${escapeHtml(parameter.name)}</td><td>${parameter.exists?'Existing':'New'}</td><td>${formatInteger(parameter.sourceValues)}</td><td>${formatInteger(parameter.matchedValues)}</td><td>${formatInteger(parameter.targetValues)}</td><td>${formatInteger(parameter.conflicts)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="result-note">Existing non-empty cells are preserved unless “Overwrite existing non-empty values” is checked.</p>
    </div>`;
  container.querySelectorAll('[data-parameter-list-tab]').forEach(button=>button.addEventListener('click',()=>{
    const selected=button.dataset.parameterListTab;
    container.querySelectorAll('[data-parameter-list-tab]').forEach(item=>item.setAttribute('aria-selected',String(item.dataset.parameterListTab===selected)));
    container.querySelectorAll('[data-parameter-list-panel]').forEach(panel=>panel.hidden=panel.dataset.parameterListPanel!==selected);
  }));
  byId("parameter-import-refresh").addEventListener("click",()=>runAction(()=>refreshParameterImportTables()));
  byId("parameter-import-select-all").addEventListener("click",()=>{container.querySelectorAll('input[data-parameter-import]:not(:disabled)').forEach(input=>input.checked=true);updateParameterImportAction();});
  byId("parameter-import-clear").addEventListener("click",()=>{container.querySelectorAll('input[data-parameter-import]').forEach(input=>input.checked=false);updateParameterImportAction();});
  updateParameterImportAction();
}

function setSheetCellValue(sheet,row,column,value,styleSourceColumn=column) {
  const XLSX=getXlsx(),address=XLSX.utils.encode_cell({r:row,c:column}),existing=sheet[address]||{},styleSource=sheet[XLSX.utils.encode_cell({r:row,c:styleSourceColumn})];
  const cell={...existing};delete cell.f;delete cell.w;
  if(value instanceof Date){cell.t="d";cell.v=value;}
  else if(typeof value==="number"){cell.t="n";cell.v=value;}
  else if(typeof value==="boolean"){cell.t="b";cell.v=value;}
  else {cell.t="s";cell.v=String(value??"");}
  if(!cell.s&&styleSource?.s)cell.s=styleSource.s;
  sheet[address]=cell;
}

async function importSelectedParameters() {
  const session=state.parameterImport;if(!session)throw new Error("Choose a parameter workbook first.");
  const current=session.sheets.find(item=>item.name===session.sourceSheet),selected=selectedParameterImportHeaders();
  if(!selected.length)throw new Error("Select at least one parameter to import.");
  const fileName=workbookCopyName("parameter_import");
  setStatus("Importing selected parameters into Auswertung...");await yieldToBrowser();
  const XLSX=getXlsx(),workbook=XLSX.read(state.originalData.slice(0),{type:"array",cellDates:true,cellFormula:true,cellHTML:false,cellText:true,cellStyles:true,bookVBA:true,dense:false});
  setStatus("Matching selected parameters to Auswertung rows...");await yieldToBrowser();
  const existingTable=readWorkbookSheetWithBlankRows(workbook,"Auswertung");
  const result=applyAuswertungParameterImport(existingTable,current.table,selected,{overwrite:byId("parameter-import-overwrite").checked});
  if(!result.updatedCells&&!result.addedColumns.length)throw new Error("The selected parameters contain no new values to write.");
  const sheet=workbook.Sheets.Auswertung,range=XLSX.utils.decode_range(sheet["!ref"]||"A1");
  result.selectedParameters.filter(parameter=>result.addedColumns.includes(parameter.name)).forEach(parameter=>setSheetCellValue(sheet,result.existingHeaderIndex,parameter.column,parameter.name,Math.max(0,parameter.column-1)));
  const chunkSize=750;
  for(let start=0;start<result.changes.length;start+=chunkSize){
    result.changes.slice(start,start+chunkSize).forEach(change=>setSheetCellValue(sheet,change.row,change.column,change.value,Math.max(0,change.column-1)));
    setStatus(`Writing Auswertung values… ${formatInteger(Math.min(start+chunkSize,result.changes.length))} / ${formatInteger(result.changes.length)}`);
    await yieldToBrowser();
  }
  range.e.c=Math.max(range.e.c,...result.selectedParameters.map(parameter=>parameter.column));sheet["!ref"]=XLSX.utils.encode_range(range);
  const rebuildDerived=byId("parameter-import-rebuild-derived").checked;
  if(rebuildDerived){
    setStatus("Rebuilding Clean_Data locally...");await yieldToBrowser();
    const preserved=classificationMaps(state.headers,dataRows()),clean=buildCleanDataFromAuswertung(result.table,{classificationByLot:state.lotClassifications,classificationByKey:preserved.byKey});
    replaceWorkbookSheet(workbook,"Clean_Data",[clean.headers,...clean.rows]);
    await yieldToBrowser();setStatus("Rebuilding Summary locally...");
    const summary=buildFullSummary(clean.headers,clean.rows);replaceWorkbookSheet(workbook,"Summary",[summary.headers,...summary.rows]);
    writeDataLabelsToWorkbook(workbook,clean.headers,clean.rows);
  }else{
    setStatus("Keeping the existing Clean_Data and Summary worksheets...");await yieldToBrowser();
  }
  await yieldToBrowser();setStatus("Preparing the Excel workbook for download...");
  const bytes=await writeWorkbookWithoutBlocking(workbook,{type:"array",bookType:workbookBookType(fileName),bookVBA:/\.xlsm$/i.test(fileName),cellDates:true,cellStyles:true,compression:false});
  preparePendingWorkbook(bytes,fileName);
  const refreshedSession={...session,lastAddedParameters:[...result.selectedHeaders]};
  state.originalData=bytes.slice(0);state.workbookName=fileName;
  if(activeWorkbookId&&workbookLibrary.has(activeWorkbookId)){
    const entry=workbookLibrary.get(activeWorkbookId);
    entry.file=new File([bytes],fileName,{type:workbookMime(fileName)});entry.saved=null;
  }
  const refreshedSheets=refreshedSession.sheets.map(item=>({name:item.name,table:item.table,preview:analyzeAuswertungParameterImport(result.table,item.table)}));
  state.parameterImport={...refreshedSession,existingTable:result.table,sheets:refreshedSheets};
  fillSelect(byId("parameter-import-sheet"),refreshedSheets.map(item=>item.name),refreshedSession.sourceSheet);
  byId("parameter-import-controls").hidden=false;renderParameterImportPreview();openPanel("merge-panel");
  byId("workbook-save-as").disabled=false;
  byId("workbook-ready-status").textContent=`Workbook ready · ${fileName} · ${formatInteger(pendingWorkbookDownload.blob.size)} bytes`;
  setStatus(`${formatInteger(result.updatedCells)} cells from ${formatInteger(result.selectedHeaders.length)} parameters added.${rebuildDerived?' Clean_Data and Summary rebuilt.':' Existing Clean_Data and Summary kept.'} Click Save Workbook As…`,false,true);
}

function refreshParameterImportTables(session=state.parameterImport,data=state.originalData,announce=true) {
  if(!session||!data)throw new Error("Choose a parameter workbook first.");
  const XLSX=getXlsx(),target=XLSX.read(data.slice(0),{type:"array",cellDates:true,cellFormula:true,cellHTML:false,cellText:true,dense:false,sheets:["Auswertung"]});
  const existingTable=readWorkbookSheetWithBlankRows(target,"Auswertung");
  const sheets=session.sheets.map(item=>({name:item.name,table:item.table,preview:analyzeAuswertungParameterImport(existingTable,item.table)}));
  state.parameterImport={...session,existingTable,sheets};
  fillSelect(byId("parameter-import-sheet"),sheets.map(item=>item.name),session.sourceSheet);
  byId("parameter-import-controls").hidden=false;
  renderParameterImportPreview();
  const current=state.parameterImport.sheets.find(item=>item.name===state.parameterImport.sourceSheet)||sheets[0];
  const keys=new Set(current.preview.existingHeaders.map(value=>text(value).normalize("NFKC").toLowerCase().replace(/[\s._-]+/g,"")));
  const added=state.parameterImport.lastAddedParameters||[],verified=added.filter(value=>keys.has(text(value).normalize("NFKC").toLowerCase().replace(/[\s._-]+/g,"")));
  if(announce)setStatus(added.length?`Parameter tables refreshed. ${verified.length} of ${added.length} added parameters verified in Auswertung.`:"Parameter tables refreshed from the current Auswertung worksheet.",false,true);
}

function renderMergePreview() {
  const container = byId("merge-preview");
  if (!state.newLotImport) {
    container.innerHTML = '<p class="empty-state">No new-lot workbook selected.</p>';
    byId("merge-new-lots").disabled = true;
    return;
  }
  const current = state.newLotImport;
  const result = current.preview;
  const warning = result.missingHeaders.length
    ? `<p class="merge-warning">Missing headers: ${escapeHtml(result.missingHeaders.join(", "))}</p>`
    : "";
  container.innerHTML = `
    <div class="metric-grid">
      ${metric("File", current.fileName)}
      ${metric("Source sheet", current.sourceSheet)}
      ${metric("Rows to add", formatInteger(result.addedRows))}
      ${metric("New lots", formatInteger(result.lots.length))}
      ${metric("Duplicates", formatInteger(result.duplicateRows))}
      ${metric("Incomplete", formatInteger(result.incompleteRows))}
    </div>
    ${warning}
    ${result.lots.length ? `<div class="table-wrap compact-table">${renderTable([
      ["New lots"],
      ...result.lots.map((lot) => [lot])
    ])}</div>` : ""}
  `;
}

async function mergeNewLots() {
  if (!state.newLotImport) throw new Error("Choose a new-lot workbook first.");
  if (state.newLotImport.preview.missingHeaders.length) throw new Error("The new-lot workbook is missing required Auswertung headers.");
  const fileName = workbookCopyName("merged_lots");
  const saveHandle = null;
  setStatus("Merging Auswertung and rebuilding Clean_Data and Summary...");
  await yieldToBrowser();
  const XLSX = getXlsx();
  const workbook = XLSX.read(state.originalData.slice(0), {
    type: "array",
    cellDates: true,
    cellFormula: true,
    cellHTML: false,
    cellText: true,
    cellStyles: true,
    bookVBA: true,
    dense: false
  });
  const existingTable = readWorkbookSheet(workbook, "Auswertung");
  const merged = mergeAuswertungTables(existingTable, state.newLotImport.importTable);
  if (!merged.addedRows) throw new Error("No new rows remain to merge.");
  appendWorkbookRows(workbook.Sheets.Auswertung, merged.appendedRows);

  const preserved = classificationMaps(state.headers, dataRows());
  const clean = buildCleanDataFromAuswertung(merged.table, {
    classificationByLot: state.lotClassifications,
    classificationByKey: preserved.byKey
  });
  replaceWorkbookSheet(workbook, "Clean_Data", [clean.headers, ...clean.rows]);
  const summary = buildFullSummary(clean.headers, clean.rows);
  replaceWorkbookSheet(workbook, "Summary", [summary.headers, ...summary.rows]);
  writeDataLabelsToWorkbook(workbook, clean.headers, clean.rows);

  const bytes = XLSX.write(workbook, {
    type: "array",
    bookType: workbookBookType(fileName),
    bookVBA: /\.xlsm$/i.test(fileName),
    cellDates: true,
    cellStyles: true,
    compression: true
  });
  const saveMode = await saveWorkbookBytes(bytes, fileName, saveHandle);
  byId("new-lot-file").value = "";
  await parseWorkbook(bytes, fileName);
  openPanel("merge-panel");
  setStatus(
    `${formatInteger(merged.addedRows)} rows merged. Downloaded ${fileName}.`,
    false,
    true
  );
}

function replaceWorkbookSheet(workbook, name, rows) {
  const XLSX = getXlsx();
  workbook.Sheets[name] = XLSX.utils.aoa_to_sheet(rows, { cellDates: true });
  if (!workbook.SheetNames.includes(name)) workbook.SheetNames.push(name);
}

function appendWorkbookRows(sheet, rows) {
  if (!sheet || !rows.length) return;
  const XLSX = getXlsx();
  const range = sheet["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : { s: { r: 0, c: 0 }, e: { r: -1, c: 0 } };
  let lastValueRow = range.e.r;
  while (lastValueRow >= range.s.r) {
    const hasValue = Array.from({ length: range.e.c - range.s.c + 1 }, (_, offset) => range.s.c + offset)
      .some((column) => text(sheet[XLSX.utils.encode_cell({ r: lastValueRow, c: column })]?.v) !== "");
    if (hasValue) break;
    lastValueRow -= 1;
  }
  XLSX.utils.sheet_add_aoa(sheet, rows, { origin: { r: lastValueRow + 1, c: 0 }, cellDates: true });
}

async function requestWorkbookSaveHandle(fileName) {
  // Always download a verified copy. Some managed Edge/Windows environments
  // create a 0-byte destination when File System Access replacement fails.
  return null;
}

async function saveWorkbookBytes(bytes, fileName, handle) {
  const payload = workbookPayload(bytes, fileName);
  if (handle) {
    let writable;
    try {
      // Preserve the existing file until the complete replacement is ready.
      // This prevents a failed browser write from leaving a 0-byte workbook.
      writable = await handle.createWritable({ keepExistingData: true });
      await writable.write({ type: "write", position: 0, data: payload.blob });
      await writable.truncate(payload.size);
      await writable.close();
    } catch (error) {
      try { await writable?.abort(); } catch { /* Best-effort rollback. */ }
      throw new Error(`Workbook could not be written. The existing file was preserved. ${error?.message || error}`);
    }
    return "direct";
  }
  downloadBlob(fileName,payload.blob);
  return "download";
}

function preparePendingWorkbook(bytes,fileName) {
  const payload=workbookPayload(bytes,fileName);
  pendingWorkbookDownload={fileName,blob:payload.blob};
  syncPendingWorkbookSaveAction();
}

async function writeWorkbookWithoutBlocking(workbook,options) {
  if(typeof Worker!=="function")return getXlsx().write(workbook,options);
  let worker;
  try{
    worker=new Worker(new URL("../xlsx-write-worker.js?v=1",import.meta.url));
    return await new Promise((resolve,reject)=>{
      worker.addEventListener("message",event=>event.data?.error?reject(new Error(event.data.error)):resolve(event.data.buffer),{once:true});
      worker.addEventListener("error",event=>reject(new Error(event.message||"The workbook writer could not start.")),{once:true});
      worker.postMessage({workbook,options});
    });
  }catch(error){
    setStatus("Background workbook writer unavailable; finishing in this tab...");await yieldToBrowser();
    return getXlsx().write(workbook,options);
  }finally{worker?.terminate();}
}

function syncPendingWorkbookSaveAction() {
  const button=byId("workbook-save-as");
  if(button)button.disabled=!pendingWorkbookDownload;
}

async function savePendingWorkbookAs() {
  if(!pendingWorkbookDownload)throw new Error("Build the imported workbook first.");
  const {fileName,blob}=pendingWorkbookDownload;
  if(typeof window.showSaveFilePicker==="function"){
    const handle=await window.showSaveFilePicker({suggestedName:fileName,types:[{description:"Excel workbook",accept:{[workbookMime(fileName)]:[fileExtension(fileName)]}}]});
    const writable=await handle.createWritable();
    try{await writable.write(blob);await writable.close();}
    catch(error){try{await writable.abort();}catch{}throw error;}
    setStatus(`Saved ${fileName} (${formatInteger(blob.size)} bytes).`,false,true);return;
  }
  const file=new File([blob],fileName,{type:workbookMime(fileName)});
  if(navigator.share&&navigator.canShare?.({files:[file]})){
    try{await navigator.share({files:[file],title:fileName});}
    catch(error){if(error?.name==="AbortError")return;throw error;}
    setStatus(`Shared ${fileName}. On iPhone or iPad, choose Save to Files.`,false,true);return;
  }
  downloadBlob(fileName,blob);setStatus(`Downloaded ${fileName}.`,false,true);
}

function workbookPayload(bytes, fileName) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.byteLength < 4 || data[0] !== 0x50 || data[1] !== 0x4b) {
    throw new Error("Workbook generation returned an incomplete Excel file. Nothing was saved.");
  }
  try {
    const verification = getXlsx().read(data.slice(0), { type: "array", bookSheets: true });
    if (!verification?.SheetNames?.length) throw new Error("No worksheets were found.");
  } catch (error) {
    throw new Error(`Workbook validation failed before saving. Nothing was saved. ${error?.message || error}`);
  }
  const blob = new Blob([data], { type: workbookMime(fileName) });
  if (!blob.size) throw new Error("Workbook generation returned 0 bytes. Nothing was saved.");
  return { blob, size: blob.size };
}

function writableWorkbookName() {
  const name = state.workbookName || "IPW_Analysis.xlsx";
  return /\.(?:xlsx|xlsm)$/i.test(name) ? name : name.replace(/\.[^.]+$/, "") + ".xlsx";
}

function workbookCopyName(suffix) {
  const name = writableWorkbookName();
  return name.replace(/(\.(?:xlsx|xlsm))$/i, `_${suffix}$1`);
}

function workbookBookType(fileName) {
  return /\.xlsm$/i.test(fileName) ? "xlsm" : "xlsx";
}

function workbookMime(fileName) {
  return /\.xlsm$/i.test(fileName)
    ? "application/vnd.ms-excel.sheet.macroEnabled.12"
    : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
}

function fileExtension(fileName) {
  return /\.xlsm$/i.test(fileName) ? ".xlsm" : ".xlsx";
}

async function buildCleanData() {
  if (!state.originalData) throw new Error("Open a workbook first.");
  if (byId("clean-output").value === "corrected") return buildCorrectedData();
  setStatus("Reading Auswertung and building clean data...");
  await yieldToBrowser();
  const XLSX = getXlsx();
  const rawWorkbook = XLSX.read(state.originalData.slice(0), {
    type: "array",
    cellDates: true,
    cellFormula: true,
    cellHTML: false,
    cellText: true,
    dense: false,
    sheets: ["Auswertung"]
  });
  const rawTable = readWorkbookSheet(rawWorkbook, "Auswertung");
  if (!rawTable.length) throw new Error("This workbook does not contain a readable Auswertung sheet.");

  const preserved = classificationMaps(state.headers, dataRows());
  const clean = buildCleanDataFromAuswertung(rawTable, {
    classificationByLot: state.lotClassifications,
    classificationByKey: preserved.byKey
  });
  state.generatedSources.set(GENERATED_CLEAN, [clean.headers, ...clean.rows]);

  const output = clean;
  const sourceName = GENERATED_CLEAN;

  const summary = buildFullSummary(output.headers, output.rows);
  const lotIndex = headerIndex(output.headers, "Lot");
  state.lastBuild = {
    sourceName,
    rows: output.rows.length,
    lots: lotIndex >= 0 ? getLotValues(output.rows, lotIndex).length : 0,
    parameters: getRegionalParameters(output.headers).length,
    summaryRows: summary.rows.length,
    removedProbeRows: clean.removedProbeRows,
    removedVeRows: clean.removedVeRows,
    removedVeLots: clean.removedVeLots,
    corrected: false
  };
  refreshSourceSelect(sourceName);
  await selectSource(sourceName);
  openPanel("clean-panel");
  renderBuildResult();
  setStatus(
    `${sourceName} and Summary created locally. Removed ${formatInteger(clean.removedProbeRows)} Probe rows and ${formatInteger(clean.removedVeLots)} VE lots.`,
    false,
    true
  );
}

async function buildCorrectedData() {
  const sourceName = ["Clean_Data", GENERATED_CLEAN].includes(state.source) ? state.source
    : state.generatedSources.has(GENERATED_CLEAN) ? GENERATED_CLEAN : "Clean_Data";
  if (!state.generatedSources.has(sourceName) && !state.workbook?.Sheets?.[sourceName]) {
    throw new Error("An uncorrected Clean_Data source is required. Build Clean_Data first; corrected data cannot be corrected again.");
  }
  setStatus("Correcting Wicking and Wicking_Q from Clean_Data...");
  await yieldToBrowser();
  const source = sourceName === state.source
    ? { headers: [...state.headers], rows: state.rows.map(row => [...row]) }
    : prepareSource(sourceName);
  ensureClassificationColumn(source.headers, source.rows);
  applyClassificationOverrides(source.headers, source.rows);
  const previousName = state.generatedSources.has(GENERATED_CORRECTED) ? GENERATED_CORRECTED
    : state.workbook?.Sheets?.Clean_Data_Cor ? "Clean_Data_Cor" : null;
  const previous = previousName ? prepareSource(previousName) : null;
  const output = correctCleanData(source.headers, source.rows,
    requiredNumber("reference-temperature"), requiredNumber("reference-humidity"), previous);
  applyClassificationOverrides(output.headers, output.rows);
  const summary = buildFullSummary(output.headers, output.rows);
  state.generatedSources.set(GENERATED_CORRECTED, [output.headers, ...output.rows]);
  state.lastBuild = {
    sourceName: GENERATED_CORRECTED, rows: output.rows.length,
    lots: getLotValues(output.rows, headerIndex(output.headers, "Lot")).length,
    parameters: getRegionalParameters(output.headers).length, summaryRows: summary.rows.length,
    corrected: true, correction: output.correction
  };
  refreshSourceSelect(GENERATED_CORRECTED);
  await selectSource(GENERATED_CORRECTED);
  byId("reference-temperature").value = output.correction.referenceTemperature;
  byId("reference-humidity").value = output.correction.referenceHumidity;
  saveAnalysisSettings();
  openPanel("clean-panel");
  setStatus(`Clean_Data_Cor and Summary created from ${sourceName}. ${formatInteger(output.correction.correctedRows)} rows corrected; ${formatInteger(output.correction.unchangedRows)} rows unchanged.`, false, true);
}

function refreshSourceSelect(preferredValue = state.source) {
  const sources = [...state.sheets, ...state.generatedSources.keys()];
  fillSelect(byId("source-sheet"), sources, preferredValue);
  byId("source-sheet").disabled = sources.length < 2;
}

function ensureClassificationColumn(headers, rows) {
  if (headerIndex(headers, "Classification") >= 0) return;
  const nIndex = headerIndex(headers, "N");
  const insertAt = nIndex >= 0 ? nIndex : 0;
  headers.splice(insertAt, 0, "Classification");
  rows.forEach((row) => row.splice(insertAt, 0, ""));
}

function seedLotClassifications(headers, rows) {
  const maps = classificationMaps(headers, rows);
  for (const [lot, classification] of maps.byLot) {
    if (!state.lotClassifications.has(lot)) state.lotClassifications.set(lot, classification);
  }
}

function applyClassificationOverrides(headers, rows) {
  const lotIndex = headerIndex(headers, "Lot");
  const classificationIndex = headerIndex(headers, "Classification");
  if (lotIndex < 0 || classificationIndex < 0) return;
  rows.forEach((row) => {
    const lot = text(row[lotIndex]);
    if (state.classificationEdits.has(lot)) row[classificationIndex] = state.classificationEdits.get(lot);
  });
}

function applyLotClassification(selectedLot, selectedValue) {
  const lot = selectedLot ?? byId("classification-lot").value;
  if (!lot) throw new Error("Select a lot to classify.");
  const classification = (selectedValue ?? byId("classification-value").value).trim();
  state.lotClassifications.set(lot, classification);
  state.classificationEdits.set(lot, classification);
  state.classificationsUnsaved = true;
  applyClassificationOverrides(state.headers, state.rows);
  for (const table of state.generatedSources.values()) {
    applyClassificationOverrides(table[0], table.slice(1));
  }
  state.filterInitialized.classification = false;
  syncFilterSelections();
  invalidateAnalyses();
  renderFilterOptions();
  renderCurrentData();
  renderClassificationTable();
  syncClassificationInput();
  setStatus(`Classification ${classification || "cleared"} for lot ${lot}.`, false, true);
}

async function saveClassifications() {
  if (!state.originalData) throw new Error("Open a workbook first.");
  const fileName = writableWorkbookName();
  const saveHandle = await requestWorkbookSaveHandle(fileName);
  setStatus("Saving lot classifications...");
  await yieldToBrowser();
  const XLSX = getXlsx();
  const workbook = XLSX.read(state.originalData.slice(0), {
    type: "array", cellDates: true, cellFormula: true, cellStyles: true, bookVBA: true, dense: false
  });
  for (const [source, name] of [[GENERATED_CLEAN, "Clean_Data"], [GENERATED_CORRECTED, "Clean_Data_Cor"]]) {
    const table = state.generatedSources.get(source);
    if (!table) continue;
    replaceWorkbookSheet(workbook, name, table);
    if (name === "Clean_Data") {
      const summary = buildFullSummary(table[0], table.slice(1));
      replaceWorkbookSheet(workbook, "Summary", [summary.headers, ...summary.rows]);
    }
  }
  const savedEdits = new Map(state.classificationEdits);
  updateWorkbookClassifications(workbook, savedEdits, XLSX);
  const bytes = XLSX.write(workbook, {
    type: "array", bookType: workbookBookType(fileName), bookVBA: /\.xlsm$/i.test(fileName),
    cellDates: true, cellStyles: true, compression: true
  });
  const mode = await saveWorkbookBytes(bytes, fileName, saveHandle);
  state.originalData = bytes.slice(0);
  state.classificationsUnsaved = [...state.classificationEdits].some(([lot, value]) => savedEdits.get(lot) !== value);
  renderClassificationTable();
  setStatus(mode === "direct" ? "Classifications saved in your workbook." : "Save the updated workbook in Files and reopen that copy next time.", false, true);
}

function syncClassificationInput() {
  const lot = byId("classification-lot").value;
  if (!lot) {
    byId("classification-value").value = "";
    return;
  }
  const classificationIndex = headerIndex(state.headers, "Classification");
  const lotIndex = headerIndex(state.headers, "Lot");
  const sourceValue = state.rows.find((row) => text(row[lotIndex]) === lot)?.[classificationIndex];
  byId("classification-value").value = state.lotClassifications.has(lot)
    ? state.lotClassifications.get(lot)
    : text(sourceValue);
}

function syncCorrectionInputs() {
  const enabled = byId("clean-output").value === "corrected" && !byId("clean-output").disabled;
  byId("reference-temperature").disabled = !enabled;
  byId("reference-humidity").disabled = !enabled;
  byId("build-clean-data").textContent = byId("clean-output").value === "corrected" ? "Create Corrected Data and Summary" : "Build Data and Summary";
}

function renderLabelParameterChoices() {
  const container = byId("label-parameters");
  container.replaceChildren();
  for (const parameter of state.parameters) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    const caption = document.createElement("span");
    input.type = "checkbox";
    input.value = parameter;
    input.disabled = !state.headers.length;
    caption.textContent = parameter;
    label.append(input, caption);
    container.append(label);
  }
}

function syncLabelBatches() {
  if (!state.headers.length) return;
  const lotColumn = headerIndex(state.headers, "Lot");
  const batchColumn = headerIndex(state.headers, "N");
  const lot = byId("label-lot").value;
  const batches = new Set();
  for (const row of dataRows()) {
    if (sameDataValue(row[lotColumn], lot) && text(row[batchColumn])) batches.add(text(row[batchColumn]));
  }
  const values = [...batches].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const previous = byId("label-batch").value;
  fillSelect(byId("label-batch"), values, values.includes(previous) ? previous : values[0]);
  byId("label-batch").disabled = !values.length;
  updateLabelActionState();
}

function syncMasterRollControls() {
  const machine = byId("label-machine").value;
  const widthSelect = byId("label-roll-width");
  const rollInput = byId("label-roll-number");
  const automatic = Boolean(machine);
  if (!automatic) {
    widthSelect.replaceChildren();
    widthSelect.disabled = true;
    rollInput.disabled = true;
    byId("label-zone").disabled = !state.headers.length;
    byId("master-roll-result").hidden = true;
    updateLabelActionState();
    renderLabelSelectionPreview();
    return;
  }
  const widths = getMasterRollWidths(machine).map(String);
  const previous = widthSelect.value;
  fillSelect(widthSelect, widths, widths.includes(previous) ? previous : widths[0]);
  widthSelect.disabled = false;
  rollInput.disabled = false;
  byId("label-zone").disabled = true;
  updateMasterRollZone();
}

function currentMasterRollMapping() {
  const machine = byId("label-machine").value;
  if (!machine) {
    return { automatic: false, valid: true, zone: Number(byId("label-zone").value), result: "" };
  }
  const width = byId("label-roll-width").value;
  const roll = byId("label-roll-number").value.trim();
  const result = roll ? getMasterRollZone(machine, width, roll) : "";
  const match = result.match(/^Zone ([1-6])$/);
  return {
    automatic: true,
    valid: Boolean(match),
    machine,
    width,
    roll,
    zone: match ? Number(match[1]) : null,
    result
  };
}

function updateMasterRollZone() {
  const mapping = currentMasterRollMapping();
  const output = byId("master-roll-result");
  if (!mapping.automatic || !mapping.roll) {
    output.hidden = true;
    updateLabelActionState();
    return;
  }
  output.hidden = false;
  output.classList.toggle("is-error", !mapping.valid);
  if (!mapping.valid) {
    output.textContent = mapping.result === "Invalid Width"
      ? "This roll width is not available for the selected machine."
      : "This roll number is outside the valid range for the selected machine and width.";
    updateLabelActionState();
    return;
  }
  const previousZone = Number(byId("label-zone").value);
  byId("label-zone").value = String(mapping.zone);
  output.textContent = `Machine ${mapping.machine}, width ${mapping.width}, roll ${mapping.roll}: Zone ${mapping.zone}.`;
  updateLabelActionState();
  if (mapping.zone !== previousZone) syncLabelEditor();
  else renderLabelSelectionPreview();
}

function updateLabelActionState() {
  const mapping = currentMasterRollMapping();
  const ready = Boolean(state.headers.length && byId("label-batch").value && mapping.valid);
  byId("save-data-label").disabled = !ready;
  byId("remove-data-label").disabled = !ready || !selectedDataLabel();
}

function syncLabelEditor() {
  if (!state.headers.length) return;
  const existing = selectedDataLabel();
  const selected = new Set(existing?.parameters || []);
  byId("label-parameters").querySelectorAll("input").forEach((input) => {
    input.checked = selected.has(input.value);
  });
  byId("label-text").value = existing?.label || "";
  byId("label-comment").value = existing?.comment || "";
  byId("label-notes").value = existing?.notes || "";
  updateLabelActionState();
  renderLabelSelectionPreview();
}

function selectedDataLabel() {
  return findDataLabel(
    state.dataLabels,
    byId("label-lot").value,
    byId("label-batch").value,
    Number(byId("label-zone").value)
  );
}

function selectedLabelParameters() {
  return [...byId("label-parameters").querySelectorAll("input:checked")].map((input) => input.value);
}

function renderLabelSelectionPreview() {
  const container = byId("label-selection-preview");
  if (!state.headers.length || !byId("label-batch").value) {
    container.innerHTML = '<p class="empty-state">No MR selected.</p>';
    return;
  }
  const lot = byId("label-lot").value;
  const batch = byId("label-batch").value;
  const zone = Number(byId("label-zone").value);
  const lotColumn = headerIndex(state.headers, "Lot");
  const batchColumn = headerIndex(state.headers, "N");
  const row = dataRows().find((item) => sameDataValue(item[lotColumn], lot) && sameDataValue(item[batchColumn], batch));
  const parameters = selectedLabelParameters();
  const mapping = currentMasterRollMapping();
  const values = parameters.map((parameter) => {
    const column = zoneColumns(state.headers, parameter)?.[zone - 1] ?? -1;
    return [parameter, column >= 0 ? row?.[column] : ""];
  });
  container.innerHTML = `
    <div class="metric-grid">
      ${metric("Lot", lot)}
      ${metric("MR N", batch)}
      ${metric("Zone", zone)}
      ${metric("Saved", selectedDataLabel() ? "Yes" : "No")}
      ${mapping.automatic ? metric("Master roll", `${mapping.machine} / ${mapping.width} / ${mapping.roll || "-"}`) : ""}
    </div>
    ${values.length ? `<div class="table-wrap compact-table">${renderTable([
      ["Parameter", `Zone ${zone} value`],
      ...values
    ])}</div>` : ""}
  `;
}

function renderDataLabelsTable() {
  const container = byId("data-labels-table");
  if (!state.dataLabels.length) {
    container.innerHTML = '<p class="empty-state">No saved labels.</p>';
    return;
  }
  if (document.getElementById("complaint-label-import")) { renderLabelTableView(container,state.dataLabels.map(item=>{
    const matches=dataRows().filter(row=>sameDataValue(row[headerIndex(state.headers,"Lot")],item.lot) && sameDataValue(row[headerIndex(state.headers,"N")],item.batch));
    const values=Object.fromEntries(item.parameters.map(parameter=>{
      const column=zoneColumns(state.headers,parameter)?.[item.zone-1] ?? -1;
      return [parameter,matches.length===1 && column>=0 ? matches[0][column] : item.values?.[parameter]];
    }));
    return {...item,values};
  })); return; }
  container.innerHTML = renderTable([
    ["Lot", "MR N", "Zone", "Complaint reason / Label", "Parameters", "Values", "Comment", "Notes", "Updated"],
    ...state.dataLabels.map((item) => [
      item.lot,
      item.batch,
      `Zone ${item.zone}`,
      item.label,
      item.parameters.join(", "),
      item.valuesText,
      item.comment,
      item.notes,
      formatDateTime(item.updated)
    ])
  ]);
}

let lastComplaintImport = null;
let complaintMachineTable=null;
function complaintMachines() {
  if (complaintMachineTable?.bytes===state.originalData) return complaintMachineTable.rows;
  let rows=[];
  try {rows=readAuswertungTable(state.originalData);} catch { /* Clean-only workbooks require machine confirmation. */ }
  complaintMachineTable={bytes:state.originalData,rows}; return rows;
}
function refreshProblemLabels() {
  renderDataLabelsTable(); renderPreviewTable(); syncLabelEditor();
}
function applyComplaintLabels(labels) {
  if (!state.workbook) throw new Error("Open an IPW workbook first.");
  const previous=state.dataLabels;
  const merged=mergeProblemLabels(previous,labels);
  if (merged.added) {
    state.dataLabels=merged.labels;
    lastComplaintImport={previous,applied:state.dataLabels};
    refreshProblemLabels();
  }
  return merged.added;
}
function undoComplaintLabels() {
  if (!lastComplaintImport || state.dataLabels!==lastComplaintImport.applied) throw new Error("No unchanged import batch is available to undo.");
  state.dataLabels=lastComplaintImport.previous; lastComplaintImport=null; refreshProblemLabels();
}
async function exportComplaintResults(review,retainChecks=[]) {
  const XLSX=getXlsx();
  if(!window.ExcelJS) throw new Error("Excel export library is unavailable. Reload the app and try again.");
  const {buildComplaintWorkbook}=await import('../workspace2/complaint-export.js?v=1');
  const workbook=buildComplaintWorkbook(window.ExcelJS,byId("active-workbook") ? libraryProblemValues(review) : problemValuesTable(review,{headers:state.headers,rows:dataRows(),rawMachineTable:complaintMachines(),source:state.source,locate:(row)=>({row:state.sourceLocations.get(row)?.row}),isError:(row,column)=>{const address=state.sourceLocations.get(row),c=state.sourceColumns[column];return Boolean(address && c!==null && c!==undefined && state.workbook?.Sheets[state.source]?.[XLSX.utils.encode_cell({r:address.row-1,c})]?.t==='e');}}),[
    ["Source file","Complaint","Lot","Product","MR","FR","Problem","Result","Reviewed","Source workbook","Source sheet"],
    ...review.map(item=>[item.sourceFile,item.complaintNo,item.lot,item.materialNo,item.masterRoll,item.finalRoll,item.problem,item.result,item.reviewed ? "Yes" : "No",item.sourceWorkbook || state.workbookName,item.sourceSheet || state.source])
  ],[["Source file","Complaint","Lot","MR","Report retain Zones","Marked Zones","Result","Evidence"],...retainChecks.map(item=>[item.sourceFile,item.complaintNo,item.lot,item.masterRoll,item.zones.join('/'),item.markedZones.join('/'),item.result,item.evidence])]);
  const bytes=await workbook.xlsx.writeBuffer();
  downloadBlob("IPW_Complaint_Label_Results.xlsx",new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
}

async function saveComplaintLabels() {
  try {const mode=await saveLabelsToCurrentWorkbook({downloadCopy:true}); setStatus('Labeled IPW copy downloaded. The source file was not replaced.',false,true); return mode;}
  catch(error) {setStatus(error.message,true); throw error;}
}

async function saveDataLabel() {
  const mapping = currentMasterRollMapping();
  if (mapping.automatic && !mapping.valid) {
    throw new Error("Enter a valid master roll number before saving the label.");
  }
  const previous = state.dataLabels;
  const label = buildDataLabel(state.headers, dataRows(), {
    lot: byId("label-lot").value,
    batch: byId("label-batch").value,
    zone: byId("label-zone").value,
    parameters: selectedLabelParameters(),
    label: byId("label-text").value,
    comment: byId("label-comment").value,
    notes: byId("label-notes").value
  });
  state.dataLabels = upsertDataLabel(state.dataLabels, label);
  try {
    const saveMode = await saveLabelsToCurrentWorkbook();
    renderDataLabelsTable();
    renderPreviewTable();
    syncLabelEditor();
    setStatus(
      `Label saved in ${writableWorkbookName()}. ${saveMode === "direct" ? "Workbook replaced." : "Confirm Replace in Files."}`,
      false,
      true
    );
  } catch (error) {
    state.dataLabels = previous;
    syncLabelEditor();
    renderDataLabelsTable();
    throw error;
  }
}

async function removeSelectedDataLabel() {
  const existing = selectedDataLabel();
  if (!existing) throw new Error("No saved label matches that Lot, MR N, and Zone.");
  const previous = state.dataLabels;
  state.dataLabels = removeDataLabel(state.dataLabels, existing.lot, existing.batch, existing.zone);
  try {
    const saveMode = await saveLabelsToCurrentWorkbook();
    renderDataLabelsTable();
    renderPreviewTable();
    syncLabelEditor();
    setStatus(
      `Label removed from ${writableWorkbookName()}. ${saveMode === "direct" ? "Workbook replaced." : "Confirm Replace in Files."}`,
      false,
      true
    );
  } catch (error) {
    state.dataLabels = previous;
    syncLabelEditor();
    renderDataLabelsTable();
    throw error;
  }
}

async function saveLabelsToCurrentWorkbook(options = {}) {
  const fileName = options.downloadCopy ? writableWorkbookName().replace(/(\.[^.]+)$/, '_complaint_labels$1') : writableWorkbookName();
  const saveHandle = options.downloadCopy ? null : await requestWorkbookSaveHandle(fileName);
  setStatus("Saving labels and highlighted values...");
  await yieldToBrowser();
  const XLSX = getXlsx();
  const workbook = XLSX.read(state.originalData.slice(0), {
    type: "array",
    cellDates: true,
    cellFormula: true,
    cellHTML: false,
    cellText: true,
    cellStyles: true,
    bookVBA: true,
    dense: false
  });
  if (!workbook.Sheets.Clean_Data) {
    const generated = state.generatedSources.get(GENERATED_CLEAN);
    if (generated) {
      replaceWorkbookSheet(workbook, "Clean_Data", generated);
      const summary = buildFullSummary(generated[0], generated.slice(1));
      replaceWorkbookSheet(workbook, "Summary", [summary.headers, ...summary.rows]);
    }
  }
  writeDataLabelsToWorkbook(workbook, state.headers, dataRows());
  const bytes = XLSX.write(workbook, {
    type: "array",
    bookType: workbookBookType(fileName),
    bookVBA: /\.xlsm$/i.test(fileName),
    cellDates: true,
    cellStyles: true,
    compression: true
  });
  let saveMode;
  if(options.downloadCopy) {downloadBlob(fileName,new Blob([bytes],{type:workbookMime(fileName)})); saveMode='download';}
  else saveMode = await saveWorkbookBytes(bytes, fileName, saveHandle);
  state.originalData = bytes.slice(0);
  return saveMode;
}

function writeDataLabelsToWorkbook(workbook, fallbackHeaders, fallbackRows) {
  const cleanTable = readWorkbookSheet(workbook, "Clean_Data");
  const cleanHeader = findZonedHeaderRow(cleanTable);
  const headers = cleanHeader?.headers || fallbackHeaders;
  const rows = cleanHeader
    ? normalizeRows(cleanTable.slice(cleanHeader.index + 1), headers.length).filter((row) => isDataRow(headers, row))
    : fallbackRows;
  replaceWorkbookSheet(workbook, "Data_Labels", buildDataLabelsTable(state.dataLabels));
  replaceWorkbookSheet(workbook, "Data_Label_Values", buildDataLabelValuesTable(headers, rows, state.dataLabels));
  styleDataLabelsInSheet(workbook, "Clean_Data");
  styleDataLabelsInSheet(workbook, "Clean_Data_Cor");
}

function styleDataLabelsInSheet(workbook, sheetName) {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) return;
  clearAppCellComments(sheet);
  if (!state.dataLabels.length) return;
  const table = readWorkbookSheet(workbook, sheetName);
  const headerRow = findZonedHeaderRow(table);
  if (!headerRow) return;
  const headers = headerRow.headers;
  const rows = normalizeRows(table.slice(headerRow.index + 1), headers.length);
  for (const item of state.dataLabels) {
    for (const coordinate of dataLabelCellCoordinates(headers, rows, [item])) {
      styleWorkbookCell(sheet, headerRow.index + 1 + coordinate.row, coordinate.column, item);
    }
  }
}

function clearAppCellComments(sheet) {
  for (const [address, cell] of Object.entries(sheet)) {
    if (address.startsWith("!") || !cell?.c) continue;
    cell.c = cell.c.filter((comment) => comment.a !== "IPW Analysis");
    if (!cell.c.length) delete cell.c;
  }
}

function styleWorkbookCell(sheet, row, column, item) {
  if (row < 0 || column < 0) return;
  const XLSX = getXlsx();
  const address = XLSX.utils.encode_cell({ r: row, c: column });
  const cell = sheet[address];
  if (!cell) return;
  cell.s = {
    ...(cell.s || {}),
    fill: { patternType: "solid", fgColor: { rgb: "FFFF6666" } },
    font: { ...(cell.s?.font || {}), bold: true }
  };
  const details = [
    "[IPW LABEL]",
    `Lot: ${text(item.lot)}`,
    `MR N: ${text(item.batch)}`,
    `Zone: ${item.zone}`,
    `Parameters: ${item.parameters.join(", ")}`,
    ...(item.label ? [`Label: ${item.label}`] : []),
    ...(item.comment ? [`Comment: ${item.comment}`] : []),
    ...(item.notes ? [`Notes: ${item.notes}`] : []),
    ...(item.updated ? [`Updated: ${formatDateTime(item.updated)}`] : [])
  ].join("\n");
  const existing = cell.c?.find((comment) => comment.a === "IPW Analysis");
  if (existing) existing.t += `\n\n${details}`;
  else cell.c = [...(cell.c || []), { a: "IPW Analysis", t: details }];
}

function sameDataValue(first, second) {
  if (isNumeric(first) && isNumeric(second)) return number(first) === number(second);
  return text(first).toUpperCase() === text(second).toUpperCase();
}

function populateWorkbookControls() {
  const parameter = state.parameters[0];
  const secondParameter = state.parameters[1] || state.parameters[0];
  fillSelect(byId("type-filter"), [ALL, ...state.types], ALL, (value) => value === ALL ? "All types" : value);
  fillSelect(byId("classification-lot"), state.lots, byId("classification-lot").value || state.lots[0]);
  fillSelect(byId("label-lot"), state.lots, byId("label-lot").value || state.lots[0]);
  [
    "summary-parameter",
    "mean-group-parameter",
    "generated-summary-parameter",
    "gaussian-parameter",
    "trend-parameter",
    "zone-profile-parameter-a",
    "zone-profile-parameter-b",
    "correlation-y",
    "correlation-x",
    "export-parameter"
  ].forEach((id) => fillSelect(byId(id), state.parameters, byId(id).value || parameter));
  fillSelect(byId("trend-parameter"), state.trendParameters, byId("trend-parameter").value || state.trendParameters[0]);
  fillSelect(byId("assessment-parameter"), ["All parameters", ...state.v90Parameters], byId("assessment-parameter").value || "All parameters");
  fillSelect(byId("period-parameter"), ["All parameters", ...state.v90Parameters], byId("period-parameter").value || "All parameters");
  syncPeriodLots();
  fillSelect(byId("release-lot"), state.lots, byId("release-lot").value || state.lots[0]);
  fillSelect(byId('gaussian-lot'),state.lots,byId('gaussian-lot').value || state.lots[0]);
  fillSelect(byId('gaussian-compare-lot'),state.lots,byId('gaussian-compare-lot').value || state.lots[0]);
  byId("generated-summary-parameter").disabled = !state.lastBuild;
  if (byId("correlation-x").options.length > 1) byId("correlation-x").value = secondParameter;
  if (byId("zone-profile-parameter-b").options.length > 1 && byId("zone-profile-parameter-b").value === byId("zone-profile-parameter-a").value) byId("zone-profile-parameter-b").value = secondParameter;
  enableControls([
    "correlation-analysis", "correlation-band-method", "correlation-band-axis", "correlation-band-width", "correlation-band-min-lots", "correlation-method", "correlation-compare", "correlation-min-n", "correlation-coverage", "correlation-min-regions", "correlation-expected-regions",
    "filter-mode",
    "classification-keyword",
    "limit-lot-period",
    "type-filter",
    "clean-output",
    "reference-temperature",
    "reference-humidity",
    "build-clean-data",
    "new-lot-file",
    "parameter-import-file",
    "classification-lot",
    "classification-value",
    "apply-classification",
    "label-lot",
    "label-batch",
    "label-machine",
    "label-roll-width",
    "label-roll-number",
    "label-zone",
    "label-text",
    "label-comment",
    "label-notes",
    "save-data-label",
    "summary-parameter",
    "mean-group-parameter",
    "summary-mean-cutoffs",
    "apply-summary-mean-groups",
    "clear-summary-mean-groups",
    "gaussian-data-scope",
    "gaussian-compare-data-scope",
    "gaussian-compare2-data-scope",
    "gaussian-worksheet",
    "gaussian-compare-worksheet",
    "gaussian-lot",
    "gaussian-compare-lot",
    "gaussian-compare2-lot",
    "gaussian-parameter",
    "gaussian-compare-parameter",
    "gaussian-method",
    "gaussian-bin-width",
    "gaussian-start",
    "gaussian-end",
    "gaussian-compare-bin-width",
    "gaussian-compare-start",
    "gaussian-compare-end",
    "gaussian-initial-means",
    "gaussian-compare-initial-means",
    "gaussian-compare2-initial-means",
    "gaussian-extreme-sigma",
    "gaussian-extreme-side",
    "gaussian-visible-rows",
    "gaussian-zone-distributions",
    "gaussian-full-range",
    "recommend-gaussian",
    "run-gaussian",
    "trend-data-scope",
    "trend-parameter",
    "trend-start",
    "trend-end",
    "trend-window",
    "run-trend",
    "period-data-scope",
    "period-mode",
    "period-parameter",
    "period-plot",
    "period-lot",
    "period-lot-b",
    "period-a-start",
    "period-a-end",
    "period-b-start",
    "period-b-end",
    "period-c-start",
    "period-c-end",
    "run-period",
    "release-lot",
    "release-reference",
    "release-monitor",
    "release-not-ok",
    "run-release",
    "zone-profile-data-scope",
    "zone-profile-lot",
    "zone-profile-parameter-a",
    "zone-profile-parameter-b",
    "run-zone-profile",
    "assessment-parameter",
    "assessment-lot",
    "assessment-compare-lot",
    "assessment-reference",
    "assessment-reference-lot",
    "assessment-granularity",
    "assessment-monitor",
    "assessment-outlier",
    "assessment-mu",
    "assessment-sigma",
    "run-assessment",
    "zm-layout",
    "zm-custom-machine",
    "zm-custom-roll-width",
    "zm-mark-label",
    "zm-coordinates",
    "zm-preset-name",
    "zm-coordinate-preset",
    "save-zm-coordinate-preset",
    "correlation-data-scope",
    "correlation-lot",
    "correlation-compare-lot",
    "correlation-y",
    "correlation-x",
    "correlation-scope",
    "correlation-outliers",
    "correlation-removal",
    "run-correlation",
    "export-parameter",
    "download-summary",
    "download-origin",
    "download-workbook"
  ]);
  byId("trend-parameter").disabled = !state.trendParameters.length;
  byId("run-trend").disabled = !state.trendParameters.length;
  byId("period-parameter").disabled = !state.v90Parameters.length;
  byId("run-period").disabled = !state.v90Parameters.length;
  byId("release-lot").disabled = !state.lots.length;
  byId("run-release").disabled = !state.lots.length;
  byId("run-zone-profile").disabled = state.parameters.length < 2;
  byId("assessment-parameter").disabled = !state.v90Parameters.length;
  byId("save-period-plot").disabled = !state.lastPeriod;
  byId("download-release").disabled = !state.lastRelease;
  byId("show-zm-plan").disabled = !state.lastAssessment || state.lastAssessment.parameter === "All parameters";
  byId("save-gaussian-snapshot").disabled = !state.lastGaussian;
  byId("export-gaussian-extremes").disabled = !state.lastGaussian;
  syncGaussianWorksheetChoices();
  syncGaussianMethod();
  syncGaussianZoneChoices();
  syncZoneChoices("export-zones", byId("export-parameter").value);
  syncCorrelationZones();
  syncCorrelationRemovalInput();
  syncStructuredCorrelationControls();
  syncCorrelationSourceChoices();
  syncCorrelationComparisonControls();
  syncZoneProfileSourceChoices();
  syncZoneProfileLots();
  byId("run-gaussian").disabled = !state.parameters.length;
  byId("recommend-gaussian").disabled = !state.parameters.length;
  byId("run-trend").disabled = !state.trendParameters.length;
  syncCorrectionInputs();
  syncPeriodMode();
  syncClassificationInput();
  syncFilterSelections();
  renderFilterOptions();
  syncAssessmentLots();
  syncAssessmentCompareLots();
  syncAssessmentReferenceMode();
  renderLabelParameterChoices();
  syncLabelBatches();
  syncMasterRollControls();
  syncCustomZmControls();
  syncLabelEditor();
  renderDataLabelsTable();
  renderZmCoordinatePresets();
}

function renderCurrentData() {
  if (!state.headers.length) return;
  syncLotRangeControls();
  syncAssessmentLots();
  renderMeanGroups();
  renderSummaryTable();
  renderDataMetrics();
  refreshPeriodLotChoices();
  lab.refresh();
  renderPreviewTable();
  renderClassificationTable();
  renderMergePreview();
  renderDataLabelsTable();
  renderLabelSelectionPreview();
  renderBuildResult();
  renderGeneratedSummaryTable();
  clearResult("gaussian-result");
  clearResult("gaussian-extremes");
  clearResult("trend-result");
  clearResult('zone-profile-result');
  clearResult("period-result");
  clearResult("correlation-result");
  clearResult("assessment-result");
  clearResult("zm-plan-result");
  clearResult("release-result");
  renderExportNote();
  renderGaussianSnapshots();
  if (document.querySelector('.complaint-context')) {
    window.dispatchEvent(new CustomEvent('ipw-investigation-dataset', { detail: {
      workbook: state.workbookName, source: state.source,
      applyComplaintLabels, matchLibraryComplaints:byId('active-workbook') ? matchLibraryComplaints : null, undoComplaintLabels:byId('active-workbook') ? undoLibraryComplaints : undoComplaintLabels, saveComplaintLabels, exportComplaintResults, getComplaintLabels:()=>byId('active-workbook') ? [...workbookLibrary].flatMap(([id,entry])=>id===activeWorkbookId ? state.dataLabels : entry.saved?.state.dataLabels || []) : state.dataLabels,
      lots: state.lots.map(String), parameters: [...state.parameters],
      headers: state.headers, rows: dataRows(), rawMachineTable: complaintMachines(),
      locate: (row, column) => {
        const address = state.sourceLocations.get(row);
        const sourceColumn = state.sourceColumns[column];
        return { row: address?.row ?? null, cell: address && sourceColumn !== null && sourceColumn !== undefined ? getXlsx().utils.encode_cell({ r: address.row - 1, c: sourceColumn }) : '' };
      },
      isError: (row, column) => {
        const address = state.sourceLocations.get(row), c = state.sourceColumns[column];
        if (!address || c === null || c === undefined) return false;
        return state.workbook?.Sheets[state.source]?.[getXlsx().utils.encode_cell({ r: address.row - 1, c })]?.t === 'e';
      }
    } }));
  }
  syncGaussianSourceChoices();
  syncCorrelationSourceChoices();
  syncCorrelationComparisonControls();
  applyCombinedControlState();
}

function invalidateAnalyses() {
  invalidateGaussian();
  invalidateTrend();
  invalidatePeriod();
  invalidateCorrelation();
  invalidateZoneProfile();
  invalidateAssessment();
  invalidateRelease();
}

function invalidateZoneProfile() {
  state.lastZoneProfile=null;
  clearResult('zone-profile-result');
}

function invalidateCorrelation() {
  state.lastCorrelation = null;
  state.lastStructuredCorrelation = null;
  clearResult("correlation-result");
}

function invalidateGaussian() {
  state.lastGaussian = null;
  byId("save-gaussian-snapshot").disabled = true;
  byId("export-gaussian-extremes").disabled = true;
  clearResult("gaussian-result");
  clearResult("gaussian-extremes");
}

function invalidateTrend() {
  state.lastTrend = null;
  clearResult("trend-result");
}

function invalidatePeriod() {
  state.lastPeriod = null;
  byId("save-period-plot").disabled = true;
  clearResult("period-result");
}

function invalidateRelease() {
  state.lastRelease = null;
  byId("download-release").disabled = true;
  clearResult("release-result");
}

function invalidateAssessment() {
  byId("equal-lot-dialog").close();
  state.lastAssessment = null;
  byId("show-zm-plan").disabled = true;
  clearResult("assessment-result");
  invalidateZmPlan();
}

function invalidateZmPlan() {
  state.lastZmPlan = null;
  byId("zm-label-measurement").disabled = true;
  byId("zm-label-roll").disabled = true;
  byId("apply-zm-label").disabled = true;
  byId("remove-zm-label").disabled = true;
  byId("save-zm-plan-png").disabled = true;
  clearResult("zm-plan-result");
}

function handleFilterOptionChange(event) {
  if (!event.target.matches('input[type="checkbox"]')) return;
  const mode = byId("filter-mode").value;
  if (mode !== "lots" && mode !== "classification") return;
  if (mode === "lots") state.summaryMeanSelectedGroups.clear();
  const selection = state.filterSelections[mode];
  if (event.target.checked) selection.add(event.target.value);
  else selection.delete(event.target.value);
  state.filterInitialized[mode] = true;
  invalidateAnalyses();
  renderCurrentData();
}

function setAllFilterOptions(checked) {
  const mode = byId("filter-mode").value;
  if (mode !== "lots" && mode !== "classification") return;
  if (mode === "lots") state.summaryMeanSelectedGroups.clear();
  state.filterSelections[mode] = checked ? new Set(mode === "lots" ? eligibleLots() : filterValues(mode)) : new Set();
  state.filterInitialized[mode] = true;
  renderFilterOptions();
  invalidateAnalyses();
  renderCurrentData();
}

function syncFilterSelections() {
  for (const mode of ["lots", "classification"]) {
    const available = filterValues(mode);
    if (!state.filterInitialized[mode]) {
      state.filterSelections[mode] = new Set(available);
      state.filterInitialized[mode] = true;
      continue;
    }
    state.filterSelections[mode] = new Set(
      [...state.filterSelections[mode]].filter((value) => available.includes(value))
    );
  }
}

function filterValues(mode) {
  if (mode === "lots") return [...state.lots];
  if (mode !== "classification") return [];
  const classificationIndex = headerIndex(state.headers, "Classification");
  if (classificationIndex < 0) return [UNCLASSIFIED];
  const values = new Set();
  let hasUnclassified = false;
  for (const row of dataRows()) {
    const value = text(row[classificationIndex]);
    if (value) values.add(value);
    else hasUnclassified = true;
  }
  return [
    ...(hasUnclassified ? [UNCLASSIFIED] : []),
    ...[...values].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  ];
}

function renderFilterOptions() {
  const mode = byId("filter-mode").value;
  byId("classification-keyword-panel").hidden = mode !== "classification-keyword";
  const panel = byId("filter-options-panel");
  const container = byId("filter-options");
  if (mode !== "lots" && mode !== "classification") {
    panel.hidden = true;
    container.replaceChildren();
    return;
  }
  syncFilterSelections();
  panel.hidden = false;
  byId("filter-options-title").textContent = mode === "lots" ? "Lots" : "Classifications";
  container.replaceChildren();
  for (const value of mode === "lots" ? eligibleLots() : filterValues(mode)) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    const caption = document.createElement("span");
    input.type = "checkbox";
    input.value = value;
    input.checked = state.filterSelections[mode].has(value);
    caption.textContent = value === UNCLASSIFIED ? "Unclassified" : value;
    label.append(input, caption);
    container.append(label);
  }
}

function renderClassificationTable() {
  byId("save-classifications").disabled = !state.originalData || !state.lots.length;
  byId("classification-save-status").textContent = state.classificationsUnsaved ? "Unsaved workbook changes" : "No pending classification changes";
  if (!state.lots.length) {
    byId("classification-count").textContent = "0 lots";
    byId("classification-table").innerHTML = '<p class="empty-state">No lots.</p>';
    return;
  }
  const lotIndex = headerIndex(state.headers, "Lot");
  const classificationIndex = headerIndex(state.headers, "Classification");
  const valuesByLot = new Map();
  for (const row of state.rows) {
    const lot = text(row[lotIndex]);
    if (!valuesByLot.has(lot)) valuesByLot.set(lot, new Set());
    valuesByLot.get(lot).add(text(row[classificationIndex]));
  }
  const query = byId("classification-search").value.trim().toLowerCase();
  const rows = state.lots.flatMap((lot) => {
    const values = [...(valuesByLot.get(lot) || [])];
    const mixed = values.length > 1;
    const classification = mixed ? "" : (values[0] || "");
    if (query && !`${lot} ${values.join(" ")}`.toLowerCase().includes(query)) return [];
    return [`<tr><th scope="row">${escapeHtml(lot)}</th><td><input data-lot="${escapeHtml(lot)}" aria-label="Classification for lot ${escapeHtml(lot)}" value="${escapeHtml(classification)}" placeholder="${mixed ? "Mixed classifications" : "Unclassified"}">${mixed ? `<small>${escapeHtml(values.map(v => v || "Unclassified").join("; "))}</small>` : ""}</td></tr>`];
  });
  byId("classification-count").textContent = `${rows.length} of ${state.lots.length} lots`;
  byId("classification-table").innerHTML = `<table class="classification-list"><thead><tr><th>Lot</th><th>Classification</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

function renderBuildResult() {
  if (!state.lastBuild) {
    byId("build-result").innerHTML = '<p class="empty-state">No generated data.</p>';
    return;
  }
  const result = state.lastBuild;
  byId("build-result").innerHTML = `
    <div class="metric-grid">
      ${metric("Rows", formatInteger(result.rows))}
      ${metric("Lots", formatInteger(result.lots))}
      ${metric("Parameters", formatInteger(result.parameters))}
      ${metric("Summary lots", formatInteger(result.summaryRows))}
      ${result.correction ? `
        ${metric("Rows corrected", formatInteger(result.correction.correctedRows))}
        ${metric("Rows unchanged", formatInteger(result.correction.unchangedRows))}
        ${metric("Reference temperature (C)", formatNumber(result.correction.referenceTemperature))}
        ${metric("Reference humidity (%)", formatNumber(result.correction.referenceHumidity))}
        ${metric("Missing Temp. / Humidity", formatInteger(result.correction.missingEnvironmentRows))}
        ${metric("Invalid correction factor", formatInteger(result.correction.invalidFactorRows))}
      ` : `${metric("Probe rows removed", formatInteger(result.removedProbeRows))}
      ${metric("VE lots removed", formatInteger(result.removedVeLots))}`}
    </div>
  `;
}

function renderGeneratedSummaryTable() {
  const container = byId("generated-summary-table");
  const source = state.lastBuild ? state.generatedSources.get(state.lastBuild.sourceName) : null;
  if (!source) {
    byId("generated-summary-parameter").disabled = true;
    container.innerHTML = '<p class="empty-state">No generated summary.</p>';
    return;
  }
  const headers = source[0];
  const rows = source.slice(1).filter((row) => isDataRow(headers, row));
  const parameters = getRegionalParameters(headers);
  const select = byId("generated-summary-parameter");
  if (!parameters.includes(select.value)) fillSelect(select, parameters, parameters[0]);
  select.disabled = false;
  container.innerHTML = renderTable(
    buildParameterSummaryRows(headers, rows, select.value || parameters[0]),
    { empty: "No generated summary rows." }
  );
}

function renderDataMetrics() {
  const period = lotPeriodSelection();
  const rows = period.rows;
  const lotColumn = headerIndex(state.headers, "Lot");
  const lotCount = lotColumn >= 0 ? new Set(rows.map((row) => text(row[lotColumn])).filter(Boolean)).size : 0;
  byId("classification-keyword-count").textContent = `${formatInteger(lotCount)} matching lots, ${formatInteger(rows.length)} rows`;
  byId("lot-period-status").textContent = period.error || (byId("limit-lot-period").checked
    ? `${formatInteger(lotCount)} matching lots, ${formatInteger(rows.length)} rows. ${formatInteger(period.undatedLotCount)} selected lots without dates.`
    : "All selected lots; no date limit.");
  byId("data-metrics").innerHTML = [
    metric("Workbook", state.workbookName || "-"),
    metric("Rows", formatInteger(rows.length)),
    metric("Lots", formatInteger(lotCount)),
    metric("Parameters", formatInteger(state.parameters.length))
  ].join("");
}

function lotRangePreferenceKey() {
  return `${datasetPreferenceKey(state.workbookName, state.source, [])}:lot-ranges`;
}

function compareLotNumbers(first, second) {
  return lotNumberCollator.compare(first, second) || first.localeCompare(second);
}

function lotInRange(lot, range) {
  return Boolean(lot && range && compareLotNumbers(lot, range.start) >= 0 && compareLotNumbers(lot, range.end) <= 0);
}

function savedLotRanges() {
  if (!state.workbook || !state.headers.length || combinedContext.active) return [];
  const key = lotRangePreferenceKey();
  if (!lotRangeGroupsByDataset.has(key)) {
    const saved = readPreference(key, []);
    lotRangeGroupsByDataset.set(key, Array.isArray(saved) ? saved.filter(group =>
      group && ["id", "name", "start", "end"].every(field => typeof group[field] === "string" && group[field])
      && compareLotNumbers(group.start, group.end) <= 0
    ) : []);
  }
  return lotRangeGroupsByDataset.get(key);
}

function selectedLotRange() {
  return savedLotRanges().find(group => group.id === byId("lot-range-group").value);
}

function resetLotRangeSelection() {
  const mode = byId("filter-mode");
  if (mode.value === "lot-range") mode.value = "all";
  for (const id of ["lot-range-start", "lot-range-end", "lot-range-group", "lot-range-name"]) byId(id).value = "";
  for (const id of ["gaussian-data-scope", "gaussian-compare-data-scope", "gaussian-compare2-data-scope"]) {
    const select = byId(id);
    if (select.value.startsWith("lot-range:")) select.selectedIndex = 0;
  }
}

function syncLotRangeControls() {
  const available = Boolean(state.workbook && !combinedContext.active && headerIndex(state.headers, "Lot") >= 0);
  byId("lot-range-panel").hidden = !available;
  const groups = savedLotRanges();
  byId("lot-range-filter-mode").disabled = !groups.length;
  if (!groups.length && byId("filter-mode").value === "lot-range") byId("filter-mode").value = "all";
  if (!available) return;

  const lots = eligibleLots().sort(compareLotNumbers);
  for (const id of ["lot-range-start", "lot-range-end"]) {
    const select = byId(id);
    fillSelect(select, ["", ...lots], select.value, value => value || "Select a Lot");
    select.disabled = !lots.length;
  }
  const start = byId("lot-range-start").value, end = byId("lot-range-end").value;
  byId("save-lot-range").disabled = !start || !end || compareLotNumbers(start, end) > 0;
  const select = byId("lot-range-group");
  fillSelect(select, groups.map(group => group.id), select.value, id => {
    const {name, start, end} = groups.find(group => group.id === id);
    return name === `${start} – ${end}` ? name : `${name} (${start} – ${end})`;
  });
  const group = selectedLotRange();
  select.disabled = byId("apply-lot-range").disabled = byId("delete-lot-range").disabled = !group;
  byId("lot-range-status").textContent = start && end && compareLotNumbers(start, end) > 0
    ? "End Lot must be at or after Start Lot."
    : group ? `${formatInteger(lots.filter(lot => lotInRange(lot, group)).length)} eligible Lots in this group.`
    : lots.length ? "Select the first and last Lot to save an inclusive range." : "No Lots are available in the selected period.";
}

function saveLotRange() {
  const start = byId("lot-range-start").value, end = byId("lot-range-end").value;
  const lots = eligibleLots();
  if (!lots.includes(start) || !lots.includes(end) || compareLotNumbers(start, end) > 0) {
    throw new Error("Select an available Start Lot and an End Lot at or after it.");
  }
  const input = byId("lot-range-name");
  const name = input.value.trim() || `${start} – ${end}`;
  const groups = savedLotRanges();
  if (groups.some(group => group.name.toLowerCase() === name.toLowerCase())) {
    throw new Error("This group name is already in use. Enter a different name.");
  }
  const group = { id: crypto.randomUUID(), name, start, end };
  groups.push(group);
  writePreference(lotRangePreferenceKey(), groups);
  input.value = "";
  syncLotRangeControls();
  byId("lot-range-group").value = group.id;
  applyLotRange();
}

function applyLotRange() {
  const group = selectedLotRange();
  if (!group) return;
  resetMeanGroupLotFilter();
  byId("filter-mode").value = "lot-range";
  invalidateAnalyses();
  renderCurrentData();
  setStatus(`Lot range group applied: ${group.name}.`, false, true);
}

function deleteLotRange() {
  const group = selectedLotRange();
  if (!group) return;
  const groups = savedLotRanges();
  groups.splice(groups.indexOf(group), 1);
  writePreference(lotRangePreferenceKey(), groups);
  if (byId("filter-mode").value === "lot-range") byId("filter-mode").value = "all";
  invalidateAnalyses();
  renderCurrentData();
  saveAnalysisSettings();
  setStatus(`Lot range group removed: ${group.name}.`, false, true);
}

function resetMeanGroupLotFilter() {
  if (!state.summaryMeanSelectedGroups.size) return;
  state.summaryMeanSelectedGroups.clear();
  state.filterSelections.lots = new Set();
  state.filterInitialized.lots = false;
  const mode = byId("filter-mode");
  if (mode.value === "lots") mode.value = "all";
}

function resetMeanGrouping() {
  resetMeanGroupLotFilter();
  state.summaryMeanCutoffs=[];
  state.summaryMeanGroups=[];
  state.meanGroupParameter="";
  byId("summary-mean-cutoffs").value="";
  byId("mean-group-name").value="";
  for(const id of ["gaussian-data-scope","gaussian-compare-data-scope","gaussian-compare2-data-scope",
    "correlation-data-scope","lab-corr-group","lab-ref","lab-target","lab-scope"]){
    const select=byId(id);
    if(select.value.startsWith("mean-group:")||select.value.startsWith("mean:"))select.selectedIndex=0;
  }
}

function renderSummaryTable(){
  const parameter=byId("summary-parameter").value||state.parameters[0];
  const rows=buildSummaryRows(parameter);
  if(state.summaryMeanGroups.length){
    const labels=new Map();
    for(const group of state.summaryMeanGroups)for(const lot of group.lots)labels.set(lot,group.range);
    rows.forEach((row,i)=>row.splice(6,0,i?labels.get(text(row[0]))||"":"Mean group · "+state.meanGroupParameter));
  }
  byId("summary-table").innerHTML=renderTable(rows,{empty:"No summary rows."});
}

function applySavedLotGroup(group){
  resetMeanGroupLotFilter();
  byId("filter-mode").value="lots";
  state.filterSelections.lots=new Set(group.lots);
  state.filterInitialized.lots=true;
  invalidateAnalyses();
  renderCurrentData();
  setStatus("Filtered lots · "+group.name,false,true);
}

function syncMeanDraft(){
  byId("mean-pending").hidden=!state.summaryMeanCutoffs.length ||
    (byId("mean-group-parameter").value===state.meanGroupParameter &&
    byId("summary-mean-cutoffs").value===state.summaryMeanCutoffs.join(", "));
}

function renderMeanGroups(){
  const panel=byId("mean-group-panel"), overview=byId("summary-mean-group-overview");
  panel.hidden=!state.parameters.length||headerIndex(state.headers,"Lot")<0;
  if(state.meanGroupParameter&&!state.parameters.includes(state.meanGroupParameter))resetMeanGrouping();
  syncMeanDraft();
  const cutoffs=state.summaryMeanCutoffs,parameter=state.meanGroupParameter;
  const selected=state.summaryMeanSelectedGroups;
  const count=byId("mean-group-count"),status=byId("summary-mean-group-status");
  byId("mean-save-row").hidden=true;
  byId("mean-save-status").textContent="";
  overview.replaceChildren();
  count.textContent=status.textContent="";
  if(!cutoffs.length)return;

  const rows=buildParameterSummaryRows(state.headers,analysisRows(),parameter);
  const ranges=meanGroupLabels(cutoffs);
  const buckets=ranges.map(()=>[]);
  for(const row of rows.slice(1)){
    const mean=isNumeric(row[5])?number(row[5]):null;
    const index=mean===null?cutoffs.length+1:numericCutoffGroupIndex(mean,cutoffs);
    if(!buckets[index]){buckets[index]=[];ranges[index]="No numeric mean";}
    buckets[index].push({lot:text(row[0]),mean});
  }
  state.summaryMeanGroups=buckets.map((items,index)=>{
    const lots=items.map(item=>item.lot);
    const stats=meanAndSigma(items.map(item=>item.mean).filter(Number.isFinite));
    return {index,lots,members:new Set(lots),stats,range:ranges[index],label:parameter+" · "+ranges[index]};
  });
  const combinedLots=new Set(state.summaryMeanGroups.filter(g=>selected.has(g.index)).flatMap(g=>g.lots));
  if(selected.size){
    byId("filter-mode").value="lots";
    state.filterSelections.lots=combinedLots;
    state.filterInitialized.lots=true;
    byId("mean-save-row").hidden=!combinedLots.size;
  }
  count.textContent=parameter+" · "+(selected.size?selected.size+" selected":ranges.length+" groups");
  status.textContent=selected.size
    ? "Filtered lots · "+formatInteger(combinedLots.size)+" Lots from "+selected.size+" groups"
    : formatInteger(rows.length-1)+" Lots · Select one or more groups to filter.";
  overview.innerHTML=`
    <div class="table-wrap mini-table summary-mean-group-table" data-fold-managed="true">
      <table>
        <thead><tr><th>Use</th><th>${escapeHtml(parameter)}</th><th>Lots</th><th>Mean</th><th>Min</th><th>Max</th></tr></thead>
        <tbody>${state.summaryMeanGroups.map(g=>{
          const active=selected.has(g.index);
          return `<tr class="${active?"is-selected":""}">
            <td><input type="checkbox" class="summary-use-mean-group" data-mean-group-index="${g.index}"
              aria-label="Use ${escapeHtml(g.label)}" ${active?"checked":""} ${active||g.lots.length?"":"disabled"}></td>
            <td>${escapeHtml(g.range)}</td><td>${formatInteger(g.lots.length)}</td>
            ${[g.stats.mean,g.stats.min,g.stats.max].map(v=>`<td>${Number.isFinite(v)?formatNumber(v,4):"—"}</td>`).join("")}
          </tr>`;
        }).join("")}</tbody>
      </table>
    </div>`;
  overview.querySelectorAll(".summary-use-mean-group").forEach(box=>box.onchange=()=>{
    const index=Number(box.dataset.meanGroupIndex);
    if(box.checked)selected.add(index);
    else if(selected.size===1)resetMeanGroupLotFilter();
    else selected.delete(index);
    invalidateAnalyses();
    renderCurrentData();
    setStatus(selected.size?status.textContent:"Mean-group Lot selection cleared.",false,true);
    overview.querySelector(`[data-mean-group-index="${index}"]`)?.focus({preventScroll:true});
  });
}

function saveMeanSelection(){
  const name=byId("mean-group-name");
  const lots=[...state.filterSelections.lots];
  if(!state.summaryMeanSelectedGroups.size||!lots.length)throw Error("Select at least one populated group.");
  const message=lab.save(name.value,lots,state.source);
  byId("mean-save-status").textContent=message+" · "+name.value.trim()+" · "+lots.length+" Lots";
  name.value="";
}

function parseSummaryMeanCutoffs(value) {
  try{return parseNumericCutoffs(value);}
  catch(error){throw new Error((error?.message || String(error)).replace('cutoff','mean cutoff').replace('Cutoffs','Mean cutoffs'));}
}

function meanGroupLabels(cutoffs) {
  const display=value=>String(value);
  return [`< ${display(cutoffs[0])}`,...cutoffs.slice(0,-1).map((value,index)=>`${display(value)} – < ${display(cutoffs[index+1])}`),`≥ ${display(cutoffs.at(-1))}`];
}

function applySummaryMeanGroups() {
  const parameter=byId("mean-group-parameter").value;
  const cutoffs=parseSummaryMeanCutoffs(byId("summary-mean-cutoffs").value);
  if(!parameter)throw Error("Choose a grouping parameter.");
  if(!analysisRows().length)throw Error("No eligible Lots. Check the production period.");
  resetMeanGrouping();
  state.meanGroupParameter=parameter;
  state.summaryMeanCutoffs=cutoffs;
  byId("summary-mean-cutoffs").value=cutoffs.join(", ");
  invalidateAnalyses();
  renderCurrentData();
  setStatus("Applied "+(cutoffs.length+1)+" mean groups for "+parameter+".",false,true);
}

function clearSummaryMeanGroups() {
  resetMeanGrouping();
  invalidateAnalyses();
  renderCurrentData();
  setStatus("Cleared mean groups.",false,true);
}

function renderPreviewTable() {
  const lotColumn = headerIndex(state.headers, "Lot");
  const mrColumn = headerIndex(state.headers, "N");
  const available = state.rows.filter(row => isDataRow(state.headers, row));
  const lots = [...new Set(available.map(row => text(row[lotColumn])).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const parameters = state.structuredParameters || [];
  fillSelect(byId("preview-lot"), lots);
  fillSelect(byId("preview-parameter"), parameters);
  byId("preview-lot").disabled = !lots.length;
  byId("preview-parameter").disabled = !parameters.length;
  const lot = byId("preview-lot").value, parameter = byId("preview-parameter").value;
  const zoneIndices = state.headers.map((header, index) => ({ index, match: text(header).match(/^(.+)_([1-6])$/) }))
    .filter(item => item.match && item.match[1].toLowerCase() === parameter.toLowerCase())
    .sort((a, b) => Number(a.match[2]) - Number(b.match[2]));
  const scalar = state.headers.findIndex(header => text(header).toLowerCase() === parameter.toLowerCase());
  const columns = [...(mrColumn >= 0 ? [mrColumn] : []), ...(zoneIndices.length ? zoneIndices.map(item => item.index) : scalar >= 0 ? [scalar] : [])];
  const headers = columns.map(column => column === mrColumn ? "MR" : state.headers[column]);
  const rows = available.filter(row => text(row[lotColumn]) === lot);
  byId("preview-status").textContent = lots.length && parameters.length ? `Lot ${lot} | ${parameter} | ${formatInteger(rows.length)} rows` : "";
  if (!rows.length) {
    byId("preview-table").innerHTML = '<p class="empty-state">No Lot data available.</p>';
    return;
  }
  if (!parameter || columns.length === (mrColumn >= 0 ? 1 : 0)) {
    byId("preview-table").innerHTML = '<p class="empty-state">No parameter values available.</p>';
    return;
  }
  byId("preview-table").innerHTML = `
    <table>
      <thead><tr>${headers.map((cell) => `<th>${escapeHtml(cell)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((row) => `<tr>${columns.map((index) => {
        const className = previewCellIsLabeled(row, index) ? ' class="labeled-cell"' : "";
        return `<td${className}>${formatCell(row[index])}</td>`;
      }).join("")}</tr>`).join("")}</tbody>
    </table>
  `;
}

function previewCellIsLabeled(row, column) {
  if (!state.dataLabels.length) return false;
  const lotColumn = headerIndex(state.headers, "Lot");
  const batchColumn = headerIndex(state.headers, "N");
  const labels = state.dataLabels.filter((item) =>
    sameDataValue(row[lotColumn], item.lot) && sameDataValue(row[batchColumn], item.batch)
  );
  if (!labels.length) return false;
  if (column === lotColumn || column === batchColumn) return true;
  const match = text(state.headers[column]).match(/^(.+)_([1-6])$/);
  if (!match) return false;
  const parameter = match[1].toUpperCase();
  const zone = Number(match[2]);
  return labels.some((item) => item.zone === zone &&
    item.parameters.some((value) => text(value).toUpperCase() === parameter));
}

function buildSummaryRows(parameter) {
  return buildParameterSummaryRows(state.headers, filteredRows(), parameter);
}

function buildParameterSummaryRows(headers, rows, parameter) {
  const lotColumn = headerIndex(headers, "Lot");
  const batchColumn = headerIndex(headers, "N");
  const typeColumn = headerIndex(headers, "Type");
  const classificationColumn = headerIndex(headers, "Classification");
  const zoneIndexes = ZONES.map((zone) => headerIndex(headers, `${parameter}_${zone}`)).filter((index) => index >= 0);
  const outputHeaders = ["Lot", "Classification", "Type", "Rows", "MRs", "Mean", "Sigma", "Min", "Max"];
  if (lotColumn < 0 || !zoneIndexes.length) return [outputHeaders];
  const grouped = new Map();
  for (const row of rows) {
    const lot = text(row[lotColumn]);
    if (!lot) continue;
    if (!grouped.has(lot)) grouped.set(lot, { classification: "", type: "", rows: 0, batches: new Set(), values: [] });
    const group = grouped.get(lot);
    group.rows += 1;
    if (!group.classification && classificationColumn >= 0) group.classification = text(row[classificationColumn]);
    if (!group.type && typeColumn >= 0) group.type = text(row[typeColumn]);
    if (batchColumn >= 0 && text(row[batchColumn])) group.batches.add(text(row[batchColumn]));
    for (const index of zoneIndexes) {
      if (isNumeric(row[index])) group.values.push(number(row[index]));
    }
  }
  const output = [outputHeaders];
  for (const [lot, group] of [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))) {
    const stats = meanAndSigma(group.values);
    output.push([
      lot,
      group.classification || "Unclassified",
      group.type,
      group.rows,
      group.batches.size || "",
      stats.n ? stats.mean : "",
      stats.n ? stats.sigma : "",
      stats.n ? stats.min : "",
      stats.n ? stats.max : ""
    ]);
  }
  return output;
}

function recommendGaussian() {
  const parameter = byId("gaussian-parameter").value;
  const includedZones = selectedZones("gaussian-zones");
  if (!includedZones.length) throw new Error("Select at least one Zone.");
  const method = byId("gaussian-method").value;
  if (method === "nacl-truncated" && parameter.toLowerCase() !== "nacl") {
    throw new Error("NaCl truncated fitting is available only for the NaCl parameter.");
  }
  const scope=byId('gaussian-data-scope').value,lot=scope==='single'?byId('gaussian-lot').value:'';
  const worksheet=byId('gaussian-worksheet')?.value || state.source;
  const records = collectGaussianRecords(parameter, includedZones,byId('gaussian-source')?.value || 'all',scope,lot,worksheet);
  const settings = recommendGaussianSettings(records.map((record) => record.value), { method, lowerLimit: 1 });
  byId("gaussian-bin-width").value = inputNumber(settings.binWidth);
  byId("gaussian-start").value = inputNumber(settings.start);
  byId("gaussian-end").value = inputNumber(settings.end);
  invalidateGaussian();
  setStatus(
    `Recommended from ${formatInteger(settings.n)} points: width ${formatNumber(settings.binWidth, 4)}, range ${formatNumber(settings.start, 4)} to ${formatNumber(settings.end, 4)}.`,
    false,
    true
  );
}

function gaussianWorksheetNames() {
  return [...new Set([...state.sheets,...state.generatedSources.keys()])];
}

function gaussianDatasetForWorksheet(worksheet) {
  if(combinedContext.active || !worksheet || worksheet===state.source)return {name:state.source,headers:state.headers,rows:state.rows,rowNumbers:state.rows.map(row=>state.sourceLocations.get(row)?.row || 0),columnOffset:0,sourceColumns:state.sourceColumns,sheet:combinedContext.active?null:state.workbook?.Sheets?.[state.source]};
  const source=prepareSource(worksheet);
  return {name:worksheet,headers:source.headers,rows:source.rows,rowNumbers:source.rowNumbers,columnOffset:source.columnOffset,sourceColumns:source.headers.map((_,index)=>source.columnOffset+index),sheet:state.workbook?.Sheets?.[worksheet] || null};
}

function gaussianFilteredDatasetRows(dataset) {
  const filterMode=byId('filter-mode').value || 'all',typeValue=byId('type-filter').value || ALL,keyword=byId('classification-keyword').value;
  const range = filterMode === 'lot-range' ? selectedLotRange() : null;
  const lotColumn=headerIndex(dataset.headers,'Lot'),typeColumn=headerIndex(dataset.headers,'Type'),classificationColumn=headerIndex(dataset.headers,'Classification');
  return dataset.rows.map((row,index)=>({row,index})).filter(({row})=>{
    if(!isDataRow(dataset.headers,row))return false;
    if(typeValue!==ALL&&typeColumn>=0&&text(row[typeColumn])!==typeValue)return false;
    if(filterMode==='lots'&&lotColumn>=0&&!state.filterSelections.lots.has(text(row[lotColumn])))return false;
    if (filterMode === 'lot-range' && !lotInRange(text(row[lotColumn]), range)) return false;
    if(filterMode==='classification-keyword'&&!classificationIncludesKeyword(row[classificationColumn],keyword))return false;
    if(filterMode==='classification'){
      const value=classificationColumn>=0&&text(row[classificationColumn])?text(row[classificationColumn]):UNCLASSIFIED;
      if(!state.filterSelections.classification.has(value))return false;
    }
    return true;
  });
}

function gaussianLotsForSource(sourceId,worksheet=byId('gaussian-worksheet')?.value || state.source) {
  const dataset=gaussianDatasetForWorksheet(worksheet),lotColumn=headerIndex(dataset.headers,'Lot');if(lotColumn<0)return [];
  const lots=new Set();
  for(const {row} of gaussianRows(dataset)){
    const origin=combinedContext.active?combinedContext.origins.get(row):null;
    if(sourceId!=='all' && origin?.source.id!==sourceId)continue;
    const lot=text(row[lotColumn]);if(lot)lots.add(lot);
  }
  return [...lots].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
}

function isLotGroupScope(scope) {
  return scope.startsWith("mean-group:") || scope.startsWith("picked:");
}

function gaussianScopeLabel(scope, lot) {
  if(scope.startsWith("picked:"))return lab.name(scope);
  const meanGroup = state.summaryMeanGroups.find(group => scope === `mean-group:${group.index}`);
  const lotRange = scope.startsWith("lot-range:") && savedLotRanges().find(group => scope === `lot-range:${group.id}`);
  if (meanGroup) return meanGroup.label;
  if (lotRange) return lotRange.name;
  if (scope === "single") return `Lot ${lot}`;
  if (scope === "filtered") {
    const activeRange = byId("filter-mode").value === "lot-range" && selectedLotRange();
    return activeRange ? `Filtered lots · ${activeRange.name}` : "Filtered lots";
  }
  return "All lots";
}

function syncGaussianLotChoices() {
  const primaryWorksheet = byId('gaussian-worksheet').value || state.source;
  const comparisonWorksheet = byId('gaussian-compare-worksheet').value || primaryWorksheet;
  const ranges = savedLotRanges();
  [['gaussian-data-scope', primaryWorksheet], ['gaussian-compare-data-scope', comparisonWorksheet],
    ['gaussian-compare2-data-scope', primaryWorksheet]].forEach(([id, worksheet]) => {
    const select = byId(id), previous = select.value;
    select.querySelectorAll('[data-mean-group], [data-lot-range]').forEach(option => option.remove());
    lab.addOptions(select,worksheet);
    if (worksheet === state.source) {
      state.summaryMeanGroups.filter(group => group.members.size).forEach(group => {
        const option = new Option(`Mean group · ${group.label}`, `mean-group:${group.index}`);
        option.dataset.meanGroup = 'true';
        select.add(option);
      });
      for (const range of ranges) {
        const option = new Option(`Lot range · ${range.name}`, `lot-range:${range.id}`);
        option.dataset.lotRange = "true";
        select.add(option);
      }
    }
    if ([...select.options].some(option => option.value === previous)) select.value = previous;
  });
  const primarySingle=byId('gaussian-data-scope').value==='single';
  const comparisonScope=byId('gaussian-compare-data-scope').value;
  const comparisonSingle=comparisonScope==='single';
  byId('gaussian-lot-field').hidden=!primarySingle;
  const primarySource=byId('gaussian-source')?.value || 'all',comparisonSource=byId('gaussian-compare-source')?.value || '';
  const primaryLots=gaussianLotsForSource(primarySource,primaryWorksheet),primaryValue=byId('gaussian-lot').value;
  fillSelect(byId('gaussian-lot'),primaryLots,primaryLots.includes(primaryValue)?primaryValue:primaryLots[0]);
  byId('gaussian-lot').disabled=!primarySingle || !primaryLots.length;
  const effectiveComparisonSource=comparisonSource || primarySource;
  const sameSource=(!comparisonSource || comparisonSource===primarySource)&&comparisonWorksheet===primaryWorksheet;
  const sameParameter=!byId('gaussian-compare-parameter').value;
  const comparisonLots=gaussianLotsForSource(effectiveComparisonSource,comparisonWorksheet)
    .filter(lot=>!primarySingle || !sameParameter || !sameSource || !sameDataValue(lot,byId('gaussian-lot').value));
  const comparisonValue=byId('gaussian-compare-lot').value;
  const selectedComparison=comparisonLots.some(lot=>sameDataValue(lot,comparisonValue))
    ? comparisonValue
    : comparisonLots[0] || '';
  fillSelect(byId('gaussian-compare-lot'),comparisonLots,selectedComparison);
  byId('gaussian-compare-lot-field').hidden=!comparisonSingle;
  byId('gaussian-compare-lot').disabled=!comparisonSingle || !comparisonLots.length;
  const comparison2Scope=byId('gaussian-compare2-data-scope').value,comparison2Single=comparison2Scope==='single';
  const comparison2Source=byId('gaussian-compare2-source')?.value||'';
  const thirdSource=comparison2Source||primarySource;
  const comparison2Lots=gaussianLotsForSource(thirdSource,primaryWorksheet)
    .filter(lot=>!(primarySingle&&thirdSource===primarySource&&sameDataValue(lot,byId('gaussian-lot').value)))
    .filter(lot=>!(comparisonSingle&&sameParameter&&thirdSource===effectiveComparisonSource&&primaryWorksheet===comparisonWorksheet&&sameDataValue(lot,selectedComparison)));
  const comparison2Value=byId('gaussian-compare2-lot').value;
  fillSelect(byId('gaussian-compare2-lot'),comparison2Lots,comparison2Lots.includes(comparison2Value)?comparison2Value:comparison2Lots[0]);
  byId('gaussian-compare2-lot-field').hidden=!comparison2Single;
  byId('gaussian-compare2-lot').disabled=!comparison2Single||!comparison2Lots.length;
}

function activateGaussianComparisonScope() {
  const scope=byId('gaussian-compare-data-scope');
  if(scope.value==='none' && (byId('gaussian-compare-parameter').value || byId('gaussian-compare-source')?.value || byId('gaussian-compare-worksheet')?.value))scope.value=byId('gaussian-data-scope').value;
}

function activateGaussianComparison2Scope() {
  const scope=byId('gaussian-compare2-data-scope');
  if(scope.value==='none'&&byId('gaussian-compare2-source')?.value)scope.value=byId('gaussian-data-scope').value;
}

function gaussianRows(dataset,scope='all',lot='') {
  const eligible = new Set(periodEligibleRows(dataset.headers, dataset.rows.filter(row => isDataRow(dataset.headers, row))));
  const rows = (scope === 'filtered' ? gaussianFilteredDatasetRows(dataset) : dataset.rows.map((row, index) => ({row, index})))
    .filter(({row}) => eligible.has(row));
  if(scope.startsWith("picked:"))return lab.groupRows(scope,dataset.name,dataset.headers,rows,r=>r.row);
  const group = state.summaryMeanGroups.find(item => scope === `mean-group:${item.index}`);
  if (scope.startsWith('mean-group:')) {
    const column = headerIndex(dataset.headers, 'Lot');
    return rows.filter(({row}) => group?.members.has(text(row[column])));
  }
  if (scope.startsWith("lot-range:")) {
    const range = dataset.name === state.source && savedLotRanges().find(group => scope === `lot-range:${group.id}`);
    const column = headerIndex(dataset.headers, "Lot");
    return rows.filter(({row}) => lotInRange(text(row[column]), range));
  }
  if(scope!=='single')return rows;
  const lotColumn=headerIndex(dataset.headers,'Lot');
  return lotColumn<0?[]:rows.filter(({row})=>sameDataValue(row[lotColumn],lot));
}

function collectGaussianRecords(parameter,includedZones,sourceId='all',scope='all',lot='',worksheet=byId('gaussian-worksheet')?.value || state.source) {
  const dataset=gaussianDatasetForWorksheet(worksheet),columns=zoneColumns(dataset.headers,parameter),records=[],XLSX=getXlsx();
  const lotColumn=headerIndex(dataset.headers,"Lot"),batchColumn=headerIndex(dataset.headers,"N"),sheet=dataset.sheet;
  for(const {row,index} of gaussianRows(dataset,scope,lot)){
    const location={row:dataset.rowNumbers[index],column:dataset.columnOffset};
    const origin = combinedContext.active ? combinedContext.origins.get(row) : null;
    if(sourceId!=='all' && origin?.source.id!==sourceId)continue;
    if(!origin&&!location.row)throw new Error("Source row mapping is unavailable. Reopen the workbook before fitting.");
    if(!combinedContext.active&&byId("gaussian-visible-rows").checked&&sheet?.["!rows"]?.[location.row-1]?.hidden)continue;
    const dateInfo=trendDateForRow(dataset.headers,row,state.trendDateLookup || new Map());
    for (const zone of includedZones) {
      const column = columns?.[zone - 1];
      if (column === undefined || column < 0) continue;
      const originalColumn=origin?.columnMap[column];
      const located=origin ? origin.source.entry.index.locate(origin.originalRow,originalColumn) : null;
      const sourceCell=origin?located?.cell || '':XLSX.utils.encode_cell({r:location.row-1,c:dataset.sourceColumns[column]});
      const cellError=origin ? origin.source.entry.index.isError?.(origin.originalRow,originalColumn) : sheet?.[sourceCell]?.t === "e";
      const value = row[column];
      if (cellError || !["number", "string"].includes(typeof value) || text(value) === "" || !Number.isFinite(Number(value))) continue;
      records.push({ value: Number(value), lot: lotColumn >= 0 ? text(row[lotColumn]) : "", batch: batchColumn >= 0 ? text(row[batchColumn]) : "", zone,
        source:origin?`${origin.source.name} · ${origin.source.source}`:dataset.name,sourceRow:origin?located?.row:location.row,sourceCell,parameter,date:dateInfo.date,dateFallback:dateInfo.fallback });
    }
  }
  return records;
}

async function createGaussian() {
  invalidateGaussian();
  const primaryWorksheet=byId('gaussian-worksheet')?.value || state.source;
  const comparisonWorksheet=byId('gaussian-compare-worksheet')?.value || primaryWorksheet;
  const parameter = byId("gaussian-parameter").value;
  const comparisonParameter=byId('gaussian-compare-parameter').value||parameter;
  const sameParameter=comparisonParameter===parameter;
  const includedZones = selectedZones("gaussian-zones");
  if (!includedZones.length) throw new Error("Select at least one Zone.");
  const method = byId("gaussian-method").value;
  if (method === "nacl-truncated" && parameter.toLowerCase() !== "nacl") {
    throw new Error("NaCl truncated fitting is available only for the NaCl parameter.");
  }
  if(!sameParameter&&method==='nacl-truncated')throw new Error('Use Standard Gaussian or Robust Gaussian when comparing two different parameters.');
  const scope = byId("gaussian-data-scope").value;
  const requestedComparisonScope=byId('gaussian-compare-data-scope').value;
  const sourceId=byId('gaussian-source')?.value || 'all';
  const comparisonId=byId('gaussian-compare-source')?.value || '';
  const comparison2Id=byId('gaussian-compare2-source')?.value || sourceId;
  const selectedLot=scope==='single'?byId('gaussian-lot').value:'';
  const comparisonRequested=requestedComparisonScope!=='none' || Boolean(byId('gaussian-compare-worksheet')?.value || byId('gaussian-compare-parameter').value);
  const effectiveComparisonScope=requestedComparisonScope==='none'?scope:requestedComparisonScope;
  const comparisonLot=effectiveComparisonScope==='single'?byId('gaussian-compare-lot').value:'';
  const effectiveComparisonLot=effectiveComparisonScope==='single'?(comparisonLot||(requestedComparisonScope==='none'?selectedLot:'')):'';
  const effectiveComparisonId=comparisonRequested?(comparisonId||sourceId):'';
  const comparison2Scope=byId('gaussian-compare2-data-scope').value;
  if (comparison2Id && comparison2Scope !== 'none' && !effectiveComparisonId) throw new Error('Choose a Comparison 1 data scope before adding Comparison 2.');
  const comparison2Lot=comparison2Scope==='single'?byId('gaussian-compare2-lot').value:'';
  if(!(state.trendDateLookup instanceof Map)){
    try{await loadTrendDateLookup();}
    catch{state.trendDateLookup=new Map();}
  }
  const records = collectGaussianRecords(parameter, includedZones,sourceId,scope,selectedLot,primaryWorksheet);
  if(records.length<2)throw new Error(`${primaryWorksheet} · ${parameter}${selectedLot?` · Lot ${selectedLot}`:''} has ${records.length} numeric value(s). Choose a selection with at least two values.`);
  const primary=fitGaussianSelection(records,method);
  const comparisonRecords=effectiveComparisonId?collectGaussianRecords(comparisonParameter,includedZones,effectiveComparisonId,effectiveComparisonScope,effectiveComparisonLot,comparisonWorksheet):[];
  if(effectiveComparisonId && comparisonRecords.length<2)throw new Error(`${comparisonWorksheet} · ${comparisonParameter}${effectiveComparisonLot?` · Lot ${effectiveComparisonLot}`:''} has ${comparisonRecords.length} numeric value(s). Choose a selection with at least two values.`);
  const comparison=effectiveComparisonId?fitGaussianSelection(comparisonRecords,method,{usePrimaryRange:sameParameter,initialMeansId:'gaussian-compare-initial-means'}):null;
  const comparison2Records=comparison2Id&&comparison2Scope!=='none'?collectGaussianRecords(parameter,includedZones,comparison2Id,comparison2Scope,comparison2Lot,primaryWorksheet):[];
  if(comparison2Id&&comparison2Scope!=='none'&&comparison2Records.length<2)throw new Error(`Comparison 2 · ${parameter}${comparison2Lot?` · Lot ${comparison2Lot}`:''} has ${comparison2Records.length} numeric value(s).`);
  const comparison2=comparison2Records.length?fitGaussianSelection(comparison2Records,method,{usePrimaryRange:true,initialMeansId:'gaussian-compare2-initial-means'}):null;
  const zoneDistributions=byId('gaussian-zone-distributions').checked
    ? buildGaussianZoneDistributionsFromRecords(records,method)
    : [];
  const zoneViewRange=gaussianZoneFullRange(zoneDistributions);
  const comparisonZoneDistributions=byId('gaussian-zone-distributions').checked&&comparison
    ? buildGaussianZoneDistributionsFromRecords(comparisonRecords,method)
    : [];
  const comparisonZoneViewRange=gaussianZoneFullRange(comparisonZoneDistributions);
  const comparison2ZoneDistributions=byId('gaussian-zone-distributions').checked&&comparison2?buildGaussianZoneDistributionsFromRecords(comparison2Records,method):[];
  const comparison2ZoneViewRange=gaussianZoneFullRange(comparison2ZoneDistributions);
  const sourceLabel=combinedContext.active?(byId('gaussian-source')?.selectedOptions[0]?.textContent || state.source):`${state.workbookName} · ${primaryWorksheet}`;
  const comparisonLabel=combinedContext.active?(comparisonId?(byId('gaussian-compare-source')?.selectedOptions[0]?.textContent || sourceLabel):sourceLabel):`${state.workbookName} · ${comparisonWorksheet}`;
  const comparison2Label=byId('gaussian-compare2-source')?.value ? byId('gaussian-compare2-source').selectedOptions[0].textContent : sourceLabel;
  const dateFilter=gaussianDateFilter([...records,...comparisonRecords,...comparison2Records]);
  state.lastGaussian = { parameter,worksheet:primaryWorksheet, zones: includedZones, scope, selectedLot,sourceId,sourceLabel,sameParameter,method,allRecords:records,activeRecords:records,comparisonAllRecords:comparisonRecords,comparison2AllRecords:comparison2Records,dateFilter,overlayVisible:Boolean(comparison),comparisonSharedX:Boolean(comparison&&sameParameter),comparisonSharedY:false,zoneDistributionTab:'primary',zoneDistributions,zoneViewRange,zoneSharedY:false,zoneNormalized:false,visibleExcelRowsOnly: byId("gaussian-visible-rows").checked, source: sourceLabel, savedAt: new Date().toISOString(), ...primary,
    comparison:comparison?{parameter:comparisonParameter,worksheet:comparisonWorksheet,zones:includedZones,scope:effectiveComparisonScope,selectedLot:effectiveComparisonLot,sourceId:effectiveComparisonId,sourceLabel:comparisonLabel,source:comparisonLabel,activeRecords:comparisonRecords,zoneDistributions:comparisonZoneDistributions,zoneViewRange:comparisonZoneViewRange,zoneSharedY:false,zoneNormalized:false,savedAt:new Date().toISOString(),visibleExcelRowsOnly:false,...comparison}:null,
    comparison2:comparison2?{parameter,worksheet:primaryWorksheet,zones:includedZones,scope:comparison2Scope,selectedLot:comparison2Lot,sourceId:comparison2Id,sourceLabel:comparison2Label,source:comparison2Label,activeRecords:comparison2Records,zoneDistributions:comparison2ZoneDistributions,zoneViewRange:comparison2ZoneViewRange,zoneSharedY:false,zoneNormalized:false,savedAt:new Date().toISOString(),visibleExcelRowsOnly:false,...comparison2}:null };
  if(primary.fit.components?.length)state.lastGaussian.componentSelection=primary.fit.components.map((_,index)=>index);
  if(state.lastGaussian.comparison?.fit.components?.length)state.lastGaussian.comparison.componentSelection=state.lastGaussian.comparison.fit.components.map((_,index)=>index);
  if(state.lastGaussian.comparison2?.fit.components?.length)state.lastGaussian.comparison2.componentSelection=state.lastGaussian.comparison2.fit.components.map((_,index)=>index);
  resetGaussianRanges(state.lastGaussian);
  renderGaussianResult();renderGaussianExtremes();
  byId("save-gaussian-snapshot").disabled = false;byId("export-gaussian-extremes").disabled = false;
  setStatus(`${comparison2?'Gaussian overlay · '+[state.lastGaussian,state.lastGaussian.comparison,state.lastGaussian.comparison2].map(item=>item.parameter+' ('+gaussianScopeLabel(item.scope,item.selectedLot)+')').join(' / '):comparison?`Gaussian comparison: ${parameter} (${sourceLabel} · ${gaussianScopeLabel(scope,selectedLot)}) and ${comparisonParameter} (${comparisonLabel} · ${gaussianScopeLabel(effectiveComparisonScope,effectiveComparisonLot)})`:`Gaussian fit: ${sourceLabel} · ${gaussianScopeLabel(scope,selectedLot)}`}. ${formatInteger(primary.fit.n)} primary points used.`,false,true);
}

function buildGaussianZoneDistributionsFromRecords(allRecords,method,previousDistributions=[]) {
  return [1,2,3,4,5,6].map(zone=>{
    const records=allRecords.filter(record=>record.zone===zone);
    if(records.length<2)return {zone,records:records.length,error:'At least two numeric values are required.'};
    try{
      const result={zone,records:records.length,...fitGaussianSelection(records,method,{usePrimaryRange:true,useInitialMeans:false})};
      const previous=previousDistributions.find(item=>item.zone===zone);
      const previousSelection=Array.isArray(previous?.componentSelection)?previous.componentSelection.filter(index=>index<result.fit.components.length):[];
      result.componentSelection=previousSelection.length?previousSelection:result.fit.components.map((_,index)=>index);
      return result;
    }
    catch(error){return {zone,records:records.length,error:error?.message || String(error)};}
  });
}

function gaussianDateFilter(records) {
  const dates=records.map(record=>record.date).filter(Number.isFinite);
  if(!dates.length)return {available:false,active:false,datedN:0,undatedN:records.length};
  const firstYear=new Date(Math.min(...dates)).getUTCFullYear(),lastYear=new Date(Math.max(...dates)).getUTCFullYear();
  const min=Date.UTC(firstYear,0,1),max=Date.UTC(lastYear,11,31);
  return {available:max>min,active:false,min,max,start:min,end:max,datedN:dates.length,undatedN:records.length-dates.length};
}

function gaussianInitialMeans(id,componentCount) {
  if(!componentCount)return [];
  const raw=text(byId(id)?.value);
  if(!raw)return [];
  const values=raw.split(/[,;\s]+/).filter(Boolean).map(Number);
  if(values.length!==componentCount || values.some(value=>!Number.isFinite(value))){
    throw new Error(`Enter exactly ${componentCount} finite initial means for ${id.startsWith('gaussian-compare')?'the comparison':'the primary'} distribution.`);
  }
  return values;
}

function inFit(record,fit){
  return fit.method==="robust-huber" || (record.value>=fit.start && record.value<=fit.end &&
    (fit.method!=="nacl-truncated" || record.value>=fit.lowerLimit));
}

function fitGaussianSelection(records,method,options={usePrimaryRange:true,useInitialMeans:true,initialMeansId:'gaussian-initial-means'}) {
  let fit;
  try {
    const prefix=options.usePrimaryRange?'gaussian':'gaussian-compare';
    const componentCount=method==='mixture-2'?2:method==='mixture-3'?3:0;
    fit = gaussianFitWithOptions(
      records.map((record) => record.value),
      optionalNumber(`${prefix}-bin-width`),
      optionalNumber(`${prefix}-start`),
      optionalNumber(`${prefix}-end`),
      { method, lowerLimit: 1, initialMeans:options.useInitialMeans?gaussianInitialMeans(options.initialMeansId || `${prefix}-initial-means`,componentCount):[] }
    );
  } catch (error) {
    if (/At least two numeric visible values|selected fit range leaves fewer than two values/i.test(error?.message || "")) {
      throw new Error(`${options.usePrimaryRange?'Primary':'Comparison'} Start / End leaves fewer than two numeric values. Clear the range fields or enter a wider range.`);
    }
    throw error;
  }
  const fittedRecords = records.filter(record=>inFit(record,fit));
  const lots = new Set(fittedRecords.map((record) => record.lot).filter(Boolean));
  const batches = new Set(fittedRecords.map((record) => `${record.lot}|${record.batch}`).filter((key) => key !== "|"));
  const extremes = gaussianExtremeSnapshot(fittedRecords, fit, requiredNumber("gaussian-extreme-sigma"));
  return {extremes,fit:{...fit,lotCount:lots.size,batchCount:batches.size},sigmaCounts:gaussianSigmaCounts(fittedRecords.map(record=>record.value),fit.mean,fit.sigma)};
}

function renderGaussianSigmaCounts(current,label) {
  const summary=current.sigmaCounts,n=summary.n;
  const value=value=>formatNumber(value,2),percent=count=>n?`${formatNumber(count/n*100,1)}%`:'0%';
  const row=(band,interval,count)=>[band,interval,`${formatInteger(count)} (${percent(count)})`];
  return `<article class="gaussian-sigma-card">
    <h3>${escapeHtml(label)}</h3>
    <p class="gaussian-sigma-meta">N ${formatInteger(n)} · μ ${value(summary.mu)} · σ ${value(summary.sigma)}</p>
    <div class="gaussian-sigma-summary">
      <span><b>±1σ</b> ${formatInteger(summary.within1)}/${formatInteger(n)} (${percent(summary.within1)})</span>
      <span><b>±2σ</b> ${formatInteger(summary.within2)}/${formatInteger(n)} (${percent(summary.within2)})</span>
    </div>
    <div class="table-wrap mini-table gaussian-sigma-table" data-fold-managed="true">${renderTable([
      ["Band","Value range","N (%)"],
      row("< −2σ",`< ${value(summary.lower2)}`,summary.below2),
      row("−2σ…−1σ",`${value(summary.lower2)}–${value(summary.lower1)}`,summary.lower2to1),
      row("−1σ…μ",`${value(summary.lower1)}–${value(summary.mu)}`,summary.lower1toMean),
      row("μ…+1σ",`${value(summary.mu)}–${value(summary.upper1)}`,summary.meanToUpper1),
      row("+1σ…+2σ",`${value(summary.upper1)}–${value(summary.upper2)}`,summary.upper1to2),
      row("> +2σ",`> ${value(summary.upper2)}`,summary.above2)
    ])}</div>
  </article>`;
}

function renderGaussianMixture(fit,label='Mixture components') {
  if(!fit.components?.length)return '';
  return `<div class="gaussian-mixture-summary"><h3>${escapeHtml(label)}</h3><div class="table-wrap mini-table compact-table" data-fold-managed="true">${renderTable([
    ['Component','Weight','Mean','Sigma'],
    ...fit.components.map((component,index)=>[`Component ${index+1}`,`${formatNumber(component.weight*100,1)}%`,formatNumber(component.mean,3),formatNumber(component.sigma,3)])
  ])}</div><p>EM iterations: ${formatInteger(fit.mixtureIterations)} · Log likelihood: ${formatNumber(fit.logLikelihood,2)} · AIC: ${formatNumber(fit.aic,2)} · BIC: ${formatNumber(fit.bic,2)}. Lower AIC/BIC is better when comparing models fitted to the same data.</p></div>`;
}

function gaussianMixtureBatchRows(current) {
  const fit=current?.fit,records=current?.activeRecords || [];
  if(!fit?.components?.length || !records.length)return [];
  const density=(value,component)=>component.sigma>0?component.weight*Math.exp(-0.5*((value-component.mean)/component.sigma)**2)/component.sigma:0;
  const groups=new Map();
  records.forEach(record=>{
    if(!Number.isFinite(record.value)||record.value<fit.start||record.value>fit.end)return;
    const scores=fit.components.map(component=>density(record.value,component)),total=scores.reduce((sum,value)=>sum+value,0);
    if(!(total>0))return;
    const key=record.lot || '';
    if(!groups.has(key))groups.set(key,{lot:key,n:0,batches:new Set(),dateMin:null,dateMax:null,shares:fit.components.map(()=>0)});
    const group=groups.get(key);group.n+=1;
    if(record.batch)group.batches.add(`${record.source || ''}\u0000${record.batch}`);
    if(Number.isFinite(record.date)){
      group.dateMin=group.dateMin===null?record.date:Math.min(group.dateMin,record.date);
      group.dateMax=group.dateMax===null?record.date:Math.max(group.dateMax,record.date);
    }
    scores.forEach((score,index)=>group.shares[index]+=score/total);
  });
  return [...groups.values()].map(group=>{
    const shares=group.shares.map(value=>value/group.n*100),dominant=shares.indexOf(Math.max(...shares));
    const productionDate=group.dateMin===null?'':group.dateMin===group.dateMax?formatTrendDate(group.dateMin):`${formatTrendDate(group.dateMin)} – ${formatTrendDate(group.dateMax)}`;
    return {...group,mrCount:group.batches.size,productionDate,shares,dominant};
  }).sort((a,b)=>a.lot.localeCompare(b.lot,undefined,{numeric:true}));
}

function renderGaussianMixtureBatchContent(current) {
  const rows=gaussianMixtureBatchRows(current),components=current?.fit?.components || [];
  return `<p>${formatInteger(rows.length)} Lots. Each row combines all MR and Zone measurements in that Lot. Component means: ${components.map((component,index)=>`C${index+1} μ ${formatNumber(component.mean,3)}`).join(' · ')}.</p>
    <div class="table-wrap mini-table" data-fold-managed="true"><table><thead><tr><th>Lot</th><th>MRs</th><th>Values</th>${components.map((_,index)=>`<th>C${index+1}</th>`).join('')}<th>Primary component</th><th>Production date</th></tr></thead><tbody>${rows.map(row=>`<tr><td>${escapeHtml(row.lot)}</td><td>${formatInteger(row.mrCount)}</td><td>${formatInteger(row.n)}</td>${row.shares.map(value=>`<td>${formatNumber(value,1)}%</td>`).join('')}<td>C${row.dominant+1}</td><td>${escapeHtml(row.productionDate)}</td></tr>`).join('')}</tbody></table></div>
  `;
}

function renderGaussianMixtureBatchTable(label,side) {
  return `<details class="gaussian-mixture-batch" data-mixture-side="${side}"><summary>${escapeHtml(label)} · Lot component proportions</summary><div class="gaussian-mixture-batch-content"><p>Open this tab to calculate the Lot table.</p></div></details>`;
}

function gaussianMethodLabel(method) {
  return ({'standard':'Standard Gaussian','robust-huber':'Robust Gaussian (Huber)','mixture-2':'Gaussian mixture · 2 components','mixture-3':'Gaussian mixture · 3 components','nacl-truncated':'NaCl truncated Gaussian'})[method] || method;
}

function gaussianDateInput(value) {
  return Number.isFinite(value)?new Date(value).toISOString().slice(0,10):'';
}

function renderGaussianTimeControls(result) {
  const range=result.dateFilter;
  if(!range?.datedN)return '<div class="gaussian-time-controls"><span>No production dates are available for time-range fitting.</span></div>';
  const disabled=range.available?'':'disabled';
  return `<details class="gaussian-time-range" open><summary>Production time range</summary><div class="gaussian-time-controls">
    <label>Start date<input id="gaussian-time-start" type="date" min="${gaussianDateInput(range.min)}" max="${gaussianDateInput(range.max)}" value="${gaussianDateInput(range.start)}" ${disabled}></label>
    <label>End date<input id="gaussian-time-end" type="date" min="${gaussianDateInput(range.min)}" max="${gaussianDateInput(range.max)}" value="${gaussianDateInput(range.end)}" ${disabled}></label>
    <input id="gaussian-time-start-slider" type="range" aria-label="Gaussian production start date" min="${range.min}" max="${range.max}" step="86400000" value="${range.start}" ${disabled}>
    <input id="gaussian-time-end-slider" type="range" aria-label="Gaussian production end date" min="${range.min}" max="${range.max}" step="86400000" value="${range.end}" ${disabled}>
    <button id="gaussian-time-apply" type="button" class="command primary" ${disabled}>Apply time range</button>
    <button id="gaussian-time-reset" type="button" class="command" ${disabled}>Use all dates</button>
    <span id="gaussian-time-status">${range.active?`${formatInteger(result.fit.n)} values fitted in selected period`:`All data · ${formatInteger(range.datedN)} dated values${range.undatedN?` · ${formatInteger(range.undatedN)} undated`:''}`}</span>
    <span id="gaussian-time-error" role="alert"></span>
  </div></details>`;
}

function refitGaussianDateRange(active) {
  const current=state.lastGaussian;if(!current)return;
  const range=current.dateFilter;
  let start=range.min,end=range.max;
  if(active){
    start=Date.parse(`${byId('gaussian-time-start').value}T00:00:00Z`);
    end=Date.parse(`${byId('gaussian-time-end').value}T00:00:00Z`);
    if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)throw new Error('Choose an end date on or after the start date.');
  }
  const endInclusive=end+86400000-1;
  const select=records=>active?records.filter(record=>Number.isFinite(record.date)&&record.date>=start&&record.date<=endInclusive):records;
  const primaryRecords=select(current.allRecords),comparisonRecords=select(current.comparisonAllRecords || []),comparison2Records=select(current.comparison2AllRecords||[]);
  if(primaryRecords.length<2)throw new Error('The selected production period has fewer than two primary values.');
  if(current.comparison&&comparisonRecords.length<2)throw new Error('The selected production period has fewer than two comparison values.');
  if(current.comparison2&&comparison2Records.length<2)throw new Error('The selected production period has fewer than two Comparison 2 values.');
  const primary=fitGaussianSelection(primaryRecords,current.method);
  const comparison=current.comparison?fitGaussianSelection(comparisonRecords,current.method,{usePrimaryRange:current.sameParameter,initialMeansId:'gaussian-compare-initial-means'}):null;
  const comparison2=current.comparison2?fitGaussianSelection(comparison2Records,current.method,{usePrimaryRange:true,initialMeansId:'gaussian-compare2-initial-means'}):null;
  Object.assign(current,primary);
  current.activeRecords=primaryRecords;
  if(comparison){Object.assign(current.comparison,comparison);current.comparison.activeRecords=comparisonRecords;}
  if(comparison2){Object.assign(current.comparison2,comparison2);current.comparison2.activeRecords=comparison2Records;}
  current.zoneDistributions=current.zoneDistributions?.length?buildGaussianZoneDistributionsFromRecords(primaryRecords,current.method,current.zoneDistributions):[];
  current.zoneViewRange=gaussianZoneFullRange(current.zoneDistributions);
  if(current.comparison){
    current.comparison.zoneDistributions=current.comparison.zoneDistributions?.length?buildGaussianZoneDistributionsFromRecords(comparisonRecords,current.method,current.comparison.zoneDistributions):[];
    current.comparison.zoneViewRange=gaussianZoneFullRange(current.comparison.zoneDistributions);
  }
  if(current.comparison2){current.comparison2.zoneDistributions=current.comparison2.zoneDistributions?.length?buildGaussianZoneDistributionsFromRecords(comparison2Records,current.method,current.comparison2.zoneDistributions):[];current.comparison2.zoneViewRange=gaussianZoneFullRange(current.comparison2.zoneDistributions);}
  current.dateFilter={...range,active,start,end};
  resetGaussianRanges(current);
  renderGaussianResult();renderGaussianExtremes();
  setStatus(`${active?'Real-time Gaussian fit updated':'Gaussian fit reset to all dates'}: ${formatInteger(primary.fit.n)} primary values.`,false,true);
}

function renderGaussianZoneDistributions(result) {
  if(!result.zoneDistributions?.length)return '';
  const hasComparison=Boolean(result.comparison?.zoneDistributions?.length);
  const hasComparison2=Boolean(result.comparison2?.zoneDistributions?.length);
  const side=hasComparison2&&result.zoneDistributionTab==='comparison2'?'comparison2':hasComparison&&result.zoneDistributionTab==='comparison'?'comparison':'primary';
  const selection=side==='comparison2'?result.comparison2:side==='comparison'?result.comparison:result;
  const available=selection.zoneDistributions.some(item=>item.fit);
  const fullRange=gaussianZoneFullRange(selection.zoneDistributions),viewRange=selection.zoneViewRange || fullRange;
  const step=gaussianZoneAxisStep(fullRange);
  return `<details class="gaussian-zone-section" open><summary>Individual Zone distributions (3 × 2)</summary>
    ${hasComparison?`<div class="gaussian-zone-tabs" role="tablist" aria-label="Zone distribution dataset"><button type="button" class="${side==='primary'?'active':''}" data-zone-tab="primary" role="tab" aria-selected="${side==='primary'}">Primary</button><button type="button" class="${side==='comparison'?'active':''}" data-zone-tab="comparison" role="tab" aria-selected="${side==='comparison'}">Comparison 1</button>${hasComparison2?`<button type="button" class="${side==='comparison2'?'active':''}" data-zone-tab="comparison2" role="tab" aria-selected="${side==='comparison2'}">Comparison 2</button>`:''}</div>`:''}
    <div class="assessment-plot-toolbar"><h3>${side==='comparison2'?'Comparison 2':side==='comparison'?'Comparison 1':'Primary'} · ${escapeHtml(selection.parameter)} · Zones 1–6</h3><button id="export-gaussian-zones-png" class="command" type="button" ${available?'':'disabled'}>Export ${side==='comparison2'?'Comparison 2':side==='comparison'?'Comparison 1':'Primary'} 3 × 2 PNG</button></div>
    <div class="gaussian-zone-scale-controls">
      <label class="choice-row"><input id="gaussian-zone-shared-y" type="checkbox" ${selection.zoneSharedY?'checked':''}>Same Y-axis range</label>
      <label class="choice-row"><input id="gaussian-zone-normalized" type="checkbox" ${selection.zoneNormalized?'checked':''}>Normalize each Zone (%)</label>
      <span>${selection.zoneNormalized?'Y-axis shows percent of each Zone sample.':'Y-axis shows observation counts.'}</span>
    </div>
    <div class="gaussian-zone-x-controls">
      <strong>Shared X-axis range</strong>
      <label>Start<input id="gaussian-zone-x-start" type="number" step="${step}" min="${fullRange.start}" max="${fullRange.end}" value="${viewRange.start}"></label>
      <label>End<input id="gaussian-zone-x-end" type="number" step="${step}" min="${fullRange.start}" max="${fullRange.end}" value="${viewRange.end}"></label>
      <input id="gaussian-zone-x-start-slider" type="range" aria-label="Zone plots X-axis start" min="${fullRange.start}" max="${fullRange.end}" step="${step}" value="${viewRange.start}">
      <input id="gaussian-zone-x-end-slider" type="range" aria-label="Zone plots X-axis end" min="${fullRange.start}" max="${fullRange.end}" step="${step}" value="${viewRange.end}">
      <button id="gaussian-zone-x-reset" class="command" type="button">Reset X-axis</button>
      <span id="gaussian-zone-x-error" role="alert"></span>
    </div>
    <div class="gaussian-zone-grid">${selection.zoneDistributions.map(item=>`<article class="chart-card gaussian-zone-card">
      <h3>Zone ${item.zone}</h3>
      ${item.fit?`<p>N ${formatInteger(item.fit.n)} · Mu ${formatNumber(item.fit.mean,3)} · Sigma ${formatNumber(item.fit.sigma,3)} · Bin ${formatNumber(item.fit.binWidth,3)} · Range ${formatNumber(item.fit.start,2)} to ${formatNumber(item.fit.end,2)}</p>${renderGaussianComponentSelector(item,`zone-${side}-${item.zone}`)}<canvas id="gaussian-zone-chart-${item.zone}" aria-label="${side==='comparison2'?'Comparison 2':side==='comparison'?'Comparison 1':'Primary'} Zone ${item.zone} Gaussian distribution"></canvas>`:`<p class="empty-state">${escapeHtml(item.error || 'No usable numeric data.')}</p>`}
    </article>`).join('')}</div>
  </details>`;
}

function gaussianActiveZoneSelection(result=state.lastGaussian) {
  if(result?.zoneDistributionTab==='comparison2'&&result.comparison2?.zoneDistributions?.length)return result.comparison2;
  return result?.zoneDistributionTab==='comparison'&&result.comparison?.zoneDistributions?.length?result.comparison:result;
}

function gaussianSelectionLabel(selection) {
  const scope = gaussianScopeLabel(selection.scope, selection.selectedLot);
  return `${selection.parameter} · ${selection.sourceLabel || selection.source} · ${scope}`;
}

function gaussianSelectedComponentIndexes(selection) {
  const count=selection?.fit?.components?.length || 0;
  const selected=Array.isArray(selection?.componentSelection)?selection.componentSelection.filter(index=>Number.isInteger(index)&&index>=0&&index<count):[];
  return selected.length?selected:Array.from({length:count},(_,index)=>index);
}

function gaussianFitWithComponentSelection(selection,viewRange) {
  if(!selection?.fit)return null;
  return {...selection.fit,...viewRange,selectedComponentIndexes:gaussianSelectedComponentIndexes(selection)};
}

function gaussianComponentLineLabel(selection) {
  return selection?.fit?.components?.length?` · Green ${gaussianSelectedComponentIndexes(selection).map(index=>`C${index+1}`).join(' + ')}`:'';
}

function renderGaussianComponentSelector(selection,side) {
  if(!selection?.fit?.components?.length)return '';
  const selected=new Set(gaussianSelectedComponentIndexes(selection));
  const zoneMatch=side.match(/^zone-(?:primary|comparison|comparison2)-(\d+)$/);
  const groupLabel=side==='comparison'?'Comparison 1':side==='comparison2'?'Comparison 2':zoneMatch?`Zone ${zoneMatch[1]}`:'Primary';
  return `<div class="gaussian-component-selector" role="group" aria-label="${groupLabel} solid curve components"><strong>Sum components</strong>${selection.fit.components.map((_,index)=>`<label><input class="gaussian-component-toggle" data-component-side="${side}" data-component-index="${index}" type="checkbox" ${selected.has(index)?'checked':''}>C${index+1}</label>`).join('')}</div>`;
}

function renderGaussianResult() {
  const result = state.lastGaussian;
  if (!result) return;
  const fit = result.fit;
  const viewStart=result.viewRange?.start ?? fit.start,viewEnd=result.viewRange?.end ?? fit.end;
  const comparisonViewStart=result.comparison?.viewRange?.start ?? result.comparison?.fit.start;
  const comparisonViewEnd=result.comparison?.viewRange?.end ?? result.comparison?.fit.end;
  const comparison2ViewStart=result.comparison2?.viewRange?.start ?? result.comparison2?.fit.start;
  const comparison2ViewEnd=result.comparison2?.viewRange?.end ?? result.comparison2?.fit.end;
  byId("gaussian-result").innerHTML = `
    <div class="metric-grid">
      ${metric("Fit model", gaussianMethodLabel(fit.method))}
      ${metric("Points used", formatInteger(fit.n))}
      ${metric("Points excluded", formatInteger(fit.excluded))}
      ${metric("Lots used", formatInteger(fit.lotCount))}
      ${metric("MRs used", formatInteger(fit.batchCount))}
      ${metric(fit.components?.length?"Overall mean":"Mean", fit.mean.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 }))}
      ${metric(fit.components?.length?"Overall sigma":"Sigma", fit.sigma.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 }))}
      ${metric("SSE", formatNumber(fit.sse, 2))}
      ${metric(fit.method === "robust-huber" ? "Histogram range" : "Fit range", `${formatNumber(fit.start, 3)} to ${formatNumber(fit.end, 3)}`)}
      ${fit.method === "robust-huber" ? metric("Outside histogram (still fitted)", formatInteger(fit.outsideHistogram)) + metric("Huber iterations", fit.iterations) : ""}
    </div>
    <details class="gaussian-chart-section plots-only" open><summary>Observed Histogram + Fitted Gaussian</summary>
      ${renderGaussianTimeControls(result)}
      <details open><summary>Side-by-side axes</summary><div class="gaussian-comparison-axis-controls">
        ${result.comparison?`<div class="gaussian-comparison-axis-options"><label class="choice-row"><input id="gaussian-shared-x" type="checkbox" ${result.comparisonSharedX?'checked':''}>Use same X-axis range</label><label class="choice-row"><input id="gaussian-shared-y" type="checkbox" ${result.comparisonSharedY?'checked':''}>Use same Y-axis range</label></div>`:''}
        <div class="gaussian-axis-pair-grid ${result.comparison?'has-comparison':''}">
          <fieldset><legend>Primary</legend><label>Start<input id="gaussian-view-start" type="number" step="0.1" value="${viewStart}"></label><label>End<input id="gaussian-view-end" type="number" step="0.1" value="${viewEnd}"></label></fieldset>
          ${result.comparison?`<fieldset><legend>Comparison 1</legend><label>Start<input id="gaussian-comparison-view-start" type="number" step="0.1" value="${comparisonViewStart}"></label><label>End<input id="gaussian-comparison-view-end" type="number" step="0.1" value="${comparisonViewEnd}"></label></fieldset>`:''}
          ${result.comparison2?`<fieldset><legend>Comparison 2</legend><label>Start<input id="gaussian-comparison2-view-start" type="number" step="0.1" value="${comparison2ViewStart}"></label><label>End<input id="gaussian-comparison2-view-end" type="number" step="0.1" value="${comparison2ViewEnd}"></label></fieldset>`:''}
        </div>
        <div class="compact-actions"><button id="gaussian-view-reset" type="button" class="command">Reset X axes</button><span id="gaussian-view-error" role="alert"></span></div>
      </div></details>
      <div class="lab-card" id="gaussian-lab"></div>
      ${result.comparison?`<div class="gaussian-overlay-control"><label class="choice-row"><input id="gaussian-overlay-toggle" type="checkbox" ${result.overlayVisible?'checked':''}>Show distribution overlay</label></div>
        <section id="gaussian-overlay-section" class="chart-card gaussian-overlay-card" ${result.overlayVisible?'':'hidden'}>
          <div class="assessment-plot-toolbar"><h3>${escapeHtml(result.sameParameter?result.parameter:result.parameter+" vs "+result.comparison.parameter)} · Zones ${result.zones.length===6?"1–6":result.zones.join(", ")}</h3><button id="export-gaussian-overlay-png" class="command" type="button">Export PNG</button></div>
          <canvas id="gaussian-overlay-chart" aria-label="Overlaid primary and comparison Gaussian distributions"></canvas>
        </section>`:''}
      <div class="gaussian-comparison-grid ${result.comparison?'has-comparison':''}">
        <article class="chart-card"><div class="assessment-plot-toolbar"><h3>${escapeHtml(gaussianSelectionLabel(result))}</h3><button id="export-gaussian-plot-png" class="command" type="button">Export PNG</button></div><p>N ${formatInteger(fit.n)} · Mu ${formatNumber(fit.mean,3)} · Sigma ${formatNumber(fit.sigma,3)} · Bin ${formatNumber(fit.binWidth,3)} · Range ${formatNumber(fit.start,3)} to ${formatNumber(fit.end,3)}</p>${renderGaussianComponentSelector(result,'primary')}<canvas id="gaussian-chart" aria-label="Observed histogram with fitted Gaussian curve and percentile cutoffs"></canvas></article>
        ${result.comparison?`<article class="chart-card"><div class="assessment-plot-toolbar"><h3>${escapeHtml(gaussianSelectionLabel(result.comparison))}</h3><button id="export-gaussian-comparison-png" class="command" type="button">Export PNG</button></div><p>N ${formatInteger(result.comparison.fit.n)} · Mu ${formatNumber(result.comparison.fit.mean,3)} · Sigma ${formatNumber(result.comparison.fit.sigma,3)} · Bin ${formatNumber(result.comparison.fit.binWidth,3)} · Range ${formatNumber(result.comparison.fit.start,3)} to ${formatNumber(result.comparison.fit.end,3)}</p>${renderGaussianComponentSelector(result.comparison,'comparison')}<canvas id="gaussian-comparison-chart" aria-label="Comparison parameter Gaussian plot"></canvas></article>`:''}
        ${result.comparison2?`<article class="chart-card"><div class="assessment-plot-toolbar"><h3>${escapeHtml(gaussianSelectionLabel(result.comparison2))}</h3></div><p>N ${formatInteger(result.comparison2.fit.n)} · Mu ${formatNumber(result.comparison2.fit.mean,3)} · Sigma ${formatNumber(result.comparison2.fit.sigma,3)}</p>${renderGaussianComponentSelector(result.comparison2,'comparison2')}<canvas id="gaussian-comparison2-chart" aria-label="Second comparison Gaussian plot"></canvas></article>`:''}
      </div>
      ${result.comparison&&!result.sameParameter?'<p class="gaussian-comparison-note">Each parameter uses its own automatic bin width, fitting range and X-axis. The dual-axis overlap uses normalized density to compare distribution shape.</p>':''}
    </details>
    <div class="plots-only">${renderGaussianZoneDistributions(result)}</div>
    <div class="tables-only">
      <div class="lab-card" id="lab-output"></div>
      ${fit.components?.length?`<div class="gaussian-mixture-grid ${result.comparison?'has-comparison':''}">
        ${renderGaussianMixture(fit,`Primary · ${result.parameter} components`)}
        ${result.comparison?renderGaussianMixture(result.comparison.fit,`Comparison 1 · ${result.comparison.parameter} components`):''}
        ${result.comparison2?renderGaussianMixture(result.comparison2.fit,`Comparison 2 · ${result.comparison2.parameter} components`):''}
      </div>`:''}
      ${fit.components?.length?`<div class="gaussian-mixture-batch-grid ${result.comparison?'has-comparison':''}">
        ${renderGaussianMixtureBatchTable('Primary · '+result.parameter,'primary')}
        ${result.comparison?renderGaussianMixtureBatchTable('Comparison 1 · '+result.comparison.parameter,'comparison'):''}
        ${result.comparison2?renderGaussianMixtureBatchTable('Comparison 2 · '+result.comparison2.parameter,'comparison2'):''}
      </div>`:''}
    <details class="gaussian-sigma-section" open><summary>Exact counts by sigma range</summary>
      <div class="gaussian-sigma-grid ${result.comparison?'has-comparison':''}">
        ${renderGaussianSigmaCounts(result,gaussianSelectionLabel(result))}
        ${result.comparison?renderGaussianSigmaCounts(result.comparison,gaussianSelectionLabel(result.comparison)):''}
        ${result.comparison2?renderGaussianSigmaCounts(result.comparison2,gaussianSelectionLabel(result.comparison2)):''}
      </div>
    </details>
    ${[result,result.comparison,result.comparison2].filter(Boolean).map((current,i)=>{
      const fit=current.fit;
      return `<h3>${["Primary","Comparison 1","Comparison 2"][i]} · ${escapeHtml(gaussianSelectionLabel(current))}</h3>
      ${fit.components.length?"":`<div class="table-wrap mini-table compact-table cutoff-table" data-fold-managed="true">${renderTable([
        ["Percentile cutoff", "Value"],["2.5%",fit.low25],["15%",fit.low15],["85%",fit.high15],["97.5%",fit.high25]
      ])}</div>`}
      <details open><summary>Histogram values</summary><div class="table-wrap mini-table">${renderTable([
        ["Bin","Observed","Gaussian total",...fit.components.map((_,index)=>`Component ${index+1}`)],
        ...fit.bins.map(bin=>[bin.center,bin.observed,bin.gaussian,...(bin.components || [])])
      ])}</div></details>`;
    }).join("")}
    </div>
  `;
  lab.bindGaussian(result);
  byId('export-gaussian-plot-png').addEventListener('click',()=>runAction(saveGaussianSnapshot));
  byId('export-gaussian-comparison-png')?.addEventListener('click',()=>runAction(()=>saveGaussianSnapshot(true)));
  byId('gaussian-overlay-toggle')?.addEventListener('change',event=>{
    result.overlayVisible=event.target.checked;
    byId('gaussian-overlay-section').hidden=!result.overlayVisible;
    if(result.overlayVisible)requestAnimationFrame(drawGaussianCharts);
  });
  byId('export-gaussian-overlay-png')?.addEventListener('click',()=>runAction(saveGaussianOverlaySnapshot));
  byId('gaussian-result').querySelectorAll('.gaussian-component-toggle').forEach(input=>input.addEventListener('change',event=>{
    const side=event.target.dataset.componentSide;
    const zoneMatch=side.match(/^zone-(primary|comparison|comparison2)-(\d+)$/);
    const zoneOwner=zoneMatch?.[1]==='comparison2'?result.comparison2:zoneMatch?.[1]==='comparison'?result.comparison:result;
    const selection=side==='comparison'?result.comparison:side==='comparison2'?result.comparison2:zoneMatch?zoneOwner?.zoneDistributions.find(item=>item.zone===Number(zoneMatch[2])):result;
    if(!selection)return;
    const index=Number(event.target.dataset.componentIndex);
    const selected=new Set(gaussianSelectedComponentIndexes(selection));
    if(event.target.checked)selected.add(index);else selected.delete(index);
    if(!selected.size){event.target.checked=true;return;}
    selection.componentSelection=[...selected].sort((a,b)=>a-b);
    requestAnimationFrame(drawGaussianCharts);
  }));
  byId('gaussian-result').querySelectorAll('[data-zone-tab]').forEach(button=>button.addEventListener('click',()=>{
    result.zoneDistributionTab=button.dataset.zoneTab;renderGaussianResult();
  }));
  byId('export-gaussian-zones-png')?.addEventListener('click',()=>runAction(saveGaussianZoneSnapshot));
  byId('gaussian-zone-shared-y')?.addEventListener('change',event=>{gaussianActiveZoneSelection(result).zoneSharedY=event.target.checked;requestAnimationFrame(drawGaussianCharts);});
  byId('gaussian-zone-normalized')?.addEventListener('change',event=>{gaussianActiveZoneSelection(result).zoneNormalized=event.target.checked;renderGaussianResult();});
  ['start','end'].forEach(side=>{
    byId(`gaussian-zone-x-${side}`)?.addEventListener('input',()=>updateGaussianZoneView());
    byId(`gaussian-zone-x-${side}-slider`)?.addEventListener('input',event=>{
      byId(`gaussian-zone-x-${side}`).value=event.target.value;updateGaussianZoneView();
    });
  });
  byId('gaussian-zone-x-reset')?.addEventListener('click',()=>{
    const selection=gaussianActiveZoneSelection(result);selection.zoneViewRange=gaussianZoneFullRange(selection.zoneDistributions);renderGaussianResult();
  });
  ['start','end'].forEach(side=>{
    byId(`gaussian-time-${side}`)?.addEventListener('change',event=>{
      const value=Date.parse(`${event.target.value}T00:00:00Z`),slider=byId(`gaussian-time-${side}-slider`);
      if(Number.isFinite(value)&&slider)slider.value=String(value);
    });
    byId(`gaussian-time-${side}-slider`)?.addEventListener('input',event=>{
      byId(`gaussian-time-${side}`).value=gaussianDateInput(Number(event.target.value));
    });
  });
  byId('gaussian-time-apply')?.addEventListener('click',()=>runAction(()=>refitGaussianDateRange(true)));
  byId('gaussian-time-reset')?.addEventListener('click',()=>runAction(()=>refitGaussianDateRange(false)));
  byId('gaussian-result').querySelectorAll('.gaussian-mixture-batch').forEach(details=>details.addEventListener('toggle',()=>{
    const content=details.querySelector('.gaussian-mixture-batch-content');
    if(!details.open||content.dataset.loaded)return;
    const current=details.dataset.mixtureSide==='comparison2'?result.comparison2:details.dataset.mixtureSide==='comparison'?result.comparison:result;
    content.innerHTML=renderGaussianMixtureBatchContent(current);content.dataset.loaded='true';
  }));
  requestAnimationFrame(drawGaussianCharts);
  ["start", "end"].forEach(edge => {
    byId(`gaussian-view-${edge}`).addEventListener("input",()=>updateGaussianView('primary'));
    byId(`gaussian-comparison-view-${edge}`)?.addEventListener("input",()=>updateGaussianView('comparison'));
    byId(`gaussian-comparison2-view-${edge}`)?.addEventListener("input",()=>updateGaussianView('comparison2'));
  });
  byId('gaussian-shared-x')?.addEventListener('change',event=>{
    result.comparisonSharedX=event.target.checked;
    if(result.comparisonSharedX){resetGaussianRanges(result,true);renderGaussianResult();}
  });
  byId('gaussian-shared-y')?.addEventListener('change',event=>{result.comparisonSharedY=event.target.checked;requestAnimationFrame(drawGaussianCharts);});
  byId("gaussian-view-reset").addEventListener("click", () => {
    resetGaussianRanges(result);
    renderGaussianResult();
  });
  byId("gaussian-result").querySelectorAll(".gaussian-chart-section").forEach(section => section.addEventListener("toggle", () => { if (section.open) requestAnimationFrame(drawGaussianCharts); }));
}

function drawGaussianCharts() {
  if (!state.lastGaussian) return;
  const current=state.lastGaussian,primaryFit=gaussianFitWithComponentSelection(current,current.viewRange);
  const comparisonFit=current.comparison?gaussianFitWithComponentSelection(current.comparison,current.comparison.viewRange):null;
  const comparison2Fit=current.comparison2?gaussianFitWithComponentSelection(current.comparison2,current.comparison2.viewRange):null;
  const sharedY=current.comparison&&current.comparisonSharedY?Math.max(gaussianFitPeak(primaryFit),gaussianFitPeak(comparisonFit),comparison2Fit?gaussianFitPeak(comparison2Fit):0):null;
  drawGaussian(byId("gaussian-chart"),primaryFit,"combined",undefined,{yMax:sharedY});
  if(current.comparison)drawGaussian(byId('gaussian-comparison-chart'),comparisonFit,'combined',undefined,{yMax:sharedY});
  if(current.comparison2)drawGaussian(byId('gaussian-comparison2-chart'),comparison2Fit,'combined',undefined,{yMax:sharedY,lineColor:'#69b88a'});
  if(state.lastGaussian.comparison&&state.lastGaussian.overlayVisible){
    const primary=gaussianFitWithComponentSelection(state.lastGaussian,state.lastGaussian.viewRange);
    const comparison=gaussianFitWithComponentSelection(state.lastGaussian.comparison,state.lastGaussian.comparison.viewRange);
    const comparison2=state.lastGaussian.comparison2?gaussianFitWithComponentSelection(state.lastGaussian.comparison2,state.lastGaussian.comparison2.viewRange):null;
    drawGaussianOverlay(byId('gaussian-overlay-chart'),primary,comparison,gaussianOverlayDetails(state.lastGaussian),undefined,comparison2);
  }
  const zoneSelection=gaussianActiveZoneSelection(state.lastGaussian),zoneDisplay=gaussianZoneDisplayOptions(zoneSelection);
  zoneSelection?.zoneDistributions?.forEach(item=>{
    if(item.fit)drawGaussian(byId(`gaussian-zone-chart-${item.zone}`),gaussianFitWithComponentSelection(item,zoneSelection.zoneViewRange),'combined',undefined,zoneDisplay);
  });
}

function gaussianZoneFullRange(distributions=[]) {
  const fits=distributions.map(item=>item.fit).filter(Boolean);
  return fits.length?{start:Math.min(...fits.map(fit=>fit.start)),end:Math.max(...fits.map(fit=>fit.end))}:{start:0,end:1};
}

function gaussianZoneAxisStep(range) {
  const span=Math.max(0.001,range.end-range.start);
  const raw=span/200,magnitude=10**Math.floor(Math.log10(raw));
  return Number((Math.ceil(raw/magnitude)*magnitude).toPrecision(8));
}

function updateGaussianZoneView() {
  const current=gaussianActiveZoneSelection();if(!current)return;
  const start=Number(byId('gaussian-zone-x-start')?.value),end=Number(byId('gaussian-zone-x-end')?.value),error=byId('gaussian-zone-x-error');
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start){if(error)error.textContent='End must be greater than Start.';return;}
  current.zoneViewRange={start,end};if(error)error.textContent='';
  const startSlider=byId('gaussian-zone-x-start-slider'),endSlider=byId('gaussian-zone-x-end-slider');
  if(startSlider)startSlider.value=String(start);if(endSlider)endSlider.value=String(end);
  requestAnimationFrame(drawGaussianCharts);
}

function gaussianFitPeak(fit,normalized=false) {
  const scale=normalized?100/Math.max(1,fit.histogramN || fit.n || 1):1;
  const smooth=Array.from({length:241},(_,index)=>gaussianCurveExpected(fit,fit.start+(fit.end-fit.start)*index/240)*scale);
  return Math.max(1,...fit.bins.map(bin=>bin.observed*scale),...smooth);
}

function gaussianZoneDisplayOptions(current) {
  const normalized=Boolean(current?.zoneNormalized),fits=current?.zoneDistributions?.filter(item=>item.fit).map(item=>gaussianFitWithComponentSelection(item,current.zoneViewRange)) || [];
  return {normalized,yMax:current?.zoneSharedY&&fits.length?Math.max(...fits.map(fit=>gaussianFitPeak(fit,normalized))):null};
}

function gaussianOverlayDetails(current) {
  return {
    parameter:current.parameter===current.comparison.parameter?current.parameter:`${current.parameter} vs ${current.comparison.parameter}`,
    primaryParameter:current.parameter,
    comparisonParameter:current.comparison.parameter,
    independentAxes:!current.sameParameter,
    zones:current.zones,
    primary:`${gaussianSelectionLabel(current)}${gaussianComponentLineLabel(current)}`,
    comparison:`${gaussianSelectionLabel(current.comparison)}${gaussianComponentLineLabel(current.comparison)}`,
    comparison2:current.comparison2?`${gaussianSelectionLabel(current.comparison2)}${gaussianComponentLineLabel(current.comparison2)}`:''
  };
}

function resetGaussianRanges(root,keepView=false) {
  const datasets=[root,root.comparison,root.comparison2].filter(Boolean);
  const ranges=datasets.map(s=>keepView?s.viewRange:s.fit);
  const start=Math.min(...ranges.map(r=>r.start)),end=Math.max(...ranges.map(r=>r.end));
  datasets.forEach((s,i)=>s.viewRange=root.comparisonSharedX?{start,end}:{start:ranges[i].start,end:ranges[i].end});
}

function updateGaussianView(side='primary') {
  const current = state.lastGaussian;
  if (!current) return;
  const prefix=side==='comparison'?'gaussian-comparison-view':side==='comparison2'?'gaussian-comparison2-view':'gaussian-view';
  const startInput = byId(`${prefix}-start`), endInput = byId(`${prefix}-end`);
  const start = Number(startInput.value), end = Number(endInput.value);
  const valid = startInput.value !== "" && endInput.value !== "" && Number.isFinite(start) && Number.isFinite(end) && end > start && Number.isFinite(end - start);
  startInput.setAttribute("aria-invalid", String(!valid)); endInput.setAttribute("aria-invalid", String(!valid));
  byId("gaussian-view-error").textContent = valid ? "" : "Enter a finite start smaller than the end.";
  if (!valid) return;
  for(const [key,item] of [['primary',current],['comparison',current.comparison],['comparison2',current.comparison2]]){
    if(!item||(!current.comparisonSharedX&&key!==side))continue;
    item.viewRange={start,end};
    if(key===side)continue;
    const target=key==='primary'?'gaussian-view':'gaussian-'+key+'-view';
    byId(target+'-start').value=String(start);byId(target+'-end').value=String(end);
  }
  requestAnimationFrame(drawGaussianCharts);
}

function selectedGaussianExtremes() {
  const side = byId("gaussian-extreme-side").value;
  return state.lastGaussian?.extremes.records.filter(record => side === "Both" || record.side === side) || [];
}

function gaussianExtremesTable(records) {
  return [["Source sheet", "Source row", "Source cell", "Lot", "N / MR", "Zone", "Parameter", "Value", "Z-score (fit)", "Classification", "Mu", "Sigma", "Sigma multiplier"],
    ...records.map(record => [record.source, record.sourceRow, record.sourceCell, record.lot, record.batch, record.zone, record.parameter, record.value, record.zScore, `${record.side} extreme`, record.mean, record.sigma, record.multiplier])];
}

function renderGaussianExtremes() {
  const current = state.lastGaussian;
  if (!current) return;
  const { extremes } = current, records = selectedGaussianExtremes();
  byId("gaussian-extremes").innerHTML = `<div class="metric-grid">${metric("Low extremes", extremes.lowCount)}${metric("High extremes", extremes.highCount)}
    ${metric("Lower boundary", formatNumber(extremes.lower, 2))}${metric("Upper boundary", formatNumber(extremes.upper, 2))}</div>
    <h3>Extreme Cases</h3>${records.length ? `<div class="table-wrap">${renderTable(gaussianExtremesTable(records))}</div>` : '<p class="empty-state">No extreme cases for the selected side.</p>'}`;
}

function exportGaussianExtremes() {
  const current = state.lastGaussian;
  if (!current) throw new Error("Refresh the Gaussian fit before exporting extremes.");
  const records = selectedGaussianExtremes(), side = byId("gaussian-extreme-side").value;
  const table = [["Gaussian extreme cases"], ["Fit method", current.fit.method], ["Source", current.source], ["Data scope", current.scope], ["Lot",current.selectedLot || 'All selected'], ["Fit snapshot", current.savedAt],
    ["Parameter", current.parameter], ["Zones", current.zones.join(", ")], ["Side", side], ["Fit N", current.fit.n], ["Mu", current.fit.mean], ["Sigma", current.fit.sigma],
    ["Sigma multiplier", current.extremes.multiplier], ["Lower boundary", current.extremes.lower], ["Upper boundary", current.extremes.upper], ["Exported measurements", records.length], [],
    ...gaussianExtremesTable(records), ...(records.length ? [] : [["No extreme cases for the selected side."]])];
  const index = state.gaussianExtremeExports.length + 1;
  const name = `Gaussian_Extremes${index > 1 ? `_${index}` : ""}`;
  const workbook = getXlsx().utils.book_new();
  appendSheet(workbook, name, table);
  getXlsx().writeFile(workbook, `${baseFileName()}_${name}.xlsx`);
  state.gaussianExtremeExports.push({ name, table });
  setStatus(`Exported ${records.length} extreme measurements (${side}).`, false, true);
}

function saveGaussianSnapshot(secondary = false) {
  const root = state.lastGaussian;
  const current = secondary ? root?.comparison : root;
  const histogram = byId(secondary?'gaussian-comparison-chart':"gaussian-chart");
  if (!current || !histogram) throw new Error("Run a Gaussian fit before saving a snapshot.");
  drawGaussianCharts();
  const canvas = document.createElement("canvas");
  const chartWidth = 1600;
  const tableWidth = 620, gap = 36, margin = 36;
  const fit = current.fit;
  const rows = [
    ["Parameter", current.parameter],
    ["Fit method", gaussianMethodLabel(fit.method)],
    ["Bin width", formatNumber(fit.binWidth, 6)],
    ["Histogram range", `${formatNumber(fit.start, 6)} to ${formatNumber(fit.end, 6)}`],
    ["Points used", formatInteger(fit.n)],
    ["Lots used", formatInteger(fit.lotCount)],
    ["MRs used", formatInteger(fit.batchCount)],
    ["Mean", fit.mean.toFixed(3)],
    ["Sigma", fit.sigma.toFixed(3)],
    ["Within Mu +/- 1 Sigma", `${formatInteger(current.sigmaCounts.within1)} (${formatNumber(current.sigmaCounts.within1/current.sigmaCounts.n*100,1)}%)`],
    ["Within Mu +/- 2 Sigma", `${formatInteger(current.sigmaCounts.within2)} (${formatNumber(current.sigmaCounts.within2/current.sigmaCounts.n*100,1)}%)`],
    ["Zones", current.zones.join(", ")],
    ...(fit.components.length?[["Sum components",gaussianSelectedComponentIndexes(current).map(index=>`C${index+1}`).join(" + ")]]:[]),
    ...fit.components.flatMap((component,index)=>[[`Component ${index+1} weight`,`${formatNumber(component.weight*100,1)}%`],[`Component ${index+1} mean`,formatNumber(component.mean,3)],[`Component ${index+1} sigma`,formatNumber(component.sigma,3)]]),
    ...(fit.components.length?[["Mixture AIC",formatNumber(fit.aic,2)],["Mixture BIC",formatNumber(fit.bic,2)]]:[])
  ];
  const rowHeight=52,chartHeight = Math.max(900,(rows.length + 1) * rowHeight);
  const exportChart = document.createElement("canvas");
  const exportRange=current.viewRange || root.viewRange;
  const primaryExportFit=gaussianFitWithComponentSelection(root,root.viewRange);
  const comparisonExportFit=root.comparison?gaussianFitWithComponentSelection(root.comparison,root.comparison.viewRange):null;
  const sharedY=root.comparison&&root.comparisonSharedY?Math.max(gaussianFitPeak(primaryExportFit),gaussianFitPeak(comparisonExportFit),root.comparison2?gaussianFitPeak(root.comparison2.fit):0):null;
  if (!renderEdited(histogram,exportChart,{width:chartWidth,height:chartHeight})) drawGaussian(exportChart,gaussianFitWithComponentSelection(current,exportRange),"combined",{width:chartWidth,height:chartHeight},{yMax:sharedY,highContrast:true});
  canvas.width = chartWidth + tableWidth + gap + margin * 2;
  canvas.height = Math.max(chartHeight, (rows.length + 1) * rowHeight) + 110;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#101820"; ctx.font = "bold 28px sans-serif";
  ctx.fillText("Observed Histogram + Fitted Gaussian", margin, 38);
  ctx.drawImage(exportChart, margin, 70, chartWidth, chartHeight);
  const tableX = margin + chartWidth + gap;
  const tableRows = [["Setting", "Value"], ...rows];
  tableRows.forEach(([label, value], index) => {
    const y = 70 + index * rowHeight;
    ctx.fillStyle = index === 0 ? "#e8eef1" : index % 2 ? "#ffffff" : "#f5f7f8";
    ctx.fillRect(tableX, y, tableWidth, rowHeight);
    ctx.strokeStyle = "#cbd5dc";
    ctx.strokeRect(tableX, y, tableWidth, rowHeight);
    ctx.beginPath(); ctx.moveTo(tableX + 250, y); ctx.lineTo(tableX + 250, y + rowHeight); ctx.stroke();
    ctx.fillStyle = "#101820";
    ctx.font = index === 0 ? "bold 23px sans-serif" : "22px sans-serif";
    ctx.fillText(label, tableX + 14, y + 34, 224);
    ctx.fillText(String(value), tableX + 264, y + 34, tableWidth - 278);
  });
  const stamp = new Date();
  const fileName = `${baseFileName()}_${safeFilePart(current.sourceLabel || current.source)}_${safeFilePart(current.parameter)}_Gaussian_${fileDateStamp(stamp)}.png`;
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  state.gaussianSnapshots.push({
    fileName,
    savedAt: stamp.toISOString(),
    parameter: current.parameter,
    zones: current.zones.join(", "),
    scope: current.scope,
    n: current.fit.n,
    mean: current.fit.mean,
    sigma: current.fit.sigma
  });
  renderGaussianSnapshots();
  setStatus(`Saved ${fileName}.`, false, true);
}

function saveGaussianOverlaySnapshot() {
  if (exportEdited('gaussian-overlay-chart')) return;
  const current=state.lastGaussian;
  if(!current?.comparison)throw new Error("Select a comparison Lot or worksheet before exporting an overlap plot.");
  const canvas=document.createElement("canvas");
  const primary=gaussianFitWithComponentSelection(current,current.viewRange);
  const comparison=gaussianFitWithComponentSelection(current.comparison,current.comparison.viewRange);
  const comparison2=current.comparison2?gaussianFitWithComponentSelection(current.comparison2,current.comparison2.viewRange):null;
  drawGaussianOverlay(canvas,primary,comparison,gaussianOverlayDetails(current),{width:1400,height:820},comparison2);
  const fileName=`${baseFileName()}_${safeFilePart(current.parameter)}_vs_${safeFilePart(current.comparison.parameter)}_${safeFilePart(current.selectedLot || 'Primary')}_vs_${safeFilePart(current.comparison.selectedLot || 'Comparison')}_Gaussian_Overlap_${fileDateStamp(new Date())}.png`;
  const link=document.createElement("a");link.href=canvas.toDataURL("image/png");link.download=fileName;document.body.append(link);link.click();link.remove();
  setStatus(`Saved ${fileName}.`,false,true);
}

function saveGaussianZoneSnapshot() {
  const root=state.lastGaussian,current=gaussianActiveZoneSelection(root),side=current===root?.comparison2?'Comparison2':current===root?.comparison?'Comparison':'Primary';
  if(!current?.zoneDistributions?.some(item=>item.fit))throw new Error('Run Gaussian fit with Individual Zone distributions selected before exporting.');
  const columns=3,rows=2,cardWidth=620,cardHeight=500,gap=18,margin=24,headerHeight=82;
  const canvas=document.createElement('canvas');
  canvas.width=margin*2+columns*cardWidth+(columns-1)*gap;
  canvas.height=headerHeight+margin+rows*cardHeight+(rows-1)*gap;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#172231';ctx.font='bold 24px sans-serif';
  ctx.fillText(`${side} · Individual Zone distributions · ${current.parameter}`,margin,32,canvas.width-margin*2);
  ctx.fillStyle='#526579';ctx.font='16px sans-serif';
  ctx.fillText(`${current.sourceLabel || current.source}${current.selectedLot?` · Lot ${current.selectedLot}`:''} · ${current.scope} · ${current.fit.method} · X ${formatNumber(current.zoneViewRange.start,2)} to ${formatNumber(current.zoneViewRange.end,2)} · ${current.zoneNormalized?'Normalized %':'Counts'}${current.zoneSharedY?' · Shared Y-axis':''}`,margin,60,canvas.width-margin*2);
  const zoneDisplay=gaussianZoneDisplayOptions(current);
  current.zoneDistributions.forEach((item,index)=>{
    const column=index%columns,row=Math.floor(index/columns),x=margin+column*(cardWidth+gap),y=headerHeight+row*(cardHeight+gap);
    ctx.fillStyle='#fff';ctx.fillRect(x,y,cardWidth,cardHeight);ctx.strokeStyle='#cbd5dc';ctx.lineWidth=1;ctx.strokeRect(x,y,cardWidth,cardHeight);
    ctx.fillStyle='#172231';ctx.font='bold 18px sans-serif';ctx.fillText(`Zone ${item.zone}`,x+12,y+25,cardWidth-24);
    if(!item.fit){ctx.fillStyle='#526579';ctx.font='15px sans-serif';ctx.fillText(item.error || 'No usable numeric data.',x+12,y+52,cardWidth-24);return;}
    ctx.fillStyle='#526579';ctx.font='14px sans-serif';
    ctx.fillText(`N ${formatInteger(item.fit.n)} · Mu ${formatNumber(item.fit.mean,3)} · Sigma ${formatNumber(item.fit.sigma,3)}${item.fit.components.length?` · Green ${gaussianSelectedComponentIndexes(item).map(component=>`C${component+1}`).join(' + ')}`:''}`,x+12,y+48,cardWidth-24);
    const chart=document.createElement('canvas');
    if (!renderEdited(byId(`gaussian-zone-chart-${item.zone}`),chart,{width:cardWidth-20,height:cardHeight-66,ratio:2})) drawGaussian(chart,gaussianFitWithComponentSelection(item,current.zoneViewRange),'combined',{width:cardWidth-20,height:cardHeight-66},zoneDisplay);
    ctx.drawImage(chart,x+10,y+58,cardWidth-20,cardHeight-66);
  });
  const fileName=`${baseFileName()}_${safeFilePart(current.parameter)}_${side}_Gaussian_Zones_3x2_${fileDateStamp(new Date())}.png`;
  const link=document.createElement('a');link.href=canvas.toDataURL('image/png');link.download=fileName;document.body.append(link);link.click();link.remove();
  setStatus(`Saved ${fileName}.`,false,true);
}

function renderGaussianSnapshots() {
  const container = byId("gaussian-snapshots");
  if (!container) return;
  if (!state.gaussianSnapshots.length) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = `<div class="section-heading"><h2>Saved Snapshots</h2></div>
    <div class="table-wrap snapshot-table">${renderTable([
      ["Saved", "Parameter", "Zones", "File"],
      ...state.gaussianSnapshots.map((item) => [formatDateTime(item.savedAt), item.parameter, item.zones, item.fileName])
    ])}</div>`;
}

async function createTrend() {
  const parameter = byId("trend-parameter").value;
  if (!parameter) throw new Error("Select a trend parameter.");
  const dateLookup = await loadTrendDateLookup();
  const scope = byId("trend-data-scope").value;
  const result = buildParameterTrend(
    state.headers,
    rowsForAnalysis("trend-data-scope"),
    parameter,
    dateLookup,
    {
      startDate: byId("trend-start").value,
      endDate: byId("trend-end").value,
      rollingWindow: requiredNumber("trend-window")
    }
  );
  state.lastTrend = { scope, result };
  renderTrendResult();
  setStatus(
    `Parameter trend: ${formatInteger(result.batches.length)} MRs, ${formatInteger(result.lots.length)} lots, ${formatInteger(result.fallbackCount)} fallback dates.`,
    false,
    true
  );
}

// Excel serial dates represent local calendar dates. Reading them as JS Dates
// and formatting in UTC can otherwise move midnight to the previous day.
function productionDateLookup(workbook) {
  const table=readWorkbookSheet(workbook,"Auswertung");
  if(workbook.Workbook?.WBProps?.date1904){
    const header=table.slice(0,30).find(row=>headerIndex(row,"Probenzeit")>=0);
    if(header){
      const col=headerIndex(header,"Probenzeit");
      for(const row of table)if(typeof row[col]==="number")row[col]+=1462;
    }
  }
  return buildTrendDateLookup(table);
}

async function loadTrendDateLookup() {
  if (state.trendDateLookup instanceof Map) return state.trendDateLookup;
  if(combinedContext.active){
    setStatus('Reading production dates from selected workbooks...');await yieldToBrowser();
    const merged=new Map(),XLSX=getXlsx();
    for(const id of combinedContext.selectedIds){
      const entry=workbookLibrary.get(id),data=entry?.saved?.state?.originalData;
      if(!data)continue;
      const rawWorkbook=XLSX.read(data.slice(0),{type:'array',cellDates:false,cellFormula:true,cellHTML:false,cellText:true,dense:false,sheets:['Auswertung']});
      for(const [key,date] of productionDateLookup(rawWorkbook)){
        const existing=merged.get(key);if(!Number.isFinite(existing) || date<existing)merged.set(key,date);
      }
    }
    state.trendDateLookup=merged;return merged;
  }
  if (!state.originalData) throw new Error("Open a workbook first.");
  setStatus("Reading Auswertung production dates...");
  await yieldToBrowser();
  const XLSX = getXlsx();
  const rawWorkbook = XLSX.read(state.originalData.slice(0), {
    type: "array",
    cellDates: false,
    cellFormula: true,
    cellHTML: false,
    cellText: true,
    dense: false,
    sheets: ["Auswertung"]
  });
  state.trendDateLookup = productionDateLookup(rawWorkbook);
  return state.trendDateLookup;
}

function renderTrendResult() {
  const current = state.lastTrend;
  if (!current) return;
  const trend = current.result;
  const dateSource = trend.lookupCount
    ? trend.fallbackCount ? "Auswertung + fallback" : "Auswertung"
    : "Lot-code fallback";
  const regionalCharts = trend.regional ? `
    <article class="chart-card">
      <div class="assessment-plot-toolbar"><h3>Zone Values</h3><button class="command" type="button" data-trend-export="zone">Export PNG</button></div>
      <div class="chart-key">${ZONES.map((zone, index) => `<label><input type="checkbox" data-trend-zone="${zone}" checked> <span style="--key-color:${TREND_COLORS[index]}">Zone ${zone}</span></label>`).join("")}</div>
      <canvas id="trend-zone-chart" aria-label="Zone values over production time"></canvas>
    </article>
    <article class="chart-card">
      <h3>Persistent Zone Bias</h3>
      <p>Average difference between each zone and its MR mean. Positive means higher; negative means lower. Error bars show the 95% confidence interval. An interval excluding zero indicates a consistent offset, not necessarily an out-of-spec result.</p>
      <canvas id="trend-bias-chart" aria-label="Zone value minus MR mean"></canvas>
    </article>` : "";
  const biasTable = trend.regional ? `
    <div class="section-heading"><h2>Zone Bias</h2></div>
    <div class="table-wrap bias-table">${renderTable([
      ["Zone", "MRs", "Mean value", "Mean bias", "Bias SD", "95% CI low", "95% CI high", "Signal"],
      ...trend.zoneBias.map((item) => [
        `Zone ${item.zone}`, item.n, item.meanValue, item.meanBias, item.biasSigma, item.ciLow, item.ciHigh, item.signal
      ])
    ])}</div>` : "";
  byId("trend-result").innerHTML = `
    <div class="metric-grid">
      ${metric("MRs", formatInteger(trend.batches.length))}
      ${metric("Lots", formatInteger(trend.lots.length))}
      ${metric("Fallback dates", formatInteger(trend.fallbackCount))}
      ${metric("Date source", dateSource)}
      ${metric("Lot center", formatNumber(trend.lotCenter, 4))}
      ${metric("Lot sigma", formatNumber(trend.lotSigma, 4))}
      ${metric("MR center", formatNumber(trend.batchCenter, 4))}
      ${metric("MR sigma", formatNumber(trend.batchSigma, 4))}
    </div>
    <details class="plots-only" open><summary>Time range</summary><div class="gaussian-axis-controls">
      <label>Start date<input id="trend-view-start" type="date"></label>
      <label>End date<input id="trend-view-end" type="date"></label>
      <input id="trend-view-start-slider" type="range" aria-label="Trend start date" step="86400000">
      <input id="trend-view-end-slider" type="range" aria-label="Trend end date" step="86400000">
      <button id="trend-view-reset" type="button" class="command">Reset time range</button>
      <span id="trend-view-error" role="alert"></span>
    </div></details>
    <div class="trend-chart-grid plots-only">
      <article class="chart-card">
        <div class="assessment-plot-toolbar"><h3>Lot Mean</h3><button class="command" type="button" data-trend-export="lot">Export PNG</button></div>
        ${chartLegend(lotTrendLegend())}
        <canvas id="trend-lot-chart" aria-label="Lot mean over production time"></canvas>
      </article>
      <article class="chart-card">
        <h3>MR Mean and Rolling Trend</h3>
        <div class="chart-key">${[["batch", "MR mean", TREND_COLORS[0]], ["rolling", `Rolling ${trend.rollingWindow}`, TREND_COLORS[2]], ["center", "Center", TREND_COLORS[1]], ["limits", "+/-2 SD", TREND_COLORS[3]]].map(([key, label, color]) => `<label><input type="checkbox" data-trend-series="${key}" checked> <span style="--key-color:${color}">${label}</span></label>`).join("")}</div>
        <canvas id="trend-batch-chart" aria-label="MR mean and rolling trend over production time"></canvas>
      </article>
      ${regionalCharts}
    </div>
    <div class="tables-only"><div class="section-heading"><h2>Lot Trend Values</h2></div>
    <div class="table-wrap">${renderTable([
      ["Date", "Lot", "Mean", "Sigma", "N values", "Center", "+2 SD", "-2 SD"],
      ...trend.lots.map((item) => [
        formatTrendDate(item.date), item.lot, item.mean, item.sigma, item.n,
        trend.lotCenter, trend.lotCenter + 2 * trend.lotSigma, trend.lotCenter - 2 * trend.lotSigma
      ])
    ])}</div>
    ${biasTable}</div>
  `;
  const dates = [...trend.lots, ...trend.batches].map(item => item.date).filter(Number.isFinite);
  const day = 86400000;
  const extent = dates.reduce((range, date) => ({ min: Math.min(range.min, date), max: Math.max(range.max, date) }), { min: Infinity, max: -Infinity });
  const first = Math.floor(extent.min / day) * day;
  const last = Math.floor(extent.max / day) * day;
  const isoDate = value => new Date(value).toISOString().slice(0, 10);
  const updateTimeRange = () => {
    const start = Date.parse(byId("trend-view-start").value);
    const end = Date.parse(byId("trend-view-end").value);
    const valid = Number.isFinite(start) && Number.isFinite(end) && start <= end;
    byId("trend-view-error").textContent = valid ? "" : "Enter an end date on or after the start date.";
    for (const side of ["start", "end"]) byId(`trend-view-${side}`).setAttribute("aria-invalid", String(!valid));
    if (!valid) return;
    state.lastTrend.viewRange = { min: start, max: end + day - 1 };
    for (const side of ["start", "end"]) {
      const slider = byId(`trend-view-${side}-slider`);
      slider.min = Math.min(first, start);
      slider.max = Math.max(last, end, first + day);
      slider.value = side === "start" ? start : end;
    }
    drawTrendCharts();
  };
  const resetTimeRange = () => {
    byId("trend-view-start").value = isoDate(first);
    byId("trend-view-end").value = isoDate(last);
    updateTimeRange();
  };
  if (dates.length) {
    for (const side of ["start", "end"]) {
      byId(`trend-view-${side}`).addEventListener("input", updateTimeRange);
      byId(`trend-view-${side}-slider`).addEventListener("input", event => {
        byId(`trend-view-${side}`).value = isoDate(Number(event.target.value));
        updateTimeRange();
      });
    }
    byId("trend-view-reset").addEventListener("click", resetTimeRange);
    resetTimeRange();
  }
  requestAnimationFrame(drawTrendCharts);
  byId("trend-result").querySelectorAll("[data-trend-series], [data-trend-zone]").forEach(input => input.addEventListener("change", drawTrendCharts));
  byId("trend-result").querySelectorAll("[data-trend-export]").forEach(button => {
    button.addEventListener("click", () => runAction(() => exportTrendPng(button.dataset.trendExport)));
  });
}

function chartLegend(items) {
  return `<div class="chart-key">${items.map(([label, color]) =>
    `<span style="--key-color:${color}">${escapeHtml(label)}</span>`
  ).join("")}</div>`;
}

function syncPeriodMode() {
  const mode = byId("period-mode").value;
  const lotDatasetA = mode === "lot-vs-period" || mode === "lot-vs-lot";
  const lotDatasetB = mode === "lot-vs-lot";
  byId("period-a-period").hidden = lotDatasetA;
  byId("period-a-lot").hidden = !lotDatasetA;
  byId("period-b-period").hidden = lotDatasetB;
  byId("period-b-lot").hidden = !lotDatasetB;
  byId("period-c-period").hidden = mode !== "three-periods";
  byId("period-lot").disabled = !lotDatasetA || !byId("period-lot").options.length;
  byId("period-lot-b").disabled = !lotDatasetB || byId("period-lot-b").options.length === 0;
  ["period-a-start", "period-a-end"].forEach((id) => { byId(id).disabled = lotDatasetA; });
  ["period-b-start", "period-b-end"].forEach((id) => { byId(id).disabled = lotDatasetB; });
  ["period-c-start", "period-c-end"].forEach((id) => { byId(id).disabled = mode !== "three-periods"; });
}

function syncPeriodLots() {
  const previousA = byId("period-lot").value;
  const lots = eligibleLots();
  const lotA = lots.includes(previousA) ? previousA : lots[0];
  fillSelect(byId("period-lot"), lots, lotA);
  const lotBOptions = lots.filter((lot) => text(lot).toUpperCase() !== text(lotA).toUpperCase());
  const previousB = byId("period-lot-b").value;
  fillSelect(byId("period-lot-b"), lotBOptions, lotBOptions.includes(previousB) ? previousB : lotBOptions[0]);
  syncPeriodMode();
}

async function createPeriodComparison() {
  const selectedParameter = byId("period-parameter").value;
  const parameters = selectedParameter === "All parameters" ? state.v90Parameters : [selectedParameter];
  if (!parameters.length) throw new Error("No V90 parameters are available.");
  const comparisonMode = byId("period-mode").value;
  setStatus(comparisonMode === "lot-vs-lot" ? "Creating the Lot comparison..." : "Reading production dates and creating the comparison...");
  const dateLookup = comparisonMode === "lot-vs-lot" ? new Map() : await loadTrendDateLookup();
  const options = {
    mode: comparisonMode,
    lotA: byId("period-lot").value,
    lotB: byId("period-lot-b").value,
    aStart: byId("period-a-start").value,
    aEnd: byId("period-a-end").value,
    bStart: byId("period-b-start").value,
    bEnd: byId("period-b-end").value,
    cStart: byId("period-c-start").value,
    cEnd: byId("period-c-end").value
  };
  const rows = rowsForAnalysis("period-data-scope");
  const results = [];
  const skipped = [];
  for (const parameter of parameters) {
    try {
      results.push(buildPeriodComparison(state.headers, rows, parameter, dateLookup, options));
    } catch (error) {
      if (parameters.length === 1) throw error;
      skipped.push(`${parameter}: ${error.message}`);
    }
    if (parameters.length > 4) await yieldToBrowser();
  }
  if (!results.length) throw new Error(skipped[0] || "No parameter comparison could be created.");
  state.lastPeriod = {
    results,
    skipped,
    plot: byId("period-plot").value,
    scope: byId("period-data-scope").value,
    mode: options.mode
  };
  renderPeriodResult();
  byId("save-period-plot").disabled = false;
  setStatus(
    `${formatInteger(results.length)} period comparison plot(s) created${skipped.length ? `; ${formatInteger(skipped.length)} parameter(s) had no values` : ""}.`,
    false,
    true
  );
}

function renderPeriodResult() {
  const current = state.lastPeriod;
  if (!current) return;
  const normalized = current.plot === "normalized";
  const cards = current.results.map((result, index) => {
    const rows = periodComparisonRows(result);
    return `<article class="chart-card period-chart-card">
      <h3>${escapeHtml(result.parameter)}</h3>
      <div class="plots-only">${chartLegend(result.datasets.map((dataset, colorIndex) => [dataset.key, TREND_COLORS[colorIndex]]))}</div>
      <p class="chart-caption">${result.datasets.map((dataset) => `${dataset.key}: ${dataset.label}`).map(escapeHtml).join(" | ")}</p>
      <canvas class="plots-only" id="period-chart-${index}" aria-label="${escapeHtml(result.parameter)} period comparison"></canvas>
      <details class="tables-only" open>
        <summary>Comparison values</summary>
        <div class="table-wrap mini-table">${renderTable(rows)}</div>
      </details>
    </article>`;
  }).join("");
  byId("period-result").innerHTML = `
    <div class="metric-grid">
      ${metric("Plots", formatInteger(current.results.length))}
      ${metric("Plot type", normalized ? "Normalized" : "Mean +/- SD")}
      ${metric("Data scope", current.scope === "all" ? "All lots" : "Filtered")}
      ${metric("Skipped", formatInteger(current.skipped.length))}
    </div>
    ${current.skipped.length ? `<details class="skipped-list"><summary>Parameters without comparison data</summary><p>${current.skipped.map(escapeHtml).join("<br>")}</p></details>` : ""}
    <div class="period-chart-grid">${cards}</div>
  `;
  requestAnimationFrame(drawPeriodCharts);
}

function periodComparisonRows(result) {
  const header = ["Zone"];
  result.datasets.forEach((dataset) => header.push(`${dataset.key} N`, `${dataset.key} Mean`, `${dataset.key} SD`, `${dataset.key} Normalized`));
  const zoneIndexes = result.regional ? [0, 1, 2, 3, 4, 5, 6] : [6];
  return [header, ...zoneIndexes.map((zoneIndex) => {
    const row = [zoneIndex < 6 ? `Zone ${zoneIndex + 1}` : "All"];
    result.datasets.forEach((dataset) => {
      const stats = dataset.stats[zoneIndex];
      row.push(stats.n, stats.mean, stats.sigma, stats.normalized);
    });
    return row;
  })];
}

function drawPeriodCharts() {
  const current = state.lastPeriod;
  if (!current) return;
  current.results.forEach((result, index) => drawPeriodChart(byId(`period-chart-${index}`), result, current.plot));
}

function drawPeriodChart(canvas, result, plotType) {
  if (renderEdited(canvas)) return;
  if (!canvas) return;
  const zoneIndexes = result.regional ? [0, 1, 2, 3, 4, 5, 6] : [6];
  const normalized = plotType === "normalized";
  const values = result.datasets.flatMap((dataset) => zoneIndexes.flatMap((zoneIndex) => {
    const item = dataset.stats[zoneIndex];
    return normalized ? [item.normalized] : [item.mean - item.sigma, item.mean + item.sigma];
  })).filter(Number.isFinite);
  if (!values.length) return;
  const { ctx, width, height, colors } = setupCanvas(canvas);
  const yExtent = integerChartAxis(normalized ? [...values, 1] : values);
  const pad = { left: 50, right: 12, top: 14, bottom: 42 };
  ctx.font = "14px Aptos, Calibri, Arial, sans-serif";
  pad.left = Math.max(pad.left, ...yExtent.ticks.map((value) => ctx.measureText(formatInteger(value)).width + 12));
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const yScale = (value) => pad.top + plotHeight - (value - yExtent.min) / (yExtent.max - yExtent.min) * plotHeight;
  ctx.clearRect(0, 0, width, height);
  if (normalized) {
    drawTrendGrid(ctx, pad, width, height, colors, yExtent);
  }
  else {
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = 1;
    yExtent.ticks.forEach((value) => {
      const y = yScale(value);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(width - pad.right, y);
      ctx.stroke();
    });
    drawFrame(ctx, pad, width, height, colors);
  }
  const slot = plotWidth / zoneIndexes.length;
  if (normalized) {
    result.datasets.forEach((dataset, datasetIndex) => {
      ctx.beginPath();
      zoneIndexes.forEach((zoneIndex, index) => {
        const value = dataset.stats[zoneIndex].normalized;
        if (!Number.isFinite(value)) return;
        const x = pad.left + slot * (index + 0.5);
        const y = yScale(value);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = TREND_COLORS[datasetIndex];
      ctx.lineWidth = 2;
      ctx.stroke();
      zoneIndexes.forEach((zoneIndex, index) => {
        const value = dataset.stats[zoneIndex].normalized;
        if (!Number.isFinite(value)) return;
        ctx.beginPath();
        ctx.arc(pad.left + slot * (index + 0.5), yScale(value), 3, 0, Math.PI * 2);
        ctx.fillStyle = TREND_COLORS[datasetIndex];
        ctx.fill();
      });
    });
  } else {
    const groupWidth = slot * 0.72;
    const barWidth = groupWidth / result.datasets.length;
    result.datasets.forEach((dataset, datasetIndex) => zoneIndexes.forEach((zoneIndex, index) => {
      const item = dataset.stats[zoneIndex];
      if (!Number.isFinite(item.mean)) return;
      const x = pad.left + slot * index + (slot - groupWidth) / 2 + datasetIndex * barWidth;
      const zeroY = yScale(Math.min(yExtent.max, Math.max(0, yExtent.min)));
      const meanY = yScale(item.mean);
      ctx.fillStyle = TREND_COLORS[datasetIndex];
      ctx.globalAlpha = 0.78;
      ctx.fillRect(x + 1, Math.min(zeroY, meanY), Math.max(2, barWidth - 2), Math.abs(zeroY - meanY));
      ctx.globalAlpha = 1;
      if (Number.isFinite(item.sigma)) {
        const centerX = x + barWidth / 2;
        const top = yScale(item.mean + item.sigma);
        const bottom = yScale(item.mean - item.sigma);
        ctx.strokeStyle = TREND_COLORS[datasetIndex];
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(centerX, top);
        ctx.lineTo(centerX, bottom);
        ctx.moveTo(centerX - 3, top);
        ctx.lineTo(centerX + 3, top);
        ctx.moveTo(centerX - 3, bottom);
        ctx.lineTo(centerX + 3, bottom);
        ctx.stroke();
      }
    }));
  }
  ctx.fillStyle = colors.muted;
  ctx.font = "14px Aptos, Calibri, Arial, sans-serif";
  ctx.textAlign = "center";
  zoneIndexes.forEach((zoneIndex, index) => ctx.fillText(zoneIndex < 6 ? `Z${zoneIndex + 1}` : "All", pad.left + slot * (index + 0.5), height - 15));
  if (!normalized) {
    ctx.textAlign = "right";
    yExtent.ticks.forEach((value) => ctx.fillText(formatInteger(value), pad.left - 7, yScale(value) + 4));
  }
}

function savePeriodPlot() {
  const current = state.lastPeriod;
  const canvases = current ? current.results.map((_, index) => byId(`period-chart-${index}`)).filter(Boolean) : [];
  if (!canvases.length) throw new Error("Create a period comparison before saving the plot.");
  let canvas = canvases[0];
  if (canvases.length > 1) {
    const columns = 2;
    const cellWidth = 600;
    const cellHeight = 390;
    canvas = document.createElement("canvas");
    canvas.width = cellWidth * columns;
    canvas.height = cellHeight * Math.ceil(canvases.length / columns);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    canvases.forEach((source, index) => {
      const x = index % columns * cellWidth;
      const y = Math.floor(index / columns) * cellHeight;
      ctx.fillStyle = "#162433";
      ctx.font = "700 18px Aptos, Calibri, Arial, sans-serif";
      ctx.fillText(current.results[index].parameter, x + 12, y + 24);
      ctx.drawImage(source, x + 8, y + 32, cellWidth - 16, cellHeight - 40);
    });
  }
  const parameter = current.results.length === 1 ? safeFilePart(current.results[0].parameter) : "All_Parameters";
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = `${baseFileName()}_Period_Comparison_${parameter}_${fileDateStamp(new Date())}.png`;
  document.body.append(link);
  link.click();
  link.remove();
}

function createReleaseSummary() {
  const selectedLot = byId("release-lot").value;
  if (!selectedLot) throw new Error("Select the Lot to release.");
  const useFiltered = byId("release-reference").value === "filtered";
  const result = buildLotReleaseSummary(
    state.headers,
    dataRows(),
    useFiltered ? filteredRows() : analysisRows(),
    selectedLot,
    requiredNumber("release-monitor"),
    requiredNumber("release-not-ok")
  );
  state.lastRelease = { result, reference: useFiltered ? "Filtered rows" : "All historical rows" };
  renderReleaseResult();
  byId("download-release").disabled = false;
  setStatus(`Lot ${selectedLot} release status: ${result.overall}.`, result.overall === "NOT OK", result.overall === "OK");
}

function renderReleaseResult() {
  const current = state.lastRelease;
  if (!current) return;
  const result = current.result;
  byId("release-result").innerHTML = `
    <div class="metric-grid">
      ${metricHtml("Overall", statusBadge(result.overall))}
      ${metric("Not OK", formatInteger(result.counts.notOk))}
      ${metric("Monitor", formatInteger(result.counts.monitor))}
      ${metric("No history", formatInteger(result.counts.noHistory))}
    </div>
    <p class="result-note">Reference: ${escapeHtml(current.reference)}; selected Lot excluded.</p>
    ${resultBars([{title:"Lot "+result.selectedLot+" · Parameters by status", rows:[
      {label:"OK",value:result.results.length-result.counts.notOk-result.counts.monitor-result.counts.noHistory,color:"#178576"},
      {label:"Monitor",value:result.counts.monitor,color:"#ba7100"},
      {label:"Not OK",value:result.counts.notOk,color:"#b44036"},
      {label:"No history",value:result.counts.noHistory,color:"#687e8b"}
    ]}],0)}
    <div class="tables-only"><h3>Lot ${escapeHtml(result.selectedLot)}</h3><div class="table-wrap release-table">${renderReleaseTable(result.results)}</div></div>
  `;
}

function renderReleaseTable(results) {
  const headers = ["Parameter", "Status", "Lot N", "Ref N", "Lot Mean", "Ref Mean", "Delta", "Mean Z", "Lot CV", "Ref CV", "CV Ratio", "Max Zone Bias", "Monitor Points", "Not OK Points"];
  return `<table><thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")}</tr></thead><tbody>${results.map((item) => {
    const values = [item.parameter, item.status, item.lotN, item.referenceN, item.lotMean, item.referenceMean, item.meanDelta, item.meanZ, item.lotCv, item.referenceCv, item.cvRatio, item.maxZoneBiasDelta, item.monitorPoints, item.notOkPoints];
    return `<tr>${values.map((value, index) => index === 1 ? `<td class="${statusClass(value)}">${escapeHtml(value)}</td>` : `<td>${formatCell(value)}</td>`).join("")}</tr>`;
  }).join("")}</tbody></table>`;
}

function downloadReleaseSummary() {
  const current = state.lastRelease;
  if (!current) throw new Error("Create a release summary before downloading it.");
  const result = current.result;
  const rows = [
    ["Lot Release Summary", result.selectedLot],
    ["Overall status", result.overall],
    ["Reference", current.reference],
    ["Monitor limit (SD)", result.monitorLimit],
    ["Not OK limit (SD)", result.notOkLimit],
    [],
    ["Parameter", "Status", "Lot N", "Ref N", "Lot Mean", "Ref Mean", "Mean Delta", "Mean Z", "Lot CV", "Ref CV", "CV Ratio", "Max Zone Bias Delta", "Monitor Points", "Not OK Points"],
    ...result.results.map((item) => [item.parameter, item.status, item.lotN, item.referenceN, item.lotMean, item.referenceMean, item.meanDelta, item.meanZ, item.lotCv, item.referenceCv, item.cvRatio, item.maxZoneBiasDelta, item.monitorPoints, item.notOkPoints])
  ];
  downloadText(`${baseFileName()}_Release_${safeFilePart(result.selectedLot)}.csv`, toCsv(rows), "text/csv;charset=utf-8");
}

const ZM_COORDINATE_PRESETS_KEY='ipw-zm-coordinate-presets-v1';
function syncCustomZmControls() {
  const custom=byId('zm-layout')?.value==='Custom';
  ['zm-custom-machine-field','zm-custom-roll-width-field','zm-custom-machine-width-field'].forEach(id=>{byId(id).hidden=!custom;});
  byId('zm-custom-machine').disabled=!custom || !state.workbook;
  byId('zm-custom-roll-width').disabled=!custom || !state.workbook;
  const width=custom?getZmMachineWidth(byId('zm-custom-machine').value):null;
  byId('zm-custom-machine-width').textContent=width
    ? `${formatNumber(width,2)} mm · each Zone ${formatNumber(width/6,2)} mm`
    : 'Enter ZM9, ZM10, or ZM17';
}
function currentZmPlanSpecification() {
  return byId('zm-layout').value==='Custom'
    ? buildCustomZmPlanSpecification(byId('zm-custom-machine').value,byId('zm-custom-roll-width').value)
    : getZmPlanSpecification(byId('zm-layout').value);
}
function selectedZmMeasurements(assessment,query=state.assessmentBatchQuery) {
  const indexes=assessmentBatchIndexes(assessment.grid,query);
  const measurements=[...new Set(indexes.map(index=>planBatchIndex(assessment.grid[index].batch)).filter(value=>value>=1 && value<=50))].sort((a,b)=>a-b);
  if(!measurements.length)throw new Error('No matching MR N from M1 through M50.');
  return measurements;
}
function syncZmMeasurementsFromAssessmentFilter() {
  if(!state.lastAssessment || !state.lastZmPlan)return;
  try{
    state.lastZmPlan.measurementNumbers=selectedZmMeasurements(state.lastAssessment.assessment,state.assessmentBatchQuery);
    renderZmPlan();
  }catch{
    // The primary table reports invalid MR syntax; keep the last valid ZM selection.
  }
}
function readZmCoordinatePresets() {
  try {const parsed=JSON.parse(localStorage.getItem(ZM_COORDINATE_PRESETS_KEY) || '[]');return Array.isArray(parsed)?parsed.filter(item=>item && text(item.name)):[];} catch {return [];}
}
function writeZmCoordinatePresets(items) {
  localStorage.setItem(ZM_COORDINATE_PRESETS_KEY,JSON.stringify(items));
}
function renderZmCoordinatePresets(selectedName='') {
  const select=byId('zm-coordinate-preset');if(!select)return;
  const items=readZmCoordinatePresets(),previous=selectedName || select.value;
  select.replaceChildren(new Option(items.length?'Choose saved coordinates':'No saved coordinates',''),...items.map(item=>new Option(item.name,item.name)));
  if(items.some(item=>item.name===previous))select.value=previous;
  select.disabled=!state.workbook || !items.length;
  syncZmCoordinatePresetButtons();
}
function syncZmCoordinatePresetButtons() {
  const selected=Boolean(byId('zm-coordinate-preset')?.value);
  byId('load-zm-coordinate-preset').disabled=!selected;
  byId('delete-zm-coordinate-preset').disabled=!selected;
}
function saveZmCoordinatePreset() {
  const name=text(byId('zm-preset-name').value),coordinates=text(byId('zm-coordinates').value);
  if(!name)throw new Error('Enter a Coordinate preset name.');
  if(!coordinates)throw new Error('Enter Coordinates to mark before saving.');
  const layout=byId('zm-layout').value,specification=currentZmPlanSpecification(),total=specification.totalRolls || specification.zoneRollCounts.reduce((sum,count)=>sum+count,0);
  const checked=parseZmCoordinates(coordinates,total);if(checked.invalid.length)throw new Error(`Correct invalid coordinates before saving: ${checked.invalid.join(', ')}`);
  const item={name,coordinates,layout,label:text(byId('zm-mark-label').value) || 'X',customMachine:text(byId('zm-custom-machine').value),customRollWidth:text(byId('zm-custom-roll-width').value),savedAt:new Date().toISOString()};
  const items=readZmCoordinatePresets(),index=items.findIndex(existing=>existing.name.toLowerCase()===name.toLowerCase());
  if(index>=0)items[index]=item;else items.push(item);
  items.sort((a,b)=>a.name.localeCompare(b.name));writeZmCoordinatePresets(items);renderZmCoordinatePresets(name);
  setStatus(`Saved coordinate preset “${name}” on this device.`,false,true);
}
function loadZmCoordinatePreset() {
  const name=byId('zm-coordinate-preset').value,item=readZmCoordinatePresets().find(entry=>entry.name===name);
  if(!item)throw new Error('Choose saved coordinates to load.');
  byId('zm-preset-name').value=item.name;byId('zm-coordinates').value=item.coordinates;
  if([...byId('zm-layout').options].some(option=>option.value===item.layout))byId('zm-layout').value=item.layout;
  if(item.layout==='Custom'){byId('zm-custom-machine').value=item.customMachine || '';byId('zm-custom-roll-width').value=item.customRollWidth || '';}
  syncCustomZmControls();
  byId('zm-mark-label').value=item.label || 'X';
  setStatus(`Loaded coordinate preset “${item.name}”.`,false,true);
}
function deleteZmCoordinatePreset() {
  const name=byId('zm-coordinate-preset').value;if(!name)throw new Error('Choose saved coordinates to delete.');
  writeZmCoordinatePresets(readZmCoordinatePresets().filter(item=>item.name!==name));renderZmCoordinatePresets();
  setStatus(`Deleted coordinate preset “${name}” from this device.`,false,true);
}

function showZmPlan() {
  const current = state.lastAssessment;
  if (!current) throw new Error("Run a New Lot Assessment before showing a ZM plan.");
  const parameter = current.parameter;
  const columns = zoneColumns(state.headers, parameter);
  if (parameter === "All parameters" || !columns?.every((column) => column >= 0)) {
    throw new Error("Select and assess one complete Zone 1-6 parameter before showing a ZM plan.");
  }
  const layoutName = byId("zm-layout").value;
  const specification = currentZmPlanSpecification();
  const lotColumn = headerIndex(state.headers, "Lot");
  const batchColumn = headerIndex(state.headers, "N");
  const lotRows = dataRows().filter((row) => sameDataValue(row[lotColumn], current.lot));
  const totalRolls = specification.totalRolls || specification.zoneRollCounts.reduce((sum, count) => sum + count, 0);
  const measurementNumbers=selectedZmMeasurements(current.assessment,state.assessmentBatchQuery);
  const assessmentRows = new Map(current.assessment.grid.map((row) => [planBatchIndex(row.batch), row]));
  const batchValues = new Map();
  for (const row of lotRows) {
    const batch = planBatchIndex(row[batchColumn]);
    if (batch < 1 || batch > 50 || batchValues.has(batch)) continue;
    const assessmentRow = assessmentRows.get(batch);
    batchValues.set(batch, ZONES.map((zone) => {
      const value = row[columns[zone - 1]];
      const assessmentColumn = current.assessment.columns.findIndex((column) => column.header === `${parameter}_${zone}`);
      return {
        value: isNumeric(value) ? number(value) : null,
        status: assessmentColumn >= 0 ? assessmentRow?.states?.[assessmentColumn] || "NO HISTORY" : "NO HISTORY",
        signedScore: assessmentColumn >= 0 ? assessmentRow?.signedScores?.[assessmentColumn] ?? null : null
      };
    }));
  }
  if (!batchValues.size) throw new Error(`No MR N values from Lot ${current.lot} match M1 through M50.`);

  const coordinateResult = parseZmCoordinates(byId("zm-coordinates").value, totalRolls);
  const bulkLabel = text(byId("zm-mark-label").value) || "X";
  state.lastZmPlan = {
    layoutName: specification.custom ? `${specification.machine}_Custom_${formatNumber(specification.rollWidth,2)}mm` : layoutName,
    specification,
    totalRolls,
    lot: current.lot,
    parameter,
    batchValues,
    measurementNumbers,
    labels: new Map([...coordinateResult.marked].map((coordinate) => [coordinate, bulkLabel])),
    invalidCoordinates: coordinateResult.invalid,
    monitorLimit: current.assessment.monitorLimit,
    outlierLimit: current.assessment.outlierLimit,
    viewZone: 1
  };
  byId("zm-label-measurement").disabled = false;
  byId("zm-label-roll").max = String(totalRolls);
  byId("zm-label-roll").disabled = false;
  byId("apply-zm-label").disabled = false;
  byId("remove-zm-label").disabled = false;
  byId("save-zm-plan-png").disabled = false;
  renderZmPlan();
  setStatus(
    `${layoutName}: ${measurementNumbers.length} of ${batchValues.size} Lot MR row(s) shown, ${coordinateResult.marked.size} M/R area(s) labeled${coordinateResult.invalid.length ? `; invalid: ${coordinateResult.invalid.join(", ")}` : ""}.`,
    Boolean(coordinateResult.invalid.length),
    !coordinateResult.invalid.length
  );
}

function parseZmCoordinates(input, totalRolls) {
  const marked = new Set();
  const invalid = [];
  const tokens = text(input).split(",").map((item) => item.trim()).filter(Boolean);
  for (const token of tokens) {
    const match = token.match(/^M?(\d+)\s*\/\s*(\d+)(?:\s*-\s*(\d+))?$/i);
    const measurement = match ? Number(match[1]) : 0;
    const rollStart = match ? Number(match[2]) : 0;
    const rollEnd = match && match[3] ? Number(match[3]) : rollStart;
    if (!match || measurement < 1 || measurement > 50 || rollStart < 1 || rollEnd < rollStart || rollEnd > totalRolls) {
      invalid.push(token);
      continue;
    }
    for (let roll = rollStart; roll <= rollEnd; roll += 1) {
      marked.add(`${measurement}/${roll}`);
    }
  }
  return { marked, invalid };
}

function renderZmPlan() {
  const plan = state.lastZmPlan;
  if (!plan) return;
  const { specification } = plan;
  if(specification.custom){renderCustomZmPlan(plan);return;}
  const viewZone = [0, 1, 3, 5].includes(plan.viewZone) ? plan.viewZone : 1;
  const allZones = viewZone === 0;
  const zoneStarts = specification.zoneRollCounts.map((_, zoneIndex) => (
    specification.zoneRollCounts.slice(0, zoneIndex).reduce((sum, count) => sum + count, 0) + 1
  ));
  const visibleZoneIndexes = allZones ? ZONES.map((zone) => zone - 1) : [viewZone - 1, viewZone];
  const visibleRolls = visibleZoneIndexes.flatMap((zoneIndex) => Array.from(
    { length: specification.zoneRollCounts[zoneIndex] },
    (_, rollIndex) => zoneStarts[zoneIndex] + rollIndex
  ));
  const segments = [];
  for (let zoneIndex = 0; zoneIndex < 6; zoneIndex += specification.zonesPerSegment) {
    const counts = specification.zoneRollCounts.slice(zoneIndex, zoneIndex + specification.zonesPerSegment);
    segments.push(counts.reduce((sum, count) => sum + count, 0));
  }
  const tableWidth = 50 + visibleRolls.length * 22;
  const measurementRows = plan.measurementNumbers.map((measurement) => {
    const zones = plan.batchValues.get(measurement) || Array.from({ length: 6 }, () => ({ value: null, status: "NO HISTORY" }));
    return `<tr class="zm-coordinate-row">
      <th rowspan="2">M${measurement}</th>
      ${visibleRolls.map((roll) => {
        const coordinate = `${measurement}/${roll}`;
        const label = plan.labels.get(coordinate) || "";
        return `<td class="${label ? "is-marked" : ""}"><button type="button" class="zm-mark-button" data-measurement="${measurement}" data-roll="${roll}" aria-label="M${measurement} / R${roll}">${escapeHtml(label)}</button></td>`;
      }).join("")}
    </tr>
    <tr class="zm-value-row">
      ${visibleZoneIndexes.map((zoneIndex) => {
        const item = zones[zoneIndex];
        const style = Number.isFinite(item.signedScore)
          ? directionalAssessmentStyle(item.signedScore, plan.monitorLimit, plan.outlierLimit)
          : "";
        return `<td colspan="${specification.zoneRollCounts[zoneIndex]}" class="${statusClass(item.status)}"${style ? ` style="${style}"` : ""}>${formatCell(item.value)}</td>`;
      }).join("")}
    </tr>`;
  }).join("");
  const zoneHeaderRows = allZones ? `
    <tr><th></th>${segments.map((count) => `<th colspan="${count}">${formatInteger(specification.segmentWidth)} mm</th>`).join("")}</tr>
    <tr><th></th>${specification.zoneRollCounts.map((count, zoneIndex) => `<th colspan="${count}" class="zm-zone-${zoneIndex + 1}">ZONE ${zoneIndex + 1}</th>`).join("")}</tr>` : `
    <tr><th></th><th colspan="${visibleRolls.length}" class="zm-plan-width">Rolls ${visibleRolls[0]}-${visibleRolls[visibleRolls.length - 1]}</th></tr>
    <tr><th></th>${visibleZoneIndexes.map((zoneIndex) => `<th colspan="${specification.zoneRollCounts[zoneIndex]}" class="zm-zone-${zoneIndex + 1}">ZONE ${zoneIndex + 1}</th>`).join("")}</tr>`;
  byId("zm-plan-result").innerHTML = `
    <div class="section-heading"><h2>ZM Plan</h2></div>
    <div class="metric-grid">
      ${metric("Layout", plan.layoutName)}
      ${metric("Lot", plan.lot)}
      ${metric("Parameter", plan.parameter)}
      ${metric("MRs shown", formatInteger(plan.measurementNumbers.length))}
      ${metric("M/R labels", formatInteger(plan.labels.size))}
    </div>
    ${plan.invalidCoordinates.length ? `<p class="mapping-result is-error">Invalid coordinates: ${plan.invalidCoordinates.map(escapeHtml).join(", ")}</p>` : ""}
    <div class="zm-view-tabs zm-plan-tabs" role="tablist" aria-label="ZM plan Zone view">
      ${[1, 3, 5].map((zone) => `<button type="button" class="zm-view-tab ${viewZone === zone ? "is-active" : ""}" data-zm-view-zone="${zone}" role="tab" aria-selected="${viewZone === zone}">Zones ${zone}-${zone + 1}</button>`).join("")}
      <button type="button" class="zm-view-tab ${allZones ? "is-active" : ""}" data-zm-view-zone="0" role="tab" aria-selected="${allZones}">All Zones</button>
    </div>
    <div class="table-wrap zm-plan-wrap ${allZones ? "" : "is-zone-view"}">
      <table class="zm-plan-table ${allZones ? "is-all-zones" : "is-zone-view"}" style="min-width:${tableWidth}px;width:${tableWidth}px">
        <colgroup><col class="zm-m-col">${visibleRolls.map(() => '<col class="zm-roll-col">').join("")}</colgroup>
        <thead>
          <tr><th></th><th colspan="${visibleRolls.length}" class="zm-plan-title">${escapeHtml(plan.layoutName)} - Lot ${escapeHtml(plan.lot)} - ${escapeHtml(plan.parameter)}</th></tr>
          ${allZones ? `<tr><th></th><th colspan="${visibleRolls.length}" class="zm-plan-width">${formatInteger(specification.totalWidth)} mm</th></tr>` : ""}
          ${zoneHeaderRows}
          <tr><th>M</th>${visibleRolls.map((roll) => `<th>${roll}</th>`).join("")}</tr>
        </thead>
        <tbody>${measurementRows}</tbody>
      </table>
    </div>
  `;
  byId("zm-plan-result").querySelectorAll(".zm-mark-button").forEach((button) => {
    button.addEventListener("click", handleZmPlanLabelClick);
  });
  byId("zm-plan-result").querySelectorAll(".zm-view-tab").forEach((button) => {
    button.addEventListener("click", handleZmViewClick);
  });
}

function renderCustomZmPlan(plan) {
  const {specification}=plan,viewZone=[0,1,3,5].includes(plan.viewZone)?plan.viewZone:1,allZones=viewZone===0;
  const visibleZones=allZones?ZONES:[viewZone,viewZone+1];
  const visibleRolls=specification.rolls.filter(roll=>roll.zones.some(zone=>visibleZones.includes(zone)));
  const tableWidth=50+visibleRolls.length*58;
  const measurementRows=plan.measurementNumbers.map(measurement=>{
    const zones=plan.batchValues.get(measurement) || Array.from({length:6},()=>({value:null,status:'NO HISTORY',signedScore:null}));
    return `<tr class="zm-coordinate-row"><th rowspan="2">M${measurement}</th>${visibleRolls.map(roll=>{
      const coordinate=`${measurement}/${roll.roll}`,label=plan.labels.get(coordinate) || '';
      return `<td class="${label?'is-marked':''}"><button type="button" class="zm-mark-button" data-measurement="${measurement}" data-roll="${roll.roll}" aria-label="M${measurement} / R${roll.roll}">${escapeHtml(label)}</button></td>`;
    }).join('')}</tr><tr class="zm-value-row zm-custom-value-row">${visibleRolls.map(roll=>`<td class="zm-custom-value-cell ${roll.zones.length>1?'is-cross-zone':''}">${roll.zones.map(zone=>{
      const item=zones[zone-1],style=Number.isFinite(item.signedScore)?directionalAssessmentStyle(item.signedScore,plan.monitorLimit,plan.outlierLimit):'';
      return `<span class="${statusClass(item.status)}"${style?` style="${style}"`:''}>Z${zone} ${formatCell(item.value)}</span>`;
    }).join('')}</td>`).join('')}</tr>`;
  }).join('');
  byId('zm-plan-result').innerHTML=`
    <div class="section-heading"><h2>ZM Plan</h2></div>
    <div class="metric-grid">
      ${metric('Layout',plan.layoutName)}${metric('Machine width',`${formatNumber(specification.totalWidth,2)} mm`)}${metric('Zone width',`${formatNumber(specification.zoneWidth,2)} mm`)}${metric('Roll width',`${formatNumber(specification.rollWidth,2)} mm`)}
      ${metric('Total rolls',formatInteger(specification.totalRolls))}${metric('Cross-Zone rolls',formatInteger(specification.crossZoneRolls.length))}${metric('MRs shown',formatInteger(plan.measurementNumbers.length))}${metric('Lot',plan.lot)}${metric('Parameter',plan.parameter)}
    </div>
    <p class="result-note">Each Zone is machine width ÷ 6. Cross-Zone rolls remain assigned to every Zone they physically overlap.${specification.crossZoneRolls.length?` Cross-Zone rolls: ${specification.crossZoneRolls.join(', ')}.`:''}</p>
    ${plan.invalidCoordinates.length?`<p class="mapping-result is-error">Invalid coordinates: ${plan.invalidCoordinates.map(escapeHtml).join(', ')}</p>`:''}
    <div class="zm-view-tabs zm-plan-tabs" role="tablist" aria-label="ZM plan Zone view">
      ${[1,3,5].map(zone=>`<button type="button" class="zm-view-tab ${viewZone===zone?'is-active':''}" data-zm-view-zone="${zone}" role="tab" aria-selected="${viewZone===zone}">Zones ${zone}-${zone+1}</button>`).join('')}
      <button type="button" class="zm-view-tab ${allZones?'is-active':''}" data-zm-view-zone="0" role="tab" aria-selected="${allZones}">All Zones</button>
    </div>
    <div class="table-wrap zm-plan-wrap ${allZones?'':'is-zone-view'}">
      <table class="zm-plan-table zm-custom-plan-table ${allZones?'is-all-zones':'is-zone-view'}" style="min-width:${tableWidth}px;width:${tableWidth}px">
        <colgroup><col class="zm-m-col">${visibleRolls.map(()=>'<col class="zm-custom-roll-col">').join('')}</colgroup>
        <thead>
          <tr><th></th><th colspan="${visibleRolls.length}" class="zm-plan-title">${escapeHtml(plan.layoutName)} - Lot ${escapeHtml(plan.lot)} - ${escapeHtml(plan.parameter)}</th></tr>
          <tr><th></th><th colspan="${visibleRolls.length}" class="zm-plan-width">Machine ${formatNumber(specification.totalWidth,2)} mm · Zone ${formatNumber(specification.zoneWidth,2)} mm · Roll ${formatNumber(specification.rollWidth,2)} mm</th></tr>
          <tr><th></th>${visibleRolls.map(roll=>`<th class="${roll.zones.length>1?'is-cross-zone':''}" title="${formatNumber(roll.start,2)}–${formatNumber(roll.end,2)} mm">${roll.zones.map(zone=>`Z${zone}`).join('/')}</th>`).join('')}</tr>
          <tr><th>M</th>${visibleRolls.map(roll=>`<th>${roll.roll}</th>`).join('')}</tr>
        </thead><tbody>${measurementRows}</tbody>
      </table>
    </div>`;
  byId('zm-plan-result').querySelectorAll('.zm-mark-button').forEach(button=>button.addEventListener('click',handleZmPlanLabelClick));
  byId('zm-plan-result').querySelectorAll('.zm-view-tab').forEach(button=>button.addEventListener('click',handleZmViewClick));
}

function handleZmViewClick(event) {
  const plan = state.lastZmPlan;
  const zone = Number(event.currentTarget.dataset.zmViewZone);
  if (!plan || ![0, 1, 3, 5].includes(zone)) return;
  plan.viewZone = zone;
  renderZmPlan();
  setStatus(zone ? `ZM plan showing Zones ${zone}-${zone + 1}.` : "ZM plan showing all Zones with horizontal scrolling.", false, true);
}

async function saveFullZmPlanPng() {
  const plan = state.lastZmPlan;
  if (!plan) throw new Error("Show the ZM plan before saving it as PNG.");
  setStatus("Rendering the complete ZM plan PNG...");
  const canvas = renderFullZmPlanCanvas(plan);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The browser could not create the ZM plan PNG.");
  const fileName = `${baseFileName()}_ZM_${safeFilePart(plan.layoutName)}_${safeFilePart(plan.lot)}_${safeFilePart(plan.parameter)}_${fileDateStamp(new Date())}.png`;
  downloadBlob(fileName, blob);
  setStatus(`Full ZM plan PNG saved (${formatInteger(canvas.width)} x ${formatInteger(canvas.height)} px) with ${formatInteger(plan.labels.size)} M/R label(s).`, false, true);
}

function renderFullZmPlanCanvas(plan) {
  if(plan.specification.custom)return renderCustomZmPlanCanvas(plan);
  const rollWidth = 30;
  const measurementWidth = 72;
  const rowHeight = 25;
  const headerRows = 5;
  const width = measurementWidth + plan.totalRolls * rollWidth + 1;
  const height = headerRows * rowHeight + plan.measurementNumbers.length * rowHeight * 2 + 1;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  const zoneColors = ["#f4ccb8", "#ffe5cc", "#ccecf7", "#ddebf7", "#e2efda", "#ebf1de"];
  const { specification } = plan;
  let y = 0;
  drawZmCanvasCell(ctx, 0, y, width, rowHeight, `${plan.layoutName} | Lot ${plan.lot} | ${plan.parameter}`, "#123f61", "#ffffff", true, 13);
  y += rowHeight;
  drawZmCanvasCell(ctx, 0, y, measurementWidth, rowHeight, "", "#edf4f8");
  drawZmCanvasCell(ctx, measurementWidth, y, plan.totalRolls * rollWidth, rowHeight, `${formatInteger(specification.totalWidth)} mm`, "#ffffff", "#172231", true);
  y += rowHeight;

  let zoneOffset = 0;
  for (let zoneIndex = 0; zoneIndex < 6; zoneIndex += specification.zonesPerSegment) {
    const rollCount = specification.zoneRollCounts
      .slice(zoneIndex, zoneIndex + specification.zonesPerSegment)
      .reduce((sum, count) => sum + count, 0);
    drawZmCanvasCell(ctx, measurementWidth + zoneOffset * rollWidth, y, rollCount * rollWidth, rowHeight, `${formatInteger(specification.segmentWidth)} mm`, "#edf4f8", "#172231", true);
    zoneOffset += rollCount;
  }
  drawZmCanvasCell(ctx, 0, y, measurementWidth, rowHeight, "", "#edf4f8");
  y += rowHeight;

  let rollOffset = 0;
  specification.zoneRollCounts.forEach((rollCount, zoneIndex) => {
    drawZmCanvasCell(ctx, measurementWidth + rollOffset * rollWidth, y, rollCount * rollWidth, rowHeight, `ZONE ${zoneIndex + 1}`, zoneColors[zoneIndex], "#172231", true);
    rollOffset += rollCount;
  });
  drawZmCanvasCell(ctx, 0, y, measurementWidth, rowHeight, "", "#edf4f8");
  y += rowHeight;

  drawZmCanvasCell(ctx, 0, y, measurementWidth, rowHeight, "M", "#edf4f8", "#123f61", true);
  for (let roll = 1; roll <= plan.totalRolls; roll += 1) {
    drawZmCanvasCell(ctx, measurementWidth + (roll - 1) * rollWidth, y, rollWidth, rowHeight, roll, "#edf4f8", "#123f61", true, 9);
  }
  y += rowHeight;

  for (const measurement of plan.measurementNumbers) {
    const zones = plan.batchValues.get(measurement) || Array.from({ length: 6 }, () => ({ value: null, status: "NO HISTORY", signedScore: null }));
    drawZmCanvasCell(ctx, 0, y, measurementWidth, rowHeight * 2, `M${measurement}`, "#edf4f8", "#123f61", true);
    for (let roll = 1; roll <= plan.totalRolls; roll += 1) {
      const label = plan.labels.get(`${measurement}/${roll}`) || "";
      drawZmCanvasCell(
        ctx,
        measurementWidth + (roll - 1) * rollWidth,
        y,
        rollWidth,
        rowHeight,
        label,
        label ? "#fff36b" : "#ffffff",
        label ? "#b3261e" : "#172231",
        Boolean(label),
        8
      );
    }
    let valueOffset = 0;
    zones.forEach((item, zoneIndex) => {
      const rollCount = specification.zoneRollCounts[zoneIndex];
      const colors = zmPlanValueColors(item, plan);
      drawZmCanvasCell(
        ctx,
        measurementWidth + valueOffset * rollWidth,
        y + rowHeight,
        rollCount * rollWidth,
        rowHeight,
        Number.isFinite(item.value) ? formatNumber(item.value, 4) : "",
        colors.background,
        colors.text,
        true
      );
      valueOffset += rollCount;
    });
    y += rowHeight * 2;
  }
  return canvas;
}

function renderCustomZmPlanCanvas(plan) {
  const specification=plan.specification,rollColumnWidth=44,measurementWidth=72,rowHeight=25,headerRows=4;
  const width=measurementWidth+specification.totalRolls*rollColumnWidth+1,height=headerRows*rowHeight+plan.measurementNumbers.length*rowHeight*2+1;
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
  let y=0;
  drawZmCanvasCell(ctx,0,y,width,rowHeight,`${plan.layoutName} | Lot ${plan.lot} | ${plan.parameter}`,'#123f61','#fff',true,13);y+=rowHeight;
  drawZmCanvasCell(ctx,0,y,measurementWidth,rowHeight,'','#edf4f8');
  drawZmCanvasCell(ctx,measurementWidth,y,specification.totalRolls*rollColumnWidth,rowHeight,`Machine ${formatNumber(specification.totalWidth,2)} mm | Zone ${formatNumber(specification.zoneWidth,2)} mm | Roll ${formatNumber(specification.rollWidth,2)} mm`,'#fff','#172231',true);y+=rowHeight;
  drawZmCanvasCell(ctx,0,y,measurementWidth,rowHeight,'Zone','#edf4f8','#123f61',true);
  specification.rolls.forEach((roll,index)=>drawZmCanvasCell(ctx,measurementWidth+index*rollColumnWidth,y,rollColumnWidth,rowHeight,roll.zones.map(zone=>`Z${zone}`).join('/'),roll.zones.length>1?'#d9d9d9':'#edf4f8','#172231',true,8));y+=rowHeight;
  drawZmCanvasCell(ctx,0,y,measurementWidth,rowHeight,'M','#edf4f8','#123f61',true);
  specification.rolls.forEach((roll,index)=>drawZmCanvasCell(ctx,measurementWidth+index*rollColumnWidth,y,rollColumnWidth,rowHeight,roll.roll,'#edf4f8','#123f61',true,9));y+=rowHeight;
  for(const measurement of plan.measurementNumbers){
    const zones=plan.batchValues.get(measurement) || Array.from({length:6},()=>({value:null,status:'NO HISTORY',signedScore:null}));
    drawZmCanvasCell(ctx,0,y,measurementWidth,rowHeight*2,`M${measurement}`,'#edf4f8','#123f61',true);
    specification.rolls.forEach((roll,index)=>{
      const label=plan.labels.get(`${measurement}/${roll.roll}`) || '';
      drawZmCanvasCell(ctx,measurementWidth+index*rollColumnWidth,y,rollColumnWidth,rowHeight,label,label?'#fff36b':'#fff',label?'#b3261e':'#172231',Boolean(label),8);
      const partWidth=rollColumnWidth/roll.zones.length;
      roll.zones.forEach((zone,partIndex)=>{
        const item=zones[zone-1],colors=zmPlanValueColors(item,plan),value=Number.isFinite(item.value)?formatNumber(item.value,4):'';
        drawZmCanvasCell(ctx,measurementWidth+index*rollColumnWidth+partIndex*partWidth,y+rowHeight,partWidth,rowHeight,value,colors.background,colors.text,true,8);
      });
    });
    y+=rowHeight*2;
  }
  return canvas;
}

function drawZmCanvasCell(ctx, x, y, width, height, value, background = "#ffffff", color = "#172231", bold = false, fontSize = 10) {
  ctx.fillStyle = background;
  ctx.fillRect(x, y, width, height);
  ctx.strokeStyle = "#bac8d2";
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, width, height);
  const rendered = String(value ?? "");
  if (!rendered) return;
  let size = fontSize;
  do {
    ctx.font = `${bold ? "700 " : ""}${size}px Aptos, Calibri, Arial, sans-serif`;
    if (ctx.measureText(rendered).width <= width - 4 || size <= 6) break;
    size -= 1;
  } while (size >= 6);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 1, y + 1, Math.max(0, width - 2), Math.max(0, height - 2));
  ctx.clip();
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(rendered, x + width / 2, y + height / 2);
  ctx.restore();
}

function zmPlanValueColors(item, plan) {
  if (Number.isFinite(item.signedScore)) {
    return directionalAssessmentColors(item.signedScore, plan.monitorLimit, plan.outlierLimit);
  }
  if (item.status === "OK" || item.status === "IN RANGE") return { background: "#d9ead3", text: "#172231" };
  if (item.status === "CHECK" || item.status === "MONITOR") return { background: "#fff2cc", text: "#172231" };
  if (item.status === "OUT OF RANGE" || item.status === "NOT OK" || item.status === "INVESTIGATE") return { background: "#b3261e", text: "#ffffff" };
  return { background: "#f2f2f2", text: "#7f7f7f" };
}

function handleZmPlanLabelClick(event) {
  const button = event.target.closest(".zm-mark-button");
  const plan = state.lastZmPlan;
  if (!button || !plan) return;
  const coordinate = `${button.dataset.measurement}/${button.dataset.roll}`;
  if (plan.labels.has(coordinate)) {
    plan.labels.delete(coordinate);
  } else {
    const label = text(byId("zm-mark-label").value);
    if (!label) {
      setStatus("Enter an M/R label before tapping the plan.", true);
      byId("zm-mark-label").focus();
      return;
    }
    plan.labels.set(coordinate, label);
  }
  renderZmPlan();
  setStatus(`M${button.dataset.measurement} / R${button.dataset.roll} updated. ${plan.labels.size} M/R area(s) labeled.`, false, true);
}

function updateZmPlanLabel(remove) {
  const plan = state.lastZmPlan;
  if (!plan) throw new Error("Show the ZM plan before labeling an M/R area.");
  const measurement = Number(byId("zm-label-measurement").value);
  const roll = Number(byId("zm-label-roll").value);
  if (!Number.isInteger(measurement) || measurement < 1 || measurement > 50) {
    throw new Error("Measurement M must be a whole number from 1 to 50.");
  }
  if (!Number.isInteger(roll) || roll < 1 || roll > plan.totalRolls) {
    throw new Error(`Roll R must be a whole number from 1 to ${plan.totalRolls}.`);
  }
  const coordinate = `${measurement}/${roll}`;
  if (remove) {
    plan.labels.delete(coordinate);
  } else {
    const label = text(byId("zm-mark-label").value);
    if (!label) throw new Error("Enter an M/R label before applying it.");
    plan.labels.set(coordinate, label);
  }
  renderZmPlan();
  setStatus(`M${measurement} / R${roll} ${remove ? "label removed" : "labeled"}. ${plan.labels.size} M/R area(s) labeled.`, false, true);
}

function planBatchIndex(value) {
  const rendered = text(value).replace(/^M\s*/i, "");
  const numeric = Number(rendered);
  return Number.isFinite(numeric) && numeric >= 1 ? Math.round(numeric) : 0;
}

function createAssessment() {
  const parameter = byId("assessment-parameter").value;
  const lot = byId("assessment-lot").value;
  if (!lot) throw new Error("No Lot is available.");
  const mode = byId("assessment-reference").value;
  const options = {
    selectedLot: lot,
    referenceMode: mode,
    referenceGranularity: byId("assessment-granularity").value,
    referenceLot: byId("assessment-reference-lot").value,
    referenceLots: availableEqualReferenceLots().filter((lot) => state.equalReferenceLots.has(assessmentLotKey(lot))),
    manualMu: optionalNumber("assessment-mu"),
    manualSigma: optionalNumber("assessment-sigma"),
    monitorLimit: requiredNumber("assessment-monitor"),
    outlierLimit: requiredNumber("assessment-outlier")
  };
  const assessment = buildV90LotAssessment(state.headers, analysisRows(), mode === "filtered" ? filteredRows() : analysisRows(), { ...options, parameter });
  const secondaryParameters = state.v90Parameters.filter((item) => item !== parameter && zoneColumns(state.headers, item)?.every((column) => column >= 0));
  state.lastAssessment = {
    parameter,
    lot,
    mode,
    granularity: assessment.referenceGranularity,
    assessment,
    referenceViewZone: 1,
    options,
    secondaryParameters,
    comparisonLots:eligibleLots().filter(item=>!sameDataValue(item,lot)),
    secondaryParameter: "",
    secondaryLot:"",
    secondaryAssessment: null,
    secondaryError: "",
    secondaryManual: { mu: "", sigma: "" },
    zoneDisplayMode: "individual",
    sharedHighlightOnly: false,
    highlightRanges: { primary: { min: "", max: "" }, secondary: { min: "", max: "" } }
  };
  const compareLot = byId("assessment-compare-lot").value;
  if (compareLot) {
    state.lastAssessment.secondaryLot = compareLot;
    buildSecondaryAssessment();
  }
  renderAssessmentResult();
  byId("show-zm-plan").disabled = parameter === "All parameters" || !zoneColumns(state.headers, parameter)?.every((column) => column >= 0);
  setStatus(`Lot assessment: ${assessment.overall}.`, assessment.overall === "NOT OK", assessment.overall === "OK");
}

function buildSecondaryAssessment() {
  const current = state.lastAssessment;
  if (!current) return;
  current.secondaryAssessment = null;
  current.secondaryError = "";
  if (!current.secondaryParameter && !current.secondaryLot) return;
  const parameter=current.secondaryLot?current.parameter:current.secondaryParameter;
  const options = { ...current.options, parameter,selectedLot:current.secondaryLot || current.lot };
  if (current.mode === "manual" && current.secondaryParameter) {
    const muText = current.secondaryManual.mu.trim();
    const sigmaText = current.secondaryManual.sigma.trim();
    if (!muText || !sigmaText) {
      current.secondaryError = "Enter Manual Mu and Sigma for the second parameter.";
      return;
    }
    const mu = Number(muText), sigma = Number(sigmaText);
    if (!Number.isFinite(mu) || !Number.isFinite(sigma) || sigma <= 0) {
      current.secondaryError = "Use a numeric Mu and positive Sigma for the second parameter.";
      return;
    }
    options.manualMu = mu;
    options.manualSigma = sigma;
  }
  try {
    current.secondaryAssessment = buildV90LotAssessment(
      state.headers, analysisRows(), current.mode === "filtered" ? filteredRows() : analysisRows(),
      options
    );
  } catch (error) {
    current.secondaryError = error.message || "This parameter could not be assessed.";
  }
}

function updateSecondaryAssessment(parameter) {
  const current = state.lastAssessment;
  if (!current || (parameter && !current.secondaryParameters.includes(parameter))) return;
  current.secondaryParameter = parameter;
  current.secondaryLot='';
  state.assessmentSecondaryBatchQuery = "";
  current.secondaryManual = { mu: "", sigma: "" };
  current.sharedHighlightOnly = false;
  current.highlightRanges.secondary = { min: "", max: "" };
  buildSecondaryAssessment();
  byId("assessment-plot-grid").classList.toggle("has-secondary", Boolean(parameter));
  byId("assessment-secondary-pane").hidden = !parameter;
  byId("assessment-secondary-title").textContent = parameter ? `${parameter} · Lot ${current.lot}` : "";
  const lotSelect=byId('assessment-secondary-lot');if(lotSelect)lotSelect.value='';
  const settingsLotSelect=byId('assessment-compare-lot');if(settingsLotSelect)settingsLotSelect.value='';
  if (current.mode === "manual") {
    byId('assessment-secondary-pane').querySelector('.assessment-secondary-manual').hidden=!parameter;
    byId("assessment-secondary-manual-mu").value = "";
    byId("assessment-secondary-manual-sigma").value = "";
  }
  byId("assessment-range-secondary-min").value = "";
  byId("assessment-range-secondary-max").value = "";
  renderAssessmentBatchTables();
}

function updateSecondaryLotAssessment(lot) {
  const current=state.lastAssessment;
  if(!current || lot && !current.comparisonLots.some(item=>sameDataValue(item,lot)))return;
  current.secondaryLot=lot;current.secondaryParameter='';current.secondaryManual={mu:'',sigma:''};current.sharedHighlightOnly=false;
  state.assessmentSecondaryBatchQuery = "";
  current.highlightRanges.secondary={min:'',max:''};buildSecondaryAssessment();
  const active=Boolean(lot);byId('assessment-plot-grid').classList.toggle('has-secondary',active);byId('assessment-secondary-pane').hidden=!active;
  if(current.mode==='manual')byId('assessment-secondary-pane').querySelector('.assessment-secondary-manual').hidden=true;
  byId('assessment-secondary-title').textContent=active?`${current.parameter} · Lot ${lot}`:'';
  const parameterSelect=byId('assessment-secondary-parameter');if(parameterSelect)parameterSelect.value='';
  const settingsLotSelect=byId('assessment-compare-lot');if(settingsLotSelect)settingsLotSelect.value=lot;
  byId('assessment-range-secondary-min').value='';byId('assessment-range-secondary-max').value='';renderAssessmentBatchTables();
}

function updateSecondaryManualReference(input) {
  const current = state.lastAssessment;
  if (!current || current.mode !== "manual" || !current.secondaryParameter) return;
  current.secondaryManual[input.dataset.field] = input.value;
  buildSecondaryAssessment();
  renderAssessmentBatchTables();
}

function updateAssessmentHighlight(input) {
  const current = state.lastAssessment;
  if (!current) return;
  const plot = input.dataset.plot;
  if (!Object.hasOwn(current.highlightRanges, plot)) return;
  current.highlightRanges[plot][input.dataset.bound] = input.value;
  renderAssessmentBatchTables();
}

function clearAssessmentHighlight(plot) {
  const current = state.lastAssessment;
  if (!current || !Object.hasOwn(current.highlightRanges, plot)) return;
  current.highlightRanges[plot] = { min: "", max: "" };
  byId(`assessment-range-${plot}-min`).value = "";
  byId(`assessment-range-${plot}-max`).value = "";
  renderAssessmentBatchTables();
}

function assessmentRangeControls(plot, range) {
  return `<div class="assessment-range-controls" aria-label="${plot === "primary" ? "Primary" : "Second"} parameter value range">
    <strong>Highlight values</strong>
    <label>From<input id="assessment-range-${plot}-min" class="assessment-range-input" data-plot="${plot}" data-bound="min" type="number" step="any" value="${escapeHtml(range.min)}"></label>
    <label>To<input id="assessment-range-${plot}-max" class="assessment-range-input" data-plot="${plot}" data-bound="max" type="number" step="any" value="${escapeHtml(range.max)}"></label>
    <button type="button" class="assessment-range-clear" data-plot="${plot}">Clear</button>
    <span id="assessment-range-${plot}-status" class="assessment-range-status" role="status"></span>
  </div>`;
}

function assessmentPlotActions(secondary = false) {
  const exportId = secondary ? "export-assessment-secondary-png" : "export-assessment-png";
  return `<div class="assessment-plot-actions plots-only">
    <button id="${exportId}" class="command" type="button" disabled>Export PNG</button>
  </div>`;
}

function assessmentPlotDataPanel(plot) {
  return `<div id="assessment-${plot}-plot-data" class="assessment-plot-data tables-only">
    <button id="assessment-${plot}-copy-data" class="command" type="button" disabled>Copy to Excel</button>
    <p id="assessment-${plot}-copy-status" class="result-note" role="status"></p>
    <div id="assessment-${plot}-data-table" class="table-wrap" data-fold-managed="true"></div>
    <textarea id="assessment-${plot}-copy-fallback" aria-label="Tab-separated plot data" rows="5" readonly hidden></textarea>
  </div>`;
}

function assessmentPlotIdentity(current, secondary) {
  return {
    lot: secondary ? current.secondaryLot || current.lot : current.lot,
    parameter: secondary ? current.secondaryParameter || current.parameter : current.parameter
  };
}

function assessmentPlotDataRows(view, indexes, lot) {
  return [
    ["Lot", "MR N", ...view.columns.map(column => column.header)],
    ...indexes.map(index => {
      const row = view.grid[index];
      return [lot, row.batch, ...row.values];
    })
  ];
}

function formatAssessmentPlotData(value, decimalSeparator) {
  if (typeof value !== "number") return String(value ?? "");
  return Number.isFinite(value) ? String(value).replace(".", decimalSeparator) : "";
}

function updateAssessmentPlotData(plot, view, indexes, lot) {
  const panel = byId(`assessment-${plot}-plot-data`);
  if (!panel) return;
  const hasData = Boolean(view && indexes.length);
  const copy = byId(`assessment-${plot}-copy-data`);
  const host = byId(`assessment-${plot}-data-table`);
  const status = byId(`assessment-${plot}-copy-status`);
  const fallback = byId(`assessment-${plot}-copy-fallback`);
  copy.disabled = !hasData;
  status.textContent = "";
  fallback.hidden = true;
  fallback.value = "";
  if (!hasData) {
    host.innerHTML = '<p class="empty-state">No matching MRs.</p>';
    copy.onclick = null;
    return;
  }
  const [headers, ...rows] = assessmentPlotDataRows(view, indexes, lot);
  const decimal = new Intl.NumberFormat().formatToParts(1.1).find(part => part.type === "decimal")?.value || ".";
  const display = value => formatAssessmentPlotData(value, decimal);
  host.innerHTML = `<table><thead><tr>${headers.map(value => `<th scope="col">${escapeHtml(value)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map(value => `<td>${escapeHtml(display(value))}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  copy.onclick = async () => {
    const tsv = [headers, ...rows].map(row => row.map(value => {
      const field = display(value).replace(/[\t\r\n]+/g, " ");
      return typeof value === "string" && /^\s*[=+@-]/.test(field) ? `'${field}` : field;
    }).join("\t")).join("\r\n");
    try {
      await navigator.clipboard.writeText(tsv);
      status.textContent = `Copied ${formatInteger(rows.length)} MR rows. Paste into Excel.`;
    } catch {
      fallback.value = tsv;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
      status.textContent = "Copy the selected data, then paste into Excel.";
    }
  };
}

function renderAssessmentResult() {
  const result = state.lastAssessment;
  if (!result) return;
  const { assessment } = result;
  const secondary = assessmentPlotIdentity(result, true);
  const equalLotMode = assessment.referenceMode === "equal-lots";
  const batchZoneMode = assessment.referenceGranularity === "batch-zone";
  const appliedReferenceTable = batchZoneMode
    ? renderAppliedReferenceViewer(assessment, result.referenceViewZone)
    : "";
  byId("assessment-result").innerHTML = `
    <div class="metric-grid">
      ${metricHtml("Overall", statusBadge(assessment.overall))}
      ${metric("Matching", batchZoneMode ? "MR + Zone" : "Zone only")}
      ${metric("Compared", formatInteger(assessment.comparedCount))}
      ${metric("Monitor", formatInteger(assessment.monitorCount))}
      ${metric("Out of range", formatInteger(assessment.outlierCount))}
      ${metric(equalLotMode ? "Below 2 ref. lots" : "No history", formatInteger(assessment.noHistoryCount))}
      ${metric(equalLotMode ? "Selected ref. lots" : "History excluded", formatInteger(equalLotMode ? assessment.referenceLots.length : assessment.historyExcluded))}
    </div>
    ${equalLotMode ? `<p class="result-note">Equal weight; complete selected lots; no MAD trimming. Sigma includes within-lot and between-lot variation.</p>
      <p class="result-note">Reference lots: ${assessment.referenceLots.map(escapeHtml).join(", ")}</p>` : ""}
    <div class="tables-only"><div class="section-heading"><h2>Whole-lot Parameter Summary</h2></div>
    <div class="table-wrap compact-table">${renderV90AssessmentSummary(assessment.summaries)}</div></div>
    <div class="section-heading"><h2>MR x Parameter x Zone</h2><div class="assessment-side-options"><label>Zone display<select id="assessment-zone-display"><option value="individual" ${result.zoneDisplayMode==='individual'?'selected':''}>Individual Zones 1–6</option><option value="paired" ${result.zoneDisplayMode==='paired'?'selected':''}>Paired averages: 1–2, 3–4, 5–6</option></select></label>${result.secondaryParameters.length ? `<label>Second parameter (optional)<select id="assessment-secondary-parameter"><option value="">One parameter</option>${result.secondaryParameters.map((item) => `<option value="${escapeHtml(item)}" ${item === result.secondaryParameter ? "selected" : ""}>${escapeHtml(item)}</option>`).join("")}</select></label>` : ""}<label>Compare another Lot (same parameter)<select id="assessment-secondary-lot"><option value="">One Lot</option>${result.comparisonLots.map(item=>`<option value="${escapeHtml(item)}" ${sameDataValue(item,result.secondaryLot)?'selected':''}>${escapeHtml(item)}</option>`).join('')}</select></label></div></div>
    <div class="plots-only"><p class="result-note">Higher-than-Mu values shade toward red; lower-than-Mu values shade toward green.</p>
    <p class="result-note">Each plot has its own MR filter. Shared highlighting uses only MRs visible in both plots.</p>
    <div class="assessment-shared-control"><label><input id="assessment-shared-highlight" type="checkbox" ${result.sharedHighlightOnly ? "checked" : ""} ${result.secondaryAssessment ? "" : "disabled"} aria-describedby="assessment-shared-status">Highlight only matching MR × Zone cells in both parameter ranges</label><span id="assessment-shared-status" role="status"></span></div></div>
    <div id="assessment-plot-grid" class="assessment-plot-grid ${result.secondaryParameter || result.secondaryLot ? "has-secondary" : ""}">
      <section class="assessment-plot-pane" aria-label="Primary parameter plot">
        <div class="assessment-plot-toolbar"><h3>${escapeHtml(`${result.parameter} · Lot ${result.lot}`)}</h3>${assessmentPlotActions()}</div>
        <label class="assessment-mr-filter">MR N<input id="assessment-batch-filter" type="search" autocomplete="off" placeholder="All primary MRs" value="${escapeHtml(state.assessmentBatchQuery)}" aria-describedby="assessment-batch-status"></label>
        <p id="assessment-batch-status" class="result-note assessment-mr-status" role="status"></p>
        ${result.mode === "manual" ? `<div class="assessment-primary-manual"><span>Manual Mu: ${formatCell(result.options.manualMu)}</span><span>Manual Sigma: ${formatCell(result.options.manualSigma)}</span></div>` : ""}
        <div class="plots-only">${assessmentRangeControls("primary", result.highlightRanges.primary)}
        <div id="assessment-batch-table" class="table-wrap"></div></div>
        ${assessmentPlotDataPanel("primary")}
      </section>
      <section id="assessment-secondary-pane" class="assessment-plot-pane" aria-label="Second comparison plot" ${result.secondaryParameter || result.secondaryLot ? "" : "hidden"}>
        <div class="assessment-plot-toolbar"><h3 id="assessment-secondary-title">${escapeHtml(result.secondaryLot || result.secondaryParameter ? `${secondary.parameter} · Lot ${secondary.lot}` : "")}</h3>${assessmentPlotActions(true)}</div>
        <label class="assessment-mr-filter">MR N<input id="assessment-secondary-batch-filter" type="search" autocomplete="off" placeholder="All comparison MRs" value="${escapeHtml(state.assessmentSecondaryBatchQuery)}" aria-describedby="assessment-secondary-batch-status"></label>
        <p id="assessment-secondary-batch-status" class="result-note assessment-mr-status" role="status"></p>
        ${result.mode === "manual" ? `<div class="assessment-secondary-manual" ${result.secondaryParameter?'':'hidden'}><label>Manual Mu<input id="assessment-secondary-manual-mu" class="assessment-secondary-manual-input" data-field="mu" type="number" step="any" value="${escapeHtml(result.secondaryManual.mu)}"></label><label>Manual Sigma<input id="assessment-secondary-manual-sigma" class="assessment-secondary-manual-input" data-field="sigma" type="number" step="any" value="${escapeHtml(result.secondaryManual.sigma)}"></label></div>` : ""}
        <div class="plots-only">${assessmentRangeControls("secondary", result.highlightRanges.secondary)}
        <div id="assessment-secondary-table" class="table-wrap"></div></div>
        ${assessmentPlotDataPanel("secondary")}
      </section>
    </div>
    <div class="tables-only">${appliedReferenceTable}
    ${equalLotMode && !batchZoneMode ? `<details class="foldable-section" open><summary>Applied Equal Lot References</summary>
      <div class="table-wrap" data-fold-managed="true">${renderTable([
        ["Parameter / Zone", "Lots", "Values", "Mu", "Sigma"],
        ...assessment.columns.map((column) => [column.header, column.reference.lotCount, column.reference.valueCount, column.reference.mean, column.reference.sigma])
      ])}</div></details>` : ""}</div>
  `;
  byId("assessment-result").querySelectorAll(".assessment-reference-tab").forEach((button) => {
    button.addEventListener("click", handleAssessmentReferenceView);
  });
  byId('export-assessment-png').addEventListener('click',()=>runAction(() => exportAssessmentPng(false)));
  byId('export-assessment-secondary-png').addEventListener('click',()=>runAction(() => exportAssessmentPng(true)));
  renderAssessmentBatchTables();
}

async function exportAssessmentPng(secondary = false) {
  const table=byId(secondary ? 'assessment-secondary-table' : 'assessment-batch-table')?.querySelector('table');
  const current=state.lastAssessment;
  const filterId=secondary?'assessment-secondary-batch-filter':'assessment-batch-filter';
  const statusId=secondary?'assessment-secondary-batch-status':'assessment-batch-status';
  if(!current || !table || byId(filterId)?.getAttribute('aria-invalid')==='true') throw new Error('Run an assessment and select valid MR rows before exporting.');
  const {lot, parameter} = assessmentPlotIdentity(current, secondary);
  const lotTitle = `Lot ${lot}`;
  const rows=[...table.rows].map(row=>[...row.cells]);
  const legendLines=assessmentPngRangeLegend(current,secondary);
  const canvas=document.createElement('canvas'), measure=canvas.getContext('2d');
  measure.font='600 13px sans-serif';
  const widths=rows[0].map((_,c)=>Math.max(64,...rows.map(row=>measure.measureText(row[c]?.textContent.trim() || '').width+22)));
  measure.font = 'bold 18px sans-serif';
  const width = Math.max(widths.reduce((total, cellWidth) => total + cellWidth, 0), Math.ceil(measure.measureText(lotTitle).width), 290) + 32;
  const rowHeight = 27, top = 137 + (legendLines.length - 1) * 18, height = top + rows.length * rowHeight + 18;
  if(width>16000 || height>16000 || width*height>24000000) throw new Error('This table is too large for one PNG. Select fewer MRs or a single parameter.');
  const scale=Math.min(2,Math.sqrt(24000000/(width*height)));
  canvas.width=Math.ceil(width*scale);canvas.height=Math.ceil(height*scale);
  const ctx=canvas.getContext('2d');ctx.scale(scale,scale);ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
  ctx.fillStyle='#172231';ctx.font='bold 17px sans-serif';ctx.fillText(current.zoneDisplayMode==='paired'?'MR × Paired Zone averages':'MR × Parameter × Zone',16,26);
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText(lotTitle, 16, 51);
  ctx.font='13px sans-serif';
  ctx.fillText(`Parameter: ${parameter} | Source: ${state.source}`,16,73,width-32);
  ctx.fillText(`Reference: ${current.mode} | Matching: ${current.granularity} | ${byId(statusId).textContent}`,16,93,width-32);
  legendLines.forEach((line,index)=>ctx.fillText(line,16,113+index*18,width-32));
  rows.forEach((row,r)=>{let x=16;row.forEach((cell,c)=>{
    const style=getComputedStyle(cell), y=top+r*rowHeight, cellX=x, cellWidth=widths[c];
    const background=style.backgroundColor;
    ctx.fillStyle=background && background!=='rgba(0, 0, 0, 0)' && background!=='transparent'?background:r===0?'#edf3f6':'#fff';
    ctx.fillRect(cellX,y,cellWidth,rowHeight);
    if(cell.classList.contains('assessment-range-match')){
      ctx.save();ctx.beginPath();ctx.rect(cellX,y,cellWidth,rowHeight);ctx.clip();
      ctx.strokeStyle='rgba(214,220,226,0.82)';ctx.lineWidth=2;
      for(let offset=-rowHeight;offset<cellWidth;offset+=8){ctx.beginPath();ctx.moveTo(cellX+offset,y+rowHeight);ctx.lineTo(cellX+offset+rowHeight,y);ctx.stroke();}
      ctx.restore();
    }
    ctx.strokeStyle='#ccd7df';ctx.strokeRect(cellX,y,cellWidth,rowHeight);
    ctx.fillStyle=style.color || '#172231';ctx.font=r===0?'bold 13px sans-serif':'13px sans-serif';
    ctx.fillText(cell.textContent.trim(),cellX+9,y+18,cellWidth-18);x+=cellWidth;
  });});
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob)throw new Error('The browser could not create the PNG. Select fewer MRs and try again.');
  downloadBlob(`${baseFileName()}_${current.zoneDisplayMode==='paired'?'MR_Paired_Zone_Averages':'MR_Parameter_Zone'}_${safeFilePart(lot)}_${safeFilePart(parameter)}.png`,blob);
  setStatus(`${current.zoneDisplayMode==='paired'?'MR × Paired Zone averages':'MR × Parameter × Zone'} PNG downloaded.`,false,true);
}

function assessmentPngRangeLegend(current, secondary) {
  const rangeText = (raw) => parseAssessmentHighlight(raw).range
    ? `${text(raw.min)}~${text(raw.max)}` : "not set";
  const colorLine = "Red: above Mu · Green: below Mu";
  if (current.sharedHighlightOnly) return [
    `${colorLine} · Gray stripes: shared MR × Zone`,
    `${current.parameter} · Lot ${current.lot} ${rangeText(current.highlightRanges.primary)} AND ${current.secondaryParameter || current.parameter} · Lot ${current.secondaryLot || current.lot} ${rangeText(current.highlightRanges.secondary)}`
  ];
  const parameter = secondary ? current.secondaryParameter || current.parameter : current.parameter;
  const range = current.highlightRanges[secondary ? "secondary" : "primary"];
  return [`${colorLine} · Gray stripes: ${parameter} ${rangeText(range)}`];
}

function renderAssessmentBatchTables() {
  const current = state.lastAssessment;
  if (!current || !byId("assessment-batch-table")) return;
  const { assessment } = current;
  const primaryView=assessmentDisplayView(assessment,current.zoneDisplayMode);
  let indexes = [];
  let primaryError = "";
  try {
    indexes = assessmentBatchIndexes(assessment.grid, state.assessmentBatchQuery);
  } catch (failure) {
    primaryError = failure.message;
  }
  byId("assessment-batch-filter").setAttribute("aria-invalid", String(Boolean(primaryError)));
  byId("assessment-batch-status").textContent = primaryError || `${indexes.length} of ${assessment.grid.length} primary MR rows shown`;
  const primaryRange = parseAssessmentHighlight(current.highlightRanges.primary);
  const second = current.secondaryAssessment;
  const secondaryView=second?assessmentDisplayView(second,current.zoneDisplayMode):null;
  let secondaryIndexes = [];
  let secondaryFilterError = "";
  if (second) {
    try {
      secondaryIndexes = assessmentBatchIndexes(second.grid, state.assessmentSecondaryBatchQuery);
    } catch (failure) {
      secondaryFilterError = failure.message;
    }
  }
  const secondaryFilter=byId("assessment-secondary-batch-filter");
  if(secondaryFilter)secondaryFilter.setAttribute("aria-invalid",String(Boolean(secondaryFilterError)));
  const secondaryStatus=byId("assessment-secondary-batch-status");
  if(secondaryStatus)secondaryStatus.textContent=secondaryFilterError || (second?`${secondaryIndexes.length} of ${second.grid.length} comparison MR rows shown`:"");
  const secondaryRange = parseAssessmentHighlight(current.highlightRanges.secondary);
  const sharedCheckbox = byId("assessment-shared-highlight");
  const sharedAvailable = Boolean(second && current.zoneDisplayMode==='individual' && hasSixAssessmentZones(assessment) && hasSixAssessmentZones(second));
  sharedCheckbox.disabled = !sharedAvailable;
  if (!sharedAvailable) current.sharedHighlightOnly = false;
  sharedCheckbox.checked = current.sharedHighlightOnly;
  const sharedMode = current.sharedHighlightOnly && sharedAvailable;
  const shared = sharedMode && primaryRange.range && secondaryRange.range
    ? findSharedAssessmentMatches(assessment, second, primaryRange.range, secondaryRange.range, indexes, secondaryIndexes)
    : { primary: new Set(), secondary: new Set(), count: 0 };
  byId("assessment-shared-status").textContent = !sharedAvailable
    ? current.zoneDisplayMode==='paired' ? "Shared cell highlighting is available in Individual Zones mode." : second ? "Both plots must have Zone 1-6 values." : "Select a second parameter or another Lot to compare."
    : sharedMode
      ? primaryRange.range && secondaryRange.range ? `${shared.count} shared MR × Zone matches shown` : "Set valid From/To ranges for both parameters."
      : "";
  byId("assessment-range-primary-status").textContent = primaryRange.error || (primaryRange.range
    ? `${countAssessmentHighlights(primaryView, indexes, primaryRange.range)} matching cells` : "");
  byId("assessment-batch-table").innerHTML = primaryError
    ? `<p class="empty-state">${escapeHtml(primaryError)}</p>`
    : indexes.length
    ? renderAssessmentPlotTable(primaryView, indexes, primaryRange.range, sharedMode ? shared.primary : null)
    : '<p class="empty-state">No matching MRs.</p>';
  byId("export-assessment-png").disabled = !indexes.length || Boolean(primaryError);
  updateAssessmentPlotData("primary", primaryView, indexes, current.lot);
  const secondaryTable = byId("assessment-secondary-table");
  if (secondaryTable) {
    byId("assessment-range-secondary-status").textContent = secondaryRange.error || (second && secondaryRange.range
      ? `${countAssessmentHighlights(secondaryView, secondaryIndexes, secondaryRange.range)} matching cells` : "");
    secondaryTable.innerHTML = current.secondaryError
      ? `<p class="empty-state">${escapeHtml(current.secondaryError)}</p>`
      : !second ? '<p class="empty-state">Select a second Zone parameter or another Lot.</p>'
        : secondaryFilterError ? `<p class="empty-state">${escapeHtml(secondaryFilterError)}</p>`
          : secondaryIndexes.length ? renderAssessmentPlotTable(secondaryView, secondaryIndexes, secondaryRange.range, sharedMode ? shared.secondary : null)
          : '<p class="empty-state">No matching MRs.</p>';
    const usableIndexes = current.secondaryError || secondaryFilterError ? [] : secondaryIndexes;
    byId("export-assessment-secondary-png").disabled = !usableIndexes.length;
    updateAssessmentPlotData("secondary", secondaryView, usableIndexes, assessmentPlotIdentity(current, true).lot);
  }
  const referenceTable = byId("assessment-result").querySelector(".applied-reference-wrap");
  if (referenceTable) {
    const batches = new Set(indexes.map(index => text(assessment.grid[index].batch)));
    const references = assessment.appliedReferences.filter(item => batches.has(text(item.batch)));
    referenceTable.innerHTML = references.length
      ? renderAppliedReferenceTable(references, current.referenceViewZone, assessment.referenceMode === "equal-lots")
      : '<p class="empty-state">No matching MRs.</p>';
  }
}

function pairedAssessmentReference(first,second) {
  if(!first||!second)return {n:0,mean:null,sigma:null};
  const mean=Number.isFinite(first.mean)&&Number.isFinite(second.mean)?(first.mean+second.mean)/2:null;
  const sigma=Number.isFinite(first.sigma)&&Number.isFinite(second.sigma)?Math.sqrt(first.sigma**2+second.sigma**2)/2:null;
  return {...first,n:Math.min(first.n || 0,second.n || 0),mean,sigma};
}

function assessmentDisplayView(assessment,mode) {
  if(mode!=='paired'||!hasSixAssessmentZones(assessment))return assessment;
  const zoneIndexes=new Map(assessment.columns.map((column,index)=>[column.zone,index]));
  const pairs=[[1,2],[3,4],[5,6]];
  const columns=pairs.map(([first,second])=>{
    const a=assessment.columns[zoneIndexes.get(first)],b=assessment.columns[zoneIndexes.get(second)];
    return {...a,zone:`${first}-${second}`,header:`${a.parameter}_${first}-${second} avg`,reference:pairedAssessmentReference(a.reference,b.reference)};
  });
  const grid=assessment.grid.map(row=>{
    const values=[],references=[],signedScores=[],scores=[],states=[];
    pairs.forEach(([first,second])=>{
      const a=zoneIndexes.get(first),b=zoneIndexes.get(second),firstValue=row.values[a],secondValue=row.values[b];
      const value=Number.isFinite(firstValue)&&Number.isFinite(secondValue)?(firstValue+secondValue)/2:null;
      const reference=pairedAssessmentReference(row.references[a],row.references[b]);
      values.push(value);references.push(reference);
      if(value===null){signedScores.push(null);scores.push(null);states.push('NO VALUE');return;}
      if(reference.n<2||!Number.isFinite(reference.mean)){signedScores.push(null);scores.push(null);states.push('NO HISTORY');return;}
      const signed=reference.sigma>0?(value-reference.mean)/reference.sigma:Math.abs(value-reference.mean)<1e-7?0:999*Math.sign(value-reference.mean);
      const score=Math.abs(signed);signedScores.push(signed);scores.push(score);
      states.push(score>assessment.outlierLimit?'OUT OF RANGE':score>assessment.monitorLimit?'MONITOR':'IN RANGE');
    });
    return {...row,values,references,signedScores,scores,states};
  });
  return {...assessment,columns,grid,displayPaired:true};
}

function parseAssessmentHighlight(raw) {
  const minText = String(raw.min).trim();
  const maxText = String(raw.max).trim();
  if (!minText && !maxText) return { range: null, error: "" };
  if (!minText || !maxText) return { range: null, error: "Enter both limits." };
  const min = Number(minText), max = Number(maxText);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { range: null, error: "Use numeric limits." };
  if (min > max) return { range: null, error: "From must be ≤ To." };
  return { range: { min, max }, error: "" };
}

function assessmentValueInRange(value, range) {
  if (!range || value === null || value === undefined || String(value).trim() === "") return false;
  const measured = Number(value);
  return Number.isFinite(measured) && measured >= range.min && measured <= range.max;
}

function countAssessmentHighlights(assessment, indexes, range) {
  return indexes.reduce((count, index) => count + assessment.grid[index].values.filter((value) => assessmentValueInRange(value, range)).length, 0);
}

function hasSixAssessmentZones(assessment) {
  return assessment.columns.length === 6 && ZONES.every((zone) => assessment.columns.some((column) => column.zone === zone));
}

function assessmentBatchIdentity(value) {
  return isNumeric(value) ? `n:${number(value)}` : `t:${text(value).toUpperCase()}`;
}

function findSharedAssessmentMatches(primary, secondary, primaryRange, secondaryRange, primaryIndexes, secondaryIndexes) {
  const matches = { primary: new Set(), secondary: new Set(), count: 0 };
  const primaryZones = new Map(primary.columns.map((column, index) => [column.zone, index]));
  const secondaryZones = new Map(secondary.columns.map((column, index) => [column.zone, index]));
  const secondaryBatches = new Map();
  secondary.grid.forEach((row, index) => {
    const key = assessmentBatchIdentity(row.batch);
    if (!secondaryBatches.has(key)) secondaryBatches.set(key, []);
    secondaryBatches.get(key).push(index);
  });
  const occurrences = new Map();
  const visiblePrimary = new Set(primaryIndexes), visibleSecondary = new Set(secondaryIndexes);
  primary.grid.forEach((row, primaryIndex) => {
    const key = assessmentBatchIdentity(row.batch);
    const occurrence = occurrences.get(key) || 0;
    occurrences.set(key, occurrence + 1);
    const secondaryIndex = secondaryBatches.get(key)?.[occurrence];
    if (!visiblePrimary.has(primaryIndex) || !visibleSecondary.has(secondaryIndex)) return;
    const other = secondary.grid[secondaryIndex];
    for (const zone of ZONES) {
      const primaryColumn = primaryZones.get(zone), secondaryColumn = secondaryZones.get(zone);
      if (assessmentValueInRange(row.values[primaryColumn], primaryRange) && assessmentValueInRange(other.values[secondaryColumn], secondaryRange)) {
        matches.primary.add(`${primaryIndex}:${primaryColumn}`);
        matches.secondary.add(`${secondaryIndex}:${secondaryColumn}`);
      }
    }
  });
  matches.count = matches.primary.size;
  return matches;
}

function renderAssessmentPlotTable(assessment, indexes, range, sharedKeys = null) {
  const batchZoneMode = assessment.referenceGranularity === "batch-zone";
  return renderV90AssessmentTable([
    ["MR N", ...assessment.columns.map(column => column.header)],
    ["Mu", ...assessment.columns.map(column => batchZoneMode ? "Per MR" : column.reference.mean)],
    ["Sigma", ...assessment.columns.map(column => batchZoneMode ? "Per MR" : column.reference.sigma)],
    ...indexes.map(index => [assessment.grid[index].batch, ...assessment.grid[index].values])
  ], assessment, indexes, range, sharedKeys);
}

function renderAppliedReferenceViewer(assessment, requestedZone) {
  const viewZone = Number.isInteger(requestedZone) && requestedZone >= 0 && requestedZone <= 6 ? requestedZone : 1;
  const allZones = viewZone === 0;
  return `
    <details class="foldable-section applied-reference-module" open>
      <summary>Applied MR + Zone References</summary>
      <div class="foldable-section-body">
        <div class="zm-view-tabs" role="tablist" aria-label="Applied reference Zone view">
          ${ZONES.map((zone) => `<button type="button" class="zm-view-tab assessment-reference-tab ${viewZone === zone ? "is-active" : ""}" data-reference-view-zone="${zone}" role="tab" aria-selected="${viewZone === zone}">Zone ${zone}</button>`).join("")}
          <button type="button" class="zm-view-tab assessment-reference-tab ${allZones ? "is-active" : ""}" data-reference-view-zone="0" role="tab" aria-selected="${allZones}">All Zones</button>
        </div>
        <div class="table-wrap applied-reference-wrap ${allZones ? "" : "is-zone-view"}" data-fold-managed="true">
          ${renderAppliedReferenceTable(assessment.appliedReferences, viewZone, assessment.referenceMode === "equal-lots")}
        </div>
      </div>
    </details>`;
}

function renderAppliedReferenceTable(references, viewZone, equalLotMode = false) {
  if (viewZone > 0) {
    const zoneReferences = references.filter((item) => item.zone === viewZone);
    return `<table class="applied-reference-table is-zone-view">
      <thead>
        <tr><th colspan="5" class="zm-zone-${viewZone}">ZONE ${viewZone}</th></tr>
        <tr><th>MR N</th><th>${equalLotMode ? "Lots" : "N"}</th><th>Mu</th><th>Sigma</th><th>${equalLotMode ? "Values" : "Excluded"}</th></tr>
      </thead>
      <tbody>${zoneReferences.map((item) => `<tr><td>${formatCell(item.batch)}</td><td>${formatCell(item.n)}</td><td>${formatCell(item.mean)}</td><td>${formatCell(item.sigma)}</td><td>${formatCell(equalLotMode ? item.valueCount : item.excluded)}</td></tr>`).join("")}</tbody>
    </table>`;
  }

  const batches = new Map();
  references.forEach((item) => {
    const key = text(item.batch);
    if (!batches.has(key)) batches.set(key, { batch: item.batch, zones: new Map() });
    batches.get(key).zones.set(item.zone, item);
  });
  return `<table class="applied-reference-table is-all-zones">
    <thead>
      <tr><th rowspan="2">MR N</th>${ZONES.map((zone) => `<th colspan="4" class="zm-zone-${zone}">ZONE ${zone}</th>`).join("")}</tr>
      <tr>${ZONES.map(() => `<th>${equalLotMode ? "Lots" : "N"}</th><th>Mu</th><th>Sigma</th><th>${equalLotMode ? "Values" : "Excluded"}</th>`).join("")}</tr>
    </thead>
    <tbody>${[...batches.values()].map((batch) => `<tr><td>${formatCell(batch.batch)}</td>${ZONES.map((zone) => {
      const item = batch.zones.get(zone);
      return item
        ? `<td>${formatCell(item.n)}</td><td>${formatCell(item.mean)}</td><td>${formatCell(item.sigma)}</td><td>${formatCell(equalLotMode ? item.valueCount : item.excluded)}</td>`
        : "<td></td><td></td><td></td><td></td>";
    }).join("")}</tr>`).join("")}</tbody>
  </table>`;
}

function handleAssessmentReferenceView(event) {
  const result = state.lastAssessment;
  const zone = Number(event.currentTarget.dataset.referenceViewZone);
  if (!result || !Number.isInteger(zone) || zone < 0 || zone > 6) return;
  result.referenceViewZone = zone;
  renderAssessmentResult();
  setStatus(zone
    ? `Applied references fitted to Zone ${zone}.`
    : "Applied references showing all Zones with horizontal scrolling.", false, true);
}

function renderV90AssessmentSummary(summaries) {
  const headers = ["Parameter", "N", "Mean Z", "Z SD", "Monitor %", "Out %", "Signal"];
  return `<table><thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")}</tr></thead><tbody>${summaries.map((item) => `<tr>
    <td>${escapeHtml(item.parameter)}</td><td>${formatCell(item.n)}</td><td>${formatCell(item.meanZ)}</td><td>${formatCell(item.zSigma)}</td>
    <td>${escapeHtml(formatPercent(item.monitorPct))}</td><td>${escapeHtml(formatPercent(item.outlierPct))}</td>
    <td class="${statusClass(item.signal)}">${escapeHtml(item.signal)}</td>
  </tr>`).join("")}</tbody></table>`;
}

function renderV90AssessmentTable(rows, assessment, gridIndexes, range = null, sharedKeys = null) {
  const [headers, ...body] = rows;
  return `<table><thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")}</tr></thead><tbody>${body.map((row, rowIndex) => {
    const gridIndex = rowIndex >= 2 ? gridIndexes[rowIndex - 2] : null;
    const gridRow = gridIndex !== null ? assessment.grid[gridIndex] : null;
    const states = gridRow?.states;
    return `<tr>${headers.map((_, columnIndex) => {
      const status = columnIndex > 0 ? states?.[columnIndex - 1] : null;
      const signedScore = columnIndex > 0 ? gridRow?.signedScores?.[columnIndex - 1] : null;
      const style = Number.isFinite(signedScore)
        ? directionalAssessmentStyle(signedScore, assessment.monitorLimit, assessment.outlierLimit)
        : "";
      const direction = Number.isFinite(signedScore)
        ? `${signedScore > 0 ? "Above" : signedScore < 0 ? "Below" : "At"} Mu: ${formatNumber(signedScore, 2)} SD`
        : "";
      const inspectable = assessment.referenceMode === "equal-lots" && !assessment.displayPaired && gridRow && columnIndex > 0;
      const highlighted = Boolean(gridRow && columnIndex > 0 && (sharedKeys
        ? sharedKeys.has(`${gridIndex}:${columnIndex - 1}`)
        : assessmentValueInRange(row[columnIndex], range)));
      const content = inspectable
        ? `<button type="button" class="assessment-value-button" data-row="${gridIndex}" data-column="${columnIndex - 1}" aria-label="Details for MR ${escapeHtml(gridRow.batch)}, ${escapeHtml(headers[columnIndex])}">${formatCell(row[columnIndex]) || "-"}</button>`
        : formatCell(row[columnIndex]);
      const cellClass = [status ? statusClass(status) : "", highlighted ? "assessment-range-match" : ""].filter(Boolean).join(" ");
      return `<td${cellClass ? ` class="${cellClass}"` : ""}${style ? ` style="${style}"` : ""}${direction ? ` title="${escapeHtml(direction)}"` : ""}>${content}</td>`;
    }).join("")}</tr>`;
  }).join("")}</tbody></table>`;
}

function showEqualLotDetails(rowIndex, columnIndex, secondary = false) {
  const assessment = secondary ? state.lastAssessment?.secondaryAssessment : state.lastAssessment?.assessment;
  if (assessment?.referenceMode !== "equal-lots") return;
  const row = assessment.grid[rowIndex];
  const column = assessment.columns[columnIndex];
  const reference = row?.references[columnIndex];
  if (!row || !column || !reference) return;
  byId("equal-lot-title").textContent = `${column.header} - MR ${text(row.batch)}`;
  byId("equal-lot-details").innerHTML = `
    <p class="result-note">Target Lot ${escapeHtml(assessment.selectedLot)} | ${assessment.referenceGranularity === "batch-zone" ? "Matching MR + Zone" : "All MRs within Zone"}</p>
    <div class="metric-grid">
      ${metric("Target value", formatCell(row.values[columnIndex]))}
      ${metric("Reference Mu", formatCell(reference.mean))}
      ${metric("Reference Sigma", formatCell(reference.sigma))}
      ${metric("Contributing lots", `${reference.lotCount} / ${assessment.referenceLots.length}`)}
    </div>
    <p class="result-note">${reference.lotCount < 2 ? "No history: fewer than two contributing lots." : escapeHtml(row.states[columnIndex])}</p>
    <table class="equal-lot-contributors">
      <thead><tr><th>Lot</th><th>Values</th><th>Mean</th><th title="Population standard deviation">SD</th><th>Weight</th></tr></thead>
      <tbody>${reference.contributors.map((lot) => `<tr${lot.n ? "" : ' class="status-missing"'}>
        <td>${escapeHtml(lot.lot)}</td><td>${formatInteger(lot.n)}</td><td>${formatCell(lot.mean)}</td><td>${formatCell(lot.sigma)}</td><td>${escapeHtml(formatPercent(lot.weight))}</td>
      </tr>`).join("")}</tbody>
    </table>
    <p class="result-note">Lot SD uses population variance. Lots without numeric values have zero weight.</p>
    <dl class="equal-lot-variance"><dt>Within-lot variance</dt><dd>${formatCell(reference.withinVariance)}</dd>
      <dt>Between-lot variance</dt><dd>${formatCell(reference.betweenVariance)}</dd></dl>
  `;
  byId("equal-lot-dialog").showModal();
}

function directionalAssessmentStyle(signedScore, monitorLimit, outlierLimit) {
  const colors = directionalAssessmentColors(signedScore, monitorLimit, outlierLimit);
  return `background-color:${colors.background};color:${colors.text}`;
}

function directionalAssessmentColors(signedScore, monitorLimit, outlierLimit) {
  const score = Math.abs(Number(signedScore));
  if (!Number.isFinite(score)) return { background: "#f2f2f2", text: "#7f7f7f" };
  const monitor = Number(monitorLimit) > 0 ? Number(monitorLimit) : 2;
  const outlier = Number(outlierLimit) > monitor ? Number(outlierLimit) : monitor + 1;
  const intensity = Math.min(1, score <= monitor
    ? 0.5 * score / monitor
    : 0.5 + 0.5 * (score - monitor) / (outlier - monitor));
  const neutral = [255, 255, 204];
  const target = signedScore > 0 ? [192, 0, 0] : signedScore < 0 ? [0, 128, 0] : neutral;
  const color = neutral.map((value, index) => Math.round(value + (target[index] - value) * intensity));
  return {
    background: `rgb(${color.join(",")})`,
    text: score > outlier ? "#ffffff" : "#172231"
  };
}

function zoneProfileRows(sourceId='all',lot='') {
  const scope=byId('zone-profile-data-scope').value;
  let rows=scope==='filtered'?filteredRows():analysisRows();
  if(sourceId!=='all')rows=rows.filter(row=>combinedContext.origins.get(row)?.source.id===sourceId);
  if(lot){const lotColumn=headerIndex(state.headers,'Lot');rows=lotColumn<0?[]:rows.filter(row=>sameDataValue(row[lotColumn],lot));}
  return rows;
}

function createZoneProfile() {
  const parameterA=byId('zone-profile-parameter-a').value,parameterB=byId('zone-profile-parameter-b').value;
  if(!parameterA||!parameterB)throw new Error('Select two parameters.');
  if(parameterA===parameterB)throw new Error('Select two different parameters.');
  const sourceId=byId('zone-profile-source').value||'all';
  const single=byId('zone-profile-data-scope').value==='single';
  const lot=single?byId('zone-profile-lot').value:'';
  const rows=zoneProfileRows(sourceId,lot);
  if(!rows.length)throw new Error('No rows match the selected dataset and Lot scope.');
  const sourceLabel=combinedContext.active?(byId('zone-profile-source').selectedOptions[0]?.textContent||state.source):`${state.workbookName} · ${state.source}`;
  state.lastZoneProfile={profiles:[buildZoneProfile(state.headers,rows,parameterA),buildZoneProfile(state.headers,rows,parameterB)],sourceId,sourceLabel,lot,scope:byId('zone-profile-data-scope').value};
  renderZoneProfileResult();
  setStatus(`Zone Profile complete: ${parameterA} and ${parameterB} across ${formatInteger(rows.length)} rows.`,false,true);
}

function formatProbability(value) {
  if(value===null||value===undefined||!Number.isFinite(value))return 'Insufficient paired rows';
  if(value<0.0001)return '< 0.0001';
  return formatNumber(value,4);
}

function zoneProfileHeatStyle(score) {
  if(!Number.isFinite(score))return '';
  const strength=Math.min(0.72,0.12+Math.abs(score)*0.2);
  const background=score>=0?`rgba(210,55,38,${strength})`:`rgba(54,151,63,${strength})`;
  const color=Math.abs(score)>=1.8?'#fff':'#172231';
  return ` style="background:${background};color:${color}"`;
}

function renderZoneProfileTable(profile) {
  return `<div class="table-wrap zone-profile-table"><table><thead><tr><th>Zone</th><th>N</th><th>Mean</th><th>Median</th><th>SD</th><th>Δ overall</th><th>Std. Δ</th></tr></thead><tbody>${profile.zones.map(zone=>`<tr><td>Zone ${zone.zone}</td><td>${formatInteger(zone.n)}</td><td${zoneProfileHeatStyle(zone.standardizedDelta)}>${formatNumber(zone.mean,2)}</td><td>${formatNumber(zone.median,2)}</td><td>${formatNumber(zone.sigma,2)}</td><td>${formatNumber(zone.delta,2)}</td><td>${formatNumber(zone.standardizedDelta,2)}</td></tr>`).join('')}</tbody></table></div>`;
}

function renderZoneProfilePairs(profile) {
  if(profile.friedman.p===null)return '<p class="empty-state">At least three complete Zone 1–6 MR rows are required.</p>';
  if(profile.friedman.p>=0.05)return '<p class="empty-state">The overall Friedman test is not significant; Zone pairs are not interpreted.</p>';
  const significant=profile.pairwise.filter(item=>item.adjustedP<0.05).sort((a,b)=>a.adjustedP-b.adjustedP);
  if(!significant.length)return '<p class="empty-state">No Zone pair remains significant after Holm correction (α = 0.05).</p>';
  return `<div class="table-wrap compact-table"><table><thead><tr><th>Zones</th><th>Direction</th><th>Paired N</th><th>Mean Δ</th><th>Raw p</th><th>Holm-adjusted p</th></tr></thead><tbody>${significant.map(item=>`<tr><td>Zone ${item.first} vs ${item.second}</td><td>${escapeHtml(item.direction.replace(/(\d)/g,'Zone $1'))}</td><td>${formatInteger(item.n)}</td><td>${formatNumber(item.meanDifference,2)}</td><td>${formatProbability(item.p)}</td><td>${formatProbability(item.adjustedP)}</td></tr>`).join('')}</tbody></table></div>`;
}

function zoneProfileSignificance(profile) {
  const test=profile.friedman;
  if(test.p===null)return 'Insufficient complete MR rows';
  return test.p<0.05?'Significant Zone difference':'No significant Zone difference';
}

function renderZoneProfileResult() {
  const current=state.lastZoneProfile;if(!current)return;
  byId('zone-profile-result').innerHTML=`<div class="zone-profile-grid">${current.profiles.map((profile,index)=>`<article class="zone-profile-card"><div class="assessment-plot-toolbar"><h3>${escapeHtml(profile.parameter)}</h3><button class="command plots-only" type="button" data-zone-profile-export="${index}">Export PNG</button></div><p class="zone-profile-source">${escapeHtml(current.sourceLabel)}${current.lot?` · Lot ${escapeHtml(current.lot)}`:''}</p><div class="metric-grid">${metric('Complete paired MRs',formatInteger(profile.completeCases))}${metric('Friedman p',formatProbability(profile.friedman.p))}${metric("Kendall's W",formatNumber(profile.friedman.kendallW,2))}${metric('Result',zoneProfileSignificance(profile))}</div><div class="chart-card plots-only"><canvas id="zone-profile-chart-${index}" aria-label="${escapeHtml(profile.parameter)} Zone 1 to 6 bar chart"></canvas></div><div class="tables-only">${renderZoneProfileTable(profile)}<details><summary>Significant Zone pairs</summary>${renderZoneProfilePairs(profile)}</details></div><p class="zone-profile-note">Trend: ${escapeHtml(profile.direction)} · Mean change per Zone: ${formatNumber(profile.slope,2)}. Friedman uses complete Zone 1–6 MR rows. Pairwise results use exact sign tests with Holm correction.</p></article>`).join('')}</div>`;
  byId('zone-profile-result').querySelectorAll('[data-zone-profile-export]').forEach(button=>button.addEventListener('click',()=>runAction(()=>saveZoneProfileSnapshot(Number(button.dataset.zoneProfileExport)))));
  requestAnimationFrame(()=>current.profiles.forEach((profile,index)=>drawZoneProfile(byId(`zone-profile-chart-${index}`),profile,current)));
}

function drawZoneProfile(canvas,profile,current,dimensions) {
  if (renderEdited(canvas)) return;
  if(!canvas)return;
  const {ctx,width,height,colors}=setupCanvas(canvas,dimensions),pad={left:64,right:22,top:92,bottom:52};
  const values=profile.zones.flatMap(zone=>zone.mean===null?[]:[zone.mean-zone.sigma,zone.mean+zone.sigma,zone.median]);
  const extent=integerChartAxis(values),plotWidth=width-pad.left-pad.right,plotHeight=height-pad.top-pad.bottom;
  const xScale=zone=>pad.left+(zone-.5)/6*plotWidth,yScale=value=>pad.top+plotHeight-(value-extent.min)/(extent.max-extent.min)*plotHeight;
  ctx.clearRect(0,0,width,height);ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
  ctx.fillStyle=colors.ink;ctx.textAlign='left';ctx.font='bold 17px Aptos, Calibri, Arial, sans-serif';ctx.fillText(`${profile.parameter} · Zone 1–6`,pad.left,24,plotWidth);
  ctx.fillStyle=colors.muted;ctx.font='13px Aptos, Calibri, Arial, sans-serif';ctx.fillText(`${current.sourceLabel}${current.lot?` · Lot ${current.lot}`:''}`,pad.left,47,plotWidth);
  ctx.fillText(`Friedman p ${formatProbability(profile.friedman.p)} · Kendall's W ${formatNumber(profile.friedman.kendallW,2)} · Paired MR N ${formatInteger(profile.completeCases)}`,pad.left,68,plotWidth);
  ctx.strokeStyle=colors.line;ctx.lineWidth=1;ctx.textAlign='right';ctx.font='12px Aptos, Calibri, Arial, sans-serif';
  extent.ticks.forEach(value=>{const y=yScale(value);ctx.beginPath();ctx.moveTo(pad.left,y);ctx.lineTo(width-pad.right,y);ctx.stroke();ctx.fillStyle=colors.muted;ctx.fillText(formatInteger(value),pad.left-8,y+4);});
  drawFrame(ctx,pad,width,height,colors);
  if(profile.overall.mean!==null){ctx.save();ctx.setLineDash([5,4]);ctx.strokeStyle=colors.muted;ctx.beginPath();ctx.moveTo(pad.left,yScale(profile.overall.mean));ctx.lineTo(width-pad.right,yScale(profile.overall.mean));ctx.stroke();ctx.restore();}
  const barWidth=Math.min(56,plotWidth/8);
  profile.zones.forEach(zone=>{const x=xScale(zone.zone);ctx.fillStyle=colors.muted;ctx.textAlign='center';ctx.fillText(`Zone ${zone.zone}`,x,height-18);if(zone.mean===null)return;const meanY=yScale(zone.mean),baseY=yScale(extent.min),low=yScale(zone.mean-zone.sigma),high=yScale(zone.mean+zone.sigma);ctx.fillStyle=zone.standardizedDelta>=0?'rgba(200,60,45,.78)':'rgba(54,142,66,.78)';ctx.fillRect(x-barWidth/2,meanY,barWidth,Math.max(1,baseY-meanY));ctx.strokeStyle=colors.ink;ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(x,low);ctx.lineTo(x,high);ctx.moveTo(x-5,low);ctx.lineTo(x+5,low);ctx.moveTo(x-5,high);ctx.lineTo(x+5,high);ctx.stroke();ctx.save();ctx.translate(x,yScale(zone.median));ctx.rotate(Math.PI/4);ctx.fillStyle='#f0a000';ctx.fillRect(-3.5,-3.5,7,7);ctx.restore();ctx.fillStyle=colors.ink;ctx.font='bold 11px Aptos, Calibri, Arial, sans-serif';ctx.fillText(formatNumber(zone.mean,2),x,Math.max(pad.top+11,high-7));});
  ctx.fillStyle=colors.muted;ctx.textAlign='left';ctx.font='12px Aptos, Calibri, Arial, sans-serif';ctx.fillText('Bar: Mean  ◆ Median  │ ±1 SD  – – Overall mean',pad.left,height-2,plotWidth);
}

function saveZoneProfileSnapshot(index) {
  if (exportEdited(`zone-profile-chart-${index}`)) return;
  const current=state.lastZoneProfile,profile=current?.profiles[index];if(!profile)throw new Error('Run Zone Profile before exporting.');
  const canvas=document.createElement('canvas');drawZoneProfile(canvas,profile,current,{width:1100,height:680});
  const fileName=`${baseFileName()}_${safeFilePart(current.lot||'All_Lots')}_${safeFilePart(profile.parameter)}_Zone_Profile.png`;
  const link=document.createElement('a');link.href=canvas.toDataURL('image/png');link.download=fileName;document.body.append(link);link.click();link.remove();setStatus(`Saved ${fileName}.`,false,true);
}

function correlationRowsFor(sourceId='all',lot='',scope=byId('correlation-data-scope').value) {
  let rows=isLotGroupScope(scope)?lab.groupRows(scope,state.source,state.headers,analysisRows()):
    scope==='all'||scope==='single'?analysisRows():filteredRows();
  if(sourceId!=='all')rows=rows.filter(row=>combinedContext.origins.get(row)?.source.id===sourceId);
  if(lot){const lotColumn=headerIndex(state.headers,'Lot');rows=lotColumn<0?[]:rows.filter(row=>sameDataValue(row[lotColumn],lot));}
  return rows;
}

async function createCorrelation() {
  const secondGroup=byId("lab-corr-field").hidden?"":byId("lab-corr-group").value;
  if (byId("correlation-analysis").value === "structured") {
    invalidateCorrelation();
    setStatus("Calculating structured correlation methods...");
    await yieldToBrowser();
    const sourceRows = rowsForAnalysis("correlation-data-scope");
    const result = buildStructuredCorrelation(state.headers, sourceRows, byId("correlation-y").value, {
      parameters: state.structuredParameters,
      xParameter: byId("correlation-x").value,
      compareAll: byId("correlation-compare").value === "all",
      method: byId("correlation-method").value,
      minN: requiredNumber("correlation-min-n"), coverage: byId("correlation-coverage").value,
      minRegions: requiredNumber("correlation-min-regions"), expectedRegions: byId("correlation-expected-regions").value
    });
    state.lastStructuredCorrelation = { ...result, source: state.source, scope: byId("correlation-data-scope").value,
      plotHeaders: state.headers.slice(), plotRows: sourceRows.map(row => row.slice()), plotParameters: state.structuredParameters.slice(), plot: null };
    byId("correlation-result").innerHTML = `
      <div class="metric-grid">${metric("Results", result.results.length)}${metric("Numeric correlations", result.results.filter(item => item.r !== null).length)}${metric("Source rows", sourceRows.length)}${metric("Minimum N", result.minN)}</div>
      <div class="tables-only"><div class="section-heading"><h2>Structured Correlation</h2></div>
      <div class="table-wrap structured-correlation-table">${renderStructuredCorrelationTable(result)}</div>
      <button type="button" class="command" id="show-structured-conclusion">Show conclusion</button>
      <details id="structured-conclusion" hidden><summary>Correlation conclusion</summary><div id="structured-conclusion-text"></div></details>
      <details id="structured-history" hidden open><summary>Removal history</summary><div id="structured-trim-history" class="table-wrap"></div></details></div>
      <div class="plots-only" id="structured-plot-result"><p class="result-note">Choose Plot beside a method in Tables to view its correlation.</p></div>`;
    byId("show-structured-conclusion").addEventListener("click", showStructuredConclusion);
    byId("correlation-result").querySelectorAll("[data-structured-plot]").forEach(button => button.addEventListener("click", () => runAction(() => plotStructuredCorrelation(Number(button.dataset.structuredPlot)))));
    setStatus(`${result.results.length} structured correlation results.`, false, true);
    return;
  }
  const yParameter = byId("correlation-y").value;
  const xParameter = byId("correlation-x").value;
  if (xParameter === yParameter) throw new Error("Select two different parameters.");
  const scope = byId("correlation-data-scope").value;
  if(byId("correlation-analysis").value==="value-band"){
    if(scope==='single')throw new Error('Cross-lot value-band correlation requires All lots or Filtered data.');
    const sourceId=byId('correlation-source').value||'all';
    const rows=correlationRowsFor(sourceId,'');
    const result=buildValueBandCorrelation(state.headers,rows,xParameter,yParameter,byId('correlation-scope').value,byId('correlation-band-axis').value,requiredNumber('correlation-band-width'),requiredNumber('correlation-band-min-lots'),byId('correlation-band-method').value);
    const sourceLabel=combinedContext.active?(byId('correlation-source').selectedOptions[0]?.textContent||state.source):`${state.workbookName} · ${state.source}`;
    state.lastCorrelation={analysisType:'value-band',xParameter,yParameter,scope,result,sourceId,sourceLabel:isLotGroupScope(scope)?lab.name(scope):sourceLabel,selectedLot:'',comparison:null};
    renderCorrelationResult();
    setStatus(`Cross-lot value-band correlation: ${formatInteger(result.rawSourceN-result.skipped)} paired readings grouped into ${formatInteger(result.rawN)} eligible bands.`,false,true);
    return;
  }
  const removalMethod = byId("correlation-outliers").value;
  const removalValue = requiredNumber("correlation-removal");
  const sourceId=byId('correlation-source').value||'all',comparisonId=byId('correlation-compare-source').value||'';
  const primaryLot=scope==='single'?byId('correlation-lot').value:'';
  const comparisonLot=scope==='single'?byId('correlation-compare-lot').value:'';
  const effectiveComparisonId=comparisonId||((comparisonLot||secondGroup)?sourceId:'');
  const primaryRows=correlationRowsFor(sourceId,primaryLot);
  const result = buildCorrelation(
    state.headers,
    primaryRows,
    xParameter,
    yParameter,
    byId("correlation-scope").value,
    removalMethod,
    removalValue
  );
  const comparisonRows=effectiveComparisonId?correlationRowsFor(effectiveComparisonId,comparisonLot,secondGroup||scope):[];
  const comparisonResult=effectiveComparisonId?buildCorrelation(state.headers,comparisonRows,xParameter,yParameter,byId("correlation-scope").value,removalMethod,removalValue):null;
  const sourceLabel=combinedContext.active?(byId('correlation-source').selectedOptions[0]?.textContent||state.source):`${state.workbookName} · ${state.source}`;
  const comparisonLabel=secondGroup?lab.name(secondGroup):comparisonId?(byId('correlation-compare-source').selectedOptions[0]?.textContent||sourceLabel):sourceLabel;
  state.lastCorrelation = { xParameter, yParameter, scope, removalMethod, removalValue, result,sourceId,sourceLabel:isLotGroupScope(scope)?lab.name(scope):sourceLabel,selectedLot:primaryLot,
    comparison:comparisonResult?{xParameter,yParameter,scope,removalMethod,removalValue,result:comparisonResult,sourceId:effectiveComparisonId,sourceLabel:comparisonLabel,selectedLot:comparisonLot}:null };
  renderCorrelationResult();
  setStatus(`${comparisonResult?'Correlation comparison':'Correlation'}: ${formatInteger(result.rawN)} primary pairs${comparisonResult?` and ${formatInteger(comparisonResult.rawN)} comparison pairs`:''}.`, false, true);
}

function structuredCorrelationTable(result) {
  return [["Target (Y)", "Compare (X)", "Method", "Pearson r", "N used", "Observation unit", "MRs", "Lots", "Zones", "Informative Lots", "Informative Lot-Zone groups", "Status"],
    ...result.results.map(item => [item.yParameter, item.xParameter, item.method, item.r === null ? "n.a." : item.r, item.n, item.unit, item.batches, item.lots, item.regions, item.informativeLots, item.informativeGroups, item.status])];
}

function correlationMethodDescription(method) {
  const descriptions = {
    "Raw pooled": "Compare all paired measurements.",
    "MR means": "Average approximately homogeneous Zones within each MR.",
    "MR means within Lot": "Center MR averages within each Lot.",
    "Between Lots": "Compare Lot averages.",
    "Raw data within Lot": "Center raw measurements within each Lot.",
    "Overall within Lot x Zone": "Center within each Lot and Zone, then combine Zones."
  };
  return descriptions[method] || (/^Zone .* within Lot$/.test(method)
    ? "Center measurements within each Lot at this Zone."
    : /^Zone .* raw$/.test(method) ? "Compare paired measurements at the same Zone." : "");
}

function renderStructuredCorrelationTable(result) {
  const [headers, ...rows] = structuredCorrelationTable(result).map(row => [row[2], row[3], row[4], row[0], row[1], ...row.slice(5)]);
  const isZone = method => /^Zone\s/.test(method) || method === "Overall within Lot x Zone";
  return [false, true].map(zoneGroup => {
    const grouped = rows.map((row, resultIndex) => ({ row, resultIndex })).filter(({ row }) => isZone(row[0]) === zoneGroup);
    if (!grouped.length) return "";
    return `<table><caption>${zoneGroup ? "Zone-specific methods" : "Overall / MR / Lot methods"}</caption><thead><tr><th>Plot</th>${headers.map(header => `<th>${escapeHtml(header)}</th>`).join("")}</tr></thead>
    <tbody>${grouped.map(({ row, resultIndex }) => `<tr><td><button type="button" class="command" data-structured-plot="${resultIndex}" ${(result.results[resultIndex].originalResult || result.results[resultIndex]).r === null ? "disabled" : ""}>Plot</button></td>${row.map((cell, index) => index === row.length - 1
      ? `<td><details><summary>${row[1] === "n.a." ? "Not available" : "Details"}</summary><p>${escapeHtml(correlationMethodDescription(row[0]))}</p>${escapeHtml(cell)}</details></td>`
      : `<td>${formatCell(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  }).join("");
}

function plotStructuredCorrelation(index) {
  const current = state.lastStructuredCorrelation, tableRow = current?.results[index], selected = tableRow?.originalResult || tableRow;
  if (!selected || selected.r === null) throw new Error("Select an available correlation result.");
  const result = buildStructuredCorrelation(current.plotHeaders, current.plotRows, selected.yParameter, {
    parameters: current.plotParameters, xParameter: selected.xParameter, method: current.method,
    coverage: current.coverage, minN: current.minN, minRegions: current.minRegions,
    expectedRegions: current.expectedRegions.join(","), plotMethod: selected.method
  }).results.find(item => item.method === selected.method);
  if (!result?.points?.length || result.n !== selected.n) throw new Error("Rebuild structured correlation before plotting.");
  current.plot = result;
  current.originalPlot = result;
  current.plotIndex = index;
  current.plot = replayStructuredExclusions(result, tableRow.trimHistory || (tableRow.trimOptions ? [{ options: tableRow.trimOptions }] : []));
  byId("structured-plot-result").innerHTML = `<div class="section-heading"><h2>${escapeHtml(result.method)}</h2><button type="button" class="command" id="save-structured-plot">Save PNG</button></div>
    <p>${escapeHtml(correlationMethodDescription(result.method))}</p>
    <p>X: ${escapeHtml(result.xParameter)} | Y: ${escapeHtml(result.yParameter)} | ${escapeHtml(result.unit)}</p>
    <label>Exclusion method<select id="structured-trim-method"><option value="count">Largest / smallest pairs</option><option value="ratio">Y/X ratio versus current slope (%)</option><option value="line">Y versus current fitted line (%)</option></select></label>
    <label id="structured-percent-control" hidden>Tolerance (+/- %)<input id="structured-trim-percent" type="number" min="0" step="any" value="90"></label>
    <div class="control-grid" id="structured-count-controls"><label>Extreme axis<select id="structured-trim-axis"><option value="x">X</option><option value="y">Y</option></select></label>
    <label>Remove<select id="structured-trim-side"><option value="largest">Largest</option><option value="smallest">Smallest</option></select></label>
    <label>Pairs to exclude<input id="structured-trim-count" type="number" min="0" step="1" value="0"></label></div>
    <div class="button-row"><button class="command" id="structured-trim-apply" type="button">Apply exclusion</button><button class="command" id="structured-trim-undo" type="button">Undo last removal</button><button class="command" id="structured-trim-reset" type="button">Reset</button><button class="command" id="structured-update-table" type="button">Update table</button></div>
    <p id="structured-plot-stats"></p>
    <div class="chart-card"><canvas id="structured-correlation-chart" aria-label="${escapeHtml(result.method)} correlation plot"></canvas></div>`;
  byId("save-structured-plot").addEventListener("click", () => runAction(saveStructuredPlot));
  byId("structured-trim-apply").addEventListener("click", () => runAction(() => applyStructuredTrim(false)));
  byId("structured-trim-reset").addEventListener("click", () => runAction(() => applyStructuredTrim(true)));
  byId("structured-update-table").addEventListener("click", () => runAction(updateStructuredTable));
  byId("structured-trim-undo").addEventListener("click", () => runAction(() => {
    current.plot = replayStructuredExclusions(current.originalPlot, current.plot.trimHistory.slice(0, -1));
    drawStructuredPlot();
    updateStructuredTable();
    setStatus(`Last removal undone. ${current.plot.n} pairs remain; table and plot updated.`, false, true);
  }));
  byId("structured-trim-method").addEventListener("change", () => {
    const count = byId("structured-trim-method").value === "count";
    byId("structured-count-controls").hidden = !count;
    byId("structured-percent-control").hidden = count;
  });
  if (current.plot.trimHistory.length) {
    const options = current.plot.trimHistory.at(-1).options;
    byId("structured-trim-method").value = options.method;
    byId("structured-trim-percent").value = options.percent;
    byId("structured-trim-axis").value = options.axis;
    byId("structured-trim-side").value = options.side;
    byId("structured-trim-count").value = options.count;
    byId("structured-trim-method").dispatchEvent(new Event("change"));
  }
  byId("structured-history").hidden=false;
  byId("structured-plot-result").dispatchEvent(new CustomEvent("result-view",{bubbles:true,detail:"plots"}));
  requestAnimationFrame(drawStructuredPlot);
}

function applyStructuredTrim(reset) {
  const current = state.lastStructuredCorrelation;
  if (!current?.originalPlot) return;
  const trimOptions = {
    method: reset ? "count" : byId("structured-trim-method").value,
    percent: reset ? 90 : requiredNumber("structured-trim-percent"),
    axis: byId("structured-trim-axis").value, side: byId("structured-trim-side").value,
    count: reset || byId("structured-trim-method").value !== "count" ? 0 : requiredNumber("structured-trim-count"), minN: current.minN
  };
  const steps = reset ? [] : [...(current.plot.trimHistory || []), { options: trimOptions, savedAt: new Date().toISOString() }];
  current.plot = replayStructuredExclusions(current.originalPlot, steps);
  if (reset) byId("structured-trim-count").value = "0";
  drawStructuredPlot();
  updateStructuredTable();
  const removed = current.plot.trimHistory.at(-1)?.removed || 0;
  setStatus(reset ? "Exclusions reset. Table and plot restored."
    : `${removed} pairs removed in this step; ${current.plot.n} remain (${current.plot.excluded} excluded in total). Table and plot updated.`, false, true);
}

function updateStructuredTable() {
  const current = state.lastStructuredCorrelation;
  if (!current?.plot) return;
  const original = current.results[current.plotIndex].originalResult || current.results[current.plotIndex];
  const { points, ...plot } = current.plot;
  current.results[current.plotIndex] = { ...original, ...plot, originalResult: original,
    informativeLots: original.informativeLots ? plot.lots : 0,
    status: `${original.status}; Plot exclusions: ${plot.excluded || 0}; ${plot.removal || "None"}; original N=${original.n}, original r=${original.r}` };
  const table = byId("correlation-result").querySelector(".structured-correlation-table");
  table.innerHTML = renderStructuredCorrelationTable(current);
  byId("correlation-result").querySelector(".metric-grid").innerHTML = `${metric("Results", current.results.length)}${metric("Numeric correlations", current.results.filter(item => item.r !== null).length)}${metric("Source rows", current.plotRows.length)}${metric("Minimum N", current.minN)}`;
  table.querySelectorAll("[data-structured-plot]").forEach(button => button.addEventListener("click", () => runAction(() => plotStructuredCorrelation(Number(button.dataset.structuredPlot)))));
  if (!byId("structured-conclusion").hidden) showStructuredConclusion(false);
  setStatus("Selected table result updated. Workbook export includes the updated result and exclusion details. Source data is unchanged.", false, true);
}

function showStructuredConclusion(scroll = true) {
  const current = state.lastStructuredCorrelation;
  if (!current) return;
  byId("structured-conclusion-text").innerHTML = structuredConclusions(current.results).map(item =>
    `<section><h3>${escapeHtml(item.xParameter)} vs ${escapeHtml(item.yParameter)}</h3>${item.lines.map(line => `<p>${escapeHtml(line)}</p>`).join("")}</section>`).join("");
  const section = byId("structured-conclusion");
  section.hidden = false;
  if (scroll) { section.open = true; section.scrollIntoView({ block: "nearest" }); }
}

function drawStructuredPlot() {
  const plot = state.lastStructuredCorrelation?.plot;
  if (!plot) return;
  byId("structured-trim-undo").disabled = !plot.trimHistory?.length;
  byId("structured-trim-history").innerHTML = plot.trimHistory?.length
    ? renderTable([["Step", "Removal", "Excluded", "Remaining", "Pearson r after removal", "Step removed (%)", "Total removed (%)", "Time"], ...plot.trimHistory.map((step, index) => [index + 1, step.description, step.removed, step.remaining, step.r === null ? "n.a." : formatNumber(step.r, 4), `${formatNumber(step.removedPercent, 2)}%`, `${formatNumber(step.cumulativeRemovedPercent, 2)}%`, step.savedAt ? formatDateTime(step.savedAt) : "-"])])
    : '<p class="empty-state">No removals.</p>';
  byId("structured-plot-stats").textContent = `Original N: ${state.lastStructuredCorrelation.originalPlot.n} | Included: ${plot.n} | Excluded: ${plot.excluded || 0} | r: ${plot.r === null ? "n.a." : formatNumber(plot.r, 4)} | Exclusion: ${plot.removal || "None"}`;
  const canvas = byId("structured-correlation-chart");
  const residual = plot.unit.includes("residual") ? " (residual)" : "";
  drawScatter(canvas, { xParameter: plot.xParameter + residual, yParameter: plot.yParameter + residual,
    result: { pairs: plot.points, included: plot.points, slope: plot.slope, intercept: plot.intercept } });
}

function saveStructuredPlot() {
  if (exportEdited('structured-correlation-chart')) return;
  const plot = state.lastStructuredCorrelation?.plot, source = byId("structured-correlation-chart");
  if (!plot || !source) throw new Error("Plot a structured correlation result first.");
  drawStructuredPlot();
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(700, source.width); canvas.height = source.height + 124;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#172231"; ctx.font = "16px sans-serif";
  ctx.fillText(plot.method, 12, 24, canvas.width - 24);
  ctx.fillText(`X: ${plot.xParameter} | Y: ${plot.yParameter}`, 12, 48, canvas.width - 24);
  ctx.fillText(`${plot.unit} | N: ${plot.n} | r: ${plot.r === null ? "n.a." : formatNumber(plot.r, 4)}`, 12, 72, canvas.width - 24);
  ctx.fillText(`Excluded: ${plot.excluded || 0} | ${plot.removal || "None"}`, 12, 96, canvas.width - 24);
  ctx.drawImage(source, (canvas.width - source.width) / 2, 124);
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = `${safeFilePart(plot.xParameter)}_${safeFilePart(plot.yParameter)}_${safeFilePart(plot.method)}.png`;
  document.body.append(link); link.click(); link.remove();
}

function renderCorrelationResult() {
  const current = state.lastCorrelation;
  if (!current) return;
  const { result } = current;
  const valueBand=current.analysisType==='value-band';
  byId("correlation-result").innerHTML = `
    <div class="metric-grid">
      ${valueBand?metric("Raw pooled pairs",formatInteger(result.rawSourceN)):''}
      ${metric(valueBand?"Eligible bands":"Included", formatInteger(result.rawN))}
      ${metric(valueBand?"Excluded bands":"Excluded", formatInteger(result.excludedN))}
      ${metric("Pearson r", formatNumber(result.r, 4))}
      ${metric("R²", formatNumber(result.r===null?null:result.r*result.r,4))}
      ${metric("Slope", formatNumber(result.slope, 4))}
    </div>
    ${valueBand?`<p class="result-note">${result.methodLabel} · ${result.groupAxis.toUpperCase()} bands of ${formatNumber(result.bandWidth,4)} · ≥${formatInteger(result.minimumLots)} Lots. X and Y show ±1 sample SD across ${result.unit}.${result.skipped?" Skipped "+formatInteger(result.skipped)+" pairs missing required IDs.":""}</p>`:''}
    <div class="plots-only"><div class="correlation-comparison-grid ${current.comparison?'has-comparison':''}">
      <article class="chart-card"><div class="assessment-plot-toolbar"><h3>${escapeHtml(current.sourceLabel || state.source)}${current.selectedLot?` · Lot ${escapeHtml(current.selectedLot)}`:''}</h3><button id="export-correlation-png" class="command" type="button">Export PNG</button></div><canvas id="correlation-chart" aria-label="Primary matched-zone correlation scatter plot"></canvas></article>
      ${current.comparison?`<article class="chart-card"><div class="assessment-plot-toolbar"><h3>${escapeHtml(current.comparison.sourceLabel)}${current.comparison.selectedLot?` · Lot ${escapeHtml(current.comparison.selectedLot)}`:''}</h3><button id="export-correlation-comparison-png" class="command" type="button">Export PNG</button></div><canvas id="correlation-comparison-chart" aria-label="Comparison matched-zone correlation scatter plot"></canvas></article>`:''}
    </div>
    ${current.comparison?`<div class="gaussian-overlay-control"><label class="choice-row"><input id="correlation-overlay-toggle" type="checkbox" ${current.overlayVisible?'checked':''}>Show both correlations in one plot</label></div>
      <section id="correlation-overlay-section" class="chart-card gaussian-overlay-card" ${current.overlayVisible?'':'hidden'}>
        <div class="assessment-plot-toolbar"><h3>Correlation comparison · ${escapeHtml(current.yParameter)} vs ${escapeHtml(current.xParameter)}</h3><button id="export-correlation-overlay-png" class="command" type="button">Export PNG</button></div>
        <p>Blue: Primary · Orange: Comparison · Shared X and Y scales</p>
        <canvas id="correlation-overlay-chart" aria-label="Overlaid primary and comparison correlation plot"></canvas>
      </section>`:''}
    </div>
    <div class="tables-only" id="correlation-tables"></div>
  `;
  // Page through all pairs without mounting thousands of rows on the plot screen.
  for (const [i,series] of [current,current.comparison].entries()) {
    if (!series) continue;
    const pairs = series.result.pairs;
    const ordered = [...pairs.filter(p=>!p.included), ...pairs.filter(p=>p.included)];
    const section = document.createElement("section");
    const size = 100;
    let start = 0;
    section.innerHTML = `<h3>${i?"Comparison":"Primary"} · ${escapeHtml(series.yParameter)} vs ${escapeHtml(series.xParameter)} · ${escapeHtml(correlationFigureDetails(series).source)}</h3>
      <div class="compact-actions" ${ordered.length<=size?"hidden":""}><button class="command" type="button">Previous</button><span role="status"></span><button class="command" type="button">Next</button></div>
      <div class="table-wrap" data-fold-managed="true"></div>`;
    byId("correlation-tables").append(section);
    const [previous,next] = section.querySelectorAll("button");
    const host = section.querySelector(".table-wrap");
    function page(offset) {
      start = offset;
      const rows = ordered.slice(start,start+size);
      host.innerHTML = renderTable(valueBand?bandTable(rows):[
        ["Lot","MR N","Zone","X","Y","Status"],
        ...rows.map(p=>[p.lot,p.batch,`Zone ${p.zone}`,p.x,p.y,p.included?"Included":`Excluded: ${p.exclusionReason || "Extreme"}`])
      ]);
      host.scrollTop=0;
      previous.disabled=start===0;
      next.disabled=start+size>=ordered.length;
      section.querySelector('[role="status"]').textContent=`${start+1}–${start+rows.length} / ${formatInteger(ordered.length)}`;
    }
    previous.onclick=()=>page(start-size);
    next.onclick=()=>page(start+size);
    page(0);
  }
  byId('export-correlation-png').addEventListener('click',()=>runAction(()=>saveCorrelationSnapshot(false)));
  byId('export-correlation-comparison-png')?.addEventListener('click',()=>runAction(()=>saveCorrelationSnapshot(true)));
  byId('correlation-overlay-toggle')?.addEventListener('change',event=>{current.overlayVisible=event.target.checked;byId('correlation-overlay-section').hidden=!current.overlayVisible;if(current.overlayVisible)requestAnimationFrame(()=>drawCorrelationOverlay(byId('correlation-overlay-chart'),current));});
  byId('export-correlation-overlay-png')?.addEventListener('click',()=>runAction(saveCorrelationOverlaySnapshot));
  requestAnimationFrame(() => {
    const extents=correlationSharedExtents(current);
    drawScatter(byId("correlation-chart"),current,{details:correlationFigureDetails(current,'Primary'),...extents});
    if(current.comparison)drawScatter(byId('correlation-comparison-chart'),current.comparison,{details:correlationFigureDetails(current.comparison,'Comparison'),...extents});
    if(current.comparison&&current.overlayVisible)drawCorrelationOverlay(byId('correlation-overlay-chart'),current);
  });
}

function correlationFigureDetails(current,role) {
  return {role,source:`${current.sourceLabel || state.source}${current.selectedLot?` · Lot ${current.selectedLot}`:''}`};
}

function correlationSharedExtents(current) {
  if(!current?.comparison)return {};
  const included=[...current.result.included,...current.comparison.result.included];
  const x=paddedExtent(included.map(pair=>pair.x)),y=paddedExtent(included.map(pair=>pair.y));
  return {extentX:integerChartAxis([x.min,x.max]),extentY:integerChartAxis([y.min,y.max])};
}

function saveCorrelationSnapshot(secondary=false) {
  if (exportEdited(secondary?'correlation-comparison-chart':'correlation-chart')) return;
  const root=state.lastCorrelation,current=secondary?root?.comparison:root;
  if(!current)throw new Error('Run the correlation comparison before exporting.');
  const canvas=document.createElement('canvas');
  drawScatter(canvas,current,{details:correlationFigureDetails(current,secondary?'Comparison':'Primary'),dimensions:{width:1100,height:720},...correlationSharedExtents(root)});
  const fileName=`${baseFileName()}_${safeFilePart(current.selectedLot || current.sourceLabel || 'Correlation')}_${safeFilePart(current.yParameter)}_vs_${safeFilePart(current.xParameter)}_Correlation.png`;
  const link=document.createElement('a');link.href=canvas.toDataURL('image/png');link.download=fileName;document.body.append(link);link.click();link.remove();
  setStatus(`Saved ${fileName}.`,false,true);
}

function saveCorrelationOverlaySnapshot() {
  if (exportEdited('correlation-overlay-chart')) return;
  const current=state.lastCorrelation;if(!current?.comparison)throw new Error('Run a correlation comparison before exporting.');
  const canvas=document.createElement('canvas');drawCorrelationOverlay(canvas,current,{width:1200,height:820});
  const fileName=`${baseFileName()}_${safeFilePart(current.yParameter)}_vs_${safeFilePart(current.xParameter)}_Correlation_Comparison.png`;
  const link=document.createElement('a');link.href=canvas.toDataURL('image/png');link.download=fileName;document.body.append(link);link.click();link.remove();
  setStatus(`Saved ${fileName}.`,false,true);
}

function renderExportNote() {
  if (!state.parameters.length) return;
  const parameter = byId("export-parameter").value || state.parameters[0];
  const includedZones = selectedZones("export-zones");
  let count = 0;
  try {
    count = Math.max(0, buildOriginExport(state.headers, filteredRows(), parameter, includedZones).length - 1);
  } catch {
    count = 0;
  }
  byId("export-result").innerHTML = `
    <div class="metric-grid">
      ${metric("Filtered rows", formatInteger(filteredRows().length))}
      ${metric("Summary lots", formatInteger(buildFullSummary(state.headers, filteredRows()).rows.length))}
      ${metric("Origin values", formatInteger(count))}
    </div>
  `;
}

function downloadSummaryCsv() {
  const summary = buildFullSummary(state.headers, filteredRows());
  downloadText(`${baseFileName()}_summary.csv`, toCsv([summary.headers, ...summary.rows]), "text/csv;charset=utf-8");
}

function downloadOriginCsv() {
  const rows = buildOriginExport(state.headers, filteredRows(), byId("export-parameter").value, selectedZones("export-zones"));
  downloadText(`${baseFileName()}_origin.csv`, toCsv(rows), "text/csv;charset=utf-8");
}

function downloadAnalysisWorkbook() {
  const XLSX = getXlsx();
  const workbook = XLSX.utils.book_new();
  const exportRows = filteredRows();
  const cleanSheetName = /Clean_Data_Cor/i.test(state.source) ? "Clean_Data_Cor" : "Clean_Data";
  const summary = buildFullSummary(state.headers, exportRows);
  appendSheet(workbook, cleanSheetName, [state.headers, ...exportRows]);
  appendSheet(workbook, "Summary", [summary.headers, ...summary.rows]);
  const parameter = byId("export-parameter").value || state.parameters[0];
  const zones = selectedZones("export-zones");
  if (state.parameters.length) {
    appendSheet(workbook, "Origin_Long_App", buildOriginExport(state.headers, filteredRows(), parameter, zones));
    appendSheet(workbook, "Origin_Wide_App", buildOriginExportWide(state.headers, filteredRows(), parameter, zones));
  }
  if (state.lastStructuredCorrelation) {
    appendSheet(workbook, "Correlation_Structured", structuredCorrelationTable(state.lastStructuredCorrelation));
    appendSheet(workbook, "Correlation_Removal_History", [
      ["Y", "X", "Method", "Step", "Removal", "Excluded", "Remaining", "Pearson r after removal", "Step removed (%)", "Total removed (%)", "Time"],
      ...state.lastStructuredCorrelation.results.flatMap(row => (row.trimHistory || []).map((step, index) =>
        [row.yParameter, row.xParameter, row.method, index + 1, step.description, step.removed, step.remaining, step.r === null ? "n.a." : step.r, step.removedPercent, step.cumulativeRemovedPercent, step.savedAt || ""]))
    ]);
    appendSheet(workbook, "Correlation_Settings", [["Source", state.lastStructuredCorrelation.source], ["Data scope", state.lastStructuredCorrelation.scope],
      ["Method", state.lastStructuredCorrelation.method], ["Coverage", state.lastStructuredCorrelation.coverage], ["Minimum N", state.lastStructuredCorrelation.minN],
      ["Minimum paired Zones", state.lastStructuredCorrelation.minRegions], ["Expected Zones", state.lastStructuredCorrelation.expectedRegions.join(", ")]]);
  }
  if (state.lastGaussian) {
    const { parameter: gaussianParameter, zones: gaussianZones, fit } = state.lastGaussian;
    appendSheet(workbook, "GaussianFit_App", [
      ["Parameter", gaussianParameter],
      ["Fit method", fit.method],
      ["Huber iterations", fit.iterations || 0],
      ["Data scope", state.lastGaussian.scope],
      ["Excel rows", state.lastGaussian.visibleExcelRowsOnly ? "Visible only" : "All rows in selected lots"],
      ["Zones", gaussianZones.map((zone) => `Zone ${zone}`).join(", ")],
      ["Fit N", fit.n],
      ["Visible N", fit.visibleN],
      ["Points excluded", fit.excluded],
      ["Excluded by range", fit.excludedByRange],
      ["Outside histogram", fit.outsideHistogram],
      ["Histogram N", fit.histogramN],
      ["Recorded below limit", fit.belowLimit],
      ["Lots used", fit.lotCount],
      ["MRs used", fit.batchCount],
      ["Bin width", fit.binWidth],
      ["Histogram start", fit.start],
      ["Histogram end", fit.end],
      ["Mean", fit.mean],
      ["Sigma", fit.sigma],
      ["2.5% low cutoff", fit.low25],
      ["97.5% cutoff", fit.high25],
      ["15% low cutoff", fit.low15],
      ["85% cutoff", fit.high15],
      ["SSE", fit.sse],
      [],
      ["Bin", "Observed", "Gaussian"],
      ...fit.bins.map((bin) => [bin.center, bin.observed, bin.gaussian])
    ]);
  }
  if (state.gaussianSnapshots.length) {
    appendSheet(workbook, "Gaussian_Snapshots", [
      ["Saved", "File", "Parameter", "Zones", "Data scope", "N", "Mean", "Sigma"],
      ...state.gaussianSnapshots.map((item) => [
        item.savedAt, item.fileName, item.parameter, item.zones, item.scope, item.n, item.mean, item.sigma
      ])
    ]);
  }
  for (const exported of state.gaussianExtremeExports) appendSheet(workbook, exported.name, exported.table);
  if (state.lastTrend) {
    const { scope, result: trend } = state.lastTrend;
    appendSheet(workbook, "ParameterTrend_App", [
      ["Parameter", trend.parameter],
      ["Data scope", scope],
      ["Rolling MRs", trend.rollingWindow],
      ["Visible MRs", trend.batches.length],
      ["Visible lots", trend.lots.length],
      ["Auswertung date keys", trend.lookupCount],
      ["Lot-code fallback", trend.fallbackCount],
      ["Lot center", trend.lotCenter],
      ["Lot sigma", trend.lotSigma],
      ["MR center", trend.batchCenter],
      ["MR sigma", trend.batchSigma],
      [],
      ["Lot date", "Lot", "Lot mean", "Lot SD", "N values", "Center", "+2 SD", "-2 SD"],
      ...trend.lots.map((item) => [
        new Date(item.date), item.lot, item.mean, item.sigma, item.n,
        trend.lotCenter, trend.lotCenter + 2 * trend.lotSigma, trend.lotCenter - 2 * trend.lotSigma
      ]),
      [],
      ["DateTime", "Lot", "MR N", "MR mean", "MR SD", "Rolling mean", "Center", "+2 SD", "-2 SD", ...ZONES.map((zone) => `Zone ${zone}`)],
      ...trend.batches.map((item) => [
        new Date(item.date), item.lot, item.batch, item.mean, item.sigma, item.rollingMean,
        trend.batchCenter, trend.batchCenter + 2 * trend.batchSigma, trend.batchCenter - 2 * trend.batchSigma,
        ...item.zones
      ]),
      ...(trend.regional ? [
        [],
        ["Zone", "N MRs", "Mean value", "Mean bias", "Bias SD", "95% CI low", "95% CI high", "Signal"],
        ...trend.zoneBias.map((item) => [
          `Zone ${item.zone}`, item.n, item.meanValue, item.meanBias, item.biasSigma, item.ciLow, item.ciHigh, item.signal
        ])
      ] : [])
    ]);
  }
  if (state.lastPeriod) {
    const rows = [
      ["Period / Lot Comparison"],
      ["Data scope", state.lastPeriod.scope],
      ["Mode", state.lastPeriod.mode],
      ["Plot", state.lastPeriod.plot],
      []
    ];
    state.lastPeriod.results.forEach((result) => {
      rows.push([result.parameter], ...periodComparisonRows(result), []);
    });
    appendSheet(workbook, "Period_Comparison_App", rows);
  }
  if (state.lastCorrelation) {
    const { xParameter, yParameter, result } = state.lastCorrelation;
    const grouped=state.lastCorrelation.analysisType==="value-band";
    appendSheet(workbook, "Correlation_App", [
      ["X parameter", xParameter],
      ["Y parameter", yParameter],
      ["Data scope", state.lastCorrelation.scope],
      ...(grouped ? [
        ["Group by",result.groupAxis.toUpperCase()],["Band width",result.bandWidth],
        ["Minimum Lots",result.minimumLots],["Included bands",result.rawN],["Excluded bands",result.excludedN],
        ["Averaging method",result.methodLabel],["Skipped pairs missing IDs",result.skipped],
        ["X and Y SD","Sample SD across "+result.unit+" within each band"]
      ] : [
        ["Pair removal", state.lastCorrelation.removalMethod],
        ["Removal value", state.lastCorrelation.removalValue],
        ["Included pairs", result.rawN],
        ["Excluded pairs", result.excludedN]
      ]),
      ["Pearson r", result.r],
      ["Slope", result.slope],
      ["Intercept", result.intercept],
      [],
      ...(grouped ? bandTable(result.pairs) : [
        ["Lot", "MR N", "Zone", "X value", "Y value", "Status"],
        ...result.pairs.map((pair) => [pair.lot, pair.batch, `Zone ${pair.zone}`, pair.x, pair.y, pair.included ? "Included" : `Excluded: ${pair.exclusionReason || "Extreme"}`])
      ])
    ]);
  }
  if (state.lastAssessment) {
    const { parameter: assessmentParameter, lot, mode, assessment } = state.lastAssessment;
    const batchZoneMode = assessment.referenceGranularity === "batch-zone";
    const equalLotMode = mode === "equal-lots";
    const assessmentRows = [
      ["Parameter", assessmentParameter],
      ["Lot", lot],
      ["Reference", mode],
      ...(equalLotMode ? [["Reference Lots", ...assessment.referenceLots], ["Sigma", "Equal-Lot population SD (within + between)"]] : []),
      ["Historical matching", batchZoneMode ? "MR + Zone" : "Zone only"],
      ["Overall", assessment.overall],
      ["Compared", assessment.comparedCount],
      ["Monitor", assessment.monitorCount],
      ["Out of range", assessment.outlierCount],
      ["No history", assessment.noHistoryCount],
      ["History excluded", assessment.historyExcluded],
      [],
      ["Parameter", "N", "Mean Z", "Z SD", "Monitor %", "Out %", "Signal"],
      ...assessment.summaries.map((item) => [item.parameter, item.n, item.meanZ, item.zSigma, item.monitorPct, item.outlierPct, item.signal]),
      [],
      ["MR N", ...assessment.columns.map((column) => column.header)],
      ["Mu", ...assessment.columns.map((column) => batchZoneMode ? "Per MR" : column.reference.mean)],
      ["Sigma", ...assessment.columns.map((column) => batchZoneMode ? "Per MR" : column.reference.sigma)],
      ...assessment.grid.map((row) => [row.batch, ...row.values])
    ];
    if (batchZoneMode) assessmentRows.push(
      [],
      ["Applied MR + Zone References"],
      ["MR N", "Parameter", "Zone", equalLotMode ? "Lots" : "N", "Mu", "Sigma", equalLotMode ? "Values" : "Excluded"],
      ...assessment.appliedReferences.map((item) => [item.batch, item.parameter, item.zone, item.n, item.mean, item.sigma, equalLotMode ? item.valueCount : item.excluded])
    );
    if (equalLotMode && !batchZoneMode) assessmentRows.push(
      [], ["Applied Equal Lot References"], ["Parameter / Zone", "Lots", "Values", "Mu", "Sigma"],
      ...assessment.columns.map((column) => [column.header, column.reference.lotCount, column.reference.valueCount, column.reference.mean, column.reference.sigma])
    );
    appendSheet(workbook, "NewLot_Assessment_App", assessmentRows);
  }
  if (state.lastRelease) {
    const release = state.lastRelease.result;
    appendSheet(workbook, "Lot_Release_App", [
      ["Lot Release Summary", release.selectedLot],
      ["Overall status", release.overall],
      ["Reference", state.lastRelease.reference],
      ["Monitor limit (SD)", release.monitorLimit],
      ["Not OK limit (SD)", release.notOkLimit],
      [],
      ["Parameter", "Status", "Lot N", "Ref N", "Lot Mean", "Ref Mean", "Mean Delta", "Mean Z", "Lot CV", "Ref CV", "CV Ratio", "Max Zone Bias Delta", "Monitor Points", "Not OK Points"],
      ...release.results.map((item) => [item.parameter, item.status, item.lotN, item.referenceN, item.lotMean, item.referenceMean, item.meanDelta, item.meanZ, item.lotCv, item.referenceCv, item.cvRatio, item.maxZoneBiasDelta, item.monitorPoints, item.notOkPoints])
    ]);
  }
  writeDataLabelsToWorkbook(workbook, state.headers, exportRows);
  XLSX.writeFile(workbook, `${baseFileName()}_analysis.xlsx`, { cellStyles: true });
}

function appendSheet(workbook, name, rows) {
  const XLSX = getXlsx();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(workbook, sheet, safeSheetName(name));
}

function dataRows() {
  return state.rows.filter((row) => isDataRow(state.headers, row));
}

function selectedRows() {
  const filterMode = byId("filter-mode").value || "all";
  const typeValue = byId("type-filter").value || ALL;
  const lotColumn = headerIndex(state.headers, "Lot");
  const typeColumn = headerIndex(state.headers, "Type");
  const classificationColumn = headerIndex(state.headers, "Classification");
  const keyword = byId("classification-keyword").value;
  const range = filterMode === "lot-range" ? selectedLotRange() : null;
  return dataRows().filter((row) => {
    if (typeValue !== ALL && typeColumn >= 0 && text(row[typeColumn]) !== typeValue) return false;
    if (filterMode === "lots" && lotColumn >= 0 && !state.filterSelections.lots.has(text(row[lotColumn]))) return false;
    if (filterMode === "lot-range" && !lotInRange(text(row[lotColumn]), range)) return false;
    if (filterMode === "classification-keyword" && !classificationIncludesKeyword(row[classificationColumn], keyword)) return false;
    if (filterMode === "classification") {
      const value = classificationColumn >= 0 && text(row[classificationColumn])
        ? text(row[classificationColumn])
        : UNCLASSIFIED;
      if (!state.filterSelections.classification.has(value)) return false;
    }
    return true;
  });
}

function syncLotPeriodControls() {
  const enabled = byId("limit-lot-period").checked;
  byId("lot-period-fields").hidden = !enabled;
  byId("lot-period-start").disabled = !enabled;
  byId("lot-period-end").disabled = !enabled;
}

async function updateLotPeriodFilter() {
  syncLotPeriodControls();
  invalidateAnalyses();
  if (state.periodFilterLoading) {
    renderCurrentData();
    return;
  }
  state.periodFilterError = "";
  if (byId("limit-lot-period").checked && !(state.trendDateLookup instanceof Map)) {
    state.periodFilterLoading = true;
    renderCurrentData();
    try {
      await loadTrendDateLookup();
    } catch (error) {
      state.periodFilterError = error.message || "Production dates could not be loaded.";
    } finally {
      state.periodFilterLoading = false;
    }
  }
  renderCurrentData();
  const result = lotPeriodSelection();
  setStatus(result.error || "Lot period filter updated.", Boolean(result.error), !result.error);
}

function analysisRows() {
  return periodEligibleRows(state.headers, dataRows());
}

function eligibleLots() {
  const column = headerIndex(state.headers, "Lot");
  return column < 0 ? [] : getLotValues(analysisRows(), column);
}

function refreshPeriodLotChoices() {
  renderFilterOptions();
  syncGaussianLotChoices();
  syncGaussianMethod();
  syncCorrelationComparisonControls();
  syncZoneProfileLots();
  syncPeriodLots();
  const lots = eligibleLots();
  const release = byId("release-lot");
  fillSelect(release, lots, release.value);
  release.disabled = byId("run-release").disabled = !lots.length;
}

function periodEligibleRows(headers, rows) {
  return lotPeriodSelection(rows, headers).rows;
}

function lotPeriodSelection(rows = null, headers = state.headers) {
  rows ??= selectedRows();
  if (!byId("limit-lot-period").checked) return { rows, undatedLotCount: 0 };
  try {
    if (state.periodFilterLoading) throw new Error("Reading production dates...");
    if (state.periodFilterError) throw new Error(state.periodFilterError);
    return filterLotsByPeriod(headers, rows, state.trendDateLookup || new Map(), {
      startDate: byId("lot-period-start").value,
      endDate: byId("lot-period-end").value
    });
  } catch (error) {
    return { rows: [], undatedLotCount: 0, error: error.message };
  }
}

function filteredRows() {
  return lotPeriodSelection().rows;
}

function rowsForAnalysis(scopeId) {
  if(isLotGroupScope(byId(scopeId).value))return lab.groupRows(byId(scopeId).value,state.source,state.headers,analysisRows());
  return byId(scopeId).value === "all" ? analysisRows() : filteredRows();
}

function syncAssessmentLots() {
  if (!state.headers.length) return;
  const lots = eligibleLots();
  const previous = byId("assessment-lot").value;
  fillSelect(byId("assessment-lot"), lots, lots.includes(previous) ? previous : lots[0]);
  byId("assessment-lot").disabled = !lots.length;
  byId("run-assessment").disabled = !lots.length;
  syncAssessmentReferenceLots();
  syncAssessmentCompareLots();
}

function syncAssessmentCompareLots() {
  const selectedLot = byId("assessment-lot").value;
  const control = byId("assessment-compare-lot");
  const lots = eligibleLots().filter((lot) => !sameDataValue(lot, selectedLot));
  const previous = control.value;
  fillSelect(control, ["", ...lots], lots.some((lot) => sameDataValue(lot, previous)) ? previous : "", (value) => value || "One Lot");
  control.disabled = !lots.length;
}

function syncAssessmentReferenceLots() {
  const selectedLot = byId("assessment-lot").value;
  const lots = eligibleLots().filter((lot) => text(lot).toUpperCase() !== text(selectedLot).toUpperCase());
  const previous = byId("assessment-reference-lot").value;
  fillSelect(byId("assessment-reference-lot"), lots, lots.includes(previous) ? previous : lots[0]);
  byId("assessment-reference-lot").disabled = !lots.length || byId("assessment-reference").value !== "reference-lot";
  const available = new Set(availableEqualReferenceLots().map(assessmentLotKey));
  state.equalReferenceLots = new Set([...state.equalReferenceLots].filter((lot) => available.has(lot)));
  renderEqualReferenceChoices();
}

function assessmentLotKey(value) {
  const rendered = text(value);
  return rendered && Number.isFinite(Number(rendered)) ? String(Number(rendered)) : rendered.toUpperCase();
}

function availableEqualReferenceLots() {
  const target = assessmentLotKey(byId("assessment-lot").value);
  return [...new Map(eligibleLots().filter((lot) => assessmentLotKey(lot) !== target)
    .map((lot) => [assessmentLotKey(lot), lot])).values()];
}

function updateEqualReferenceCount() {
  byId("assessment-equal-count").textContent = `${state.equalReferenceLots.size} selected (minimum 2)`;
}

function renderEqualReferenceChoices() {
  const search = text(byId("assessment-equal-search").value).toUpperCase();
  const lots = availableEqualReferenceLots().filter((lot) => text(lot).toUpperCase().includes(search));
  byId("assessment-equal-options").innerHTML = lots.map((lot) => {
    const key = assessmentLotKey(lot);
    return `<label><input type="checkbox" value="${escapeHtml(key)}" ${state.equalReferenceLots.has(key) ? "checked" : ""}><span>${escapeHtml(lot)}</span></label>`;
  }).join("");
  updateEqualReferenceCount();
}

function syncAssessmentReferenceMode() {
  const mode = byId("assessment-reference").value;
  byId("assessment-equal-lots-field").hidden = mode !== "equal-lots";
  byId("assessment-reference-lot-field").hidden = mode !== "reference-lot";
  byId("assessment-reference-lot").disabled = mode !== "reference-lot" || !byId("assessment-reference-lot").options.length;
  const manual = mode === "manual";
  byId("assessment-mu").disabled = !manual;
  byId("assessment-sigma").disabled = !manual;
  if (manual && byId("assessment-parameter").value === "All parameters") {
    byId("assessment-parameter").value = state.v90Parameters[0] || "";
  }
  const parameter = byId("assessment-parameter").value;
  const completeRegional = parameter !== "All parameters" && zoneColumns(state.headers, parameter)?.every((column) => column >= 0);
  const batchZoneAvailable = !manual && completeRegional;
  if (!batchZoneAvailable) byId("assessment-granularity").value = "zone";
  byId("assessment-granularity").disabled = !batchZoneAvailable;
}

function isDataRow(headers, row) {
  if (isEmptyRow(row)) return false;
  const lotColumn = headerIndex(headers, "Lot");
  const nColumn = headerIndex(headers, "N");
  const typeColumn = headerIndex(headers, "Type");
  if (lotColumn >= 0 && !text(row[lotColumn])) return false;
  if (nColumn >= 0 && /^(AVG|SD)\b/i.test(text(row[nColumn]))) return false;
  if (typeColumn >= 0 && /summary|probe/i.test(text(row[typeColumn]))) return false;
  return true;
}

function getTypeValues() {
  const typeColumn = headerIndex(state.headers, "Type");
  if (typeColumn < 0) return [];
  const values = new Set();
  for (const row of dataRows()) {
    const value = text(row[typeColumn]);
    if (value) values.add(value);
  }
  return [...values].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

function chooseCleanSource(sheets) {
  if (sheets.includes("Clean_Data")) return "Clean_Data";
  if (sheets.includes("Clean_Data_Cor")) return "Clean_Data_Cor";
  throw new Error("This workbook does not contain a Clean_Data sheet.");
}

function renderZoneChoices(containerId, name) {
  const container = byId(containerId);
  container.replaceChildren();
  for (const zone of ZONES) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = name;
    input.value = String(zone);
    input.checked = true;
    label.append(input, document.createTextNode(`Zone ${zone}`));
    container.append(label);
  }
  container.addEventListener("change", () => {
    if (containerId === "export-zones") renderExportNote();
    if (containerId === "gaussian-zones") invalidateGaussian();
  });
}

function selectedZones(containerId) {
  return [...byId(containerId).querySelectorAll("input:checked")].map((input) => Number(input.value));
}

function fillSelect(select, values, preferredValue, labelFor = (value) => value) {
  const previous = preferredValue || select.value;
  select.replaceChildren();
  values.forEach((value) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = labelFor(value);
    option.selected = value === previous;
    select.append(option);
  });
  if (!select.value && select.options.length) select.selectedIndex = 0;
}

function syncGaussianMethod() {
  const parameter = byId("gaussian-parameter").value.toLowerCase();
  const methodSelect = byId("gaussian-method");
  const truncatedOption = methodSelect.querySelector('option[value="nacl-truncated"]');
  truncatedOption.disabled = parameter !== "nacl";
  if (truncatedOption.disabled && methodSelect.value === "nacl-truncated") methodSelect.value = "standard";
  const mixture=methodSelect.value==='mixture-2'||methodSelect.value==='mixture-3';
  const comparisonRequested=Boolean(byId('gaussian-compare-data-scope').value!=='none'||byId('gaussian-compare-parameter').value||byId('gaussian-compare-source')?.value||byId('gaussian-compare-worksheet')?.value);
  const comparison2Requested=byId('gaussian-compare2-data-scope').value!=='none';
  byId('gaussian-mixture-row').hidden=!mixture;
  byId('gaussian-initial-means').disabled=!mixture || !state.workbook;
  byId('gaussian-compare-initial-means-field').hidden=!mixture || !comparisonRequested;
  byId('gaussian-compare-initial-means').disabled=!mixture || !comparisonRequested || !state.workbook;
  byId('gaussian-compare2-initial-means-field').hidden=!mixture||!comparison2Requested;
  byId('gaussian-compare2-initial-means').disabled=!mixture||!comparison2Requested||!state.workbook;
  const count=methodSelect.value==='mixture-3'?3:2;
  if(mixture){
    byId('gaussian-initial-means').placeholder=`Auto; ${count} means, e.g. ${count===2?'85, 105':'80, 95, 110'}`;
    byId('gaussian-compare-initial-means').placeholder=byId('gaussian-initial-means').placeholder;
    byId('gaussian-compare2-initial-means').placeholder=byId('gaussian-initial-means').placeholder;
  }
}

function syncGaussianWorksheetChoices() {
  const primarySelect=byId('gaussian-worksheet'),comparisonSelect=byId('gaussian-compare-worksheet');
  if(!primarySelect||!comparisonSelect)return;
  if(combinedContext.active){
    fillSelect(primarySelect,[state.source],state.source);
    fillSelect(comparisonSelect,[''],'',value=>value||'Use primary');
    primarySelect.disabled=true;comparisonSelect.disabled=true;
  } else {
    const names=gaussianWorksheetNames().filter(name=>{
      try{return getRegionalParameters(gaussianDatasetForWorksheet(name).headers).length>0;}catch{return false;}
    });
    const primaryValue=names.includes(primarySelect.value)?primarySelect.value:(names.includes(state.source)?state.source:names[0]||'');
    fillSelect(primarySelect,names,primaryValue);
    const comparisonChoices=['',...names];
    const comparisonValue=comparisonChoices.includes(comparisonSelect.value)?comparisonSelect.value:'';
    fillSelect(comparisonSelect,comparisonChoices,comparisonValue,value=>value||'Use primary');
    primarySelect.disabled=!names.length;comparisonSelect.disabled=!names.length;
  }
  const primaryWorksheet=primarySelect.value||state.source;
  const primaryParameters=getRegionalParameters(gaussianDatasetForWorksheet(primaryWorksheet).headers);
  const parameterSelect=byId('gaussian-parameter'),priorParameter=parameterSelect.value;
  fillSelect(parameterSelect,primaryParameters,primaryParameters.includes(priorParameter)?priorParameter:primaryParameters[0]);
  parameterSelect.disabled=!primaryParameters.length;
  syncGaussianComparisonParameter();
  syncGaussianLotChoices();
  syncGaussianZoneChoices();
}

function syncGaussianComparisonParameter() {
  const select=byId('gaussian-compare-parameter');if(!select)return;
  const primary=byId('gaussian-parameter').value,previous=select.value;
  const primaryWorksheet=byId('gaussian-worksheet')?.value||state.source;
  const comparisonWorksheet=byId('gaussian-compare-worksheet')?.value||primaryWorksheet;
  const parameters=getRegionalParameters(gaussianDatasetForWorksheet(comparisonWorksheet).headers);
  const choices=['',...parameters.filter(parameter=>parameter!==primary)];
  fillSelect(select,choices,choices.includes(previous)?previous:'',value=>value||'Use primary');
  select.disabled=!parameters.length;
  const distinct=Boolean(select.value);
  byId('shared-sheet').textContent=primaryWorksheet||'Use primary';
  byId('shared-parameter').textContent=primary||'Use primary';
  byId('bin-name').textContent=distinct?primary:'Histogram';
  byId('compare-bin-name').textContent=select.value;
  byId('comparison-bins').hidden=!distinct;
  for(const name of ['bin-width','start','end'])byId('gaussian-compare-'+name).disabled=!distinct;
}

function syncGaussianZoneChoices() {
  const primaryWorksheet=byId('gaussian-worksheet')?.value||state.source;
  const comparisonWorksheet=byId('gaussian-compare-worksheet')?.value||primaryWorksheet;
  const primaryParameter=byId('gaussian-parameter').value;
  const comparisonParameter=byId('gaussian-compare-parameter').value||primaryParameter;
  const comparisonRequested=byId('gaussian-compare-data-scope').value!=='none'||Boolean(byId('gaussian-compare-worksheet')?.value||byId('gaussian-compare-parameter').value);
  const primaryColumns=zoneColumns(gaussianDatasetForWorksheet(primaryWorksheet).headers,primaryParameter)||[];
  const comparisonColumns=zoneColumns(gaussianDatasetForWorksheet(comparisonWorksheet).headers,comparisonParameter)||[];
  byId('gaussian-zones').querySelectorAll('input').forEach(input=>{
    const zone=Number(input.value)-1;
    const available=(primaryColumns[zone]??-1)>=0&&(!comparisonRequested||(comparisonColumns[zone]??-1)>=0);
    input.disabled=!available;
    if(!available)input.checked=false;
    else if(![...byId('gaussian-zones').querySelectorAll('input')].some(item=>item.checked&&!item.disabled))input.checked=true;
  });
}

function syncZoneChoices(containerId, parameter) {
  const columns = zoneColumns(state.headers, parameter) || [];
  byId(containerId).querySelectorAll("input").forEach((input) => {
    const available = (columns[Number(input.value) - 1] ?? -1) >= 0;
    input.disabled = !available;
    input.checked = available;
  });
}

function syncStructuredCorrelationControls(refreshParameters = true) {
  const structured = byId("correlation-analysis").value === "structured";
  const valueBand = byId("correlation-analysis").value === "value-band";
  byId("correlation-structured-settings").hidden = !structured;
  byId("correlation-value-band-settings").hidden = !valueBand;
  ["correlation-band-method","correlation-band-axis","correlation-band-width","correlation-band-min-lots"].forEach(id=>{byId(id).disabled=!valueBand;});
  const singleScope=byId('correlation-data-scope').querySelector('option[value="single"]');
  if(singleScope)singleScope.disabled=structured||valueBand;
  if((structured||valueBand)&&byId('correlation-data-scope').value==='single')byId('correlation-data-scope').value='filtered';
  ["correlation-scope"].forEach(id => { byId(id).closest("label").hidden = structured; });
  ["correlation-outliers", "correlation-removal"].forEach(id => { byId(id).closest("label").hidden = structured||valueBand; });
  if (refreshParameters) {
    const choices = structured ? state.structuredParameters : state.parameters;
    fillSelect(byId("correlation-y"), choices, byId("correlation-y").value || choices[0]);
    fillSelect(byId("correlation-x"), choices, byId("correlation-x").value || choices[1]);
    if (byId("correlation-x").value === byId("correlation-y").value && choices.length > 1) byId("correlation-x").value = choices.find(value => value !== byId("correlation-y").value);
  }
  byId("correlation-x").disabled = structured && byId("correlation-compare").value === "all";
  ["correlation-coverage", "correlation-min-regions"].forEach(id => { byId(id).disabled = !structured; });
  byId("correlation-expected-regions").disabled = !structured || byId("correlation-coverage").value !== "strict";
  byId("run-correlation").disabled = (structured ? state.structuredParameters : state.parameters).length < 2;
  syncCorrelationZones();
}

function syncCorrelationZones() {
  const xColumns = zoneColumns(state.headers, byId("correlation-x").value) || [];
  const yColumns = zoneColumns(state.headers, byId("correlation-y").value) || [];
  [...byId("correlation-scope").options].forEach((option) => {
    if (option.value === "all") return;
    const zone = Number(option.value) - 1;
    option.disabled = !((xColumns[zone] ?? -1) >= 0 && (yColumns[zone] ?? -1) >= 0);
  });
  if (byId("correlation-scope").selectedOptions[0]?.disabled) byId("correlation-scope").value = "all";
}

function syncCorrelationRemovalInput() {
  const method = byId("correlation-outliers").value;
  const input = byId("correlation-removal");
  const label = byId("correlation-removal-label");
  const previousKind = input.dataset.removalKind;
  if (previousKind === "percent") input.dataset.percentValue = input.value;
  if (previousKind === "count") input.dataset.countValue = input.value;
  const kind = method === "ratio" ? "percent" : method === "keep" ? "none" : "count";
  if (kind === "percent") {
    label.textContent = "Maximum removal %";
    input.min = "0";
    input.max = "50";
    input.step = "0.1";
    input.inputMode = "decimal";
    input.value = input.dataset.percentValue || "0.5";
  } else {
    label.textContent = kind === "count" ? "Points to remove (N)" : "Points to remove";
    input.min = "0";
    input.removeAttribute("max");
    input.step = "1";
    input.inputMode = "numeric";
    if (kind === "count") input.value = input.dataset.countValue || "1";
  }
  input.disabled = kind === "none";
  input.dataset.removalKind = kind;
}

function renderTable(rows, options = {}) {
  if (!rows.length || rows.length === 1 && rows[0].length === 0) {
    return `<p class="empty-state">${options.empty || "No rows."}</p>`;
  }
  const [headers, ...body] = rows;
  return `
    <table>
      <thead><tr>${headers.map((cell) => `<th>${escapeHtml(cell)}</th>`).join("")}</tr></thead>
      <tbody>${body.map((row) => `<tr>${headers.map((_, index) => `<td>${formatCell(row[index])}</td>`).join("")}</tr>`).join("")}</tbody>
    </table>
  `;
}

function renderAssessmentTable(rows, gridRows, availableZones) {
  const [headers, ...body] = rows;
  return `
    <table>
      <thead><tr>${headers.map((cell) => `<th>${escapeHtml(cell)}</th>`).join("")}</tr></thead>
      <tbody>${body.map((row, rowIndex) => {
        const statusRow = rowIndex >= 2 ? gridRows[rowIndex - 2]?.states : null;
        return `<tr>${headers.map((_, columnIndex) => {
          const zone = availableZones[columnIndex - 1];
          const status = statusRow?.[zone - 1];
          const className = status ? ` class="${statusClass(status)}"` : "";
          return `<td${className}>${formatCell(row[columnIndex])}</td>`;
        }).join("")}</tr>`;
      }).join("")}</tbody>
    </table>
  `;
}

function gaussianModelOverlap(primary,comparison) {
  if(!primary.components?.length && !comparison.components?.length)return gaussianOverlapCoefficient(primary.mean,primary.sigma,comparison.mean,comparison.sigma);
  const asComponents=fit=>fit.components?.length?fit.components.filter((_,index)=>!Array.isArray(fit.selectedComponentIndexes)||fit.selectedComponentIndexes.includes(index)):[{weight:1,mean:fit.mean,sigma:fit.sigma}];
  const first=asComponents(primary),second=asComponents(comparison),all=[...first,...second];
  const start=Math.min(...all.map(component=>component.mean-6*component.sigma));
  const end=Math.max(...all.map(component=>component.mean+6*component.sigma));
  if(!(end>start))return 0;
  const density=(value,components)=>components.reduce((sum,component)=>sum+component.weight*Math.exp(-0.5*((value-component.mean)/component.sigma)**2)/(component.sigma*Math.sqrt(2*Math.PI)),0);
  // Include narrow component peaks even when the other model has a very wide spread.
  const breaks=[...new Set(all.flatMap(c=>[-6,-3,0,3,6].map(z=>c.mean+z*c.sigma)))].sort((a,b)=>a-b);
  let area=0;
  for(let j=1;j<breaks.length;j++){
    const width=(breaks[j]-breaks[j-1])/320;
    for(let i=0;i<320;i++){
      const value=breaks[j-1]+(i+.5)*width;
      area+=Math.min(density(value,first),density(value,second))*width;
    }
  }
  return Math.max(0,Math.min(1,area));
}

function drawGaussianOverlay(canvas, primary, comparison, details={}, dimensions, comparison2=null) {
  if (renderEdited(canvas)) return;
  if(!canvas||!primary?.bins?.length||!comparison?.bins?.length)return;
  const independentAxes=Boolean(details.independentAxes);
  const sharedAxis=integerChartAxis([Math.min(primary.start,comparison.start,comparison2?.start??Infinity),Math.max(primary.end,comparison.end,comparison2?.end??-Infinity)]);
  const primaryAxis=independentAxes?integerChartAxis([primary.start,primary.end]):sharedAxis;
  const comparisonAxis=independentAxes?integerChartAxis([comparison.start,comparison.end]):sharedAxis;
  const {ctx,width,height,colors}=setupCanvas(canvas,dimensions);
  const fontSize=dimensions?18:14,pad={left:58,right:16,top:independentAxes?156:126,bottom:independentAxes?62:38};
  const percent=(value,fit)=>fit.n&&fit.binWidth?value/fit.n/fit.binWidth*100:0;
  const curveSamples=(fit,axis)=>{
    const count=Math.max(480,Math.ceil((dimensions?.width || canvas.clientWidth || 900)*1.5));
    return Array.from({length:count+1},(_,index)=>{
      const value=axis.min+(axis.max-axis.min)*index/count;
      return {value,density:percent(gaussianCurveExpected(fit,value),fit)};
    });
  };
  const primaryCurve=curveSamples(primary,primaryAxis),comparisonCurve=curveSamples(comparison,comparisonAxis),comparison2Curve=comparison2?curveSamples(comparison2,sharedAxis):[];
  const maxValue=Math.max(1,
    ...primary.bins.map(bin=>percent(bin.observed,primary)),
    ...comparison.bins.map(bin=>percent(bin.observed,comparison)),
    ...(comparison2?.bins||[]).map(bin=>percent(bin.observed,comparison2)),
    ...primaryCurve.map(point=>point.density),...comparisonCurve.map(point=>point.density),...comparison2Curve.map(point=>point.density));
  const yAxis=integerChartAxis([0,maxValue]);
  ctx.font=`${fontSize}px sans-serif`;
  pad.left=Math.max(pad.left,...yAxis.ticks.map(value=>ctx.measureText(`${formatInteger(value)}%`).width+14));
  if(width<760)pad.top=independentAxes?212:178;
  const plotWidth=width-pad.left-pad.right,plotHeight=height-pad.top-pad.bottom,maxY=yAxis.max;
  const xScale=(value,axis)=>pad.left+(value-axis.min)/(axis.max-axis.min)*plotWidth;
  const yScale=value=>pad.top+plotHeight-value/maxY*plotHeight;
  ctx.clearRect(0,0,width,height);ctx.fillStyle="#fff";ctx.fillRect(0,0,width,height);
  ctx.strokeStyle=colors.line;ctx.lineWidth=1;ctx.fillStyle=colors.muted;ctx.textAlign="right";
  yAxis.ticks.forEach(value=>{const y=yScale(value);ctx.beginPath();ctx.moveTo(pad.left,y);ctx.lineTo(width-pad.right,y);ctx.stroke();ctx.fillText(`${formatInteger(value)}%`,pad.left-8,y+5);});
  ctx.textAlign="center";
  const primaryTickWidth=Math.max(...primaryAxis.ticks.map(value=>ctx.measureText(formatNumber(value,2)).width))+12;
  const primaryStride=Math.max(1,Math.ceil(primaryTickWidth/(plotWidth/Math.max(1,primaryAxis.ticks.length-1))));
  primaryAxis.ticks.forEach((value,index)=>{const x=xScale(value,primaryAxis);ctx.beginPath();ctx.moveTo(x,pad.top);ctx.lineTo(x,height-pad.bottom);ctx.stroke();if(index%primaryStride===0){ctx.fillStyle=independentAxes?'#195d8d':colors.muted;ctx.fillText(formatNumber(value,2),x,height-pad.bottom+20);}});
  if(independentAxes){
    const comparisonTickWidth=Math.max(...comparisonAxis.ticks.map(value=>ctx.measureText(formatNumber(value,2)).width))+12;
    const comparisonStride=Math.max(1,Math.ceil(comparisonTickWidth/(plotWidth/Math.max(1,comparisonAxis.ticks.length-1))));
    ctx.strokeStyle='#c55418';ctx.fillStyle='#c55418';
    comparisonAxis.ticks.forEach((value,index)=>{const x=xScale(value,comparisonAxis);ctx.beginPath();ctx.moveTo(x,pad.top);ctx.lineTo(x,pad.top-6);ctx.stroke();if(index%comparisonStride===0)ctx.fillText(formatNumber(value,2),x,pad.top-11);});
    ctx.font=`bold ${fontSize}px sans-serif`;ctx.fillText(`Comparison X · ${details.comparisonParameter || 'Comparison'}`,pad.left+plotWidth/2,pad.top-34,plotWidth);
    ctx.fillStyle='#195d8d';ctx.fillText(`Primary X · ${details.primaryParameter || 'Primary'}`,pad.left+plotWidth/2,height-7,plotWidth);
    ctx.font=`${fontSize}px sans-serif`;
  }
  drawFrame(ctx,pad,width,height,colors);
  const series=[
    {fit:primary,axis:primaryAxis,curve:primaryCurve,bar:"rgba(25,93,141,0.30)",line:"#195d8d",label:"Primary",source:details.primary || "Primary"},
    {fit:comparison,axis:comparisonAxis,curve:comparisonCurve,bar:"rgba(216,103,35,0.30)",line:"#c55418",label:"Comparison 1",source:details.comparison || "Comparison 1"},
    ...(comparison2?[{fit:comparison2,axis:sharedAxis,curve:comparison2Curve,bar:"rgba(126,201,153,0.30)",line:"#69b88a",label:"Comparison 2",source:details.comparison2||"Comparison 2"}]:[])
  ];
  ctx.save();ctx.beginPath();ctx.rect(pad.left,pad.top,plotWidth,plotHeight);ctx.clip();
  series.forEach(({fit,axis,bar})=>fit.bins.forEach(bin=>{const x0=xScale(bin.lower,axis),x1=xScale(bin.upper,axis),barHeight=percent(bin.observed,fit)/maxY*plotHeight;ctx.fillStyle=bar;ctx.fillRect(x0+1,pad.top+plotHeight-barHeight,Math.max(1,x1-x0-2),barHeight);}));
  series.forEach(({axis,curve,line})=>{
    ctx.save();
    ctx.beginPath();
    curve.forEach((point,index)=>{const x=xScale(point.value,axis),y=yScale(point.density);if(index===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);});
    ctx.strokeStyle=line;ctx.globalAlpha=0.82;ctx.globalCompositeOperation='multiply';ctx.lineWidth=3.4;ctx.lineJoin='round';ctx.lineCap='round';ctx.stroke();
    ctx.restore();
  });
  series.forEach(({fit,axis,line})=>{if(fit.mean<axis.min||fit.mean>axis.max)return;const x=xScale(fit.mean,axis);ctx.beginPath();ctx.setLineDash([6,4]);ctx.strokeStyle=line;ctx.lineWidth=1.5;ctx.moveTo(x,pad.top);ctx.lineTo(x,height-pad.bottom);ctx.stroke();ctx.setLineDash([]);});
  ctx.restore();
  ctx.textAlign="left";ctx.fillStyle="#172231";ctx.font=`bold ${fontSize+2}px sans-serif`;
  ctx.fillText(`Parameter: ${details.parameter || "—"} · Zones: ${(details.zones || []).join(", ") || "—"}`,pad.left,26,plotWidth);
  ctx.font=`${fontSize}px sans-serif`;ctx.fillStyle=colors.muted;
  ctx.fillText(independentAxes?'Normalized density · Independent X-axes · Compare distribution shape':`Normalized density · Fitted Gaussian overlap: ${formatNumber(gaussianModelOverlap(primary,comparison)*100,1)}%`,pad.left,52,plotWidth);
  series.forEach(({bar,line,label,source,fit},index)=>{
    const stacked=width<760,columnWidth=stacked?plotWidth:plotWidth/series.length-12,x=stacked?pad.left:pad.left+index*plotWidth/series.length,y=stacked?82+index*48:80;
    ctx.fillStyle=bar;ctx.fillRect(x,y-14,24,14);ctx.strokeStyle=line;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(x,y-7);ctx.lineTo(x+24,y-7);ctx.stroke();
    ctx.fillStyle="#172231";ctx.font=`bold ${fontSize}px sans-serif`;ctx.fillText(`${label} · ${source}`,x+32,y,columnWidth-36);
    ctx.fillStyle=colors.muted;ctx.font=`${fontSize}px sans-serif`;ctx.fillText(`N ${formatInteger(fit.n)} · Mu ${formatNumber(fit.mean,3)} · Sigma ${formatNumber(fit.sigma,3)}`,x+32,y+23,columnWidth-36);
  });
}

function gaussianStandardCdf(value) {
  const absolute=Math.abs(value),t=1/(1+0.2316419*absolute);
  const polynomial=t*(0.319381530+t*(-0.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
  const upper=Math.exp(-0.5*absolute*absolute)/Math.sqrt(2*Math.PI)*polynomial;
  return value>=0?1-upper:upper;
}

function gaussianCurveExpected(fit,value,componentIndex=null) {
  if(fit.method==='nacl-truncated'){
    if(!(fit.sigma>0)||value<fit.start||value>fit.end)return 0;
    const lower=gaussianStandardCdf((fit.start-fit.mean)/fit.sigma),upper=gaussianStandardCdf((fit.end-fit.mean)/fit.sigma);
    const normalization=upper-lower;
    return normalization>0?(fit.histogramN || fit.n)*fit.binWidth*Math.exp(-0.5*((value-fit.mean)/fit.sigma)**2)/(fit.sigma*Math.sqrt(2*Math.PI)*normalization):0;
  }
  const density=(mean,sigma)=>sigma>0?Math.exp(-0.5*((value-mean)/sigma)**2)/(sigma*Math.sqrt(2*Math.PI)):0;
  if(fit.components?.length){
    if(Number.isInteger(componentIndex)){
      const component=fit.components[componentIndex];return fit.n*fit.binWidth*component.weight*density(component.mean,component.sigma);
    }
    return fit.components.reduce((sum,component,index)=>(!Array.isArray(fit.selectedComponentIndexes)||fit.selectedComponentIndexes.includes(index))?sum+fit.n*fit.binWidth*component.weight*density(component.mean,component.sigma):sum,0);
  }
  return fit.n*fit.binWidth*density(fit.mean,fit.sigma);
}

function drawGaussian(canvas, fit, mode = "combined", dimensions, display={}) {
  if (renderEdited(canvas)) return;
  if (!canvas || !fit?.bins?.length) return;
  const xAxis = integerChartAxis([fit.start, fit.end]);
  fit = { ...fit, start: xAxis.min, end: xAxis.max };
  const { ctx, width, height, colors } = setupCanvas(canvas, dimensions);
  const exportMode=Boolean(dimensions),fontSize = exportMode ? 26 : 14,fontWeight=exportMode?'700':'400';
  const axisInk=display.highContrast?'#101820':colors.muted,gridInk=display.highContrast?'#a9b4bc':colors.line;
  const pad = { left: exportMode?78:48, right: exportMode?26:12, top: fit.components?.length ? (exportMode ? 150 : 94) : (exportMode ? 170 : 120), bottom: exportMode?60:34 };
  const normalized=Boolean(display.normalized),valueScale=normalized?100/Math.max(1,fit.histogramN || fit.n || 1):1;
  const curveSampleCount=Math.max(720,Math.ceil(width*1.5));
  const curveSamples=Array.from({length:curveSampleCount+1},(_,index)=>({value:fit.start+(fit.end-fit.start)*index/curveSampleCount,expected:gaussianCurveExpected(fit,fit.start+(fit.end-fit.start)*index/curveSampleCount)}));
  const observedPeak=Math.max(1,...fit.bins.map(bin=>bin.observed*valueScale),...curveSamples.map(point=>point.expected*valueScale));
  const yAxis = integerChartAxis([0, Number.isFinite(display.yMax)&&display.yMax>0?display.yMax:observedPeak]);
  ctx.font = `${fontWeight} ${fontSize}px sans-serif`;
  const yLabel=value=>`${formatInteger(value)}${normalized?'%':''}`;
  pad.left = Math.max(pad.left, ...yAxis.ticks.map(value => ctx.measureText(yLabel(value)).width + 14));
  pad.right = Math.max(pad.right, ctx.measureText(formatInteger(xAxis.max)).width / 2 + 8);
  canvas.plotBox={width,height,left:pad.left,right:width-pad.right,top:pad.top,bottom:height-pad.bottom,x:xAxis};
  canvas.dispatchEvent(new Event('plot-redrawn'));
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const maxY = yAxis.max;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = gridInk;
  ctx.lineWidth = exportMode?2:1;
  ctx.fillStyle = axisInk;
  ctx.textAlign = "right";
  yAxis.ticks.forEach(value => {
    const y = pad.top + plotHeight - value / maxY * plotHeight;
    ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(width - pad.right, y); ctx.stroke();
    ctx.fillText(yLabel(value), pad.left - 8, y + 5);
  });
  ctx.textAlign = "center";
  const tickWidth = Math.max(...xAxis.ticks.map(value => ctx.measureText(formatInteger(value)).width)) + 12;
  const tickStride = Math.max(1, Math.ceil(tickWidth / (plotWidth / (xAxis.ticks.length - 1))));
  xAxis.ticks.forEach((value, index) => {
    const x = pad.left + (value - fit.start) / (fit.end - fit.start) * plotWidth;
    ctx.beginPath(); ctx.moveTo(x, pad.top); ctx.lineTo(x, height - pad.bottom); ctx.stroke();
    if (index % tickStride === 0) ctx.fillText(formatInteger(value), x, height - 10);
  });
  drawFrame(ctx, pad, width, height, colors);
  ctx.save();
  ctx.beginPath(); ctx.rect(pad.left, pad.top, plotWidth, plotHeight); ctx.clip();
  if (mode !== "curve") fit.bins.forEach((bin) => {
    const x0 = pad.left + (bin.lower - fit.start) / (fit.end - fit.start) * plotWidth;
    const x1 = pad.left + (bin.upper - fit.start) / (fit.end - fit.start) * plotWidth;
    const barHeight = bin.observed*valueScale / maxY * plotHeight;
    ctx.fillStyle = display.highContrast?'rgba(25,93,141,0.58)':colors.blueSoft;
    ctx.fillRect(x0 + 1, pad.top + plotHeight - barHeight, Math.max(1, x1 - x0 - 2), barHeight);
  });
  if (mode !== "histogram") {
    const componentColors=['#195d8d','#c55418','#7c3aed'];
    fit.components?.forEach((component,componentIndex)=>{
      if(Array.isArray(fit.selectedComponentIndexes)&&!fit.selectedComponentIndexes.includes(componentIndex))return;
      ctx.beginPath();
      curveSamples.forEach((point,index)=>{
        const x=pad.left+(point.value-fit.start)/(fit.end-fit.start)*plotWidth;
        const y=pad.top+plotHeight-gaussianCurveExpected(fit,point.value,componentIndex)*valueScale/maxY*plotHeight;
        if(index===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
      });
      ctx.strokeStyle=componentColors[componentIndex];ctx.lineWidth=exportMode?3.2:1.8;ctx.lineJoin='round';ctx.lineCap='round';ctx.setLineDash(exportMode?[10,6]:[6,4]);ctx.stroke();ctx.setLineDash([]);
    });
    ctx.beginPath();
    curveSamples.forEach((point, index) => {
      const x = pad.left + (point.value - fit.start) / (fit.end - fit.start) * plotWidth;
      const y = pad.top + plotHeight - point.expected*valueScale / maxY * plotHeight;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = display.highContrast?'#17633f':colors.green;
    ctx.lineWidth = exportMode?4:2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }
  ctx.restore();
  const cutoffs = fit.components?.length ? [] : [
    { label: "2.5%", value: fit.low25, color: "#9f1239" },
    { label: "15%", value: fit.low15, color: "#92400e" },
    { label: "85%", value: fit.high15, color: "#0f766e" },
    { label: "97.5%", value: fit.high25, color: "#6d28d9" }
  ];
  ctx.save();
  ctx.font = `${fontWeight} ${fontSize}px sans-serif`;
  ctx.textAlign = "left";
  ctx.fillStyle = "#172231";
  ctx.fillText(`${fit.components?.length?'Overall mean':'Mean'}: ${fit.mean.toFixed(3)}   ${fit.components?.length?'Overall sigma':'Sigma'}: ${fit.sigma.toFixed(3)}${normalized?'   ·   Normalized %':''}`, 8, fontSize + 4, width - 16);
  if(fit.components?.length){
    const colors=['#195d8d','#c55418','#7c3aed'];
    const columnWidth=(width-16)/fit.components.length;
    fit.components.forEach((component,index)=>{
      const label=`C${index+1}: ${formatNumber(component.weight*100,1)}% · μ ${formatNumber(component.mean,3)} · σ ${formatNumber(component.sigma,3)}`;
      ctx.fillStyle=colors[index];ctx.font=`bold ${fontSize+1}px sans-serif`;
      ctx.fillText(label,8+index*columnWidth,fontSize*2+12,columnWidth-10);
    });
    ctx.font=`${fontSize}px sans-serif`;
  }
  const labelLanes = [[], [], [], []];
  const cutoffLabels = [];
  cutoffs.forEach((cutoff) => {
    if (!Number.isFinite(cutoff.value) || cutoff.value < fit.start || cutoff.value > fit.end) return;
    const x = pad.left + (cutoff.value - fit.start) / (fit.end - fit.start) * plotWidth;
    const label = `${cutoff.label}: ${formatNumber(cutoff.value, 2)}`;
    const labelWidth = Math.min(ctx.measureText(label).width, width - 16);
    const labelX = Math.max(8, Math.min(width - 8 - labelWidth, x - labelWidth / 2));
    // Keep close or identical percentile labels separate without moving their cutoff lines.
    const lane = labelLanes.findIndex(items => items.every(item => labelX > item.end + 8 || labelX + labelWidth + 8 < item.start));
    labelLanes[lane].push({ start: labelX, end: labelX + labelWidth });
    const labelY = fontSize * (fit.components?.length?3:2) + 10 + lane * (fontSize + 5);
    cutoffLabels.push({ label, labelX, labelY, labelWidth, color: cutoff.color });
    ctx.beginPath();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = cutoff.color;
    ctx.lineWidth = exportMode ? 2.5 : 1.5;
    ctx.moveTo(x, labelY + 5);
    ctx.lineTo(x, height - pad.bottom);
    ctx.stroke();
  });
  cutoffLabels.forEach(({ label, labelX, labelY, labelWidth, color }) => {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(labelX - 2, labelY - fontSize - 1, labelWidth + 4, fontSize + 5);
    ctx.fillStyle = color;
    ctx.fillText(label, labelX, labelY, labelWidth);
  });
  ctx.restore();
}

function drawCorrelationOverlay(canvas,current,dimensions) {
  if (renderEdited(canvas)) return;
  if(!canvas||!current?.comparison)return;
  const {ctx,width,height,colors}=setupCanvas(canvas,dimensions),pad={left:58,right:24,top:138,bottom:58};
  if(width<760)pad.top=190;
  const {extentX,extentY}=correlationSharedExtents(current),plotWidth=width-pad.left-pad.right,plotHeight=height-pad.top-pad.bottom;
  const xScale=value=>pad.left+(value-extentX.min)/(extentX.max-extentX.min)*plotWidth;
  const yScale=value=>pad.top+plotHeight-(value-extentY.min)/(extentY.max-extentY.min)*plotHeight;
  ctx.clearRect(0,0,width,height);ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.font='14px Aptos, Calibri, Arial, sans-serif';
  ctx.strokeStyle=colors.line;ctx.lineWidth=1;ctx.fillStyle=colors.muted;ctx.textAlign='right';
  extentY.ticks.forEach(value=>{const y=yScale(value);ctx.beginPath();ctx.moveTo(pad.left,y);ctx.lineTo(width-pad.right,y);ctx.stroke();ctx.fillText(formatNumber(value,2),pad.left-7,y+4);});
  ctx.textAlign='center';extentX.ticks.forEach(value=>{const x=xScale(value);ctx.beginPath();ctx.moveTo(x,pad.top);ctx.lineTo(x,height-pad.bottom);ctx.stroke();ctx.fillText(formatNumber(value,2),x,height-pad.bottom+20);});
  drawFrame(ctx,pad,width,height,colors);
  const series=[
    {item:current,role:'Primary',point:'rgba(25,93,141,.55)',line:'#195d8d'},
    {item:current.comparison,role:'Comparison',point:'rgba(216,103,35,.55)',line:'#c55418'}
  ];
  ctx.save();ctx.beginPath();ctx.rect(pad.left,pad.top,plotWidth,plotHeight);ctx.clip();
  series.forEach(({item,point,line})=>{
    item.result.included.forEach(pair=>{ctx.beginPath();ctx.arc(xScale(pair.x),yScale(pair.y),3,0,Math.PI*2);ctx.fillStyle=point;ctx.fill();});
    if(Number.isFinite(item.result.slope)&&Number.isFinite(item.result.intercept)){
      ctx.beginPath();ctx.moveTo(xScale(extentX.min),yScale(item.result.slope*extentX.min+item.result.intercept));ctx.lineTo(xScale(extentX.max),yScale(item.result.slope*extentX.max+item.result.intercept));ctx.strokeStyle=line;ctx.lineWidth=2.5;ctx.stroke();
    }
  });
  ctx.restore();
  ctx.textAlign='left';ctx.fillStyle=colors.ink;ctx.font='bold 17px Aptos, Calibri, Arial, sans-serif';ctx.fillText(`${current.yParameter} vs ${current.xParameter}`,pad.left,24,plotWidth);
  series.forEach(({item,role,point,line},index)=>{const stacked=width<760,columnWidth=stacked?plotWidth:plotWidth/2-12,x=stacked?pad.left:pad.left+index*plotWidth/2,y=stacked?58+index*48:58;
    ctx.fillStyle=point;ctx.fillRect(x,y-12,22,12);ctx.strokeStyle=line;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(x,y-6);ctx.lineTo(x+22,y-6);ctx.stroke();
    ctx.fillStyle=colors.ink;ctx.font='bold 13px Aptos, Calibri, Arial, sans-serif';ctx.fillText(`${role} · ${item.sourceLabel || state.source}${item.selectedLot?` · Lot ${item.selectedLot}`:''}`,x+30,y,columnWidth-34);
    ctx.fillStyle=colors.muted;ctx.font='13px Aptos, Calibri, Arial, sans-serif';ctx.fillText(`N ${formatInteger(item.result.rawN)} · r ${formatNumber(item.result.r,4)} · Slope ${formatNumber(item.result.slope,4)} · Excluded ${formatInteger(item.result.excludedN)}`,x+30,y+22,columnWidth-34);
  });
  ctx.fillStyle=colors.muted;ctx.font='13px Aptos, Calibri, Arial, sans-serif';ctx.fillText('Shared X and Y scales',pad.left,width<760?166:112,plotWidth);
  ctx.fillStyle=colors.ink;ctx.textAlign='center';ctx.font='14px Aptos, Calibri, Arial, sans-serif';ctx.fillText(current.xParameter,pad.left+plotWidth/2,height-8,plotWidth);
  ctx.save();ctx.translate(13,pad.top+plotHeight/2);ctx.rotate(-Math.PI/2);ctx.fillText(current.yParameter,0,0,plotHeight);ctx.restore();
}

function drawScatter(canvas, current, options={}) {
  if (renderEdited(canvas)) return;
  if (!canvas || !current?.result?.pairs?.length) return;
  const { ctx, width, height, colors } = setupCanvas(canvas,options.dimensions);
  const details=options.details;
  const pad = { left: 54, right: 24, top: details?96:16, bottom: 58 };
  const valuesX = current.result.included.map((pair) => pair.x);
  const valuesY = current.result.included.map((pair) => pair.y);
  const boundsX = paddedExtent(valuesX), boundsY = paddedExtent(valuesY);
  const extentX = options.extentX || integerChartAxis([boundsX.min, boundsX.max]);
  const extentY = options.extentY || integerChartAxis([boundsY.min, boundsY.max]);
  ctx.font = "14px Aptos, Calibri, Arial, sans-serif";
  pad.left = Math.max(pad.left, ...extentY.ticks.map(value => ctx.measureText(formatInteger(value)).width + 30));
  pad.right = Math.max(pad.right, ctx.measureText(formatInteger(extentX.max)).width / 2 + 8);
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const xScale = (value) => pad.left + (value - extentX.min) / (extentX.max - extentX.min) * plotWidth;
  const yScale = (value) => pad.top + plotHeight - (value - extentY.min) / (extentY.max - extentY.min) * plotHeight;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  if(details){
    ctx.textAlign="left";ctx.fillStyle=colors.ink;ctx.font="bold 16px Aptos, Calibri, Arial, sans-serif";
    ctx.fillText(`${details.role} · ${current.yParameter} vs ${current.xParameter}`,pad.left,24,width-pad.left-pad.right);
    ctx.fillStyle=colors.muted;ctx.font="13px Aptos, Calibri, Arial, sans-serif";
    ctx.fillText(details.source,pad.left,47,width-pad.left-pad.right);
    ctx.fillText(`N ${formatInteger(current.result.rawN)} · Pearson r ${formatNumber(current.result.r,4)} · Slope ${formatNumber(current.result.slope,4)} · Excluded ${formatInteger(current.result.excludedN)}`,pad.left,69,width-pad.left-pad.right);
  }
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = 1;
  ctx.fillStyle = colors.muted;
  ctx.textAlign = "right";
  for (const value of extentY.ticks) {
    const y = yScale(value);
    ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(width - pad.right, y); ctx.stroke();
    ctx.fillText(formatInteger(value), pad.left - 7, y + 4);
  }
  ctx.textAlign = "center";
  const labelWidth = Math.max(...extentX.ticks.map(value => ctx.measureText(formatInteger(value)).width)) + 10;
  const stride = Math.max(1, Math.ceil(labelWidth / (plotWidth / (extentX.ticks.length - 1))));
  extentX.ticks.forEach((value, index) => {
    const x = xScale(value);
    ctx.beginPath(); ctx.moveTo(x, pad.top); ctx.lineTo(x, height - pad.bottom); ctx.stroke();
    if (index % stride === 0) ctx.fillText(formatInteger(value), x, height - pad.bottom + 18);
  });
  drawFrame(ctx, pad, width, height, colors);
  ctx.save();
  ctx.beginPath(); ctx.rect(pad.left, pad.top, plotWidth, plotHeight); ctx.clip();
  for (const pair of current.result.included) {
    ctx.beginPath();
    ctx.arc(xScale(pair.x), yScale(pair.y), 3, 0, Math.PI * 2);
    ctx.fillStyle = options.pointColor || colors.blue;
    ctx.fill();
  }
  if (Number.isFinite(current.result.slope) && Number.isFinite(current.result.intercept)) {
    const y1 = current.result.slope * extentX.min + current.result.intercept;
    const y2 = current.result.slope * extentX.max + current.result.intercept;
    ctx.beginPath();
    ctx.moveTo(xScale(extentX.min), yScale(y1));
    ctx.lineTo(xScale(extentX.max), yScale(y2));
    ctx.strokeStyle = options.lineColor || colors.green;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = colors.ink;
  ctx.font = "14px Aptos, Calibri, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(current.xParameter || "X", pad.left + plotWidth / 2, height - 8, plotWidth);
  ctx.save();
  ctx.translate(13, pad.top + plotHeight / 2); ctx.rotate(-Math.PI / 2);
  ctx.fillText(current.yParameter || "Y", 0, 0, plotHeight);
  ctx.restore();
}

function lotTrendLegend() {
  return [["Lot mean", TREND_COLORS[0]], ["Center", TREND_COLORS[1]], ["±2 SD", TREND_COLORS[3]]];
}

function trendPlotSeries(trend, plot) {
  if (plot === "zone") {
    return ZONES.flatMap((zone, index) => {
      if (!byId("trend-result").querySelector(`[data-trend-zone="${zone}"]`)?.checked) return [];
      return [{
        label: `Zone ${zone}`, color: TREND_COLORS[index], width: 1.6, points: true, breakGroups: true,
        data: trend.batches.map(item => ({x: item.date, y: item.zones[index], group: trendGroup(item.lot)}))
      }];
    });
  }
  const points = valueFor => trend.lots.map(item => ({x: item.date, y: valueFor(item)}));
  return [
    {color: TREND_COLORS[0], width: 2.5, points: true, data: points(item => item.mean)},
    {color: TREND_COLORS[1], width: 1.5, data: points(() => trend.lotCenter)},
    {color: TREND_COLORS[3], width: 1.2, dash: [5, 4], data: points(() => trend.lotCenter + 2 * trend.lotSigma)},
    {color: TREND_COLORS[3], width: 1.2, dash: [5, 4], data: points(() => trend.lotCenter - 2 * trend.lotSigma)}
  ];
}

async function exportTrendPng(plot) {
  if (exportEdited(`trend-${plot}-chart`)) return;
  const current = state.lastTrend;
  if (!current) throw new Error("Run Parameter trend before exporting.");
  if (byId("trend-view-start").getAttribute("aria-invalid") === "true") {
    throw new Error("Enter a valid time range before exporting.");
  }
  const {result: trend, viewRange} = current;
  const start = byId("trend-view-start").value, end = byId("trend-view-end").value;
  const series = trendPlotSeries(trend, plot);
  const hasVisibleValues = series.some(item => item.data.some(point =>
    Number.isFinite(point.x) && Number.isFinite(point.y) &&
    (!viewRange || (point.x >= viewRange.min && point.x <= viewRange.max))
  ));
  if (!hasVisibleValues) throw new Error("Select a time range and series with values before exporting.");

  const chart = document.createElement("canvas");
  const width = 1100, chartHeight = 600, headerHeight = 116, scale = 2;
  drawTrendLineChart(chart, series, {width, height: chartHeight}, viewRange);
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = (chartHeight + headerHeight) * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, chartHeight + headerHeight);
  const title = plot === "zone" ? "Zone Values" : "Lot Mean";
  ctx.fillStyle = "#172231";
  ctx.font = "bold 26px sans-serif";
  ctx.fillText(`Parameter trend · ${title}`, 24, 35, width - 48);
  ctx.font = "16px sans-serif";
  ctx.fillText(`${trend.parameter} · ${state.source} · ${start} to ${end}`, 24, 64, width - 48);
  const legend = plot === "zone" ? series.map(item => [item.label, item.color]) : lotTrendLegend();
  let legendX = 24;
  for (const [label, color] of legend) {
    ctx.fillStyle = color;
    ctx.fillRect(legendX, 89, 22, 4);
    ctx.fillStyle = "#172231";
    ctx.fillText(label, legendX + 30, 96);
    legendX += 50 + ctx.measureText(label).width;
  }
  ctx.drawImage(chart, 0, headerHeight, width, chartHeight);
  const name = `${baseFileName()}_${safeFilePart(trend.parameter)}_${safeFilePart(title)}_${start}_to_${end}.png`;
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The browser could not create the PNG.");
  downloadBlob(name, blob);
  setStatus(`Saved ${name}.`, false, true);
}

function drawTrendCharts() {
  const trend = state.lastTrend?.result;
  if (!trend) return;
  drawTrendLineChart(byId("trend-lot-chart"), trendPlotSeries(trend, "lot"));

  const batchPoints = (valueFor) => trend.batches.map((item) => ({
    x: item.date,
    y: valueFor(item),
    group: trendGroup(item.lot)
  }));
  drawTrendLineChart(byId("trend-batch-chart"), [
    { color: TREND_COLORS[0], width: 1.5, points: true, breakGroups: true, data: batchPoints((item) => item.mean) },
    { color: TREND_COLORS[2], width: 2.5, breakGroups: true, data: batchPoints((item) => item.rollingMean) },
    { color: TREND_COLORS[1], width: 1.2, breakGroups: true, data: batchPoints(() => trend.batchCenter) },
    { color: TREND_COLORS[3], width: 1.1, dash: [5, 4], breakGroups: true, data: batchPoints(() => trend.batchCenter + 2 * trend.batchSigma) },
    { color: TREND_COLORS[3], width: 1.1, dash: [5, 4], breakGroups: true, data: batchPoints(() => trend.batchCenter - 2 * trend.batchSigma) }
  ].filter((_, index) => byId("trend-result").querySelector(`[data-trend-series="${["batch", "rolling", "center", "limits", "limits"][index]}"]`)?.checked));

  if (trend.regional) {
    drawTrendLineChart(byId("trend-zone-chart"), trendPlotSeries(trend, "zone"));
    drawTrendBiasChart(byId("trend-bias-chart"), trend.zoneBias);
  }
}

function drawTrendLineChart(canvas, series, dimensions, viewRange = state.lastTrend?.viewRange) {
  if (renderEdited(canvas)) return;
  if (!canvas) return;
  const finitePoints = series.flatMap((item) => item.data).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  const { ctx, width, height, colors } = setupCanvas(canvas, dimensions);
  if (!finitePoints.length) {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = colors.muted;
    ctx.font = "12px sans-serif";
    ctx.fillText("No series selected or no values available.", 12, 24, width - 24);
    return;
  }
  const pad = { left: 48, right: 14, top: 14, bottom: 38 };
  const yExtent = integerChartAxis(finitePoints.map((point) => point.y));
  ctx.font = "14px Aptos, Calibri, Arial, sans-serif";
  pad.left = Math.max(pad.left, ...yExtent.ticks.map(value => ctx.measureText(formatInteger(value)).width + 12));
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const xExtent = viewRange || trendExtent(finitePoints.map((point) => point.x), 86400000);
  const xScale = (value) => pad.left + (value - xExtent.min) / (xExtent.max - xExtent.min) * plotWidth;
  const yScale = (value) => pad.top + plotHeight - (value - yExtent.min) / (yExtent.max - yExtent.min) * plotHeight;
  ctx.clearRect(0, 0, width, height);
  drawTrendGrid(ctx, pad, width, height, colors, yExtent);
  ctx.save();
  ctx.beginPath();
  ctx.rect(pad.left, pad.top, plotWidth, plotHeight);
  ctx.clip();
  for (const item of series) {
    ctx.beginPath();
    let previous = null;
    for (const point of item.data) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        previous = null;
        continue;
      }
      const x = xScale(point.x);
      const y = yScale(point.y);
      if (!previous || item.breakGroups && point.group !== previous.group) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      previous = point;
    }
    ctx.strokeStyle = item.color;
    ctx.lineWidth = item.width || 1.5;
    ctx.setLineDash(item.dash || []);
    ctx.stroke();
    ctx.setLineDash([]);
    if (item.points) {
      ctx.fillStyle = item.color;
      for (const point of item.data) {
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
        ctx.beginPath();
        ctx.arc(xScale(point.x), yScale(point.y), 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
  drawTrendAxisLabels(ctx, pad, width, height, colors, xExtent, yExtent);
}

function drawTrendBiasChart(canvas, values) {
  if (renderEdited(canvas)) return;
  if (!canvas || !values.length) return;
  const { ctx, width, height, colors } = setupCanvas(canvas);
  const pad = { left: 48, right: 12, top: 14, bottom: 38 };
  const absoluteMax = Math.max(1e-9, ...values.flatMap((item) => [Math.abs(item.meanBias || 0), Math.abs(item.ciLow || 0), Math.abs(item.ciHigh || 0)]));
  const yExtent = integerChartAxis([-absoluteMax * 1.2, absoluteMax * 1.2]);
  ctx.font = "14px Aptos, Calibri, Arial, sans-serif";
  pad.left = Math.max(pad.left, ...yExtent.ticks.map(value => ctx.measureText(formatInteger(value)).width + 12));
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const minY = yExtent.min;
  const maxY = yExtent.max;
  const yScale = (value) => pad.top + plotHeight - (value - minY) / (maxY - minY) * plotHeight;
  ctx.clearRect(0, 0, width, height);
  drawTrendGrid(ctx, pad, width, height, colors, yExtent);
  const slot = plotWidth / values.length;
  values.forEach((item, index) => {
    const x = pad.left + index * slot + slot * 0.22;
    const barWidth = slot * 0.56;
    const zeroY = yScale(0);
    const valueY = yScale(item.meanBias || 0);
    ctx.fillStyle = item.signal === "No clear bias" ? TREND_COLORS[1]
      : item.signal === "Insufficient" ? colors.muted
        : TREND_COLORS[3];
    ctx.fillRect(x, Math.min(zeroY, valueY), barWidth, Math.max(1, Math.abs(zeroY - valueY)));
    if (item.n > 1) {
      const centerX = x + barWidth / 2;
      ctx.beginPath();
      ctx.moveTo(centerX, yScale(item.ciLow));
      ctx.lineTo(centerX, yScale(item.ciHigh));
      ctx.moveTo(centerX - 4, yScale(item.ciLow));
      ctx.lineTo(centerX + 4, yScale(item.ciLow));
      ctx.moveTo(centerX - 4, yScale(item.ciHigh));
      ctx.lineTo(centerX + 4, yScale(item.ciHigh));
      ctx.strokeStyle = colors.ink;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = colors.muted;
    ctx.font = "14px Aptos, Calibri, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`Z${item.zone}`, x + barWidth / 2, height - 12);
  });
  ctx.beginPath();
  ctx.moveTo(pad.left, yScale(0));
  ctx.lineTo(width - pad.right, yScale(0));
  ctx.strokeStyle = colors.ink;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = colors.muted;
  ctx.font = "14px Aptos, Calibri, Arial, sans-serif";
  ctx.textAlign = "left";
}

function drawTrendGrid(ctx, pad, width, height, colors, yExtent, label = formatInteger) {
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = 1;
  ctx.font = "14px Aptos, Calibri, Arial, sans-serif";
  ctx.fillStyle = colors.muted;
  ctx.textAlign = "right";
  for (const value of yExtent.ticks) {
    const y = pad.top + (height - pad.top - pad.bottom) * (yExtent.max - value) / (yExtent.max - yExtent.min);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(width - pad.right, y);
    ctx.stroke();
    ctx.fillText(label(value), pad.left - 7, y + 4);
  }
  drawFrame(ctx, pad, width, height, colors);
}

function drawTrendAxisLabels(ctx, pad, width, height, colors, xExtent, yExtent) {
  ctx.fillStyle = colors.muted;
  ctx.font = "14px Aptos, Calibri, Arial, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(formatTrendDate(xExtent.min), pad.left, height - 12);
  ctx.textAlign = "right";
  ctx.fillText(formatTrendDate(xExtent.max), width - pad.right, height - 12);
  ctx.textAlign = "left";
}

function trendExtent(values, minimumRange) {
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= minimumRange / 2;
    max += minimumRange / 2;
  }
  return { min, max };
}

function trendGroup(value) {
  const rendered = text(value);
  return Number.isFinite(Number(rendered)) ? String(Number(rendered)) : rendered.toUpperCase();
}

function setupCanvas(canvas, dimensions) {
  const ratio = window.devicePixelRatio || 1;
  const rect = dimensions || canvas.getBoundingClientRect();
  const width = Math.max(300, rect.width || 300);
  const height = Math.max(220, rect.height || 240);
  canvas.width = Math.floor(width * ratio);
  canvas.height = Math.floor(height * ratio);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const styles = getComputedStyle(document.documentElement);
  return {
    ctx,
    width,
    height,
    colors: {
      ink: styles.getPropertyValue("--ink").trim(),
      muted: styles.getPropertyValue("--muted").trim(),
      line: styles.getPropertyValue("--line").trim(),
      blue: styles.getPropertyValue("--blue").trim(),
      blueSoft: "rgba(25, 93, 141, 0.28)",
      green: styles.getPropertyValue("--green").trim()
    }
  };
}

function drawFrame(ctx, pad, width, height, colors) {
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad.left, pad.top);
  ctx.lineTo(pad.left, height - pad.bottom);
  ctx.lineTo(width - pad.right, height - pad.bottom);
  ctx.stroke();
}

function drawAxisLabels(ctx, pad, width, height, colors, minX, maxX, maxY) {
  ctx.fillStyle = colors.muted;
  ctx.font = "14px Aptos, Calibri, Arial, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(formatNumber(minX, 2), pad.left, height - 10);
  ctx.textAlign = "right";
  ctx.fillText(formatNumber(maxX, 2), width - pad.right, height - 10);
  ctx.textAlign = "left";
  ctx.fillText(formatNumber(maxY, 2), 6, pad.top + 8);
}

function paddedExtent(values) {
  let min = Infinity, max = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const pad = (max - min) * 0.06;
  return { min: min - pad, max: max + pad };
}

function redrawCharts() {
  drawStructuredPlot();
  if(state.lastZoneProfile)state.lastZoneProfile.profiles.forEach((profile,index)=>drawZoneProfile(byId(`zone-profile-chart-${index}`),profile,state.lastZoneProfile));
  if (state.lastGaussian && byId("gaussian-chart")) drawGaussianCharts();
  if (state.lastTrend && byId("trend-lot-chart")) drawTrendCharts();
  if (state.lastPeriod && byId("period-chart-0")) drawPeriodCharts();
  if (state.lastCorrelation && byId("correlation-chart")) {
    const extents=correlationSharedExtents(state.lastCorrelation);
    drawScatter(byId("correlation-chart"),state.lastCorrelation,{details:correlationFigureDetails(state.lastCorrelation,'Primary'),...extents});
    if(state.lastCorrelation.comparison&&byId('correlation-comparison-chart'))drawScatter(byId('correlation-comparison-chart'),state.lastCorrelation.comparison,{details:correlationFigureDetails(state.lastCorrelation.comparison,'Comparison'),...extents});
    if(state.lastCorrelation.comparison&&state.lastCorrelation.overlayVisible&&byId('correlation-overlay-chart'))drawCorrelationOverlay(byId('correlation-overlay-chart'),state.lastCorrelation);
  }
}

function drawEmptyState() {
  byId("data-metrics").innerHTML = [
    metric("Workbook", "-"),
    metric("Rows", "-"),
    metric("Lots", "-"),
    metric("Parameters", "-")
  ].join("");
  byId("summary-table").innerHTML = `<p class="empty-state">No workbook loaded.</p>`;
  byId("mean-group-panel").hidden = true;
  byId("summary-mean-group-overview").innerHTML = "";
  byId("summary-mean-group-status").textContent = "No mean groups applied.";
  byId("preview-table").innerHTML = `<p class="empty-state">No workbook loaded.</p>`;
  byId("build-result").innerHTML = `<p class="empty-state">No generated data.</p>`;
  byId("generated-summary-table").innerHTML = `<p class="empty-state">No generated summary.</p>`;
  byId("classification-table").innerHTML = `<p class="empty-state">No lots.</p>`;
  byId("merge-preview").innerHTML = `<p class="empty-state">No new-lot workbook selected.</p>`;
  byId("parameter-import-preview").innerHTML = `<p class="empty-state">No parameter workbook selected.</p>`;
  byId("parameter-import-controls").hidden=true;
  byId("import-selected-parameters").disabled=true;
  byId("data-labels-table").innerHTML = `<p class="empty-state">No saved labels.</p>`;
  byId("label-selection-preview").innerHTML = `<p class="empty-state">No workbook loaded.</p>`;
  byId("master-roll-result").hidden = true;
}

function openPanel(panelId) {
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("is-active", tab.dataset.panel === panelId));
  document.querySelectorAll(".panel").forEach((panel) => panel.classList.toggle("is-active", panel.id === panelId));
  requestAnimationFrame(redrawCharts);
}

function getXlsx() {
  if (!window.XLSX) throw new Error("The workbook reader did not load. Check the internet connection and reload this page.");
  return window.XLSX;
}

function normalizeRows(rows, width) {
  return rows.map((row) => normalizeRow(row, width)).filter((row) => !isEmptyRow(row));
}

function normalizeRow(row, width = row.length) {
  return Array.from({ length: width }, (_, index) => normalizeCell(row[index]));
}

function normalizeCell(value) {
  if (value instanceof Date) return value;
  if (typeof value === "string") return value.trim();
  return value ?? "";
}

function isEmptyRow(row) {
  return row.every((cell) => text(cell) === "");
}

function metric(label, value) {
  return `<div class="metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function metricHtml(label, value) {
  return `<div class="metric"><span>${escapeHtml(label)}</span><strong>${value}</strong></div>`;
}

function statusBadge(status) {
  return `<span class="badge ${statusClass(status)}">${escapeHtml(status)}</span>`;
}

function statusClass(status) {
  if (status === "OK" || status === "IN RANGE") return "status-ok";
  if (status === "CHECK" || status === "MONITOR") return "status-check";
  if (status === "OUT OF RANGE" || status === "NOT OK" || status === "INVESTIGATE") return "status-bad";
  return "status-missing";
}

function formatCell(value) {
  if (value instanceof Date) return escapeHtml(value.toISOString().slice(0, 10));
  if (typeof value === "number") return escapeHtml(formatNumber(value, 4));
  return escapeHtml(value ?? "");
}

function formatNumber(value, digits = 2) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "";
  return Number(value).toLocaleString(undefined, { maximumFractionDigits: digits });
}

function formatInteger(value) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "";
  return Number(value).toLocaleString(undefined, { maximumFractionDigits: 0 });
}

function formatPercent(value) {
  if (!Number.isFinite(Number(value))) return "";
  return Number(value).toLocaleString(undefined, { style: "percent", maximumFractionDigits: 1 });
}

function inputNumber(value) {
  return Number.isFinite(Number(value)) ? String(Number(Number(value).toPrecision(12))) : "";
}

function formatTrendDate(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function formatDateTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}

function fileDateStamp(date) {
  const parts = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
    String(date.getHours()).padStart(2, "0"),
    String(date.getMinutes()).padStart(2, "0"),
    String(date.getSeconds()).padStart(2, "0")
  ];
  return `${parts.slice(0, 3).join("")}_${parts.slice(3).join("")}`;
}

function optionalNumber(id) {
  const value = byId(id).value.trim();
  return value === "" ? undefined : Number(value);
}

function requiredNumber(id) {
  const value = Number(byId(id).value);
  if (!Number.isFinite(value)) throw new Error("Enter a numeric value for every required setting.");
  return value;
}

function toCsv(rows) {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

function csvCell(value) {
  const rendered = value instanceof Date ? value.toISOString() : String(value ?? "");
  return /[",\r\n]/.test(rendered) ? `"${rendered.replaceAll('"', '""')}"` : rendered;
}

function downloadText(fileName, content, type) {
  downloadBlob(fileName, new Blob([content], { type }));
}

function downloadBlob(fileName, blob) {
  if (!blob?.size) throw new Error("The generated file is empty. Download was cancelled.");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Keep the object URL alive until the browser has consumed the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function safeSheetName(name) {
  return name.replace(/[\\/?*[\]:]/g, "_").slice(0, 31) || "Sheet";
}

function baseFileName() {
  return (state.workbookName || "ipw")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9_-]+/gi, "_")
    .replace(/^_+|_+$/g, "") || "ipw";
}

function safeFilePart(value) {
  return text(value).replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "") || "parameter";
}

function enableControls(ids) {
  ids.forEach((id) => {
    byId(id).disabled = false;
  });
}

function yieldToBrowser() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function clearResult(id) {
  byId(id).innerHTML = "";
}

function byId(id) {
  return document.getElementById(id);
}

function setStatus(message, isError = false, isSuccess = false) {
  const status = byId("status");
  status.textContent = message;
  status.classList.toggle("is-error", isError);
  status.classList.toggle("is-success", isSuccess);
}

async function runAction(action) {
  const buttons = [...document.querySelectorAll("button")];
  buttons.forEach((button) => {
    if (!button.disabled) button.dataset.wasEnabled = "true";
    button.disabled = true;
  });
  try {
    await action();
  } catch (error) {
    console.error(error);
    setStatus(error.message || "The analysis could not be completed.", true);
  } finally {
    buttons.forEach((button) => {
      if (button.dataset.wasEnabled) {
        button.disabled = false;
        delete button.dataset.wasEnabled;
      }
    });
    byId("save-gaussian-snapshot").disabled = !state.lastGaussian;
    byId("export-gaussian-extremes").disabled = !state.lastGaussian;
    const merge = state.newLotImport?.preview;
    byId("merge-new-lots").disabled = !merge || Boolean(merge.missingHeaders.length || !merge.addedRows);
    updateParameterImportAction();
    syncPendingWorkbookSaveAction();
    updateLabelActionState();
    renderComparisonControls();
    applyCombinedControlState();
  }
}

function debounce(callback, wait) {
  let timer = 0;
  return () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(callback, wait);
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

installPlots({state, gaussianActiveZoneSelection, gaussianCurveExpected, gaussianModelOverlap,
  gaussianSelectionLabel, gaussianScopeLabel, gaussianFitWithComponentSelection, gaussianZoneDisplayOptions,
  gaussianFitPeak, integerChartAxis, correlationSharedExtents, downloadBlob,
  setStatus, baseFileName, safeFilePart, formatProbability, trendGroup});

const lab=installLab({applySavedLotGroup,invalidateGaussian,invalidateCorrelation,inFit,state,combinedContext,workbookLibrary,refreshSourceSelect,setStatus,analysisRows,filteredRows,eligibleLots,lotInRange,savedLotRanges,
  runAction,openPanel,downloadBlob,loadTrendDateLookup,formatTrendDate,selectSource,gaussianSelectionLabel,
  syncGaussianLotChoices,syncGaussianMethod,syncGaussianSourceChoices,syncGaussianComparisonParameter,
  syncGaussianZoneChoices,createGaussian,createAssessment,createCorrelation,syncCorrelationSourceChoices,
  syncStructuredCorrelationControls,syncCorrelationComparisonControls});
