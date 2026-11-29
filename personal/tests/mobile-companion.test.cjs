// Synthetic harness: no real networking, clipboard, or secrets.
async function runTests(source) {
  const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
  const peers = [{label:"PC 1",ip:"100.64.0.1",user:"test1",password:"dummy1"},
                 {label:"PC 2",ip:"100.64.0.2",user:"test2",password:"dummy2"}];
  const data = base64 => ({toBase64String:()=>base64});
  const Data = {
    fromString: s=>({getBytes:()=>Array.from(encodeURIComponent(s).replace(/%[0-9A-F]{2}/g,"_")),toBase64String:()=>"synthetic"}),
    fromBase64String: data
  };
  const text = {type:"Text",text:"sample",hasData:false};
  const file = {type:"File",text:"test.pdf",dataName:"test.pdf",hasData:true,size:3,contentId:"fixture-a",hash:"fixture-hash"};
  const image = {...file,type:"Image",dataName:"test.png",text:"test.png"};
  async function simulate(input,states,opts={}) {
    const calls=[],puts=[];
    let output,reads=[0,0];
    class Request {
      constructor(url){this.url=url}
      async loadString(){return this.perform(false)}
      async load(){return this.perform(true)}
      async perform(binary){
        const i = this.url.includes("100.64.0.1") ? 0 : 1;
        const path = this.url.split(":42720")[1];
        calls.push({i,method:this.method,path,binary,redirectBlocked:this.onRedirect()===null});
        if (states[i] === null) throw Error("offline");
        this.response={statusCode:200};
        if (this.method === "PUT") {
          puts.push({i,path,body:binary?this.body.toBase64String():JSON.parse(this.body)});
          if (opts.failPath===path) throw Error("timeout");
          return binary?data(""):"";
        }
        if (path === "/api/personal/history") {
          const offset = JSON.parse(this.body).offset;
          const page = opts.history?.[i]?.[offset];
          if (!page) throw Error("unavailable history");
          return JSON.stringify(page);
        }
        if (binary) return data(opts.download || "YWJj");
        const n = reads[i]++;
        return JSON.stringify(n>0 && opts.changed ? opts.changed : states[i]);
      }
    }
    const storage = {"uniclip-personal.peers.v1":JSON.stringify(peers)};
    if (opts.paused) storage["uniclip-personal.paused.v1"]="true";
    const Keychain={contains:k=>Object.hasOwn(storage,k),get:k=>storage[k],set:(k,v)=>{storage[k]=v}};
    const Script={setShortcutOutput:x=>output=x,complete:()=>{}};
    await new AsyncFunction("args","Data","Request","Keychain","Script",source)({shortcutParameter:input},Data,Request,Keychain,Script);
    return {output,calls,puts,storage};
  }
  const result=[];
  async function check(name, input, states, predicate, options) {
    try { result.push({name,passed:Boolean(predicate(await simulate(input,states,options)))}); }
    catch (_) { result.push({name,passed:false}); }
  }
  const sendFile={action:"sendFile",name:"test.pdf",base64:"YWJj"};
  await check("text send fallback",{action:"send",text:"hello"},[null,text],r=>r.output.ok&&r.puts.length===1&&r.puts[0].i===1);
  await check("text receive fallback",{action:"receive"},[null,text],r=>r.output.ok&&r.output.text==="sample");
  await check("different clips require target",{action:"receive"},[text,{...text,text:"other"}],r=>!r.output.ok&&r.output.code==="choose_target"&&r.output.candidates.map(c=>c.name).join(",")==="PC 1,PC 2"&&!JSON.stringify(r.output).includes("sample"));
  await check("explicit target",{action:"receive",target:"PC 2"},[text,{...text,text:"other"}],r=>r.output.text==="other"&&r.calls.length===1);
  await check("OTP blocked before network",{action:"send",text:"123456"},[text,text],r=>!r.output.ok&&!r.calls.length);
  await check("ambiguous text write not repeated",{action:"send",text:"hello"},[text,text],r=>!r.output.ok&&r.puts.length===1,{failPath:"/SyncClipboard.json"});
  await check("offline error",{action:"receive"},[null,null],r=>!r.output.ok);
  await check("binary upload then metadata",sendFile,[null,text],r=>r.output.ok&&r.puts.length===2&&r.puts[0].path==="/file/test.pdf"&&r.puts[0].body==="YWJj"&&r.puts[1].body.type==="File"&&r.puts[1].body.size===3&&r.puts.every(p=>p.i===1));
  await check("image metadata",{...sendFile,name:"test.png"},[text,text],r=>r.output.ok&&r.puts[1].body.type==="Image");
  await check("binary failure stops metadata",sendFile,[text,text],r=>!r.output.ok&&r.puts.length===1,{failPath:"/file/test.pdf"});
  await check("ambiguous metadata not replayed",sendFile,[text,text],r=>!r.output.ok&&r.puts.length===2,{failPath:"/SyncClipboard.json"});
  await check("invalid base64 blocked",{...sendFile,base64:"abc!"},[text,text],r=>!r.output.ok&&!r.calls.length);
  await check("path traversal blocked",{...sendFile,name:"../test.pdf"},[text,text],r=>!r.output.ok&&!r.calls.length);
  await check("unsafe Windows name blocked",{...sendFile,name:"a?.pdf"},[text,text],r=>!r.output.ok&&!r.calls.length);
  await check("credential file blocked",{...sendFile,name:"private.pem"},[text,text],r=>!r.output.ok&&!r.calls.length);
  await check("file receive",{action:"receive"},[null,file],r=>r.output.ok&&r.output.base64==="YWJj"&&r.output.name==="test.pdf"&&r.calls.length===4);
  await check("image receive",{action:"receive"},[null,image],r=>r.output.ok&&r.output.type==="Image");
  await check("download size mismatch",{action:"receive"},[null,file],r=>!r.output.ok,{download:"YQ=="});
  await check("changed clipboard rejects file",{action:"receive"},[null,file],r=>!r.output.ok,{changed:{...file,contentId:"fixture-b",hash:"other-hash"}});
  await check("oversized metadata blocks download",{action:"receive"},[null,{...file,size:20*1024*1024}],r=>!r.output.ok&&r.calls.every(c=>!c.binary));
  await check("missing hash rejects file",{action:"receive"},[null,{...file,contentId:null,hash:null}],r=>!r.output.ok&&r.calls.every(c=>!c.binary));
  await check("redirects blocked",{action:"send",text:"hello"},[text,text],r=>r.output.ok&&r.calls.every(c=>c.redirectBlocked));
  await check("pause saves local preference",{action:"pause"},[text,text],r=>r.output.ok&&r.output.paused&&r.storage["uniclip-personal.paused.v1"]==="true"&&!r.calls.length);
  await check("paused send has no network",{action:"send",text:"hello"},[text,text],r=>!r.output.ok&&r.output.paused&&!r.calls.length,{paused:true});
  await check("paused receive has no network",{action:"receive"},[text,text],r=>!r.output.ok&&r.output.paused&&!r.calls.length,{paused:true});
  await check("paused status has no network",{action:"status"},[text,text],r=>r.output.ok&&r.output.paused&&!r.calls.length,{paused:true});
  await check("resume saves local preference",{action:"resume"},[text,text],r=>r.output.ok&&!r.output.paused&&r.storage["uniclip-personal.paused.v1"]==="false"&&!r.calls.length,{paused:true});
  const now=Date.now();
  const item=(entryId,preview,activeTimeMs=now,isFavorited=false,contentType="text")=>({entryId,preview,activeTimeMs,isFavorited,contentType,sizeBytes:preview.length});
  const page=items=>({items,nextOffset:null});
  const history=[
    {0:page([item("a","alpha"),item("b","old",now-8*86400000),item("c","pinned",now-20*86400000,true),item("d","123456")])},
    {0:page([item("a","alpha"),item("e","beta",now,false,"image")])}
  ];
  await check("history union with retention and pin",{action:"history"},[text,text],r=>r.output.ok&&!r.output.partial&&r.output.items.length===4&&r.output.items[0].preview==="pinned"&&r.output.items.filter(x=>x.preview==="alpha").length===2,{history});
  await check("history search",{action:"history",query:"ALPHA"},[text,text],r=>r.output.ok&&r.output.items.length===2,{history});
  await check("history type filter",{action:"history",kind:"image"},[text,text],r=>r.output.ok&&r.output.items.length===1&&r.output.items[0].preview==="beta",{history});
  await check("history pinned filter",{action:"history",pinnedOnly:true},[text,text],r=>r.output.ok&&r.output.items.length===1&&r.output.items[0].pinned,{history});
  await check("history offline partial",{action:"history"},[null,text],r=>r.output.ok&&r.output.partial&&r.output.items.length===2,{history});
  await check("history unavailable",{action:"history"},[text,text],r=>!r.output.ok&&r.output.partial&&!r.output.items.length);
  await check("history paused no network",{action:"history"},[text,text],r=>!r.output.ok&&!r.calls.length,{paused:true,history});
  await check("history bounded pagination",{action:"history",target:"PC 1"},[text,text],r=>r.output.ok&&r.output.partial&&r.calls.length===4,{history:[Object.fromEntries([0,50,100,150].map(offset=>[offset,{items:[item(String(offset),"page")],nextOffset:offset+50}]))]});
  const identity="blake3v1:"+"a".repeat(64);
  const otherIdentity="blake3v1:"+"b".repeat(64);
  const sharedHistory=[
    {0:page([{...item("local-a","first",now-1000,true),contentId:identity},{...item("local-b","same preview"),contentId:otherIdentity}])},
    {0:page([{...item("remote-a","normalized",now),contentId:identity},{...item("remote-b","same preview"),contentId:"blake3v1:"+"c".repeat(64)}])}
  ];
  await check("stable ID merges cross-PC rows",{action:"history"},[text,text],r=>r.output.ok&&r.output.items.length===3&&r.output.items[0].copies.length===2&&r.output.items[0].pinned&&r.output.items[0].activeTimeMs===now,{history:sharedHistory});
  await check("same preview different IDs remain separate",{action:"history"},[text,text],r=>r.output.items.filter(x=>x.preview==="same preview").length===2,{history:sharedHistory});
  await check("merged rows preserve distinct local IDs",{action:"history"},[text,text],r=>r.output.items[0].copies.map(x=>x.entryId).join(",")==="local-a,remote-a",{history:sharedHistory});
  await check("malformed identity does not merge",{action:"history"},[text,text],r=>r.output.items.length===2,{history:[{0:page([{...item("a","same"),contentId:"bad"}])},{0:page([{...item("a","same"),contentId:"bad"}])}]});
  return result;
}
if (typeof module !== "undefined") module.exports = {runTests};
if (typeof require !== "undefined" && require.main === module) {
  const fs = require("node:fs");
  const path = require("node:path");
  runTests(fs.readFileSync(path.join(__dirname,"../ios/UniClipboard-Personal.js"),"utf8")).then(results=>{
    for (const test of results) console.log((test.passed?"PASS ":"FAIL ")+test.name);
    if (results.some(t=>!t.passed)) process.exitCode=1;
  }).catch(()=>{process.exitCode=1});
}
