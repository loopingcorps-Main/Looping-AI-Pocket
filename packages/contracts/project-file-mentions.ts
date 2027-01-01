import type {ProjectFile} from './projects.ts';

// A slash followed by a JSON-quoted filename is a reference, not a path.
// Unquoted, exact filenames without spaces also work.
export const fileMention=(name:string)=>'/'+JSON.stringify(name);
export const readableProjectFile=(name:string)=>/\.(pdf|docx|xlsx|md|markdown|txt|csv)$/i.test(name);

export function mentionedProjectFiles(text:string,files:readonly ProjectFile[]):ProjectFile[]{
  const result:ProjectFile[]=[];
  const tokens=/(?:^|\s)\/("(?:[^"\\\r\n]|\\.)*"|[^\s/"\\]+|\")/g;
  for(const match of text.matchAll(tokens)){
    const token=match[1];
    const quoted=token.startsWith('"');
    let name:string;
    if(quoted){try{name=JSON.parse(token);}catch{throw new Error('Complete the quoted project filename.');}}
    else name=token.replace(/[),;!?]+$/,'');
    if(!quoted&&!files.some(file=>file.name.toLowerCase()===name.toLowerCase()))name=name.replace(/\.+$/,'');
    const exact=files.filter(file=>file.name===name);
    const matches=exact.length?exact:files.filter(file=>file.name.toLowerCase()===name.toLowerCase());
    if(!quoted&&!matches.length&&!/\.[a-z0-9]{1,10}$/i.test(name))continue;
    if(matches.length!==1)throw new Error('Project filename not found or ambiguous: '+name);
    if(!result.some(file=>file.id===matches[0].id))result.push(matches[0]);
  }
  return result;
}

export function activeFileMention(text:string,cursor:number):{start:number;end:number;query:string}|null{
  const before=text.slice(0,cursor),match=before.match(/(?:^|\s)\/(?:"([^"\r\n]*)|([^\s/"\\]*))$/);
  if(!match)return null;
  const start=before.length-match[0].length+(/^\s/.test(match[0])?1:0);
  const tail=text.slice(cursor),quoted=match[1]!==undefined;
  const rest=quoted?tail.match(/^[^"\r\n]*"/)?.[0]??'':tail.match(/^[^\s/"\\]*/)?.[0]??'';
  return {start,end:cursor+rest.length,query:match[1]??match[2]??''};
}

export function insertFileMention(text:string,start:number,end:number,name:string){
  const prefix=text.slice(0,start),suffix=text.slice(end);
  const value=prefix+(prefix&&!/\s$/.test(prefix)?' ':'')+fileMention(name)+(!suffix||!/^\s/.test(suffix)?' ':'');
  return {text:value+suffix,cursor:value.length};
}
