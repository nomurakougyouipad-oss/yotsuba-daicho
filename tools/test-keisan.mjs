// 計算のたしかめ（ブラウザも Firebase もいらない）：node tools/test-keisan.mjs
// 「OK」が並べばよい。「NG」が出たら js/keisan.js を直す
import { KINDS, PLACES, placeOf, laborByPlace, fiscalYearOf, fyInfo, inPeriod, fiscalYearsOf, cutMonthOf, cutInfo, cutMonthsOf, uriHours, uriYen, DEFAULT_URI, koteiKey, rateTable, rateFor, net, ninku, laborOf, groupOf, cost, orderDate, jobStats, allJobs, sumOf, companyOf, monthsOf, jutyuInPeriod, jutyuSum, attachUri, uriByMonth, uriJobs, saleMonths, madaMonths, partSum, parseYen, niceTicks, fyMonths } from "../js/keisan.js";

let bad = 0;
const GROUPS_SUM = o => Object.values(o).reduce((a, v) => a + v, 0);
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? "OK " : "NG ") + name + (ok ? "" : `\n    もらった ${JSON.stringify(got)}\n    ほしい   ${JSON.stringify(want)}`));
  if (!ok) bad++;
};

// 1) はじめの単価：全部 2,500円
const t0 = rateTable(null);
eq("単価の表がからのとき、はじめの単価", rateFor(t0, "2026-11-04").kinds["深夜"], 2500);

// 2) いつから：11/1 から深夜 3,000円。10/31 の行は 2,500円のまま
const t1 = rateTable({ "2026-11-01": { kinds: { 深夜: 3000 } } });
eq("11/1 以降は新しい単価", rateFor(t1, "2026-11-01").kinds["深夜"], 3000);
eq("10/31 は前の単価", rateFor(t1, "2026-10-31").kinds["深夜"], 2500);
eq("書かなかった種類ははじめの単価", rateFor(t1, "2026-11-10").kinds["平日工場"], 2500);

// 3) 1行の計算：平日現場 8h ＋ 現場残業 2h、遅刻 1h
const row = { d: "2026-10-15", n: "見本A", no: "AA26031", h: { 平日現場: 8, 現場残業: 2 }, late: 1, early: 0 };
eq("実働＝8+2−1", net(row), 9);
eq("人工＝8÷8", ninku(row), 1);
eq("労務費＝(8+2)×2500−1×2500", laborOf(row, rateFor(t0, row.d)), 22500);

// 4) 残業だけ単価を変えたとき
const t2 = rateTable({ "2026-01-01": { kinds: { 現場残業: 3125 }, minus: "平日現場" } });
eq("残業 3,125円・遅刻は平日現場の単価で引く", laborOf(row, rateFor(t2, row.d)), 8 * 2500 + 2 * 3125 - 2500);

// 5) 会社の区分
const workers = new Map([["見本A", { kubun: "自社" }], ["見本B", { kubun: "協力" }], ["見本C", { kubun: "外注協力" }]]);
eq("自社", groupOf("見本A", workers), "自社");
eq("古い「協力」は常駐協力", groupOf("見本B", workers), "常駐協力");
eq("外注協力", groupOf("見本C", workers), "外注協力");
eq("名簿にない人は行の k で（k が自社でない→常駐協力）", groupOf("だれか", workers, { k: "協力" }), "常駐協力");
eq("名簿にない人・k なし→自社", groupOf("だれか", workers, {}), "自社");

// 6) 材料費：請求 → なければ納品 → なければ「まだ」
eq("請求があれば請求", cost({ seikyu: 97500, nouhin: 98000 }), 97500);
eq("請求がなければ納品", cost({ nouhin: 98000 }), 98000);
eq("どちらもなければ まだ", cost({}), null);

// 7) 工事ごとのまとめ（取り消しの注文は、渡す前にのぞく決まり）
const rows = [
  row,
  { d: "2026-11-02", n: "見本B", no: "AA26031", h: { 平日工場: 8 }, k: "協力" },
  { d: "2026-11-02", n: "見本C", no: "AA26031", h: { 休日現場: 8, 深夜: 2 } },
  { d: "2026-11-03", n: "見本A", no: "", j: "工場内 片付け", h: { 平日工場: 4 } },
];
const T = (d) => new Date(d + "T10:00:00").getTime();
const orders = [
  { chuban: "AA26031", status: "billed", nouhin: 18400, seikyu: 18400, orderedAt: T("2026-10-12"), billedAt: T("2026-11-20") },
  { chuban: "AA26031", status: "arrived", nouhin: 126500, orderedAt: T("2026-11-03"), kind: "mekki" },
  { chuban: "AA26031", status: "wait", orderedAt: T("2026-11-04") },
];
const opts = { workers, rates: t0, matDate: "ordered" };
const s = jobStats(rows.filter(r => r.no === "AA26031"), orders, "all", opts);
eq("労務費の合計（全期間）", s.labor, 22500 + 20000 + 25000);
eq("区分ごと", s.lg, { 自社: 22500, 常駐協力: 20000, 外注協力: 25000 });
eq("材料費＝18400+126500（まだの注文は0）", s.mat, 144900);
eq("金額まだ 1件", s.noPrice, 1);
eq("めっき 126500", s.mekki, 126500);
eq("人工＝1+1+1", s.ninku, 3);
const s10 = jobStats(rows.filter(r => r.no === "AA26031"), orders, "2026-10", opts);
eq("10月の分：労務費は10/15の行だけ", s10.labor, 22500);
eq("10月の分：材料費は10/12に注文した分だけ（注文した日で分ける）", s10.mat, 18400);
const s11b = jobStats(rows.filter(r => r.no === "AA26031"), orders, "2026-11", { ...opts, matDate: "billed" });
eq("請求の日で分けると、11月に請求の18400も入る", s11b.mat, 18400 + 126500);

// 8) 工事の一覧（注番なし・日報にない注番）
const jobs = new Map([["AA26031", { name: "見本 排水ポンプ", owner: "見本D", closed: false }]]);
const kaisha = { AA: { name: "見本ポンプ保全" } };
const kotei = { BB000: { name: "見本工場" }, CC888: { name: "見本整備" } };
const list = allJobs({ rows, orders: [...orders, { chuban: "BB26000", status: "arrived", nouhin: 5000, orderedAt: T("2026-11-01") }, { chuban: "ZZ26001", kenmei: "注文の件名", status: "wait", orderedAt: T("2026-11-01") }], jobs, period: "all", kaisha, kotei, workers, rates: t0, matDate: "ordered" });
const byKey = Object.fromEntries(list.map(x => [x.key, x]));
eq("工事は4つ", list.length, 4);
eq("日報の件名", byKey["AA26031"].name, "見本 排水ポンプ");
eq("お客さん", byKey["AA26031"].comp, { code: "AA", name: "見本ポンプ保全" });
eq("固定の注番は名前が出る", byKey["BB26000"].name, "見本工場");
eq("固定の注番は「固定」", byKey["BB26000"].comp.code, "固定");
eq("日報にない注番は注文の件名", byKey["ZZ26001"].name, "注文の件名");
eq("会社の表にない頭文字", byKey["ZZ26001"].comp.name, "頭文字 ZZ（会社の表にない）");
eq("注番なしは件名でまとまる", byKey["free:工場内 片付け"].free, true);
eq("合計の労務費", sumOf(list).labor, 67500 + 10000);
eq("月の一覧（新しい順）", monthsOf(rows, orders, "ordered"), ["2026-11", "2026-10"]);
eq("companyOf 固定（CC26888）", companyOf("CC26888", kaisha, kotei).code, "固定");
eq("KINDS は 11こ", KINDS.length, 11);

// 9) 工場・現場・その他（11/5：時間の種類で分け、どちらでもない種類は持ち場で分ける）
eq("工場と名のつく持ち場は工場", placeOf({ kubun: "見本工場" }), "工場");
eq("北吉田は工場", placeOf({ kubun: "北吉田" }), "工場");
eq("現場・常駐は現場", [placeOf({ kubun: "現場" }), placeOf({ kubun: "見本常駐" })], ["現場", "現場"]);
eq("設計・事務所・倉庫番・その他・空はその他", [placeOf({ kubun: "設計" }), placeOf({ kubun: "事務所" }), placeOf({ kubun: "見本倉庫番" }), placeOf({ kubun: "その他" }), placeOf({})], ["その他", "その他", "その他", "その他", "その他"]);
{
  const rs = rateTable(null)[0] || { kinds: Object.fromEntries(KINDS.map(k => [k, 2500])), minus: "平日工場" };
  const r1 = { d: "2026-10-01", kubun: "現場", h: { 平日工場: 8, 工場残業: 2 } };
  eq("持ち場が現場でも、工場の時間は工場に入る", laborByPlace(r1, rs), { 工場: 25000, 現場: 0, その他: 0 });
  const r2 = { d: "2026-10-02", kubun: "現場", h: { 平日現場: 8, 深夜: 2, 移動行き: 1 } };
  eq("深夜・移動は、その行の持ち場（現場）に入る", laborByPlace(r2, rs), { 工場: 0, 現場: 27500, その他: 0 });
  const r3 = { d: "2026-10-03", kubun: "設計", h: { 早出: 1 } };
  eq("持ち場が設計の早出はその他", laborByPlace(r3, rs), { 工場: 0, 現場: 0, その他: 2500 });
  const r4 = { d: "2026-10-04", kubun: "現場", h: { 平日工場: 2, 平日現場: 6 }, late: 1 };
  eq("遅刻は大きいほう（現場）から引く。合計は労務費と同じ", [laborByPlace(r4, rs), PLACES.reduce((a, g) => a + laborByPlace(r4, rs)[g], 0)], [{ 工場: 5000, 現場: 12500, その他: 0 }, 17500]);
  const rows2 = [r1, r2, r3, r4].map((r, i) => ({ ...r, n: "見本A", no: "AA26001" }));
  const s2 = jobStats(rows2, [], "all", { workers: new Map(), rates: rateTable(null), matDate: "ordered" });
  eq("工事の工場・現場・その他", s2.lp, { 工場: 30000, 現場: 40000, その他: 2500 });
  eq("工場＋現場＋その他＝労務費の合計", PLACES.reduce((a, g) => a + s2.lp[g], 0), s2.labor);
}

// 10) 決算期（10月決算：11月〜翌年10月）
eq("2026-10-31 は 2026年10月期", fiscalYearOf("2026-10-31", 10), 2026);
eq("2026-11-01 は 2027年10月期", fiscalYearOf("2026-11-01", 10), 2027);
eq("期のはじめ・おわり", fyInfo("fy:2026", 10), { y: 2026, label: "2026年10月期", from: "2025-11", to: "2026-10" });
eq("12月決算なら 1月〜12月", fyInfo("fy:2026", 12), { y: 2026, label: "2026年12月期", from: "2026-01", to: "2026-12" });
eq("fy の inPeriod", [inPeriod("2026-10-15", "fy:2026", 10), inPeriod("2026-11-02", "fy:2026", 10), inPeriod("2026-11-02", "fy:2027", 10)], [true, false, true]);
eq("記録のある期（新しい順）", fiscalYearsOf([{ d: "2026-08-01" }, { d: "2026-11-02" }], [], "ordered", 10), ["fy:2027", "fy:2026"]);
{
  const rowsF = [{ d: "2026-10-30", n: "見本A", no: "AA26001", h: { 平日工場: 8 } }, { d: "2026-11-02", n: "見本A", no: "AA26001", h: { 平日工場: 8 } }];
  const o = { workers: new Map(), rates: rateTable(null), matDate: "ordered", kessanMonth: 10 };
  eq("前期の分だけ", jobStats(rowsF, [], "fy:2026", o).labor, 20000);
  eq("今期の分だけ", jobStats(rowsF, [], "fy:2027", o).labor, 20000);
  eq("全期間", jobStats(rowsF, [], "all", o).labor, 40000);
}

// 11) 20日締め（前の月の21日〜20日）
eq("11/20 は 11月の締め", cutMonthOf("2026-11-20", 20), "2026-11");
eq("11/21 は 12月の締め", cutMonthOf("2026-11-21", 20), "2026-12");
eq("12/25 は次の年の1月の締め", cutMonthOf("2026-12-25", 20), "2027-01");
eq("締めの月のはじめ・おわり", cutInfo("cut:20:2026-11"), { cutDay: 20, ym: "2026-11", from: "2026-10-21", to: "2026-11-20", label: "10/21〜11/20" });
eq("1月の締めは前の年の12月から", cutInfo("cut:20:2027-01").from, "2026-12-21");
eq("cut の inPeriod", [inPeriod("2026-10-21", "cut:20:2026-11"), inPeriod("2026-10-20", "cut:20:2026-11"), inPeriod("2026-11-20", "cut:20:2026-11"), inPeriod("2026-11-21", "cut:20:2026-11")], [true, false, true, false]);
eq("記録のある締めの月（新しい順）", cutMonthsOf([{ d: "2026-10-05" }, { d: "2026-10-25" }], [], "ordered", 20), ["cut:20:2026-11", "cut:20:2026-10"]);

// 12) お客さんに送る表（売り）：ふつう・残業・深夜…の時間と金額
{
  const rs = [
    { h: { 平日現場: 8, 現場残業: 2 }, late: 1 },
    { h: { 平日工場: 8, 深夜: 2, 移動行き: 1, 早出: 1 } },
    { h: { 休日現場: 8 } },
  ];
  const h = uriHours(rs);
  eq("区分ごとの時間（ふつうは遅刻を引く）", h, { ふつう: 15, 残業: 2, 深夜: 2, 休日: 8, 移動: 1, 早出: 1, 突発: 0 });
  eq("金額＝15×2500＋2×3125＋2×3750＋8×2500＋1×2500＋1×2500", uriYen(h, DEFAULT_URI), 15 * 2500 + 2 * 3125 + 2 * 3750 + 8 * 2500 + 2500 + 2500);
  eq("単価を変えたら変わる", uriYen(h, { ...DEFAULT_URI, 休日: 3125 }), 15 * 2500 + 2 * 3125 + 2 * 3750 + 8 * 3125 + 2500 + 2500);
}

// 13) 固定の注番も「どのお客さんの分？」で割りあてられる（年をのぞいたキー）
eq("固定の注番のキー", koteiKey("OT26888"), "固定:OT888");
{
  const rowsK = [{ d: "2026-10-01", n: "見本A", no: "MM26000", h: { 平日工場: 8 } }, { d: "2026-10-02", n: "見本A", no: "AA26001", h: { 平日工場: 8 } }];
  const base = { rows: rowsK, orders: [], jobs: new Map(), period: "all", kaisha: { AA: { name: "見本の会社A" } }, kotei: { MM000: { name: "見本工場" } }, workers: new Map(), rates: rateTable(null), matDate: "ordered" };
  const l1 = allJobs(base);
  eq("割りあて前は固定", l1.find(x => x.no === "MM26000").comp.code, "固定");
  const l2 = allJobs({ ...base, freeMap: { "固定:MM000": "見本の会社A" } });
  eq("割りあて後はそのお客さん", l2.find(x => x.no === "MM26000").comp, { code: "map", name: "見本の会社A" });
  eq("次の年の注番（MM27000）も同じ割りあて", allJobs({ ...base, rows: [{ d: "2027-01-05", n: "見本A", no: "MM27000", h: { 平日工場: 8 } }], freeMap: { "固定:MM000": "見本の会社A" } })[0].comp.name, "見本の会社A");
}

// 14) 請求アプリの売上（12/28）：期間は締め日の月で見る
eq("全期間はぜんぶ", jutyuInPeriod("2026-11", "all"), true);
eq("締めの月はぴったり", jutyuInPeriod("2026-11", "cut:20:2026-11"), true);
eq("ちがう締めの月は入らない", jutyuInPeriod("2026-10", "cut:20:2026-11"), false);
eq("月は締めの月で見る", jutyuInPeriod("2026-11", "2026-11"), true);
eq("期（10月決算）：2026-11 は fy:2027", jutyuInPeriod("2026-11", "fy:2027", 10), true);
eq("期（10月決算）：2026-10 は fy:2026", jutyuInPeriod("2026-10", "fy:2027", 10), false);
eq("月がこわれていたら入らない", jutyuInPeriod("", "2026-11"), false);
{
  // 請求：AA26012（注番あり）・注番なし「見本の修理」・AA26030（金額まだ）・結びつかない請求
  const bills = [
    { month: "2026-11", ychuban: "AA26012", nnames: [], amount: 300000, name: "見本の架台" },
    { month: "2026-11", ychuban: "", nnames: ["見本の修理"], amount: 50000, name: "見本の修理" },
    { month: "2026-11", ychuban: "AA26030", nnames: [], amount: null, name: "金額まだ" },
    { month: "2026-11", ychuban: "", nnames: [], amount: 80000, name: "注番のない請求" },
    { month: "2026-10", ychuban: "AA26012", nnames: [], amount: 10000, name: "先月の分" },
  ];
  const su = jutyuSum(bills, "cut:20:2026-11");
  eq("11月20日締めの請求：4件・合計 430,000・金額まだ 1件", [su.n, su.total, su.noAmt], [4, 430000, 1]);
  eq("請求のキー（注番と、注番なしの件名）", su.bills.map(b => b.keys), [["AA26012"], ["free:見本の修理"], ["AA26030"], []]);
  eq("全期間なら5件", jutyuSum(bills, "all").n, 5);
  // 工事：AA26012（原価 100,000）・AB26012（同じ番号・頭2文字ちがい・同じカード。原価 20,000）・注番なし「見本の修理」（原価 60,000）・AA26030（原価 5,000）
  const mk = (key, no, total) => ({ key, no, name: key.startsWith("free:") ? key.slice(5) : key, s: { total } });
  const list = [mk("AA26012", "AA26012", 100000), mk("AB26012", "AB26012", 20000), mk("free:見本の修理", "", 60000), mk("AA26030", "AA26030", 5000), mk("CC26001", "CC26001", 1000)];
  const r = attachUri(list, su, x => (x.no.startsWith("CC") ? "別のお客さん" : "見本のお客さん"));
  eq("結びついた請求 3件 350,000・結びつかない 1件 80,000", r, { linkedYen: 350000, linkedN: 3, unlinkedYen: 80000, unlinkedN: 1 });
  eq("AA26012 に請求 300,000。相方 AB26012 の原価もふくめて粗利 180,000", [list[0].uri, list[0].uriKeys, list[0].uriCost, list[0].rieki], [300000, ["AB26012"], 120000, 180000]);
  eq("AB26012 は相方（請求は AA26012 と一緒）", [list[1].uriN, list[1].uriTwin], [0, "AA26012"]);
  eq("注番なしは件名で結びつく。粗利 −10,000", [list[2].uri, list[2].rieki], [50000, -10000]);
  eq("金額まだの請求は 0円で結びつく（件数は数える）", [list[3].uri, list[3].uriN], [0, 1]);
  eq("関係ない工事には何もつかない", [list[4].uri, list[4].uriN, list[4].uriTwin], [0, 0, ""]);
  // 相方が別のカードなら結びつけない
  const list2 = [mk("AA26012", "AA26012", 100000), mk("AB26012", "AB26012", 20000)];
  attachUri(list2, su, x => x.no);
  eq("別のカードの同じ番号は相方にしない", [list2[0].uriKeys, list2[1].uriTwin], [[], ""]);
  // 相方にも自分の請求があるときは、原価を二重に数えない
  const su2 = jutyuSum([{ month: "2026-11", ychuban: "AA26012", nnames: [], amount: 100 }, { month: "2026-11", ychuban: "AB26012", nnames: [], amount: 200 }], "all");
  const list3 = [mk("AA26012", "AA26012", 10), mk("AB26012", "AB26012", 20)];
  attachUri(list3, su2, () => "同じ");
  eq("どちらにも請求があれば、それぞれ自分の原価だけ", [list3[0].rieki, list3[1].rieki, list3[0].uriKeys, list3[1].uriTwin], [90, 180, [], ""]);
  eq("くわしい画面に出す請求も、それぞれ自分の分だけ", list3.map(x => x.uriBills.map(b => b.yen)), [[100], [200]]);
  // 日報がはじまる前の請求は入れない
  const su6 = jutyuSum(bills, "all", 10, "2026-11");
  eq("日報がはじまる前の請求（10月の 10,000円）は入れず、件数と金額だけ出す", [su6.n, su6.total, su6.oldN, su6.oldYen], [4, 430000, 1, 10000]);
  eq("はじまった月の請求は入れる", jutyuSum(bills, "all", 10, "2026-10").n, 5);
  eq("期間の外の古い請求は、件数にも入れない", jutyuSum(bills, "cut:20:2026-11", 10, "2026-11").oldN, 0);
  // 請求の注番の工事が、この期間の一覧にないとき：番号が同じでも、ほかのお客さんの工事にはのせない
  const su4 = jutyuSum([{ month: "2026-11", ychuban: "AA26031", nnames: [], amount: 500 }], "all");
  const card4 = x => (x.no.startsWith("CC") ? "別のお客さん" : "見本のお客さん");
  const list4 = [mk("CC26031", "CC26031", 10)];
  eq("ほかのお客さんの同じ番号には、のせない", [attachUri(list4, su4, card4, "見本のお客さん").unlinkedN, list4[0].uriN], [1, 0]);
  const list5 = [mk("CC26031", "CC26031", 10), mk("AB26031", "AB26031", 20)];
  attachUri(list5, su4, card4, "見本のお客さん");
  eq("同じお客さんのカードの同じ番号には、のせる", list5.map(x => x.uriN), [0, 1]);
  eq("どのカードか分からなければ、同じ番号でもつながない", attachUri([mk("CC26031", "CC26031", 10)], su4, card4).linkedN, 0);
}

// 15) 締め月ごとの請求・原価（粗利率のグラフ用。12/28）
{
  const t = rateTable(null);
  const items = [
    { s: { rows: [{ d: "2026-10-25", h: { 平日工場: 8 } }, { d: "2026-11-20", h: { 平日工場: 4 } }, { d: "2026-11-21", h: { 平日工場: 2 } }], ords: [{ orderedAt: Date.parse("2026-11-05"), seikyu: 10000 }] } },
    { s: { rows: [], ords: [{ orderedAt: Date.parse("2026-12-01"), nouhin: 3000 }] } },
  ];
  const bills = [{ month: "2026-11", yen: 100000 }, { month: "2026-12", yen: 2000 }, { month: "", yen: 999 }];
  const m = uriByMonth(items, bills, 20, t, "ordered");
  eq("月の順にならぶ（10/25・11/20 は 11月、11/21 は 12月）", m.map(x => x.ym), ["2026-11", "2026-12"]);
  eq("11月：請求 100,000・原価 (8+4)×2500＋10,000", [m[0].uri, m[0].cost, m[0].rieki, m[0].pct], [100000, 40000, 60000, 60]);
  eq("12月：請求 2,000・原価 2×2500＋3,000 → 赤字", [m[1].uri, m[1].cost, m[1].pct], [2000, 8000, -300]);
  eq("請求がない月は粗利率 null", uriByMonth([{ s: { rows: [{ d: "2026-09-01", h: { 平日工場: 1 } }], ords: [] } }], [], 20, t, "ordered")[0].pct, null);
  // 16) 粗利の原価を、請求と同じ 21日〜20日 で数える（12/28）
  const mk2 = (key, rows, ords = []) => ({ key, no: key, name: key, s: { total: 999999, rows, ords } });
  const h = n => ({ 平日工場: n });
  const jobs = [
    mk2("AA26012", [{ d: "2026-10-20", h: h(1) }, { d: "2026-10-21", h: h(8) }, { d: "2026-11-20", h: h(4) }, { d: "2026-12-21", h: h(100) }], [{ orderedAt: Date.parse("2026-10-25"), seikyu: 10000 }]),
    mk2("AB26012", [{ d: "2026-11-01", h: h(2) }]), mk2("AA26099", [{ d: "2026-11-10", h: h(4) }]), mk2("AB26099", [{ d: "2026-09-01", h: h(8) }]),
  ];
  const su = jutyuSum([{ month: "2026-11", ychuban: "AA26012", nnames: [], amount: 100000 }, { month: "2026-11", ychuban: "AA26099", nnames: [], amount: 5000 }], "fy:2027", 10);
  const v = uriJobs(jobs, su, ym => ym >= "2026-11" && ym <= "2026-12", 20, t, "ordered");
  eq("10/21 からの原価が入る。10/20 と、まだ請求がない 12/21 からは入らない", v.jobs[0].s.total, 12 * 2500 + 10000);
  eq("相方の原価も足して粗利", [v.jobs[0].uriCost, v.jobs[0].rieki, v.jobs[0].uriKeys], [45000, 55000, ["AB26012"]]);
  eq("カードの原価の合計は、工事の原価を1回ずつ", v.cost, 40000 + 5000 + 10000 + 0);
  eq("原価を数えた締め月", [v.first, v.last], ["2026-11", "2026-11"]);
  eq("この期間に原価がない相方は、書かない", v.jobs[2].uriKeys, []);
  eq("もとの工事の原価（1日〜月末）は変えない", jobs[0].s.total, 999999);
}

// 17) 売上（自動＋手入力）と粗利（12/29）
{
  const R = (d, h) => ({ d, n: "見本A", no: "AA26001", h: { 平日工場: h } }), t = rateTable(null);
  const items = [{ key: "AA26001", no: "AA26001", s: { rows: [R("2026-10-25", 8), R("2026-11-15", 8), R("2026-11-25", 4), R("2026-12-25", 2)], ords: [{ orderedAt: new Date(2026, 11, 5).getTime(), nouhin: 3000 }] } }];
  const base = { items, period: "fy:2027", from: "2026-10", cutDay: 20, rates: t, matDate: "ordered", km: 10 };
  const a = saleMonths({ ...base, auto: { "2026-09": 999999, "2026-10": 5, "2026-11": 100000, "2026-12": 50000 } });
  eq("自動だけ：11月・12月（日報の前と、前の期は入れない）", a.months.map(m => [m.ym, m.sale, m.cost]), [["2026-11", 100000, 40000], ["2026-12", 50000, 13000]]);
  eq("合計・粗利・粗利率", [a.sale, a.cost, a.rieki, a.pct], [150000, 53000, 97000, 65]);
  eq("売上がまだの新しい分の原価（12/25 の2時間）は mada", a.mada, 5000);
  const jobs = items.map(x => ({ ...x, comp: {}, free: false })), uj = uriJobs(jobs, jutyuSum([], "fy:2027", 10), ym => ym >= "2026-10" && ym <= "2026-12" && jutyuInPeriod(ym, "fy:2027", 10), 20, t, "ordered");
  eq("工事ごとの原価の合計と同じ", uj.cost, a.cost);
  const b = saleMonths({ ...base, auto: { "2026-11": 100000, "2026-12": 50000 }, manual: { "2026-12": 80000 } });
  eq("手入力がある月は手入力を使う（足さない）", [b.sale, b.nManual, b.months[1].auto, b.months[1].manual], [180000, 1, 50000, 80000]);
  const c = saleMonths({ ...base, manual: { "2027-01": 10000 } });
  eq("手入力を先の月に入れると、そこまでの原価を数える", [c.sale, c.cost, c.mada, c.pct], [10000, 58000, 0, -480]);
  const d = saleMonths({ ...base, cutDay: 0, manual: { "2026-12": 20000 } });
  eq("カレンダーの月で数える（ほかのお客さん）", d.months.map(m => [m.ym, m.sale, m.cost]), [["2026-11", null, 30000], ["2026-12", 20000, 8000]]);
  const e = saleMonths({ ...base });
  eq("売上がなければ has は false・原価は mada だけ（見ている期間の日づけどおり。10/25 は前の期なので入らない）", [e.has, e.sale, e.cost, e.mada], [false, 0, 0, 38000]);
  eq("0円の手入力も「入っている」", saleMonths({ ...base, auto: { "2026-11": 100 }, manual: { "2026-11": 0 } }).sale, 0);
}
// 18) 請求の一覧（注番つきの請求は、その工事の原価だけを引く。12/29）
{
  const R = (d, h) => ({ d, n: "見本A", h: { 平日工場: h } }), t = rateTable(null);
  const J = (no, rows, closed, ords = []) => ({ key: no, no, closed, s: { rows, ords } });
  const items = [
    J("AA26001", [R("2026-09-10", 8), R("2026-10-05", 4)], true),                          // おわった。請求は9月 → 10月の残りの原価も9月に
    J("AA26002", [R("2026-10-10", 8), R("2026-12-10", 2)], false, [{ orderedAt: new Date(2026, 9, 5).getTime(), nouhin: 1000 }]),   // 請求は11月 → 10月の原価は11月に。12月の分はまだ
    J("AA26003", [R("2026-10-10", 40)], false),                                             // まだ請求していない
  ];
  const base = { items, period: "all", from: "2026-08", rates: t, matDate: "ordered", km: 10 };
  const auto = { "2026-09": 50000, "2026-11": 80000 }, bills = [{ ym: "2026-09", job: "AA26001" }, { ym: "2026-11", job: "AA26002" }];
  const a = saleMonths({ ...base, auto, bills });
  eq("注番つき：請求した工事の原価だけを、その請求の月に", a.months.map(m => [m.ym, m.sale, m.cost]), [["2026-09", 50000, 30000], ["2026-11", 80000, 21000]]);
  eq("まだ請求していない工事の原価は mada", [a.mada, a.byJob], [40 * 2500 + 2 * 2500, true]);
  const b = saleMonths({ ...base, auto, bills, period: "fy:2027" });
  eq("今期だけ見ても、11月の請求の原価（10月の分）が入る", [b.sale, b.cost, b.mada], [80000, 21000, 5000]);
  const c = saleMonths({ ...base, auto: { "2026-11": 80000 }, bills: [{ ym: "2026-11", job: "-" }] });
  eq("注番が分からない1回きりの請求は、原価を引かない", [c.sale, c.cost, c.mada], [80000, 0, 157000 - 1000 + 0]);
  const d = saleMonths({ ...base, auto, bills: bills.map(x => ({ ...x, job: "" })) }), e = saleMonths({ ...base, auto });
  eq("まとめての請求は、いままでの数え方と同じ", [d.months, d.mada, d.byJob], [e.months, e.mada, false]);
  const f = saleMonths({ ...base, auto: { ...auto, "2026-10": 7 }, bills: [...bills, { ym: "2026-10", job: "" }] });
  eq("まとめてと注番つきがまじると、まとめての月までは残りの工事も引く", f.months.map(m => [m.ym, m.cost]), [["2026-09", 30000], ["2026-10", 100000], ["2026-11", 21000]]);
  const g = saleMonths({ ...base, auto: { "2026-11": 10 }, bills: [{ ym: "2026-11", job: "AA26001,AA26002" }] });
  eq("1枚の請求に工事が2つ", [g.cost, g.mada], [30000 + 21000, 105000]);
  const fr = { key: "free:かたづけ,そうじ", no: "", closed: false, s: J("", [R("2026-11-10", 4)], false).s };
  const h = saleMonths({ ...base, items: [...items, fr], auto: { "2026-11": 30000 }, bills: [{ ym: "2026-11", job: "free:かたづけ,そうじ" }] });
  eq("注番なしの工事（件名）につけた請求は、その工事の原価だけ引く", [h.cost, h.rieki], [10000, 20000]);
  eq("日報の前の月の請求は数えない", saleMonths({ ...base, auto: { "2026-07": 5 }, bills: [{ ym: "2026-07", job: "AA26001" }] }).has, false);
}
// 帯の原価と、下の箱（労務費・材料費・原価の合計）が、いつも同じ（1/2）
{
  const R = (d, n = 8) => ({ d, h: { 平日工場: n } }), J = (no, rows, ords = [], closed = false) => ({ no, key: no, closed, s: { rows, ords } }), O = (d, yen) => ({ orderedAt: Date.parse(d), ...(yen == null ? {} : { seikyu: yen }) });
  const items = [J("AA26001", [R("2026-10-25"), R("2026-11-05"), R("2026-12-25")], [O("2026-11-06", 30000), O("2026-11-07")]), J("AA26002", [R("2026-11-10", 4)], [O("2026-12-22", 7000), O("2026-12-23")], true), J("AA26003", [R("2026-12-05")])];
  const o = { workers: new Map(), rates: rateTable(null), matDate: "ordered", kessanMonth: 10 }, base = { items, rates: o.rates, from: "2026-08" }, ng = [];
  for (const period of ["all", "fy:2027", "fy:2026", "2026-11", "2026-12", "cut:20:2026-12"]) for (const cutDay of [0, 20]) for (const [nm, x] of Object.entries({ "売上なし": {}, "まとめて": { auto: { "2026-11": 500000 } }, "手入力": { manual: { "2026-11": 400000, "2026-12": 0 } }, "注番つき": { auto: { "2026-11": 90000, "2026-12": 50000 }, bills: [{ ym: "2026-11", job: "AA26001" }, { ym: "2026-12", job: "AA26002" }] } })) {
    const v = saleMonths({ ...base, ...x, period, cutDay }), u = partSum(v.used, o), z = partSum(v.rest, o);
    if (u.labor + u.mat !== v.cost || (nm === "注番つき" && period !== "all" ? z.labor + z.mat < v.mada : z.labor + z.mat !== v.mada) || u.labor !== GROUPS_SUM(u.lg) || u.labor !== GROUPS_SUM(u.lp)) ng.push([period, cutDay, nm, v.cost, u.total, v.mada, z.total]);
  }
  eq("帯の原価＝労務費＋材料費（売上から引いた分）、のこり＝この売上に入っていない分", ng, []);
  const sl = { auto: { "2026-11": 1, "2026-12": 50000 }, bills: [{ ym: "2026-11", job: "AA26009" }, { ym: "2026-12", job: "AA26003" }], items: [J("AA26003", [R("2026-11-05")])] }, v11 = saleMonths({ ...base, ...sl, period: "2026-11" }), v12 = saleMonths({ ...base, ...sl, period: "2026-12" });
  eq("11月にかかって12月に請求：11月は入っていない分、12月は売上の分", [partSum(v11.used, o).total, partSum(v11.rest, o).total, partSum(v12.used, o).total, partSum(v12.rest, o).total], [0, 20000, 20000, 0]);
  const v = saleMonths({ ...base, auto: { "2026-11": 500000 }, period: "all" }), u = partSum(v.used, o), z = partSum(v.rest, o);
  eq("全期間：2つを足すと、かかった原価ぜんぶ・工事の数・金額まだの注文", [u.total + z.total, u.n, z.n, u.noPrice, z.noPrice], [(8 * 4 + 4) * 2500 + 37000, 2, 3, 1, 1]);
}
// 売上がまだの月（入れわすれをふせぐ。12/31）
{
  const it = ds => [{ no: "AA26001", key: "AA26001", closed: false, s: { rows: ds.map(d => ({ d, h: { 平日工場: 8 } })), ords: [] } }];
  const base = { from: "2026-08", rates: rateTable(null), items: it(["2026-08-05", "2026-09-05", "2026-10-05", "2026-11-05", "2026-12-05"]) };
  const B = (...yms) => yms.map(ym => ({ ym, job: "" })), A = (...yms) => Object.fromEntries(yms.map(ym => [ym, 100])), yms = o => madaMonths({ ...base, ...o }).map(m => m.ym);
  const reg = { bills: B("2026-09", "2026-10"), auto: A("2026-09", "2026-10") };
  eq("毎月のお客さん：11月が無い（12/10から出る）", [yms({ ...reg, today: "2026-12-09" }), yms({ ...reg, today: "2026-12-10" }), yms({ ...reg, today: "2027-01-10" })], [[], ["2026-11"], ["2026-11", "2026-12"]]);
  eq("0 と入れた月は出ない", yms({ ...reg, manual: { "2026-11": 0 }, today: "2026-12-31" }), []);
  eq("1回きり・注番つきのお客さんは出さない", [yms({ bills: B("2026-09"), auto: A("2026-09"), today: "2026-12-31" }), yms({ bills: [{ ym: "2026-09", job: "AA26001" }, { ym: "2026-10", job: "AA26001" }], today: "2026-12-31" })], [[], []]);
  eq("原価がない月は出ない", yms({ ...reg, items: it(["2026-09-05"]), today: "2026-12-31" }), []);
  const lk = { link: true, cutDay: 20, auto: A("2026-08", "2026-09", "2026-10", "2026-11", "2026-12") };
  eq("請求アプリのお客さん：請求書の合計が無い月（次の月の1日から）", [yms({ ...lk, manual: A("2026-08", "2026-09", "2026-11"), today: "2026-12-31" }), yms({ ...lk, manual: A("2026-08", "2026-09", "2026-10", "2026-11"), today: "2027-01-01" })], [["2026-10"], ["2026-12"]]);
  eq("請求アプリのお客さんも、0 と入れた月は出ない", yms({ ...lk, manual: { ...A("2026-08", "2026-09", "2026-11"), "2026-10": 0 }, today: "2026-12-31" }), []);
  eq("まだの月の原価と、請求アプリの数字", madaMonths({ ...base, ...lk, manual: A("2026-08", "2026-09", "2026-11"), today: "2026-12-31" }), [{ ym: "2026-10", cost: 20000, auto: 100 }]);
}
eq("金額の読み方", ["1,200,000", "１２０万円", "¥5000", "1.5億", "", "  ", "あ", "12-3"].map(parseYen), [1200000, 1200000, 5000, 150000000, null, null, NaN, NaN]);
eq("目もりはきりのよい数", niceTicks(28830000), [0, 10000000, 20000000, 30000000]);
eq("期の12か月", [fyMonths("fy:2027", 10)[0], fyMonths("fy:2027", 10)[2], fyMonths("fy:2027", 10)[11], fyMonths("fy:2027", 12)[0]], ["2026-11", "2027-01", "2027-10", "2027-01"]);

console.log(bad ? `\nNG が ${bad} こあります` : "\nぜんぶ OK");
process.exit(bad ? 1 : 0);
