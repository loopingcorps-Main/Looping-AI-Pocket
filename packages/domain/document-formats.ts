import {unzipSync,zipSync,strToU8} from 'fflate';
import {SaxesParser} from 'saxes';
import type {DocumentExtraction,DocumentExcerpt} from '../contracts/documents.ts';

const MAX_XML=8*1024*1024;
const MAX_TOTAL=24*1024*1024;
const MAX_EXCERPTS=300;
const MAX_TEXT=100_000;
type Element={name:string;attributes:Record<string,string>;children:(Element|string)[]};

function xml(bytes:Uint8Array):Element {
  if(bytes.length>MAX_XML)throw new Error('XML part exceeds analysis limit');
  const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const parser=new SaxesParser({xmlns:false});
  const stack:Element[]=[];
  let root:Element|undefined,nodes=0;
  parser.on('doctype',()=>{throw new Error('XML DTD is prohibited');});
  parser.on('opentag',tag=>{
    if(++nodes>100_000||stack.length>=48)throw new Error('XML complexity limit exceeded');
    const node:Element={name:tag.name,attributes:tag.attributes,children:[]};
    if(stack.length)stack.at(-1)!.children.push(node);else root=node;
    stack.push(node);
  });
  parser.on('text',text=>{if(stack.length)stack.at(-1)!.children.push(text);});
  parser.on('cdata',text=>{if(stack.length)stack.at(-1)!.children.push(text);});
  parser.on('closetag',()=>{stack.pop();});
  parser.write(source).close();
  if(!root)throw new Error('Missing XML root');
  return root;
}
const local=(name:string)=>name.split(':').at(-1)!;
function children(node:Element,name:string):Element[]{return node.children.filter((item):item is Element=>typeof item!=='string'&&local(item.name)===name);}
function descendants(node:Element,name:string):Element[]{
  const result:Element[]=[];
  for(const child of node.children)if(typeof child!=='string'){
    if(local(child.name)===name)result.push(child);
    else result.push(...descendants(child,name));
  }
  return result;
}
function text(node:Element):string{return node.children.map(child=>typeof child==='string'?child:text(child)).join('');}
function parts(bytes:Uint8Array,kind:'docx'|'xlsx'){
  let total=0,count=0;const names=new Set<string>();
  const files=unzipSync(bytes,{filter:entry=>{
    if(++count>2048||entry.name.startsWith('/')||entry.name.includes('\\')||entry.name.split('/').some(part=>part==='..')||names.has(entry.name))throw new Error('Unsafe Office archive');
    names.add(entry.name);
    if(/(?:vbaProject\.bin|ActiveX\/|embeddings\/)/i.test(entry.name))throw new Error('Active or embedded Office content is prohibited');
    const selected=kind==='docx'?entry.name==='word/document.xml':/^(xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml))$/.test(entry.name);
    if(!selected)return false;
    total+=entry.originalSize;
    if(entry.originalSize>MAX_XML||total>MAX_TOTAL)throw new Error('Office expansion limit exceeded');
    return true;
  }});
  if(Object.values(files).some(value=>value.length>MAX_XML))throw new Error('Office expansion limit exceeded');
  return (name:string)=>{const value=files[name];if(!value)throw new Error('Missing Office part: '+name);return xml(value);};
}
export function collectExcerpts(excerpts:Iterable<DocumentExcerpt>,warnings:string[]=[]):DocumentExtraction {
  const result:DocumentExcerpt[]=[];let size=0,truncated=false;
  for(const item of excerpts){
    const content=item.text.trim();if(!content)continue;
    // Long paragraphs/pages are split with an explicit continuation locator.
    for(let offset=0;offset<content.length;offset+=1200){
      const value=content.slice(offset,offset+1200);
      if(result.length>=MAX_EXCERPTS||size+value.length>MAX_TEXT){truncated=true;return {excerpts:result,truncated,warnings};}
      result.push({locator:item.locator+(content.length>1200?' / part '+(offset/1200+1):''),text:value});size+=value.length;
    }
  }
  return {excerpts:result,truncated,warnings};
}
export function extractOffice(bytes:Uint8Array,kind:'docx'|'xlsx'):DocumentExtraction {
  const read=parts(bytes,kind);
  if(kind==='docx'){
    const root=read('word/document.xml');
    return collectExcerpts(descendants(root,'p').map((p,index)=>({locator:'Paragraph '+(index+1),text:descendants(p,'t').map(text).join('')})),['Main document body only; headers, footnotes and images excluded.']);
  }
  const workbook=read('xl/workbook.xml'),relations=read('xl/_rels/workbook.xml.rels');
  const relationship=new Map(children(relations,'Relationship').map(rel=>[rel.attributes.Id,rel.attributes]));
  const strings:string[]=[];
  const shared=[...relationship.values()].find(rel=>rel.Type?.endsWith('/sharedStrings'));
  if(shared){
    if(shared.TargetMode==='External'||!['sharedStrings.xml','/xl/sharedStrings.xml'].includes(shared.Target))throw new Error('Unsupported shared strings relationship');
    for(const item of children(read('xl/sharedStrings.xml'),'si'))strings.push(descendants(item,'t').map(text).join(''));
  }
  function* cells(){
    for(const sheet of descendants(workbook,'sheet')){
      const id=sheet.attributes['r:id'],rel=relationship.get(id);
      if(!rel||rel.TargetMode==='External'||!rel.Type?.endsWith('/worksheet'))throw new Error('Unsupported worksheet relationship');
      const target=rel.Target.startsWith('/xl/')?rel.Target.slice(1):'xl/'+rel.Target;
      if(!/^xl\/worksheets\/[^/]+\.xml$/.test(target))throw new Error('Unsafe worksheet path');
      for(const cell of descendants(read(target),'c')){
        const ref=cell.attributes.r;
        if(!/^[A-Z]{1,3}[1-9][0-9]{0,6}$/.test(ref??''))throw new Error('Invalid spreadsheet cell reference');
        const type=cell.attributes.t,raw=children(cell,'v')[0],formula=children(cell,'f')[0];
        let value=raw?text(raw):'';
        if(type==='s'){
          const index=Number(value);if(!/^\d+$/.test(value)||!Number.isSafeInteger(index)||index>=strings.length)throw new Error('Invalid shared string index');
          value=strings[index];
        }else if(type==='inlineStr')value=descendants(cell,'t').map(text).join('');
        else if(type==='b')value=value==='1'?'TRUE':'FALSE';
        if(formula)value=value?'Cached formula value: '+value:'Formula has no cached value';
        yield {locator:(sheet.attributes.name??'Sheet')+'!'+ref,text:value};
      }
    }
  }
  return collectExcerpts(cells(),['Cell values only; formulas are never evaluated. Dates and formatted numbers may appear as raw values.']);
}

const escapeXml=(value:string)=>value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
export function generateWordDraft(content:string):Uint8Array {
  const paragraphs=content.split(/\r?\n/).map(line=>`<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`).join('');
  return zipSync({
    '[Content_Types].xml':strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels':strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml':strToU8('<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+paragraphs+'<w:sectPr/></w:body></w:document>')
  },{mtime:new Date(1980,0,1)});
}
