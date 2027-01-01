import {createHash} from 'node:crypto';
import type {DocumentExcerpt} from '../contracts/documents.ts';
import type {DocumentLink,LinkEvidence} from '../contracts/project-links.ts';

export interface LinkDocument {id:string;name:string;sha256:string;excerpts:DocumentExcerpt[]}
const MAX_LINKS=96;
const ID_PATTERN=/\b[A-Z][A-Z0-9]{1,15}(?:[-_][A-Z0-9]{1,24}){1,3}\b/g;
const generic=/^(?:UTF|SHA|ISO|IEC|RFC|PDF|HTTP|HTTPS|HTML|XLSX|DOCX|Q[1-8]|FIPS|AES|TLS|WIFI)[-_]/i;
function excerptEvidence(doc:LinkDocument,excerpt:DocumentExcerpt,position:number,length:number):LinkEvidence{
  const start=Math.max(0,position-90),end=Math.min(excerpt.text.length,position+length+90);
  return {fileId:doc.id,fileName:doc.name,locator:excerpt.locator,excerpt:(start?'…':'')+excerpt.text.slice(start,end)+(end<excerpt.text.length?'…':''),sha256:doc.sha256};
}
function filenameMatch(text:string,name:string):number{
  // Literal case-insensitive name, not a substring of a different filename.
  const source=text.toLowerCase(),needle=name.toLowerCase();let offset=0;
  while(offset<source.length){const at=source.indexOf(needle,offset);if(at<0)return -1;const end=at+needle.length;
    const continues=end<source.length&&(/[\p{L}\p{N}_-]/u.test(source[end])||(source[end]==='.'&&end+1<source.length&&/[\p{L}\p{N}]/u.test(source[end+1])));
    if((at===0||!/[\p{L}\p{N}_.-]/u.test(source[at-1]))&&!continues)return at;
    offset=at+needle.length;
  }return -1;
}

/** A relationship is a literal observed filename mention or shared code, not
 * a claim of semantic identity. Never fetch URLs or execute document content. */
export function deriveDocumentLinks(documents:LinkDocument[],knownFiles:{id:string;name:string}[]):{links:DocumentLink[];limited:boolean}{
  const links:DocumentLink[]=[],seen=new Set<string>();let limited=false;
  const add=(from:string,to:string,kind:DocumentLink['kind'],value:string,evidence:LinkEvidence[])=>{
    const identity=JSON.stringify([kind,kind==='identifier'?[from,to].sort():[from,to],value]);if(seen.has(identity))return;seen.add(identity);
    if(links.length>=MAX_LINKS){limited=true;return;}links.push({id:createHash('sha256').update(identity).digest('hex').slice(0,24),from,to,kind,value,evidence});
  };
  // Match only names in this project. A filename mention does not require the
  // target document to have readable text (e.g. a scanned PDF or image).
  const files=knownFiles.slice(0,64);if(knownFiles.length>files.length)limited=true;
  const identifiers=new Map<string,Map<string,LinkEvidence>>();
  for(const doc of documents){
    const others=files.filter(file=>file.id!==doc.id),matched=new Set<string>();
    for(const excerpt of doc.excerpts){
      for(const other of others){if(matched.has(other.id))continue;const at=filenameMatch(excerpt.text,other.name);if(at>=0){matched.add(other.id);add(doc.id,other.id,'filename',other.name,[excerptEvidence(doc,excerpt,at,other.name.length)]);}}
      for(const match of excerpt.text.matchAll(ID_PATTERN)){
        const code=match[0];if(!/\d/.test(code)||generic.test(code))continue;
        if(!identifiers.has(code)&&identifiers.size>=1024){limited=true;continue;}
        const matches=identifiers.get(code)??new Map<string,LinkEvidence>();
        if(!matches.has(doc.id))matches.set(doc.id,excerptEvidence(doc,excerpt,match.index??0,code.length));identifiers.set(code,matches);
      }
    }
  }
  for(const [code,matches] of identifiers){const docs=[...matches.values()];if(docs.length<2)continue;
    // Codes repeated in many documents may be generic. Avoid dense clique
    // fabrication; show a bounded evidence-backed subset and indicate limits.
    if(docs.length>8){limited=true;continue;}
    for(let i=0;i<docs.length;i++)for(let j=i+1;j<docs.length;j++)add(docs[i].fileId,docs[j].fileId,'identifier',code,[docs[i],docs[j]]);
  }
  return {links,limited};
}
