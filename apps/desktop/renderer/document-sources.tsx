import React from 'react';
import {DocumentReadCard} from './document-read-card';
import type {ChatMessage} from '../../../packages/contracts/projects';
import type {Language} from '../../../packages/contracts/deployment';
import {translate} from '../../../packages/contracts/localization';

export function DocumentSources({message,language}:{message:ChatMessage;language:Language}){
  const t=(value:string)=>translate(language,value);
  const sources=message.sources??[];
  const references=new Set([...message.text.matchAll(/\[(S\d+)\]/g)].map(match=>match[1]));
  const unknown=[...references].filter(label=>!sources.some(source=>source.label===label));
  if(!sources.length&&!message.documentWarnings?.length&&!message.documentRead)return null;
  return <section className="document-sources">
    {message.documentRead&&<DocumentReadCard report={message.documentRead} language={language}/>}
    {sources.length>0&&<details className="source-disclosure"><summary>{t('Sources')} ({sources.length}){(unknown.length>0||message.role==='assistant'&&!references.size)&&<small className="source-citation-notice">{t('Check citations')}</small>}</summary><div className="source-disclosure-body"><small>{t('Review the quoted evidence before relying on the response.')}</small>
      {sources.map(source=><details key={source.label} className="source-excerpt">
        <summary><b>[{source.label}]</b> {source.fileName} · {source.locator}{message.role==='assistant'&&references.has(source.label)?' · '+t('Referenced in response'):''}</summary>
        {source.webUrl&&<small className="web-source-url">{source.webUrl} · {t('Retrieved')} {source.retrievedAt}</small>}
        <blockquote>{source.text}</blockquote><small>SHA-256 {source.sha256}</small>
      </details>)}
      {unknown.length>0&&<p role="status">{t('Unresolved model references')}: {unknown.join(', ')}</p>}
      {message.role==='assistant'&&!references.size&&<p role="status">{t('The model did not include source labels. Verify the answer against the supplied excerpts.')}</p>}
    </div></details>}
    {!sources.length&&unknown.length>0&&<p role="status">{t('Unresolved model references')}: {unknown.join(', ')}</p>}
    {!!message.documentWarnings?.length&&(sources.length||message.documentRead?<details className="source-disclosure"><summary>{t('Analysis notes')} ({message.documentWarnings.length})</summary><div className="source-disclosure-body">{message.documentWarnings.map((warning,index)=><p className="capability-note" key={index}>{warning}</p>)}</div></details>:message.documentWarnings.map((warning,index)=><p className="capability-note" key={index}>{warning}</p>))}
  </section>;
}
