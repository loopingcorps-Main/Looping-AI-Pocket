import type {SpreadsheetValue,SpreadsheetWorkbook,SpreadsheetSheet,SpreadsheetSheetInfo,ProjectReportInput} from '../contracts/reports.ts';

function headers(sheet:SpreadsheetSheet){
  const count=Math.max(1,...sheet.rows.map(row=>row.values.length));
  return Array.from({length:count},(_,index)=>String(sheet.rows[0]?.values[index]??'').trim()||'Column '+(index+1));
}
export function inspectWorkbook(workbook:SpreadsheetWorkbook):SpreadsheetSheetInfo[]{
  return workbook.sheets.filter(sheet=>sheet.rows.length).map(sheet=>{
    const names=headers(sheet);const date=names.findIndex(name=>/\b(date|year|année|annee|period|période)\b/i.test(name));
    return {name:sheet.name,columns:names.map((name,index)=>({name,index})),rowCount:Math.max(0,sheet.rows.length-1),suggestedDateColumn:date<0?null:date};
  });
}
export function spreadsheetDate(value:SpreadsheetValue,date1904:boolean):{year:number;month:number|null;iso:string}|null{
  if(typeof value==='number'&&Number.isFinite(value)){
    if(Number.isInteger(value)&&value>=1900&&value<=2100)return {year:value,month:null,iso:String(value)};
    if(value<0||value>100000)return null;const days=Math.floor(value);if(!date1904&&days===60)return null;
    const origin=date1904?Date.UTC(1904,0,1):Date.UTC(1899,11,days<60?31:30);const date=new Date(origin+days*86400000);
    return {year:date.getUTCFullYear(),month:date.getUTCMonth()+1,iso:date.toISOString().slice(0,10)};
  }
  if(typeof value!=='string')return null;const text=value.trim();
  if(/^\d{4}$/.test(text)){const year=Number(text);return year>=1900&&year<=2100?{year,month:null,iso:text}:null;}
  const iso=/^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?(?:T.*)?$/.exec(text);
  const regional=/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(text);
  let year:number,month:number,day:number;
  if(iso){year=Number(iso[1]);month=Number(iso[2]);day=Number(iso[3]??1);}
  else if(regional){year=Number(regional[3]);const a=Number(regional[1]),b=Number(regional[2]);if(year<1900||year>2100||a<1||b<1||a>31||b>31)return null;if(a<=12&&b<=12)return {year,month:null,iso:''};month=a>12?b:a;day=a>12?a:b;}
  else return null;
  if(year<1900||year>2100||month<1||month>12||day<1||day>31)return null;const date=new Date(Date.UTC(year,month-1,day));
  if(date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return null;
  return {year,month,iso:date.toISOString().slice(0,iso&&!iso[3]?7:10)};
}

export function exactNumericTotal(values:number[]):number|string{
  let total=0n,scale=0;
  for(const value of values){
    const [mantissa,exponent='0']=String(value).toLowerCase().split('e');
    const negative=mantissa.startsWith('-'),unsigned=mantissa.replace(/^-/,''),[whole,fraction='']=unsigned.split('.');
    let integer=BigInt(whole+fraction)*(negative?-1n:1n),places=fraction.length-Number(exponent);
    if(places<0){integer*=10n**BigInt(-places);places=0;}
    if(places>scale){total*=10n**BigInt(places-scale);scale=places;}
    total+=integer*10n**BigInt(scale-places);
  }
  const sign=total<0n?'-':'',digits=(total<0n?-total:total).toString().padStart(scale+1,'0');
  const decimal=sign+(scale?digits.slice(0,-scale)+'.'+digits.slice(-scale).replace(/0+$/,''):digits).replace(/\.$/,'');
  const significant=decimal.replace(/[-.]/g,'').replace(/^0+|0+$/g,'').length;
  const numeric=Number(decimal);return Number.isFinite(numeric)&&significant<=15?numeric:decimal;
}

/** Preserve source rows and column order. Generate only explicit arithmetic, never infer currency or calculate market returns. */
export function spreadsheetReport(workbook:SpreadsheetWorkbook,fileName:string,input:ProjectReportInput){
  const sheet=workbook.sheets.find(item=>item.name===input.sheet);if(!sheet?.rows.length)throw new Error('Select a nonempty worksheet');
  const columns=headers(sheet),count=columns.length;
  const valid=(column:number|null)=>column===null||Number.isSafeInteger(column)&&column>=0&&column<count;
  if(!valid(input.dateColumn)||!valid(input.amountColumn)||input.year!==null&&(!Number.isSafeInteger(input.year)||input.year<1900||input.year>2100||input.dateColumn===null))throw new Error('Select a valid year and date column');
  const data:SpreadsheetValue[][]=[['Source row',...columns,...(input.dateColumn!==null?['Parsed date']:[])]];
  const monthly=new Map<string,{rows:number;amounts:number[]}>();const amounts:number[]=[];let excluded=0,unreadable=0;
  for(const row of sheet.rows.slice(1)){
    const date=input.dateColumn===null?null:spreadsheetDate(row.values[input.dateColumn]??null,workbook.date1904);
    if(input.year!==null&&!date){unreadable++;continue;}
    if(input.year!==null&&date?.year!==input.year){excluded++;continue;}
    const amount=input.amountColumn===null?null:row.values[input.amountColumn];const bucket=date?(date.month?`${date.year}-${String(date.month).padStart(2,'0')}`:`${date.year} (month unspecified)`):'No parsed date';
    const values=monthly.get(bucket)??{rows:0,amounts:[]};values.rows++;
    if(typeof amount==='number'&&Number.isFinite(amount)){values.amounts.push(amount);amounts.push(amount);}
    monthly.set(bucket,values);data.push([row.number,...Array.from({length:count},(_,index)=>row.values[index]??null),...(input.dateColumn!==null?[date?.iso||'']:[])]);
  }
  if(data.length===1)throw new Error('No source rows match the selected reporting year');
  const summary:SpreadsheetValue[][]=[['Report detail','Value'],['Source workbook',fileName],['Worksheet',sheet.name],['Year',input.year??'All rows'],['Included data rows',data.length-1],['Other-year rows excluded',excluded],['Unreadable or unrecognized dates excluded',unreadable],['Formula cache','Only existing cached values are copied. No formulas are evaluated.'],['Date interpretation','Original data preserved. Ambiguous dates have no inferred month.']];
  if(input.amountColumn!==null)summary.push(['Numeric column',columns[input.amountColumn]],['Numeric values included',amounts.length],['Non-numeric values ignored',data.length-1-amounts.length],['Sum of numeric values',exactNumericTotal(amounts)],['Amount interpretation','No currency conversion, tax calculation or investment performance inference. Verify units. Totals beyond Excel numeric precision are preserved as decimal text.']);
  const monthlyRows:SpreadsheetValue[][]=[['Period','Included rows',...(input.amountColumn!==null?['Numeric values','Numeric total']:[])],...[...monthly.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([period,value])=>[period,value.rows,...(input.amountColumn!==null?[value.amounts.length,exactNumericTotal(value.amounts)]:[])])];
  return [{name:'Summary',rows:summary},{name:'Data '+(input.year??'all'),rows:data},{name:'Periods',rows:monthlyRows}];
}
