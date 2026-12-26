// Operational tools. Existing schema only. No changes to historical finance records.
const RR_OPS_KEY='rr_ops_defaults_v1';
// Do not read app.js constants at script load time (app.js loads last).
const RR_BUDGET_CATS=['Bahan','Jasa','Design','Aset Reka Ruang','Lainnya'];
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
  const automatic=rrCostBudget(p._rrMeta?.workItems||[]);
  const manualBudget={Bahan:null,Jasa:null,Design:null,[RR_ASSET_CATEGORY]:null,Lainnya:null,...raw.budget};
  const budget=Object.fromEntries(RR_BUDGET_CATS.map(k=>[k,manualBudget[k]??automatic.budget[k]]));
  return {budget,manualBudget,automatic,deadline:raw.deadline??'',warranty:raw.warranty??defaults.warranty,terms:raw.terms||null};
}
function rrOpsBudgetComplete(p,plan,actual){
  const hasCostPlan=(p._rrMeta?.workItems||[]).some(item=>item.cost_plan);
  return RR_BUDGET_CATS.every(k=>plan.budget[k]!=null||(!hasCostPlan&&k===RR_ASSET_CATEGORY&&!actual[k]));
}
function rrOpsCostOverview(p){
  const plan=rrOpsPlan(p),f=financials(p.id),actual={...f.byCat,Lainnya:f.expense-Number(f.byCat.Bahan||0)-Number(f.byCat.Jasa||0)-Number(f.byCat.Design||0)-Number(f.byCat[RR_ASSET_CATEGORY]||0)};
  const rows=RR_BUDGET_CATS.map(k=>'<tr><td>'+esc(k)+'</td><td>'+(plan.budget[k]==null?'—':money(plan.budget[k]))+'</td><td>'+money(actual[k]||0)+'</td></tr>').join('');
  const complete=rrOpsBudgetComplete(p,plan,actual),sum=RR_BUDGET_CATS.reduce((a,k)=>a+Number(plan.budget[k]||0),0);
  return '<h3>Estimasi Biaya Proyek</h3><div class="table-wrap"><table><thead><tr><th>Kategori</th><th>RAB</th><th>Realisasi</th></tr></thead><tbody>'+rows+'</tbody></table></div><div class="work-volume-summary">'+dashboardMetricBreakdown(complete?'Total estimasi modal':'Subtotal RAB diketahui',sum)+(complete?dashboardMetricBreakdown('Estimasi profit',Number(p.project_value)-sum):'')+'</div><p class="muted">'+(complete?'Estimasi menggunakan RAB; realisasi dari transaksi.':'Lengkapi tarif di Volume Pekerjaan atau anggaran manual di RAB & Termin untuk menghitung estimasi profit penuh.')+'</p>';
}
function rrOpsTermRows(value,terms,income){
  if(!terms)return [];
  const labels=['DP','Progress','Pelunasan'];
  const total=Math.round(Number(value||0));let remaining=Math.max(0,Number(income||0)),allocated=0;
  return labels.map((name,i)=>{
    const t=terms[i],cumulative=terms.slice(0,i+1).reduce((sum,v)=>sum+Number(v.percent),0),amount=i===2?total-allocated:Math.min(total,Math.round(total*cumulative/100))-allocated;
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
function rrOpsAddendumPane(p){
  const items=p._rrMeta?.operations?.addenda||[],locked=p._rrInvalid||p.finance_closed_at;
  const rows=items.map(x=>'<tr><td>'+dateID(x.date)+'</td><td>'+esc(x.description)+'</td><td>'+money(x.delta)+'</td><td>'+money(x.before)+'</td><td>'+money(x.after)+'</td></tr>').join('');
  return '<h3>Addendum Nilai Kontrak</h3><p class="muted">Perubahan nilai kontrak tercatat di sini. Rincian volume dan pekerjaan tetap harus disesuaikan terpisah; tidak otomatis mencatat pemasukan.</p><div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Alasan / pekerjaan</th><th>Perubahan</th><th>Nilai sebelumnya</th><th>Nilai setelahnya</th></tr></thead><tbody>'+(rows||'<tr><td colspan="5">Belum ada addendum.</td></tr>')+'</tbody></table></div>'+(locked?'':'<form id="rrOpsAddendumForm" class="form-grid" data-project="'+esc(p.id)+'"><label>Tanggal<input class="input" name="date" type="date" value="'+esc(dashboardLocalDate())+'" required></label><label>Tambah (+) atau Kurang (−) Rp<input class="input" name="delta" type="text" inputmode="text" data-rupiah="signed" autocomplete="off" data-rupiah-step="1" required></label><label class="span-2">Alasan / pekerjaan tambahan<textarea class="input" name="description" maxlength="300" required></textarea></label><div class="span-2"><button class="btn primary" type="submit">Simpan Addendum</button></div></form>');
}
let rrAddendumSaving=false;
async function rrOpsSaveAddendum(form){
  if(rrAddendumSaving)return;
  const p=projectById(form.dataset.project),fd=rrRupiahFormValues(form);if(!fd)return;const delta=Number(fd.delta),desc=String(fd.description||'').trim();
  if(!p||p.finance_closed_at||p._rrInvalid||!Number.isSafeInteger(delta)||!delta||!desc||!fd.date)return alert('Periksa data addendum.');
  const before=Number(p.project_value),after=before+delta;
  if(!Number.isSafeInteger(after)||after<0)return alert('Nilai kontrak setelah perubahan tidak valid.');
  if(!confirm('Ubah nilai kontrak '+p.name+' dari '+money(before)+' menjadi '+money(after)+'? Sisa tagihan dan termin akan dihitung ulang. Dokumen lama tidak berubah.'))return;
  rrAddendumSaving=true;const btn=form.querySelector('[type=submit]');btn.disabled=true;
  try{
    await rrWriteProject(p.id,(meta,row)=>{
      if(meta.close||Number(row.project_value)!==before)throw Error('Nilai kontrak atau status berubah. Muat ulang.');
      const old=meta.operations||{},item={id:rrId(),date:fd.date,description:desc,delta,before,after,created_by:session.user.id,created_at:new Date().toISOString()};
      return {meta:{...meta,operations:{...old,addenda:[...(old.addenda||[]),item]}},patch:{project_value:after}};
    },p._rrRawNotes);
    await refresh();toast('Addendum tersimpan');
  }catch(e){alert('Gagal menyimpan addendum: '+e.message)}finally{rrAddendumSaving=false;btn.disabled=false}
}
function rrOpsPlanPane(id){
  const p=projectById(id),plan=rrOpsPlan(p),f=financials(id),d=rrOpsDefaults(),terms=plan.terms||[{percent:d.dp,due:''},{percent:d.progress,due:''},{percent:d.final,due:''}];
  const actual={...f.byCat,Lainnya:f.expense-Number(f.byCat.Bahan||0)-Number(f.byCat.Jasa||0)-Number(f.byCat.Design||0)-Number(f.byCat[RR_ASSET_CATEGORY]||0)};
  const hasBudget=RR_BUDGET_CATS.some(k=>plan.budget[k]!=null),completeBudget=rrOpsBudgetComplete(p,plan,actual);
  const budget=RR_BUDGET_CATS.reduce((sum,k)=>sum+Number(plan.budget[k]||0),0);
  const done=rrOpsCompletionDate(p),end=rrOpsWarrantyEnd(done,Number(plan.warranty)),todayWib=dashboardLocalDate();
  const locked=p._rrInvalid||p.finance_closed_at;
  const rows=RR_BUDGET_CATS.map(k=>'<tr><td>'+k+'</td><td><input class="input ops-money" type="text" inputmode="numeric" data-rupiah="unsigned" autocomplete="off" data-rupiah-min="0" data-rupiah-step="1" name="budget_'+k+'" value="'+esc(plan.manualBudget[k]??'')+'" placeholder="'+esc(plan.automatic.budget[k]==null?'Belum diisi':rrRupiahGroup(String(plan.automatic.budget[k])))+'"><small class="muted">'+(plan.manualBudget[k]!=null?'Manual • kosongkan untuk otomatis':plan.automatic.budget[k]!=null?'Otomatis dari rincian pekerjaan: '+money(plan.automatic.budget[k]):plan.automatic.count?'Subtotal diketahui '+money(plan.automatic.sums[k])+' • '+plan.automatic.missing[k]+' item belum lengkap':'Belum ada rincian pekerjaan')+'</small></td><td>'+money(actual[k]||0)+'</td><td>'+(plan.budget[k]==null?'—':money(Number(plan.budget[k])-Number(actual[k]||0)))+'</td></tr>').join('');
  const termRows=rrOpsTermRows(p.project_value,terms,f.income);
  return '<section class="tab-pane" data-pane="operations"><h3>RAB, Jadwal & Termin</h3><div class="notice">RAB adalah target biaya, bukan transaksi. Anggaran otomatis mengikuti rincian pekerjaan jika biaya kategori lengkap; isi nominal manual untuk override, kosongkan untuk kembali otomatis. RAB lama tetap manual. Tidak menambah transaksi otomatis.</div><form id="rrOpsPlanForm" data-project="'+esc(id)+'"><fieldset '+(locked?'disabled':'')+' class="ops-fieldset"><div class="form-grid"><label>Target selesai<input class="input" type="date" name="deadline" value="'+esc(plan.deadline||(!p._rrMeta?.operations?rrOpsDateAdd(p.start_date,d.duration):''))+'"></label><label>Garansi (bulan)<input class="input" type="number" name="warranty" min="0" max="120" step="1" value="'+esc(plan.warranty)+'"></label></div><p class="muted">'+(plan.deadline?'Target '+dateID(plan.deadline)+(p.status!=='Selesai'&&plan.deadline<todayWib?' • Terlambat':''):'Target belum ditetapkan')+(done?' • BAST akhir '+dateID(done)+' • Garansi hingga '+dateID(end):' • Garansi dihitung dari BAST akhir Signed')+'</p><h3>RAB vs Realisasi</h3><div class="table-wrap"><table><thead><tr><th>Kategori</th><th>Anggaran</th><th>Realisasi</th><th>Sisa Anggaran</th></tr></thead><tbody>'+rows+'</tbody></table></div><div class="work-volume-summary">'+dashboardMetricBreakdown('Total anggaran',budget,hasBudget?(completeBudget?'RAB lengkap':'RAB belum lengkap'):'Belum diisi')+dashboardMetricBreakdown('Pengeluaran aktual',f.expense)+(completeBudget?dashboardMetricBreakdown('Target profit',Number(p.project_value)-budget):'')+dashboardMetricBreakdown('Estimasi profit saat ini',f.margin,Number(p.project_value)>0?'Margin '+(f.margin/Number(p.project_value)*100).toFixed(1)+'% • Target browser '+d.targetMargin+'%':'Nilai kontrak belum diisi')+'</div><h3>Termin Pembayaran</h3><p class="muted">'+(plan.terms?'Termin proyek tersimpan.':'Simulasi default — simpan untuk menetapkan termin proyek.')+'</p><div class="table-wrap"><table><thead><tr><th>Termin</th><th>%</th><th>Jatuh tempo</th><th>Tagihan</th><th>Alokasi dibayar</th><th>Sisa</th><th>Invoice</th></tr></thead><tbody>'+termRows.map((t,i)=>'<tr><td>'+t.name+'</td><td><input name="term_'+i+'" type="number" class="input ops-percent" min="0" max="100" step="0.01" value="'+t.percent+'" required></td><td><input name="due_'+i+'" type="date" class="input" value="'+esc(t.due)+'"></td><td>'+money(t.amount)+'</td><td>'+money(t.paid)+'</td><td>'+money(t.outstanding)+(t.due&&t.due<todayWib&&t.outstanding>0?' <span class="pill warn">Jatuh tempo</span>':'')+'</td><td>'+(plan.terms&&t.outstanding>0?'<button type="button" class="btn ghost small" data-action="ops-term-invoice" data-id="'+esc(id)+'" data-term-index="'+i+'">Invoice</button>':'—')+'</td></tr>').join('')+'</tbody></table></div><div class="modal-actions"><button class="btn primary" type="submit">Simpan RAB & Termin</button></div></fieldset></form>'+(locked?'<p class="muted">Rencana proyek terkunci setelah tutup keuangan atau metadata tidak terbaca.</p>':'')+rrOpsAddendumPane(p)+'</section>';
}
let rrOpsSaving=false;
async function rrOpsSavePlan(form){
  if(rrOpsSaving)return;
  const p=projectById(form.dataset.project);if(!p||p._rrInvalid||p.finance_closed_at)return alert('Proyek terkunci.');
  const fd=rrRupiahFormValues(form),budget={};if(!fd)return;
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
function rrOpsCategory(t){return t.type==='distribution'?'Bagi Hasil':t.type==='income'?(t.income_category||'-'):rrExpenseCategory(t)}
function rrOpsFilteredLedger(rows,filters,projects){
  const names=new Map(projects.map(p=>[p.id,p]));
  const query=String(filters.query||'').trim().toLowerCase();
  return rows.filter(t=>{
    const p=names.get(t.project_id),date=String(t.tx_date||'');
    return (!filters.project||t.project_id===filters.project)&&(!filters.type||t.type===filters.type)&&(!filters.category||rrOpsCategory(t)===filters.category)&&(!filters.from||date&&date>=filters.from)&&(!filters.to||date&&date<=filters.to)&&(!query||[rrTransactionDescription(t),t.amount,p?.name,p?.client_name,rrOpsCategory(t)].join(' ').toLowerCase().includes(query));
  }).sort((a,b)=>String(b.tx_date||'').localeCompare(String(a.tx_date||''))||String(b.id||'').localeCompare(String(a.id||'')));
}
function rrOpsSetOptions(el,options,label){
  const old=el.value;el.innerHTML='<option value="">'+esc(label)+'</option>'+options.map(([v,l])=>'<option value="'+esc(v)+'">'+esc(l)+'</option>').join('');if(options.some(x=>x[0]===old))el.value=old;
}
function rrOpsFinanceFilters(){
  return {query:$('#rrFinanceQuery').value,project:$('#rrFinanceProject').value,type:$('#rrFinanceType').value,category:$('#rrFinanceCategory').value,from:$('#rrFinanceFrom').value,to:$('#rrFinanceTo').value};
}
function rrOpsDailyBalances(ledger){
  const daily=new Map();
  for(const t of ledger){const date=String(t.tx_date||'');if(!date)continue;const n=Number(t.amount||0)*(t.type==='income'?1:-1);daily.set(date,(daily.get(date)||0)+n)}
  let balance=0;const totals=new Map();for(const date of [...daily.keys()].sort()){balance+=daily.get(date);totals.set(date,balance)}return totals;
}
function rrOpsFinanceView(){
  const ledger=rrOpsFinanceLedger(),balances=rrOpsDailyBalances(ledger);
  rrOpsSetOptions($('#rrFinanceProject'),state.projects.map(p=>[p.id,p.name]),'Semua proyek');
  rrOpsSetOptions($('#rrFinanceCategory'),[...new Set([RR_ASSET_CATEGORY,...ledger.map(rrOpsCategory)])].sort().map(x=>[x,x]),'Semua kategori');
  const filters=rrOpsFinanceFilters();
  if(filters.from&&filters.to&&filters.from>filters.to){$('#rrFinanceInfo').textContent='Rentang tanggal tidak valid.';$('#allTransactionsBody').innerHTML='<tr><td colspan="8">Perbaiki rentang tanggal.</td></tr>';return}
  const list=rrOpsFilteredLedger(ledger,filters,state.projects);
  const income=list.filter(t=>t.type==='income').reduce((a,t)=>a+Number(t.amount||0),0),expense=list.filter(t=>t.type==='expense').reduce((a,t)=>a+Number(t.amount||0),0),shares=list.filter(t=>t.type==='distribution').reduce((a,t)=>a+Number(t.amount||0),0);
  $('#rrFinanceInfo').textContent=list.length+' transaksi • Masuk '+money(income)+' • Biaya '+money(expense)+' • Bagi hasil '+money(shares)+' • Arus bersih '+money(income-expense-shares)+'. Kartu di atas tetap total seluruh waktu.';
  $('#allTransactionsBody').innerHTML=list.length?list.map(t=>'<tr><td>'+dateID(t.tx_date)+'</td><td>'+esc(projectById(t.project_id)?.name||'-')+'</td><td>'+({income:'Pemasukan',expense:'Pengeluaran',distribution:'Distribusi Laba'}[t.type]||esc(t.type))+'</td><td>'+esc(rrOpsCategory(t))+'</td><td>'+esc(rrTransactionDescription(t))+'</td><td class="'+(t.type==='income'?'money-in':'money-out')+'">'+(t.type==='income'?'+':'-')+' '+money(t.amount)+'</td><td>'+(balances.has(t.tx_date)?money(balances.get(t.tx_date)):'—')+'</td><td>'+transactionActions(t)+'</td></tr>').join(''):'<tr><td colspan="8">Tidak ada transaksi sesuai filter.</td></tr>';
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
  const ledger=rrOpsFinanceLedger(),rows=rrOpsFilteredLedger(ledger,f,state.projects),balances=rrOpsDailyBalances(ledger);
  const data=[['Tanggal','Proyek','Client','Jenis','Kategori','Keterangan','Pemasukan','Pengeluaran','Bagi Hasil','Saldo Akhir Hari (semua proyek)'],...rows.map(t=>[t.tx_date,projectById(t.project_id)?.name,projectById(t.project_id)?.client_name,t.type,rrOpsCategory(t),rrTransactionDescription(t),t.type==='income'?Number(t.amount):0,t.type==='expense'?Number(t.amount):0,t.type==='distribution'?Number(t.amount):0,balances.get(t.tx_date)??''])];
  rrOpsDownload('Reka-Ruang-Transaksi-'+dashboardLocalDate()+'.csv','\uFEFF'+data.map(r=>r.map(rrOpsCsvCell).join(';')).join('\r\n'),'text/csv;charset=utf-8');
}
function rrOpsRenderKanban(list,perProject){
  return '<div class="ops-kanban">'+ALL_STATUSES.map(stage=>'<section class="ops-kanban-column"><h3>'+esc(stage)+' <span class="muted">('+list.filter(p=>p.status===stage).length+')</span></h3>'+list.filter(p=>p.status===stage).map(p=>'<button class="ops-kanban-card" data-action="open-project" data-id="'+esc(p.id)+'"><strong>'+esc(p.name)+rrPrivacyPill(p)+'</strong><small>'+esc(p.client_name||'')+'</small><b>'+money(p.project_value)+'</b><small>'+ (rrOpsPlan(p).deadline?'Target '+dateID(rrOpsPlan(p).deadline):'Target belum diisi')+'</small>'+(perProject?.has(p.id)?'<span class="rr-kanban-cash">Masuk '+money(perProject.get(p.id).income)+' • Keluar '+money(perProject.get(p.id).expense)+'</span>'+rrProjectCardCosts(p,perProject.get(p.id),{compact:true}):'')+'</button>').join('')+'</section>').join('')+'</div>';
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
  if(form.elements.amount)rrRupiahSet(form.elements.amount,d.amount);
  $('#docDialogSub').textContent+=' • Salinan '+d.doc_number+' (nomor baru saat disimpan)';
}
function rrOpsMessageDoc(id){
  const d=state.documents.find(x=>x.id===id),p=d&&projectById(d.project_id);if(!p)return;
  const msg='Halo '+(p.client_name||'Bapak/Ibu')+', berikut '+docLabel(d.doc_type)+' '+d.doc_number+' untuk proyek '+p.name+' dengan nominal '+money(d.amount)+'. Terima kasih. — Reka Ruang';
  const phone=String(p.client_phone||'').replace(/\D/g,'').replace(/^0/,'62');if(!phone)return alert('Nomor WhatsApp client belum diisi.');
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
  const data={exported_at:new Date().toISOString(),projects:state.projects.map(p=>{const {_rrMeta,_rrRawNotes,_rrInvalid,_rrPrivate,finance_closed_at,finance_close_income,finance_close_expense,finance_close_profit,...rest}=p;return {...rest,notes:_rrRawNotes}}),transactions:state.transactions,progress:state.progress,files:state.files,basts:state.basts,documents:state.documents,settings:state.settings};
  rrOpsDownload('Reka-Ruang-Salinan-Data-'+dashboardLocalDate()+'.json',JSON.stringify(data,null,2),'application/json');
}
document.addEventListener('submit',e=>{if(e.target.id==='rrOpsPlanForm'){e.preventDefault();rrOpsSavePlan(e.target)}if(e.target.id==='rrOpsAddendumForm'){e.preventDefault();rrOpsSaveAddendum(e.target)}if(e.target.id==='rrOpsDefaultsForm'){e.preventDefault();rrOpsSaveDefaults(e.target)}});

function rrOpsProposalItems(projectId){
  return state.workItems.filter(x=>x.project_id===projectId).map(x=>{
    const volume=calculatedVolume(x),rate=x.unit_price==null?null:Number(x.unit_price);
    return {name:x.work_name,volume,unit:volumeUnit(x),unit_price:rate,subtotal:rate===null?null:Math.round(volume*rate),spec:x.material_spec||'',length_cm:x.length_cm,height_cm:x.height_cm,width_cm:x.width_cm,quantity:x.quantity};
  });
}
function rrOpsEnhanceDocForm(p,type){
  const f=$('#docForm'),root=$('#docFormFields'),plan=rrOpsPlan(p);
  if(type==='invoice'&&plan.terms){
    const terms=rrOpsTermRows(p.project_value,plan.terms,financials(p.id).income);
    root.insertAdjacentHTML('afterbegin','<label class="span-2">Isi dari termin proyek<select id="rrDocTerm" class="input"><option value="">Nominal manual</option>'+terms.map((t,i)=>'<option value="'+i+'">'+esc(t.name)+' • Sisa '+money(t.outstanding)+'</option>').join('')+'</select></label>');
    $('#rrDocTerm').onchange=()=>{if($('#rrDocTerm').value==='')return;const t=terms[Number($('#rrDocTerm').value)];rrRupiahSet(f.elements.amount,t.outstanding);f.elements.term.value=t.name;if(t.due)f.elements.due_date.value=t.due;};
  }
  if(type==='receipt'){
    const rows=state.transactions.filter(x=>x.project_id===p.id&&x.type==='income');
    root.insertAdjacentHTML('afterbegin','<label class="span-2">Pilih pemasukan tercatat<select id="rrDocReceiptTx" name="receipt_tx_id" class="input"><option value="">Manual / tidak terhubung</option>'+rows.map(t=>'<option value="'+esc(t.id)+'">'+esc(dateID(t.tx_date)+' • '+money(t.amount)+' • '+t.description)+'</option>').join('')+'</select></label>');
    $('#rrDocReceiptTx').onchange=()=>{const t=rows.find(x=>x.id===$('#rrDocReceiptTx').value);if(!t)return;rrRupiahSet(f.elements.amount,t.amount);f.elements.issued_date.value=t.tx_date;f.elements.term.value=t.income_category||'Pembayaran';f.elements.description.value=t.description||'Pembayaran proyek '+p.name;};
  }
  if(type==='proposal'){
    const items=rrOpsProposalItems(p.id);
    if(items.length)root.insertAdjacentHTML('beforeend','<label class="span-2"><span><input type="checkbox" name="include_work_items" value="yes" checked> Lampirkan rincian volume, harga jual dan spesifikasi pekerjaan (tanpa modal)</span><small class="muted">Nilai kontrak tetap menjadi total penawaran. Rincian disimpan sebagai snapshot dokumen.</small></label>');
  }
  if((type==='proposal'||type==='spk')&&plan.terms&&f.elements.payment_terms)f.elements.payment_terms.value=rrOpsTermRows(p.project_value,plan.terms,0).map(t=>t.name+' '+t.percent+'% ('+money(t.amount)+')'+(t.due?' • '+dateID(t.due):'')).join('\n');
}
async function rrOpsTermInvoice(id,index){
  await openDocBuilder(id,'invoice');
  const select=$('#rrDocTerm');if(!select)return;
  select.value=String(index);select.dispatchEvent(new Event('change'));
}
function rrOpsPrepareDocument(fd,p){
  const amount=Number(fd.amount);
  if(!Number.isSafeInteger(amount)||amount<=0)throw Error('Nominal dokumen harus rupiah bulat lebih dari nol.');
  if(fd.doc_type==='invoice'&&amount>financials(p.id).receivable&&!confirm('Nominal melebihi sisa tagihan proyek. Lanjutkan membuat invoice?'))throw Error('Pembuatan invoice dibatalkan.');
  if(fd.doc_type==='receipt'&&fd.receipt_tx_id){
    const t=state.transactions.find(x=>x.id===fd.receipt_tx_id&&x.project_id===p.id&&x.type==='income');
    if(!t||Number(t.amount)!==amount||t.tx_date!==fd.issued_date)throw Error('Nominal/tanggal kwitansi tidak cocok dengan transaksi terpilih. Pilih kembali transaksi.');
    if(state.documents.some(d=>d.doc_type==='receipt'&&d.content?.receipt_tx_id===t.id))throw Error('Transaksi ini sudah memiliki kwitansi. Gunakan dokumen sebelumnya.');
  }
  if(fd.doc_type==='proposal'&&fd.include_work_items==='yes')fd.work_items_snapshot=rrOpsProposalItems(p.id);
  delete fd.include_work_items;
}
function rrOpsProposalDetails(d){
  const items=Array.isArray(d.work_items_snapshot)?d.work_items_snapshot:[];if(!items.length)return '';
  const total=items.reduce((a,x)=>a+Number(x.subtotal||0),0),complete=items.every(x=>x.subtotal!=null);
  return '<div class="content-heading">Rincian Pekerjaan</div><table class="line-table"><thead><tr><th>Pekerjaan / Spesifikasi</th><th>Volume</th><th class="right">Harga satuan</th><th class="right">Subtotal</th></tr></thead><tbody>'+items.map(x=>'<tr><td>'+esc(x.name)+'<div class="muted-print">'+esc([x.length_cm!=null?'P '+x.length_cm+' cm':'',x.height_cm!=null?'T '+x.height_cm+' cm':'',x.width_cm!=null?'L '+x.width_cm+' cm':'','Unit '+(x.quantity||1),x.spec].filter(Boolean).join(' • '))+'</div></td><td>'+esc(Number(x.volume).toLocaleString('id-ID',{maximumFractionDigits:3})+' '+x.unit)+'</td><td class="right">'+(x.unit_price==null?'—':moneyCompact(x.unit_price))+'</td><td class="right">'+(x.subtotal==null?'—':moneyCompact(x.subtotal))+'</td></tr>').join('')+'</tbody></table><div class="document-note">Subtotal item berharga: '+moneyCompact(total)+(complete?'':' (belum semua item memiliki harga)')+(complete&&total!==Number(d.amount)?' • Nilai penawaran akhir sesuai total kontrak.':'')+'</div>';
}

function rrOpsExportMonthly(){
  const f=rrOpsFinanceFilters();if(f.from&&f.to&&f.from>f.to)return alert('Rentang tanggal tidak valid.');
  const selected=rrOpsFilteredLedger(rrOpsFinanceLedger(),f,state.projects);
  const tx=selected.filter(t=>t.type!=='distribution'),shares=selected.filter(t=>t.type==='distribution').map(t=>({...t,paid_date:t.tx_date}));
  const months=dashboardMonths(tx,shares,{mode:'all'});
  const data=[['Bulan','Pemasukan','Total Biaya Proyek (termasuk aset)','Aset Reka Ruang (bagian dari total biaya)','Selisih sebelum Bagi Hasil','Fransen','Malian','Penerima Lain','Total Bagi Hasil','Arus Kas Bersih'],...months.map(m=>[m.month,m.income,m.expense,m.assets,m.profit,m.Fransen,m.Malian,m.Lainnya,m.total,m.profit-m.total])];
  rrOpsDownload('Reka-Ruang-Rekap-Bulanan-'+dashboardLocalDate()+'.csv','\uFEFF'+data.map(r=>r.map(rrOpsCsvCell).join(';')).join('\r\n'),'text/csv;charset=utf-8');
}


