import React from 'react';

// Render a bounded Markdown subset using React text nodes. HTML, images, links
// and embedded scripts remain text so the assistant cannot trigger network access.
function inline(text:string):React.ReactNode[]{
  const pattern=/(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
  return text.split(pattern).map((piece,index)=>{
    if(piece.startsWith('`')&&piece.endsWith('`')&&piece.length>2)return <code key={index}>{piece.slice(1,-1)}</code>;
    if(piece.startsWith('**')&&piece.endsWith('**')&&piece.length>4)return <strong key={index}>{piece.slice(2,-2)}</strong>;
    if(piece.startsWith('*')&&piece.endsWith('*')&&piece.length>2)return <em key={index}>{piece.slice(1,-1)}</em>;
    return <React.Fragment key={index}>{piece}</React.Fragment>;
  });
}
export function SafeMarkdown({text}:{text:string}){
  const lines=text.slice(0,128*1024).split(/\r?\n/);const blocks:React.ReactNode[]=[];
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    if(line.startsWith('```')){
      const code:string[]=[];while(++i<lines.length&&!lines[i].startsWith('```'))code.push(lines[i]);
      blocks.push(<pre key={i}><code>{code.join('\n')}</code></pre>);continue;
    }
    const heading=line.match(/^(#{1,3})\s+(.*)$/);
    if(heading){const Tag=(['h3','h4','h5'] as const)[heading[1].length-1];blocks.push(<Tag key={i}>{inline(heading[2])}</Tag>);continue;}
    const bullet=line.match(/^\s*([-+*]|\d+[.)])\s+(.*)$/);
    if(bullet){
      const ordered=/\d/.test(bullet[1]);const items=[<li key={i}>{inline(bullet[2])}</li>];
      while(i+1<lines.length){const next=lines[i+1].match(/^\s*([-+*]|\d+[.)])\s+(.*)$/);if(!next||/\d/.test(next[1])!==ordered)break;i++;items.push(<li key={i}>{inline(next[2])}</li>);}
      blocks.push(ordered?<ol key={i}>{items}</ol>:<ul key={i}>{items}</ul>);continue;
    }
    if(line.startsWith('> ')){blocks.push(<blockquote key={i}>{inline(line.slice(2))}</blockquote>);continue;}
    if(line.trim())blocks.push(<p key={i}>{inline(line)}</p>);
  }
  return <div className="safe-markdown">{blocks}</div>;
}
