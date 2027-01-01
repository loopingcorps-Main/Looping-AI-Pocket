import React,{useEffect,useMemo,useState} from 'react';
import type {ProjectFile} from '../../../packages/contracts/projects';
import type {ProjectDocumentMap,DocumentLink} from '../../../packages/contracts/project-links';
import type {Language} from '../../../packages/contracts/deployment';
import {translate} from '../../../packages/contracts/localization';

export function FileGlyph({name}:{name:string}){
  const ext=name.split('.').at(-1)?.toLowerCase()??'';
  const tone=ext==='pdf'?'pdf':['xlsx','csv'].includes(ext)?'sheet':ext==='docx'?'word':['md','markdown','txt'].includes(ext)?'text':['jpg','jpeg','png','webp','gif','bmp'].includes(ext)?'image':ext==='pptx'?'slides':'other';
  return <span className={'file-glyph file-glyph-'+tone} aria-hidden="true"><svg viewBox="0 0 44 48" fill="none"><path d="M8 3h20l10 10v31H8V3Z" fill="currentColor" fillOpacity=".11" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/><path d="M28 3v11h10" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>{tone==='sheet'?<><rect x="14" y="21" width="18" height="14" rx="1" stroke="currentColor" strokeWidth="1.4"/><path d="M14 26h18M14 30h18M20 21v14M26 21v14" stroke="currentColor" strokeWidth="1.1"/></>:tone==='image'?<><rect x="13" y="20" width="20" height="16" rx="2" stroke="currentColor" strokeWidth="1.4"/><circle cx="28" cy="24" r="2" fill="currentColor"/><path d="m14 34 6-7 4 4 4-3 4 6" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/></>:<path d="M14 21h18M14 27h15M14 33h18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>}</svg><b>{ext==='markdown'?'MD':ext.slice(0,5).toUpperCase()||'FILE'}</b></span>;
}
const PAGE_SIZE=28,COL=4,CELL_W=185,CELL_H=132,PAD=26,NODE_W=154,NODE_H=99;
type Position={x:number;y:number};
function layout(files:ProjectFile[]):Map<string,Position>{return new Map(files.map((file,index)=>[file.id,{x:PAD+(index%COL)*CELL_W,y:PAD+Math.floor(index/COL)*CELL_H}]));}
function orderFiles(files:ProjectFile[],links:DocumentLink[]):ProjectFile[]{
  const byId=new Map(files.map(file=>[file.id,file])),neighbors=new Map<string,Set<string>>();
  for(const link of links){if(!byId.has(link.from)||!byId.has(link.to))continue;for(const [from,to] of [[link.from,link.to],[link.to,link.from]]){const group=neighbors.get(from)??new Set<string>();group.add(to);neighbors.set(from,group);}}
  const visited=new Set<string>(),ordered:ProjectFile[]=[];
  const starts=[...files].sort((a,b)=>(neighbors.get(b.id)?.size??0)-(neighbors.get(a.id)?.size??0));
  for(const start of starts){if(visited.has(start.id))continue;const queue=[start.id];visited.add(start.id);while(queue.length){const id=queue.shift()!;ordered.push(byId.get(id)!);for(const next of neighbors.get(id)??[])if(!visited.has(next)){visited.add(next);queue.push(next);}}}
  return ordered;
}
function sizeText(bytes:number,language:Language){return bytes<1024?`${bytes} B`:bytes<1024**2?`${(bytes/1024).toLocaleString(language,{maximumFractionDigits:1})} KiB`:`${(bytes/1024**2).toLocaleString(language,{maximumFractionDigits:1})} MiB`;}
function linkPath(a:Position,b:Position,kind:DocumentLink['kind']):string{
  const ax=a.x+NODE_W/2,ay=a.y+NODE_H/2,bx=b.x+NODE_W/2,by=b.y+NODE_H/2;
  const dx=bx-ax,dy=by-ay,offset=kind==='identifier'?9:-9;
  if(Math.abs(dy)<5){
    if(Math.abs(dx)>CELL_W+1){
      const sign=kind==='identifier'?1:-1,port=ay+sign*NODE_H/2,rail=port+sign*16;
      return `M ${ax} ${port} Q ${ax} ${rail} ${ax+Math.sign(dx)*16} ${rail} L ${bx-Math.sign(dx)*16} ${rail} Q ${bx} ${rail} ${bx} ${port}`;
    }
    const start=ax+Math.sign(dx)*NODE_W/2,end=bx-Math.sign(dx)*NODE_W/2;
    return `M ${start} ${ay+offset} C ${start+dx*.1} ${ay+offset}, ${end-dx*.1} ${by+offset}, ${end} ${by+offset}`;
  }
  const start=ay+Math.sign(dy)*NODE_H/2,end=by-Math.sign(dy)*NODE_H/2,mid=(start+end)/2;
  return `M ${ax+offset} ${start} C ${ax+offset} ${mid}, ${bx+offset} ${mid}, ${bx+offset} ${end}`;
}
interface Props {projectName:string;files:ProjectFile[];attachedIds:string[];graph:ProjectDocumentMap|null;initialSelectedId?:string|null;language:Language;busy:boolean;scanning?:boolean;canScan:boolean;onAnalyse:()=>void;onAttach:(id:string)=>void;onUse?:(id:string)=>void;onExport:(file:ProjectFile)=>void}
export function ProjectFileMap({projectName,files,attachedIds,graph,initialSelectedId,language,busy,scanning=false,canScan,onAnalyse,onAttach,onUse,onExport}:Props){
  const t=(value:string)=>translate(language,value);
  const links=graph?.links??[];
  const ordered=useMemo(()=>orderFiles(files,links),[files,graph]);
  const [selection,setSelection]=useState(initialSelectedId??files[0]?.id??'');
  const [page,setPage]=useState(0);
  useEffect(()=>{if(selection&&!files.some(file=>file.id===selection))setSelection(files[0]?.id??'');const at=ordered.findIndex(file=>file.id===selection);if(at>=0)setPage(Math.floor(at/PAGE_SIZE));},[selection,ordered]);
  const pages=Math.max(1,Math.ceil(ordered.length/PAGE_SIZE)),visible=ordered.slice(Math.min(page,pages-1)*PAGE_SIZE,(Math.min(page,pages-1)+1)*PAGE_SIZE),positions=layout(visible);
  const selected=files.find(file=>file.id===selection),selectedLinks=links.filter(link=>link.from===selection||link.to===selection);
  const width=PAD*2+COL*CELL_W-(CELL_W-NODE_W),height=Math.max(280,PAD*2+Math.ceil(visible.length/COL)*CELL_H-(CELL_H-NODE_H));
  const uniquePairs=new Map<string,DocumentLink>();for(const link of links){if(!positions.has(link.from)||!positions.has(link.to))continue;const key=[link.from,link.to].sort().join('/')+'/'+link.kind;if(!uniquePairs.has(key))uniquePairs.set(key,link);}
  function select(id:string){setSelection(id);const at=ordered.findIndex(file=>file.id===id);if(at>=0)setPage(Math.floor(at/PAGE_SIZE));}
  return <div className="document-map">
    <div className="document-map-header"><div><h2>{t('Document map')}</h2><p>{projectName} · {files.length} {t(files.length===1?'file':'files')}</p></div><button type="button" className="primary" disabled={busy||!files.length||!canScan} onClick={onAnalyse}>{scanning?t('Analysing connections…'):graph?t('Scan again'):t('Find document connections')}</button></div>
    <div className="document-map-summary"><div><span className="map-stat-number">{files.length}</span><small>{t('Project files')}</small></div><div><span className="map-stat-number">{graph?graph.analysedFileIds.length:'—'}</span><small>{t('Scanned files')}</small></div><div><span className="map-stat-number">{graph?links.length:'—'}</span><small>{t('Observed links')}</small></div><div className="map-legend"><span><i className="map-edge-key filename"/>{t('Filename mention')}</span><span><i className="map-edge-key identifier"/>{t('Shared reference code')}</span></div></div>
    <p className="document-map-note" role="status">{scanning?t('Reading project documents locally. No files are sent online.'):!canScan?t('Unlock encrypted storage before analysing document links.'):graph?(graph.limited?t('Partial scan. Review evidence and scan limits.'):links.length?t('Select a file to inspect the observed connections.'):t('No explicit connections found in the scanned excerpts.')):t('Files are shown immediately. Scan this project to find explicit local connections.')}</p>
    <div className="document-map-body"><div className="map-stage"><div className="map-canvas" style={{width,height}}>
      <svg className="map-lines" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">{[...uniquePairs.values()].map(link=>{const highlighted=link.from===selection||link.to===selection;return <path key={link.id} className={`map-link ${link.kind}${highlighted?' highlighted':''}`} d={linkPath(positions.get(link.from)!,positions.get(link.to)!,link.kind)} fill="none"/>;})}</svg>
      {visible.map(file=>{const pos=positions.get(file.id)!,count=links.filter(link=>link.from===file.id||link.to===file.id).length;return <button type="button" className={'map-node'+(selection===file.id?' selected':'')+(count?' connected':'')} key={file.id} aria-pressed={selection===file.id} aria-label={file.name} title={file.name} onClick={()=>select(file.id)} style={{left:pos.x,top:pos.y,width:NODE_W,height:NODE_H}}><FileGlyph name={file.name}/><span>{file.name}</span><small>{graph?(count?`${count} ${t('links')}`:graph.analysedFileIds.includes(file.id)?t('Scanned'):t('Not scanned')):sizeText(file.bytes,language)}{attachedIds.includes(file.id)&&<i className="map-attachment-dot" title={t('Attached for tools')}/>}</small></button>;})}
      {!files.length&&<p className="map-empty">{t('No files yet')}</p>}
    </div></div><section className="map-inspector" aria-label={t('Connection evidence')}>
      {selected?<><div className="map-inspector-heading"><FileGlyph name={selected.name}/><div><strong>{selected.name}</strong><small>{sizeText(selected.bytes,language)} · {attachedIds.includes(selected.id)?t('Attached for tools'):t('Project file')}</small></div></div><div className="map-inspector-actions">{onUse&&<button type="button" className="primary" disabled={busy} onClick={()=>onUse(selected.id)}>{t('Use in message')}</button>}{!attachedIds.includes(selected.id)&&<button type="button" className={onUse?'secondary':'primary'} disabled={busy} onClick={()=>onAttach(selected.id)}>{t(onUse?'Attach for tools':'Attach to conversation')}</button>}<button type="button" className="secondary" disabled={busy} onClick={()=>onExport(selected)}>{t('Export copy')}</button></div><h3>{t('Connection evidence')}</h3>
      {!graph?<p>{t('Scan the project to reveal connections.')}</p>:!selectedLinks.length?<p>{t('No observed links for this file.')}</p>:selectedLinks.map(link=>{const other=files.find(file=>file.id===(link.from===selected.id?link.to:link.from));return <article className={'map-evidence '+link.kind} key={link.id}><div><span className="map-evidence-kind">{t(link.kind==='filename'?'Filename mention':'Shared reference code')}</span><button type="button" className="map-evidence-target" disabled={!other} onClick={()=>other&&select(other.id)}>{other?.name??t('Unavailable')}</button></div><strong>{link.value}</strong>{link.evidence.map((item,i)=><blockquote key={i}><small>{item.fileName} · {item.locator}</small><p>{item.excerpt}</p><details><summary>SHA-256</summary><code>{item.sha256}</code></details></blockquote>)}</article>;})}
      </>:<p>{t('Select a document')}</p>}
    </section></div>
    {pages>1&&<nav className="map-pagination" aria-label={t('Document map pages')}><button type="button" className="secondary" disabled={page===0} onClick={()=>setPage(p=>p-1)}>{t('Previous')}</button><small>{page+1} / {pages}</small><button type="button" className="secondary" disabled={page>=pages-1} onClick={()=>setPage(p=>p+1)}>{t('Next')}</button></nav>}
    {!!graph?.warnings.length&&<details className="map-scan-limits"><summary>{t('Scan limits')} ({graph.warnings.length})</summary>{graph.warnings.map((warning,index)=><p key={index}>{warning}</p>)}</details>}
  </div>;
}

/** The project folder opens into this compact icon network, not a plain list.
 * Links reflect only the current scan; no scanning or network requests occur here. */
export function ProjectFileOverview({files,graph,attachedIds,language,busy,onOpen}:{files:ProjectFile[];graph:ProjectDocumentMap|null;attachedIds:string[];language:Language;busy:boolean;onOpen:(fileId?:string)=>void}){
  const t=(value:string)=>translate(language,value),links=graph?.links??[];
  const ordered=useMemo(()=>orderFiles(files,links),[files,graph]);
  const pageSize=8,pages=Math.max(1,Math.ceil(ordered.length/pageSize));
  const [page,setPage]=useState(0);
  useEffect(()=>{if(page>=pages)setPage(pages-1);},[page,pages]);
  const visible=ordered.slice(Math.min(page,pages-1)*pageSize,(Math.min(page,pages-1)+1)*pageSize);
  const rows=Math.max(1,Math.ceil(visible.length/2)),height=rows*116+12;
  const position=(index:number)=>({x:index%2?180:60,y:12+Math.floor(index/2)*116+48});
  const positions=new Map(visible.map((file,index)=>[file.id,position(index)]));
  const pairs=new Map<string,DocumentLink>();for(const link of links){if(!positions.has(link.from)||!positions.has(link.to))continue;const key=[link.from,link.to].sort().join('/')+'/'+link.kind;if(!pairs.has(key))pairs.set(key,link);}
  function wire(a:Position,b:Position,kind:DocumentLink['kind']){
    const offset=kind==='identifier'?7:-7,dx=b.x-a.x,dy=b.y-a.y;
    if(dy===0){const sign=Math.sign(dx),start=a.x+sign*50,end=b.x-sign*50;return `M ${start} ${a.y+offset} L ${end} ${b.y+offset}`;}
    if(Math.abs(dy)>116){const rail=dx>=0?120+offset:120-offset;return `M ${a.x+(a.x<120?50:-50)} ${a.y+offset} L ${rail} ${a.y+offset} L ${rail} ${b.y+offset} L ${b.x+(b.x<120?50:-50)} ${b.y+offset}`;}
    const sign=Math.sign(dy),start=a.y+sign*48,end=b.y-sign*48,mid=(start+end)/2;
    return `M ${a.x+offset} ${start} C ${a.x+offset} ${mid}, ${b.x+offset} ${mid}, ${b.x+offset} ${end}`;
  }
  if(!files.length)return <p>{t('No files yet')}</p>;
  return <div className="project-overview">
    <div className="project-overview-head"><div><strong>{files.length} {t(files.length===1?'file':'files')}</strong><small>{graph?`${links.length} ${t('Observed links').toLowerCase()}`:t('Not scanned')}</small></div><button type="button" className="overview-expand" disabled={busy} onClick={()=>onOpen()} aria-label={t('Open full document map')} title={t('Open full document map')}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M7 3H3v4M17 3h4v4M21 17v4h-4M3 17v4h4M3 3l6 6m12-6-6 6m6 12-6-6M3 21l6-6"/></svg></button></div>
    <div className="project-overview-canvas" style={{height}}>
      <svg className="overview-wires" viewBox={`0 0 240 ${height}`} preserveAspectRatio="none" aria-hidden="true">{[...pairs.values()].map(link=><path key={link.id} className={`map-link ${link.kind} highlighted`} fill="none" d={wire(positions.get(link.from)!,positions.get(link.to)!,link.kind)}/>)}</svg>
      {visible.map((file,index)=>{const count=links.filter(link=>link.from===file.id||link.to===file.id).length;return <button type="button" className={'overview-node'+(count?' linked':'')} key={file.id} style={{left:index%2?'54.1667%':'4.1667%',top:12+Math.floor(index/2)*116}} disabled={busy} onClick={()=>onOpen(file.id)} title={file.name} aria-label={file.name}><FileGlyph name={file.name}/><b>{file.name}</b><small>{graph?(count?`${count} ${t('links')}`:graph.analysedFileIds.includes(file.id)?t('Scanned'):t('Not scanned')):sizeText(file.bytes,language)}</small>{attachedIds.includes(file.id)&&<i className="map-attachment-dot" title={t('Attached for tools')}/>}</button>})}
    </div>
    {pages>1&&<nav className="overview-pagination" aria-label={t('Document map pages')}><button type="button" className="secondary" disabled={page===0} onClick={()=>setPage(p=>p-1)}>{t('Previous')}</button><small>{page+1}/{pages}</small><button type="button" className="secondary" disabled={page>=pages-1} onClick={()=>setPage(p=>p+1)}>{t('Next')}</button></nav>}
    <button type="button" className="primary overview-scan" disabled={busy} onClick={()=>onOpen()}>{t(graph?'Open full document map':'Find document connections')}</button>
    {graph?.limited&&<small>{t('Partial scan. Review evidence and scan limits.')}</small>}
  </div>;
}