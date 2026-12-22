import type {FormFinding,FormReview} from '../contracts/form-review.ts';
import type {DocumentSource} from '../contracts/documents.ts';
import {randomUUID} from 'node:crypto';

export const FORM_TEXT_LIMIT=256*1024;
export interface ExplicitFormField {name:string;value:string;blank:boolean;label:string}

/** Only classify explicit Field: value lines visible in the completed-form excerpts. */
export function explicitFormFields(sources:DocumentSource[],completedId:string):ExplicitFormField[]{
  const fields=new Map<string,ExplicitFormField>();const ambiguous=new Set<string>();
  for(const source of sources.filter(item=>item.fileId===completedId))for(const original of source.text.split(/\r?\n/)){
    const line=original.replace(/^(?:Paragraph|Line)\s+\d+(?:\s*\/\s*excerpt\s+\d+)?:\s*/i,'');
    const match=line.match(/^([^:\n]{1,80}):\s*(.{0,200})$/);if(!match||!match[1].trim())continue;
    const name=match[1].trim(),value=match[2].trim(),key=name.normalize('NFC').toLowerCase();
    const blank=!value||/^(?:\[(?:blank|empty|vide|à compléter)\]|_{2,}|-{2,})[.!]?$/i.test(value);
    const old=fields.get(key);if(old&&old.value!==value)ambiguous.add(key);else if(!old)fields.set(key,{name,value,blank,label:source.label});
  }
  return [...fields].filter(([key])=>!ambiguous.has(key)).map(([,field])=>field).slice(0,30);
}

export function presentFormCheck(modelText:string,fields:ExplicitFormField[],language:'en'|'fr'):{text:string;warnings:string[]}{
  if(!fields.length)return {text:modelText,warnings:[]};
  const french=language==='fr',escape=(text:string)=>text.replace(/[\\`*_{}\[\]#<>]/g,'\\$&');
  const facts=fields.map(field=>'- '+escape(field.name)+': '+(field.blank?(french?'champ vide':'blank field'):escape(field.value))+' ['+field.label+']');
  const conflicting=new Set<string>();
  const annotated=modelText.split('\n').map(line=>{
    const statements=line.split(/(?<=[.!?])\s+/);
    const matched=fields.filter(field=>!field.blank&&statements.some(statement=>{
      const normalized=statement.toLocaleLowerCase();
      return normalized.includes(field.name.toLocaleLowerCase())&&/\b(missing|blank|empty|absent|manquant|vide|incomplet)\b/i.test(statement)&&!/\b(?:not missing|not blank|not empty|is present|est présent|est renseigné)\b/i.test(statement);
    }));
    if(!matched.length)return line;
    matched.forEach(field=>conflicting.add(field.name));
    return '> '+(french?'Affirmation IA à vérifier : ':'AI statement requiring review: ')+line;
  }).join('\n');
  const warnings=conflicting.size?[`${french?'Contradiction possible dans les suggestions IA':'Possible contradiction in AI suggestions'}: ${[...conflicting].join(', ')}. ${french?'Vérifiez les valeurs explicites ci-dessus.':'Use the explicit extracted values above.'}`]:[];
  return {text:[french?'### Champs explicites extraits':'### Explicit extracted fields',...facts,'',french?'### Suggestions de l’IA (à vérifier)':'### AI suggestions (review required)',annotated].join('\n'),warnings};
}
export type FormSource={name:string;text:string};
type Field={name:string;key:string;section:string;value:string;source:string};
const normalized=(value:string)=>value.normalize('NFC').trim().toLocaleLowerCase('en-US');

function csvRow(line:string):string[]{
  const fields:string[]=[];let cell='',quoted=false,closed=false;
  for(let index=0;index<line.length;index++){
    const char=line[index];
    if(quoted){if(char==='"'){if(line[index+1]==='"'){cell+='"';index++;}else{quoted=false;closed=true;}}else cell+=char;continue;}
    if(char===','){fields.push(cell);cell='';closed=false;continue;}
    if(char==='"'&&!cell&&!closed){quoted=true;continue;}
    if(char==='"'||closed)throw new Error('Unsupported CSV quoting');
    cell+=char;
  }
  if(quoted)throw new Error('Multiline CSV cells are not supported');
  fields.push(cell);return fields;
}
function rows(source:FormSource):{name:string;value:string;section:string;line:number}[]{
  const text=source.text.replace(/^\uFEFF/,'');
  if(Buffer.byteLength(text)>FORM_TEXT_LIMIT||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))throw new Error('Invalid or oversized structured text');
  const lines=text.split(/\r?\n/);const result:{name:string;value:string;section:string;line:number}[]=[];let section='',header=false;
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim();if(!line)continue;
    let field:string,value:string;
    if(source.name.toLowerCase().endsWith('.csv')){
      const cells=csvRow(line);
      if(!header){
        if(cells.length!==2||normalized(cells[0])!=='field'||normalized(cells[1])!=='value')throw new Error('CSV requires a field,value header');
        header=true;continue;
      }
      if(cells.length!==2)throw new Error('CSV requires exactly two columns');
      [field,value]=cells;
    }else if(source.name.toLowerCase().endsWith('.txt')){
      const heading=line.match(/^\[([^\[\]]+)\]$/);
      if(heading){section=heading[1].trim();continue;}
      const colon=line.indexOf(':');if(colon<1)throw new Error('TXT requires Field: value lines and optional [Section] headings');
      field=line.slice(0,colon);value=line.slice(colon+1);
    }else throw new Error('Form comparison supports structured TXT and CSV only');
    if(!field.trim()||field.length>160||section.length>160||value.length>4000||result.length>=500)throw new Error('Structured form field exceeds supported limits');
    result.push({name:field.trim(),value:value.trim(),section,line:i+1});
  }
  if(!result.length)throw new Error('No structured fields found');
  return result;
}
function fields(source:FormSource):Map<string,Field>{
  const result=new Map<string,Field>();
  for(const row of rows(source)){
    const key=normalized(row.section)+'\u0000'+normalized(row.name);
    if(result.has(key))throw new Error('Duplicate form field: '+row.name);
    result.set(key,{...row,key,source:source.name+':'+row.line});
  }
  return result;
}
export function structuredContext(source:FormSource):{field:string;section:string;value:string;source:string}[]{
  return [...fields(source).values()].map(field=>({field:field.name,section:field.section,value:field.value,source:field.source}));
}
function requiredDocuments(source:FormSource):{name:string;source:string}[]{
  const result: {name:string;source:string}[]=[];
  const unique=new Set<string>();
  for(const row of rows(source)){
    if(!['required document','document requis'].includes(normalized(row.name))||!row.value||/[\/\\:\x00-\x1f]/.test(row.value)||row.value==='.'||row.value==='..')throw new Error('Checklist must contain Required document: filename entries');
    const key=normalized(row.value);
    if(unique.has(key))throw new Error('Duplicate required document in checklist');
    unique.add(key);result.push({name:row.value,source:source.name+':'+row.line});
  }
  return result;
}

export function compareForms(reference:FormSource,completed:FormSource,checklist:FormSource|null,supporting:FormSource[],unparsedSupportingFiles:string[],reviewId=randomUUID()):FormReview{
  const referenceFields=fields(reference),completedFields=fields(completed);
  const supportFields=supporting.map(source=>fields(source));
  const findings:FormFinding[]=[];
  const incomplete=new Map<string,string[]>();
  let count=0,missing=0,inconsistent=0,missingSupport=0;
  for(const [key,field] of referenceFields){
    const actual=completedFields.get(key),label=field.section?field.section+' / '+field.name:field.name;
    if(!actual?.value){
      missing++;findings.push({kind:'missing',field:label,sources:actual?[field.source,actual.source]:[field.source,completed.name]});
      if(field.section){const section=incomplete.get(field.section)??[];section.push(field.source);if(actual)section.push(actual.source);incomplete.set(field.section,section);}
      continue;
    }
    count++;
    // Blank reference values describe fields, not expected answers. Compare only supplied nonempty supporting values.
    for(const support of supportFields){
      const other=support.get(key);
      if(other?.value&&normalized(other.value)!==normalized(actual.value)){
        inconsistent++;findings.push({kind:'inconsistency',field:label,sources:[actual.source,other.source]});
      }
    }
  }
  for(const [section,sources] of incomplete)findings.push({kind:'incomplete-section',field:section,sources});
  for(const [key,actual] of completedFields)if(!referenceFields.has(key))findings.push({kind:'extra-field',field:actual.name,sources:[actual.source]});
  if(checklist){
    const names=new Set([...supporting.map(file=>file.name),...unparsedSupportingFiles].map(normalized));
    for(const requirement of requiredDocuments(checklist))if(!names.has(normalized(requirement.name))){missingSupport++;findings.push({kind:'missing-support',field:requirement.name,sources:[requirement.source]});}
  }
  return {id:reviewId,createdAt:new Date().toISOString(),referenceName:reference.name,completedName:completed.name,checklistName:checklist?.name??null,completedFields:count,missingFields:missing,incompleteSections:incomplete.size,potentialInconsistencies:inconsistent,missingSupportingDocuments:missingSupport,findings,unparsedSupportingFiles};
}
