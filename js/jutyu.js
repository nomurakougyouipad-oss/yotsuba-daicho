// 請求アプリ（Firebase「yotsuba-jutyu」の Firestore「jobs」＝お客さんへの請求の一覧）を読む ── 読むだけ。ぜったいに書かない（12/28 持ち主）
// - 請求アプリは、台帳・資材便とは別の Firebase（yotsuba-jutyu）。台帳は2つ目のつなぎ口（名前 "jutyu"）を作って、そこに匿名でログインして読む
// - 読む所：jobs（1行＝お客さんへの請求1件）。使う欄：month（締め日の月 YYYY-MM）・ychuban（よつばの注番）・nnames（注番なしの件名）・amount（請求の金額・税抜）・name（工事名）
// - 下の設定はページに入れてよいもの（秘密ではありません。請求アプリのページにも同じものが入っている）。秘密（APIキー sk-ant- …・合言葉）はここに書かない
// - 読めないとき（請求アプリのルールが「読めない」に変わったときなど）は onErr に知らせる。台帳は売上を出さずに、原価だけの画面のまま動く
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import { initializeAuth, signInAnonymously, browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import { getFirestore, collection, onSnapshot } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

const jutyuConfig = {
  apiKey: "AIzaSyDYIyKRwekvBMgB9TvqA6xkZIWLdYv5FIs",
  authDomain: "yotsuba-jutyu.firebaseapp.com",
  projectId: "yotsuba-jutyu",
  storageBucket: "yotsuba-jutyu.firebasestorage.app",
  messagingSenderId: "619223944069",
  appId: "1:619223944069:web:11dcdbd7a2a3cb2dc6d2ec",
};

/** 注番の書き方をそろえる（全角→半角、小文字→大文字、前後の空白をとる。請求アプリの normNo と同じ） */
export const normNo = s => String(s || "").trim().toUpperCase().replace(/[Ａ-Ｚａ-ｚ０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248).toUpperCase());

/** 請求アプリの一覧を見張る。cb(rows)：[{ id, month, ychuban, nnames, amount, name }]。onErr(err)：読めないとき。もどり値＝やめる関数 */
export function watchJutyu(cb, onErr) {
  let off = null, stopped = false;
  try {
    const app = initializeApp(jutyuConfig, "jutyu");
    const auth = initializeAuth(app, { persistence: [browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence] });
    const fs = getFirestore(app);
    signInAnonymously(auth).then(() => {
      if (stopped) return;
      off = onSnapshot(collection(fs, "jobs"), snap => {
        cb(snap.docs.map(d => {
          const v = d.data() || {};
          return {
            id: d.id,
            month: String(v.month || ""),
            ychuban: normNo(v.ychuban),
            nnames: Array.isArray(v.nnames) ? v.nnames.map(x => String(x || "").trim()).filter(Boolean) : [],
            amount: v.amount == null || v.amount === "" ? null : (Number(v.amount) || 0),
            name: String(v.name || ""),
          };
        }));
      }, onErr);
    }).catch(onErr);
  } catch (err) { onErr(err); }
  return () => { stopped = true; if (off) off(); };
}
