// Run a private copy in an empty temporary directory, never in the installation.
import {readFileSync} from 'node:fs';
import fs from 'node:fs/promises';

const {matrix,review}=JSON.parse(readFileSync(0,'utf8'));
const headers=matrix[0],height=matrix.length,width=headers.length;
const font={name:'Helvetica Neue',size:10};
const widths=new Map([['No.',65],['Quantity',94],['Comment',170],['Designator',275],
  ['Footprint',205],['Value',140],['Manufacturer Part',205],['Manufacturer',160],
  ['LCSC',114],['Supplier',105]]);

async function build(){
  const {Workbook,SpreadsheetFile,FileBlob}=await import('@oai/artifact-tool');
  const wb=Workbook.create({defaultFont:font.name}),sheet=wb.worksheets.add('BOM');
  const grid=sheet.getRangeByIndexes(0,0,height,width);
  // Leading "=" is parsed as a formula even by the values setter unless escaped.
  grid.values=matrix.map(row=>row.map(v=>typeof v==='string'&&v.startsWith('=')?"'"+v:v));
  if(height>1&&new Set(headers).size===width){
    const table=sheet.tables.add(grid,true,'BOMItems');
    table.showFilterButton=true;
    table.showBandedRows=false;
    sheet.freezePanes.freezeRows(1);
  }
  grid.format={font,wrapText:true,verticalAlignment:'center'};
  for(const [i,h] of headers.entries()){
    grid.getColumn(i).format.columnWidthPx=widths.get(h)??Math.max(125,9*h.length+36);
    if(height===1)continue;
    const body=sheet.getRangeByIndexes(1,i,height-1,1);
    const numeric=matrix.slice(1).every(row=>row[i]===null||typeof row[i]==='number');
    body.format.horizontalAlignment=numeric?'right':'left';
    if(numeric&&(h==='Quantity'||h==='No.'))body.setNumberFormat('0');
  }
  const head=grid.getRow(0);
  head.format={fill:'#DCEAF4',font:{...font,bold:true,color:'#153A53'},
    horizontalAlignment:'center',verticalAlignment:'center'};
  for(const i of review)grid.getRow(i+1).format.fill='#FFE8CE';
  grid.format.autofitRows();
  head.format.rowHeight=23;
  wb.recalculate();
  await (await SpreadsheetFile.exportXlsx(wb)).save('bom.xlsx');

  // A saved file must round-trip, including identifiers with leading zeroes.
  const saved=await SpreadsheetFile.importXlsx(await FileBlob.load('bom.xlsx'));
  const reopened=saved.worksheets.getItem('BOM').getRangeByIndexes(0,0,height,width);
  const values=reopened.values,formulas=reopened.formulas;
  for(const [r,row] of matrix.entries())for(const [c,v] of row.entries()){
    if(formulas[r][c]||(values[r][c]??'')!==(v??''))throw new Error('BOM 单元格回读不一致 '+(r+1)+' 行 '+(c+1)+' 列');
  }
  if(process.argv.includes('--preview')){
    const range='A1:J'+Math.min(10,height);
    const sample=await saved.inspect({kind:'table',range:'BOM!'+range,include:'values,formulas',
      tableMaxRows:3,tableMaxCols:10,maxChars:850});
    const errors=await saved.inspect({kind:'match',searchTerm:'#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!',
      options:{useRegex:true,maxResults:10},maxChars:400});
    console.log(sample.ndjson,errors.ndjson);
    const png=await saved.render({sheetName:'BOM',range,scale:1,format:'png'});
    await fs.writeFile('preview.png',new Uint8Array(await png.arrayBuffer()));
  }
}

await fs.symlink(process.argv[2],'node_modules',process.platform==='win32'?'junction':'dir');
try{await build()}
finally{await fs.unlink('node_modules')}
