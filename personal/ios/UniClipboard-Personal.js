// UniClipboard Personal: Scriptable companion for v1 SyncClipboard HTTP.
// Credentials stay in the local Keychain. No clipboard or credentials are logged.
const KEY = "uniclip-personal.peers.v1";
const PORT = 42720;
const MAX_TEXT_BYTES = 1024 * 1024;

function tailnetAddress(ip) {
  if (typeof ip !== "string" || !/^100\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ip)) return false;
  const p = ip.split(".").map(Number);
  return p[1] >= 64 && p[1] <= 127 && p.slice(2).every(n => n >= 0 && n <= 255)
    && p.join(".") === ip;
}
function validPeer(peer) {
  return peer && tailnetAddress(peer.ip) && typeof peer.label === "string"
    && typeof peer.user === "string" && peer.user.length > 0 && !peer.user.includes(":")
    && typeof peer.password === "string" && peer.password.length > 0;
}
function sensitive(text) {
  const trimmed = text.trim();
  return /^\d{4,8}$/.test(trimmed)
    || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)
    || /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,})\b/.test(text)
    || /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/.test(text)
    || /(?:password|passwd|api[_ -]?key|access[_ -]?token|secret|パスワード)\s*[:=]\s*\S+/i.test(text)
    || /(?:otp|verification code|認証コード|確認コード)\s*[:：=]?\s*\d{4,8}/i.test(text);
}
function payload(text, byteLength) {
  if (typeof text !== "string" || !text.trim()) throw Error("送信するテキストがありません");
  if (sensitive(text)) throw Error("機密情報の可能性があるため同期を中止しました");
  if (byteLength > MAX_TEXT_BYTES) throw Error("テキストが1MiBを超えています");
  return {type:"Text", text, hasData:false, size:byteLength};
}
function sameContent(a,b) {
  if (a.type !== b.type) return false;
  if (a.contentId && b.contentId) return a.contentId === b.contentId;
  if (a.hash && b.hash) return a.hash === b.hash;
  return a.type === "Text" && a.text === b.text;
}
// Ordered authenticated results. Never guess which of differing copies is newer.
function pickReceive(results, target) {
  const available = results.filter(r => r.ok && r.doc && (r.doc.hasData || r.doc.text));
  if (target) {
    const chosen = available.find(r => r.peer.label === target);
    if (!chosen) throw Error("指定端末に取得可能なデータがありません");
    return chosen;
  }
  if (!available.length) throw Error("取得可能なデータがありません");
  if (!available.every(r => sameContent(available[0].doc, r.doc))) {
    throw Error("PC間で内容が異なります。ショートカットのtargetでPCを指定してください");
  }
  return available[0];
}
async function request(peer, path, method, body) {
  if (!validPeer(peer)) throw Error("接続設定が不正です");
  const req = new Request("http://" + peer.ip + ":" + PORT + path);
  req.method = method;
  req.timeoutInterval = method === "PUT" ? 15 : 4;
  req.onRedirect = () => null;
  req.headers = {Authorization: "Basic " + Data.fromString(peer.user + ":" + peer.password).toBase64String()};
  if (body !== undefined) {
    req.headers = {...req.headers, "Content-Type":"application/json"};
    req.body = JSON.stringify(body);
  }
  const raw = await req.loadString();
  const status = req.response && req.response.statusCode;
  if (!(status >= 200 && status < 300)) throw Error("HTTP request failed");
  return raw;
}
async function probe(peer) {
  try {
    const doc = JSON.parse(await request(peer, "/SyncClipboard.json", "GET"));
    if (!doc || !["Text","Image","File","Group"].includes(doc.type) || typeof doc.text !== "string") return {peer,ok:false};
    return {peer,ok:true,doc};
  } catch (_) { return {peer,ok:false}; }
}
async function setup() {
  const next = [];
  for (const label of ["PC 1", "PC 2"]) {
    const form = new Alert();
    form.title = label + " の接続設定";
    form.message = "Tailscale IPv4 と、このPCで発行したモバイル接続用の認証情報を入力してください。";
    form.addTextField("100.x.x.x");
    form.addTextField("ユーザー名");
    form.addSecureTextField("パスワード");
    form.addAction("登録");
    form.addCancelAction(next.length ? "ここで終了" : "キャンセル");
    const choice = await form.presentAlert();
    if (choice < 0) break;
    const peer = {label,ip:form.textFieldValue(0).trim(),user:form.textFieldValue(1),password:form.textFieldValue(2)};
    if (!validPeer(peer) || next.some(p => p.ip === peer.ip)) throw Error("重複または無効なTailscaleアドレス・認証情報です");
    next.push(peer);
  }
  if (next.length) Keychain.set(KEY, JSON.stringify(next));
  return {ok:true,configured:next.length};
}
async function run(input) {
  if (!input || input.action === "setup") return setup();
  if (!Keychain.contains(KEY)) throw Error("Scriptableで先に接続設定を実行してください");
  const peers = JSON.parse(Keychain.get(KEY));
  if (!Array.isArray(peers) || !peers.length || !peers.every(validPeer)) throw Error("接続設定をやり直してください");
  if (!["send","receive","status"].includes(input.action)) throw Error("未対応の操作です");
  if (input.target && !peers.some(p => p.label === input.target)) throw Error("指定端末が見つかりません");
  const selected = input.target ? peers.filter(p => p.label === input.target) : peers;
  let body;
  if (input.action === "send") {
    if (typeof input.text !== "string") throw Error("ショートカットからテキストを渡してください");
    body = payload(input.text, Data.fromString(input.text).getBytes().length);
  }
  const results = await Promise.all(selected.map(probe));
  if (input.action === "status") return {ok:true,devices:results.map(r=>({name:r.peer.label,online:r.ok}))};
  if (input.action === "send") {
    const receiver = results.find(r=>r.ok);
    if (!receiver) throw Error("接続可能なPCがありません");
    // Do not retry a PUT after ambiguous failure: the first PC may have accepted it.
    try { await request(receiver.peer,"/SyncClipboard.json","PUT",body); }
    catch (_) { throw Error("送信結果を確認できません。PCを確認してから再実行してください"); }
    return {ok:true,device:receiver.peer.label};
  }
  const chosen = pickReceive(results,input.target);
  if (chosen.doc.type !== "Text" || chosen.doc.hasData) throw Error("この試作版はテキストのみに対応しています");
  if (sensitive(chosen.doc.text)) throw Error("機密情報の可能性があるため受信を中止しました");
  return {ok:true,device:chosen.peer.label,text:chosen.doc.text};
}
async function main() {
  let input = args.shortcutParameter;
  if (typeof input === "string") {
    try { input = JSON.parse(input); } catch (_) { input = {action:input}; }
  }
  try { Script.setShortcutOutput(await run(input)); }
  catch (error) { Script.setShortcutOutput({ok:false,error:error.message || "処理に失敗しました"}); }
  Script.complete();
}
await main();
