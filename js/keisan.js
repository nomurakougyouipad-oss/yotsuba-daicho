// 原価の計算（純粋な計算だけ。画面や Firebase にはさわらない → node でもためせる：node tools/test-keisan.mjs）
// - 労務費＝日報の時間 × 単価（時間の種類ごと）−（遅刻＋早退）× 引く単価（はじめは「平日工場」）
// - 材料費＝資材便の注文の金額。請求書の金額（seikyu）、まだなら納品書の金額（nouhin）。取り消した注文は数えない
// - 人工＝平日・休日の工場・現場の時間 ÷ 8（日報の管理画面と同じ）
// - 日報の管理画面「工事別工数」と同じく、休み（off）の行は数えない

/** 時間の種類 11こ（日報アプリと同じ名前・同じ順） */
export const KINDS = ["平日工場", "平日現場", "工場残業", "現場残業", "休日工場", "休日現場", "移動行き", "移動帰り", "早出", "深夜", "突発"];
/** 人工に数える種類 */
export const WORK_KINDS = ["平日工場", "平日現場", "休日工場", "休日現場"];
/** 会社の区分（見せる順） */
export const GROUPS = ["自社", "常駐協力", "外注協力"];
/** 持ち場の区分（工場＝製作、現場、その他）。11/4 持ち主：労務費を工場（製作）と現場に分けて見たい */
export const PLACES = ["工場", "現場", "その他"];
/** はじめの単価：1工数（8時間）20,000円 → 1時間 2,500円 */
export const DEFAULT_RATE = 2500;
export const DEFAULT_MINUS = "平日工場";

/** 注番の形：英字2文字＋年2けた＋件数3けた */
export const CHUBAN_RE = /^[A-Z]{2}\d{5}$/;

/* ---------- 単価（いつから） ----------
   rates = { "2026-11-01": { kinds: {種類: 円…}, minus: "平日工場" }, … }
   その日の単価＝日付が row.d 以下の中で、いちばん新しいもの。なければはじめの単価 */
export function rateTable(rates) {
  const list = Object.entries(rates || {})
    .filter(([from]) => /^\d{4}-\d{2}-\d{2}$/.test(from))
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([from, v]) => ({ from, kinds: fillKinds(v && v.kinds), minus: (v && v.minus) || DEFAULT_MINUS }));
  return list;
}
export function fillKinds(kinds) {
  const out = {};
  for (const k of KINDS) {
    const v = kinds && Number(kinds[k]);
    out[k] = Number.isFinite(v) && v >= 0 ? v : DEFAULT_RATE;
  }
  return out;
}
const DEFAULT_SET = { from: "", kinds: fillKinds(null), minus: DEFAULT_MINUS };
/** 日付 d（YYYY-MM-DD）のときの単価の組 */
export function rateFor(table, d) {
  let hit = DEFAULT_SET;
  for (const r of table) {
    if (r.from <= String(d || "")) hit = r; else break;
  }
  return hit;
}

/* ---------- 日報の1行 ---------- */
/** 時間の合計 − 遅刻 − 早退（0より下にはしない） */
export const net = r => Math.max(0, KINDS.reduce((a, k) => a + num((r.h || {})[k]), 0) - num(r.late) - num(r.early));
/** 人工 */
export const ninku = r => WORK_KINDS.reduce((a, k) => a + num((r.h || {})[k]), 0) / 8;
/** 労務費（円） */
export function laborOf(r, rs) {
  const h = r.h || {};
  const plus = KINDS.reduce((a, k) => a + num(h[k]) * (rs.kinds[k] || 0), 0);
  const minus = (num(r.late) + num(r.early)) * (rs.kinds[rs.minus] || 0);
  return Math.max(0, Math.round(plus - minus));
}
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** 作業者の会社の区分（日報の管理画面 kubunGroup と同じ）。名簿にいなければ、行の k を見る */
export function groupOf(name, workers, row) {
  const w = workers && workers.get(String(name || "").trim());
  if (w) {
    if (w.kubun === "自社") return "自社";
    if (w.kubun === "外注協力") return "外注協力";
    return "常駐協力";
  }
  const k = row && row.k;
  return k && k !== "自社" ? "常駐協力" : "自社";
}

/** 時間の種類 → 工場・現場（11/5 持ち主：持ち場だけで分けると、現場の日に工場の時間をつけた行が現場に入ってしまう）
 *  工場＝平日工場・工場残業・休日工場、現場＝平日現場・現場残業・休日現場。
 *  どちらでもない種類（移動行き・移動帰り・早出・深夜・突発）は、その行の持ち場（placeOf）で分ける */
export const PLACE_OF_KIND = { 平日工場: "工場", 工場残業: "工場", 休日工場: "工場", 平日現場: "現場", 現場残業: "現場", 休日現場: "現場" };

/** 日報の行の持ち場（kubun）→ 工場・現場・その他（種類で決まらない時間に使う）
 *  「工場」と名のつく所と北吉田（北吉田工場）→ 工場。空・その他・設計・事務所・倉庫番 → その他。のこり（現場・常駐など）→ 現場 */
export function placeOf(r) {
  const k = String((r && r.kubun) || "").trim();
  if (!k || k === "その他" || k === "設計" || k === "事務所" || k.includes("倉庫番")) return "その他";
  if (k.includes("工場") || k.includes("北吉田")) return "工場";
  return "現場";
}

/** 1行の労務費を 工場・現場・その他 に分ける。合計は laborOf(r, rs) と同じになる（遅刻・早退の分は、いちばん大きい所から引く） */
export function laborByPlace(r, rs) {
  const out = Object.fromEntries(PLACES.map(g => [g, 0]));
  const h = r.h || {};
  const fallback = placeOf(r);
  for (const k of KINDS) {
    const v = num(h[k]);
    if (v) out[PLACE_OF_KIND[k] || fallback] += v * (rs.kinds[k] || 0);
  }
  const want = laborOf(r, rs);
  const diff = PLACES.reduce((a, g) => a + out[g], 0) - want;
  if (diff) {
    const big = PLACES.reduce((a, g) => (out[g] > out[a] ? g : a), PLACES[0]);
    out[big] -= diff;
  }
  for (const g of PLACES) out[g] = Math.round(out[g]);
  return out;
}

/* ---------- お客さんに送る表（売り）の時間のまとめ方（11/6 持ち主：お客さんの常用の請求書と同じ分け方） ----------
   ふつう＝平日工場・平日現場（遅刻・早退を引く）、残業＝工場残業・現場残業、深夜、休日＝休日工場・休日現場、移動＝移動行き・帰り、早出、突発 */
export const URI_CATS = [
  ["ふつう", ["平日工場", "平日現場"]], ["残業", ["工場残業", "現場残業"]], ["深夜", ["深夜"]],
  ["休日", ["休日工場", "休日現場"]], ["移動", ["移動行き", "移動帰り"]], ["早出", ["早出"]], ["突発", ["突発"]],
];
export const DEFAULT_URI = { ふつう: 2500, 残業: 3125, 深夜: 3750, 休日: 2500, 移動: 2500, 早出: 2500, 突発: 2500 };
/** 行のならび → { ふつう: 時間, 残業: 時間, … }（ふつうから遅刻・早退を引く。0より下にはしない） */
export function uriHours(rows) {
  const out = Object.fromEntries(URI_CATS.map(([c]) => [c, 0]));
  for (const r of rows) {
    const h = r.h || {};
    for (const [c, kinds] of URI_CATS) for (const k of kinds) out[c] += num(h[k]);
    out["ふつう"] -= num(r.late) + num(r.early);
  }
  if (out["ふつう"] < 0) out["ふつう"] = 0;
  for (const c of Object.keys(out)) out[c] = Math.round(out[c] * 10) / 10;
  return out;
}
/** 売りの金額 = Σ 時間 × その区分の単価 */
export function uriYen(hours, rates) {
  return Math.round(URI_CATS.reduce((a, [c]) => a + (hours[c] || 0) * (Number((rates || {})[c]) || 0), 0));
}

/* ---------- 資材便の注文 ---------- */
/** 材料費（税抜）：請求書の金額、まだなら納品書の金額、どちらもなければ null（金額まだ） */
export const cost = o => (o.seikyu != null ? num(o.seikyu) : o.nouhin != null ? num(o.nouhin) : null);
/** 月に分けるときの日（設定 matDate：ordered＝注文した日・arrived＝届いた日・billed＝請求の日） */
export function orderDate(o, matDate = "ordered") {
  const t = matDate === "billed" ? (o.billedAt || o.arrivedAt || o.orderedAt)
    : matDate === "arrived" ? (o.arrivedAt || o.orderedAt)
    : o.orderedAt;
  return ymd(t);
}
/** ミリ秒 → YYYY-MM-DD（見ているパソコンの日付） */
export function ymd(t) {
  if (!t) return "";
  const d = new Date(Number(t));
  if (Number.isNaN(d.getTime())) return "";
  const p = x => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/* ---------- 工事ごとにまとめる ----------
   rows … 日報の行（off の行はのぞいてから渡す）
   orders … 資材便の注文（取り消しはのぞいてから渡す）
   period … "all" か "YYYY-MM"
   opts … { workers: Map(名前→{kubun,shozoku}), rates: table, matDate } */
export const keyOf = r => (r.no ? String(r.no) : "free:" + String(r.j || ""));
/* ---------- 期間 ----------
   period … "all"（工事の全期間）・"YYYY-MM"（月）・"fy:YYYY"（決算期。YYYY＝その期がおわる年）
   決算月（11/5 持ち主：10月）。期＝前の年の11月〜その年の10月。例 fy:2026 ＝ 2025-11〜2026-10
   決算月は ⚙ 設定（settei.kessanMonth）に入れられるようにしてあるが、ルールに項目を足すまでは 10 のまま */
export const DEFAULT_KESSAN_MONTH = 10;
/** 日付 YYYY-MM… → その期がおわる年（決算月が10なら、11月以降は次の年の期） */
export function fiscalYearOf(d, km = DEFAULT_KESSAN_MONTH) {
  const y = Number(String(d).slice(0, 4)), m = Number(String(d).slice(5, 7));
  if (!y || !m) return 0;
  return m > km ? y + 1 : y;
}
/** 期の名前と、はじめ・おわりの月。fyLabel("fy:2026") → { label:"2026年10月期", from:"2025-11", to:"2026-10" } */
export function fyInfo(period, km = DEFAULT_KESSAN_MONTH) {
  const y = Number(String(period).replace("fy:", ""));
  const p = x => String(x).padStart(2, "0");
  const fromY = km === 12 ? y : y - 1, fromM = km === 12 ? 1 : km + 1;
  return { y, label: `${y}年${km}月期`, from: `${fromY}-${p(fromM)}`, to: `${y}-${p(km)}` };
}
/* ---------- 締め日の月（11/5 持ち主：お客さんへの請求に使う。例 20日締め → 10/21〜11/20 を「11月20日締め」） ----------
   period … "cut:20:2026-11"（締め日 20、2026-11-20 でおわるひと月） */
const pad2 = x => String(x).padStart(2, "0");
/** 日付 → その日が入る締めの月（YYYY-MM）。締め日より後の日は、次の月の締めに入る */
export function cutMonthOf(d, cutDay) {
  const y = Number(String(d).slice(0, 4)), m = Number(String(d).slice(5, 7)), day = Number(String(d).slice(8, 10));
  if (!y || !m || !day) return "";
  if (day <= cutDay) return `${y}-${pad2(m)}`;
  return m === 12 ? `${y + 1}-01` : `${y}-${pad2(m + 1)}`;
}
/** "cut:20:2026-11" → { cutDay, ym, from:"2026-10-21", to:"2026-11-20", label:"10/21〜11/20" } */
export function cutInfo(period) {
  const [, cd, ym] = String(period).split(":");
  const cutDay = Number(cd), y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  const from = `${py}-${pad2(pm)}-${pad2(cutDay + 1)}`, to = `${y}-${pad2(m)}-${pad2(cutDay)}`;
  return { cutDay, ym, from, to, label: `${pm}/${cutDay + 1}〜${m}/${cutDay}` };
}
/** 記録のある締めの月（新しい順）["cut:20:2026-11", …] */
export function cutMonthsOf(rows, orders, matDate, cutDay) {
  const s = new Set();
  for (const r of rows) { const c = cutMonthOf(r.d, cutDay); if (c) s.add(c); }
  for (const o of orders) { const c = cutMonthOf(orderDate(o, matDate), cutDay); if (c) s.add(c); }
  return [...s].sort().reverse().map(c => `cut:${cutDay}:${c}`);
}

export const inPeriod = (d, period, km = DEFAULT_KESSAN_MONTH) => {
  if (period === "all") return true;
  const p = String(period);
  if (p.startsWith("fy:")) return fiscalYearOf(d, km) === Number(p.slice(3));
  if (p.startsWith("cut:")) { const [, cd, ym] = p.split(":"); return cutMonthOf(d, Number(cd)) === ym; }
  return String(d).slice(0, 7) === p;
};

export function jobStats(rows, orders, period, opts) {
  const km = opts.kessanMonth || DEFAULT_KESSAN_MONTH;
  const rs = rows.filter(r => inPeriod(r.d, period, km));
  const os = orders.filter(o => inPeriod(orderDate(o, opts.matDate), period, km));
  const lg = Object.fromEntries(GROUPS.map(g => [g, 0]));
  const lp = Object.fromEntries(PLACES.map(g => [g, 0]));
  let hours = 0, nk = 0;
  for (const r of rs) {
    const yen = laborOf(r, rateFor(opts.rates, r.d));
    lg[groupOf(r.n, opts.workers, r)] += yen;
    const byPlace = laborByPlace(r, rateFor(opts.rates, r.d));
    for (const g of PLACES) lp[g] += byPlace[g];
    hours += net(r);
    nk += ninku(r);
  }
  const labor = GROUPS.reduce((a, g) => a + lg[g], 0);
  const mat = os.reduce((a, o) => a + (cost(o) || 0), 0);
  const last = [...rs.map(r => String(r.d || "")), ...os.map(o => orderDate(o, opts.matDate))].filter(Boolean).sort().pop() || "";
  return {
    rows: rs, ords: os, lg, lp, labor, mat, total: labor + mat, hours, ninku: nk,
    noPrice: os.filter(o => cost(o) == null).length,
    mekki: os.filter(o => o.kind === "mekki").reduce((a, o) => a + (cost(o) || 0), 0),
    last,
  };
}

/** 注番 → お客さん（注番の頭2文字）。固定の注番（/common/kotei、例 MM000）が先 */
export function companyOf(no, kaisha, kotei) {
  if (!no) return { code: "", name: "注番なし" };
  const p = no.slice(0, 2);
  const kk = kotei && kotei[p + no.slice(4)];
  if (kk) return { code: "固定", name: "固定の注番（工場など）" };
  const k = kaisha && kaisha[p];
  return { code: p, name: (k && k.name) || `頭文字 ${p}（会社の表にない）` };
}

/** 固定の注番の割りあてのキー（OT26888 → "固定:OT888"。年がかわっても同じ） */
export const koteiKey = no => (no ? "固定:" + no.slice(0, 2) + no.slice(4) : "");

/** 固定の注番の名前（例 MM26000 → /common/kotei の MM000 の名前）。なければ "" */
export function koteiName(no, kotei) {
  if (!no || !kotei) return "";
  const k = kotei[no.slice(0, 2) + no.slice(4)];
  return k && k.name ? k.name : "";
}

/** 工事の一覧を作る（日報にある・注文がある工事ぜんぶ）
   jobs … Map(注番 → {name, owner, closed, fixed})（日報の master/jobs）
   返り値 [{key, no, name, owner, closed, free, comp, s}] */
/** freeMap … 注番なしの件名 → お客さんの名前（持ち主が「注番なし」の一覧でえらんだもの。11/5）。えらんだ分は、そのお客さんのカードに入る */
export function allJobs({ rows, orders, jobs, period, kaisha, kotei, workers, rates, matDate, kessanMonth, freeMap }) {
  const byKey = new Map();
  for (const r of rows) { const k = keyOf(r); (byKey.get(k) || byKey.set(k, { rows: [], ords: [] }).get(k)).rows.push(r); }
  for (const o of orders) { const k = String(o.chuban || ""); if (!k) continue; (byKey.get(k) || byKey.set(k, { rows: [], ords: [] }).get(k)).ords.push(o); }
  const out = [];
  for (const [key, v] of byKey) {
    const free = key.startsWith("free:");
    const no = free ? "" : key;
    const j = jobs && jobs.get(no);
    const s = jobStats(v.rows, v.ords, period, { workers, rates, matDate, kessanMonth });
    if (!s.rows.length && !s.ords.length) continue;
    const kn = koteiName(no, kotei);
    const name = free ? key.slice(5) : (j && j.name) || kn || (v.ords[0] && v.ords[0].kenmei) || (v.rows[0] && v.rows[0].j) || "（日報の注番にない）";
    let comp = companyOf(no, kaisha, kotei);
    // 注番なしは件名で、固定の注番は「固定:XX000」（年をのぞいた注番）で、持ち主が割りあてたお客さんを引く（11/6）
    const mapKey = free ? name : comp.code === "固定" ? koteiKey(no) : "";
    const mapped = mapKey && freeMap && freeMap[mapKey];
    if (mapped) comp = { code: "map", name: mapped };
    out.push({ key, no, name, owner: (j && j.owner) || "", closed: !!(j && j.closed), free, inNippo: !!j, comp, mapped: mapped || "", mapKey, s });
  }
  return out;
}

/** 合計 */
export function sumOf(list) {
  const t = { labor: 0, mat: 0, noPrice: 0, ninku: 0, hours: 0, lg: Object.fromEntries(GROUPS.map(g => [g, 0])), lp: Object.fromEntries(PLACES.map(g => [g, 0])) };
  for (const x of list) {
    t.labor += x.s.labor; t.mat += x.s.mat; t.noPrice += x.s.noPrice; t.ninku += x.s.ninku; t.hours += x.s.hours;
    for (const g of GROUPS) t.lg[g] += x.s.lg[g];
    for (const g of PLACES) t.lp[g] += x.s.lp[g];
  }
  return t;
}

/* ---------- 請求アプリ（yotsuba-jutyu）の売上（12/28 持ち主：台帳に売上と粗利を出す。請求アプリに入っているお客さんの分だけ） ----------
   rows … 請求アプリの1行 [{ month:"YYYY-MM"（締め日の月。21日〜20日）, ychuban:よつばの注番, nnames:[注番なしの件名…], amount:請求の金額（税抜）, name }]
   台帳の期間（period）は、請求の「締め日の月」で見る：
   - "cut:20:2026-11" → month が 2026-11 の請求（締め日が同じなら、ぴったり同じ区切り）
   - "2026-11"（月）→ month が 2026-11 の請求（10/21〜11/20 の分。月とは少しずれる）
   - "fy:2026" → month がその期に入る請求、"all" → 全部 */
export function jutyuInPeriod(month, period, km = DEFAULT_KESSAN_MONTH) {
  if (period === "all") return true;
  if (!/^\d{4}-\d{2}$/.test(String(month || ""))) return false;
  const p = String(period);
  if (p.startsWith("fy:")) return fiscalYearOf(month + "-01", km) === Number(p.slice(3));
  if (p.startsWith("cut:")) return p.split(":")[2] === month;
  return p === month;
}

/** 期間の中の請求をまとめる → { total:請求の合計, n:件数, noAmt:金額がまだの件数, bills:[{ yen, keys:[工事のキー…] }] }
 *  keys … その請求に結びつく工事（注番 → その注番、注番なしの件名 → "free:件名"）。結びつかない請求は keys が空
 *  from … 日報がはじまった月（YYYY-MM）。それより前の請求は、原価がなくて粗利が大きく出すぎるので入れない（12/28 持ち主）。入れなかった分は oldN 件・oldYen 円 */
export function jutyuSum(rows, period, km = DEFAULT_KESSAN_MONTH, from = "") {
  const out = { total: 0, n: 0, noAmt: 0, bills: [], oldN: 0, oldYen: 0 };
  for (const r of rows || []) {
    if (!jutyuInPeriod(r.month, period, km)) continue;
    const yen = r.amount == null ? 0 : num(r.amount);
    if (from && r.month && r.month < from) { out.oldN++; out.oldYen += yen; continue; }
    if (r.amount == null) out.noAmt++;
    out.total += yen; out.n++;
    const keys = [];
    if (r.ychuban) keys.push(String(r.ychuban));
    for (const nm of r.nnames || []) if (nm) keys.push("free:" + nm);
    out.bills.push({ yen, keys, month: r.month, name: r.name || "" });
  }
  return out;
}

/** 請求を工事に結びつける（list の工事に uri などを書きこむ）
 *  - 請求は、結びつく工事のうち「最初に見つかった工事」（ふつうは注番の工事）に全部のせる：x.uri（請求の合計）・x.uriN（件数）
 *  - 同じ請求に入るほかの工事（注番なしの件名・同じお客さんのカードで番号（注番の3文字目から）が同じ注番）は「相方」：x.uriTwin＝のせた工事のキー
 *    請求アプリは、同じ番号の注番（頭2文字ちがい）の日報をまとめて1つの請求の原価にしているので、台帳も同じにそろえる
 *  - x.uriCost＝その工事と相方の原価の合計、x.rieki＝請求 − uriCost（粗利）
 *  cardOf(x) … その工事が入るお客さんのカードの名前（相方は同じカードの中だけでさがす）
 *  card … 請求アプリのお客さんのカードの名前。請求の注番の工事がこの期間の一覧にないとき、相方はこのカードの中だけでさがす
 *         （番号が同じ注番は、ほかのお客さんにもある。ほかのお客さんの工事に請求をのせないため）
 *  x.uriBills … その工事にのせた請求のならび（くわしい画面で使う）
 *  もどり値 { linkedYen, linkedN, unlinkedYen, unlinkedN }（結びついた請求と、結びつかない請求） */
export function attachUri(list, sum, cardOf = () => "", card = null) {
  const byKey = new Map();
  for (const x of list) { x.uri = 0; x.uriN = 0; x.uriTwin = ""; x.uriKeys = []; x.uriBills = []; x.uriCost = 0; x.rieki = 0; byKey.set(x.key, x); }
  const r = { linkedYen: 0, linkedN: 0, unlinkedYen: 0, unlinkedN: 0 };
  for (const b of sum.bills || []) {
    const ms = [];
    for (const k of b.keys) { const x = byKey.get(k); if (x && !ms.includes(x)) ms.push(x); }
    // 同じ番号の注番（頭2文字ちがい）を、同じカードの中からさがして相方にする
    for (const k of b.keys) {
      if (k.startsWith("free:") || !CHUBAN_RE.test(k)) continue;
      const tail = k.slice(2), me = byKey.get(k), home = me ? cardOf(me) : card;
      if (home == null) continue;
      for (const x of list) if (x.no && x.no !== k && x.no.slice(2) === tail && !ms.includes(x) && cardOf(x) === home) ms.push(x);
    }
    if (!ms.length) { r.unlinkedYen += b.yen; r.unlinkedN++; continue; }
    r.linkedYen += b.yen; r.linkedN++;
    const p = ms[0];
    p.uri += b.yen; p.uriN++; p.uriBills.push(b);
    for (const x of ms.slice(1)) { if (!p.uriKeys.includes(x.key)) p.uriKeys.push(x.key); if (!x.uriTwin) x.uriTwin = p.key; }
  }
  for (const x of list) {
    if (!x.uriN) { continue; }
    x.uriTwin = "";                                                      // 自分の請求がある工事は、相方にはならない
    x.uriKeys = x.uriKeys.filter(k => byKey.get(k) && !byKey.get(k).uriN);   // 相方の原価は、相方に自分の請求がないときだけ足す（二重に数えない）
    x.uriCost = x.s.total + x.uriKeys.reduce((a, k) => a + byKey.get(k).s.total, 0);
    x.rieki = x.uri - x.uriCost;
  }
  return r;
}

/** 粗利に使う原価を、請求と同じ締め月（20日締めなら 21日〜20日）で数えて、請求を工事に結びつける（12/28 持ち主：請求と原価の区切りをそろえる）
 *  jobs … 請求アプリのお客さんのカードの工事ぜんぶ（全期間の一覧。期間で切った一覧だと、締め月のはしの原価がぬける）
 *  keep(ym) … その締め月を数えるか（見ている期間の中・日報がはじまった月から・請求が出ている月まで）
 *  もどり値 { jobs:工事の写し（s.total は締め月で数えた原価。uri・rieki などがつく）, cost:原価の合計（請求がない工事もふくむ）, first, last:原価を数えた締め月, ul:attachUri } */
export function uriJobs(jobs, sum, keep, cutDay, rates, matDate) {
  let total = 0, first = "", last = "";
  const at = d => { const ym = cutMonthOf(d, cutDay); if (!ym || !keep(ym)) return false; if (!first || ym < first) first = ym; if (ym > last) last = ym; return true; };
  const out = jobs.map(x => {
    let c = 0;
    for (const r of x.s.rows) if (at(r.d)) c += laborOf(r, rateFor(rates, r.d));
    for (const o of x.s.ords) if (at(orderDate(o, matDate))) c += cost(o) || 0;
    total += c;
    return { ...x, s: { ...x.s, total: c } };
  });
  const ul = attachUri(out, sum, () => "card", "card"), by = new Map(out.map(x => [x.key, x]));
  for (const x of out) x.uriKeys = x.uriKeys.filter(k => by.get(k).s.total);   // この期間に原価がない相方は、書かない
  return { jobs: out, cost: total, first, last, ul };
}

/** 締め月ごとの 請求・原価（グラフ用。12/28 持ち主：粗利率のグラフ）
 *  items … 工事の一覧（x.s.rows・x.s.ords は見ている期間でしぼってある）、bills … jutyuSum の bills、cutDay … 締め日（請求アプリは 20）
 *  → [{ ym, uri, cost, rieki, pct }]（月の順。pct＝粗利率 %、請求がない月は null） */
export function uriByMonth(items, bills, cutDay, rates, matDate) {
  const m = {};
  const at = ym => (m[ym] = m[ym] || { ym, uri: 0, cost: 0 });
  for (const b of bills || []) if (/^\d{4}-\d{2}$/.test(String(b.month || ""))) at(b.month).uri += b.yen;
  for (const x of items || []) {
    for (const r of x.s.rows) { const ym = cutMonthOf(r.d, cutDay); if (ym) at(ym).cost += laborOf(r, rateFor(rates, r.d)); }
    for (const o of x.s.ords) { const ym = cutMonthOf(orderDate(o, matDate), cutDay); if (ym) at(ym).cost += cost(o) || 0; }
  }
  return Object.values(m).sort((a, b) => a.ym.localeCompare(b.ym))
    .map(v => ({ ...v, rieki: v.uri - v.cost, pct: v.uri ? Math.round((v.uri - v.cost) / v.uri * 100) : null }));
}

/* ---------- 売上（自動＋手入力）と粗利（12/29 持ち主：いちばん上に売上と粗利。手入力もできるように） ----------
   売上の月は「請求の月」。請求アプリのお客さんは20日締め（cutDay=20）、ほかのお客さんはカレンダーの月（cutDay=0）
   auto … 請求アプリの月ごとの合計 {ym: 円}（請求アプリに入っていないお客さんは {}）
   manual … 手入力 {ym: 円}。手入力がある月は、手入力の数字を使う（自動の数字とは足さない。二重に数えないため）
   items … そのお客さんの工事ぜんぶ（全期間）、from … 日報がはじまった月（それより前は原価がないので数えない）
   原価は、売上が入っているいちばん新しい月まで数える。それより後の原価（まだ請求していない分）は mada に出す
   bills … 請求の一覧（/daicho/seikyu の、そのお客さんの分）[{ ym, job }]。job で、引く原価がきまる：
     ""＝まとめての請求 … その月までの、ほかの工事の原価を全部引く（いままでと同じ）
     "注番"（, で2つ以上も可）… その工事の原価だけを、その工事の次の請求の月に入れて引く。おわった工事の、請求のあとの原価は、最後の請求の月に入れる
     "-"＝注番が分からない1回きりの請求 … 原価は引かない
     注番つきの請求があるお客さんで、まだ請求していない工事の原価は mada に出す（引かない）
   → { has, sale, cost, rieki, pct, mada, first, last, nManual, byJob, months:[{ ym, sale(なければ null), auto, manual, cost, rieki, pct }] } */
export const pctOf = (rieki, sale) => (sale ? Math.round(rieki / sale * 100) : null);
export function saleMonths({ auto = {}, manual = {}, items = [], bills = [], period = "all", from = "", cutDay = 0, rates = [], matDate = "ordered", km = DEFAULT_KESSAN_MONTH }) {
  const okYm = ym => /^\d{4}-\d{2}$/.test(ym) && ym >= from;
  const saleOf = ym => (manual[ym] != null ? num(manual[ym]) : auto[ym] != null ? num(auto[ym]) : null);
  const saleYms = [...new Set([...Object.keys(auto), ...Object.keys(manual)])].filter(ym => okYm(ym) && saleOf(ym) != null).sort();
  const lastSale = saleYms[saleYms.length - 1] || "";
  const m = {};
  const at = ym => (m[ym] = m[ym] || { ym, sale: null, auto: auto[ym] != null ? num(auto[ym]) : null, manual: manual[ym] != null ? num(manual[ym]) : null, cost: 0 });
  for (const ym of saleYms) if (jutyuInPeriod(ym, period, km)) at(ym).sale = saleOf(ym);
  const has = Object.keys(m).length > 0;
  let mada = 0;
  // 原価の1行ずつを2つに分けておく（1/2）：used … 売上から引いた分（足すと cost と同じ）／rest … この期間の原価だが、この売上に入っていない分（まだ請求していない・社内の仕事・ほかの月に請求した）
  const used = [], rest = [];
  const byJob = bills.some(b => b.job), inP = ym => jutyuInPeriod(ym, period, km);
  // 注番つきの請求：注番 → 請求の月（古い順）。lastAll … まとめての請求・手入力の、いちばん新しい月
  const jobYms = new Map();
  let lastAll = byJob ? "" : lastSale;
  if (byJob) {
    for (const b of bills) {
      if (!okYm(b.ym) || b.job === "-") continue;
      if (!b.job) { if (b.ym > lastAll) lastAll = b.ym; continue; }
      for (const no of String(b.job).startsWith("free:") ? [b.job] : String(b.job).split(",").map(t => t.trim()).filter(Boolean)) jobYms.set(no, [...new Set([...(jobYms.get(no) || []), b.ym])].sort());
    }
    for (const ym of Object.keys(manual)) if (manual[ym] != null && okYm(ym) && ym > lastAll) lastAll = ym;
  }
  for (const x of items) {
    const yms = jobYms.get(x.no || x.key);   // 注番なしの工事は "free:件名"（12/29）
    const u = { x, rows: [], ords: [] }, z = { x, rows: [], ords: [] };
    const add = (d, yen, k, v) => {
      const ym = cutDay ? cutMonthOf(d, cutDay) : String(d || "").slice(0, 7);
      if (!has) { if (inPeriod(d, period, km)) { z[k].push(v); mada += yen; } return; }   // 売上がまだ無いお客さんは、見ている期間の日づけどおり
      if (!okYm(ym)) { if (inPeriod(d, period, km)) z[k].push(v); return; }
      const b = yms && (yms.find(v => v >= ym) || (x.closed ? yms[yms.length - 1] : ""));
      if (b) { if (inP(b)) { u[k].push(v); if (yen) at(b).cost += yen; } else if (inP(ym)) z[k].push(v); return; }
      if (!inP(ym)) return;
      if (ym > lastAll) { z[k].push(v); mada += yen; } else { u[k].push(v); if (yen) at(ym).cost += yen; }
    };
    for (const r of x.s.rows) add(r.d, laborOf(r, rateFor(rates, r.d)), "rows", r);
    for (const o of x.s.ords) add(orderDate(o, matDate), cost(o) || 0, "ords", o);
    if (u.rows.length || u.ords.length) used.push(u);
    if (z.rows.length || z.ords.length) rest.push(z);
  }
  const months = Object.values(m).sort((a, b) => a.ym.localeCompare(b.ym)).map(v => { const rieki = (v.sale || 0) - v.cost; return { ...v, rieki, pct: pctOf(rieki, v.sale) }; });
  const sale = months.reduce((a, v) => a + (v.sale || 0), 0), c = months.reduce((a, v) => a + v.cost, 0);
  return { has, sale, cost: c, rieki: sale - c, pct: pctOf(sale - c, sale), mada, first: months.length ? months[0].ym : "", last: months.length ? months[months.length - 1].ym : "", lastSale, nManual: months.filter(v => v.manual != null).length, byJob, months, used, rest };
}

/** saleMonths の used・rest（1行ずつの原価）を、画面の箱（労務費・材料費・原価の合計）に出す数字にする（1/2 持ち主「原価が上と下で一致していない」）
 *  parts … [{ x:工事, rows, ords }]。返り値は sumOf と同じ形 ＋ n（工事の数）・total */
export function partSum(parts, opts) {
  const s = jobStats(parts.flatMap(p => p.rows), parts.flatMap(p => p.ords), "all", opts);
  return { labor: s.labor, mat: s.mat, total: s.total, noPrice: s.noPrice, ninku: s.ninku, hours: s.hours, lg: s.lg, lp: s.lp, n: new Set(parts.map(p => p.x.key || p.x.no)).size };
}

/** 売上がまだ入っていない月（入れわすれをふせぐ。12/31）
 *  見るのは、毎月まとめて請求するお客さんだけ（請求アプリのお客さん link と、注番なしの請求が2か月分以上あるお客さん）。1回きりのお客さんは出さない
 *  - 請求アプリのお客さん：締めた月の次の月の1日から、請求書の合計（手入力か、メールの自動）が無い月
 *  - ほか：はじめて請求した月より後で、原価があって売上が無い月（次の月の10日から。検収通知書は5日ごろ来るので）
 *  請求が本当に無い月は、0 と入れると出なくなる
 *  返り値 [{ ym, cost, auto }]（古い順） */
export function madaMonths({ auto = {}, manual = {}, items = [], bills = [], link = false, from = "", today = "", cutDay = 0, rates = [], matDate = "ordered" }) {
  const okYm = ym => /^\d{4}-\d{2}$/.test(ym) && ym >= from;
  const first = link ? from : [...new Set(bills.filter(b => !b.job && okYm(b.ym)).map(b => b.ym))].sort();
  if (!link && first.length < 2) return [];
  const start = link ? from : first[0], cost_ = {};
  const add = (d, yen) => { const ym = cutDay ? cutMonthOf(d, cutDay) : String(d || "").slice(0, 7); if (yen && okYm(ym)) cost_[ym] = (cost_[ym] || 0) + yen; };
  for (const x of items) { for (const r of x.s.rows) add(r.d, laborOf(r, rateFor(rates, r.d))); for (const o of x.s.ords) add(orderDate(o, matDate), cost(o) || 0); }
  const due = ym => { const [y, m] = ym.split("-").map(Number); return `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-${link ? "01" : "10"}`; };
  return Object.keys(cost_).filter(ym => ym >= start && today >= due(ym) && manual[ym] == null && (link || auto[ym] == null)).sort().map(ym => ({ ym, cost: cost_[ym], auto: auto[ym] != null ? num(auto[ym]) : null }));
}

/** 手で打った金額 → 円（整数）。「1,200,000」「１２０万」「120万円」「¥1200000」が読める。空なら null、読めなければ NaN */
export function parseYen(text) {
  let s = String(text ?? "").normalize("NFKC").replace(/[,、\s¥\\円]/g, "");
  if (!s) return null;
  let k = 1;
  if (/億$/.test(s)) { k = 1e8; s = s.slice(0, -1); } else if (/万$/.test(s)) { k = 1e4; s = s.slice(0, -1); }
  return /^\d+(\.\d+)?$/.test(s) ? Math.round(Number(s) * k) : NaN;
}

/** グラフの目もり（きりのよい数）。max をこえるまでの [0, …]。例 28,830,000 → 0・1000万・2000万・3000万 */
export function niceTicks(max) {
  const m = Math.max(1, max), raw = m / 3, pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(x => x * pow).find(x => x >= raw);
  const out = [0];
  while (out[out.length - 1] < m) out.push(out.length * step);
  return out;
}

/** 期の12か月 ["2026-11", …, "2027-10"] */
export function fyMonths(period, km = DEFAULT_KESSAN_MONTH) {
  const [y, m] = fyInfo(period, km).from.split("-").map(Number);
  return Array.from({ length: 12 }, (_, i) => { const n = m - 1 + i; return `${y + Math.floor(n / 12)}-${pad2(n % 12 + 1)}`; });
}

/** 記録のある期（新しい順）["fy:2027","fy:2026"…] */
export function fiscalYearsOf(rows, orders, matDate, km = DEFAULT_KESSAN_MONTH) {
  const s = new Set();
  for (const r of rows) { const y = fiscalYearOf(r.d, km); if (y) s.add(y); }
  for (const o of orders) { const y = fiscalYearOf(orderDate(o, matDate), km); if (y) s.add(y); }
  return [...s].sort((a, b) => b - a).map(y => "fy:" + y);
}

/** 記録のある月（新しい順） */
export function monthsOf(rows, orders, matDate) {
  const s = new Set();
  for (const r of rows) { const m = String(r.d || "").slice(0, 7); if (m) s.add(m); }
  for (const o of orders) { const m = orderDate(o, matDate).slice(0, 7); if (m) s.add(m); }
  return [...s].sort().reverse();
}
