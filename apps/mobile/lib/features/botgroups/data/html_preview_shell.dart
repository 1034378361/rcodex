import 'dart:convert';

/// 群设计稿多文件 HTML 预览隔离壳预处理（纯 Dart，Zero-Bridge、Zero-Token）。
/// - 移除 `<base>`，注入 `no-referrer` 与严格 CSP（仅允许内联与受控本地 `blob:`/`data:` 资源）；
/// - 改写静态相对引用为 `data-rcx-*`，防止在分批喂入本地资源前发出失败请求；
/// - 首个相对外链 `<script src>` 及其后续可执行脚本按文档顺序暂存为 `type="text/rcx-deferred"`，
///   在 `__rcxFlushAssets` 后串行创建真实 `<script>` 执行一次，兼容 `DOMContentLoaded`/`load` 时序；
/// - 拦截运行期 `src`/`href`/`srcset`/`MutationObserver`，且严禁在写入 `blob:` 后误删 `src`。
const String htmlPreviewCsp =
    "default-src 'none'; "
    "script-src 'unsafe-inline' blob: data:; "
    "style-src 'unsafe-inline' blob: data:; "
    'img-src blob: data:; '
    'font-src blob: data:; '
    'media-src blob: data:; '
    'connect-src blob: data:; '
    "frame-src 'none'; "
    "object-src 'none'; "
    "base-uri 'none'; "
    "form-action 'none';";

bool _isRelativePreviewRef(String raw) {
  final v = raw.trim();
  if (v.isEmpty) return false;
  if (v.startsWith('#') ||
      v.startsWith('//') ||
      v.startsWith('/') ||
      v.startsWith(r'\')) {
    return false;
  }
  return !RegExp(r'^[a-zA-Z][a-zA-Z0-9+.-]*:').hasMatch(v);
}

String _escapeAttr(String value) =>
    value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

String? _readAttr(String attrs, String name) {
  final re = RegExp(
    '\\b$name\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))',
    caseSensitive: false,
  );
  final m = re.firstMatch(attrs);
  return m == null ? null : (m.group(1) ?? m.group(2) ?? m.group(3));
}

String _stripAttr(String attrs, String name) => attrs.replaceAll(
  RegExp(
    '\\s*\\b$name\\s*=\\s*(?:"[^"]*"|\'[^\']*\'|[^\\s>]+)',
    caseSensitive: false,
  ),
  '',
);

bool _isExecutableScriptType(String? typeAttr) {
  if (typeAttr == null || typeAttr.trim().isEmpty) return true;
  final t = typeAttr.trim().toLowerCase();
  return t == 'text/javascript' ||
      t == 'application/javascript' ||
      t == 'application/x-javascript' ||
      t == 'module';
}

final RegExp _codeBlockRe = RegExp(
  r'<(script|style)\b([^>]*)>([\s\S]*?)<\/\1>',
  caseSensitive: false,
);
final RegExp _baseTagRe = RegExp(r'<base\b[^>]*>', caseSensitive: false);
final RegExp _mediaTagRe = RegExp(
  r'<(img|source|video|audio|image|link)\b([^>]*)>',
  caseSensitive: false,
);
final RegExp _hrefRe = RegExp(
  r'''\bhref=(["'])([^"']+)\1''',
  caseSensitive: false,
);
final RegExp _relStyleRe = RegExp(
  r'''\brel\s*=\s*(?:["'][^"']*stylesheet[^"']*["']|stylesheet\b)''',
  caseSensitive: false,
);
final RegExp _attrRe = RegExp(
  r'''\b(src|poster|xlink:href|href)=(["'])([^"']+)\2''',
  caseSensitive: false,
);
final RegExp _srcsetRe = RegExp(
  r'''\bsrcset=(["'])([^"']+)\1''',
  caseSensitive: false,
);
final RegExp _asyncRe = RegExp(r'\basync\b', caseSensitive: false);
final RegExp _deferRe = RegExp(r'\bdefer\b', caseSensitive: false);

String _rewriteStaticTags(String chunk) {
  var out = chunk.replaceAll(_baseTagRe, '');
  out = out.replaceAllMapped(_mediaTagRe, (match) {
    final full = match.group(0)!;
    final tagRaw = match.group(1)!;
    final tag = tagRaw.toLowerCase();
    final attrs = match.group(2)!;
    if (tag == 'link') {
      final targetAttr = _relStyleRe.hasMatch(attrs)
          ? 'data-rcx-style'
          : 'data-rcx-href';
      final next = attrs.replaceAllMapped(_hrefRe, (m) {
        final val = m.group(2)!;
        return _isRelativePreviewRef(val)
            ? '$targetAttr="${_escapeAttr(val)}"'
            : m.group(0)!;
      });
      return next == attrs ? full : '<$tagRaw$next>';
    }
    var next = attrs.replaceAllMapped(_attrRe, (m) {
      final attr = m.group(1)!.toLowerCase();
      final val = m.group(3)!;
      if (!_isRelativePreviewRef(val)) return m.group(0)!;
      final dataKey = switch (attr) {
        'src' => 'data-rcx-src',
        'poster' => 'data-rcx-poster',
        'xlink:href' => 'data-rcx-xlink-href',
        _ => 'data-rcx-href',
      };
      return '$dataKey="${_escapeAttr(val)}"';
    });
    next = next.replaceAllMapped(_srcsetRe, (m) {
      final val = m.group(2)!;
      final hasRel = val.split(',').any((part) {
        final first = part.trim().split(RegExp(r'\s+')).first;
        return _isRelativePreviewRef(first);
      });
      return hasRel ? 'data-rcx-srcset="${_escapeAttr(val)}"' : m.group(0)!;
    });
    return next == attrs ? full : '<$tagRaw$next>';
  });
  return out;
}

String _rewriteStaticRefsOutsideCode(String html) {
  final buf = StringBuffer();
  var cursor = 0;
  var seenRelativeScript = false;
  for (final match in _codeBlockRe.allMatches(html)) {
    buf.write(_rewriteStaticTags(html.substring(cursor, match.start)));
    final tag = match.group(1)!.toLowerCase();
    final attrs = match.group(2)!;
    final body = match.group(3)!;
    if (tag == 'script') {
      final typeAttr = _readAttr(attrs, 'type');
      final srcAttr = _readAttr(attrs, 'src');
      final isExec = _isExecutableScriptType(typeAttr);
      final isModule = typeAttr?.trim().toLowerCase() == 'module';
      final hasAsync = _asyncRe.hasMatch(attrs);
      final hasDefer = _deferRe.hasMatch(attrs);
      if (isExec && srcAttr != null && _isRelativePreviewRef(srcAttr)) {
        if (!hasAsync) seenRelativeScript = true;
        final clean = _stripAttr(_stripAttr(attrs, 'src'), 'type');
        final modeAttr = isModule
            ? ' data-rcx-script-type="module"'
            : hasDefer
            ? ' data-rcx-defer="1"'
            : hasAsync
            ? ' data-rcx-async="1"'
            : '';
        buf.write(
          '<script$clean type="text/rcx-deferred" data-rcx-script="${_escapeAttr(srcAttr)}"$modeAttr></script>',
        );
      } else if (isExec && seenRelativeScript && srcAttr == null) {
        final clean = _stripAttr(attrs, 'type');
        final modeAttr = isModule ? ' data-rcx-script-type="module"' : '';
        buf.write(
          '<script$clean type="text/rcx-deferred" data-rcx-inline="1"$modeAttr>$body</script>',
        );
      } else if (isExec && seenRelativeScript && srcAttr != null && !hasAsync) {
        final clean = _stripAttr(_stripAttr(attrs, 'src'), 'type');
        buf.write(
          '<script$clean type="text/rcx-deferred" data-rcx-raw-src="${_escapeAttr(srcAttr)}"></script>',
        );
      } else {
        buf.write(match.group(0)!);
      }
    } else {
      buf.write(match.group(0)!);
    }
    cursor = match.end;
  }
  buf.write(_rewriteStaticTags(html.substring(cursor)));
  return buf.toString();
}

const String _bootstrapScript = r'''
<script>(function(){
  var urls=Object.create(null),cssRaw=[],loadedStyles=Object.create(null),created=[],pending=new Set(),chunks=Object.create(null);
  var scriptsStarted=false,scriptsFinished=false,captureLifecycle=false,queuedDcl=[],queuedLoad=[];
  var origSetAttr=Element.prototype.setAttribute;
  var origDocAdd=document.addEventListener.bind(document);
  var origWinAdd=window.addEventListener.bind(window);
  document.addEventListener=function(type,listener,opts){if(captureLifecycle&&type==="DOMContentLoaded"&&typeof listener==="function"){queuedDcl.push(listener);return;}return origDocAdd(type,listener,opts);};
  window.addEventListener=function(type,listener,opts){if(captureLifecycle&&type==="load"&&typeof listener==="function"){queuedLoad.push(listener);return;}return origWinAdd(type,listener,opts);};
  function norm(raw){
    if(!raw||typeof raw!=="string")return null;
    var s=raw.trim();
    if(!s||s[0]==="#"||s[0]==="/"||s[0]==="\\"||s.indexOf("//")===0)return null;
    if(/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s))return null;
    var h=s.indexOf("#");if(h>=0)s=s.slice(0,h);
    var q=s.indexOf("?");if(q>=0)s=s.slice(0,q);
    if(!s)return null;
    try{s=decodeURIComponent(s);}catch(_){return null;}
    s=s.replace(/\\/g,"/");
    if(s[0]==="/"||/^[a-zA-Z]:/.test(s))return null;
    var out=[],parts=s.split("/");
    for(var i=0;i<parts.length;i++){var p=parts[i];if(!p||p===".")continue;if(p===".."){if(!out.length)return null;out.pop();continue;}out.push(p);}
    return out.length?out.join("/"):null;
  }
  function baseOf(p){var i=p.lastIndexOf("/");return i>=0?p.slice(0,i+1):"";}
  function rwCss(css,bd){return css.replace(/url\(([^)]+)\)/gi,function(full,inner){var raw=inner.trim().replace(/^(["'])|(["'])$/g,"");var k=norm(bd?bd+raw:raw)||norm(raw);return k&&urls[k]?"url("+JSON.stringify(urls[k])+")":full;});}
  function mapSet(val){return val.split(",").map(function(part){var t=part.trim();if(!t)return t;var sp=t.split(/\s+/);var k=norm(sp[0]);if(k&&urls[k])sp[0]=urls[k];return sp.join(" ");}).join(", ");}
  function allSetReady(val){return val.split(",").every(function(part){var k=norm(part.trim().split(/\s+/)[0]||"");return !k||!!urls[k];});}
  function apply(el){
    if(!el||el.nodeType!==1)return;
    var mapped=false;
    var s=el.getAttribute("data-rcx-src");if(s){var k=norm(s);if(k&&urls[k]){origSetAttr.call(el,"src",urls[k]);el.removeAttribute("data-rcx-src");mapped=true;}else pending.add(el);}
    var p=el.getAttribute("data-rcx-poster");if(p){var kp=norm(p);if(kp&&urls[kp]){origSetAttr.call(el,"poster",urls[kp]);el.removeAttribute("data-rcx-poster");mapped=true;}else pending.add(el);}
    var hf=el.getAttribute("data-rcx-href");if(hf){var kh=norm(hf);if(kh&&urls[kh]){origSetAttr.call(el,"href",urls[kh]);el.removeAttribute("data-rcx-href");mapped=true;}else pending.add(el);}
    var xh=el.getAttribute("data-rcx-xlink-href");if(xh){var kx=norm(xh);if(kx&&urls[kx]){el.setAttributeNS("http://www.w3.org/1999/xlink","xlink:href",urls[kx]);el.removeAttribute("data-rcx-xlink-href");mapped=true;}else pending.add(el);}
    var ss=el.getAttribute("data-rcx-srcset");if(ss){if(allSetReady(ss)){origSetAttr.call(el,"srcset",mapSet(ss));el.removeAttribute("data-rcx-srcset");mapped=true;}else pending.add(el);}
    var sa=el.getAttribute("style");if(sa&&sa.indexOf("url(")>=0){var r=rwCss(sa,"");if(r!==sa)origSetAttr.call(el,"style",r);}
    if(el.tagName==="STYLE"&&el.textContent&&el.textContent.indexOf("url(")>=0){var rs=rwCss(el.textContent,"");if(rs!==el.textContent)el.textContent=rs;}
    var st=el.getAttribute("data-rcx-style");if(st){var kst=norm(st);if(kst&&urls[kst]&&!loadedStyles[kst]){loadedStyles[kst]=true;origSetAttr.call(el,"href",urls[kst]);el.removeAttribute("data-rcx-style");}else if(kst&&!urls[kst])pending.add(el);}
    if(mapped)pending.delete(el);
  }
  // 0=忽略，1=已写入 blob URL（禁止 removeAttribute），2=已暂存 data-rcx-*（需移除原始属性）。
  function intercept(el,attr,val){
    if(typeof val!=="string")return 0;var k=norm(val);if(!k)return 0;
    if(urls[k]){origSetAttr.call(el,attr,urls[k]);return 1;}
    origSetAttr.call(el,attr==="src"?"data-rcx-src":attr==="poster"?"data-rcx-poster":attr==="xlink:href"?"data-rcx-xlink-href":"data-rcx-href",val);pending.add(el);return 2;
  }
  Element.prototype.setAttribute=function(name,value){
    var n=String(name||"").toLowerCase();
    if((n==="src"||n==="poster"||n==="href"||n==="xlink:href")&&this.tagName!=="A"&&this.tagName!=="AREA"){if(intercept(this,n,String(value))!==0)return;}
    if(n==="srcset"){var sv=String(value);if(allSetReady(sv)){return origSetAttr.call(this,"srcset",mapSet(sv));}origSetAttr.call(this,"data-rcx-srcset",sv);pending.add(this);return;}
    return origSetAttr.call(this,name,value);
  };
  function patch(proto,prop,attr){
    if(!proto)return;var d=Object.getOwnPropertyDescriptor(proto,prop);if(!d||!d.set)return;
    Object.defineProperty(proto,prop,{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){if(intercept(this,attr,String(v))!==0)return;return d.set.call(this,v);}});
  }
  patch(window.HTMLImageElement&&HTMLImageElement.prototype,"src","src");
  patch(window.HTMLSourceElement&&HTMLSourceElement.prototype,"src","src");
  patch(window.HTMLMediaElement&&HTMLMediaElement.prototype,"src","src");
  patch(window.HTMLVideoElement&&HTMLVideoElement.prototype,"poster","poster");
  function flushLifecycle(){
    captureLifecycle=false;document.addEventListener=origDocAdd;window.addEventListener=origWinAdd;
    var dcls=queuedDcl.splice(0);for(var i=0;i<dcls.length;i++){try{dcls[i].call(document,new Event("DOMContentLoaded"));}catch(e){setTimeout(function(err){throw err;},0,e);}}
    var loads=queuedLoad.splice(0);for(var j=0;j<loads.length;j++){try{loads[j].call(window,new Event("load"));}catch(e){setTimeout(function(err){throw err;},0,e);}}
  }
  function runDeferredScripts(){
    if(scriptsStarted||scriptsFinished)return;
    var list=Array.prototype.slice.call(document.querySelectorAll('script[type="text/rcx-deferred"]:not([data-rcx-executed])'));
    if(!list.length){scriptsFinished=true;return;}
    scriptsStarted=true;
    var ordered=[],deferred=[],asyncList=[];
    for(var i=0;i<list.length;i++){var el=list[i];if(el.hasAttribute("data-rcx-async"))asyncList.push(el);else if(el.hasAttribute("data-rcx-defer"))deferred.push(el);else ordered.push(el);}
    var queue=ordered.concat(deferred);
    captureLifecycle=document.readyState!=="loading";
    for(var a=0;a<asyncList.length;a++){var ae=asyncList[a];var ak=norm(ae.getAttribute("data-rcx-script")||"");origSetAttr.call(ae,"data-rcx-executed","1");if(ak&&urls[ak]){var as=document.createElement("script");if(ae.getAttribute("data-rcx-script-type")==="module")origSetAttr.call(as,"type","module");origSetAttr.call(as,"src",urls[ak]);ae.parentNode&&ae.parentNode.insertBefore(as,ae.nextSibling);}}
    function step(idx){
      if(idx>=queue.length){scriptsFinished=true;flushLifecycle();return;}
      var el=queue[idx];origSetAttr.call(el,"data-rcx-executed","1");
      var isModule=el.getAttribute("data-rcx-script-type")==="module";
      if(el.hasAttribute("data-rcx-inline")){
        var ni=document.createElement("script");if(isModule)origSetAttr.call(ni,"type","module");ni.textContent=el.textContent||"";
        if(el.parentNode)el.parentNode.insertBefore(ni,el.nextSibling);else document.head.appendChild(ni);
        step(idx+1);return;
      }
      var rel=el.getAttribute("data-rcx-script"),rawSrc=el.getAttribute("data-rcx-raw-src");
      var srcUrl=rel?(urls[norm(rel)||""]||null):rawSrc;
      if(!srcUrl){step(idx+1);return;}
      var ns=document.createElement("script");ns.async=false;if(isModule)origSetAttr.call(ns,"type","module");
      var done=false;function next(){if(done)return;done=true;step(idx+1);}
      ns.addEventListener("load",next,{once:true});ns.addEventListener("error",next,{once:true});
      origSetAttr.call(ns,"src",srcUrl);
      if(el.parentNode)el.parentNode.insertBefore(ns,el.nextSibling);else document.head.appendChild(ns);
    }
    step(0);
  }
  function flush(){
    for(var i=0;i<cssRaw.length;i++){var it=cssRaw[i];var u=URL.createObjectURL(new Blob([rwCss(it.text,baseOf(it.path))],{type:"text/css"}));created.push(u);urls[it.path]=u;}
    cssRaw.length=0;
    document.querySelectorAll("style,[style],[data-rcx-src],[data-rcx-poster],[data-rcx-href],[data-rcx-xlink-href],[data-rcx-srcset],[data-rcx-style]").forEach(apply);
    pending.forEach(apply);
    if(document.readyState==="loading"){origDocAdd("DOMContentLoaded",runDeferredScripts,{once:true});}else{runDeferredScripts();}
  }
  function scanAttrs(n){
    if(!n||n.nodeType!==1||n.tagName==="A"||n.tagName==="AREA")return;
    var s=n.getAttribute("src");if(s&&norm(s)&&intercept(n,"src",s)===2)n.removeAttribute("src");
    var p=n.getAttribute("poster");if(p&&norm(p)&&intercept(n,"poster",p)===2)n.removeAttribute("poster");
    if(n.tagName==="IMAGE"||n.tagName==="image"||n.tagName==="USE"||n.tagName==="use"){
      var hf=n.getAttribute("href");if(hf&&norm(hf)&&intercept(n,"href",hf)===2)n.removeAttribute("href");
      var xh=n.getAttribute("xlink:href");if(xh&&norm(xh)&&intercept(n,"xlink:href",xh)===2)n.removeAttribute("xlink:href");
    }
    var ss=n.getAttribute("srcset");if(ss&&ss.indexOf("blob:")!==0){if(allSetReady(ss)){origSetAttr.call(n,"srcset",mapSet(ss));}else{origSetAttr.call(n,"data-rcx-srcset",ss);n.removeAttribute("srcset");pending.add(n);}}
  }
  function scan(n){
    if(!n||n.nodeType!==1)return;
    scanAttrs(n);apply(n);
    if(n.querySelectorAll){n.querySelectorAll("img[src],source[src],source[srcset],video[poster],image[href],image[xlink\\:href],style,[style],[data-rcx-src],[data-rcx-style],[data-rcx-srcset]").forEach(function(c){scanAttrs(c);apply(c);});}
  }
  var mo=new MutationObserver(function(ls){for(var i=0;i<ls.length;i++){var m=ls[i];if(m.type==="childList"){for(var j=0;j<m.addedNodes.length;j++)scan(m.addedNodes[j]);}else if(m.type==="attributes"&&m.target){scanAttrs(m.target);apply(m.target);}}});
  mo.observe(document.documentElement||document,{childList:true,subtree:true,attributes:true,attributeFilter:["src","href","xlink:href","srcset","poster","style","data-rcx-src","data-rcx-style"]});
  window.__rcxFeedChunk=function(id,path,mime,b64,done){
    var bin=atob(b64),arr=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);
    if(!chunks[id])chunks[id]=[];chunks[id].push(arr);
    if(done){var parts=chunks[id];delete chunks[id];var total=0;for(var j=0;j<parts.length;j++)total+=parts[j].length;var merged=new Uint8Array(total),off=0;for(var k=0;k<parts.length;k++){merged.set(parts[k],off);off+=parts[k].length;}var key=norm(path);if(!key)return;if(mime==="text/css"){cssRaw.push({path:key,text:new TextDecoder().decode(merged)});return;}var u=URL.createObjectURL(new Blob([merged.buffer],{type:mime}));created.push(u);urls[key]=u;}
  };
  window.__rcxFlushAssets=flush;
  origWinAdd("pagehide",function(){for(var i=0;i<created.length;i++){try{URL.revokeObjectURL(created[i]);}catch(_){}}created.length=0;});
})();</script>''';

String prepareMobileEnhancedPreviewHtml(String rawHtml) {
  final rewritten = _rewriteStaticRefsOutsideCode(rawHtml);
  final injection =
      '<meta name="referrer" content="no-referrer">'
      '<meta http-equiv="Content-Security-Policy" content="${_escapeAttr(htmlPreviewCsp)}">'
      '$_bootstrapScript';
  final headRe = RegExp(r'<head\b[^>]*>', caseSensitive: false);
  if (headRe.hasMatch(rewritten)) {
    return rewritten.replaceFirstMapped(headRe, (m) => '${m.group(0)}$injection');
  }
  final htmlRe = RegExp(r'<html\b[^>]*>', caseSensitive: false);
  if (htmlRe.hasMatch(rewritten)) {
    return rewritten.replaceFirstMapped(
      htmlRe,
      (m) => '${m.group(0)}<head>$injection</head>',
    );
  }
  return '<!DOCTYPE html><html><head>$injection</head><body>$rewritten</body></html>';
}

/// 生成单块 JS 注入调用（单块上限 192 KiB 原始字节 ≈ 256 KiB Base64），避免一次性拼接大字符串进 loadHtmlString。
List<String> buildAssetFeedScripts({
  required String id,
  required String path,
  required String mime,
  required List<int> bytes,
  int chunkSize = 192 * 1024,
}) {
  final safeId = jsonEncode(id);
  final safePath = jsonEncode(path);
  final safeMime = jsonEncode(mime);
  if (bytes.isEmpty) {
    return ['window.__rcxFeedChunk($safeId,$safePath,$safeMime,"",true);'];
  }
  final scripts = <String>[];
  for (var offset = 0; offset < bytes.length; offset += chunkSize) {
    final end = (offset + chunkSize < bytes.length)
        ? offset + chunkSize
        : bytes.length;
    final b64 = base64Encode(bytes.sublist(offset, end));
    final done = end >= bytes.length;
    scripts.add(
      'window.__rcxFeedChunk($safeId,$safePath,$safeMime,${jsonEncode(b64)},$done);',
    );
  }
  return scripts;
}
