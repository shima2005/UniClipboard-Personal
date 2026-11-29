// UniClipboard Personal: Scriptable companion for v1 SyncClipboard HTTP.
// Credentials stay in the local Keychain. No clipboard or credentials are logged.
const KEY = "uniclip-personal.peers.v1";
const PAUSE_KEY = "uniclip-personal.paused.v1";
const PORT = 42720;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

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
function safeName(name) {
  if (typeof name !== "string" || !name.trim() || name.length > 180
      || /[\/\\:<>|?*"\x00-\x1f\x7f]/.test(name) || name === "." || name === ".."
      || /[. ]$/.test(name) || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name))
    throw Error("ファイル名が無効です");
  if (/(?:^\.env(?:\.|$)|\.(?:pem|key|pfx|p12|kdbx)$|^id_(?:rsa|ed25519)(?:\.|$))/i.test(name))
    throw Error("機密ファイルの可能性があるため同期を中止しました");
  return name;
}
function base64Size(value) {
  if (typeof value !== "string" || !value.length || value.length > Math.ceil(MAX_FILE_BYTES / 3) * 4
      || value.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(value)
      || /=/.test(value.slice(0,-2)) || !/^[A-Za-z0-9+/]*={0,2}$/.test(value))
    throw Error("ファイルデータが無効、または10MiBを超えています");
  const bytes = value.length / 4 * 3 - (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0);
  if (bytes <= 0 || bytes > MAX_FILE_BYTES) throw Error("ファイルサイズが上限を超えています");
  return bytes;
}
function filePayload(input) {
  const name = safeName(input.name);
  const size = base64Size(input.base64);
  const type = /\.(?:png|jpe?g|gif|webp|bmp|tiff?|heic|heif)$/i.test(name) ? "Image" : "File";
  const data = Data.fromBase64String(input.base64);
  if (!data) throw Error("ファイルを読み込めません");
  return {meta:{type,text:name,dataName:name,hasData:true,size},data};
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
async function request(peer, path, method, body, binary = false) {
  if (!validPeer(peer)) throw Error("接続設定が不正です");
  const req = new Request("http://" + peer.ip + ":" + PORT + path);
  req.method = method;
  req.timeoutInterval = binary ? 30 : method === "PUT" ? 15 : 4;
  req.onRedirect = () => null;
  req.headers = {Authorization: "Basic " + Data.fromString(peer.user + ":" + peer.password).toBase64String()};
  if (body !== undefined) {
    req.headers = {...req.headers, "Content-Type":binary ? "application/octet-stream" : "application/json"};
    req.body = binary ? body : JSON.stringify(body);
  }
  const raw = binary ? await req.load() : await req.loadString();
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
// Query only the existing PC history. Never persist returned content locally.
async function historyPage(peer, offset) {
  const raw = await request(peer,"/api/personal/history","POST",{offset});
  const page = JSON.parse(raw);
  if (!page || !Array.isArray(page.items) || page.items.length > 50
      || (page.nextOffset !== null && page.nextOffset !== offset + 50))
    throw Error("履歴の応答が不正です");
  return page;
}
async function queryHistory(peers, input) {
  const q = typeof input.query === "string" ? input.query.toLocaleLowerCase() : "";
  const kind = typeof input.kind === "string" ? input.kind.toLowerCase() : "";
  const results = await Promise.all(peers.map(async peer => {
    const rows = [];
    const seen = new Set();
    let offset = 0;
    try {
      // At most 200 entries per PC per invocation; no unbounded scan.
      for (let n = 0; n < 4; n++) {
        const page = await historyPage(peer,offset);
        for (const item of page.items) {
          if (!item || typeof item.entryId !== "string" || seen.has(item.entryId)
              || typeof item.preview !== "string" || typeof item.contentType !== "string"
              || !Number.isSafeInteger(item.activeTimeMs) || typeof item.isFavorited !== "boolean") continue;
          seen.add(item.entryId);
          if (sensitive(item.preview)) continue;
          if (!item.isFavorited && item.activeTimeMs < Date.now()-7*86400000) continue;
          if (input.pinnedOnly && !item.isFavorited) continue;
          if (kind && item.contentType.toLowerCase() !== kind) continue;
          if (q && !item.preview.toLocaleLowerCase().includes(q)) continue;
          rows.push({device:peer.label,entryId:item.entryId,preview:item.preview,
            type:item.contentType,activeTimeMs:item.activeTimeMs,pinned:item.isFavorited,
            sizeBytes:item.sizeBytes,contentId:typeof item.contentId === "string" && /^blake3v1:[0-9a-f]{64}$/.test(item.contentId) ? item.contentId : null});
        }
        if (page.nextOffset === null) return {device:peer.label,ok:true,partial:false,rows};
        offset = page.nextOffset;
      }
      return {device:peer.label,ok:true,partial:true,rows};
    } catch (_) { return {device:peer.label,ok:offset>0,partial:true,rows}; }
  }));
  const rows = results.flatMap(r=>r.rows).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.activeTimeMs-a.activeTimeMs||a.device.localeCompare(b.device));
  const merged = new Map();
  for (const row of rows) {
    // Stable stored identity only. Legacy/missing identities remain separate.
    const key = row.contentId ? JSON.stringify([row.type,row.contentId]) : JSON.stringify([row.device,row.entryId]);
    const existing = merged.get(key);
    const copy = {device:row.device,entryId:row.entryId,pinned:row.pinned};
    if (existing) {
      existing.copies.push(copy);
      existing.pinned = existing.pinned || row.pinned;
      existing.activeTimeMs = Math.max(existing.activeTimeMs,row.activeTimeMs);
    } else {
      merged.set(key,{...row,copies:[copy]});
    }
  }
  const items = [...merged.values()].sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.activeTimeMs-a.activeTimeMs||a.device.localeCompare(b.device));
  return {ok:results.some(r=>r.ok),partial:results.some(r=>r.partial),
    devices:results.map(r=>({name:r.device,available:r.ok,partial:r.partial})),items};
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
  if (input.action === "pause" || input.action === "resume") {
    const paused = input.action === "pause";
    Keychain.set(PAUSE_KEY, paused ? "true" : "false");
    return {ok:true,paused};
  }
  const paused = Keychain.contains(PAUSE_KEY) && Keychain.get(PAUSE_KEY) === "true";
  if (paused) {
    if (input.action === "status") return {ok:true,paused:true,devices:[]};
    return {ok:false,paused:true,error:"同期は一時停止中です"};
  }
  if (!Keychain.contains(KEY)) throw Error("Scriptableで先に接続設定を実行してください");
  const peers = JSON.parse(Keychain.get(KEY));
  if (!Array.isArray(peers) || !peers.length || !peers.every(validPeer)) throw Error("接続設定をやり直してください");
  if (!["send","sendFile","receive","status","history"].includes(input.action)) throw Error("未対応の操作です");
  if (input.target && !peers.some(p => p.label === input.target)) throw Error("指定端末が見つかりません");
  const selected = input.target ? peers.filter(p => p.label === input.target) : peers;
  if (input.action === "history") return queryHistory(selected,input);
  let body;
  if (input.action === "send") {
    if (typeof input.text !== "string") throw Error("ショートカットからテキストを渡してください");
    body = payload(input.text, Data.fromString(input.text).getBytes().length);
  }
  const file = input.action === "sendFile" ? filePayload(input) : null;
  const results = await Promise.all(selected.map(probe));
  if (input.action === "status") return {ok:true,paused:false,devices:results.map(r=>({name:r.peer.label,online:r.ok}))};
  if (input.action === "send" || input.action === "sendFile") {
    const receiver = results.find(r=>r.ok);
    if (!receiver) throw Error("接続可能なPCがありません");
    // Do not retry a PUT after ambiguous failure: the first PC may have accepted it.
    try {
      if (file) {
        await request(receiver.peer,"/file/"+encodeURIComponent(file.meta.dataName),"PUT",file.data,true);
        await request(receiver.peer,"/SyncClipboard.json","PUT",file.meta);
      } else {
        await request(receiver.peer,"/SyncClipboard.json","PUT",body);
      }
    }
    catch (_) { throw Error("送信結果を確認できません。PCを確認してから再実行してください"); }
    return {ok:true,device:receiver.peer.label};
  }
  const available = results.filter(r=>r.ok && r.doc && (r.doc.hasData || r.doc.text));
  if (!input.target && available.length > 1 && !available.every(r=>sameContent(available[0].doc,r.doc))) {
    return {ok:false,code:"choose_target",error:"PC間で内容が異なります。端末を選択してください",
      candidates:available.map(r=>({name:r.peer.label,type:r.doc.type}))};
  }
  const chosen = pickReceive(results,input.target);
  if (chosen.doc.type === "Image" || chosen.doc.type === "File") {
    const name = safeName(chosen.doc.dataName);
    const size = chosen.doc.size;
    if (!chosen.doc.hasData || !Number.isSafeInteger(size) || size <= 0 || size > MAX_FILE_BYTES)
      throw Error("取得できるファイルは10MiBまでです");
    if (!chosen.doc.contentId && !chosen.doc.hash) throw Error("ファイルの識別情報がありません");
    const data = await request(chosen.peer,"/file/"+encodeURIComponent(name),"GET",undefined,true);
    const base64 = data.toBase64String();
    if (base64Size(base64) !== size) throw Error("ファイルサイズが一致しません");
    const current = await probe(chosen.peer);
    if (!current.ok || !sameContent(chosen.doc,current.doc) || current.doc.dataName !== name
        || current.doc.size !== size || (chosen.doc.hash && current.doc.hash !== chosen.doc.hash))
      throw Error("取得中にPCのクリップボードが変わりました。再実行してください");
    return {ok:true,device:chosen.peer.label,type:chosen.doc.type,name,base64};
  }
  if (chosen.doc.type !== "Text" || chosen.doc.hasData) throw Error("この試作版は単一ファイルのみ対応しています");
  if (sensitive(chosen.doc.text)) throw Error("機密情報の可能性があるため受信を中止しました");
  return {ok:true,device:chosen.peer.label,type:"Text",text:chosen.doc.text};
}
async function main() {
  let input = args.shortcutParameter;
  if (typeof input === "string") {
    try { input = JSON.parse(input); } catch (_) { input = {action:input}; }
  }
  try { Script.setShortcutOutput(await run(input)); }
  catch (error) { Script.setShortcutOutput({ok:false,error: error.message && /[\u3000-\u9fff]/.test(error.message) ? error.message : "処理に失敗しました"}); }
  Script.complete();
}
await main();
