/**
 * 隔离沙箱 HTML 预处理与受控资源映射引导脚本（Zero-Bridge、Zero-Token）。
 * - 移除 <base>，注入 no-referrer 与严格 CSP（仅允许内联与受控本地 blob:/data: 资源，禁外联与表单）；
 * - 改写静态相对资源引用为 data-rcx-* 属性，防止在受控资源就绪前发出无效请求；
 * - 对首个相对外链 <script src> 及其后续可执行脚本按原文档顺序暂存为 type="text/rcx-deferred"，
 *   待受控资源就绪后串行创建真实 <script> 节点按序执行一次，并兼容 DOMContentLoaded / load 时序；
 * - 注入轻量同步引导脚本，拦截运行期 src/href/srcset/MutationObserver 与 CSS url() 映射，
 *   严禁在写入 blob: URL 后误删 src 属性。
 */

export const HTML_PREVIEW_SANDBOX_ATTR = "allow-scripts"

export const HTML_PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob: data:",
  "style-src 'unsafe-inline' blob: data:",
  "img-src blob: data:",
  "font-src blob: data:",
  "media-src blob: data:",
  "connect-src blob: data:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ")

export function createPreviewBootNonce(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

function isRelativeRef(raw: string): boolean {
  const v = raw.trim()
  if (!v) return false
  if (v.startsWith("#") || v.startsWith("//") || v.startsWith("/") || v.startsWith("\\")) {
    return false
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(v)) return false
  return true
}

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
}

function readAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i")
  const m = re.exec(attrs)
  if (!m) return null
  return m[1] ?? m[2] ?? m[3] ?? ""
}

function stripAttr(attrs: string, name: string): string {
  const re = new RegExp(`\\s*\\b${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`, "gi")
  return attrs.replace(re, "")
}

function isExecutableScriptType(typeAttr: string | null): boolean {
  if (!typeAttr || !typeAttr.trim()) return true
  const t = typeAttr.trim().toLowerCase()
  return t === "text/javascript" || t === "application/javascript" || t === "application/x-javascript" || t === "module"
}

/**
 * 改写 HTML 静态相对资源，并将首个相对外链 <script> 及其后所有可执行脚本按文档顺序
 * 暂存为 type="text/rcx-deferred"，防止内联脚本抢先执行导致依赖未定义。
 */
function rewriteStaticRefsOutsideCode(html: string): string {
  const codeBlockRe = /<(script|style)\b([^>]*)>([\s\S]*?)<\/\1>/gi
  let result = ""
  let cursor = 0
  let seenRelativeScript = false
  let match: RegExpExecArray | null
  while ((match = codeBlockRe.exec(html)) !== null) {
    result += rewriteStaticTags(html.slice(cursor, match.index))
    const tag = (match[1] || "").toLowerCase()
    const attrs = match[2] || ""
    const body = match[3] || ""
    if (tag === "script") {
      const typeAttr = readAttr(attrs, "type")
      const srcAttr = readAttr(attrs, "src")
      const isExec = isExecutableScriptType(typeAttr)
      const isModule = typeAttr?.trim().toLowerCase() === "module"
      const hasAsync = /\basync\b/i.test(attrs)
      const hasDefer = /\bdefer\b/i.test(attrs)
      if (isExec && srcAttr && isRelativeRef(srcAttr)) {
        if (!hasAsync) seenRelativeScript = true
        const cleanAttrs = stripAttr(stripAttr(attrs, "src"), "type")
        const modeAttr = isModule
          ? ' data-rcx-script-type="module"'
          : hasDefer
            ? ' data-rcx-defer="1"'
            : hasAsync
              ? ' data-rcx-async="1"'
              : ""
        result += `<script${cleanAttrs} type="text/rcx-deferred" data-rcx-script="${escapeAttr(srcAttr)}"${modeAttr}></script>`
      } else if (isExec && seenRelativeScript && !srcAttr) {
        const cleanAttrs = stripAttr(attrs, "type")
        const modeAttr = isModule ? ' data-rcx-script-type="module"' : ""
        result += `<script${cleanAttrs} type="text/rcx-deferred" data-rcx-inline="1"${modeAttr}>${body}</script>`
      } else if (isExec && seenRelativeScript && srcAttr && !hasAsync) {
        // 后续非相对外链脚本也按原文档顺序排入队列（受 CSP 控制）
        const cleanAttrs = stripAttr(stripAttr(attrs, "src"), "type")
        result += `<script${cleanAttrs} type="text/rcx-deferred" data-rcx-raw-src="${escapeAttr(srcAttr)}"></script>`
      } else {
        result += match[0]
      }
    } else {
      result += match[0]
    }
    cursor = match.index + match[0].length
  }
  result += rewriteStaticTags(html.slice(cursor))
  return result
}

function rewriteStaticTags(chunk: string): string {
  // 移除 <base> 防止相对路径改向
  let out = chunk.replace(/<base\b[^>]*>/gi, "")
  out = out.replace(
    /<(img|source|video|audio|image|link)\b([^>]*)>/gi,
    (full, tagRaw: string, attrs: string) => {
      const tag = tagRaw.toLowerCase()
      if (tag === "link") {
        const isStyle = /\brel\s*=\s*(?:["'][^"']*stylesheet[^"']*["']|stylesheet\b)/i.test(attrs)
        const targetAttr = isStyle ? "data-rcx-style" : "data-rcx-href"
        const next = attrs.replace(/\bhref=(["'])([^"']+)\1/i, (m, _q: string, val: string) =>
          isRelativeRef(val) ? `${targetAttr}="${escapeAttr(val)}"` : m
        )
        return next === attrs ? full : `<${tagRaw}${next}>`
      }
      let next = attrs.replace(/\b(src|poster|xlink:href|href)=(["'])([^"']+)\2/gi, (m, attr: string, _q: string, val: string) => {
        if (!isRelativeRef(val)) return m
        const key = attr.toLowerCase()
        if (key === "src") return `data-rcx-src="${escapeAttr(val)}"`
        if (key === "poster") return `data-rcx-poster="${escapeAttr(val)}"`
        if (key === "xlink:href") return `data-rcx-xlink-href="${escapeAttr(val)}"`
        return `data-rcx-href="${escapeAttr(val)}"`
      })
      next = next.replace(/\bsrcset=(["'])([^"']+)\1/gi, (m, _q: string, val: string) =>
        val.split(",").some((part) => isRelativeRef(part.trim().split(/\s+/)[0] || ""))
          ? `data-rcx-srcset="${escapeAttr(val)}"`
          : m
      )
      return next === attrs ? full : `<${tagRaw}${next}>`
    }
  )
  return out
}

function buildBootstrapScript(nonce: string, mode: "postMessage" | "direct"): string {
  const safeNonce = JSON.stringify(nonce)
  const usePostMessage = mode === "postMessage" ? "true" : "false"
  return `<script>(function(){
  var NONCE=${safeNonce};
  var USE_PM=${usePostMessage};
  var urls=Object.create(null);
  var cssRaw=[];
  var loadedStyles=Object.create(null);
  var created=[];
  var pending=new Set();
  var scriptsStarted=false;
  var scriptsFinished=false;
  var origSetAttr=Element.prototype.setAttribute;
  var origDocAdd=document.addEventListener.bind(document);
  var origWinAdd=window.addEventListener.bind(window);
  var queuedDcl=[];
  var queuedLoad=[];
  var captureLifecycle=false;
  document.addEventListener=function(type,listener,opts){
    if(captureLifecycle&&type==="DOMContentLoaded"&&typeof listener==="function"){queuedDcl.push(listener);return;}
    return origDocAdd(type,listener,opts);
  };
  window.addEventListener=function(type,listener,opts){
    if(captureLifecycle&&type==="load"&&typeof listener==="function"){queuedLoad.push(listener);return;}
    return origWinAdd(type,listener,opts);
  };
  function norm(raw){
    if(!raw||typeof raw!=="string")return null;
    var s=raw.trim();
    if(!s||s[0]==="#"||s[0]==="/"||s[0]==="\\\\"||s.indexOf("//")===0)return null;
    if(/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s))return null;
    var h=s.indexOf("#");if(h>=0)s=s.slice(0,h);
    var q=s.indexOf("?");if(q>=0)s=s.slice(0,q);
    if(!s)return null;
    try{s=decodeURIComponent(s);}catch(_){return null;}
    s=s.replace(/\\\\/g,"/");
    if(s[0]==="/"||/^[a-zA-Z]:/.test(s))return null;
    var out=[],parts=s.split("/");
    for(var i=0;i<parts.length;i++){
      var p=parts[i];
      if(!p||p===".")continue;
      if(p===".."){if(!out.length)return null;out.pop();continue;}
      out.push(p);
    }
    return out.length?out.join("/"):null;
  }
  function resolveBaseDir(path){
    var idx=path.lastIndexOf("/");
    return idx>=0?path.slice(0,idx+1):"";
  }
  function rewriteCss(css,baseDir){
    return css.replace(/url\\(([^)]+)\\)/gi,function(full,inner){
      var raw=inner.trim().replace(/^(["'])|(["'])$/g,"");
      var key=norm(baseDir?baseDir+raw:raw)||norm(raw);
      return key&&urls[key]?"url("+JSON.stringify(urls[key])+")":full;
    });
  }
  function mapSrcset(val){
    return val.split(",").map(function(part){
      var t=part.trim();if(!t)return t;
      var sp=t.split(/\\s+/);var k=norm(sp[0]);
      if(k&&urls[k])sp[0]=urls[k];
      return sp.join(" ");
    }).join(", ");
  }
  function allSrcsetReady(val){
    return val.split(",").every(function(part){
      var k=norm(part.trim().split(/\\s+/)[0]||"");
      return !k||!!urls[k];
    });
  }
  function applyToEl(el){
    if(!el||el.nodeType!==1)return;
    var mapped=false;
    var rcxSrc=el.getAttribute("data-rcx-src");
    if(rcxSrc){
      var k=norm(rcxSrc);
      if(k&&urls[k]){origSetAttr.call(el,"src",urls[k]);el.removeAttribute("data-rcx-src");mapped=true;}
      else{pending.add(el);}
    }
    var rcxPoster=el.getAttribute("data-rcx-poster");
    if(rcxPoster){
      var kp=norm(rcxPoster);
      if(kp&&urls[kp]){origSetAttr.call(el,"poster",urls[kp]);el.removeAttribute("data-rcx-poster");mapped=true;}
      else{pending.add(el);}
    }
    var rcxHref=el.getAttribute("data-rcx-href");
    if(rcxHref){
      var kh=norm(rcxHref);
      if(kh&&urls[kh]){origSetAttr.call(el,"href",urls[kh]);el.removeAttribute("data-rcx-href");mapped=true;}
      else{pending.add(el);}
    }
    var rcxX=el.getAttribute("data-rcx-xlink-href");
    if(rcxX){
      var kx=norm(rcxX);
      if(kx&&urls[kx]){el.setAttributeNS("http://www.w3.org/1999/xlink","xlink:href",urls[kx]);el.removeAttribute("data-rcx-xlink-href");mapped=true;}
      else{pending.add(el);}
    }
    var rcxSet=el.getAttribute("data-rcx-srcset");
    if(rcxSet){
      if(allSrcsetReady(rcxSet)){origSetAttr.call(el,"srcset",mapSrcset(rcxSet));el.removeAttribute("data-rcx-srcset");mapped=true;}
      else{pending.add(el);}
    }
    var styleAttr=el.getAttribute("style");
    if(styleAttr&&styleAttr.indexOf("url(")>=0){
      var rw=rewriteCss(styleAttr,"");
      if(rw!==styleAttr)origSetAttr.call(el,"style",rw);
    }
    if(el.tagName==="STYLE"&&el.textContent&&el.textContent.indexOf("url(")>=0){
      var rws=rewriteCss(el.textContent,"");
      if(rws!==el.textContent)el.textContent=rws;
    }
    var rcxStyle=el.getAttribute("data-rcx-style");
    if(rcxStyle){
      var ks=norm(rcxStyle);
      if(ks&&urls[ks]&&!loadedStyles[ks]){
        loadedStyles[ks]=true;
        origSetAttr.call(el,"href",urls[ks]);
        el.removeAttribute("data-rcx-style");
      }else if(ks&&!urls[ks]){pending.add(el);}
    }
    if(mapped)pending.delete(el);
  }
  // 返回值：0=忽略，1=已直接写入 blob URL（禁止 removeAttribute），2=已暂存 data-rcx-*（需移除原始属性）。
  function interceptAttr(el,attr,val){
    if(typeof val!=="string")return 0;
    var k=norm(val);
    if(!k)return 0;
    if(urls[k]){origSetAttr.call(el,attr,urls[k]);return 1;}
    var dataKey=attr==="src"?"data-rcx-src":attr==="poster"?"data-rcx-poster":attr==="xlink:href"?"data-rcx-xlink-href":"data-rcx-href";
    origSetAttr.call(el,dataKey,val);
    pending.add(el);
    return 2;
  }
  Element.prototype.setAttribute=function(name,value){
    var n=String(name||"").toLowerCase();
    if((n==="src"||n==="poster"||n==="href"||n==="xlink:href")&&this.tagName!=="A"&&this.tagName!=="AREA"){
      if(interceptAttr(this,n,String(value))!==0)return;
    }
    if(n==="srcset"){
      var sv=String(value);
      if(allSrcsetReady(sv)){return origSetAttr.call(this,"srcset",mapSrcset(sv));}
      origSetAttr.call(this,"data-rcx-srcset",sv);
      pending.add(this);
      return;
    }
    return origSetAttr.call(this,name,value);
  };
  function patchProp(proto,prop,attr){
    if(!proto)return;
    var desc=Object.getOwnPropertyDescriptor(proto,prop);
    if(!desc||!desc.set)return;
    Object.defineProperty(proto,prop,{
      configurable:true,
      enumerable:desc.enumerable,
      get:desc.get,
      set:function(v){
        if(interceptAttr(this,attr,String(v))!==0)return;
        return desc.set.call(this,v);
      }
    });
  }
  patchProp(window.HTMLImageElement&&HTMLImageElement.prototype,"src","src");
  patchProp(window.HTMLSourceElement&&HTMLSourceElement.prototype,"src","src");
  patchProp(window.HTMLMediaElement&&HTMLMediaElement.prototype,"src","src");
  patchProp(window.HTMLVideoElement&&HTMLVideoElement.prototype,"poster","poster");
  function flushLifecycle(){
    captureLifecycle=false;
    document.addEventListener=origDocAdd;
    window.addEventListener=origWinAdd;
    var dcls=queuedDcl.splice(0);
    for(var i=0;i<dcls.length;i++){try{dcls[i].call(document,new Event("DOMContentLoaded"));}catch(e){setTimeout(function(err){throw err;},0,e);}}
    var loads=queuedLoad.splice(0);
    for(var j=0;j<loads.length;j++){try{loads[j].call(window,new Event("load"));}catch(e){setTimeout(function(err){throw err;},0,e);}}
  }
  function runDeferredScripts(){
    if(scriptsStarted||scriptsFinished)return;
    var list=Array.prototype.slice.call(document.querySelectorAll('script[type="text/rcx-deferred"]:not([data-rcx-executed])'));
    if(!list.length){scriptsFinished=true;return;}
    scriptsStarted=true;
    var ordered=[];
    var deferred=[];
    var asyncList=[];
    for(var i=0;i<list.length;i++){
      var el=list[i];
      if(el.hasAttribute("data-rcx-async"))asyncList.push(el);
      else if(el.hasAttribute("data-rcx-defer"))deferred.push(el);
      else ordered.push(el);
    }
    var queue=ordered.concat(deferred);
    captureLifecycle=document.readyState!=="loading";
    function runAsyncOne(el){
      var k=norm(el.getAttribute("data-rcx-script")||"");
      origSetAttr.call(el,"data-rcx-executed","1");
      if(!k||!urls[k])return;
      var s=document.createElement("script");
      if(el.getAttribute("data-rcx-script-type")==="module")origSetAttr.call(s,"type","module");
      origSetAttr.call(s,"src",urls[k]);
      el.parentNode&&el.parentNode.insertBefore(s,el.nextSibling);
    }
    for(var a=0;a<asyncList.length;a++)runAsyncOne(asyncList[a]);
    function step(idx){
      if(idx>=queue.length){
        scriptsFinished=true;
        flushLifecycle();
        return;
      }
      var el=queue[idx];
      origSetAttr.call(el,"data-rcx-executed","1");
      var isModule=el.getAttribute("data-rcx-script-type")==="module";
      if(el.hasAttribute("data-rcx-inline")){
        var ni=document.createElement("script");
        if(isModule)origSetAttr.call(ni,"type","module");
        ni.textContent=el.textContent||"";
        if(el.parentNode)el.parentNode.insertBefore(ni,el.nextSibling);
        else document.head.appendChild(ni);
        step(idx+1);
        return;
      }
      var rel=el.getAttribute("data-rcx-script");
      var rawSrc=el.getAttribute("data-rcx-raw-src");
      var srcUrl=rel?(urls[norm(rel)||""]||null):rawSrc;
      if(!srcUrl){step(idx+1);return;}
      var ns=document.createElement("script");
      ns.async=false;
      if(isModule)origSetAttr.call(ns,"type","module");
      var done=false;
      function next(){if(done)return;done=true;step(idx+1);}
      ns.addEventListener("load",next,{once:true});
      ns.addEventListener("error",next,{once:true});
      origSetAttr.call(ns,"src",srcUrl);
      if(el.parentNode)el.parentNode.insertBefore(ns,el.nextSibling);
      else document.head.appendChild(ns);
    }
    step(0);
  }
  function flushAll(){
    for(var i=0;i<cssRaw.length;i++){
      var item=cssRaw[i];
      var rw=rewriteCss(item.text,resolveBaseDir(item.path));
      var u=URL.createObjectURL(new Blob([rw],{type:"text/css"}));
      created.push(u);
      urls[item.path]=u;
    }
    cssRaw.length=0;
    document.querySelectorAll("style,[style],[data-rcx-src],[data-rcx-poster],[data-rcx-href],[data-rcx-xlink-href],[data-rcx-srcset],[data-rcx-style]").forEach(applyToEl);
    pending.forEach(applyToEl);
    if(document.readyState==="loading"){
      origDocAdd("DOMContentLoaded",runDeferredScripts,{once:true});
    }else{
      runDeferredScripts();
    }
  }
  function scanElementAttrs(el){
    if(!el||el.nodeType!==1||el.tagName==="A"||el.tagName==="AREA")return;
    var s=el.getAttribute("src");
    if(s&&norm(s)&&interceptAttr(el,"src",s)===2)el.removeAttribute("src");
    var p=el.getAttribute("poster");
    if(p&&norm(p)&&interceptAttr(el,"poster",p)===2)el.removeAttribute("poster");
    if(el.tagName==="IMAGE"||el.tagName==="image"||el.tagName==="USE"||el.tagName==="use"){
      var hf=el.getAttribute("href");
      if(hf&&norm(hf)&&interceptAttr(el,"href",hf)===2)el.removeAttribute("href");
      var xh=el.getAttribute("xlink:href");
      if(xh&&norm(xh)&&interceptAttr(el,"xlink:href",xh)===2)el.removeAttribute("xlink:href");
    }
    var ss=el.getAttribute("srcset");
    if(ss&&ss.indexOf("blob:")!==0){
      if(allSrcsetReady(ss)){origSetAttr.call(el,"srcset",mapSrcset(ss));}
      else{origSetAttr.call(el,"data-rcx-srcset",ss);el.removeAttribute("srcset");pending.add(el);}
    }
  }
  function scanNode(node){
    if(!node||node.nodeType!==1)return;
    scanElementAttrs(node);
    applyToEl(node);
    if(node.querySelectorAll){
      node.querySelectorAll("img[src],source[src],source[srcset],video[poster],image[href],image[xlink\\\\:href],style,[style],[data-rcx-src],[data-rcx-style],[data-rcx-srcset]").forEach(function(c){
        scanElementAttrs(c);
        applyToEl(c);
      });
    }
  }
  var mo=new MutationObserver(function(list){
    for(var i=0;i<list.length;i++){
      var m=list[i];
      if(m.type==="childList"){
        for(var j=0;j<m.addedNodes.length;j++)scanNode(m.addedNodes[j]);
      }else if(m.type==="attributes"&&m.target){
        scanElementAttrs(m.target);
        applyToEl(m.target);
      }
    }
  });
  mo.observe(document.documentElement||document,{childList:true,subtree:true,attributes:true,attributeFilter:["src","href","xlink:href","srcset","poster","style","data-rcx-src","data-rcx-style"]});
  function registerAsset(path,mime,buf){
    var key=norm(path);if(!key)return;
    if(mime==="text/css"){
      cssRaw.push({path:key,text:new TextDecoder().decode(buf)});
      return;
    }
    var u=URL.createObjectURL(new Blob([buf],{type:mime}));
    created.push(u);
    urls[key]=u;
  }
  var chunks=Object.create(null);
  window.__rcxFeedChunk=function(id,path,mime,b64,done){
    var bin=atob(b64);var arr=new Uint8Array(bin.length);
    for(var i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);
    if(!chunks[id])chunks[id]=[];
    chunks[id].push(arr);
    if(done){
      var parts=chunks[id];delete chunks[id];
      var total=0;for(var j=0;j<parts.length;j++)total+=parts[j].length;
      var merged=new Uint8Array(total);var off=0;
      for(var k=0;k<parts.length;k++){merged.set(parts[k],off);off+=parts[k].length;}
      registerAsset(path,mime,merged.buffer);
    }
  };
  window.__rcxFlushAssets=function(){flushAll();};
  if(USE_PM){
    origWinAdd("message",function(ev){
      if(ev.source!==window.parent)return;
      var d=ev.data;
      if(!d||d.type!=="rcx-preview-assets"||d.nonce!==NONCE||!Array.isArray(d.assets))return;
      for(var i=0;i<d.assets.length;i++){
        var a=d.assets[i];
        if(a&&a.path&&a.mime&&a.buffer)registerAsset(a.path,a.mime,a.buffer);
      }
      flushAll();
    });
    try{window.parent.postMessage({type:"rcx-preview-ready",nonce:NONCE},"*");}catch(_){}
  }else{
    // direct 模式（如 assets 为空/缺失回退）无 postMessage，须在 DOM 就绪后主动 flush 以执行后续内联脚本。
    if(document.readyState==="loading"){origDocAdd("DOMContentLoaded",flushAll,{once:true});}
    else{flushAll();}
  }
  origWinAdd("pagehide",function(){
    for(var i=0;i<created.length;i++){try{URL.revokeObjectURL(created[i]);}catch(_){}}
    created.length=0;
  });
})();</script>`
}

export function prepareEnhancedPreviewHtml(
  rawHtml: string,
  options: { bootNonce: string; mode?: "postMessage" | "direct" }
): string {
  const rewritten = rewriteStaticRefsOutsideCode(rawHtml)
  const headInjection =
    `<meta name="referrer" content="no-referrer">` +
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(HTML_PREVIEW_CSP)}">` +
    buildBootstrapScript(options.bootNonce, options.mode ?? "postMessage")

  if (/<head\b[^>]*>/i.test(rewritten)) {
    return rewritten.replace(/<head\b[^>]*>/i, (tag) => `${tag}${headInjection}`)
  }
  if (/<html\b[^>]*>/i.test(rewritten)) {
    return rewritten.replace(/<html\b[^>]*>/i, (tag) => `${tag}<head>${headInjection}</head>`)
  }
  return `<!DOCTYPE html><html><head>${headInjection}</head><body>${rewritten}</body></html>`
}
