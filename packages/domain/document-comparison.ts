import type {DocumentExcerpt} from '../contracts/documents.ts';
import type {VersionChange,VersionComparison} from '../contracts/document-comparison.ts';

const MAX_UNITS=600;
const MAX_TEXT=100_000;
type Summary=Pick<VersionComparison,'changes'|'counts'>;

export function plainVersionText(bytes:Uint8Array):DocumentExcerpt[]{
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  if(text.length>MAX_TEXT)throw new Error('Text comparison exceeds the maximum text size');
  const lines=text?text.split(/\r\n|\n|\r/):[];
  if(lines.length>MAX_UNITS)throw new Error('Text comparison exceeds the maximum line count');
  return lines.map((text,index)=>({locator:'Line '+(index+1),text}));
}

function validate(excerpts:DocumentExcerpt[]){
  if(excerpts.length>MAX_UNITS||excerpts.reduce((n,e)=>n+e.text.length,0)>MAX_TEXT)throw new Error('Extracted comparison exceeds the supported limit');
}

// Compare actual extracted units, not model guesses. Adjacent unmatched runs
// are paired as replacements; any excess units are insertions/deletions.
export function compareExtractedVersions(before:DocumentExcerpt[],after:DocumentExcerpt[],byLocation=false):Summary{
  validate(before);validate(after);
  const changes:VersionChange[]=[],counts={added:0,removed:0,changed:0,unchanged:0};
  const add=(a:DocumentExcerpt|null,b:DocumentExcerpt|null)=>{
    const kind=a&&b?'changed':a?'removed':'added';
    changes.push({kind,before:a,after:b});counts[kind]++;
  };
  // Spreadsheet values are associated with their exact cell locators. A moved
  // value must not be treated as unchanged merely because its text matches.
  if(byLocation){
    const left=new Map(before.map(e=>[e.locator,e])),right=new Map(after.map(e=>[e.locator,e]));
    if(left.size!==before.length||right.size!==after.length)throw new Error('Duplicate extraction locators');
    for(const key of new Set([...left.keys(),...right.keys()])){
      const a=left.get(key)??null,b=right.get(key)??null;
      if(a&&b&&a.text===b.text)counts.unchanged++;else add(a,b);
    }
    return {changes,counts};
  }
  const width=after.length+1,table=new Uint16Array((before.length+1)*width);
  for(let i=before.length-1;i>=0;i--)for(let j=after.length-1;j>=0;j--){
    const k=i*width+j;
    table[k]=before[i].text===after[j].text?1+table[k+width+1]:Math.max(table[k+width],table[k+1]);
  }
  let i=0,j=0;const removed:DocumentExcerpt[]=[],added:DocumentExcerpt[]=[];
  const flush=()=>{for(let k=0;k<Math.max(removed.length,added.length);k++)add(removed[k]??null,added[k]??null);removed.length=added.length=0;};
  while(i<before.length||j<after.length){
    if(i<before.length&&j<after.length&&before[i].text===after[j].text){flush();i++;j++;counts.unchanged++;}
    else if(i<before.length&&(j===after.length||table[(i+1)*width+j]>=table[i*width+j+1]))removed.push(before[i++]);
    else added.push(after[j++]);
  }
  flush();return {changes,counts};
}
