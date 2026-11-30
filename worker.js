'use strict';
const dec=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}),enc=new TextEncoder();
const marks=/[\u200B\u2060\uFEFF]/gu;
const crcTable=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i>>>0});
function crc(b){let c=0xffffffff;for(const x of b)c=crcTable[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0}
function join(parts){const out=new Uint8Array(parts.reduce((n,b)=>n+b.length,0));let p=0;for(const b of parts){out.set(b,p);p+=b.length}return out}
async function unpack(b,method,size){if(size>8*1024*1024)throw Error('Служебная часть слишком велика');if(method===0){if(b.length!==size)throw Error('Размер ZIP не совпадает');return b}if(method!==8)throw Error('Метод сжатия не поддерживается');const reader=new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();let n=0,parts=[];try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>size)throw Error('Размер ZIP превышен');parts.push(value)}}finally{await reader.cancel()}if(n!==size)throw Error('Размер ZIP не совпадает');return join(parts)}

function imagePrivacy(b,name){
const ext=name.split('.').pop().toLowerCase(),parts=[];let count=0;
if(ext==='png'){
if(b.length<8||![137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v))throw Error('PNG: неверная сигнатура');
const d=new DataView(b.buffer,b.byteOffset,b.byteLength);parts.push(b.subarray(0,8));let p=8,ended=false;
while(p+12<=b.length){const n=d.getUint32(p),end=p+12+n;if(end>b.length)throw Error('PNG: неверная длина');const type=String.fromCharCode(...b.subarray(p+4,p+8));if(crc(b.subarray(p+4,end-4))!==d.getUint32(end-4))throw Error('PNG: ошибка CRC');if(['tEXt','zTXt','iTXt','eXIf','caBX'].includes(type))count++;else parts.push(b.subarray(p,end));p=end;if(type==='IEND'){ended=true;break}}
if(!ended||p!==b.length)throw Error('PNG: неверное завершение');return {count,bytes:count?join(parts):b};
}
if(ext==='jpg'||ext==='jpeg'){
if(b[0]!==255||b[1]!==216)throw Error('JPEG: неверная сигнатура');parts.push(b.subarray(0,2));let p=2,ended=false;
while(p<b.length){const start=p;if(b[p++]!==255)throw Error('JPEG: неверный маркер');while(b[p]===255)p++;const marker=b[p++];if(marker===218){if(p+2>b.length||b[b.length-2]!==255||b[b.length-1]!==217)throw Error('JPEG: неверный поток');parts.push(b.subarray(start));ended=true;break}if(marker===217){parts.push(b.subarray(start));ended=p===b.length;break}if(p+2>b.length)throw Error('JPEG: неверная длина');const n=(b[p]<<8)|b[p+1],end=p+n;if(n<2||end>b.length)throw Error('JPEG: неверная длина');const id=String.fromCharCode(...b.subarray(p+2,Math.min(end,p+42)));if(marker===254||marker===235&&id.startsWith('JP')||marker===225&&(id.startsWith('http://ns.adobe.com/')||id.startsWith('Exif')&&!id.includes('Orientation'))) {
 // EXIF can affect display orientation; retain it unless a future parser proves it safe.
 if(marker===225&&id.startsWith('Exif'))parts.push(b.subarray(start,end));else count++;
}else parts.push(b.subarray(start,end));p=end;}
if(!ended)throw Error('JPEG: неверное завершение');return {count,bytes:count?join(parts):b};
}
return {count:0,bytes:b};
}

function signalScore(counts, explicit=false){
return explicit?100:Math.min(100,counts.reduce((sum,n,i)=>sum+(n>0?(i===3?15:5):0),0));
}
function textSignals(text){
const patterns=[/\u200B/gu,/\u2060/gu,/\uFEFF/gu,/\u2014/gu];
const counts=patterns.map(r=>(text.match(r)||[]).length);
return {counts,score:signalScore(counts),explicit:false};
}

function replaceDash(s){return s.replace(/\u2014|&#0*8212;|&#x0*2014;/gi,'\u2013')}
function normalizedText(s){return s.replace(/[\u200B\u2060\uFEFF\u00AD]/gu,'').replace(/[\u2000-\u200A\u202F\u205F\u3000]/gu,' ')}

async function office(buffer,mode,ext,profile='safe'){const bytes=new Uint8Array(buffer),d=new DataView(buffer);let e=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(d.getUint32(i,true)===0x06054b50&&i+22+d.getUint16(i+20,true)===bytes.length){e=i;break}if(e<0)throw Error('Некорректный ZIP');const n=d.getUint16(e+10,true),start=d.getUint32(e+16,true);if(n===65535||n>5000||d.getUint16(e+4,true)||d.getUint16(e+6,true)||d.getUint16(e+8,true)!==n||start+d.getUint32(e+12,true)!==e)throw Error('Неподдерживаемая структура ZIP');let p=start,entries=[],seen=new Set();for(let i=0;i<n;i++){if(p+46>e||d.getUint32(p,true)!==0x02014b50)throw Error('Некорректный каталог');const flags=d.getUint16(p+8,true),method=d.getUint16(p+10,true),cs=d.getUint32(p+20,true),size=d.getUint32(p+24,true),nl=d.getUint16(p+28,true),xl=d.getUint16(p+30,true),cl=d.getUint16(p+32,true),off=d.getUint32(p+42,true),end=p+46+nl+xl+cl;if(end>e||off+30>start||d.getUint32(off,true)!==0x04034b50||flags&1||cs===0xffffffff||size===0xffffffff||d.getUint16(p+34,true))throw Error('ZIP защищен или не поддерживается');const name=dec.decode(bytes.subarray(p+46,p+46+nl));if(seen.has(name))throw Error('Повторяющиеся части ZIP');seen.add(name);const pos=off+30+d.getUint16(off+26,true)+d.getUint16(off+28,true);if(pos+cs>start||d.getUint16(off+8,true)!==method)throw Error('Некорректная часть ZIP');entries.push({name,method,size,cs,flags,off,pos,central:bytes.slice(p,end),crc:d.getUint32(p+16,true)});p=end}
if(p!==e||!seen.has('[Content_Types].xml')||!seen.has({docx:'word/document.xml',xlsx:'xl/workbook.xml',pptx:'ppt/presentation.xml'}[ext]))throw Error('Не является поддерживаемым Office-файлом');
if(entries.some(x=>/(^|\/)_xmlsignatures\/|vbaProject\.bin$/i.test(x.name)))throw Error('Документы с подписью или макросами не обрабатываются');
const targets=entries.filter(x=>['docProps/core.xml','docProps/app.xml'].includes(x.name));let total=0;const fields=[];let explicit=false;
for(const x of targets){const raw=await unpack(bytes.subarray(x.pos,x.pos+x.cs),x.method,x.size);if(crc(raw)!==x.crc)throw Error('Ошибка CRC');let xml=dec.decode(raw);if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('Неподдерживаемый XML');const re=x.name.endsWith('core.xml')?/<(dc:creator|cp:lastModifiedBy|dc:description|cp:keywords|dc:subject|cp:category)\b[^<>]*>([\s\S]*?)<\/\1\s*>/g:/<((?:[A-Za-z_][\w.-]*:)?(?:Application|Company|Manager))\b[^<>]*>([\s\S]*?)<\/\1\s*>/g;const before=xml;xml=xml.replace(re,(all,tag,value)=>{if(!value.trim())return all;total++;fields.push(tag);if(/^(?:dc:creator|cp:lastModifiedBy|(?:[\w.-]+:)?Application)$/.test(tag)&&/^(?:ChatGPT|OpenAI|Claude|Anthropic|Google Gemini|Gemini|Microsoft Copilot)(?:\s|$)/i.test(value.trim()))explicit=true;return mode==='clean'?all.slice(0,all.indexOf('>')+1)+'</'+tag+'>':all});if(mode==='clean'&&xml!==before)x.replacement=enc.encode(xml)}
const candidates=entries.filter(x=>/^(?:customXml\/|docProps\/custom\.xml$|(?:word|xl|ppt)\/webextensions\/)/i.test(x.name));
const removed=new Set(profile==='extended'&&mode==='clean'?candidates.map(x=>x.name):[]);
function attr(tag,key){const m=tag.match(new RegExp('\\b'+key+'\\s*=\\s*(["\\\'])(.*?)\\1'));return m?m[2].replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&apos;/g,"'"):null}
function resolveTarget(rel,target){if(!target||target.includes('\\')||target.includes('?')||target.includes('#'))return null;try{target=decodeURIComponent(target)}catch{return null}const base=rel==='_rels/.rels'?'':rel.replace(/(?:^|\/)_rels\/[^/]+\.rels$/,'/');const seg=(target.startsWith('/')?target.slice(1):base+target).split('/'),out=[];for(const p of seg){if(!p||p==='.')continue;if(p==='..'){if(!out.length)return null;out.pop()}else out.push(p)}return out.join('/')}
let pruned=0;
if(removed.size){
for(const x of entries){if(removed.has(x.name))continue;if(x.name!=='[Content_Types].xml'&&!x.name.endsWith('.rels'))continue;const raw=await unpack(bytes.subarray(x.pos,x.pos+x.cs),x.method,x.size);if(crc(raw)!==x.crc)throw Error('Ошибка CRC');const before=dec.decode(raw);if(/<!DOCTYPE|<!ENTITY/i.test(before))throw Error('Неподдерживаемый XML');const re=x.name==='[Content_Types].xml'?/<(?:[\w.-]+:)?Override\b[^<>]*\/\s*>/g:/<(?:[\w.-]+:)?Relationship\b[^<>]*\/\s*>/g;const after=before.replace(re,tag=>{let target;if(x.name==='[Content_Types].xml'){target=attr(tag,'PartName');if(target)target=resolveTarget('_rels/.rels',target)}else{if((attr(tag,'TargetMode')||'').toLowerCase()==='external')return tag;target=resolveTarget(x.name,attr(tag,'Target'))}if(target&&removed.has(target)){pruned++;return ''}return tag});if(after!==before)x.replacement=enc.encode(after)}
}

let imageCount=0,textCount=0,skipped=0,expanded=0;const observed=[0,0,0,0];
{
for(const x of entries){
if(removed.has(x.name))continue;
const media=/^(?:word|xl|ppt)\/media\/.+\.(?:png|jpe?g)$/i.test(x.name);
const textPart=ext==='docx'?/^word\/(?:document|header\d+|footer\d+|footnotes|endnotes|comments)\.xml$/.test(x.name):ext==='xlsx'?/^xl\/(?:sharedStrings|worksheets\/sheet\d+)\.xml$/.test(x.name):/^ppt\/(?:slides\/slide\d+|notesSlides\/notesSlide\d+|slideMasters\/slideMaster\d+|slideLayouts\/slideLayout\d+)\.xml$/.test(x.name);
if(!media&&!textPart)continue;
if(x.size>8*1024*1024||expanded+x.size>64*1024*1024){skipped++;continue}expanded+=x.size;
const raw=await unpack(bytes.subarray(x.pos,x.pos+x.cs),x.method,x.size);if(crc(raw)!==x.crc)throw Error('Ошибка CRC');
if(media){try{const result=imagePrivacy(raw,x.name);imageCount+=result.count;if(mode==='clean'&&profile==='extended'&&result.count)x.replacement=result.bytes}catch{skipped++}continue}
const before=dec.decode(raw);if(/<!DOCTYPE|<!ENTITY/i.test(before)){skipped++;continue}
const re=ext==='docx'?/<w:t\b[^<>]*>([^<>]*)<\/w:t\s*>/g:ext==='pptx'?/<a:t\b[^<>]*>([^<>]*)<\/a:t\s*>/g:/<(?:[A-Za-z_][\w.-]*:)?t\b[^<>]*>([^<>]*)<\/(?:[A-Za-z_][\w.-]*:)?t\s*>/g;
const transform=(v)=>{const sig=textSignals(v.replace(/&#0*8212;|&#x0*2014;/gi,'\u2014'));sig.counts.forEach((n,i)=>observed[i]+=n);const next=replaceDash(profile==='extended'?normalizedText(v):v);if(next!==v)textCount++;return next};
const after=before.replace(re,(all,v)=>{const next=transform(v);return all.slice(0,all.indexOf('>')+1)+next+all.slice(all.lastIndexOf('<'))});
if(mode==='clean'&&after!==before)x.replacement=enc.encode(after);
}}
const score=signalScore(observed,explicit);const signals={score,counts:observed,explicit,partial:skipped>0};
const report='Режим: '+(profile==='extended'?'расширенный':'безопасный')+'\nЗаполненные стандартные свойства: '+total+(mode==='clean'?'. Очищены.':'.')+(fields.length?'\nПоля: '+fields.join(', '):'')+'\nДополнительные части: '+candidates.length+(removed.size?'. Удалено: '+removed.size+'; удалено ссылок и деклараций: '+pruned:'. Не изменены.')+'\nВстроенные изображения: '+imageCount+' удаляемых блоков метаданных (PNG, JPEG; EXIF JPEG сохранен для ориентации).\nТекстовые фрагменты с заменами: '+textCount+'; пропущено частей: '+skipped+'.\nЗаголовок, AppVersion, формулы и стили не редактируются. Расширенный режим может нарушить связи с надстройками и пользовательскими данными.\nЭто не определение происхождения ИИ.';
if(mode!=='clean')return {report,signals};
if(!total&&!removed.size&&!entries.some(x=>x.replacement))return {report,signals,output:bytes.slice()};
const sorted=[...entries].sort((a,b)=>a.off-b.off);if(sorted[0].off!==0)throw Error('ZIP с префиксом не поддерживается');const locals=[],centrals=[];let offset=0;
for(let i=0;i<sorted.length;i++){const x=sorted[i],end=i+1<sorted.length?sorted[i+1].off:start;if(end<x.pos+x.cs)throw Error('Перекрытие частей ZIP');if(removed.has(x.name))continue;x.newOff=offset;let local;if(x.replacement){const b=x.replacement,head=bytes.slice(x.off,x.pos),v=new DataView(head.buffer),c=new DataView(x.central.buffer);const flags=x.flags&~8;v.setUint16(6,flags,true);v.setUint16(8,0,true);v.setUint32(14,crc(b),true);v.setUint32(18,b.length,true);v.setUint32(22,b.length,true);c.setUint16(8,flags,true);c.setUint16(10,0,true);c.setUint32(16,crc(b),true);c.setUint32(20,b.length,true);c.setUint32(24,b.length,true);local=join([head,b]);}else local=bytes.slice(x.off,end);locals.push(local);offset+=local.length;}
let centralSize=0;for(const x of entries){if(removed.has(x.name))continue;new DataView(x.central.buffer).setUint32(42,x.newOff,true);centrals.push(x.central);centralSize+=x.central.length}const tail=bytes.slice(e),tv=new DataView(tail.buffer);tv.setUint16(8,centrals.length,true);tv.setUint16(10,centrals.length,true);tv.setUint32(12,centralSize,true);tv.setUint32(16,offset,true);return {report,signals,output:join([...locals,...centrals,tail])}}
self.onmessage=async({data:{buffer,name,mode,profile}})=>{try{const ext=name.split('.').pop().toLowerCase();let r;if(['docx','xlsx','pptx'].includes(ext))r=await office(buffer,mode,ext,profile);else{if(!['txt','md','csv'].includes(ext))throw Error('Формат не поддерживается');const text=dec.decode(buffer);if(text.includes('\0'))throw Error('Двоичный файл');const count=(text.match(marks)||[]).length;r={signals:textSignals(text),report:'Невидимые символы U+200B, U+2060, U+FEFF: '+count+'. Они могут быть легитимными.'};if(mode==='clean')r.output=enc.encode(text.replace(marks,'').replace(/\u2014/g,'\u2013'));}self.postMessage(r,r.output?[r.output.buffer]:[])}catch(e){self.postMessage({error:e.message})}finally{new Uint8Array(buffer).fill(0)}};
