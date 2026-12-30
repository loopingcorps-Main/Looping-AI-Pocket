import type {DocumentSource} from '../contracts/documents.ts';
import type {ReviewDraft} from '../contracts/projects.ts';

// Conservative extraction: only quantities with an explicit compatible label are compared.
// Keep the original value and location, including on sheets with repeated headers.
export function evidenceSections(sources:DocumentSource[],warnings:string[],fr:boolean){
  const tr=(en:string,french:string)=>fr?french:en;
  const byFile=new Map<string,DocumentSource[]>();
  for(const item of sources){
    const group=byFile.get(item.fileId)??[];group.push(item);byFile.set(item.fileId,group);
  }
  const sections:string[]=[],issues:string[]=[],quantities=new Map<string,string[]>();
  let deadline=false;
  const carton=/\b(?:cartons?|cases?|box(?:es)?|boîtes?)\b/iu;
  const date=/\b(?:delivery (?:date|deadline)|delivery due date|date (?:limite )?de livraison|délai de livraison)\s*[:=-]?\s*(?:\d{1,4}[/.\-]\d{1,2}[/.\-]\d{1,4}|\d{1,2}\s+[a-zà-ÿ]{3,}\s+\d{4})\b/iu;
  function register(value:string,labels:string){
    const key=BigInt(value).toString();
    const refs=quantities.get(key)??[];refs.push(labels);quantities.set(key,refs);
  }
  for(const group of byFile.values()){
    const facts:string[]=[],headers=new Map<string,DocumentSource>();
    // Each sheet and column has its own heading. An intervening text label resets the unit.
    for(const item of group){
      const reference='['+item.label+']',cell=/^(.+)!([A-Z]+)(\d+)$/.exec(item.locator);
      const line=item.text.trim();
      const column=cell?cell[1]+'!'+cell[2]:null;
      if(column&&/[a-zà-ÿ]/iu.test(line))headers.set(column,item);
      const header=column?headers.get(column):undefined;
      if(date.test(line)||header&&header!==item&&date.test(header.text+': '+line))deadline=true;
      if(header&&carton.test(header.text)&&/^\d{1,12}$/.test(line))register(line,'['+header.label+'] '+reference);
      for(const match of line.matchAll(/(?<![\d.,+\-])\b(\d{1,12})\s*(?:cartons?|cases?|box(?:es)?|boîtes?)\b|\b(?:cartons?|cases?|box(?:es)?|boîtes?)\s*[:=]\s*(\d{1,12})(?![\d.,])/giu)){
        register(match[1]??match[2],reference);
      }
      if(facts.length<4||((carton.test(line)||header&&carton.test(header.text)||date.test(line))&&facts.length<10)){
        facts.push(reference+' '+item.locator+' — '+line.slice(0,180)+(line.length>180?'…':''));
      }
    }
    if(group.length>facts.length)facts.push(tr('Selected facts only. See the evidence for all retained excerpts.','Sélection de faits. Voir les extraits conservés en annexe.'));
    sections.push(group[0].fileName+'\n'+facts.join('\n'));
  }
  if(quantities.size>1)issues.push(tr('Discrepancy: carton quantities','Écart : quantités de cartons')+' — '+[...quantities].map(([qty,refs])=>qty+' '+refs.join(', ')).join(' / '));
  if(!deadline)issues.push(tr('Delivery deadline: missing or unverified in the reviewed evidence.','Date limite de livraison : absente ou non vérifiée dans les extraits examinés.'));
  if(warnings.length||quantities.size>1||!sources.length)issues.push(tr('No definitive total. Verify original documents and incomplete pages.','Aucun total définitif. Vérifiez les originaux et les pages incomplètes.'));
  const index=[tr('Checks and gaps','Contrôles et lacunes'),...issues,...warnings];
  const citations=sources.map(item=>'['+item.label+'] '+item.fileName+' — '+item.locator+'\n'+item.text+'\nSHA-256: '+item.sha256);
  return {body:[tr('Document review — draft','Analyse documentaire — brouillon'),...sections].join('\n\n'),evidence:[...index,'',tr('Source excerpts','Extraits des sources'),...citations].join('\n')};
}
export function reviewContent(draft:ReviewDraft){
  return draft.body+'\n\n'+draft.evidence;
}
