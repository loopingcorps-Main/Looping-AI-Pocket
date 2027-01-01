import {MARKDOWN_DOCUMENT_EXTENSIONS,type DocumentSource} from '../contracts/documents.ts';

const stopWords=new Set('a an and are as at be by cell cite citation document exact fact for from has have in is it label of on or page paragraph source that the their this to was were with value le la les un une des de du et est pour dans sur au aux par que qui fait source cellule valeur'.split(' '));
const normalized=(text:string)=>text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
const equivalents=new Map(Object.entries({facture:'invoice',livraison:'delivery',montant:'amount',investissement:'investment',revenu:'revenue',depenses:'expenses',solde:'balance',quantite:'quantity',prix:'price',janvier:'january',fevrier:'february',mars:'march',avril:'april',mai:'may',juin:'june',juillet:'july',aout:'august',septembre:'september',octobre:'october',novembre:'november',decembre:'december'}));
export const evidenceTerms=(text:string)=>new Set((normalized(text).match(/[\p{L}][\p{L}\p{N}]+/gu)??[]).filter(value=>!stopWords.has(value)&&!/^s\d+$/.test(value)).map(value=>equivalents.get(value)??value));
// Keep ambiguous thousands separators literal. Normalize only unambiguous decimal fractions.
const values=(text:string)=>new Set((normalized(text).match(/(?<![\p{L}\p{N}])[-−]?\d+(?:[.,]\d+)?(?![\p{L}\p{N}])/gu)??[]).map(value=>value.replace('−','-').replace(/([.,])(\d{1,2})$/u,(_,separator,fraction)=>'.'+fraction).replace(/\.0{1,2}$/u,'').replace(/\.(\d)0$/u,'.$1')));

function evidenceScore(claim:string,source:DocumentSource):number{
  // A Markdown line number explicitly identified as a location is metadata, not
  // a numerical assertion about the contents. Reject mismatching locators and
  // continue checking every other numerical claim against the excerpt itself.
  let contentClaim=claim;
  if(MARKDOWN_DOCUMENT_EXTENSIONS.test(source.fileName)){
    const locator=source.locator.match(/^Line (\d+)(?: \/ excerpt \d+)?$/);
    const escapedName=source.fileName.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const named='(?:'+escapedName+'[\\]`"\']?)';
    const lineReference=new RegExp('(?:\\b(?:file|document)|'+named+')\\s+(?:on|at)\\s+line\\s+(\\d+)\\b|\\bline\\s+(\\d+)\\s+of\\s+(?:the\\s+)?(?:markdown\\s+)?(?:file|document|'+named+')','gi');
    const mentioned=[...claim.matchAll(lineReference)];
    if(locator&&mentioned.length){
      if(mentioned.some(match=>(match[1]??match[2])!==locator[1]))return -1;
      contentClaim=claim.replace(lineReference,'');
    }
  }
  const claimValues=values(contentClaim),sourceValues=values(source.text);
  if([...claimValues].some(value=>!sourceValues.has(value)))return -1;
  const claimTerms=evidenceTerms(claim),textTerms=evidenceTerms(source.text),metadataTerms=evidenceTerms(source.fileName+' '+source.locator);
  let score=0,matches=0;
  for(const term of claimTerms){
    if(textTerms.has(term)){score+=3;matches++;}
    else if(metadataTerms.has(term)){score+=2;matches++;}
  }
  const requestedCells=(claim.match(/\b[A-Z]{1,3}[1-9][0-9]{0,6}\b/gi)??[]).map(cell=>cell.toUpperCase());
  const sourceCell=source.locator.toUpperCase().match(/!([A-Z]{1,3}[1-9][0-9]{0,6})(?:$|\s)/)?.[1];
  const exactCell=sourceCell!==undefined&&requestedCells.includes(sourceCell);
  if(sourceCell&&requestedCells.length&&!exactCell)return -1;
  if(exactCell)score+=6;
  if(matches<2&&!exactCell)return -1;
  return score;
}

/** Review the relationship between explicit model labels and current excerpt text.
 *  Exact-value and term checks can find certain mismatches; they cannot prove semantic truth.
 *  Ambiguous references are never guessed. Original evidence remains available for review.
 */
export function reviewCitations(text:string,sources:DocumentSource[],translation=false):{text:string;warnings:string[]}{
  if(!sources.length)return {text,warnings:[]};
  const warnings:string[]=[];let corrected=0,uncertain=0;
  const labels=new Map(sources.map(source=>[source.label,source]));
  const sections=text.split(/(?<=[.!?])(?=\s+(?!\s*\[S\d+\]))|(?=\n)/);
  const result=sections.map(section=>{
    const references=[...new Set([...section.matchAll(/\[(S\d+)\]/g)].map(match=>match[1]))];
    if(!references.length)return section;
    const known=references.filter(label=>labels.has(label));
    if(known.length!==references.length){uncertain++;return section.replace(/\[(S\d+)\]/g,(match,label)=>labels.has(label)?match:'[unverified source]');}
    if(translation)return section;
    const claim=section.replace(/\[S\d+\]/g,'');
    if(references.length>1){
      const combined=known.map(label=>labels.get(label)!.text).join('\n');
      if([...values(claim)].every(value=>values(combined).has(value)))return section;
      uncertain++;return section.replace(/\[S\d+\]/g,'[unverified source]');
    }
    const ranked=sources.map(source=>({label:source.label,score:evidenceScore(claim,source)})).sort((a,b)=>b.score-a.score);
    const best=ranked[0],second=ranked[1],current=ranked.find(item=>item.label===references[0]);
    if(best.score>=4&&best.label===current?.label)return section;
    if(best.score>=4&&best.score-(second?.score??-1)>=3&&best.score-(current?.score??-1)>=3){corrected++;return section.replaceAll('['+references[0]+']','['+best.label+']');}
    uncertain++;return section.replaceAll('['+references[0]+']','[unverified source]');
  }).join('');
  if(corrected)warnings.push(`${corrected} source label(s) corrected using exact values and matching evidence terms. Review the quoted source for semantic accuracy.`);
  if(uncertain)warnings.push(`${uncertain} citation(s) could not be confidently attributed. Review the original excerpts; no ambiguous label was guessed.`);
  if(!/\[S\d+\]/.test(result))warnings.push('No confidently attributed source label in this answer. Review the quoted evidence.');
  return {text:result,warnings};
}
