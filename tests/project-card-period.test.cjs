const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8'),start=source.indexOf('function dashboardLocalDate('),end=source.indexOf('function dashboardPeriodTotals('),periodStart=source.indexOf('const RR_PROJECT_COST_CATS='),periodEnd=source.indexOf('function rrProjectRenderPeriodSummary(');
assert.ok(start>=0&&end>start&&periodStart>=0&&periodEnd>periodStart);
const env={RR_ASSET_CATEGORY:'Aset Reka Ruang',rrExpenseCategory:t=>t.expense_category==='Bahan'&&t.description?.startsWith('[ASSET]')?'Aset Reka Ruang':t.expense_category||'-',money:n=>'Rp '+n,esc:String,rrOpsPlan:p=>({budget:p.budget||{}})};
vm.createContext(env);
vm.runInContext(source.slice(start,end)+source.slice(periodStart,periodEnd),env);
vm.runInContext(`const projects=[
  {id:'old',start_date:'2026-11-15',project_value:20000000,budget:{Bahan:5000000,Jasa:3000000}},
  {id:'new',start_date:'2026-12-05',project_value:10000000},
  {id:'no-activity',start_date:'2026-10-01',project_value:4000000},
  {id:'fallback',created_at:'2026-11-30T18:00:00Z',project_value:500000}
]; const tx=[
  {project_id:'old',type:'income',amount:6000000,tx_date:'2026-11-20'},
  {project_id:'old',type:'income',amount:3000000,tx_date:'2026-12-02'},
  {project_id:'old',type:'expense',amount:1500000,expense_category:'Bahan',tx_date:'2026-12-01'},
  {project_id:'old',type:'expense',amount:900000,expense_category:'Jasa',tx_date:'2026-12-31'},
  {project_id:'old',type:'expense',amount:600000,expense_category:'Bahan',description:'[ASSET] tagged',tx_date:'2026-12-20'},
  {project_id:'old',type:'expense',amount:100000,expense_category:'Transport',tx_date:'2026-12-25'},
  {project_id:'old',type:'expense',amount:2000000,expense_category:'Bahan',tx_date:'2026-11-30'},
  {project_id:'old',type:'expense',amount:700000,expense_category:'Design',tx_date:'2027-01-01'},
  {project_id:'new',type:'expense',amount:200000,expense_category:'Design',tx_date:'2026-12-06'},
  {project_id:'hidden-project',type:'expense',amount:999999999,expense_category:'Bahan',tx_date:'2026-12-05'}
];const dec=rrProjectPeriodFromSelection('month','2026-12');
const decData=rrProjectPeriodData(projects,tx,dec);
const range=rrProjectPeriodFromSelection('range','','2026-12-01','2026-12-20');
const rangeData=rrProjectPeriodData(projects,tx,range);
const all=rrProjectPeriodData(projects,tx,{mode:'all'});`,env);
let passed=0;const get=expr=>JSON.parse(JSON.stringify(vm.runInContext(expr,env)));
function check(label,expr,expected){assert.deepEqual(get(expr),expected,label);console.log('PASS',label);passed++}
function throws(label,expr){assert.throws(()=>vm.runInContext(expr,env),undefined,label);console.log('PASS',label);passed++}
check('Month boundaries','dec',{mode:'month',start:'2026-12-01',end:'2026-12-31'});
check('Quick current month','rrProjectPeriodFromSelection("current","","","","2026-12-26")',{mode:'current',start:'2026-12-01',end:'2026-12-31'});
check('Leap February','rrProjectPeriodFromSelection("month","2028-02")',{mode:'month',start:'2028-02-01',end:'2028-02-29'});
throws('Reverse date range rejected','rrProjectPeriodFromSelection("range","","2026-12-20","2026-12-01")');
throws('Missing date rejected','rrProjectPeriodFromSelection("range","","","2026-12-20")');
check('Old project with new transactions retained','decData.list.map(p=>p.id)',['old','new','fallback']);
check('All-project option retains projects with no activity','rrProjectPeriodData(projects,tx,dec,"all").list.map(p=>p.id)',['old','new','no-activity','fallback']);
check('Tagged asset not counted twice as bahan','decData.perProject.get("old").byCat',{Bahan:1500000,Jasa:900000,Design:0,'Aset Reka Ruang':600000,Lainnya:100000});
check('Period expense categories and hidden project excluded','decData.total.byCat',{Bahan:1500000,Jasa:900000,Design:200000,'Aset Reka Ruang':600000,Lainnya:100000});
check('Period income','decData.total.income',3000000);
check('Period expense','decData.total.expense',3300000);
check('Current receivable not filtered','decData.perProject.get("old").receivable',11000000);
check('Inclusive range start and end','rangeData.perProject.get("old").expense',2100000);
check('Range excludes later expenses','rangeData.perProject.get("old").byCat.Jasa',0);
check('All-time expense','all.total.expense',6000000);
check('All-time income','all.total.income',9000000);
check('No period transaction gives zero','decData.perProject.get("fallback").expense',0);
check('Search/status scope totals only matching projects','rrProjectPeriodData(projects.slice(1,2),tx,dec).total.expense',200000);
check('Card separates RAB from realisasi','rrProjectCardCosts(projects[0],decData.perProject.get("old")).includes("RAB total")',true);
check('Kanban shows compact actuals without RAB column','rrProjectCardCosts(projects[0],decData.perProject.get("old"),{compact:true}).includes("RAB total")',false);
console.log(passed+' tests passed');
