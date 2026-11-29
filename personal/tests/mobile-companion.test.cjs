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
