// よつば台帳（index.html）── 工事ごとの原価（1回目：労務費＝日報、材料費＝資材便）＋ 請求アプリに入っているお客さんの売上・粗利（12/28）
// 登録していない → 台帳の合言葉＋このパソコンの名前 → 登録ずみの画面（最初の画面・工事の一覧・くわしく・⚙ 設定）
import { $, $$, esc, yen, hrs, nk, mdText, ymText, initTheme, initPanel, openPanel, closePanel, panelOpen, toast } from "./common.js";
import { whoAmI, register, errorText } from "./touroku.js";
import { ref, set, update, push, remove } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-database.js";
import { db, watchConnected } from "./firebase.js";
import { watchNippo } from "./nippo.js";
import { watchOrders, watchCommon, watchDaicho } from "./zairyo.js";
import { watchJutyu } from "./jutyu.js";
import { KINDS, GROUPS, PLACES, DEFAULT_KESSAN_MONTH, fiscalYearOf, fyInfo, fiscalYearsOf, cutInfo, cutMonthsOf, URI_CATS, DEFAULT_URI, uriHours, uriYen, ymd, rateTable, rateFor, net, laborOf, groupOf, cost, orderDate, allJobs, sumOf, monthsOf, jobStats, companyOf, koteiName, jutyuSum, jutyuInPeriod, uriJobs, CHUBAN_RE, uriByMonth } from "./keisan.js";
import { openSettei, repaintSettei } from "./settei.js";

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
const D = { me: null, nippo: null, orders: null, ordersErr: "", common: null, daicho: null, connected: null, jutyu: null, jutyuErr: "" };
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
      <div class="big3" id="homeBig"></div>
      <h2 class="sec-title" style="margin-top:16px">お客さん（注番の頭2文字）を選ぶ</h2>
      <div class="tiles" id="tiles"></div>
    </section>
    <section id="group" hidden>
      <div class="jhead"><h2 id="groupTitle"></h2><div class="sp"></div><button class="btn" id="groupXls" type="button">Excel に出す</button></div>
      <div class="big3" id="groupBig" style="margin-top:12px"></div>
      <h2 class="sec-title" style="margin-top:16px">区分を選ぶ</h2>
      <div class="tiles" id="groupTiles"></div>
    </section>
    <section id="jobs" hidden>
      <div class="jhead"><h2 id="jobsTitle"></h2><div class="sp"></div><button class="btn" id="jobsXls" type="button" hidden>Excel に出す</button></div>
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

  watchConnected(on => { D.connected = on; renderNotes(); });
  watchNippo(v => { D.nippo = v; renderAll(); }, err => { D.nippoErr = String((err && err.message) || err); renderNotes(); });
  watchOrders(v => { D.orders = v; D.ordersErr = ""; renderAll(); }, err => { D.orders = D.orders || []; D.ordersErr = /permission/i.test(String(err && err.message)) ? "perm" : String((err && err.message) || err); renderAll(); });
  watchCommon(v => { D.common = v; renderAll(); }, err => { D.common = D.common || { kaisha: {}, kotei: {} }; D.commonErr = /permission/i.test(String(err && err.message)) ? "perm" : String((err && err.message) || err); renderAll(); });
  watchDaicho(v => { D.daicho = v; renderAll(); repaintSettei(D); }, err => { D.daicho = D.daicho || { rates: {}, settei: {}, freeMap: {}, groups: {} }; D.daichoErr = String((err && err.message) || err); renderAll(); });
  // 請求アプリ（別の Firebase）は読めなくても台帳は動く。読めたら、そのお客さんのカードに売上・粗利を出す（12/28）
  watchJutyu(v => { D.jutyu = v; D.jutyuErr = ""; renderAll(); repaintSettei(D); }, err => { D.jutyu = D.jutyu || []; D.jutyuErr = /permission|insufficient/i.test(String(err && (err.code || err.message))) ? "perm" : String((err && err.message) || err); renderAll(); repaintSettei(D); });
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
  if (D.jutyuErr === "perm") n.push('<div class="note bad"><b>請求アプリ（受注の一覧）を読む許可がまだです。</b>売上・粗利は出ません（原価はふつうに見られます）。</div>');
  else if (D.jutyuErr) n.push(`<div class="note"><b>請求アプリが読めません。</b>売上・粗利は出ません。${esc(D.jutyuErr)}</div>`);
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

function big3(t, n) {
  const byPlace = SPLIT === "place";
  const keys = byPlace ? PLACES : GROUPS, vals = byPlace ? t.lp : t.lg;
  return `
  <div class="big labor"><div class="lab">労務費（日報から）<span class="segmini" role="group" aria-label="内わけの分け方"><button type="button" data-split="group" class="${byPlace ? "" : "on"}" aria-pressed="${!byPlace}">会社ごと</button><button type="button" data-split="place" class="${byPlace ? "on" : ""}" aria-pressed="${byPlace}">工場・現場</button></span></div><div class="val num">${yen(t.labor)}<small>円</small></div>
    <div class="split num">${keys.map(g => `<div><span class="l">${g}</span><b>${yen(vals[g])}<small>円</small></b></div>`).join("")}</div></div>
  <div class="big mat"><div class="lab">材料費（資材便から）</div><div class="val num">${yen(t.mat)}<small>円</small></div>
    <div class="split num"><div><span class="l">金額がまだの注文</span><b class="${t.noPrice ? "warn" : ""}">${t.noPrice}<small>件</small></b></div></div></div>
  <div class="big total"><div class="lab">原価の合計</div><div class="val num">${yen(t.labor + t.mat)}<small>円</small></div>
    <div class="split num"><div><span class="l">工事の数</span><b>${n}<small>件</small></b></div><div><span class="l">人工（にんく）</span><b>${nk(t.ninku)}<small>人工</small></b></div></div></div>`;
}

/** 請求と粗利の帯（請求アプリのお客さんのカードだけ）。uri＝請求の合計、n＝件数、cost＝原価の合計、noAmt＝金額まだの件数、sub＝注番で結びついた分だけのとき true */
function uriBand(uri, n, cost, noAmt, sub) {
  const r = uri - cost, pct = uri ? Math.round(r / uri * 100) : 0;
  return `<div class="uriband ${r < 0 ? "minus" : ""}">
    <div><span class="l">請求（請求アプリから）</span><b class="num">${yen(uri)}<small>円</small></b><span class="s">${n}件${noAmt ? `・金額まだ ${noAmt}件` : ""}</span></div>
    <div><span class="l">${sub ? "結びついた工事の原価" : "原価（請求と同じ区切り）"}</span><b class="num">${yen(cost)}<small>円</small></b><span class="s">${uriSpan()}の労務費＋材料費${sub ? "。同じ番号の注番（ほかの区分）の分もふくむ" : ""}</span></div>
    <div class="rieki"><span class="l">粗利（請求 − 原価）</span><b class="num">${r < 0 ? "−" : ""}${yen(Math.abs(r))}<small>円</small></b><span class="s">${uri ? `請求の ${pct}%` : "請求がありません"}</span></div>
    <p class="hint">${sub ? "この会社の注番に結びついた請求だけです。お客さんぜんたいの請求は、1つ上のカードで。" : `原価も請求と同じ 21日〜20日 で数えるので、上の「原価の合計」とは少しちがいます。まだ請求が出ていない分の原価は、次の締め月に入れます。注番や件名に結びついた請求 ${UL.linkedN}件・結びつかない請求 ${UL.unlinkedN}件（${yen(UL.unlinkedYen)}円）。${U.oldN ? `<b>日報がはじまる前（${ymText(uriFrom())}より前）の請求 ${U.oldN}件（${yen(U.oldYen)}円）は、原価がないので入れていません。</b>` : ""}`}</p></div>`;
}

/* ---------- 粗利率のグラフ（12/28 持ち主：請求アプリのお客さんのカードの、帯のすぐ下） ----------
   全体＝締め月ごとの請求・原価の棒と粗利率の線（SVG）。工事別＝1工事1行の横棒（請求・原価）と粗利率。請求の大きい順 */
const JUTYU_CUT = 20;   // 請求アプリの締め日（20日締め）。台帳の締め日の設定とは別
function uriMonthChart() {
  const from = uriFrom(), data = uriByMonth(UC.jobs, U.bills, JUTYU_CUT, opts().rates, opts().matDate).filter(d => uriKeep(PERIOD)(d.ym));
  if (!data.length) return "";
  const n = data.length, cw = 76, left = 56, top = 30, bh = 150, base = top + bh, W = left + n * cw + 12, H = base + 40;
  const maxY = Math.max(1, ...data.map(d => Math.max(d.uri, d.cost)));
  const yOf = v => base - Math.max(0, v) / maxY * bh;
  const pctY = p => base - (Math.max(-25, Math.min(100, p)) + 25) / 125 * bh;
  const man = v => (v >= 100000000 ? `${Math.round(v / 1000000) / 100}億` : `${Math.round(v / 10000).toLocaleString("ja-JP")}万`);
  const grid = [0, 0.5, 1].map(k => `<line x1="${left}" x2="${W - 12}" y1="${yOf(maxY * k)}" y2="${yOf(maxY * k)}" class="grid"/><text x="${left - 6}" y="${yOf(maxY * k) + 4}" text-anchor="end" class="ax">${man(maxY * k)}</text>`).join("");
  let lastY = "";
  const bars = data.map((d, i) => {
    const x = left + i * cw, y = d.ym.slice(0, 4), showY = y !== lastY; lastY = y;
    return `<g><rect x="${x + 10}" y="${yOf(d.uri)}" width="24" height="${base - yOf(d.uri)}" fill="var(--blue)" rx="2"><title>請求 ${yen(d.uri)}円</title></rect>
      <rect x="${x + 40}" y="${yOf(d.cost)}" width="24" height="${base - yOf(d.cost)}" fill="var(--accent)" rx="2"><title>原価 ${yen(d.cost)}円</title></rect>
      <text x="${x + cw / 2}" y="${base + 17}" text-anchor="middle" class="ax">${+d.ym.slice(5)}月</text>${showY ? `<text x="${x + cw / 2}" y="${base + 32}" text-anchor="middle" class="ax">${y}年</text>` : ""}</g>`;
  }).join("");
  const pts = data.map((d, i) => (d.pct == null ? null : [left + i * cw + cw / 2, pctY(d.pct), d.pct, d])).filter(Boolean);
  const line = pts.length > 1 ? `<polyline points="${pts.map(p => p[0] + "," + p[1]).join(" ")}" fill="none" stroke="var(--green)" stroke-width="2.5"/>` : "";
  const dots = pts.map(p => `<g><circle cx="${p[0]}" cy="${p[1]}" r="4.5" fill="${p[2] < 0 ? "var(--red)" : "var(--green)"}"><title>粗利 ${p[3].rieki < 0 ? "−" : ""}${yen(Math.abs(p[3].rieki))}円</title></circle><text x="${p[0]}" y="${p[1] - 9}" text-anchor="middle" class="pct ${p[2] < 0 ? "minus" : ""}">${p[2]}%</text></g>`).join("");
  return `<div class="urichart"><h4>締め月ごとの 請求・原価・粗利率 <span class="hint">請求も原価も20日締め（前の月の21日〜20日）で数えています${data[0].ym === from ? `。${ymText(from)}は日報がはじまった月なので、原価が少なめに出ます` : ""}</span></h4>
    <div class="legend"><span style="--c:var(--blue)">請求</span><span style="--c:var(--accent)">原価（労務費＋材料費）</span><span style="--c:var(--green)">粗利率（線・％）</span></div>
    <div class="scroll"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="締め月ごとの請求・原価・粗利率">${grid}${bars}${line}${dots}</svg></div></div>`;
}
// 工事ごとのグラフは、たためる（▼／▶）。たたんだかどうかは、このブラウザで覚える（12/28 持ち主）
let JOBCHART_OPEN = true;
try { if (localStorage.getItem("daicho-jobchart") === "closed") JOBCHART_OPEN = false; } catch (err) { }
function uriJobChart(items, sub) {
  const jobs = items.filter(x => x.uriN).sort((a, b) => b.uri - a.uri);
  if (!jobs.length) return "";
  const max = Math.max(1, ...jobs.map(x => Math.max(x.uri, x.uriCost)));
  return `<details class="urichart fold" id="jobChart" ${JOBCHART_OPEN ? "open" : ""}><summary><h4>工事ごとの 請求・原価・粗利率 <span class="n">${jobs.length}件</span></h4><span class="fold-btn">${JOBCHART_OPEN ? "たたむ" : "ひらく"}</span></summary>
    <p class="hint fold-hint">請求の大きい順。注番や件名で結びついた工事だけ${sub ? "" : "（結びつかない請求は入っていません）"}。押すとくわしく</p>
    <div class="legend"><span style="--c:var(--blue)">請求</span><span style="--c:var(--accent)">原価${jobs.some(x => x.uriKeys.length) ? "（同じ請求に入る工事の分もふくむ）" : ""}</span></div>
    ${jobs.map(x => { const pct = x.uri ? Math.round(x.rieki / x.uri * 100) : null; return `<button class="jrow" type="button" data-k="${esc(x.key)}">
      <div class="jn">${esc(x.name)}${x.no ? `<small>${esc(x.no)}</small>` : ""}</div>
      <div class="jbars"><i class="u" style="width:${x.uri / max * 100}%" title="請求 ${yen(x.uri)}円"></i><i class="c" style="width:${x.uriCost / max * 100}%" title="原価 ${yen(x.uriCost)}円"></i></div>
      <div class="jp num ${pct == null ? "muted" : pct < 0 ? "minus" : "plus"}">${pct == null ? "—" : pct + "%"}</div>
      <div class="jv num">請求 ${yen(x.uri)}円 ・ 原価 ${yen(x.uriCost)}円 ・ 粗利 ${x.rieki < 0 ? "−" : ""}${yen(Math.abs(x.rieki))}円</div></button>`; }).join("")}</details>`;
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
/** 請求が出ている、いちばん新しい締め月（金額が入っているもの）。これより後の原価は、まだ請求がないので粗利に入れない */
const uriLast = () => (D.jutyu || []).filter(r => r.amount != null && /^\d{4}-\d{2}$/.test(r.month)).map(r => r.month).sort().pop() || "";
/** 粗利に数える締め月か（見ている期間の中・日報がはじまった月から・請求が出ている月まで） */
const uriKeep = period => { const from = uriFrom(), last = uriLast(), km = KM(); return ym => ym >= from && ym <= last && jutyuInPeriod(ym, period, km); };
/** ある期間の工事の一覧に、請求アプリの請求を結びつける
 *  → { list, tiles, link:売上を出すカード, u:jutyuSum, ul:attachUri, uc:uriJobs（請求と同じ締め月で数えた工事と原価） } */
function uriView(period) {
  const o = opts(), list = allJobs({ ...o, period }), tiles = companyTiles(list);
  const allTiles = companyTiles(period === "all" ? list : allJobs({ ...o, period: "all" })), name = linkedCardOf(allTiles);
  const card = allTiles.find(g => g.c === name), u = jutyuSum(D.jutyu || [], period, KM(), uriFrom());
  const uc = uriJobs(card ? card.items : [], u, uriKeep(period), JUTYU_CUT, o.rates, o.matDate), by = new Map(uc.jobs.map(x => [x.key, x]));
  for (const x of list) { const f = by.get(x.key) || {}; x.uri = f.uri || 0; x.uriN = f.uriN || 0; x.uriTwin = f.uriTwin || ""; x.uriKeys = f.uriKeys || []; x.uriBills = f.uriBills || []; x.uriCost = f.uriCost || 0; x.rieki = f.rieki || 0; }
  const mine = tiles.find(g => g.items.some(x => by.has(x.key)));
  return { list, tiles, link: mine ? mine.c : "", u, ul: uc.ul, uc };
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
  if (!ready()) { $("#homeBig").innerHTML = ""; $("#tiles").innerHTML = '<div class="empty">読んでいます…</div>'; return; }
  ({ list: LIST, tiles: TILES, link: LINK, u: U, ul: UL, uc: UC } = uriView(PERIOD));
  if (compF) renderJobs(); else if (groupF) renderGroup(); else renderHome();
  if (panelKey && panelOpen()) openJob(panelKey);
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
  if (g.code === "map") return String(g.c || "");   // 注番なしから割りあてた分：同じ名前のまとめ（か会社）に入る
  if (!g.code || g.code === "固定") return "";
  const gm = gmapOf();
  if (gm[g.code]) return gm[g.code];                // 持ち主が決めたまとめが先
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
/** withUri … 請求・粗利の行も出す（最初の画面の、請求アプリのカードだけ） */
function tileHTML(g, attr, withUri = false) {
  return `<button class="tile ${g.items.every(x => x.closed) ? "idle" : ""}" type="button" ${attr}>
    <div class="tname">${esc(g.c)}${g.code && g.code !== "固定" && g.code !== "map" ? `<span class="code">${esc(g.code)}</span>` : ""}${g.sub ? `<span class="code">${g.sub.length}つの区分</span>` : ""}</div>
    <div class="trows"><div><span class="lab">工事</span><b class="num">${g.items.length}</b></div>
      <div><span class="lab">労務費＋材料費</span><b class="num tot">${yen(g.t.labor + g.t.mat)}</b></div>
      <div><span class="lab">金額まだの注文</span><b class="num">${g.t.noPrice || "–"}</b></div></div>
    ${withUri ? `<div class="trows uri"><div><span class="lab">請求（請求アプリから）</span><b class="num">${yen(U.total)}</b></div>
      <div><span class="lab">粗利（21日〜20日の原価で）</span><b class="num ${U.total - UC.cost < 0 ? "minus" : "plus"}">${U.total - UC.cost < 0 ? "−" : ""}${yen(Math.abs(U.total - UC.cost))}</b></div></div>` : ""}</button>`;
}
function gotoJobs(c) { compF = c; seg = "all"; q = ""; $("#q").value = ""; show("jobs"); }

function renderHome() {
  $("#homeBig").innerHTML = big3(sumOf(LIST), LIST.length);
  wireSplit($("#homeBig"));
  const arr = companyTiles(LIST);
  $("#tiles").innerHTML = arr.map(g => tileHTML(g, g.sub ? `data-g="${esc(g.c)}"` : `data-c="${esc(g.c)}"`, uriOn() && g.c === LINK)).join("")
    || `<div class="empty">${esc(periodText())}の記録はありません</div>`;
  $$("#tiles .tile").forEach(b => b.addEventListener("click", () => {
    if (b.dataset.g) { groupF = b.dataset.g; show("group"); } else gotoJobs(b.dataset.c);
  }));
}

function renderGroup() {
  const g = companyTiles(LIST).find(x => x.sub && x.c === groupF);
  if (!g) { groupF = null; show("home"); return; }
  $("#groupTitle").textContent = `${g.c}（${periodText()}）`;
  $("#groupBig").innerHTML = big3(g.t, g.items.length) + (uriOn() && g.c === LINK ? uriBand(U.total, U.n, UC.cost, U.noAmt, false) + uriMonthChart() + uriJobChart(UC.jobs, false) : "");
  wireSplit($("#groupBig")); wireCharts($("#groupBig"));
  $("#groupTiles").innerHTML = g.sub.map(x => tileHTML(x, `data-c="${esc(x.c)}"`)).join("");
  $$("#groupTiles .tile").forEach(b => b.addEventListener("click", () => gotoJobs(b.dataset.c)));
}

function renderJobs() {
  const all = LIST.filter(x => x.comp.name === compF);
  $("#jobsTitle").textContent = `${compF}（${periodText()}）`;
  $("#jobsXls").hidden = false;
  const tj = sumOf(all), uj = UC.jobs.filter(x => x.comp.name === compF);
  $("#jobsBig").innerHTML = big3(tj, all.length) + (isWholeLink() ? uriBand(U.total, U.n, UC.cost, U.noAmt, false) + uriMonthChart() + uriJobChart(UC.jobs, false)
    : uriOn() && inLink(compF) ? uriBand(uj.reduce((a, x) => a + x.uri, 0), uj.reduce((a, x) => a + x.uriN, 0), uj.reduce((a, x) => a + (x.uriN ? x.uriCost : 0), 0), 0, true) + uriJobChart(uj, true) : "");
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
  const uriCell = x => !showUri ? "" : x.uriN ? `<div class="cell c-uri"><div class="lab">請求</div><div class="v num">${yen(x.uri)}<small>円</small></div><div class="sub ${x.rieki < 0 ? "minus" : "plus"}">粗利 ${x.rieki < 0 ? "−" : ""}${yen(Math.abs(x.rieki))}円</div>${x.uriKeys.length ? `<div class="sub">${esc(x.uriKeys.map(k => k.startsWith("free:") ? k.slice(5) : k).join("・"))} の原価もふくむ</div>` : ""}</div>`
    : x.uriTwin ? `<div class="cell c-uri"><div class="lab">請求</div><div class="sub">${esc(x.uriTwin.startsWith("free:") ? x.uriTwin.slice(5) : x.uriTwin)} と一緒</div></div>`
    : `<div class="cell c-uri"><div class="lab">請求</div><div class="sub">—</div></div>`;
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
      <div class="big labor"><div class="lab">労務費</div><div class="val num" style="font-size:26px">${yen(s.labor)}<small>円</small></div><div class="lab">${nk(s.ninku)} 人工・${hrs(s.hours)} 時間</div></div>
      <div class="big mat"><div class="lab">材料費</div><div class="val num" style="font-size:26px">${yen(s.mat)}<small>円</small></div><div class="lab ${s.noPrice ? "warn" : ""}">${s.noPrice ? `金額まだ ${s.noPrice}件` : "金額まだ なし"}</div></div>
      <div class="big total"><div class="lab">原価の合計</div><div class="val num" style="font-size:26px">${yen(s.total)}<small>円</small></div><div class="lab">${panelMonth === "all" ? "工事の全期間" : panelMonth.startsWith("cut:") ? cutText(panelMonth) : ymText(panelMonth) + "の分"}</div></div>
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
  if (wholeLink) rows1.push([`請求アプリの請求ぜんぶ（${ymText(uriFrom())}から。結びつかない分もふくむ）`, "", "", "", "", "", ...KINDS.map(() => ""), "", "", "", "", "", "", "", "", U.total, U.total - UC.cost]);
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
