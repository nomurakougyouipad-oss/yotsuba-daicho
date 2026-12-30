// 売上と粗利の見せ方（12/29 持ち主）── いちばん上の「売上 − 原価 ＝ 粗利」・月ごとのグラフ・売上を入れる画面・数字がふえる動き
// - 計算は keisan.js（saleMonths）。このファイルは見せるだけ。Firebase への書きこみは app.js の saveSale を呼ぶ
// - 「お客さん」＝最初の画面のカード1枚。{ key, c:名前, link:請求アプリのお客さんか, items }
import { $, $$, esc, yen, ymText, openPanel, setOnPanelClose, toast } from "./common.js";
import { cutInfo, fiscalYearOf, fyInfo, fyMonths, niceTicks, parseYen, pctOf } from "./keisan.js";

/** app.js からもらう物：cards()・view(card, period)・save(ym, card, yen|null)・mada()（売上がまだの月）・auto()（メールの自動がさいごに動いた時）・fy()・km()・nippoFrom()・status()・period()・chk()（たしかめる請求）・saveBill(id|null, 請求|null) */
let X = null;
export const initUriage = ctx => { X = ctx; };

const minus = n => (n < 0 ? "−" : "") + yen(Math.abs(n));
/** 円 → 「2,883万」「1.2億」（グラフの字） */
const man = v => (v >= 1e8 ? `${(Math.round(v / 1e6) / 100).toLocaleString("ja-JP")}億` : v >= 1e4 ? `${Math.round(v / 1e4).toLocaleString("ja-JP")}万` : yen(v));
/** 粗利率の字（マイナスの印をほかの数字とそろえる） */
export const pctTx = p => (p == null ? "—" : `${p < 0 ? "−" : ""}${Math.abs(p)}%`);
/** その月に数える日（請求アプリのお客さんは 21日〜20日、ほかはカレンダーの月） */
const spanOf = (ym, link) => (link ? cutInfo(`cut:20:${ym}`).label : `${+ym.slice(5)}/1〜末日`);

/* ---------- 数字がふえる動き ----------
   live(key, 値) … その場所の数字。前に見せた数字から変わったら、数えあがるように動かして「＋○円」をしばらく出す。
   key に期間を入れておく（期間を切りかえただけのときは動かさない） */
const LV = new Map();
let raf = 0, LAST_CHANGE = 0;
const STILL = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
export function live(key, value) {
  const now = Date.now(), v = LV.get(key);
  if (!v) LV.set(key, { from: value, to: value, t0: 0, diff: 0, at: 0 });
  else if (v.to !== value) { LV.set(key, { from: STILL ? value : shown(v, now), to: value, t0: now, diff: value - v.to, at: now }); LAST_CHANGE = now; }
  if (!raf) raf = requestAnimationFrame(tick);
  return `<span data-live="${esc(key)}">${minus(shown(LV.get(key), now))}</span>`;
}
/** ふえた・へった分のふだ（変わってから12秒だけ） */
export const liveDiff = key => `<span class="diff" data-diff="${esc(key)}" hidden></span>`;
function shown(v, now) {
  const p = v.t0 ? Math.min(1, (now - v.t0) / 1200) : 1, e = 1 - (1 - p) ** 3;
  return Math.round(v.from + (v.to - v.from) * e);
}
function tick() {
  raf = 0;
  const now = Date.now();
  let busy = false;
  for (const el of $$("[data-live]")) {
    const v = LV.get(el.dataset.live);
    if (!v) continue;
    const t = minus(shown(v, now));
    if (el.textContent !== t) el.textContent = t;
    if (v.t0 && now - v.t0 < 1200) busy = true;
  }
  let wait = 0;
  for (const el of $$("[data-diff]")) {
    const v = LV.get(el.dataset.diff), on = !!(v && v.at && v.diff && now - v.at < 12000);
    el.hidden = !on;
    if (on) { el.textContent = `${v.diff > 0 ? "＋" : "−"}${yen(Math.abs(v.diff))}円`; el.classList.toggle("down", v.diff < 0); wait = Math.max(wait, 12000 - (now - v.at)); }
  }
  if (busy) raf = requestAnimationFrame(tick);
  else if (wait) setTimeout(() => { if (!raf) raf = requestAnimationFrame(tick); }, wait + 50);
}
function liveLabel() {
  const st = X.status();
  if (st === "off") return '<span class="livedot off">つながっていません</span>';
  if (st === "nojutyu") return '<span class="livedot off">請求アプリが読めません</span>';
  const d = LAST_CHANGE ? new Date(LAST_CHANGE) : null;
  return `<span class="livedot">自動で更新中${d ? `<small>（${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")} に変わりました）</small>` : ""}</span>`;
}

/* ---------- 「売上 − 原価 ＝ 粗利」の帯 ----------
   o … { key:動く数字の名前, title, when:期間の字, edit:押したときに開くお客さん（""＝一覧）, costLab, notes:[説明…] } */
export function heroHTML(v, o) {
  const btn = `<button class="btn uh-edit" type="button" data-sale="${esc(o.edit || "")}">✎ 売上を入れる${o.todo ? `<span class="todo">たしかめる請求 ${o.todo}件</span>` : ""}${o.mada ? `<span class="todo">まだの月 ${o.mada}件</span>` : ""}</button>`;
  const head = `<div class="uh-top"><h2>${esc(o.title)}</h2>${o.when ? `<span class="uh-when">${esc(o.when)}</span>` : ""}${liveLabel()}<div class="sp"></div>${btn}</div>`;
  if (!v.has) return `<section class="uhero none">${head}<p class="uh-none">この期間の売上は、まだ入っていません。「✎ 売上を入れる」から入れられます。</p></section>`;
  const loss = v.rieki < 0;
  const pc = v.sale ? Math.min(100, Math.max(0, v.cost / v.sale * 100)) : 100;
  const big = (cls, lab, id, val, more = "") => `<div class="${cls}"><span class="l">${lab}</span><b class="num">${live(o.key + ":" + id, val)}<small>円</small></b><span class="s">${more}${id === "cost" ? "" : liveDiff(o.key + ":" + id)}</span></div>`;
  return `<section class="uhero ${loss ? "loss" : ""}">${head}
    <div class="uh-eq">
      ${big("u-sale", "売上", "sale", v.sale, o.saleSub || "")}
      <i aria-hidden="true">−</i>
      ${big("u-cost", (o.costLab || "原価").replace(/（.*）$/, "<small>$&</small>"), "cost", v.cost, "労務費＋材料費")}
      <i aria-hidden="true">＝</i>
      ${big("u-rieki", loss ? "粗利（赤字）" : "粗利", "rieki", v.rieki, v.pct == null ? "" : `<strong class="pct">売上の ${pctTx(v.pct)}</strong>`)}
    </div>
    ${loss || !v.sale ? "" : `<div class="uh-bar" role="img" aria-label="売上のうち 原価 ${100 - v.pct}%、粗利 ${v.pct}%"><i class="c" style="flex-grow:${pc}">${pc >= 14 ? `原価 ${100 - v.pct}%` : ""}</i><i class="p" style="flex-grow:${100 - pc}">${pc <= 86 ? `粗利 ${v.pct}%` : ""}</i></div>`}
    ${(o.warn || []).map(t => `<p class="uh-warn">${t}</p>`).join("")}
    ${o.notes && o.notes.length ? `<details class="uh-how"><summary>数え方を見る</summary><ul>${o.notes.map(t => `<li>${t}</li>`).join("")}</ul></details>` : ""}</section>`;
}

/* ---------- 月ごとのグラフ ----------
   1本の棒＝その月の売上。中を 原価（橙）と 粗利（緑）に分ける。原価が売上をこえた分は赤（赤字）。
   押す・さわると、上の1行にその月の数字が出る（スマホでも読める） */
let SEL = "";
const chartMonths = (v, period) => {
  if (!String(period).startsWith("fy:")) return v.months;
  const by = new Map(v.months.map(m => [m.ym, m]));
  return fyMonths(period, X.km()).map(ym => by.get(ym) || { ym, empty: true });
};
export function monthChartHTML(v, period, link) {
  const ms = chartMonths(v, period), real = ms.filter(m => !m.empty);
  if (!real.length || ms.length < 2) return "";
  const ticks = niceTicks(Math.max(...real.map(m => Math.max(m.sale || 0, m.cost)))), top = ticks[ticks.length - 1];
  if (!real.some(m => m.ym === SEL)) SEL = ([...real].reverse().find(m => m.sale != null) || real[real.length - 1]).ym;
  const h = n => `${Math.max(0, n) / top * 100}%`;
  const loss = real.some(m => m.cost > (m.sale || 0));
  // せまい画面（スマホ）では、先の空の月をかくして棒の幅をとる（.far）。8か月より多いときは「月」の字もはぶく（.many）
  const lastReal = ms.reduce((a, m, i) => (m.empty ? a : i), 0), near = Math.min(ms.length, Math.max(6, lastReal + 2));
  let y0 = "";
  const cols = ms.map((m, i) => {
    const y = m.ym.slice(0, 4), yl = y !== y0 ? `<small>${y}年</small>` : "<small>&nbsp;</small>";
    y0 = y;
    if (m.empty) return `<div class="mc empty ${i >= near ? "far" : ""}"><div class="mp"></div><span class="mm">${+m.ym.slice(5)}<u>月</u></span><span class="mr">&nbsp;</span>${yl}</div>`;
    const s = m.sale || 0, ok = Math.min(s, m.cost), over = Math.max(0, m.cost - s), rk = Math.max(0, s - m.cost);
    return `<button class="mc ${m.ym === SEL ? "sel" : ""}" type="button" data-ym="${m.ym}" aria-label="${ymText(m.ym)} 売上 ${m.sale == null ? "まだ" : yen(s) + "円"} 原価 ${yen(m.cost)}円 粗利 ${minus(m.rieki)}円">
      <div class="mp"><span class="mt num" style="bottom:${h(Math.max(s, m.cost))}">${m.sale == null ? "売上まだ" : man(s)}</span>${over ? `<i class="x" style="height:${h(over)}"></i>` : ""}${rk ? `<i class="p" style="height:${h(rk)}"></i>` : ""}${ok ? `<i class="c" style="height:${h(ok)}"></i>` : ""}</div>
      <span class="mm">${+m.ym.slice(5)}<u>月</u></span><span class="mr num ${m.rieki < 0 ? "minus" : ""}">${pctTx(m.pct)}</span>${yl}</button>`;
  }).join("");
  return `<section class="mchart" data-link="${link ? 1 : ""}"><h4>月ごとの売上と粗利</h4>
    <div class="legend"><span style="--c:var(--c-cost)">原価</span><span style="--c:var(--c-profit)">粗利（のこり）</span>${loss ? '<span style="--c:var(--red)">赤字（原価が売上をこえた分）</span>' : ""}<em>棒の高さ＝売上　下の％＝粗利率</em></div>
    <div class="mread" id="mread" aria-live="polite">${readHTML(real.find(m => m.ym === SEL), link)}</div>
    <div class="mplot"><div class="mgrid" aria-hidden="true">${ticks.map(t => `<span style="bottom:${t / top * 100}%"><em>${t ? man(t) : "0"}</em></span>`).join("")}</div><div class="mcols ${near > 8 ? "many" : ""}" style="--n:${ms.length};--near:${near}">${cols}</div></div>
    <details class="uh-how"><summary>数字の表で見る</summary><table><thead><tr><th>月</th><th class="r">売上</th><th class="r">原価</th><th class="r">粗利</th><th class="r">粗利率</th></tr></thead><tbody>
      ${real.map(m => `<tr><td>${ymText(m.ym)}</td><td class="r num">${m.sale == null ? "まだ" : yen(m.sale)}</td><td class="r num">${yen(m.cost)}</td><td class="r num ${m.rieki < 0 ? "minus" : ""}">${minus(m.rieki)}</td><td class="r num">${pctTx(m.pct)}</td></tr>`).join("")}
      <tr class="sum"><td>合計</td><td class="r num">${yen(v.sale)}</td><td class="r num">${yen(v.cost)}</td><td class="r num ${v.rieki < 0 ? "minus" : ""}">${minus(v.rieki)}</td><td class="r num">${pctTx(v.pct)}</td></tr></tbody></table></details></section>`;
}
const readHTML = (m, link) => `<b class="when">${ymText(m.ym)}分<small>${spanOf(m.ym, link)}</small></b>
  <span><em>売上</em><b class="num">${m.sale == null ? "まだ" : yen(m.sale) + "<small>円</small>"}</b></span>
  <span class="k-c"><em>原価</em><b class="num">${yen(m.cost)}<small>円</small></b></span>
  <span class="k-p"><em>粗利</em><b class="num ${m.rieki < 0 ? "minus" : ""}">${minus(m.rieki)}<small>円</small></b></span>
  <span><em>粗利率</em><b class="num">${pctTx(m.pct)}</b></span>`;

/** 中身を入れかえる。ひらいている「数え方」「数字の表」は、新しいデータが来ても、ひらいたままにする */
export function swapHTML(el, html) {
  const open = $$("details.uh-how", el).map(d => d.open);
  el.innerHTML = html;
  $$("details.uh-how", el).forEach((d, i) => { if (open[i]) d.open = true; });
}
/** 帯・グラフ・カードの中のボタンを動くようにする。v … グラフに出している saleMonths */
export function wireUriage(el, v) {
  $$("[data-sale]", el).forEach(b => b.addEventListener("click", e => { e.stopPropagation(); openSale(b.dataset.sale); }));
  const ch = $(".mchart", el);
  if (!ch || !v) return;
  const pick = ym => {
    const m = v.months.find(x => x.ym === ym);
    if (!m || ym === SEL) return;
    SEL = ym;
    $$(".mc", ch).forEach(b => b.classList.toggle("sel", b.dataset.ym === ym));
    $("#mread", ch).innerHTML = readHTML(m, !!ch.dataset.link);
  };
  $$(".mc[data-ym]", ch).forEach(b => {
    b.addEventListener("click", () => pick(b.dataset.ym));
    b.addEventListener("focus", () => pick(b.dataset.ym));
    b.addEventListener("pointermove", e => { if (e.pointerType === "mouse") pick(b.dataset.ym); });
  });
}

/* ---------- カードの右上の「売上」（押すと入れる画面） ---------- */
export function saleBtnHTML(card, v, key) {
  if (!v.has) return `<button class="salebtn add" type="button" data-sale="${esc(card.key)}" aria-label="${esc(card.c)}の売上を入れる">＋ 売上を入れる</button>`;
  const kind = v.nManual ? (v.nManual === v.months.filter(m => m.sale != null).length ? "手入力" : "自動＋手入力") : "自動";
  return `<button class="salebtn" type="button" data-sale="${esc(card.key)}" aria-label="${esc(card.c)}の売上 ${yen(v.sale)}円。押すと直せます"><span class="l">売上 <em>${kind}</em></span><b class="num">${live(key, v.sale)}<small>円</small></b><span class="pen" aria-hidden="true">✎</span>${liveDiff(key)}</button>`;
}
export function tileRiekiHTML(v, key, span) {
  if (!v.has) return "";
  if (!v.cost) return `<div class="tuse"><span class="lab">この分の原価が日報にないので、粗利は出していません</span></div>`;
  const loss = v.rieki < 0, pc = v.sale ? Math.min(100, v.cost / v.sale * 100) : 100;
  return `<div class="tuse"><div class="tu-row"><span class="lab">${loss ? "粗利（赤字）" : "粗利"}</span><b class="num ${loss ? "minus" : "plus"}">${live(key, v.rieki)}<small>円</small></b><span class="tu-pct num">${v.pct == null ? "" : pctTx(v.pct)}</span></div>
    <div class="uh-bar thin" aria-hidden="true"><i class="c" style="flex-grow:${pc}"></i><i class="p" style="flex-grow:${100 - pc}"></i></div>
    <span class="lab">${span}原価 ${yen(v.cost)}円 を引いた数字</span></div>`;
}

/* ---------- 売上を入れる画面（右から出る） ---------- */
let S = null;   // { key:お客さん（""＝一覧）, fy }
export const saleOpen = () => !!S;
export function openSale(key) {
  X.onOpen();
  JUST.clear();
  S = { key, fy: String(X.period()).startsWith("fy:") ? X.period() : X.fy() };
  paintSale();
}
/** 新しいデータが来たとき。打っている途中なら、打った字を消さないように何もしない */
export function repaintSale() {
  if (!S || !$("#saleBody")) return;
  if ($("#saleBody .dirty") || (document.activeElement && document.activeElement.matches("#saleBody input, #saleBody select"))) return;
  paintSale(true);
}
function paintSale(keep) {
  const pos = keep ? $("#panel").scrollTop : 0, folds = [".chk", ".addb"].map(c => { const d = keep && $("#saleBody " + c); return d ? d.open : null; });
  if (S.key) paintMonths(); else paintCards();
  [".chk", ".addb"].forEach((c, i) => { const d = $("#saleBody " + c); if (d && folds[i] != null) d.open = folds[i]; });   // ひらいた所は、ひらいたまま
  if (keep) $("#panel").scrollTop = pos;
  setOnPanelClose(() => { S = null; });
}
const fyTabs = () => {
  const now = X.fy(), y = Number(now.slice(3)), list = [`fy:${y - 1}`, now];
  if (!list.includes(S.fy)) list.unshift(S.fy);
  return `<div class="months">${list.map(p => { const i = fyInfo(p, X.km()); return `<button type="button" data-fy="${p}" class="${p === S.fy ? "on" : ""}">${p === now ? "今期" : p === `fy:${y - 1}` ? "前期" : i.label}（${ymText(i.from)}〜）</button>`; }).join("")}</div>`;
};
const wireFy = p => $$("[data-fy]", p).forEach(b => b.addEventListener("click", () => { S.fy = b.dataset.fy; paintSale(); }));
const cannot = () => (X.cannot() ? `<div class="note bad"><b>手入力は、まだ使えません。</b>${esc(X.cannot())}</div>` : "");

function paintCards() {
  const cards = X.cards().map(c => ({ c, v: X.view(c, S.fy) })).sort((a, b) => b.v.sale - a.v.sale || (a.c.misc ? 1 : 0) - (b.c.misc ? 1 : 0) || b.v.mada - a.v.mada);
  openPanel(`<div class="p-head"><div class="row"><h2>✎ 売上を入れる</h2><div class="sp"></div><button class="btn" type="button" data-close>✕ とじる</button></div>${fyTabs()}</div>
    <div class="p-body" id="saleBody">${cannot()}${chkHTML()}${madaHTML()}<p class="hint">お客さんをえらんでください。入れた売上は、すぐに全部のパソコンに出ます。</p>
      <div class="slist">${cards.map(({ c, v }) => `<button type="button" class="srow" data-card="${esc(c.key)}"><span class="sn">${esc(c.c)}${c.link ? '<span class="chip auto">自動</span>' : ""}</span>${v.has ? `<b class="num">${yen(v.sale)}<small>円</small></b>` : '<span class="sadd">＋ 入れる</span>'}<i aria-hidden="true">›</i></button>`).join("")}</div>
      ${orphanHTML()}${autoHTML()}</div>`, p => {
    wireFy(p); wireChk(p); wireMada(p);
    $$("[data-card]", p).forEach(b => b.addEventListener("click", () => { S.key = b.dataset.card; paintSale(); }));
    wireOrphans(p);
  });
}
/* ---------- 売上がまだの月（入れわすれをふせぐ。12/31） ---------- */
function madaHTML() {
  const ms = X.mada();
  return ms.length ? `<section class="sec mada"><h4>売上がまだの月 <b>${ms.length}件</b></h4>
    ${ms.map((m, i) => `<div class="md"><div class="ck-t"><b>${esc(m.card.c)}　${ymText(m.ym)}分</b><small>${m.card.link ? `請求書の合計がまだです${m.auto != null ? `（今は請求アプリの ${yen(m.auto)}円）` : ""}` : `原価は ${yen(m.cost)}円`}</small></div><button class="btn primary" type="button" data-mada="${i}">入れる</button></div>`).join("")}
    <p class="hint">請求がなかった月は、0 と入れると消えます。</p></section>` : "";
}
function wireMada(p) {
  const ms = X.mada();
  $$("[data-mada]", p).forEach(b => b.addEventListener("click", () => {
    const m = ms[Number(b.dataset.mada)], y = fiscalYearOf(m.ym + "-01", X.km());
    S.key = m.card.key; S.fy = `fy:${y}`; paintSale();
    const i = $(`#saleBody input[data-ym="${m.ym}"]`);
    if (i) { i.scrollIntoView({ block: "center" }); i.focus(); }
  }));
}
/** メールの自動が、ちゃんと動いているか（まだ始めていなければ何も出さない） */
function autoHTML() {
  const a = X.auto();
  if (!a) return "";
  const d = new Date(a.at), old = Date.now() - a.at > 2 * 864e5, t = `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `<p class="${old || a.ng ? "uh-warn" : "hint"}">メールの自動読みこみ：さいごは ${t}${old ? "。<b>2日より長く動いていません</b>" : ""}${a.ng ? `。<b>読めなかったメールが ${a.ng}通</b>あります` : ""}</p>`;
}

/* ---------- たしかめてから入れる請求（12/29） ----------
   見積書しか見つからない・メールの読みとりがあやしい請求。合計にはまだ入れていない。金額と月を見て「入れる」か「消す」をえらぶ */
const monthsFrom = ym0 => {
  const out = [], now = new Date(), end = now.getFullYear() * 12 + now.getMonth() + 1;
  let [y, m] = String(X.nippoFrom() || ym0).split("-").map(Number);
  for (let i = y * 12 + m - 1; i <= end; i++) out.push(`${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, "0")}`);
  if (ym0 && !out.includes(ym0)) out.unshift(ym0);
  return out;
};
const monthSelect = (attr, ym) => `<select class="inp" ${attr} aria-label="何月分か">${monthsFrom(ym).map(v => `<option value="${v}" ${v === ym ? "selected" : ""}>${ymText(v)}分</option>`).join("")}</select>`;
/** 工事のえらび（「注番なし」「固定の注番」のカード用。注番がない工事は件名で。さいごに日報が出た工事が上） */
const miscSelect = card => `<select class="inp" id="abJob" aria-label="どの工事の売上か"><option value="">どの工事の売上？（えらぶ）</option>${[...card.items].sort((a, b) => String(b.s.last || "").localeCompare(String(a.s.last || ""))).map(x => `<option value="${esc(x.no || x.key)}">${esc(x.no ? `${x.no} ${x.name}` : x.name)}</option>`).join("")}<option value="-">この中にない・分からない</option></select>`;
const jobText = j => (String(j).startsWith("free:") ? String(j).slice(5) : String(j));
/** 注番のえらび（そのお客さんの工事。新しい注番が上） */
const jobSelect = (attr, card, none) => {
  const js = [...new Map(((card && card.items) || []).filter(x => x.no).map(x => [x.no, x.name])).entries()].sort((a, b) => b[0].localeCompare(a[0]));
  return js.length ? `<select class="inp" ${attr} aria-label="どの工事の請求か"><option value="">${none}</option>${js.map(([no, name]) => `<option value="${esc(no)}">${esc(no)} ${esc(name)}</option>`).join("")}</select>` : "";
};
/** この画面で「入れる」を押した請求 id → { b:もとの中身, yen, ym, at }。行を消さずに「入れました・もどす」にする
 *  （行が消えて下がつまると、つづけて押したときに次の請求まで入ってしまうため。12/29） */
const JUST = new Map();
const chkRows = () => { const now = new Set(X.chk().map(b => b.id)); return [...X.chk(), ...[...JUST].filter(([id]) => !now.has(id)).map(([, j]) => ({ ...j.b, just: j }))].sort((a, b) => a.ym.localeCompare(b.ym) || String(a.name).localeCompare(String(b.name), "ja") || String(a.id).localeCompare(String(b.id))); };
function chkHTML() {
  const cs = chkRows(), left = cs.filter(b => !b.just).length;
  if (!cs.length) return "";
  return `<details class="sec chk" ${cs.length <= 3 ? "open" : ""}><summary>たしかめる請求 <b>${left}件</b><span class="hint">${left ? "まだ合計に入っていません" : "ぜんぶ終わりました"}</span></summary>
    ${cs.map((b, i) => b.just ? `<div class="ck done" data-ck="${i}"><div class="ck-t"><b>${esc(b.name || (b.card && b.card.c) || b.code)}</b><span>${esc(b.title || "")}</span></div>
      <div class="ck-i"><span class="ck-ok">✓ ${ymText(b.just.ym)}分に ${yen(b.just.yen)}円 を入れました</span><button class="btn" type="button" data-ckback ${Date.now() - b.just.at < 1000 ? "disabled" : ""}>もどす</button></div><p class="err" role="alert"></p></div>` : `<div class="ck" data-ck="${i}"><div class="ck-t"><b>${esc(b.name || (b.card && b.card.c) || b.code)}</b><span>${esc(b.title || "")}${b.job && b.job !== "-" && !String(b.title).includes(jobText(b.job)) ? `（${esc(jobText(b.job))}）` : ""}</span><small>${esc(b.chk)}</small></div>
      <div class="ck-i">${monthSelect("data-ckym", b.ym)}${b.job || b.twin || b.total ? "" : jobSelect("data-ckjob", b.card, "どの工事か分からない")}
        <span class="ck-y"><input class="inp num" data-ckyen inputmode="numeric" autocomplete="off" value="${yen(b.yen)}" aria-label="金額（税抜）"><span>円</span></span>
        ${b.twin ? "" : `<button class="btn primary" type="button" data-ckok>入れる</button>`}<button class="btn" type="button" data-ckno>消す</button></div><p class="err" role="alert"></p></div>`).join("")}</details>`;
}
function wireChk(p) {
  const cs = chkRows();
  $$("[data-ck]", p).forEach(el => {
    const b = cs[Number(el.dataset.ck)], err = $(".err", el), inp = $("[data-ckyen]", el), js = $("[data-ckjob]", el);
    if (b.just) {
      const back = $("[data-ckback]", el);
      if (back.disabled) setTimeout(() => { back.disabled = false; }, 1000);   // つづけて押しても、すぐには もどらない
      back.addEventListener("click", async () => {
        back.disabled = true;
        try { if (b.just.total) await X.save(b.just.ym, b.just.b.card, b.just.was); await X.saveBill(b.id, b.just.b); JUST.delete(b.id); toast("もどしました。合計から外しました"); paintSale(true); } catch (e) { err.textContent = X.errorText(e); back.disabled = false; }
      });
      return;
    }
    $$("select", el).forEach(s => s.addEventListener("change", () => s.classList.add("dirty")));   // えらんだ物が、新しいデータが来たときに もとにもどらないように
    inp.addEventListener("input", () => { inp.classList.add("dirty"); err.textContent = ""; });
    const ok = $("[data-ckok]", el), no = $("[data-ckno]", el);
    const run = async (id, v, msg) => { [ok, no].forEach(x => { if (x) x.disabled = true; }); if (v) JUST.set(id, { b, yen: v.yen, ym: v.ym, at: Date.now() }); try { await X.saveBill(id, v); $$(".dirty", el).forEach(x => x.classList.remove("dirty")); toast(msg); paintSale(true); } catch (e) { JUST.delete(id); err.textContent = X.errorText(e); [ok, no].forEach(x => { if (x) x.disabled = false; }); } };
    if (ok) ok.addEventListener("click", async () => {
      const n = parseYen(inp.value);
      if (n == null || Number.isNaN(n) || n >= 1e10) { inp.classList.add("bad"); err.textContent = "金額が読めません。例：1,200,000 か 120万"; return; }
      if (b.total) {   // その月の請求書の合計：月の手入力に入れてから、この「たしかめる」を消す
        const ym = $("[data-ckym]", el).value, m = X.view(b.card, "all").months.find(x => x.ym === ym);
        [ok, no].forEach(x => { x.disabled = true; });
        JUST.set(b.id, { b, yen: n, ym, at: Date.now(), total: true, was: m && m.manual != null ? m.manual : null });
        try { await X.save(ym, b.card, n); await X.saveBill(b.id, null); $$(".dirty", el).forEach(x => x.classList.remove("dirty")); toast(`${ymText(ym)}分に ${yen(n)}円 を入れました`); paintSale(true); } catch (e) { JUST.delete(b.id); err.textContent = X.errorText(e); [ok, no].forEach(x => { x.disabled = false; }); }
        return;
      }
      run(b.id, { ...b, chk: "", ym: $("[data-ckym]", el).value, yen: n, job: b.job || (js && js.value) || (b.card && !b.card.bills.some(x => x.job) && b.card.bills.length ? "" : "-") }, `${ymText($("[data-ckym]", el).value)}分に ${yen(n)}円 を入れました`);
    });
    no.addEventListener("click", () => {
      if (!no.dataset.sure) { no.dataset.sure = "1"; no.textContent = "本当に消す"; no.classList.add("danger"); return; }
      run(b.id, null, "消しました");
    });
  });
}
/** その月の請求の中身（件名・金額・もとの書類） */
const billsHTML = (card, ym, from) => {
  const bs = (card.bills || []).filter(b => b.ym === ym).sort((a, b) => b.yen - a.yen);
  return bs.length ? `<ul class="sm-d">${bs.map(b => `<li><span>${esc(b.title || "（件名なし）")}${b.job && b.job !== "-" && !String(b.title).includes(jobText(b.job)) ? `　${esc(jobText(b.job))}` : ""}<small>${esc([b.doc, b.date ? `${+b.date.slice(5, 7)}/${+b.date.slice(8)}` : "", b.src === "hand" ? b.by : ""].filter(Boolean).join("・"))}</small></span><b class="num">${yen(b.yen)}円</b><button class="btn mini" type="button" data-bdel="${esc(b.id)}" aria-label="${esc(b.title || "")}を消す">消す</button></li>`).join("")}</ul>` : "";
};
/** 請求を1件たす（紙の請求書など、メールに無い分） */
const addHTML = card => `<details class="sec addb" id="addb" ${card.misc ? "open" : ""}><summary>${card.misc ? "＋ 売上を1件たす" : '＋ 請求を1件たす<span class="hint">紙の請求書など</span>'}</summary>
  <div class="ab">${monthSelect('id="abYm"', monthsFrom("").slice(-2)[0])}${card.misc ? miscSelect(card) : jobSelect('id="abJob"', card, "工事をえらぶ（分からなければこのまま）")}
    <input class="inp" id="abT" maxlength="100" autocomplete="off" placeholder="件名" aria-label="件名"><span class="ck-y"><input class="inp num" id="abY" inputmode="numeric" autocomplete="off" placeholder="金額（税抜）" aria-label="金額（税抜）"><span>円</span></span>
    <button class="btn primary" type="button" id="abGo">たす</button></div><p class="err" id="abErr" role="alert"></p></details>`;
function wireBills(p, card) {
  $$("[data-bdel]", p).forEach(b => b.addEventListener("click", async () => {
    if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "本当に消す"; b.classList.add("danger"); return; }
    b.disabled = true;
    try { await X.saveBill(b.dataset.bdel, null); toast("消しました"); paintSale(true); } catch (err) { $("#saleErr").textContent = X.errorText(err); b.disabled = false; }
  }));
  const go = $("#abGo", p);
  if (!go) return;
  const t = $("#abT"), y = $("#abY"), err = $("#abErr"), js = $("#abJob");
  $$("select", $("#addb", p)).forEach(s => s.addEventListener("change", () => s.classList.add("dirty")));
  if (js) js.addEventListener("change", () => { const o = js.selectedOptions[0]; if (js.value && js.value !== "-" && (!t.value || t.dataset.auto)) { t.dataset.auto = "1"; t.value = o.textContent.replace(js.value, "").trim(); t.classList.add("dirty"); } });
  t.addEventListener("input", () => { delete t.dataset.auto; });
  [t, y].forEach(i => { i.addEventListener("input", () => { i.classList.toggle("dirty", !!i.value); i.classList.remove("bad"); err.textContent = ""; }); i.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); go.click(); } }); });
  go.addEventListener("click", async () => {
    const n = parseYen(y.value), job = js ? js.value : "", d = new Date();
    if (card.misc && !job) { err.textContent = "どの工事の売上か、えらんでください。分からないときは、いちばん下の「この中にない・分からない」"; js.focus(); return; }
    if (n == null || Number.isNaN(n) || n >= 1e10) { y.classList.add("bad"); err.textContent = "金額が読めません。例：1,200,000 か 120万"; return; }
    go.disabled = true;
    try {
      await X.saveBill(null, { ym: $("#abYm").value, code: /^[A-Z]{2}$/.test(card.key) ? card.key : "", name: card.c, title: t.value.trim(), yen: n, job: job || (card.bills.some(b => b.job) ? "-" : ""), doc: "手入力", src: "hand",
        date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` });
      $$("#addb .dirty").forEach(i => i.classList.remove("dirty"));
      toast(`${yen(n)}円 をたしました`); paintSale(true);
    } catch (ex) { err.textContent = X.errorText(ex); go.disabled = false; }
  });
}

/** 手入力はあるのに、いまカードがないお客さん（まとめ方を変えたとき）。だまって消えないように、ここに出す */
function orphanHTML() {
  const os = X.orphans();
  return os.length ? `<div class="sec"><h4>どのカードにも入っていない手入力 <span class="hint">お客さんのまとめ方を変えると出ます。合計には入っていません</span></h4>
    ${os.map((o, i) => `<div class="dev"><div><div class="n">${esc(o.name)}</div><div class="s">${ymText(o.ym)}　${yen(o.yen)}円</div></div><button class="btn danger" type="button" data-orphan="${i}">消す</button></div>`).join("")}</div>` : "";
}
function wireOrphans(p) {
  const os = X.orphans();
  $$("[data-orphan]", p).forEach(b => b.addEventListener("click", () => {
    if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "本当に消す"; return; }
    const o = os[Number(b.dataset.orphan)];
    X.save(o.ym, { key: o.key, c: o.name }, null).then(() => { toast("消しました"); paintSale(true); }).catch(err => toast(X.errorText(err)));
  }));
}

/** 「注番なし」「固定の注番」の売上：いろいろな工事が入っているので、月の合計ではなく、工事をえらんで1件ずつ入れる（えらんだ工事の原価だけを引く。12/29 持ち主） */
function paintMisc(card) {
  const v = X.view(card, S.fy), yms = v.months.filter(m => m.sale != null);
  openPanel(`<div class="p-head"><div class="row"><button class="btn" type="button" id="saleBack">← お客さん</button><div class="sp"></div><button class="btn" type="button" data-close>✕ とじる</button></div>
      <h2>${esc(card.c)} の売上</h2>${fyTabs()}</div>
    <div class="p-body" id="saleBody">${cannot()}
      <p class="hint">工事をえらんで、金額（税抜）を入れてください。粗利は、<b>えらんだ工事の原価だけ</b>を引いて出します。</p>
      ${addHTML(card)}
      <div class="smonths">${yms.map(m => `<div class="sm"><div class="sm-m"><b>${ymText(m.ym)}</b></div><b class="num">${yen(m.sale)}円</b>${billsHTML(card, m.ym)}</div>`).join("") || '<p class="hint">この期の売上は、まだ入っていません。</p>'}</div>
      <p class="err" id="saleErr" role="alert"></p>
      <div class="sfoot"><div><span class="l">合計</span><b class="num">${yen(v.sale)}<small>円</small></b></div></div></div>`, p => {
    wireFy(p);
    $("#saleBack").addEventListener("click", () => { S.key = ""; paintSale(); });
    wireBills(p, card);
  });
}
function paintMonths() {
  const card = X.cards().find(c => c.key === S.key);
  if (!card) { S.key = ""; return paintCards(); }
  if (card.misc) return paintMisc(card);
  const v = X.view(card, S.fy), by = new Map(v.months.map(m => [m.ym, m])), from = X.nippoFrom(), ng = !!X.cannot();
  const rows = fyMonths(S.fy, X.km()).map(ym => {
    const old = ym < from, m = by.get(ym) || {}, auto = m.auto ?? null, man_ = m.manual ?? null, val = man_ ?? auto, who = X.who(ym, card);
    if (old) return `<div class="sm old"><div class="sm-m"><b>${ymText(ym)}</b><small>${spanOf(ym, card.link)}</small></div><p class="hint">日報がはじまる前の月です。原価がないので数えません。</p></div>`;
    return `<div class="sm ${man_ != null ? "man" : ""}"><label class="sm-m" for="s_${ym}"><b>${ymText(ym)}</b><small>${spanOf(ym, card.link)}</small></label>
      <div class="sm-i"><input class="inp num" id="s_${ym}" data-ym="${ym}" data-auto="${auto ?? ""}" data-was="${val ?? ""}" inputmode="numeric" autocomplete="off" placeholder="まだ" value="${val == null ? "" : yen(val)}" ${ng ? "disabled" : ""}><span>円</span></div>
      <div class="sm-s">${man_ != null ? `<span class="chip man">${/請求書から/.test(who) ? "請求書どおり" : "手入力"}</span>${auto != null ? `<span class="hint">自動は ${yen(auto)}円</span><button class="btn mini" type="button" data-back="${ym}">自動にもどす</button>` : `<span class="hint">${esc(who)}</span>`}` : auto != null ? `<span class="chip auto">自動</span><span class="hint">${card.link ? "請求アプリの合計" : "下の請求の合計"}</span>` : ""}</div>${card.link ? "" : billsHTML(card, ym)}</div>`;
  }).join("");
  openPanel(`<div class="p-head"><div class="row"><button class="btn" type="button" id="saleBack">← お客さん</button><div class="sp"></div><button class="btn" type="button" data-close>✕ とじる</button></div>
      <h2>${esc(card.c)} の売上</h2>${fyTabs()}</div>
    <form class="p-body" id="saleBody" novalidate>${cannot()}
      <p class="hint">${card.link ? "請求アプリの金額が<b>自動</b>で入ります。直したい月だけ、数字を打ちかえてください。<b>手入力した月は、請求アプリが変わっても動きません</b>（「自動にもどす」で、また自動になります）。" : card.bills.length ? "請求書や検収通知書の金額（税抜）が<b>自動</b>で入ります。紙の請求書は「請求を1件たす」から入れられます。" : "月ごとに、請求した金額（税抜）を入れてください。「120万」とも打てます。空にすると消えます。"}</p>
      ${card.link || ng ? "" : addHTML(card)}
      <div class="smonths">${rows}</div>
      <p class="err" id="saleErr" role="alert"></p>
      <div class="sfoot"><div><span class="l">合計</span><b class="num" id="saleSum">${yen(v.sale)}<small>円</small></b></div><button class="btn primary big" type="submit" id="saleGo" disabled>保存する</button></div></form>`, p => {
    wireFy(p);
    $("#saleBack").addEventListener("click", () => { S.key = ""; paintSale(); });
    wireBills(p, card);
    const ins = $$("input[data-ym]", p);
    const read = i => { const t = parseYen(i.value), a = i.dataset.auto === "" ? null : Number(i.dataset.auto); return t == null && a != null ? a : t; };
    const check = () => {
      let sum = 0, bad = false, dirty = 0;
      for (const i of ins) {
        const n = read(i), was = i.dataset.was === "" ? null : Number(i.dataset.was), ng = Number.isNaN(n) || n >= 1e10;
        i.classList.toggle("bad", ng); if (ng) bad = true; else sum += n || 0;
        const d = ng || n !== was; i.classList.toggle("dirty", d); if (d) dirty++;
      }
      $("#saleSum").innerHTML = `${yen(sum)}<small>円</small>`;
      $("#saleErr").textContent = bad ? "数字が読めない所があります（赤いわく）。例：1,200,000 か 120万" : "";
      $("#saleGo").disabled = bad || !dirty;
      return !bad && dirty > 0;
    };
    ins.forEach(i => {
      i.addEventListener("input", check);
      i.addEventListener("focus", () => i.select());
      i.addEventListener("blur", () => { const n = read(i); if (n != null && !Number.isNaN(n)) i.value = yen(n); });
    });
    $$("[data-back]", p).forEach(b => b.addEventListener("click", async () => {
      b.disabled = true;
      try { await X.save(b.dataset.back, card, null); toast(`${ymText(b.dataset.back)}を自動にもどしました`); paintSale(true); } catch (err) { $("#saleErr").textContent = X.errorText(err); b.disabled = false; }
    }));
    $("#saleBody").addEventListener("submit", async e => {
      e.preventDefault();
      if (!check()) return;
      const go = $("#saleGo"); go.disabled = true; go.textContent = "保存しています…";
      const jobs = ins.filter(i => i.classList.contains("dirty")).map(i => { const n = read(i), a = i.dataset.auto === "" ? null : Number(i.dataset.auto); return [i.dataset.ym, n === a ? null : n]; });   // 自動と同じ数字なら、手入力は持たない
      try {
        for (const [ym, n] of jobs) await X.save(ym, card, n);
        toast("売上を保存しました");
        if (S) paintSale(true);
      } catch (err) { $("#saleErr").textContent = X.errorText(err); go.disabled = false; go.textContent = "保存する"; }
    });
  });
}
/** ほかの画面で使う：合計のまとめ（いくつかのお客さんの saleMonths を足す） */
export function addUp(vs) {
  const on = vs.filter(v => v.has), sale = on.reduce((a, v) => a + v.sale, 0), cost = on.reduce((a, v) => a + v.cost, 0);
  return { has: on.length > 0, sale, cost, rieki: sale - cost, pct: pctOf(sale - cost, sale), n: on.length };
}
