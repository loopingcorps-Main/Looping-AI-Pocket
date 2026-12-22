import {zipSync,strToU8} from 'fflate';
import type {SpreadsheetValue} from '../contracts/reports.ts';

type ReportSheet={name:string;rows:SpreadsheetValue[][]};
const xml=(value:string)=>value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
function columnName(index:number):string{let name='';for(let value=index+1;value>0;value=Math.floor((value-1)/26))name=String.fromCharCode(65+(value-1)%26)+name;return name;}

/** Writes values only. Even text beginning with '=' is an inline string, never a formula. */
export function generateExcelReport(sheets:ReportSheet[]):Uint8Array{
  if(!sheets.length||sheets.length>8||new Set(sheets.map(sheet=>sheet.name)).size!==sheets.length||sheets.some(sheet=>!sheet.name||sheet.name.length>31||/[\\/:*?\[\]]/.test(sheet.name)))throw new Error('Invalid report sheet names');
  const files:Record<string,Uint8Array>={};const put=(name:string,value:string)=>files[name]=strToU8(declaration+value);
  const relationships=sheets.map((_,index)=>`<Relationship Id="rId${index+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index+1}.xml"/>`).join('');
  put('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>');
  put('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  put('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'+sheets.map((sheet,i)=>`<sheet name="${xml(sheet.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')+'</sheets></workbook>');
  put('xl/_rels/workbook.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+relationships+`<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  put('xl/styles.xml','<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF27365D"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  let count=0;
  for(const [index,sheet] of sheets.entries()){
    if(sheet.rows.length>10001||sheet.rows.some(row=>row.length>220))throw new Error('Excel report exceeds its row or column limit');
    const width=Math.max(1,...sheet.rows.map(row=>row.length));
    const rows=sheet.rows.map((row,r)=>`<row r="${r+1}">`+row.map((value,c)=>{
      if(value===null)return '';
      if(++count>125000)throw new Error('Excel report exceeds its cell limit');
      const ref=columnName(c)+(r+1),style=r===0?' s="1"':'';
      if(typeof value==='number'){if(!Number.isFinite(value))throw new Error('Invalid numeric report value');return `<c r="${ref}"${style}><v>${value}</v></c>`;}
      if(typeof value==='boolean')return `<c r="${ref}"${style} t="b"><v>${value?1:0}</v></c>`;
      if(value.length>32767)throw new Error('Report cell text exceeds Excel limit');
      return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    }).join('')+'</row>').join('');
    const columns=Array.from({length:width},(_,c)=>{const max=Math.max(12,...sheet.rows.slice(0,200).map(row=>String(row[c]??'').length));return `<col min="${c+1}" max="${c+1}" width="${Math.min(55,max+2)}" customWidth="1"/>`;}).join('');
    put(`xl/worksheets/sheet${index+1}.xml`,`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><cols>${columns}</cols><sheetData>${rows}</sheetData>${sheet.rows.length>1?`<autoFilter ref="A1:${columnName(width-1)}${sheet.rows.length}"/>`:''}</worksheet>`);
  }
  return zipSync(files,{mtime:new Date(1980,0,1)});
}

