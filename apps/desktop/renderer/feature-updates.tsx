import React from 'react';
import type {Language} from '../../../packages/contracts/deployment';
import {FEATURE_ROADMAP,RECENT_FEATURE_UPDATES,roadmapCounts,type FeatureStatus} from '../../../packages/contracts/feature-roadmap';
import {translate} from '../../../packages/contracts/localization';

interface Props {language:Language;version:string;developmentBuild?:string;institutional:boolean;onSoftwareUpdates:()=>void}

export function FeatureUpdates({language,version,developmentBuild,institutional,onSoftwareUpdates}:Props){
  const t=(text:string)=>translate(language,text);
  const counts=roadmapCounts();
  const statusLabel:Record<FeatureStatus,string>={done:t('Done'),partial:t('Partially implemented'),planned:t('Planned')};
  return <section className="feature-updates" aria-label={t('Feature Updates')}>
    <div className="feature-update-intro">
      <div><strong>{t('Personal feature roadmap')}</strong><small>{t('Installed version')}: {version}{developmentBuild&&<> · {t('Development preview')}: {developmentBuild}</>}</small></div>
      <button type="button" className="secondary" onClick={onSoftwareUpdates}>{t('Open Software Updates')}</button>
    </div>
    {institutional&&<p className="capability-note" role="status">{t('Personal roadmap only. Institutional operational access remains gated.')}</p>}
    <p className="feature-update-note">{t('This list is bundled with the app and updates when you install a new verified version. It does not connect to the internet.')}</p>
    <div className="feature-progress" aria-label={t('Roadmap progress')}>
      <div className="feature-progress-totals">
        <div><span className="feature-state-dot done" aria-hidden="true"/><strong>{counts.done}/{counts.total}</strong><small>{t('Done')}</small></div>
        <div><span className="feature-state-dot partial" aria-hidden="true"/><strong>{counts.partial}</strong><small>{t('Partially implemented')}</small></div>
        <div><span className="feature-state-dot planned" aria-hidden="true"/><strong>{counts.planned}</strong><small>{t('Planned')}</small></div>
      </div>
      <progress max={Math.max(1,counts.total)} value={counts.done} aria-label={t('Completed roadmap features')}/>
      <small>{t('Only completed features count towards progress.')}</small>
    </div>
    <div className="feature-roadmap-list">
      {FEATURE_ROADMAP.map(feature=><article key={feature.id} className="feature-roadmap-item">
        <div className="feature-roadmap-main"><span className={'feature-state-dot '+feature.status} aria-hidden="true"/><div><h2>{feature.title[language]}</h2><p>{feature.benefit[language]}</p></div></div>
        <div className="feature-roadmap-labels"><span className={'feature-priority '+feature.priority}>{t(feature.priority==='high'?'High priority':'Medium priority')}</span><span className={'feature-status '+feature.status}>{statusLabel[feature.status]}</span></div>
        <p className="feature-roadmap-detail">{feature.detail[language]}</p>
      </article>)}
    </div>
    <section className="feature-recent">
      <h2>{t('Recent implemented improvements')}</h2>
      <ul>{RECENT_FEATURE_UPDATES.map(item=><li key={item.en}><span className="feature-state-dot done" aria-hidden="true"/><span>{item[language]}</span><span className="feature-status done">{t('Implemented')}</span></li>)}</ul>
      <small>{t('Implementation status is not production or native platform acceptance. Actual USB embedding and macOS validation remain pending.')}</small>
    </section>
  </section>;
}
