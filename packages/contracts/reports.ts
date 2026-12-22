export type SpreadsheetValue=string|number|boolean|null;
export interface SpreadsheetRow {number:number;values:SpreadsheetValue[]}
export interface SpreadsheetSheet {name:string;rows:SpreadsheetRow[]}
export interface SpreadsheetWorkbook {sheets:SpreadsheetSheet[];date1904:boolean;cachedFormulas:number;uncachedFormulas:number}
export interface SpreadsheetColumn {index:number;name:string}
export interface SpreadsheetSheetInfo {name:string;columns:SpreadsheetColumn[];rowCount:number;suggestedDateColumn:number|null}
export interface SpreadsheetInspection {fileId:string;sheets:SpreadsheetSheetInfo[];warnings:string[]}
export interface ProjectReportInput {
  format:'pdf'|'xlsx';title:string;messageId:string|null;
  sourceFileId:string|null;sheet:string|null;year:number|null;dateColumn:number|null;amountColumn:number|null;
}
