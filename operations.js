// Operational tools. Existing schema only. No changes to historical finance records.
const RR_OPS_KEY='rr_ops_defaults_v1';
const RR_BUDGET_CATS=['Bahan','Jasa','Design','Lainnya'];
function rrOpsDefaults(){
  const base={dp:50,progress:20,final:30,warranty:3,targetMargin:30,duration:14};
  try{return {...base,...JSON.parse(localStorage.getItem(RR_OPS_KEY)||'{}')}}catch{return base}
}
function rrOpsDateAdd(date,days){
  if(!date)return '';
  const d=new Date(date+'T00:00:00Z');if(!Number.isFinite(d.getTime()))return '';
  d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);
}
function rrOpsPlan(p){
  const raw=p._rrMeta?.operations||{}, defaults=rrOpsDefaults();
  return {budget:{Bahan:null,Jasa:null,Design:null,Lainnya:null,...raw.budget},deadline:raw.deadline||'',warranty:raw.warranty??defaults.warranty,terms:raw.terms||null};
}
function rrOpsTermRows(value,terms,income){
  if(!terms)return [];
  const labels=['DP','Progress','Pelunasan'];
  const total=Math.round(Number(value||0));let remaining=Math.max(0,Number(income||0)),allocated=0;
  return labels.map((name,i)=>{
    const t=terms[i],amount=i===2?total-allocated:Math.round(total*Number(t.percent)/100);
    allocated+=amount;
    const paid=Math.min(Math.max(0,amount),remaining);remaining-=paid;
    return {name,percent:Number(t.percent),due:t.due||'',amount,paid,outstanding:Math.max(0,amount-paid)};
  });
}
function rrOpsValidateTerms(terms){
  return Array.isArray(terms)&&terms.length===3&&terms.every(t=>Number.isFinite(t.percent)&&t.percent>=0&&t.percent<=100)&&Math.abs(terms.reduce((a,t)=>a+t.percent,0)-100)<0.000001;
}
function rrOpsCompletionDate(p){
  const b=state.basts.find(x=>x.project_id===p.id&&x.bast_type==='final'&&x.status==='signed');
  return b?.bast_date||'';
}
function rrOpsWarrantyEnd(date,months){
  if(!date)return '';
  const d=new Date(date+'T00:00:00Z');if(!Number.isFinite(d.getTime()))return '';
  const day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+months);
  const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
  d.setUTCDate(Math.min(day,last));return d.toISOString().slice(0,10);
}
function rrOpsPlanPane(id){
  const p=projectById(id),plan=rrOpsPlan(p),f=financials(id),d=rrOpsDefaults(),terms=plan.terms||[{percent:d.dp,due:''},{percent:d.progress,due:''},{percent:d.final,due:''}];
  const actual={...f.byCat,Lainnya:f.expense-Number(f.byCat.Bahan||0)-Number(f.byCat.Jasa||0)-Number(f.byCat.Design||0)};
  const hasBudget=RR_BUDGET_CATS.some(k=>plan.budget[k]!=null);
  const budget=RR_BUDGET_CATS.reduce((sum,k)=>sum+Number(plan.budget[k]||0),0);
  const done=rrOpsCompletionDate(p),end=rrOpsWarrantyEnd(done,Number(plan.warranty)),todayWib=dashboardLocalDate();
  const locked=p._rrInvalid||p.finance_closed_at;
  const rows=RR_BUDGET_CATS.map(k=>'<tr><td>'+k+'</td><td><input class="input ops-money" type="number" min="0" step="1" name="budget_'+k+'" value="'+esc(plan.budget[k]??'')+'" placeholder="Belum diisi"></td><td>'+money(actual[k]||0)+'</td><td>'+(plan.budget[k]==null?'—':money(Number(plan.budget[k])-Number(actual[k]||0)))+'</td></tr>').join('');
  const termRows=rrOpsTermRows(p.project_value,terms,f.income);
  return '<section class="tab-pane" data-pane="operations"><h3>RAB, Jadwal & Termin</h3><div class="notice">RAB adalah target biaya, bukan transaksi. Termin menggunakan alokasi pembayaran berurutan DP → Progress → Pelunasan. Tidak menambah transaksi otomatis.</div><form id="rrOpsPlanForm" data-project="'+esc(id)+'"><fieldset '+(locked?'disabled':'')+' class="ops-fieldset"><div class="form-grid"><label>Target selesai<input class="input" type="date" name="deadline" value="'+esc(plan.deadline)+'"></label><label>Garansi (bulan)<input class="input" type="number" name="warranty" min="0" max="120" step="1" value="'+esc(plan.warranty)+'"></label></div><p class="muted">'+(plan.deadline?'Target '+dateID(plan.deadline)+(p.status!=='Selesai'&&plan.deadline<todayWib?' • Terlambat':''):'Target belum ditetapkan')+(done?' • BAST akhir '+dateID(done)+' • Garansi hingga '+dateID(end):' • Garansi dihitung dari BAST akhir Signed')+'</p><h3>RAB vs Realisasi</h3><div class="table-wrap"><table><thead><tr><th>Kategori</th><th>Anggaran</th><th>Realisasi</th><th>Sisa Anggaran</th></tr></thead><tbody>'+rows+'</tbody></table></div><div class="work-volume-summary">'+dashboardMetricBreakdown('Total anggaran',budget,hasBudget?'RAB tercatat':'Belum diisi')+dashboardMetricBreakdown('Pengeluaran aktual',f.expense)+(hasBudget?dashboardMetricBreakdown('Target profit',Number(p.project_value)-budget):'')+dashboardMetricBreakdown('Estimasi profit saat ini',f.margin)+'</div><h3>Termin Pembayaran</h3><p class="muted">'+(plan.terms?'Termin proyek tersimpan.':'Simulasi default — simpan untuk menetapkan termin proyek.')+'</p><div class="table-wrap"><table><thead><tr><th>Termin</th><th>%</th><th>Jatuh tempo</th><th>Tagihan</th><th>Alokasi dibayar</th><th>Sisa</th><th>Invoice</th></tr></thead><tbody>'+termRows.map((t,i)=>'<tr><td>'+t.name+'</td><td><input name="term_'+i+'" type="number" class="input ops-percent" min="0" max="100" step="0.01" value="'+t.percent+'" required></td><td><input name="due_'+i+'" type="date" class="input" value="'+esc(t.due)+'"></td><td>'+money(t.amount)+'</td><td>'+money(t.paid)+'</td><td>'+money(t.outstanding)+(t.due&&t.due<todayWib&&t.outstanding>0?' <span class="pill warn">Jatuh tempo</span>':'')+'</td><td>'+(plan.terms&&t.outstanding>0?'<button type="button" class="btn ghost small" data-action="ops-term-invoice" data-id="'+esc(id)+'" data-term-index="'+i+'">Invoice</button>':'—')+'</td></tr>').join('')+'</tbody></table></div><div class="modal-actions"><button class="btn primary" type="submit">Simpan RAB & Termin</button></div></fieldset></form>'+(locked?'<p class="muted">Rencana proyek terkunci setelah tutup keuangan atau metadata tidak terbaca.</p>':'')+'</section>';
}
let rrOpsSaving=false;
async function rrOpsSavePlan(form){
  if(rrOpsSaving)return;
  const p=projectById(form.dataset.project);if(!p||p._rrInvalid||p.finance_closed_at)return alert('Proyek terkunci.');
  const fd=Object.fromEntries(new FormData(form).entries()),budget={};
  for(const k of RR_BUDGET_CATS){const v=fd['budget_'+k];budget[k]=v===''?null:Number(v);if(budget[k]!==null&&(!Number.isSafeInteger(budget[k])||budget[k]<0))return alert('Anggaran harus rupiah bulat nonnegatif.')}
  const terms=[0,1,2].map(i=>({percent:Number(fd['term_'+i]),due:fd['due_'+i]||''}));
  if(!rrOpsValidateTerms(terms))return alert('Jumlah persentase termin harus 100%.');
  const warranty=Number(fd.warranty);if(!Number.isInteger(warranty)||warranty<0||warranty>120)return alert('Garansi tidak valid.');
  rrOpsSaving=true;const btn=form.querySelector('[type=submit]');btn.disabled=true;
  try{
    await rrWriteProject(p.id,(meta,row)=>{if(meta.close)throw Error('Keuangan sudah ditutup.');return {meta:{...meta,operations:{...meta.operations,budget,terms,warranty,deadline:fd.deadline||''}}}},p._rrRawNotes);
    await refresh();toast('RAB, jadwal dan termin tersimpan');
  }catch(e){alert('Gagal menyimpan: '+e.message)}finally{rrOpsSaving=false;btn.disabled=false}
}
function rrOpsFinanceLedger(){
  return [...state.transactions,...state.profitDistributions.map(x=>({...x,type:'distribution',tx_date:x.paid_date,description:x.recipient_name+(x.notes?' — '+x.notes:'')}))];
}
function rrOpsCategory(t){return t.type==='distribution'?'Bagi Hasil':t.type==='income'?(t.income_category||'-'):(t.expense_category||'-')}
function rrOpsFilteredLedger(rows,filters,projects){
  const names=new Map(projects.map(p=>[p.id,p]));
  const query=String(filters.query||'').trim().toLowerCase();
  return rows.filter(t=>{
    const p=names.get(t.project_id),date=String(t.tx_date||'');
    return (!filters.project||t.project_id===filters.project)&&(!filters.type||t.type===filters.type)&&(!filters.category||rrOpsCategory(t)===filters.category)&&(!filters.from||date&&date>=filters.from)&&(!filters.to||date&&date<=filters.to)&&(!query||[t.description,t.amount,p?.name,p?.client_name,rrOpsCategory(t)].join(' ').toLowerCase().includes(query));
  }).sort((a,b)=>String(b.tx_date||'').localeCompare(String(a.tx_date||''))||String(b.id||'').localeCompare(String(a.id||'')));
}
function rrOpsSetOptions(el,options,label){
  const old=el.value;el.innerHTML='<option value="">'+esc(label)+'</option>'+options.map(([v,l])=>'<option value="'+esc(v)+'">'+esc(l)+'</option>').join('');if(options.some(x=>x[0]===old))el.value=old;
}
function rrOpsFinanceFilters(){
  return {query:$('#rrFinanceQuery').value,project:$('#rrFinanceProject').value,type:$('#rrFinanceType').value,category:$('#rrFinanceCategory').value,from:$('#rrFinanceFrom').value,to:$('#rrFinanceTo').value};
}
function rrOpsFinanceView(){
  const ledger=rrOpsFinanceLedger();
  rrOpsSetOptions($('#rrFinanceProject'),state.projects.map(p=>[p.id,p.name]),'Semua proyek');
  rrOpsSetOptions($('#rrFinanceCategory'),[...new Set(ledger.map(rrOpsCategory))].sort().map(x=>[x,x]),'Semua kategori');
  const filters=rrOpsFinanceFilters();
  if(filters.from&&filters.to&&filters.from>filters.to){$('#rrFinanceInfo').textContent='Rentang tanggal tidak valid.';$('#allTransactionsBody').innerHTML='<tr><td colspan="7">Perbaiki rentang tanggal.</td></tr>';return}
  const list=rrOpsFilteredLedger(ledger,filters,state.projects);
  const income=list.filter(t=>t.type==='income').reduce((a,t)=>a+Number(t.amount||0),0),expense=list.filter(t=>t.type==='expense').reduce((a,t)=>a+Number(t.amount||0),0),shares=list.filter(t=>t.type==='distribution').reduce((a,t)=>a+Number(t.amount||0),0);
  $('#rrFinanceInfo').textContent=list.length+' transaksi • Masuk '+money(income)+' • Biaya '+money(expense)+' • Bagi hasil '+money(shares)+' • Arus bersih '+money(income-expense-shares)+'. Kartu di atas tetap total seluruh waktu.';
  $('#allTransactionsBody').innerHTML=list.length?list.map(t=>'<tr><td>'+dateID(t.tx_date)+'</td><td>'+esc(projectById(t.project_id)?.name||'-')+'</td><td>'+({income:'Pemasukan',expense:'Pengeluaran',distribution:'Distribusi Laba'}[t.type]||esc(t.type))+'</td><td>'+esc(rrOpsCategory(t))+'</td><td>'+esc(t.description)+'</td><td class="'+(t.type==='income'?'money-in':'money-out')+'">'+(t.type==='income'?'+':'-')+' '+money(t.amount)+'</td><td>'+transactionActions(t)+'</td></tr>').join(''):'<tr><td colspan="7">Tidak ada transaksi sesuai filter.</td></tr>';
}
function rrOpsCsvCell(value){
  let text=String(value??'');if(typeof value!=='number'&&/^[\s]*[=+\-@]/.test(text))text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
function rrOpsDownload(name,text,type){
  const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function rrOpsExportFinance(){
  const f=rrOpsFinanceFilters();if(f.from&&f.to&&f.from>f.to)return alert('Rentang tanggal tidak valid.');
  const rows=rrOpsFilteredLedger(rrOpsFinanceLedger(),f,state.projects);
  const data=[['Tanggal','Proyek','Client','Jenis','Kategori','Keterangan','Pemasukan','Pengeluaran','Bagi Hasil'],...rows.map(t=>[t.tx_date,projectById(t.project_id)?.name,projectById(t.project_id)?.client_name,t.type,rrOpsCategory(t),t.description,t.type==='income'?Number(t.amount):0,t.type==='expense'?Number(t.amount):0,t.type==='distribution'?Number(t.amount):0])];
  rrOpsDownload('Reka-Ruang-Transaksi-'+dashboardLocalDate()+'.csv','\uFEFF'+data.map(r=>r.map(rrOpsCsvCell).join(';')).join('\r\n'),'text/csv;charset=utf-8');
}
function rrOpsRenderKanban(list){
  return '<div class="ops-kanban">'+ALL_STATUSES.map(stage=>'<section class="ops-kanban-column"><h3>'+esc(stage)+' <span class="muted">('+list.filter(p=>p.status===stage).length+')</span></h3>'+list.filter(p=>p.status===stage).map(p=>'<button class="ops-kanban-card" data-action="open-project" data-id="'+esc(p.id)+'"><strong>'+esc(p.name)+'</strong><small>'+esc(p.client_name||'')+'</small><b>'+money(p.project_value)+'</b><small>'+ (rrOpsPlan(p).deadline?'Target '+dateID(rrOpsPlan(p).deadline):'Target belum diisi')+'</small></button>').join('')+'</section>').join('')+'</div>';
}
function rrOpsDocumentList(){
  const q=$('#rrDocSearch').value.trim().toLowerCase(),type=$('#rrDocType').value;
  return state.documents.filter(d=>(!type||d.doc_type===type)&&(!q||[d.doc_number,projectById(d.project_id)?.name,projectById(d.project_id)?.client_name,d.issued_date].join(' ').toLowerCase().includes(q)));
}
function rrOpsDocumentActions(d){
  return '<button class="btn ghost small" data-action="ops-copy-doc" data-id="'+esc(d.id)+'">Duplikasi</button> <button class="btn ghost small" data-action="ops-message-doc" data-id="'+esc(d.id)+'">Pesan WA</button>';
}
async function rrOpsCopyDoc(id){
  const d=state.documents.find(x=>x.id===id);if(!d)return;
  await openDocBuilder(d.project_id,d.doc_type);
  const form=$('#docForm');
  for(const [k,v] of Object.entries(d.content||{}))if(!['project_id','doc_type','issued_date','due_date','valid_until'].includes(k)&&form.elements[k]&&typeof v!=='object')form.elements[k].value=v??'';
  if(form.elements.amount)form.elements.amount.value=d.amount;
  $('#docDialogSub').textContent+=' • Salinan '+d.doc_number+' (nomor baru saat disimpan)';
}
function rrOpsMessageDoc(id){
  const d=state.documents.find(x=>x.id===id),p=d&&projectById(d.project_id);if(!p)return;
  const msg='Halo '+(p.client_name||'Bapak/Ibu')+', berikut '+docLabel(d.doc_type)+' '+d.doc_number+' untuk proyek '+p.name+' dengan nominal '+money(d.amount)+'. Terima kasih. — Reka Ruang';
  const phone=String(p.client_phone||'').replace(/\D/g,'').replace(/^0/,'62');
  window.open('https://wa.me/'+phone+'?text='+encodeURIComponent(msg),'_blank','noopener,noreferrer');
}
function rrOpsSaveDefaults(form){
  const fd=Object.fromEntries(new FormData(form).entries()),d={dp:Number(fd.dp),progress:Number(fd.progress),final:Number(fd.final),warranty:Number(fd.warranty),targetMargin:Number(fd.targetMargin),duration:Number(fd.duration)};
  if(!rrOpsValidateTerms([{percent:d.dp},{percent:d.progress},{percent:d.final}])||!Number.isInteger(d.warranty)||d.warranty<0||d.warranty>120||!Number.isInteger(d.duration)||d.duration<1||d.duration>3650||!Number.isFinite(d.targetMargin)||d.targetMargin<0||d.targetMargin>100)return alert('Periksa nilai default. Termin harus berjumlah 100%.');
  localStorage.setItem(RR_OPS_KEY,JSON.stringify(d));toast('Default tersimpan di browser ini');
}
function rrOpsRenderDefaults(){const f=$('#rrOpsDefaultsForm');for(const [k,v] of Object.entries(rrOpsDefaults()))if(f.elements[k])f.elements[k].value=v}
function rrOpsExportBackup(){
  if(!confirm('Unduh salinan data yang sedang dimuat? File berisi data bisnis dan client. Simpan di tempat aman. Tidak termasuk file lampiran atau backup database penuh.'))return;
  const data={exported_at:new Date().toISOString(),projects:state.projects.map(p=>{const {_rrMeta,_rrRawNotes,_rrInvalid,finance_closed_at,finance_close_income,finance_close_expense,finance_close_profit,...rest}=p;return {...rest,notes:_rrRawNotes}}),transactions:state.transactions,progress:state.progress,files:state.files,basts:state.basts,documents:state.documents,settings:state.settings};
  rrOpsDownload('Reka-Ruang-Salinan-Data-'+dashboardLocalDate()+'.json',JSON.stringify(data,null,2),'application/json');
}
document.addEventListener('submit',e=>{if(e.target.id==='rrOpsPlanForm'){e.preventDefault();rrOpsSavePlan(e.target)}if(e.target.id==='rrOpsDefaultsForm'){e.preventDefault();rrOpsSaveDefaults(e.target)}});
