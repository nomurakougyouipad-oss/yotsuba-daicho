// よつば台帳（index.html）── 工事ごとの原価（1回目：労務費＝日報、材料費＝資材便）＋ 請求アプリに入っているお客さんの売上・粗利（12/28）
// 登録していない → 台帳の合言葉＋このパソコンの名前 → 登録ずみの画面（最初の画面・工事の一覧・くわしく・⚙ 設定）
import { $, $$, esc, yen, hrs, nk, mdText, ymText, initTheme, initPanel, openPanel, closePanel, panelOpen, toast } from "./common.js";
import { whoAmI, register, errorText } from "./touroku.js";
import { ref, set, update, push, remove } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-database.js";
import { db, watchConnected } from "./firebase.js";
import { watchNippo } from "./nippo.js";
import { watchOrders, watchCommon, watchDaicho, watchUriage, watchSeikyu } from "./zairyo.js";
import { watchJutyu } from "./jutyu.js";
import { KINDS, GROUPS, PLACES, DEFAULT_KESSAN_MONTH, fiscalYearOf, fyInfo, fiscalYearsOf, cutInfo, cutMonthsOf, URI_CATS, DEFAULT_URI, uriHours, uriYen, ymd, rateTable, rateFor, net, laborOf, groupOf, cost, orderDate, allJobs, sumOf, monthsOf, jobStats, companyOf, koteiName, jutyuSum, jutyuInPeriod, uriJobs, CHUBAN_RE, saleMonths, madaMonths, partSum } from "./keisan.js";
import { openSettei, repaintSettei } from "./settei.js";
import { initUriage, heroHTML, monthChartHTML, wireUriage, saleBtnHTML, tileRiekiHTML, repaintSale, addUp, pctTx, swapHTML } from "./uriage.js";

initTheme();
initPanel();
// 上の帯の高さを css に知らせる（--top-h）。たためるグラフの見出しを、スクロールしても上の帯のすぐ下で止めるため（12/28 持ち主）
{
  const topEl = $(".top");
  const setTopH = () => document.documentElement.style.setProperty("--top-h", topEl.offsetHeight + "px");
  if (topEl) { setTopH(); if (window.ResizeObserver) new ResizeObserver(setTopH).observe(topEl); else addEventListener("resize", setTopH); }
}
const main = $("#main");
start();

async function start() {
  main.innerHTML = '<section class="card"><p class="muted">しらべています…</p></section>';
  let me;
  try {
    me = await whoAmI();
  } catch (ex) {
    main.innerHTML = `<section class="card"><h2>つながりません</h2><p class="err">${esc(errorText(ex))}</p>
      <button class="btn big" type="button" id="retry">もう一度</button></section>`;
    $("#retry").addEventListener("click", start);
    return;
  }
  if (me && me.role === "office") return showApp(me);
  showCode(me);
}

/* ---------- 台帳の合言葉と、このパソコンの名前を入れる ---------- */
function showCode(me) {
  $("#who").textContent = "工事ごとの原価";
  main.innerHTML = `
    <section class="card narrow-card">
      <h2>はじめての登録</h2>
      ${me && me.removed ? '<p class="warn">このパソコンの登録は消されています。もう一度登録してください。</p>' : ""}
      ${me && me.lost ? '<p class="warn">このパソコンに覚えていた登録が、消えていました。もう一度登録してください。</p>' : ""}
      ${me && me.zairyo ? '<p class="note"><b>このブラウザは資材便にも登録されています。</b>台帳は、資材便とは別のブラウザ（例：資材便＝Chrome、台帳＝Edge）で開く決まりです。別のブラウザで開きなおしてください。</p>' : ""}
      <p class="hint">台帳はお金の情報です。「台帳の合言葉」で登録したパソコンだけが見られます。合言葉は持ち主から口で聞いてください。</p>
      <form id="codeForm" class="form" novalidate>
        <div class="field">
          <label for="code">台帳の合言葉</label>
          <input id="code" class="inp" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">
        </div>
        <div class="field">
          <label for="pcName">このパソコンの名前</label>
          <input id="pcName" class="inp" type="text" maxlength="20" autocomplete="off" placeholder="例：社長のノートパソコン">
          <p class="hint">登録した端末の一覧で、どのパソコンか分かるようにするためです。</p>
        </div>
        <p class="err" id="err" role="alert"></p>
        <button class="btn primary big full" type="submit" id="go">登録する</button>
      </form>
    </section>`;
  const go = $("#go"), err = $("#err");
  $("#codeForm").addEventListener("submit", async e => {
    e.preventDefault();
    const code = $("#code").value, name = $("#pcName").value.trim();
    if (!code.trim()) { err.textContent = "合言葉を入れてください"; return; }
    if (!name) { err.textContent = "このパソコンの名前を入れてください"; return; }
    go.disabled = true;
    go.textContent = "登録しています…";
    err.textContent = "";
    try {
      await register(code, name);
      start();
    } catch (ex) {
      err.textContent = errorText(ex);
      go.disabled = false;
      go.textContent = "登録する";
    }
  });
}

/* ---------- 登録ずみ：原価の画面 ---------- */
const D = { me: null, nippo: null, orders: null, ordersErr: "", common: null, daicho: null, connected: null, jutyu: null, jutyuErr: "", uriage: null, uriageErr: "", seikyu: null, seikyuErr: "" };
// 期間："all"（工事の全期間）・"YYYY-MM"（月）・"fy:YYYY"（決算期）。最初の画面は今期から（11/5 持ち主）。工事のくわしい画面は全期間から
const KM = () => (D.daicho && D.daicho.settei && Number(D.daicho.settei.kessanMonth)) || DEFAULT_KESSAN_MONTH;
const thisFY = () => "fy:" + fiscalYearOf(ymd(Date.now()), KM());
let PERIOD = "fy:" + fiscalYearOf(ymd(Date.now()), DEFAULT_KESSAN_MONTH);
let compF = null, groupF = null, seg = "all", q = "";   // 工事の一覧は「すべて」から（11/26 持ち主。おわった工事は下にまとめて色で分ける）
let panelKey = null, panelMonth = "all";
/* ---------- 設定（全部の端末で同じ。Firebase の /daicho/settei・/daicho/freeMap・/daicho/groups。11/6） ----------
   締め日（cutDay）・お客さんに送る表の単価（uri）・注番なしの件名→お客さん（freeMap）・お客さんのまとめ（groups） */
const SET = () => (D.daicho && D.daicho.settei) || {};
const getCutV = () => { const v = Number(SET().cutDay); return v >= 1 && v <= 28 ? v : 20; };
export const getCut = getCutV;
export function setCut(v) {
  update(ref(db, "daicho/settei"), { cutDay: Number(v) }).catch(err => toast(errorText(err)));
  if (PERIOD.startsWith("cut:")) PERIOD = thisFY();
  panelMonth = "all";
}
export const getUri = () => ({ ...DEFAULT_URI, ...((SET().uri) || {}) });
export function setUri(v) { update(ref(db, "daicho/settei"), { uri: { ...DEFAULT_URI, ...v } }).catch(err => toast(errorText(err))); }
/** 注番なしの件名 → お客さん */
function freeMapOf() {
  const out = {};
  for (const e of Object.values((D.daicho && D.daicho.freeMap) || {})) if (e && e.name && e.to) out[e.name] = e.to;
  return out;
}
function setFreeMap(name, to) {
  const fm = (D.daicho && D.daicho.freeMap) || {};
  const hit = Object.entries(fm).find(([, e]) => e && e.name === name);
  const p = hit ? ref(db, "daicho/freeMap/" + hit[0]) : push(ref(db, "daicho/freeMap"));
  (to ? set(p, { name, to }) : hit ? remove(p) : Promise.resolve()).catch(err => toast(errorText(err)));
}
/** お客さんのまとめ */
const gmapOf = () => ((D.daicho && D.daicho.groups && D.daicho.groups.map) || {});
const gnamesOf = () => Object.keys((D.daicho && D.daicho.groups && D.daicho.groups.names) || {});
export const getGroupMap = () => ({ ...gmapOf() });
export function setGroupMap(code, to) {
  (to ? set(ref(db, "daicho/groups/map/" + code), to) : remove(ref(db, "daicho/groups/map/" + code))).catch(err => toast(errorText(err)));
}
/** まとめの名前を足す。Firebase の名前に使えない字（. # $ [ ] /）があれば足さずに false */
export function addGroupName(name) {
  if (/[.#$\[\]\/]/.test(name)) { toast("まとめの名前に . # $ [ ] / は使えません"); return false; }
  set(ref(db, "daicho/groups/names/" + name), true).catch(err => toast(errorText(err)));
  return true;
}
/** 今ある会社（頭2文字と名前）と、まとめの名前の一覧（⚙ 設定で使う） */
export function groupChoices() {
  const comps = new Map();
  for (const x of LIST) if (x.comp.code && x.comp.code !== "固定" && x.comp.code !== "map") comps.set(x.comp.code, x.comp.name);
  const groups = new Set([...gnamesOf(), ...Object.values(gmapOf())]);
  for (const g of companyTiles(LIST)) if (g.sub) groups.add(g.c);
  return { comps: [...comps].sort((a, b) => a[1].localeCompare(b[1], "ja")), groups: [...groups].sort((a, b) => a.localeCompare(b, "ja")) };
}
const cutText = p => { const i = cutInfo(p); return `${i.label}（${+i.ym.slice(5)}月${i.cutDay}日締め）`; };
// 労務費の箱の内わけ：会社の区分（group）か、工場・現場（place）か。切りかえたら覚える
let SPLIT = "group";
try { if (localStorage.getItem("daicho-split") === "place") SPLIT = "place"; } catch (err) { }

function showApp(me) {
  D.me = me;
  $("#who").textContent = `工事ごとの原価・${me.name}`;
  $("#period").hidden = false;
  $("#btnSettei").hidden = false;
  $("#btnSettei").addEventListener("click", () => { panelKey = null; openSettei(me, D); });
  main.innerHTML = `
    <div id="notes"></div>
    <section id="home">
      <div id="homeUri"></div>
      <div class="big3" id="homeBig" style="margin-top:12px"></div>
      <div class="tiles" id="tiles"></div>
    </section>
    <section id="group" hidden>
      <div class="jhead"><h2 id="groupTitle"></h2><div class="sp"></div><button class="btn" id="groupXls" type="button">Excel に出す</button></div>
      <div id="groupUri" style="margin-top:12px"></div>
      <div class="big3" id="groupBig" style="margin-top:12px"></div>
      <h2 class="sec-title">区分をえらぶ</h2>
      <div class="tiles" id="groupTiles"></div>
    </section>
    <section id="jobs" hidden>
      <div class="jhead"><h2 id="jobsTitle"></h2><div class="sp"></div><button class="btn" id="jobsXls" type="button" hidden>Excel に出す</button></div>
      <div id="jobsUri" style="margin-top:12px"></div>
      <div class="big3" id="jobsBig" style="margin-top:12px"></div>
      <div class="tools" style="margin-top:12px">
        <div class="seg" id="seg"></div><div class="sp"></div>
        <input type="search" id="q" placeholder="注番や件名でさがす" aria-label="注番や件名でさがす">
      </div>
      <div class="list" id="list" style="margin-top:12px"></div>
    </section>`;
  // もどるボタンは上の帯（スクロールしても見える。11/5 持ち主：スマホでボタンが流れてしまうため）
  $("#jobsXls").addEventListener("click", () => exportExcel(LIST.filter(x => x.comp.name === compF), compF, isWholeLink()));
  $("#groupXls").addEventListener("click", () => { const g = companyTiles(LIST).find(x => x.sub && x.c === groupF); if (g) exportExcel(g.items, g.c, uriOn() && g.c === LINK); });
  $("#topBack").addEventListener("click", () => {
    if (compF) { compF = null; show(groupF ? "group" : "home"); }
    else { groupF = null; show("home"); }
  });
  $("#q").addEventListener("input", e => { q = e.target.value; renderList(); });

  watchConnected(on => { const was = D.connected; D.connected = on; renderNotes(); if (was !== on) renderAll(); });
  watchNippo(v => { D.nippo = v; renderAll(); }, err => { D.nippoErr = String((err && err.message) || err); renderNotes(); });
  watchOrders(v => { D.orders = v; D.ordersErr = ""; renderAll(); }, err => { D.orders = D.orders || []; D.ordersErr = /permission/i.test(String(err && err.message)) ? "perm" : String((err && err.message) || err); renderAll(); });
  watchCommon(v => { D.common = v; renderAll(); }, err => { D.common = D.common || { kaisha: {}, kotei: {} }; D.commonErr = /permission/i.test(String(err && err.message)) ? "perm" : String((err && err.message) || err); renderAll(); });
  watchDaicho(v => { D.daicho = v; renderAll(); repaintSettei(D); }, err => { D.daicho = D.daicho || { rates: {}, settei: {}, freeMap: {}, groups: {} }; D.daichoErr = String((err && err.message) || err); renderAll(); });
  // 請求アプリ（別の Firebase）は読めなくても台帳は動く。読めたら、そのお客さんのカードに売上・粗利を出す（12/28）
  watchJutyu(v => { D.jutyu = v; D.jutyuErr = ""; renderAll(); repaintSettei(D); }, err => { D.jutyu = D.jutyu || []; D.jutyuErr = /permission|insufficient/i.test(String(err && (err.code || err.message))) ? "perm" : String((err && err.message) || err); renderAll(); repaintSettei(D); });
  // 手入力の売上（12/29）。ルールにまだ無いときは permission → 自動の売上だけで動く
  watchUriage(v => { D.uriage = v; D.uriageErr = ""; renderAll(); }, err => { D.uriage = D.uriage || {}; D.uriageErr = /permission/i.test(String(err && err.message)) ? "perm" : String((err && err.message) || err); renderAll(); });
  // 請求の一覧（12/29）。読めないときも、ほかは動く
  watchSeikyu(v => { D.seikyu = v; D.seikyuErr = ""; renderAll(); }, err => { D.seikyu = D.seikyu || []; D.seikyuErr = String((err && err.message) || err); renderAll(); });
  renderAll();
}

const ready = () => D.nippo && D.orders && D.common && D.daicho;
const opts = () => ({
  rows: D.nippo.rows, orders: D.orders, jobs: D.nippo.jobs, kaisha: D.common.kaisha, kotei: D.common.kotei,
  workers: D.nippo.workers, rates: rateTable(D.daicho.rates), matDate: (D.daicho.settei && D.daicho.settei.matDate) || "ordered",
  kessanMonth: KM(), freeMap: freeMapOf(),
});
const fyName = p => (p === thisFY() ? "今期" : p === "fy:" + (fyInfo(thisFY(), KM()).y - 1) ? "前期" : fyInfo(p, KM()).label);
const periodText = () => { if (PERIOD === "all") return "工事の全期間"; if (PERIOD.startsWith("fy:")) { const i = fyInfo(PERIOD, KM()); return `${fyName(PERIOD)} ${ymText(i.from)}〜${ymText(i.to)}`; } if (PERIOD.startsWith("cut:")) return cutText(PERIOD); return `${ymText(PERIOD)}の分`; };

function renderNotes() {
  const el = $("#notes");
  if (!el) return;
  const n = [];
  if (D.connected === false) n.push('<div class="note bad"><b>Firebase につながっていません。</b>ネットをたしかめてください。つながると自動でもどります。</div>');
  if (D.nippoErr) n.push(`<div class="note bad"><b>日報が読めません。</b>${esc(D.nippoErr)}</div>`);
  if (!D.nippo) n.push('<div class="note">日報を読んでいます…</div>');
  if (D.ordersErr === "perm") n.push('<div class="note bad"><b>資材便を読む許可がまだです。</b>材料費が 0 のままになります。持ち主（Claude Code）が、ルールに「台帳の端末も読める」を足すと直ります（HANDOFF 4-1 の 4）。</div>');
  else if (D.ordersErr) n.push(`<div class="note bad"><b>資材便が読めません。</b>${esc(D.ordersErr)}</div>`);
  if (D.commonErr === "perm") n.push('<div class="note bad"><b>注番の会社の表（/common）を読む許可がまだです。</b>お客さんの名前が「頭文字 ○○」になります。</div>');
  if (D.jutyuErr === "perm") n.push('<div class="note bad"><b>請求アプリ（受注の一覧）を読む許可がまだです。</b>売上は手入力した分だけになります（原価はふつうに見られます）。</div>');
  else if (D.jutyuErr) n.push(`<div class="note"><b>請求アプリが読めません。</b>売上は手入力した分だけになります。${esc(D.jutyuErr)}</div>`);
  if (D.seikyuErr) n.push(`<div class="note"><b>請求の一覧が読めません。</b>請求アプリと手入力の売上だけを出しています。${esc(D.seikyuErr)}</div>`);
  if (D.daicho && !Object.keys(D.daicho.rates || {}).length) n.push('<div class="note">単価はまだ決めていないので、<b>全部 1時間 2,500円</b>（1工数 20,000円）で計算しています。⚙ 設定で変えられます。</div>');
  el.innerHTML = n.join("");
}

function renderPeriod() {
  const el = $("#period");
  const km = KM();
  const months = ready() ? monthsOf(D.nippo.rows, D.orders, opts().matDate) : [];
  const fys = ready() ? fiscalYearsOf(D.nippo.rows, D.orders, opts().matDate, km) : [];
  const cuts = ready() ? cutMonthsOf(D.nippo.rows, D.orders, opts().matDate, getCutV()) : [];
  const now = thisFY();
  if (!fys.includes(now)) fys.unshift(now);
  if (PERIOD !== "all" && !months.includes(PERIOD) && !fys.includes(PERIOD) && !cuts.includes(PERIOD)) PERIOD = now;
  const fyOpt = p => { const i = fyInfo(p, km); return `<option value="${p}" ${PERIOD === p ? "selected" : ""}>${fyName(p)}（${ymText(i.from)}〜${ymText(i.to)}）</option>`; };
  el.innerHTML = `<button class="tab ${PERIOD === now ? "on" : ""}" type="button" data-p="${now}">今期</button>
    <button class="tab ${PERIOD === "all" ? "on" : ""}" type="button" data-p="all">工事の全期間</button>
    <select id="pm" aria-label="期や月をえらぶ"><option value="">期・月をえらぶ…</option>
      <optgroup label="決算期（${km}月決算）">${fys.map(fyOpt).join("")}</optgroup>
      <optgroup label="月">${months.map(m => `<option value="${m}" ${PERIOD === m ? "selected" : ""}>${ymText(m)}</option>`).join("")}</optgroup>
      <optgroup label="${getCutV()}日締め（お客さんへの請求用。締め日は ⚙ 設定）">${cuts.map(c => `<option value="${c}" ${PERIOD === c ? "selected" : ""}>${cutText(c)}</option>`).join("")}</optgroup></select>`;
  $$("[data-p]", el).forEach(b => b.addEventListener("click", () => { PERIOD = b.dataset.p; renderAll(); }));
  $("#pm").addEventListener("change", e => { if (e.target.value) { PERIOD = e.target.value; renderAll(); } });
}

/** rest … この売上に入っていない原価（partSum）。渡すと、箱の数字は「売上から引いた原価」の内わけ（上の帯の原価と同じ）で、下に「この売上に入っていない原価」を1行出す（1/2） */
function big3(t, n, rest = null) {
  const byPlace = SPLIT === "place";
  const keys = byPlace ? PLACES : GROUPS, vals = byPlace ? t.lp : t.lg;
  return `
  <div class="big labor"><div class="lab"><span>労務費<small>（日報から）</small></span><span class="segmini" role="group" aria-label="内わけの分け方"><button type="button" data-split="group" class="${byPlace ? "" : "on"}" aria-pressed="${!byPlace}">会社ごと</button><button type="button" data-split="place" class="${byPlace ? "on" : ""}" aria-pressed="${byPlace}">工場・現場</button></span></div><div class="val num">${yen(t.labor)}<small>円</small></div>
    <div class="split num">${keys.map(g => `<div><span class="l">${g}</span><b>${yen(vals[g])}<small>円</small></b></div>`).join("")}</div></div>
  <div class="big mat"><div class="lab"><span>材料費<small>（資材便から）</small></span></div><div class="val num">${yen(t.mat)}<small>円</small></div>
    <div class="split num"><div><span class="l">金額まだの注文</span><b class="${t.noPrice ? "warn" : ""}">${t.noPrice}<small>件</small></b></div></div></div>
  <div class="big total"><div class="lab"><span>原価の合計${rest ? "<small>（上の原価と同じ）</small>" : ""}</span></div><div class="val num">${yen(t.labor + t.mat)}<small>円</small></div>
    <div class="split num"><div><span class="l">工事の数</span><b>${n}<small>件</small></b></div><div><span class="l">人工<small>（にんく）</small></span><b>${nk(t.ninku)}<small>人工</small></b></div></div></div>${rest && rest.total ? `
  <div class="bigrest"><div><b class="l">この売上に入っていない原価</b><span class="s">まだ請求していない工事や、社内の仕事の分です。粗利の計算には入れていません</span></div><div class="r"><b class="num">${yen(rest.total)}<small>円</small></b><span class="s">労務費 ${yen(rest.labor)}円・材料費 ${yen(rest.mat)}円</span></div></div>` : ""}`;
}
/** お客さん（いくつでも）の帯と、下の箱の数字を合わせる。売上がまだ無い期間は、いままでどおり、かかった原価ぜんぶ */
function big3Of(vs, list) {
  if (!vs.some(v => v && v.has)) return big3(sumOf(list), list.length);
  const o = opts(), t = partSum(vs.flatMap(v => (v.has ? v.used : [])), o), rest = partSum(vs.flatMap(v => (v.has ? v.rest : [...v.used, ...v.rest])), o);
  return big3({ ...t, noPrice: t.noPrice + rest.noPrice }, t.n, rest);   // 「金額まだの注文」は、見のがさないように両方の数
}

/** まとめの中の1つの会社の帯：注番で結びついた請求だけの 売上・原価・粗利 */
function uriBand(uri, n, cost) {
  const r = uri - cost, pct = uri ? Math.round(r / uri * 100) : 0;
  return `<div class="uriband ${r < 0 ? "minus" : ""}">
    <div><span class="l">売上（注番で結びついた請求）</span><b class="num">${yen(uri)}<small>円</small></b><span class="s">${n}件</span></div>
    <div><span class="l">結びついた工事の原価</span><b class="num">${yen(cost)}<small>円</small></b><span class="s">${uriSpan()}の労務費＋材料費</span></div>
    <div class="rieki"><span class="l">粗利</span><b class="num">${r < 0 ? "−" : ""}${yen(Math.abs(r))}<small>円</small></b><span class="s">${uri ? `売上の ${pctTx(pct)}` : "請求がありません"}</span></div>
    <p class="hint">この会社の注番に結びついた請求だけです（同じ番号の注番の、ほかの区分の原価もふくみます）。お客さんぜんたいの売上は、1つ上のカードで。</p></div>`;
}

const JUTYU_CUT = 20;   // 請求アプリの締め日（20日締め）。台帳の締め日の設定とは別
// 工事ごとのグラフは、たためる（▼／▶）。たたんだかどうかは、このブラウザで覚える（12/28 持ち主）
let JOBCHART_OPEN = true;
try { if (localStorage.getItem("daicho-jobchart") === "closed") JOBCHART_OPEN = false; } catch (err) { }
function uriJobChart(items, sub) {
  const jobs = items.filter(x => x.uriN).sort((a, b) => b.uri - a.uri);
  if (!jobs.length) return "";
  const max = Math.max(1, ...jobs.map(x => Math.max(x.uri, x.uriCost)));
  return `<details class="urichart fold" id="jobChart" ${JOBCHART_OPEN ? "open" : ""}><summary><h4>工事ごとの売上と粗利 <span class="n">${jobs.length}件</span></h4><span class="fold-btn">${JOBCHART_OPEN ? "たたむ" : "ひらく"}</span></summary>
    <p class="hint fold-hint">売上の大きい順。注番や件名で請求と結びついた工事だけ${sub ? "" : "です（結びつかない請求は入っていません）"}。押すとくわしく</p>
    <div class="legend"><span style="--c:var(--c-cost)">原価${jobs.some(x => x.uriKeys.length) ? "（同じ請求に入る工事の分もふくむ）" : ""}</span><span style="--c:var(--c-profit)">粗利（のこり）</span>${jobs.some(x => x.rieki < 0) ? '<span style="--c:var(--red)">赤字（原価が売上をこえた分）</span>' : ""}<em>棒の長さ＝売上</em></div>
    <div class="jhd" aria-hidden="true"><span>工事</span><span></span><span class="r">売上</span><span class="r">粗利</span><span class="r">粗利率</span></div>
    ${jobs.map(x => { const pct = x.uri ? Math.round(x.rieki / x.uri * 100) : null, neg = x.rieki < 0, w = v => `${Math.max(0, v) / max * 100}%`; return `<button class="jrow" type="button" data-k="${esc(x.key)}" title="${esc(x.name)}　原価 ${yen(x.uriCost)}円">
      <div class="jn"><b>${esc(x.name)}</b>${x.no ? `<small>${esc(x.no)}</small>` : ""}</div>
      <div class="jbar"><i class="c" style="width:${w(Math.min(x.uri, x.uriCost))}"></i>${neg ? `<i class="x" style="width:${w(-x.rieki)}"></i>` : `<i class="p" style="width:${w(x.rieki)}"></i>`}</div>
      <div class="jm num"><em>売上</em>${yen(x.uri)}</div><div class="jm num ${neg ? "minus" : ""}"><em>粗利</em>${neg ? "−" : ""}${yen(Math.abs(x.rieki))}</div>
      <div class="jp num ${neg ? "minus" : ""}">${pctTx(pct)}</div></button>`; }).join("")}</details>`;
}
function wireCharts(el) {
  $$(".jrow[data-k]", el).forEach(b => b.addEventListener("click", () => { panelMonth = "all"; openJob(b.dataset.k); }));
  const d = $("#jobChart", el);
  if (d) d.addEventListener("toggle", () => {
    JOBCHART_OPEN = d.open;
    $(".fold-btn", d).textContent = d.open ? "たたむ" : "ひらく";
    try { localStorage.setItem("daicho-jobchart", d.open ? "open" : "closed"); } catch (err) { }
    // 下のほうでたたむと、画面が下の一覧のとちゅうに飛ぶ。見出しが見える所までもどす（12/28）
    const up = d.getBoundingClientRect().top - $(".top").offsetHeight - 8;
    if (!d.open && up < 0) scrollBy(0, up);
  });
}

let LIST = [];
/* ---------- 請求アプリの売上（12/28 持ち主）----------
   U … いま見ている期間の請求のまとめ（jutyuSum）。UL … 結びついた・結びつかない請求の合計（attachUri）
   LINK … 売上・粗利を出すお客さんのカード（最初の画面のカードの名前）。請求アプリの注番の頭2文字が、いちばん多く入っているカード（自動。設定はいらない） */
let U = { total: 0, n: 0, noAmt: 0, bills: [] }, UL = { linkedYen: 0, linkedN: 0, unlinkedYen: 0, unlinkedN: 0 }, LINK = "", TILES = [];
// UC … 請求アプリのお客さんの工事と原価を、請求と同じ締め月（21日〜20日）で数えたもの（uriJobs）。粗利はこちらで出す
let UC = { jobs: [], cost: 0, first: "", last: "" };
function linkedCardOf(tiles) {
  const pre = new Set();
  for (const r of D.jutyu || []) if (r.ychuban) pre.add(r.ychuban.slice(0, 2));
  if (!pre.size) return "";
  let best = "", bestN = 0;
  for (const g of tiles) { const n = g.items.filter(x => x.no && pre.has(x.no.slice(0, 2))).length; if (n > bestN) { best = g.c; bestN = n; } }
  return best;
}
/** 日報がはじまった月（YYYY-MM）。これより前の請求は、原価がないので粗利に入れない（12/28 持ち主） */
const uriFrom = () => [...((D.nippo && D.nippo.months) || [])].sort()[0] || "";
/* ---------- お客さんのカードと売上（12/29 持ち主：いちばん上に売上と粗利。手入力もできるように） ----------
   CARDS … 全期間の、お客さんのカード [{ key, c, link, items, subs, bills }]
   misc … 「注番なし」「固定の注番」のカード。いろいろな工事が入っているので、売上は「どの工事の分か」をえらんで1件ずつ入れる（12/29 持ち主）
   bills … 請求の一覧（/daicho/seikyu）の、そのお客さんの分（12/29）。工事が台帳にないお客さんは、請求だけのカードができる
   key … 手入力の売上を入れる場所の名前。1つの会社は頭2文字（名前を直しても変わらない）、まとめは "g_まとめの名前" */
let CARDS = [];
const MISC = new Set(["注番なし", "固定の注番（工場など）"]);   // keisan.js companyOf の名前
const safeKey = s => String(s).replace(/[.#$\[\]\/]/g, "＿").slice(0, 58);
function cardsOf(allTiles) {
  const link = linkedCardOf(allTiles);
  const misc = g => !g.sub && (!g.code || g.code === "固定");
  const cards = allTiles
    .map(g => ({ misc: misc(g), key: g.sub || g.code === "map" || misc(g) ? "g_" + safeKey(g.c) : g.code, c: g.c, link: g.c === link, items: g.items, subs: (g.sub || []).map(x => (x.code === "map" ? "g_" + safeKey(x.c) : x.code)), bills: [] }));
  for (const b of D.seikyu || []) {
    if (b.chk) continue;   // たしかめてから数える
    let c = cardOfBill(b, cards);
    if (!c) cards.push(c = { misc: MISC.has(b.name), key: b.code || "g_" + safeKey(b.name), c: (((D.common && D.common.kaisha) || {})[b.code] || {}).name || b.name || b.code, link: false, items: [], subs: [], bills: [] });
    if (!c.link) c.bills.push(b);
  }
  return cards;
}
/** 請求の一覧の1件が、どのお客さんのカードか（頭2文字 → なければ名前） */
function cardOfBill(b, cards = CARDS) {
  // 「注番なし」などに入れた売上は、その工事が入っているカードへ（あとで工事をお客さんに割りあてたら、売上もいっしょに動く）
  if (b.job && b.job !== "-" && MISC.has(b.name)) { const c = cards.find(c => c.items.some(x => (x.no || x.key) === b.job)); if (c) return c; }
  const k = "g_" + safeKey(b.name || "");
  return (b.code && cards.find(c => c.key === b.code || c.subs.includes(b.code))) || (b.name && cards.find(c => c.c === b.name || c.key === k || c.subs.includes(k))) || null;
}
/** たしかめてから数える請求（見積書しか無い・読みとりがあやしい・請求アプリと二重になる）。まだ合計に入れていない */
const isTotal = b => b.doc === "請求書の合計";   // メールの自動が出した「この月の請求書の合計。たしかめて」（12/31）。入れると、その月の手入力になる
const chkBills = () => (D.seikyu || []).map(b => ({ ...b, card: cardOfBill(b) })).map(b => (b.card && b.card.link && isTotal(b) ? { ...b, total: true } : b.card && b.card.link ? { ...b, twin: true, chk: "請求アプリに入っているお客さんなので、入れると二重になります" } : b))
  .filter(b => b.chk).sort((a, b) => a.ym.localeCompare(b.ym) || String(a.name).localeCompare(String(b.name), "ja"));
/** 売上がまだ入っていない月 [{ card, ym, cost, auto }]（keisan.js の madaMonths。もう「たしかめる」に出ている月は、のぞく） */
function madaList() {
  const o = opts(), today = ymd(Date.now()), chk = new Set(chkBills().filter(b => b.card).map(b => b.card.key + b.ym));
  return CARDS.filter(c => !c.misc).flatMap(card => madaMonths({ auto: autoOf(card), manual: manualOf(card), items: card.items, bills: card.bills, link: card.link, from: uriFrom(), today, cutDay: card.link ? JUTYU_CUT : 0, rates: o.rates, matDate: o.matDate })
    .filter(m => !chk.has(card.key + m.ym)).map(m => ({ ...m, card })));
}
/** いま見ている期間のカード（タイル）→ 全期間のカード */
const cardOfTile = g => CARDS.find(c => g.items.length && c.items.some(x => x.key === g.items[0].key)) || null;
/** そのお客さんの手入力 {ym: 円}。まとめのカードに無い月は、中の会社に入れてあった分を足す（あとからまとめたとき消えないように。請求アプリのお客さんは自動と二重になるので足さない） */
function manualOf(card) {
  const out = {};
  for (const [ym, m] of Object.entries(D.uriage || {})) {
    if (!m) continue;
    if (m[card.key] && m[card.key].yen != null) out[ym] = Number(m[card.key].yen) || 0;
    else if (!card.link) { const ss = card.subs.map(k => m[k]).filter(e => e && e.yen != null); if (ss.length) out[ym] = ss.reduce((a, e) => a + (Number(e.yen) || 0), 0); }
  }
  return out;
}
/** 自動の売上、月ごとの合計 {ym: 円}。請求アプリのお客さんは請求アプリ（金額が入っているものだけ）、ほかは請求の一覧 */
function autoOf(card) {
  const out = {};
  if (!card.link) for (const b of card.bills) out[b.ym] = (out[b.ym] || 0) + b.yen;
  if (card.link) for (const r of D.jutyu || []) if (r.amount != null && /^\d{4}-\d{2}$/.test(r.month)) out[r.month] = (out[r.month] || 0) + r.amount;
  return out;
}
/** そのお客さんの、ある期間の 売上・原価・粗利（keisan.js の saleMonths） */
function saleView(card, period) {
  const o = opts();
  return saleMonths({ auto: autoOf(card), manual: manualOf(card), items: card.items, bills: card.bills, period, from: uriFrom(), cutDay: card.link ? JUTYU_CUT : 0, rates: o.rates, matDate: o.matDate, km: KM() });
}
/** どのカードにも入らない手入力（お客さんのまとめ方を変えたとき） */
function orphanSales() {
  const used = new Set(CARDS.flatMap(c => [c.key, ...(c.link ? [] : c.subs)])), out = [];
  for (const [ym, m] of Object.entries(D.uriage || {})) for (const [k, e] of Object.entries(m || {})) if (!used.has(k)) out.push({ ym, key: k, name: (e && e.name) || k, yen: (e && e.yen) || 0 });
  return out;
}
initUriage({
  onOpen: () => { panelKey = null; }, cards: () => CARDS, view: saleView, orphans: orphanSales, errorText,
  fy: thisFY, km: KM, period: () => PERIOD, nippoFrom: () => uriFrom(),
  status: () => (D.connected === false ? "off" : D.jutyuErr ? "nojutyu" : "on"),
  cannot: () => (D.uriageErr === "perm" ? "ルール（だれが書けるかの決まり）に、売上の場所を足すと使えます。" : D.uriageErr),
  who: (ym, card) => { const e = ((D.uriage || {})[ym] || {})[card.key]; return e && e.at ? `${mdText(ymd(e.at))} ${e.by || ""}` : ""; },
  /** 手入力の売上を入れる（yen が null なら消す＝自動にもどす） */
  save: (ym, card, v) => {
    const p = ref(db, `daicho/uriage/${ym}/${card.key}`);
    return v == null ? remove(p) : set(p, { yen: v, name: String(card.c).slice(0, 60), at: Date.now(), by: String((D.me && D.me.name) || "").slice(0, 40) });
  },
  chk: chkBills, mada: madaList,
  /** メールの自動（Google の中の毎朝の読みこみ）が、さいごに動いた時 { at, n, ng }。まだ始めていなければ null */
  auto: () => { const a = D.daicho && D.daicho.settei && D.daicho.settei.auto; return a && a.at ? a : null; },
  /** 請求の一覧に1件入れる・直す（b が null なら消す） */
  saveBill: (id, b) => {
    if (!b) return remove(ref(db, "daicho/seikyu/" + id));
    const v = { ym: b.ym, code: b.code || "", name: String(b.name || "").slice(0, 60), title: String(b.title || "").slice(0, 100), yen: b.yen, job: String(b.job || "").slice(0, 200), doc: String(b.doc || "").slice(0, 40), date: b.date || "", src: b.src || "hand", at: Date.now(), by: String((D.me && D.me.name) || "").slice(0, 40) };
    if (b.chk) v.chk = String(b.chk).slice(0, 100);   // 「もどす」＝また、たしかめる請求にする
    return id ? set(ref(db, "daicho/seikyu/" + id), v) : set(push(ref(db, "daicho/seikyu")), v);
  },
});

/** 粗利に数える締め月か（見ている期間の中・日報がはじまった月から・売上が入っている月まで） */
const uriKeep = (period, last) => { const from = uriFrom(), km = KM(); return ym => ym >= from && ym <= last && jutyuInPeriod(ym, period, km); };
/** ある期間の工事の一覧に、請求アプリの請求を結びつける
 *  → { list, tiles, link:売上を出すカード, u:jutyuSum, ul:attachUri, uc:uriJobs（請求と同じ締め月で数えた工事と原価）, cards } */
function uriView(period) {
  const o = opts(), list = allJobs({ ...o, period }), tiles = companyTiles(list);
  const cards = cardsOf(companyTiles(period === "all" ? list : allJobs({ ...o, period: "all" })));
  const card = cards.find(c => c.link), u = jutyuSum(D.jutyu || [], period, KM(), uriFrom());
  const last = card ? saleView(card, "all").lastSale : "";
  const uc = uriJobs(card ? card.items : [], u, uriKeep(period, last), JUTYU_CUT, o.rates, o.matDate), by = new Map(uc.jobs.map(x => [x.key, x]));
  for (const x of list) { const f = by.get(x.key) || {}; x.uri = f.uri || 0; x.uriN = f.uriN || 0; x.uriTwin = f.uriTwin || ""; x.uriKeys = f.uriKeys || []; x.uriBills = f.uriBills || []; x.uriCost = f.uriCost || 0; x.rieki = f.rieki || 0; }
  const mine = tiles.find(g => g.items.some(x => by.has(x.key)));
  return { list, tiles, link: mine ? mine.c : "", u, ul: uc.ul, uc, cards };
}
/** 粗利の原価を数えた日（例 10/21〜12/20） */
const uriSpan = (uc = UC) => (uc.first ? `${cutInfo(`cut:${JUTYU_CUT}:${uc.first}`).label.split("〜")[0]}〜${cutInfo(`cut:${JUTYU_CUT}:${uc.last}`).label.split("〜")[1]} ` : "21日〜20日");
/** そのお客さんの名前（カードか、まとめの中の会社）が、請求アプリのカードの中か */
const inLink = (c, link = LINK, tiles = TILES) => !!link && (c === link || tiles.some(g => g.c === link && g.sub && g.sub.some(x => x.c === c)));
/** いま開いている工事の一覧が、請求アプリのカードぜんぶか（まとめの中の、同じ名前の区分ではない） */
const isWholeLink = () => uriOn() && compF === LINK && !groupF;
/** 売上・粗利を出せるか（請求アプリが読めていて、カードが決まっている） */
export const uriOn = () => !!(D.jutyu && D.jutyu.length && LINK);
export const linkInfo = () => ({ on: uriOn(), card: LINK, rows: (D.jutyu || []).length, err: D.jutyuErr, loaded: D.jutyu !== null });
function renderAll() {
  renderNotes();
  if (!$("#home")) return;
  renderPeriod();
  if (!ready() || D.jutyu === null || D.uriage === null || D.seikyu === null) { $("#homeUri").innerHTML = ""; $("#homeBig").innerHTML = ""; $("#tiles").innerHTML = '<div class="empty">読んでいます…</div>'; return; }
  ({ list: LIST, tiles: TILES, link: LINK, u: U, ul: UL, uc: UC, cards: CARDS } = uriView(PERIOD));
  if (compF) renderJobs(); else if (groupF) renderGroup(); else renderHome();
  if (panelKey && panelOpen()) openJob(panelKey);
  repaintSale();
}

function wireSplit(el) {
  $$("[data-split]", el).forEach(b => b.addEventListener("click", () => {
    if (SPLIT === b.dataset.split) return;
    SPLIT = b.dataset.split;
    try { localStorage.setItem("daicho-split", SPLIT); } catch (err) { }
    renderAll();
  }));
}

/** 画面を切りかえる（home＝お客さん一覧、group＝まとめの中、jobs＝工事の一覧） */
function show(which) {
  for (const id of ["home", "group", "jobs"]) $("#" + id).hidden = id !== which;
  const back = $("#topBack");
  back.hidden = which === "home";
  back.textContent = which === "jobs" && groupF ? `← ${groupF}` : "← お客さん一覧";
  renderAll();
  scrollTo({ top: 0 });
}

/* ---------- お客さんのまとめ ----------
   名前の最初の5文字が同じお客さんが2つ以上あれば、1つのカードにまとめる（例：「見本ポンプ保全」「見本ポンプ施設」→「見本ポンプ」）。
   まとめの名前＝その5文字。固定の注番・注番なしはまとめない。11/5 持ち主（ためし） */
const GROUP_LEN = 5;
function groupKey(g) {
  const gm = gmapOf();
  if (g.code === "map") {   // 注番なしから割りあてた分：同じ名前のまとめ（か会社）に入る。会社の名前なら、その会社のまとめへ（その期にその会社の工事が無くても、まとめから外れないように。12/29）
    const hit = Object.entries((D.common && D.common.kaisha) || {}).find(([, k]) => k && k.name === g.c);
    return (hit && groupKey({ code: hit[0], c: g.c })) || String(g.c || "");
  }
  if (!g.code || g.code === "固定") return "";
  if (gm[g.code]) return gm[g.code];                // 持ち主が決めたまとめが先
  const k = ((D.common && D.common.kaisha) || {})[g.code];
  if (!k || !k.name) return "";                     // 会社の表に名前がない会社（「頭文字 ○○」）は、別々の会社なのでまとめない（12/29）
  const n = [...String(g.c || "")];
  return n.length > GROUP_LEN ? n.slice(0, GROUP_LEN).join("") : "";
}
/** お客さんごとにまとめたもの [{c, code, items, t, sub:[…] | null}] */
function companyTiles(list) {
  const comps = {};
  for (const x of list) { const c = x.comp.name; const g = comps[c] = comps[c] || { c, code: x.comp.code, items: [] }; g.items.push(x); if (g.code === "map" && x.comp.code !== "map") g.code = x.comp.code; }
  const byKey = {};
  for (const g of Object.values(comps)) { const k = groupKey(g); (byKey[k || "\u0000" + g.c] = byKey[k || "\u0000" + g.c] || []).push(g); }
  const out = [];
  for (const [k, gs] of Object.entries(byKey)) {
    if (!k.startsWith("\u0000") && gs.length >= 2 && gs.some(g => g.code !== "map")) {
      const items = gs.flatMap(g => g.items);
      out.push({ c: k, code: "", items, sub: gs.map(g => ({ ...g, t: sumOf(g.items) })).sort((a, b) => (b.t.labor + b.t.mat) - (a.t.labor + a.t.mat)) });
    } else {
      for (const g of gs) out.push({ ...g, sub: null });
    }
  }
  return out.map(g => ({ ...g, t: sumOf(g.items) })).sort((a, b) => (b.t.labor + b.t.mat) - (a.t.labor + a.t.mat));
}
/** card … そのお客さんの全期間のカード（cardOfTile）。渡すと、右上に売上（押すと入れる画面）と、下に粗利を出す。
 *  カードの中に「売上」のボタンがあるので、カード全体は div。名前のボタン（.tile-go）を ::after でカードいっぱいに広げて、どこを押しても開くようにする */
function tileHTML(g, attr, card = null) {
  const v = card && saleView(card, PERIOD), k = card && `t:${PERIOD}:${card.key}`, left = v && v.has ? partSum(v.rest, opts()).total : 0;
  return `<div class="tile ${g.items.every(x => x.closed) && !(v && v.has) ? "idle" : ""} ${v && v.has ? "has" : ""}">
    <div class="thead"><button class="tile-go tname" type="button" ${attr}>${esc(g.c)}${g.code && g.code !== "固定" && g.code !== "map" ? ` <span class="code">${esc(g.code)}</span>` : ""}${g.sub ? ` <span class="code">${g.sub.length}つの区分</span>` : ""}</button>${card ? saleBtnHTML(card, v, k + ":sale") : ""}</div>
    ${v ? tileRiekiHTML(v, k + ":rieki", card.link && UC.first ? uriSpan().trim() + "の" : v.byJob ? "請求した工事の" : "") : ""}
    <div class="trows"><span>工事 <b class="num">${g.items.length}</b>件</span>${v && v.has ? (left ? `<span>この売上に入っていない原価 <b class="num">${yen(left)}</b>円</span>` : "") : `<span>労務費＋材料費 <b class="num">${yen(g.t.labor + g.t.mat)}</b>円</span>`}${g.t.noPrice ? `<span class="warn">金額まだ <b class="num">${g.t.noPrice}</b>件</span>` : ""}</div></div>`;
}
/** お客さん1つの「売上 − 原価 ＝ 粗利」の帯と、月ごとのグラフ。売上がまだなら、入れるボタンだけ */
function cardSale(el, card) {
  if (!card) { el.innerHTML = ""; return; }
  const v = saleView(card, PERIOD), link = card.link, kara = v.months.filter(m => m.sale == null && m.cost);
  const nb = card.bills.filter(b => v.months.some(m => m.ym === b.ym && m.manual == null)).length;
  swapHTML(el, heroHTML(v, {
    key: `c:${PERIOD}:${card.key}`, title: "売上と粗利", when: "", edit: card.key,
    saleSub: link ? `請求 ${U.n}件${U.noAmt ? `（金額まだ ${U.noAmt}件）` : ""}${v.nManual ? "・手入力あり" : ""}` : nb ? `請求 ${nb}件${v.nManual ? "・手入力あり" : ""}` : "手入力",
    costLab: link && UC.first ? `原価（${uriSpan().trim()}）` : v.byJob ? "原価（請求した工事の分）" : "原価",
    warn: kara.length ? [`売上が空の月があります：${kara.map(m => `${+m.ym.slice(5)}月（原価 ${yen(m.cost)}円）`).join("・")}`] : [],
    notes: [
      link ? "売上は、請求アプリの金額（税抜）が自動で入ります。手入力した月は、手入力の数字を使います。" : card.bills.length ? "売上は、請求書や検収通知書の金額（税抜）です。手入力した月は、手入力の数字を使います。" : "売上は、手入力の金額（税抜）です。",
      link ? "原価も、請求と同じ 21日〜20日 で数えます。" : v.byJob ? "原価は、請求した工事の分だけを引いています。" : "原価は、月の1日〜末日で数えます。",
      v.mada ? `${v.byJob ? "まだ請求していない工事の原価" : "まだ売上が入っていない、新しい分の原価"}は、粗利に入れていません（下の「この売上に入っていない原価」）。` : "",
      link ? `注番や件名に結びついた請求 ${UL.linkedN}件・結びつかない請求 ${UL.unlinkedN}件（${yen(UL.unlinkedYen)}円）。どちらも売上に入っています。` : "",
      link && U.oldN ? `<b>日報がはじまる前（${ymText(uriFrom())}より前）の請求 ${U.oldN}件（${yen(U.oldYen)}円）は、原価がないので入れていません。</b>` : "",
      link && v.first === uriFrom() ? `${ymText(uriFrom())}は日報がはじまった月なので、原価が少なめに出ます。` : "",
    ].filter(Boolean),
  }) + monthChartHTML(v, PERIOD, link));
  wireUriage(el, v);
}
/** お客さんの画面の題：名前を大きく、期間は小さく */
const titleHTML = name => `${esc(name)}<small>${esc(periodText())}</small>`;
function gotoJobs(c) { compF = c; seg = "all"; q = ""; $("#q").value = ""; show("jobs"); }

function renderHome() {
  const arr = companyTiles(LIST), vs = CARDS.map(c => ({ c, v: saleView(c, PERIOD) })), on = vs.filter(x => x.v.has).sort((a, b) => b.v.sale - a.v.sale), t = addUp(vs.map(x => x.v));
  swapHTML($("#homeUri"), heroHTML(t, {
    key: `home:${PERIOD}`, title: "売上と粗利", when: periodText(), edit: "",
    saleSub: `お客さん ${on.length}つの分`, costLab: "原価（この売上の分）", todo: chkBills().length, mada: madaList().length,
  }));
  wireUriage($("#homeUri"));
  $("#homeBig").innerHTML = big3Of(vs.map(x => x.v), LIST);
  wireSplit($("#homeBig"));
  // この期間に工事はないが、売上はあるお客さん（工事が前の期におわった・注番がない）も、カードを出す
  const seen = new Set(arr.map(g => cardOfTile(g)).filter(Boolean).map(c => c.key));
  const more = on.filter(x => !seen.has(x.c.key)).map(({ c }) => tileHTML({ c: c.c, code: /^[A-Z]{2}$/.test(c.key) ? c.key : "", items: [], t: sumOf([]), sub: null }, c.subs.length ? `data-sale="${esc(c.key)}"` : `data-c="${esc(c.c)}"`, c));
  const has = g => { const c = cardOfTile(g); return !!(c && saleView(c, PERIOD).has); }, one = g => tileHTML(g, g.sub ? `data-g="${esc(g.c)}"` : `data-c="${esc(g.c)}"`, cardOfTile(g));
  const sec = (t, a) => (a.length ? `<h2 class="sec-title">${t}</h2>${a.join("")}` : "");
  const ari = arr.filter(has).map(one).concat(more), mada = arr.filter(g => !has(g)).map(one);
  $("#tiles").innerHTML = sec("お客さんごと", ari) + sec(ari.length ? "そのほか（売上がまだ）" : "お客さんごと", mada)
    || `<div class="empty">${esc(periodText())}の記録はありません</div>`;
  $$("#tiles .tile-go").forEach(b => b.addEventListener("click", () => {
    if (b.dataset.g) { groupF = b.dataset.g; show("group"); } else if (b.dataset.c) gotoJobs(b.dataset.c);
  }));
  wireUriage($("#tiles"));
}

function renderGroup() {
  const g = companyTiles(LIST).find(x => x.sub && x.c === groupF);
  if (!g) { groupF = null; show("home"); return; }
  $("#groupTitle").innerHTML = titleHTML(g.c);
  const card = cardOfTile(g), gv = card && saleView(card, PERIOD);
  cardSale($("#groupUri"), card);
  $("#groupBig").innerHTML = big3Of([gv], g.items) + (uriOn() && g.c === LINK ? uriJobChart(UC.jobs, false) : "");
  wireSplit($("#groupBig")); wireCharts($("#groupBig"));
  // 中の会社の数字も、上の帯と同じ数え方（売上から引いた分＋入っていない分）にして、足すと合うように（1/2）
  const parts = gv && gv.has ? [...gv.used, ...gv.rest] : null;
  $("#groupTiles").innerHTML = g.sub.map(x => tileHTML(parts ? { ...x, t: partSum(parts.filter(p => p.x.comp.name === x.c), opts()) } : x, `data-c="${esc(x.c)}"`)).join("");
  $$("#groupTiles .tile-go").forEach(b => b.addEventListener("click", () => gotoJobs(b.dataset.c)));
}

function renderJobs() {
  const all = LIST.filter(x => x.comp.name === compF);
  $("#jobsTitle").innerHTML = titleHTML(compF);
  $("#jobsXls").hidden = false;
  const tj = sumOf(all), uj = UC.jobs.filter(x => x.comp.name === compF), part = !!groupF;   // part … まとめの中の1つの会社
  const card = part ? null : all.length ? cardOfTile({ items: all }) : CARDS.find(c => c.c === compF) || null;
  cardSale($("#jobsUri"), card);
  $("#jobsBig").innerHTML = (part && uriOn() && inLink(compF) ? uriBand(uj.reduce((a, x) => a + x.uri, 0), uj.reduce((a, x) => a + x.uriN, 0), uj.reduce((a, x) => a + (x.uriN ? x.uriCost : 0), 0)) : "")
    + (card ? big3Of([saleView(card, PERIOD)], all) : big3(tj, all.length)) + (isWholeLink() ? uriJobChart(UC.jobs, false) : uriOn() && inLink(compF) ? uriJobChart(uj, true) : "");
  wireSplit($("#jobsBig")); wireCharts($("#jobsBig"));
  const c = { open: all.filter(x => !x.closed).length, closed: all.filter(x => x.closed).length, all: all.length };
  if (seg === "open" && !c.open && c.closed) seg = "all";
  $("#seg").innerHTML = [["open", "動いている", c.open], ["closed", "おわった", c.closed], ["all", "すべて", c.all]]
    .map(([k, l, n]) => `<button class="tab ${seg === k ? "on" : ""}" type="button" data-k="${k}">${l} <small>${n}</small></button>`).join("");
  $$("#seg .tab").forEach(b => b.addEventListener("click", () => { seg = b.dataset.k; renderJobs(); }));
  renderList();
}

/** 注番なしの件名を割りあてられる先（お客さんのまとめ・会社の名前） */
function mapTargets() {
  const names = new Set();
  for (const x of LIST) if (!x.free && x.comp.code && x.comp.code !== "固定") names.add(x.comp.name);
  for (const g of companyTiles(LIST)) if (g.sub) names.add(g.c);
  for (const v of Object.values(freeMapOf())) names.add(v);
  return [...names].sort((a, b) => a.localeCompare(b, "ja"));
}
function renderList() {
  const all = LIST.filter(x => x.comp.name === compF);
  const isFree = compF === "注番なし" || compF === "固定の注番（工場など）";   // どちらも「どのお客さんの分？」をえらべる
  // 割りあてた工事は、お客さんのカードの中でも「どのお客さんの分？」を出す（そこで、えらびなおす・やめる。11/6）
  const targets = isFree || all.some(x => x.mapped) ? mapTargets() : [];
  const qq = q.trim().toLowerCase();
  const showUri = uriOn() && inLink(compF);   // 請求アプリのお客さんのカードの中だけ「請求・粗利」の欄を出す
  $("#list").classList.toggle("uri", showUri);
  const uriCell = x => !showUri ? "" : x.uriN ? `<div class="cell c-uri"><div class="lab">売上</div><div class="v num">${yen(x.uri)}<small>円</small></div><div class="sub ${x.rieki < 0 ? "minus" : "plus"}">粗利 ${x.rieki < 0 ? "−" : ""}${yen(Math.abs(x.rieki))}円</div>${x.uriKeys.length ? `<div class="sub">${esc(x.uriKeys.map(k => k.startsWith("free:") ? k.slice(5) : k).join("・"))} の原価もふくむ</div>` : ""}</div>`
    : x.uriTwin ? `<div class="cell c-uri"><div class="lab">売上</div><div class="sub">${esc(x.uriTwin.startsWith("free:") ? x.uriTwin.slice(5) : x.uriTwin)} と一緒</div></div>`
    : `<div class="cell c-uri"><div class="lab">売上</div><div class="sub">—</div></div>`;
  const rows = all.filter(x => seg === "all" || (seg === "closed" ? x.closed : !x.closed))
    .filter(x => !qq || (x.no + x.name + x.owner).toLowerCase().includes(qq))
    .sort((a, b) => (a.closed ? 1 : 0) - (b.closed ? 1 : 0) || b.s.total - a.s.total);   // 動いている工事が上、おわった工事は下にまとめる
  $("#list").innerHTML = rows.map(x => `<button class="job ${x.closed ? "closed" : ""} ${x.free ? "free" : ""}" type="button" data-k="${esc(x.key)}">
    <div class="jname"><h3>${esc(x.name)}</h3><div class="meta">${x.no ? `<span>注番 <b>${esc(x.no)}</b></span>` : '<span class="chip free">注番なし</span>'}${x.mapped ? `<span class="chip">${esc(x.mapped)}の分</span>` : ""}${x.owner ? `<span>担当 ${esc(x.owner)}</span>` : ""}${x.closed ? '<span class="chip end">✓ おわった</span>' : ""}${!x.free && !x.inNippo ? '<span class="chip free">日報の注番にない</span>' : ""}<span>最後 ${esc(mdText(x.s.last))}</span></div>
      ${(isFree || x.mapped) && x.mapKey ? `<label class="mapsel" onclick="event.stopPropagation()">どのお客さんの分？ <select data-map="${esc(x.mapKey)}"><option value="">${x.mapped ? "—（割りあてをやめる）" : "—"}</option>${targets.map(t => `<option value="${esc(t)}" ${x.mapped === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>` : ""}</div>
    <div class="cell c-nk"><div class="lab">人工</div><div class="v num">${nk(x.s.ninku)}</div></div>
    <div class="cell c-labor"><div class="lab">労務費</div><div class="v num">${yen(x.s.labor)}<small>円</small></div>${x.s.lp["その他"] ? `<div class="sub">うち その他 ${yen(x.s.lp["その他"])}円</div>` : ""}</div>
    <div class="cell c-kojo"><div class="lab">うち 工場</div><div class="v num dim">${yen(x.s.lp["工場"])}<small>円</small></div></div>
    <div class="cell c-genba"><div class="lab">うち 現場</div><div class="v num dim">${yen(x.s.lp["現場"])}<small>円</small></div></div>
    <div class="cell c-mat"><div class="lab">材料費</div><div class="v num">${yen(x.s.mat)}<small>円</small></div>${x.s.noPrice ? `<div class="sub warn">金額まだ ${x.s.noPrice}件</div>` : ""}</div>
    <div class="cell c-total"><div class="lab">原価の合計</div><div class="v num tot">${yen(x.s.total)}<small>円</small></div></div>${uriCell(x)}</button>`).join("")
    || '<div class="empty">この条件の工事はありません</div>';
  $$("#list .job").forEach(b => b.addEventListener("click", e => { if (e.target.closest(".mapsel")) return; panelMonth = "all"; openJob(b.dataset.k); }));
  $$("#list [data-map]").forEach(sel => sel.addEventListener("change", () => {
    setFreeMap(sel.dataset.map, sel.value);
    toast(sel.value ? `${sel.value} の分にしました` : "もどしました");
    renderAll();
  }));
}

/* ---------- 工事の原価（くわしく） ---------- */
function openJob(key) {
  panelKey = key;
  const o = opts();
  const free = key.startsWith("free:"), no = free ? "" : key;
  const rowsAll = o.rows.filter(r => (r.no ? r.no : "free:" + (r.j || "")) === key);
  const ordsAll = o.orders.filter(x => x.chuban === key);
  const ms = monthsOf(rowsAll, ordsAll, o.matDate).sort();
  const cs = cutMonthsOf(rowsAll, ordsAll, o.matDate, getCutV()).sort();
  if (panelMonth !== "all" && !ms.includes(panelMonth) && !cs.includes(panelMonth)) panelMonth = "all";
  const s = jobStats(rowsAll, ordsAll, panelMonth, o);
  const j = o.jobs.get(no);
  const name = free ? key.slice(5) : (j && j.name) || koteiName(no, o.kotei) || (ordsAll[0] && ordsAll[0].kenmei) || "（日報の注番にない）";
  const comp = companyOf(no, o.kaisha, o.kotei);
  const kindSum = {}, per = {};
  let lateH = 0, minusYen = 0;
  for (const r of s.rows) {
    const rs = rateFor(o.rates, r.d);
    for (const k of KINDS) { const v = Number((r.h || {})[k]) || 0; if (v) { kindSum[k] = kindSum[k] || { h: 0, yen: 0 }; kindSum[k].h += v; kindSum[k].yen += v * rs.kinds[k]; } }
    const m = (Number(r.late) || 0) + (Number(r.early) || 0);
    lateH += m; minusYen += m * (rs.kinds[rs.minus] || 0);
    const p = per[r.n] = per[r.n] || { n: r.n, g: groupOf(r.n, o.workers, r), h: 0, yen: 0, days: new Set() };
    p.h += net(r); p.yen += laborOf(r, rs); p.days.add(r.d);
  }
  const stTx = { wait: "待ち（届いていない）", arrived: "届いた（請求まだ）", billed: "請求ずみ" };
  const GCOL = { 自社: "var(--bar)", 常駐協力: "var(--bar2)", 外注協力: "var(--bar3)" };
  const PCOL = { 工場: "var(--bar)", 現場: "var(--bar2)", その他: "var(--bar3)" };
  const ords = [...s.ords].sort((a, b) => (a.orderedAt || 0) - (b.orderedAt || 0));
  // 請求アプリの請求（この工事に結びつく分。見ている月に合わせる。相方（同じ請求に入るほかの工事）の原価も足して粗利を出す。12/28）
  const pv = uriOn() ? (panelMonth === PERIOD ? { list: LIST, tiles: TILES, link: LINK, uc: UC } : uriView(panelMonth)) : null;
  const lx = pv && pv.list.find(x => x.key === key);
  let uriSec = "";
  if (lx && inLink(lx.comp.name, pv.link, pv.tiles)) {
    if (lx.uriTwin) {
      const tw = lx.uriTwin.startsWith("free:") ? lx.uriTwin.slice(5) : lx.uriTwin;
      uriSec = `<div class="sec"><h4>請求（請求アプリから）</h4><p class="muted">この工事の請求は <b>${esc(tw)}</b> と一緒に出ています。${esc(tw)} を開くと、請求と粗利が見られます。</p></div>`;
    } else {
      const mine = lx.uriBills, uriSum = lx.uri, cost = lx.uriCost, rk = lx.rieki;
      uriSec = `<div class="sec"><h4>請求と粗利 <span class="hint">請求アプリから。請求も原価も 21日〜20日 の区切りで数えます（${uriSpan(pv.uc).trim()}）</span></h4>
        <table><thead><tr><th>締め月</th><th>工事名（請求アプリ）</th><th class="r">請求（税抜）</th></tr></thead><tbody>
        ${mine.map(b => `<tr><td class="num muted">${esc(ymText(b.month))}</td><td>${esc(b.name)}</td><td class="r num">${yen(b.yen)}円</td></tr>`).join("") || '<tr><td colspan="3" class="muted">この期間の請求はありません</td></tr>'}
        ${mine.length ? `<tr class="sum"><td colspan="2">請求の合計</td><td class="r num">${yen(uriSum)}円</td></tr>
        <tr><td colspan="2">原価の合計${lx.uriKeys.length ? `<span class="hint">（${esc(lx.uriKeys.map(k => k.startsWith("free:") ? k.slice(5) : k).join("・"))} の分もふくむ）</span>` : ""}</td><td class="r num">${yen(cost)}円</td></tr>
        <tr class="sum"><td colspan="2">粗利（請求 − 原価）</td><td class="r num ${rk < 0 ? "minus" : "plus"}">${rk < 0 ? "−" : ""}${yen(Math.abs(rk))}円${uriSum ? `<span class="hint">　${Math.round(rk / uriSum * 100)}%</span>` : ""}</td></tr>` : ""}</tbody></table></div>`;
    }
  }
  openPanel(`
   <div class="p-head"><div class="row"><span class="num muted">${esc(no || "注番なし")}</span><span class="muted" style="font-size:14px">${esc(comp.name)}</span><div class="sp"></div><button class="btn" type="button" data-close>✕ とじる</button></div>
     <h2>${esc(name)}</h2>
     <div class="months"><button type="button" data-m="all" class="${panelMonth === "all" ? "on" : ""}">工事の全期間</button>${ms.map(m => `<button type="button" data-m="${m}" class="${panelMonth === m ? "on" : ""}">${ymText(m)}</button>`).join("")}</div>
     <div class="months cutrow"><span class="hint">${getCutV()}日締め</span>${cs.map(c => `<button type="button" data-m="${c}" class="${panelMonth === c ? "on" : ""}">${cutInfo(c).label}</button>`).join("")}</div></div>
   <div class="p-body">
    <div class="sec"><div class="big3">
      <div class="big labor"><div class="lab">労務費</div><div class="val num">${yen(s.labor)}<small>円</small></div><div class="lab">${nk(s.ninku)} 人工・${hrs(s.hours)} 時間</div></div>
      <div class="big mat"><div class="lab">材料費</div><div class="val num">${yen(s.mat)}<small>円</small></div><div class="lab ${s.noPrice ? "warn" : ""}">${s.noPrice ? `金額まだ ${s.noPrice}件` : "金額まだ なし"}</div></div>
      <div class="big total"><div class="lab">原価の合計</div><div class="val num">${yen(s.total)}<small>円</small></div><div class="lab">${panelMonth === "all" ? "工事の全期間" : panelMonth.startsWith("cut:") ? cutText(panelMonth) : ymText(panelMonth) + "の分"}</div></div>
    </div></div>
    ${uriSec}
    <div class="sec"><h4>労務費の内わけ <span class="hint">会社の区分ごと</span></h4>
      <div class="stack">${GROUPS.map(g => `<i style="width:${s.labor ? s.lg[g] / s.labor * 100 : 0}%;background:${GCOL[g]}"></i>`).join("")}</div>
      <div class="legend">${GROUPS.map(g => `<span style="--c:${GCOL[g]}">${g} ${yen(s.lg[g])}円</span>`).join("")}</div></div>
    <div class="sec"><h4>労務費の内わけ <span class="hint">工場（製作）・現場（時間の種類で分ける。移動・早出・深夜・突発は持ち場で）</span></h4>
      <div class="stack">${PLACES.map(g => `<i style="width:${s.labor ? s.lp[g] / s.labor * 100 : 0}%;background:${PCOL[g]}"></i>`).join("")}</div>
      <div class="legend">${PLACES.map(g => `<span style="--c:${PCOL[g]}">${g} ${yen(s.lp[g])}円</span>`).join("")}</div></div>
    <div class="sec"><h4>時間の種類ごと <span class="hint">単価は ⚙ 設定 で変えられます（いつからも残ります）</span></h4>
      <table><thead><tr><th>種類</th><th class="r">時間</th><th class="r">金額</th></tr></thead><tbody>
      ${KINDS.filter(k => kindSum[k]).map(k => `<tr><td>${k}</td><td class="r num">${hrs(kindSum[k].h)}h</td><td class="r num">${yen(kindSum[k].yen)}円</td></tr>`).join("")}
      ${lateH ? `<tr><td>遅刻・早退（引く）</td><td class="r num">−${hrs(lateH)}h</td><td class="r num">−${yen(minusYen)}円</td></tr>` : ""}
      <tr class="sum"><td>合計</td><td class="r num">${hrs(s.hours)}h</td><td class="r num">${yen(s.labor)}円</td></tr></tbody></table></div>
    <div class="sec"><h4>人ごと</h4><table><thead><tr><th>名前</th><th>区分</th><th class="r">日数</th><th class="r">時間</th><th class="r">労務費</th></tr></thead><tbody>
      ${Object.values(per).sort((a, b) => b.yen - a.yen).map(p => `<tr><td>${esc(p.n)}</td><td class="muted">${p.g}</td><td class="r num">${p.days.size}</td><td class="r num">${hrs(p.h)}h</td><td class="r num">${yen(p.yen)}円</td></tr>`).join("") || '<tr><td colspan="5" class="muted">日報はまだありません</td></tr>'}</tbody></table></div>
    <div class="sec"><h4>材料（資材便の注文）<span class="hint">材料費＝請求書の金額、まだなら納品書の金額（税抜）</span></h4><table><thead><tr><th>材料屋</th><th>日</th><th>ようす</th><th class="r">金額</th></tr></thead><tbody>
      ${ords.map(x => `<tr><td>${esc(x.supplierName || x.supplier || "")}${x.kind === "mekki" ? ' <span class="chip">めっき</span>' : x.kind === "kakou" ? ' <span class="chip">加工品</span>' : ""}</td><td class="num muted">${esc(mdText(orderDate(x, o.matDate)))}</td><td class="st ${esc(x.status || "")}">${stTx[x.status] || esc(x.status || "")}</td><td class="r num">${cost(x) == null ? '<span class="warn">まだ</span>' : yen(cost(x)) + "円"}</td></tr>`).join("") || '<tr><td colspan="4" class="muted">注文はありません</td></tr>'}
      ${ords.length ? `<tr class="sum"><td colspan="2">合計</td><td>${s.mekki ? `うち めっき ${yen(s.mekki)}円` : ""}</td><td class="r num">${yen(s.mat)}円</td></tr>` : ""}</tbody></table></div>
   </div>`, p => {
    $$("[data-m]", p).forEach(b => b.addEventListener("click", () => { panelMonth = b.dataset.m; openJob(key); }));
  });
}

/* ---------- Excel に出す（請求の明細の下じらべ用。11/5 持ち主）----------
   1枚目「工事ごと」：注番・件名・お客さん・人工・時間の種類ごとの時間・遅刻早退・労務費・材料費
   2枚目「日ごと」：日付・名前・区分・注番・件名・持ち場・時間の種類ごとの時間・遅刻・早退（先方に聞かれたときの裏づけ）
   3枚目「材料」：資材便の注文（注番・材料屋・日・ようす・金額）
   いま見ている期間（今期・月・締めの月…）の分だけ */
function exportExcel(list, title, wholeLink = false) {
  const X = window.XLSX;
  if (!X) { toast("Excel の部品がまだ読みこめていません。少し待ってもう一度"); return; }
  const o = opts();
  const head1 = ["注番", "件名", "お客さん", "担当", "人工", "時間の合計", ...KINDS, "遅刻", "早退", "労務費", "うち工場", "うち現場", "うちその他", "材料費", "金額まだの注文", "請求（請求アプリ）", "粗利（21日〜20日の原価で）"];
  const withUri = uriOn() && list.some(x => x.uriN);
  const rows1 = [], rows2 = [], rows3 = [];
  for (const x of [...list].sort((a, b) => (a.no || "~").localeCompare(b.no || "~"))) {
    const s = x.s, ks = Object.fromEntries(KINDS.map(k => [k, 0]));
    let late = 0, early = 0;
    for (const r of s.rows) {
      for (const k of KINDS) ks[k] += Number((r.h || {})[k]) || 0;
      late += Number(r.late) || 0; early += Number(r.early) || 0;
      rows2.push([r.d, r.n, groupOf(r.n, o.workers, r), x.no, x.name, r.kubun || "", ...KINDS.map(k => Number((r.h || {})[k]) || 0), Number(r.late) || 0, Number(r.early) || 0, net(r)]);
    }
    rows1.push([x.no, x.name, x.comp.name, x.owner, Math.round(s.ninku * 100) / 100, Math.round(s.hours * 10) / 10, ...KINDS.map(k => Math.round(ks[k] * 10) / 10), late, early, s.labor, s.lp["工場"], s.lp["現場"], s.lp["その他"], s.mat, s.noPrice,
      ...(withUri ? [x.uriN ? x.uri : x.uriTwin ? `${x.uriTwin.startsWith("free:") ? x.uriTwin.slice(5) : x.uriTwin} と一緒` : "", x.uriN ? x.rieki : ""] : ["", ""])]);
    for (const od of [...s.ords].sort((a, b) => (a.orderedAt || 0) - (b.orderedAt || 0))) {
      rows3.push([x.no, x.name, od.supplierName || od.supplier || "", orderDate(od, o.matDate), { wait: "待ち", arrived: "届いた", billed: "請求ずみ" }[od.status] || od.status || "", od.kind === "mekki" ? "めっき" : od.kind === "kakou" ? "加工品" : "", cost(od) == null ? "まだ" : cost(od)]);
    }
  }
  rows2.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1], "ja"));
  const t = sumOf(list);
  rows1.push([]);
  const tu = list.reduce((a, x) => a + x.uri, 0);
  rows1.push(["合計", "", "", "", Math.round(t.ninku * 100) / 100, Math.round(t.hours * 10) / 10, ...KINDS.map(() => ""), "", "", t.labor, t.lp["工場"], t.lp["現場"], t.lp["その他"], t.mat, t.noPrice, ...(withUri ? [tu, tu - list.reduce((a, x) => a + (x.uriN ? x.uriCost : 0), 0)] : ["", ""])]);
  const wc = wholeLink && CARDS.find(c => c.link), wv = wc && saleView(wc, PERIOD);
  if (wv) rows1.push([`売上ぜんぶ（${ymText(uriFrom())}から。結びつかない請求${wv.nManual ? "・手入力" : ""}もふくむ）`, "", "", "", "", "", ...KINDS.map(() => ""), "", "", "", "", "", "", "", "", wv.sale, wv.rieki]);
  // 送る用：工事名称・区分ごとの時間・金額（売りの単価。⚙ 設定）
  const cats = URI_CATS.map(([c]) => c);
  const rows0 = [];
  const tot0 = Object.fromEntries(cats.map(c => [c, 0]));
  let totYen = 0;
  for (const x of [...list].sort((a, b) => b.s.labor - a.s.labor)) {
    const h = uriHours(x.s.rows);
    if (!cats.some(c => h[c])) continue;
    const y = uriYen(h, getUri());
    rows0.push([x.name, x.no, ...cats.map(c => h[c] || ""), y]);
    for (const c of cats) tot0[c] += h[c];
    totYen += y;
  }
  rows0.push([]);
  rows0.push(["合計", "", ...cats.map(c => Math.round(tot0[c] * 10) / 10), totYen]);
  rows0.push([]);
  rows0.push(["単価（1時間）", "", ...cats.map(c => getUri()[c]), ""]);
  const wb = X.utils.book_new();
  const note = [[`よつば台帳 ${title}`, periodText(), `出した日 ${ymd(Date.now())}`], []];
  const ws0 = X.utils.aoa_to_sheet([...note, ["工事名称", "注番", ...cats.map(c => c + "（時間）"), "金額（税抜）"], ...rows0]);
  ws0["!cols"] = [{ wch: 36 }, { wch: 10 }, ...cats.map(() => ({ wch: 9 })), { wch: 13 }];
  X.utils.book_append_sheet(wb, ws0, "送る用");
  const ws1 = X.utils.aoa_to_sheet([...note, head1, ...rows1]);
  const ws2 = X.utils.aoa_to_sheet([...note, ["日付", "名前", "区分", "注番", "件名", "持ち場", ...KINDS, "遅刻", "早退", "実働"], ...rows2]);
  const ws3 = X.utils.aoa_to_sheet([...note, ["注番", "件名", "材料屋", "日", "ようす", "種類", "金額（税抜）"], ...rows3]);
  ws1["!cols"] = [{ wch: 10 }, { wch: 36 }, { wch: 18 }, { wch: 8 }, { wch: 7 }, { wch: 9 }, ...KINDS.map(() => ({ wch: 8 })), { wch: 6 }, { wch: 6 }, { wch: 11 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 11 }, { wch: 8 }, { wch: 13 }, { wch: 11 }];
  ws2["!cols"] = [{ wch: 11 }, { wch: 10 }, { wch: 9 }, { wch: 10 }, { wch: 36 }, { wch: 10 }, ...KINDS.map(() => ({ wch: 8 })), { wch: 6 }, { wch: 6 }, { wch: 7 }];
  ws3["!cols"] = [{ wch: 10 }, { wch: 36 }, { wch: 18 }, { wch: 11 }, { wch: 9 }, { wch: 7 }, { wch: 12 }];
  X.utils.book_append_sheet(wb, ws1, "工事ごと");
  X.utils.book_append_sheet(wb, ws2, "日ごと");
  X.utils.book_append_sheet(wb, ws3, "材料");
  const safe = s => String(s).replace(/[\\/:*?"<>|]/g, "_");
  X.writeFile(wb, `台帳_${safe(title)}_${safe(periodText())}.xlsx`);
  toast("Excel を保存しました");
}
