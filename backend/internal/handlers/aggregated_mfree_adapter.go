package handlers

import (
	"context"
	"encoding/json"
	"log/slog"
)

// buildMFreeProbeJS builds a JS snippet that probes a plugin for a given
// function name (e.g. "getTopLists").  It tries four strategies:
//   L1 – module.exports.<fn>
//   L2 – scan every key on globalThis whose value is a non‑primitive object
//        and call obj.<fn>() if found
//   L3 – globalThis.onHTTPRequest(path, query)
//   L4 – no function found
func buildMFreeProbeJS(fnName, httpPath, extraQuery string) string {
	// extraQuery is injected as a JS object literal (e.g. `{tag:_tag}`)
	// when empty we pass `{}`.
	q := extraQuery
	if q == "" {
		q = "{}"
	}
	// We use a helper __mfree_probe_obj that takes a candidate object and
	// the method name, calls it, and returns the result.
	return `(async()=>{try{
// helper: if obj has async fnName, call it and return [{title,data}]
var __mfree_call=async function(obj,fn){try{
  if(obj&&typeof obj[fn]==='function'){
    var r=await obj[fn]();
    if(Array.isArray(r)){return r;}
    if(r&&Array.isArray(r.data)){return r.data;}
    if(r&&Array.isArray(r.musicList)){return r.musicList;}
  }
}catch(e){}
return null;
};

// L1 – module.exports
var d=await __mfree_call(typeof module!=='undefined'&&module.exports, '` + fnName + `');
if(d){return JSON.stringify({ok:true,src:'mfree',data:d});}

// L2 – scan globalThis for any object that exposes fnName
var keys=Object.keys(globalThis);
for(var i=0;i<keys.length;i++){
  var k=keys[i];
  if(k==='module'||k==='exports'||k==='require'||k==='globalThis'||
     k==='__require_cache'||k==='__execjs_pending'||k==='__execjs_done'||
     k==='__execjs_value'||k==='__execjs_error'||k==='sleep'||
     k==='setTimeout'||k==='setInterval'||k==='clearTimeout'||k==='clearInterval'||
     k==='fetch'||k==='console'||k==='Math'||k==='JSON'||k==='Date'||
     k==='Object'||k==='Array'||k==='String'||k==='Number'||k==='Boolean'||
     k==='Function'||k==='RegExp'||k==='Error'||k==='Promise'||
     k==='Map'||k==='Set'||k==='WeakMap'||k==='WeakSet'||
     k==='Symbol'||k==='parseInt'||k==='parseFloat'||k==='isNaN'||k==='isFinite'||
     k==='encodeURI'||k==='encodeURIComponent'||k==='decodeURI'||k==='decodeURIComponent'||
     k==='eval'||k==='undefined'||k==='NaN'||k==='Infinity'||
     k==='Int8Array'||k==='Uint8Array'||k==='Uint8ClampedArray'||
     k==='Int16Array'||k==='Uint16Array'||k==='Int32Array'||k==='Uint32Array'||
     k==='Float32Array'||k==='Float64Array'||k==='ArrayBuffer'||
     k==='DataView'||k==='SharedArrayBuffer'||k==='Atomics'||
     k==='BigInt'||k==='BigInt64Array'||k==='BigUint64Array'||
     k==='Proxy'||k==='Reflect'||k==='Intl'||
     k==='AggregateError'||k==='EvalError'||k==='RangeError'||
     k==='ReferenceError'||k==='SyntaxError'||k==='TypeError'||k==='URIError'||
     k==='escape'||k==='unescape'||
     k.indexOf('$')===0||k.indexOf('_0x')===0||k.indexOf('axon')===0||
     k==='songloft'||k==='__go_bridge'||k==='__callBridge'||k==='__bridgeCallback'||
     k==='__dispatchHTTP'||k==='__dispatchWebSocket'||
     k==='__dispatchPlayEvent'||k==='__dispatchNetData'||
     k==='__dispatchWSOpen'||k==='__dispatchWSMessage'||k==='__dispatchWSClose'
  ){continue;}
  var val=globalThis[k];
  if(!val||typeof val!=='object'||Array.isArray(val)){continue;}
  // skip built-in constructors / native objects
  if(val===Object.prototype||val===Array.prototype||val===Function.prototype){continue;}
  if(typeof val.then==='function'){continue;} // Promise-like
  d=await __mfree_call(val,'` + fnName + `');
  if(d){return JSON.stringify({ok:true,src:'mfree_scan:'+k,data:d});}
}

// L3 – Music Pro protocol
if(typeof globalThis.onHTTPRequest==='function'){
  var resp=await globalThis.onHTTPRequest({method:'GET',path:'` + httpPath + `',query:` + q + `});
  if(resp&&resp.body){
    try{
      var parsed=JSON.parse(resp.body);
      if(parsed&&typeof parsed==='object'&&parsed.error){return JSON.stringify({ok:false,reason:'mpro_error:'+parsed.error});}
      var list=parsed&&(parsed.data||parsed);
      if(Array.isArray(list)){return JSON.stringify({ok:true,src:'mpro',data:list});}
      return JSON.stringify({ok:false,reason:'mpro_data_not_array'});
    }catch(e){return JSON.stringify({ok:false,reason:'mpro_body_parse_err'});}
  }
  return JSON.stringify({ok:false,reason:'mpro_no_body'});
}
return JSON.stringify({ok:false,reason:'no_` + fnName + `_no_onHTTPRequest'});
}catch(e){return JSON.stringify({ok:false,reason:String(e&&e.message||e)});}})()`
}

// tryMFreeTopLists: 兜底调用 plugin，4 层 fallback:
//  1. module.exports.getTopLists()
//  2. 扫描 globalThis 上的任意 object，调用其 getTopLists()
//  3. globalThis.onHTTPRequest({method,path,query})
//  4. 无函数 → 返回 false
func (h *AggregatedRecommendHandler) tryMFreeTopLists(ctx context.Context, entryPath string) (json.RawMessage, bool) {
	mfreeJS := buildMFreeProbeJS("getTopLists", "/toplists", "")
	res, err := h.pluginManager.JSEnvManager().ExecuteJS(ctx, "jsplugin-"+entryPath, mfreeJS, 8000)
	if err != nil || res == nil {
		slog.Debug("mfree adapter getTopLists: execute failed", "entryPath", entryPath, "error", err)
		return nil, false
	}
	var wrapper struct {
		OK     bool            `json:"ok"`
		Data   json.RawMessage `json:"data"`
		Reason string          `json:"reason"`
	}
	if err := json.Unmarshal([]byte(res.Result), &wrapper); err != nil || !wrapper.OK {
		slog.Info("mfree adapter getTopLists: plugin returned no data", "entryPath", entryPath, "reason", wrapper.Reason)
		return nil, false
	}
	slog.Info("mfree adapter getTopLists: success", "entryPath", entryPath, "src", wrapper.Reason, "dataLen", len(wrapper.Data))
	return wrapper.Data, true
}

func (h *AggregatedRecommendHandler) tryMFreeSheetTags(ctx context.Context, entryPath string) (json.RawMessage, bool) {
	jsCode := buildMFreeProbeJS("getRecommendSheetTags", "/sheet-tags", "")
	res, err := h.pluginManager.JSEnvManager().ExecuteJS(ctx, "jsplugin-"+entryPath, jsCode, 8000)
	if err != nil || res == nil {
		return nil, false
	}
	var wrapper struct {
		OK     bool            `json:"ok"`
		Data   json.RawMessage `json:"data"`
		Reason string          `json:"reason"`
	}
	if err := json.Unmarshal([]byte(res.Result), &wrapper); err != nil || !wrapper.OK {
		slog.Info("mfree adapter getRecommendSheetTags: no data", "entryPath", entryPath, "reason", wrapper.Reason)
		return nil, false
	}
	return wrapper.Data, true
}

func (h *AggregatedRecommendHandler) tryMFreeSheetsByTag(ctx context.Context, entryPath, tagJSON string) (json.RawMessage, bool) {
	jsCode := buildMFreeProbeJS("getRecommendSheetsByTag", "/sheets-by-tag", "{tag:_tag}")
	jsCode = `(async()=>{try{var _tag=` + tagJSON + `;` + jsCode[9:] // strip initial (async()=>{try{
	res, err := h.pluginManager.JSEnvManager().ExecuteJS(ctx, "jsplugin-"+entryPath, jsCode, 10000)
	if err != nil || res == nil {
		return nil, false
	}
	var wrapper struct {
		OK     bool            `json:"ok"`
		Data   json.RawMessage `json:"data"`
		Reason string          `json:"reason"`
	}
	if err := json.Unmarshal([]byte(res.Result), &wrapper); err != nil || !wrapper.OK {
		slog.Info("mfree adapter getRecommendSheetsByTag: no data", "entryPath", entryPath, "reason", wrapper.Reason)
		return nil, false
	}
	return wrapper.Data, true
}

func (h *AggregatedRecommendHandler) tryMFreeTopListDetail(ctx context.Context, entryPath, idJSON string) (json.RawMessage, bool) {
	jsCode := `(async()=>{try{var _id=` + idJSON + `;
var __mfree_call_detail=async function(obj,fn,_id){try{
  if(obj&&typeof obj[fn]==='function'){
    var r=await obj[fn](_id);
    if(Array.isArray(r)){return r;}
    if(r&&Array.isArray(r.musicList)){return r.musicList;}
    if(r&&Array.isArray(r.data)){return r.data;}
  }
}catch(e){} return null;};
// L1
var m=typeof module!=='undefined'&&module.exports;
var d=await __mfree_call_detail(m,'getTopListDetail',_id);
if(d){return JSON.stringify({ok:true,src:'mfree',data:d});}
// L2 – scan globalThis
var keys=Object.keys(globalThis);
for(var i=0;i<keys.length;i++){var k=keys[i];
  if(k==='module'||k==='exports'||k==='require'||k==='globalThis'||
     k.indexOf('__')===0||k==='sleep'||k==='setTimeout'||k==='setInterval'||
     k==='clearTimeout'||k==='clearInterval'||k==='fetch'||k==='console'||
     k==='Math'||k==='JSON'||k==='Date'||k==='Object'||k==='Array'||
     k==='String'||k==='Number'||k==='Boolean'||k==='Function'||
     k==='RegExp'||k==='Error'||k==='Promise'||k==='Map'||k==='Set'||
     k==='WeakMap'||k==='WeakSet'||k==='Symbol'||
     k==='parseInt'||k==='parseFloat'||k==='isNaN'||k==='isFinite'||
     k==='encodeURI'||k==='encodeURIComponent'||k==='decodeURI'||k==='decodeURIComponent'||
     k==='eval'||k==='undefined'||k==='NaN'||k==='Infinity'||
     k.indexOf('Int')===0||k.indexOf('Uint')===0||k.indexOf('Float')===0||
     k==='ArrayBuffer'||k==='DataView'||k==='SharedArrayBuffer'||k==='Atomics'||
     k==='BigInt'||k.indexOf('Big')===0||k==='Proxy'||k==='Reflect'||
     k==='Intl'||k==='AggregateError'||k==='EvalError'||
     k==='RangeError'||k==='ReferenceError'||k==='SyntaxError'||
     k==='TypeError'||k==='URIError'||k==='escape'||k==='unescape'||
     k==='songloft'||k.indexOf('__go_')===0||k.indexOf('__call')===0||
     k.indexOf('__bridge')===0||k.indexOf('__dispatch')===0
  ){continue;}
  var val=globalThis[k];
  if(!val||typeof val!=='object'||Array.isArray(val)){continue;}
  if(val===Object.prototype||val===Array.prototype||val===Function.prototype){continue;}
  if(typeof val.then==='function'){continue;}
  d=await __mfree_call_detail(val,'getTopListDetail',_id);
  if(d){return JSON.stringify({ok:true,src:'mfree_scan:'+k,data:d});}
}
// L3 – Music Pro
if(typeof globalThis.onHTTPRequest==='function'){
  var resp=await globalThis.onHTTPRequest({method:'GET',path:'/toplist/'+encodeURIComponent(_id.id||_id),query:{}});
  if(resp&&resp.body){
    try{
      var parsed=JSON.parse(resp.body);
      if(parsed&&typeof parsed==='object'&&parsed.error){return JSON.stringify({ok:false,reason:'mpro_error:'+parsed.error});}
      var list=parsed.musicList||parsed.data||parsed;
      if(Array.isArray(list)){return JSON.stringify({ok:true,src:'mpro',data:list});}
      return JSON.stringify({ok:false,reason:'mpro_data_not_array'});
    }catch(e){return JSON.stringify({ok:false,reason:'mpro_body_parse_err'});}
  }
  return JSON.stringify({ok:false,reason:'mpro_no_body'});
}
return JSON.stringify({ok:false,reason:'no_getTopListDetail'});
}catch(e){return JSON.stringify({ok:false,reason:String(e&&e.message||e)});}})()`
	res, err := h.pluginManager.JSEnvManager().ExecuteJS(ctx, "jsplugin-"+entryPath, jsCode, 15000)
	if err != nil || res == nil {
		return nil, false
	}
	var wrapper struct {
		OK     bool            `json:"ok"`
		Data   json.RawMessage `json:"data"`
		Reason string          `json:"reason"`
	}
	if err := json.Unmarshal([]byte(res.Result), &wrapper); err != nil || !wrapper.OK {
		return nil, false
	}
	return wrapper.Data, true
}

func (h *AggregatedRecommendHandler) tryMFreeSheetDetail(ctx context.Context, entryPath, idJSON string) (json.RawMessage, bool) {
	// Use inline JS with L1/L2/L3 scan for getMusicSheetInfo
	jsCode := `(async()=>{try{var _id=` + idJSON + `;
var __mfree_call_sheet=async function(obj,fn,_id,page){try{
  if(obj&&typeof obj[fn]==='function'){
    var r=await obj[fn](_id,page||1);
    if(Array.isArray(r)){return r;}
    if(r&&Array.isArray(r.musicList)){return r.musicList;}
    if(r&&Array.isArray(r.data)){return r.data;}
  }
}catch(e){} return null;};
var m=typeof module!=='undefined'&&module.exports;
var d=await __mfree_call_sheet(m,'getMusicSheetInfo',_id,1);
if(d){return JSON.stringify({ok:true,src:'mfree',data:d});}
var keys=Object.keys(globalThis);
for(var i=0;i<keys.length;i++){var k=keys[i];
  if(k==='module'||k==='exports'||k==='require'||k==='globalThis'||
     k.indexOf('__')===0||k==='sleep'||k==='setTimeout'||k==='setInterval'||
     k==='clearTimeout'||k==='clearInterval'||k==='fetch'||k==='console'||
     k==='Math'||k==='JSON'||k==='Date'||k==='Object'||k==='Array'||
     k==='String'||k==='Number'||k==='Boolean'||k==='Function'||
     k==='RegExp'||k==='Error'||k==='Promise'||k==='Map'||k==='Set'||
     k==='WeakMap'||k==='WeakSet'||k==='Symbol'||
     k==='parseInt'||k==='parseFloat'||k==='isNaN'||k==='isFinite'||
     k==='encodeURI'||k==='encodeURIComponent'||k==='decodeURI'||k==='decodeURIComponent'||
     k==='eval'||k==='undefined'||k==='NaN'||k==='Infinity'||
     k.indexOf('Int')===0||k.indexOf('Uint')===0||k.indexOf('Float')===0||
     k==='ArrayBuffer'||k==='DataView'||k==='SharedArrayBuffer'||k==='Atomics'||
     k==='BigInt'||k.indexOf('Big')===0||k==='Proxy'||k==='Reflect'||
     k==='Intl'||k==='AggregateError'||k==='EvalError'||
     k==='RangeError'||k==='ReferenceError'||k==='SyntaxError'||
     k==='TypeError'||k==='URIError'||k==='escape'||k==='unescape'||
     k==='songloft'||k.indexOf('__go_')===0||k.indexOf('__call')===0||
     k.indexOf('__bridge')===0||k.indexOf('__dispatch')===0
  ){continue;}
  var val=globalThis[k];
  if(!val||typeof val!=='object'||Array.isArray(val)){continue;}
  if(val===Object.prototype||val===Array.prototype||val===Function.prototype){continue;}
  if(typeof val.then==='function'){continue;}
  d=await __mfree_call_sheet(val,'getMusicSheetInfo',_id,1);
  if(d){return JSON.stringify({ok:true,src:'mfree_scan:'+k,data:d});}
}
if(typeof globalThis.onHTTPRequest==='function'){
  var resp=await globalThis.onHTTPRequest({method:'GET',path:'/sheet/'+encodeURIComponent(_id.id||_id),query:{}});
  if(resp&&resp.body){
    try{
      var parsed=JSON.parse(resp.body);
      if(parsed&&typeof parsed==='object'&&parsed.error){return JSON.stringify({ok:false,reason:'mpro_error:'+parsed.error});}
      var list=parsed.musicList||parsed.data||parsed;
      if(Array.isArray(list)){return JSON.stringify({ok:true,src:'mpro',data:list});}
      return JSON.stringify({ok:false,reason:'mpro_data_not_array'});
    }catch(e){return JSON.stringify({ok:false,reason:'mpro_body_parse_err'});}
  }
  return JSON.stringify({ok:false,reason:'mpro_no_body'});
}
return JSON.stringify({ok:false,reason:'no_getMusicSheetInfo'});
}catch(e){return JSON.stringify({ok:false,reason:String(e&&e.message||e)});}})()`
	res, err := h.pluginManager.JSEnvManager().ExecuteJS(ctx, "jsplugin-"+entryPath, jsCode, 15000)
	if err != nil || res == nil {
		return nil, false
	}
	var wrapper struct {
		OK     bool            `json:"ok"`
		Data   json.RawMessage `json:"data"`
		Reason string          `json:"reason"`
	}
	if err := json.Unmarshal([]byte(res.Result), &wrapper); err != nil || !wrapper.OK {
		return nil, false
	}
	return wrapper.Data, true
}

// tryMFreeLyric 通过 QuickJS 调用 plugin 的 getLyric 或 onHTTPRequest('/lyric')
// 获取歌词文本（LRC 格式）。
//
// 4 层 fallback（与 buildMFreeProbeJS 一致）：
//  L1 – module.exports.getLyric({id, platform})
//  L2 – 扫描 globalThis 上任意 object，调用其 getLyric({id, platform})
//  L3 – globalThis.onHTTPRequest({path:'/lyric', query:{id, platform}})
//  L4 – 无函数 → 返 ("", false)
//
// 返回的 LRC 文本可能为空字符串（plugin 实装了 getLyric 但查不到歌词）。
func (h *AggregatedRecommendHandler) tryMFreeLyric(ctx context.Context, entryPath, platform, songID string) (string, bool) {
	// 构造 JS：传入 songID/platform，按 4 层 fallback 尝试取 lyric 文本。
	// 注意：getLyric 的返回值可能是 string（LRC 文本）或 {lyric: "..."} 对象，
	// 这里两者都处理。
	jsCode := `(async()=>{try{
var _req={id:` + jsonQuote(songID) + `,platform:` + jsonQuote(platform) + `};
var __mfree_lyric=async function(obj,fn,_req){try{
  if(obj&&typeof obj[fn]==='function'){
    var r=await obj[fn](_req);
    if(typeof r==='string'){return r;}
    if(r&&typeof r==='object'){
      if(typeof r.lyric==='string'){return r.lyric;}
      if(typeof r.lrc==='string'){return r.lrc;}
      if(typeof r.lyrics==='string'){return r.lyrics;}
      if(r.data&&typeof r.data==='string'){return r.data;}
    }
  }
}catch(e){} return null;};
// L1 – module.exports
var m=typeof module!=='undefined'&&module.exports;
var d=await __mfree_lyric(m,'getLyric',_req);
if(d!==null){return JSON.stringify({ok:true,lrc:d});}
// L2 – scan globalThis for any object exposing getLyric
var keys=Object.keys(globalThis);
for(var i=0;i<keys.length;i++){var k=keys[i];
  if(k==='module'||k==='exports'||k==='require'||k==='globalThis'||
     k.indexOf('__')===0||k==='sleep'||k==='setTimeout'||k==='setInterval'||
     k==='clearTimeout'||k==='clearInterval'||k==='fetch'||k==='console'||
     k==='Math'||k==='JSON'||k==='Date'||k==='Object'||k==='Array'||
     k==='String'||k==='Number'||k==='Boolean'||k==='Function'||
     k==='RegExp'||k==='Error'||k==='Promise'||k==='Map'||k==='Set'||
     k==='WeakMap'||k==='WeakSet'||k==='Symbol'||
     k==='parseInt'||k==='parseFloat'||k==='isNaN'||k==='isFinite'||
     k==='encodeURI'||k==='encodeURIComponent'||k==='decodeURI'||k==='decodeURIComponent'||
     k==='eval'||k==='undefined'||k==='NaN'||k==='Infinity'||
     k.indexOf('Int')===0||k.indexOf('Uint')===0||k.indexOf('Float')===0||
     k==='ArrayBuffer'||k==='DataView'||k==='SharedArrayBuffer'||k==='Atomics'||
     k==='BigInt'||k.indexOf('Big')===0||k==='Proxy'||k==='Reflect'||
     k==='Intl'||k==='AggregateError'||k==='EvalError'||
     k==='RangeError'||k==='ReferenceError'||k==='SyntaxError'||
     k==='TypeError'||k==='URIError'||k==='escape'||k==='unescape'||
     k==='songloft'||k.indexOf('__go_')===0||k.indexOf('__call')===0||
     k.indexOf('__bridge')===0||k.indexOf('__dispatch')===0
  ){continue;}
  var val=globalThis[k];
  if(!val||typeof val!=='object'||Array.isArray(val)){continue;}
  if(val===Object.prototype||val===Array.prototype||val===Function.prototype){continue;}
  if(typeof val.then==='function'){continue;}
  d=await __mfree_lyric(val,'getLyric',_req);
  if(d!==null){return JSON.stringify({ok:true,lrc:d});}
}
// L3 – Music Pro protocol: onHTTPRequest('/lyric')
if(typeof globalThis.onHTTPRequest==='function'){
  var resp=await globalThis.onHTTPRequest({method:'GET',path:'/lyric',query:_req});
  if(resp&&resp.body){
    // body 可能是 LRC 文本（直接返），也可能是 JSON {lyric:"..."}
    var bodyStr=typeof resp.body==='string'?resp.body:JSON.stringify(resp.body);
    try{
      var parsed=JSON.parse(bodyStr);
      if(parsed&&typeof parsed==='object'){
        if(typeof parsed.lyric==='string'){return JSON.stringify({ok:true,lrc:parsed.lyric});}
        if(typeof parsed.lrc==='string'){return JSON.stringify({ok:true,lrc:parsed.lrc});}
        if(parsed&&typeof parsed.error){return JSON.stringify({ok:false,reason:'mpro_error:'+parsed.error});}
      }
    }catch(e){}
    // 非 JSON，当 LRC 文本直接用
    if(bodyStr&&bodyStr.length>0){return JSON.stringify({ok:true,lrc:bodyStr});}
  }
  return JSON.stringify({ok:false,reason:'mpro_no_body'});
}
return JSON.stringify({ok:false,reason:'no_getLyric'});
}catch(e){return JSON.stringify({ok:false,reason:String(e&&e.message||e)});}})()`
	res, err := h.pluginManager.JSEnvManager().ExecuteJS(ctx, "jsplugin-"+entryPath, jsCode, 10000)
	if err != nil || res == nil {
		slog.Debug("mfree adapter getLyric: execute failed", "entryPath", entryPath, "platform", platform, "songID", songID, "error", err)
		return "", false
	}
	var wrapper struct {
		OK   bool   `json:"ok"`
		LRC  string `json:"lrc"`
		Reason string `json:"reason"`
	}
	if err := json.Unmarshal([]byte(res.Result), &wrapper); err != nil || !wrapper.OK {
		slog.Info("mfree adapter getLyric: plugin returned no lyric", "entryPath", entryPath, "platform", platform, "songID", songID, "reason", wrapper.Reason)
		return "", false
	}
	slog.Info("mfree adapter getLyric: success", "entryPath", entryPath, "platform", platform, "songID", songID, "lrcLen", len(wrapper.LRC))
	return wrapper.LRC, true
}

// jsonQuote 返回一个 JSON 字符串字面量（含引号），用于安全拼接 JS 代码。
// 例如 jsonQuote("netease") -> "\"netease\""
func jsonQuote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}