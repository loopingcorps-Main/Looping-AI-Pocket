import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {unzipSync,strFromU8} from 'fflate';
import {PDFDocument} from 'pdf-lib';
import {Workspace} from '../packages/domain/workspace.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {generateExcelReport} from '../packages/domain/report-formats.ts';
import {generatePdfReport} from '../packages/domain/pdf-report.ts';
import {readSpreadsheetWorkbook} from '../packages/domain/document-formats.ts';
import {spreadsheetReport,spreadsheetDate,inspectWorkbook,exactNumericTotal} from '../packages/domain/spreadsheet-report.ts';
import {createDocumentParser} from '../packages/domain/document-parser.ts';
import {buildDocumentWorker} from '../scripts/build-document-worker.mjs';

function fixture(t){fs.mkdirSync('test-output',{recursive:true});const root=fs.mkdtempSync(path.resolve('test-output/web-report-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));const ws=new Workspace(root);ws.initialize();return ws;}
const sourceSheets=[{name:'Investments',rows:[['Date','Asset','Amount','Note'],['2021-12-31','Previous year',80,''],['2022-01-08','Cedar',125.5,'=HYPERLINK("https://example.com","x")'],[44593,'Maple',250,'Excel serial'],['2023-01-02','Next year',90,''],['unknown','Unclear',10,'']]}];
test('actual XLSX report filters year across ISO and Excel serial dates and preserves typed values without formulas',()=>{
  const source=generateExcelReport(sourceSheets),workbook=readSpreadsheetWorkbook(source);assert.equal(inspectWorkbook(workbook)[0].suggestedDateColumn,0);
  assert.equal(spreadsheetDate(44593,false).year,2022);assert.equal(spreadsheetDate('03/04/2022',false).month,null);assert.equal(spreadsheetDate(60,false),null);
  const report=spreadsheetReport(workbook,'source.xlsx',{format:'xlsx',title:'2022 detail',messageId:null,sourceFileId:'x',sheet:'Investments',year:2022,dateColumn:0,amountColumn:2});
  const output=generateExcelReport(report),parsed=readSpreadsheetWorkbook(output),data=parsed.sheets.find(sheet=>sheet.name==='Data 2022');
  assert.equal(data.rows.length,3);assert.deepEqual(data.rows.slice(1).map(row=>row.values[2]),['Cedar','Maple']);assert.deepEqual(data.rows.slice(1).map(row=>row.values[3]),[125.5,250]);
  assert.equal(parsed.sheets[0].rows.find(row=>row.values[0]==='Sum of numeric values').values[1],375.5);
  assert.equal(exactNumericTotal([0.1,0.2]),0.3);assert.equal(exactNumericTotal([1000000000000000,0.01]),'1000000000000000.01');
  const sheetXml=strFromU8(unzipSync(output)['xl/worksheets/sheet2.xml']);assert.match(sheetXml,/HYPERLINK/);assert.doesNotMatch(sheetXml,/<f[ >]/);
});
test('PDF generation creates paginated valid PDF with French and safe unsupported glyph representation',async()=>{
  const pdf=await generatePdfReport('Rapport 2022','Résumé des investissements: 375,50 €\n'+('Ligne de détail.\n'.repeat(90))+'中文');
  const document=await PDFDocument.load(pdf);assert.ok(document.getPageCount()>1);assert.equal(document.getTitle(),'Rapport 2022');
});
test('project creates actual PDF and detailed Excel in Generated without writing outside workspace',async t=>{
  const ws=fixture(t),workerDir=path.join(ws.root,'worker');await buildDocumentWorker(workerDir);const parser=createDocumentParser(path.join(workerDir,'document-worker.cjs'));const store=new ProjectStore(ws,parser);
  const project=store.createProject('Fictional investment').projects[0],chat=project.conversations[0];const source=path.join(ws.root,'sample.xlsx');fs.writeFileSync(source,generateExcelReport(sourceSheets));const imported=store.importFiles(project.id,chat.id,[source]).projects[0].documents[0];
  const inspection=await store.inspectSpreadsheet(project.id,imported.id);assert.equal(inspection.sheets[0].name,'Investments');
  store.addMessage(chat.id,'Create a 2022 report');const ctx=store.conversationContext(chat.id,'send',1024);store.saveGeneratedResponse(chat.id,ctx.anchor,null,'Fictional source review for 2022.','ollama','models/fixture.gguf');const message=store.list().projects[0].conversations[0].messages.at(-1);
  const input={format:'xlsx',title:'2022 detail',messageId:message.id,sourceFileId:imported.id,sheet:'Investments',year:2022,dateColumn:0,amountColumn:2};
  const xlsx=(await store.createReport(chat.id,input)).projects[0].generatedDocuments.at(-1);assert.match(xlsx.relativePath,/\/Generated\/.*\.xlsx$/);assert.equal(readSpreadsheetWorkbook(fs.readFileSync(ws.resolve(xlsx.relativePath))).sheets.find(sheet=>sheet.name==='Data 2022').rows.length,3);
  const pdf=(await store.createReport(chat.id,{...input,format:'pdf',sourceFileId:null,sheet:null,year:null,dateColumn:null,amountColumn:null})).projects[0].generatedDocuments.at(-1);assert.match(pdf.relativePath,/\.pdf$/);assert.match(await store.previewGenerated(project.id,pdf.id),/Fictional source review for 2022/);await parser.shutdown();
});
