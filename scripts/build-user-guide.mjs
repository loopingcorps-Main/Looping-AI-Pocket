import fs from 'node:fs';
import path from 'node:path';
import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';

const markdown=fs.readFileSync('docs/user/USER_GUIDE_EN_FR.md','utf8').replace(/^\uFEFF/,'');
const sections=markdown.split(/^## /m).slice(1).map(section=>{
  const [heading,...lines]=section.trim().split(/\r?\n/);
  const [language,title]=heading.split(' | ');
  return {language,title,steps:lines.filter(line=>line.startsWith('- ')).map(line=>line.slice(2))};
});
const logo=fs.readFileSync('apps/desktop/renderer/branding/pocket-logo.png');
const folder='output/pdf',tutorial=path.join(folder,'Tutorial');
fs.mkdirSync(tutorial,{recursive:true});
const pdf=await PDFDocument.create();
pdf.setTitle('Looping AI Pocket Personal - User guide / Guide utilisateur');
pdf.setAuthor('Looping AI Pocket');
const regular=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
const image=await pdf.embedPng(logo);
const navy=rgb(.045,.08,.15),violet=rgb(.31,.26,.73),ink=rgb(.11,.15,.23),muted=rgb(.32,.39,.49);
function wrap(text,font,size,width){
  const lines=[];let line='';
  for(const word of text.split(/\s+/)){const next=line?line+' '+word:word;if(line&&font.widthOfTextAtSize(next,size)>width){lines.push(line);line=word;}else line=next;}
  if(line)lines.push(line);
  return lines;
}
for(const [index,section] of sections.entries()){
  const page=pdf.addPage([595.28,841.89]);
  const {width,height}=page.getSize();
  page.drawRectangle({x:0,y:height-134,width,height:134,color:navy});
  page.drawImage(image,{x:42,y:height-85,width:44,height:44});
  page.drawText('LOOPING AI POCKET  /  PERSONAL',{x:100,y:height-58,font:bold,size:11,color:rgb(.8,.84,.97)});
  page.drawText(section.language==='EN'?'USER GUIDE  •  WINDOWS USB':'GUIDE UTILISATEUR  •  CLÉ USB WINDOWS',{x:100,y:height-76,font:regular,size:10,color:rgb(.76,.81,.92)});
  page.drawText(section.title,{x:42,y:height-116,font:bold,size:23,color:rgb(1,1,1)});
  let y=height-174;
  for(const [stepIndex,step] of section.steps.entries()){
    page.drawCircle({x:53,y:y-1,size:11,color:violet});
    page.drawText(String(stepIndex+1),{x:50,y:y-5,size:10,font:bold,color:rgb(1,1,1)});
    const lines=wrap(step,regular,12.5,width-114);
    for(const line of lines){page.drawText(line,{x:74,y:y-4,font:regular,size:12.5,color:ink});y-=19;}
    y-=23;
  }
  if(y<70)throw new Error('Page content overflows: '+section.title);
  page.drawLine({start:{x:42,y:57},end:{x:width-42,y:57},thickness:.6,color:rgb(.82,.85,.91)});
  page.drawText(section.language==='EN'?'Offline personal edition  |  December 2026':'Édition personnelle hors ligne  |  Décembre 2026',{x:42,y:37,size:9,font:regular,color:muted});
  page.drawText(String(index+1)+' / '+sections.length,{x:width-86,y:37,size:9,font:bold,color:muted});
}
fs.writeFileSync(path.join(folder,'Looping-AI-Pocket-User-Guide-EN-FR.pdf'),await pdf.save());
const html=String.raw`<!doctype html><html lang="en" translate="no"><head><meta charset="utf-8"><meta name="google" content="notranslate"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:"><title>Looping AI Pocket | Tutorial</title><style>
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 80% 8%,#282552,#101626 55%,#0b1420);color:#eef0ff;font-family:Segoe UI,Arial,sans-serif;min-height:100vh}header{display:flex;align-items:center;gap:14px;padding:26px 5vw;border-bottom:1px solid #3a4260}header img{width:54px;height:54px;border-radius:12px}header strong{display:block;font-size:20px}header small{color:#a2accb}button,a{color:inherit;font:inherit}button{cursor:pointer;background:#222d45;border:1px solid #465276;border-radius:12px;padding:12px 16px}button:hover,button:focus-visible,a:focus-visible{outline:2px solid #aaa0ff}header button{margin-left:auto}main{max-width:1080px;margin:34px auto;padding:0 20px;display:grid;grid-template-columns:240px 1fr;gap:26px}nav{display:grid;gap:8px;align-content:start}nav button{text-align:left;font-size:14px}nav button.active{background:#6253b9;border-color:#a89bff}article{background:#172235c9;border:1px solid #3a4767;border-radius:22px;padding:30px;box-shadow:0 18px 55px #0005}h1{font-size:30px;margin:0 0 12px}p{color:#b5c1db;line-height:1.6}label{display:flex;align-items:flex-start;gap:12px;padding:15px 0;border-bottom:1px solid #303d57;line-height:1.55;cursor:pointer}input{accent-color:#9b84ff;width:19px;height:19px;flex-shrink:0;margin-top:4px}progress{width:100%;height:10px;accent-color:#ab91ff}footer{display:flex;gap:12px;justify-content:space-between;margin-top:22px;flex-wrap:wrap}a{color:#c1b5ff}#progressText{font-size:13px}#status{color:#a6bddb;font-size:13px}@media(max-width:720px){main{grid-template-columns:1fr}nav{grid-template-columns:repeat(2,1fr)}article{padding:20px}}
</style></head><body><header><img src="data:image/png;base64,LOGO"><div><strong>Looping AI Pocket</strong><small id="subtitle"></small></div><button id="language">Français</button></header><main><nav id="chapters" aria-label="Chapters"></nav><article><h1 id="title"></h1><p id="intro"></p><progress id="progress" max="5" value="0"></progress><p id="progressText"></p><div id="steps"></div><footer><button id="prev"></button><a id="guide" href="../Looping-AI-Pocket-User-Guide-EN-FR.pdf" target="_blank" rel="noopener"></a><button id="next"></button></footer><p id="status"></p></article></main><script>
const sections=SECTIONS;let lang='EN',chapter=0;const done=new Set();
const el=id=>document.getElementById(id);
function render(){const fr=lang==='FR',list=sections.filter(s=>s.language===lang),current=list[chapter];
document.documentElement.lang=lang.toLowerCase();
el('language').textContent=fr?'English':'Français';
el('subtitle').textContent=fr?'Tutoriel hors ligne • Édition personnelle':'Offline tutorial • Personal Edition';
el('title').textContent=current.title;
el('intro').textContent=fr?'Suivez les étapes dans Pocket. Cochez chaque étape réalisée.':'Follow the steps in Pocket. Check each step as you complete it.';
el('chapters').replaceChildren(...list.map((s,i)=>{const b=document.createElement('button');b.textContent=s.title;b.className=i===chapter?'active':'';b.onclick=()=>{chapter=i;render()};return b;}));
el('steps').replaceChildren(...current.steps.map((step,i)=>{const label=document.createElement('label'),box=document.createElement('input'),span=document.createElement('span');box.type='checkbox';const k=chapter+':'+i;box.checked=done.has(k);box.onchange=()=>{if(box.checked)done.add(k);else done.delete(k);update()};span.textContent=step;label.append(box,span);return label;}));
function update(){const count=current.steps.filter((_,i)=>done.has(chapter+':'+i)).length;el('progress').max=current.steps.length;el('progress').value=count;el('progressText').textContent=count+' / '+current.steps.length+(fr?' étapes réalisées':' steps completed');}
update();el('prev').textContent=fr?'Précédent':'Previous';el('next').textContent=fr?'Suivant':'Next';el('prev').disabled=chapter===0;el('next').disabled=chapter===list.length-1;el('guide').textContent=fr?'Ouvrir le guide PDF':'Open PDF guide';el('status').textContent=fr?'Tutoriel local. Les coches disparaissent à la fermeture.':'Local tutorial. Checklist progress is cleared when closed.';}
el('language').onclick=()=>{lang=lang==='EN'?'FR':'EN';render()};el('prev').onclick=()=>{if(chapter>0){chapter--;render()}};el('next').onclick=()=>{if(chapter<6){chapter++;render()}};render();
</script></body></html>`;
fs.writeFileSync(path.join(tutorial,'index.html'),html.replace('LOGO',logo.toString('base64')).replace('SECTIONS',JSON.stringify(sections).replaceAll('<','\\u003c')));

