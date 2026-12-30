import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';

/** Creates a paginated text PDF with standard PDF fonts. Unsupported glyphs are represented by their Unicode code point. */
export async function generatePdfReport(title:string,content:string,approvedReview=false):Promise<Uint8Array>{
  if(Buffer.byteLength(content)>512*1024)throw new Error('PDF report exceeds the size limit');
  const document=await PDFDocument.create();document.setTitle(title);document.setAuthor('Looping AI Pocket');
  const normal=await document.embedFont(StandardFonts.Helvetica),strong=await document.embedFont(StandardFonts.HelveticaBold);
  const supported=new Set(normal.getCharacterSet());const printable=(value:string)=>[...value].map(char=>supported.has(char.codePointAt(0)!)?char:char==='\n'?'\n':`[U+${char.codePointAt(0)!.toString(16).toUpperCase()}]`).join('');
  const pageWidth=595.28,pageHeight=841.89,margin=48,bodyWidth=pageWidth-2*margin;
  let page=document.addPage([pageWidth,pageHeight]),y=pageHeight-margin;
  const wrap=(value:string,font:typeof normal,size:number):string[]=>{
    const result:string[]=[];let line='';
    for(const word of printable(value).split(/\s+/)){
      const candidate=line?line+' '+word:word;
      if(font.widthOfTextAtSize(candidate,size)<=bodyWidth){line=candidate;continue;}
      if(line)result.push(line);line='';
      for(const char of word){if(line&&font.widthOfTextAtSize(line+char,size)>bodyWidth){result.push(line);line=char;}else line+=char;}
    }
    if(line||!result.length)result.push(line);return result;
  };
  function newPage(){page=document.addPage([pageWidth,pageHeight]);y=pageHeight-margin;}
  function line(value:string,font:typeof normal,size:number,spacing:number,color=rgb(0.13,0.17,0.25)){
    for(const item of wrap(value,font,size)){if(y<margin+30)newPage();page.drawText(item,{x:margin,y:y-size,font,size,color});y-=spacing;}
  }
  line(title,strong,23,30,rgb(0.15,0.23,0.42));line(approvedReview?'Approved revision / Version validée':'Looping AI Pocket — Human-review draft / Brouillon à valider',normal,10,18);y-=12;
  for(const raw of content.split(/\r?\n/)){if(document.getPageCount()>180)throw new Error('PDF report exceeds page limit');if(!raw.trim()){y-=8;continue;}if(approvedReview){line(raw,normal,10.5,15);continue;}const heading=/^#{1,4}\s+/.test(raw);line(raw.replace(/^#{1,4}\s+/,'').replace(/\*\*/g,''),heading?strong:normal,heading?13:10.5,heading?19:15);}
  const pages=document.getPages();for(const [index,item] of pages.entries()){item.drawText(`Looping AI Pocket  •  ${index+1} / ${pages.length}`,{x:margin,y:25,size:9,font:normal,color:rgb(0.35,0.4,0.48)});}
  return document.save();
}
