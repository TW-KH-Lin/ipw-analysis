import {readPreference, writePreference} from "../../local-preferences.js?v=1";

const byId = id => document.getElementById(id);
const dialog = byId("user-guide");
const article = byId("guide-article");
const zoom = byId("guide-zoom");
const search = byId("guide-search");
const language = byId("guide-lang");
const list = byId("guide-list");
const mobile = matchMedia("(max-width: 760px)");

// Page numbers match the illustrated PDFs. Keep the document independent of workbook data.
const startPage = {
  data:3, clean:8, classification:7, merge:9, labels:12, gaussian:13, screen:24,
  change:25, trend:26, period:27, compare:28, "zone-profile":31, correlation:32,
  lot:35, release:39, export:40
};
const translations = {
  "zh-Hant": {
    pdf:"ZH-TW", title:"使用手冊", index:"目錄", close:"關閉", search:"搜尋功能或按鈕",
    previous:"上一頁", next:"下一頁", check:"核對重點", steps:"操作步驟", practice:"練習檔",
    zoom:"放大圖片", noMatches:"找不到相符的主題", loading:"載入中…", retry:"重新載入",
    unavailable:"無法載入，請檢查網路連線。", example:"畫面使用模擬資料，範例門檻僅供練習。"
  },
  en: {
    pdf:"EN", title:"User guide", index:"Contents", close:"Close", search:"Search tools and buttons",
    previous:"Previous", next:"Next", check:"What to check", steps:"Steps", practice:"Practice files",
    zoom:"Enlarge image", noMatches:"No matching topics", loading:"Loading…", retry:"Try again",
    unavailable:"Could not load. Check your connection.", example:"Screens use simulated data and example thresholds."
  },
  de: {
    pdf:"DE", title:"Handbuch", index:"Inhalt", close:"Schließen", search:"Funktionen durchsuchen",
    previous:"Zurück", next:"Weiter", check:"Prüfhinweis", steps:"Vorgehen", practice:"Übungsdateien",
    zoom:"Bild vergrößern", noMatches:"Keine Treffer", loading:"Lädt…", retry:"Erneut versuchen",
    unavailable:"Laden fehlgeschlagen. Prüfen Sie die Verbindung.", example:"Die Abbildungen zeigen simulierte Messwerte und beispielhafte Grenzwerte."
  }
};
const preferred = readPreference("guide-language", navigator.language);
language.value = /^zh/i.test(preferred) ? "zh-Hant" : /^de/i.test(preferred) ? "de" : "en";
let text, topics, current;

function element(tag, value) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  return node;
}
function label(node, value) {
  node.title = value;
  node.setAttribute("aria-label", value);
}
function translate() {
  text = translations[language.value];
  dialog.lang = zoom.lang = language.value;
  byId("guide-title").textContent = text.title;
  byId("guide-pdf").href = "./guide/IPW-v184.4-" + text.pdf + ".pdf";
  byId("guide-practice").textContent = text.practice + " ↓";
  label(byId("guide-index"), text.index);
  label(byId("guide-close"), text.close);
  label(zoom.querySelector("button"), text.close);
  label(byId("guide-prev"), text.previous);
  label(byId("guide-next"), text.next);
  label(search, text.search);
  search.placeholder = text.search;
}
function toggleIndex(open) {
  dialog.classList.toggle("show-index", open);
  byId("guide-index").setAttribute("aria-expanded", String(open));
  if (open) search.focus();
}
function renderIndex() {
  if (!topics) return;
  const query = search.value.toLowerCase().trim();
  list.replaceChildren();
  for (const topic of topics) {
    if (query && !topic.keywords.includes(query)) continue;
    const button = element("button");
    button.append(element("small", topic.page+"　"+topic.tool), element("span", topic[language.value].title));
    if (current === topic) button.setAttribute("aria-current", "page");
    button.onclick = () => {
      toggleIndex(false);
      show(topic);
      article.focus({preventScroll:true});
    };
    list.append(button);
  }
  if (!list.childElementCount) list.append(element("p", text.noMatches));
  if (!query) list.querySelector('[aria-current]')?.scrollIntoView({block:"nearest"});
}
function screenshot(key, title) {
  const button = element("button");
  button.className = "guide-shot";
  label(button, text.zoom);
  function load() {
    const img = element("img");
    img.alt = title;
    img.onerror = () => {
      button.textContent = text.unavailable+" "+text.retry;
      label(button,text.retry);
      button.onclick = load;
    };
    img.src = "./guide/images/"+key+".png";
    button.replaceChildren(img);
    label(button,text.zoom);
    button.onclick = () => {
      const enlarged = zoom.querySelector("img");
      enlarged.src = img.src;
      enlarged.alt = title;
      zoom.setAttribute("aria-label", title);
      zoom.showModal();
      zoom.querySelector("div").scrollTo(0,0);
    };
  }
  load();
  return button;
}
function show(topic) {
  current = topic;
  const entry = topic[language.value];
  article.replaceChildren(element("strong",topic.tool+"　"+topic.page+" / 40"),element("h2",entry.title),element("p",entry.lead));
  for (const key of topic.images) article.append(screenshot(key, entry.title));
  const steps = element("ol");
  for (const instruction of entry.steps) steps.append(element("li",instruction));
  const note = element("div");
  note.className = "guide-note";
  note.append(element("strong",text.check),element("p",entry.note));
  article.append(element("h3",text.steps),steps,note,element("small",text.example));
  article.scrollTop = 0;
  byId("guide-prev").disabled = topic === topics[0];
  byId("guide-next").disabled = topic === topics.at(-1);
  renderIndex();
}
function contextualPage() {
  const tool = document.body.dataset.tool;
  if (tool === "lot" && byId("lot-panel").dataset.view === "zm") return 37;
  if (tool === "correlation" && byId("correlation-analysis").value === "value-band") return 33;
  if (tool === "merge" && byId("parameter-import-file").files.length) return 10;
  if (tool === "gaussian" && byId("gaussian-overlay-section")?.getClientRects().length) return 15;
  if (tool === "data" && byId("dataset-drawer").open) {
    if (byId("mean-group-panel").open) return 6;
    if (byId("lot-range-panel").open) return 7;
    return 5;
  }
  return startPage[tool] || 3;
}
async function loadGuide() {
  if (!topics) {
    search.disabled = byId("guide-prev").disabled = byId("guide-next").disabled = true;
    article.textContent = text.loading;
    try {
      const response = await fetch("./guide/topics.json?v=1");
      if (!response.ok) throw Error(response.status);
      topics = (await response.json()).map(topic => ({...topic, keywords:JSON.stringify(topic).toLowerCase()}));
    } catch {
      const retry = element("button",text.retry);
      retry.onclick = loadGuide;
      article.replaceChildren(element("p",text.unavailable),retry);
      return;
    }
  }
  search.disabled = false;
  show(topics.find(t => t.page === contextualPage()) || topics[0]);
}
byId("open-guide").onclick = () => {
  translate();
  search.value = "";
  toggleIndex(false);
  dialog.showModal();
  loadGuide();
};
language.onchange = () => {
  writePreference("guide-language",language.value);
  translate();
  if (current) show(current);
};
byId("guide-close").onclick = () => dialog.close();
byId("guide-index").onclick = () => toggleIndex(!dialog.classList.contains("show-index"));
byId("guide-prev").onclick = () => show(topics[topics.indexOf(current)-1]);
byId("guide-next").onclick = () => show(topics[topics.indexOf(current)+1]);
search.oninput = renderIndex;
search.onkeydown = event => {
  if (event.key === "Enter") list.querySelector("button")?.click();
};
mobile.onchange = () => toggleIndex(false);
zoom.querySelector("button").onclick = () => zoom.close();
zoom.querySelector("img").onclick = () => zoom.close();
