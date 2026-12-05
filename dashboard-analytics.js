// Read-only dashboard analytics. Uses existing dashboard filter and loaded data.
function dashboardRecipient(name){
  const key=String(name||'').trim().toLowerCase();
  return key==='fransen'?'Fransen':key==='malian'?'Malian':'Lainnya';
}
function dashboardAsOf(date,period){
  if(period.mode==='all')return true;
  const d=dashboardLocalDate(date);return !!d&&d<=period.end;
}
function dashboardProjectAnalytics(projects,transactions,period){
  const grouped=new Map();
  for(const t of transactions){
    if(!dashboardAsOf(t.tx_date,period))continue;
    const g=grouped.get(t.project_id)||{income:0,expense:0};
    if(t.type==='income')g.income+=Number(t.amount||0);
    else if(t.type==='expense')g.expense+=Number(t.amount||0);
    grouped.set(t.project_id,g);
  }
  return projects.filter(p=>dashboardInPeriod(dashboardProjectDate(p),period)).map(p=>{
    const {income,expense}=grouped.get(p.id)||{income:0,expense:0};
    const value=Number(p.project_value||0),receivable=Math.max(0,value-income);
    const closed=!!p.finance_closed_at&&dashboardAsOf(p.finance_closed_at,period);
    const final=closed&&Number(p.finance_close_income)===income&&Number(p.finance_close_expense)===expense&&Number(p.finance_close_profit)===income-expense&&receivable===0;
    const profit=final?income-expense:value-expense,base=final?income:value;
    return {project:p,value,income,expense,receivable,profit,margin:base>0?profit/base*100:null,final,closed};
  });
}
function dashboardMonths(transactions,distributions,period){
  const keys=[...transactions.map(t=>dashboardLocalDate(t.tx_date)),...distributions.map(d=>dashboardLocalDate(d.paid_date))].filter(Boolean).sort();
  const start=(period.mode==='all'?keys[0]:period.start)?.slice(0,7);
  const end=(period.mode==='all'?keys[keys.length-1]:period.end)?.slice(0,7);
  if(!start||!end)return [];
  const months=new Map();
  const [sy,sm]=start.split('-').map(Number),[ey,em]=end.split('-').map(Number);
  // Limit pathological ranges while keeping every month with actual activity.
  const count=(ey-sy)*12+em-sm+1;
  const row=key=>{if(!months.has(key))months.set(key,{month:key,income:0,expense:0,assets:0,profit:0,Fransen:0,Malian:0,Lainnya:0,total:0});return months.get(key)};
  if(count<=1200)for(let i=0;i<count;i++){const n=sy*12+sm-1+i;row(String(Math.floor(n/12)).padStart(4,'0')+'-'+String(n%12+1).padStart(2,'0'))}
  for(const t of transactions){
    const date=dashboardLocalDate(t.tx_date);
    if(!date||!dashboardInPeriod(date,period))continue;
    const r=row(date.slice(0,7)),amount=Number(t.amount||0);
    if(t.type==='income')r.income+=amount;else if(t.type==='expense'){r.expense+=amount;if(rrExpenseCategory(t)===RR_ASSET_CATEGORY)r.assets+=amount}
  }
  for(const d of distributions){
    const date=dashboardLocalDate(d.paid_date);
    if(!date||!dashboardInPeriod(date,period))continue;
    const r=row(date.slice(0,7)),amount=Number(d.amount||0);
    r[dashboardRecipient(d.recipient_name)]+=amount;r.total+=amount;
  }
  return [...months.values()].sort((a,b)=>a.month.localeCompare(b.month)).map(r=>({...r,profit:r.income-r.expense}));
}
function dashboardShareAudit(projects,shares,allShares){
  const names=new Map(projects.map(p=>[p.id,p]));
  const lifetime=new Map();
  for(const d of allShares){const r=lifetime.get(d.project_id)||{Fransen:0,Malian:0,Lainnya:0};r[dashboardRecipient(d.recipient_name)]+=Number(d.amount||0);lifetime.set(d.project_id,r)}
  const selected=new Map();
  for(const d of shares){
    const r=selected.get(d.project_id)||{Fransen:0,Malian:0,Lainnya:0};
    r[dashboardRecipient(d.recipient_name)]+=Number(d.amount||0);selected.set(d.project_id,r);
  }
  return [...selected].map(([id,r])=>{
    const all=lifetime.get(id)||r;
    return {id,project:names.get(id),...r,diff:r.Fransen-r.Malian,lifetimeDiff:all.Fransen-all.Malian,otherLifetime:all.Lainnya,total:r.Fransen+r.Malian+r.Lainnya};
  }).sort((a,b)=>Math.abs(b.diff)-Math.abs(a.diff)||b.total-a.total);
}
function dashboardAnalyticsTable(headers,rows,emptyText){
  return '<div class="table-wrap analytics-table"><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+(rows.join('')||'<tr><td colspan="'+headers.length+'">'+esc(emptyText)+'</td></tr>')+'</tbody></table></div>';
}
function dashboardAnalyticsMoney(n){return '<td class="'+(n<0?'analytics-negative':'')+'">'+money(n)+'</td>'}
function dashboardProjectLink(p,action='open-project'){
  return p?'<button type="button" class="link-btn analytics-project-link" data-action="'+action+'" data-id="'+esc(p.id)+'">'+esc(p.name||'Proyek')+'</button>':'Proyek tidak tersedia';
}
function dashboardMonthLabel(month){return new Date(month+'-01T00:00:00Z').toLocaleDateString('id-ID',{month:'short',year:'numeric',timeZone:'UTC'})}
function dashboardMonthlyChart(months){
  if(!months.length)return empty('Belum ada transaksi bertanggal pada periode ini.');
  const max=Math.max(1,...months.flatMap(r=>[r.income,r.expense,r.profit]));
  const min=Math.min(0,...months.flatMap(r=>[r.income,r.expense,r.profit]));
  const range=max-min,zero=max/range*100;
  const bars=months.map(r=>'<div class="analytics-month"><div class="analytics-plot" style="--zero:'+zero+'%">'+['income','expense','profit'].map(key=>{
    const n=r[key],height=Math.abs(n)/range*100,top=n>=0?zero-height:zero;
    return '<div class="analytics-bar-slot"><div class="analytics-bar '+key+'" style="top:'+top+'%;height:'+height+'%" title="'+esc(dashboardMonthLabel(r.month)+' • '+({income:'Pemasukan',expense:'Biaya',profit:'Selisih'}[key])+': '+money(n))+'"></div></div>';
  }).join('')+'</div><span>'+esc(dashboardMonthLabel(r.month))+'</span></div>').join('');
  return '<div class="analytics-legend"><span class="income">Pemasukan</span><span class="expense">Biaya operasional</span><span class="profit">Selisih sebelum bagi hasil</span></div><div class="analytics-chart-scroll"><div class="analytics-chart"><div class="analytics-axis"><span>'+money(max)+'</span><span style="top:'+zero+'%">'+money(0)+'</span>'+(min<0?'<span class="axis-bottom">'+money(min)+'</span>':'')+'</div><div class="analytics-months">'+bars+'</div></div></div>';
}
let dashboardProfitSort='profit';
let dashboardLastAnalytics=null;
function renderDashboardProfitRanking(rows){
  const sorted=[...rows].sort((a,b)=>dashboardProfitSort==='margin'?(b.margin??-Infinity)-(a.margin??-Infinity)||b.profit-a.profit:b.profit-a.profit||(b.margin??-Infinity)-(a.margin??-Infinity));
  document.querySelector('#dashboardProfitRanking').innerHTML=dashboardAnalyticsTable(['#','Proyek / Client','Nilai Kontrak','Biaya Tercatat','Profit','Margin','Jenis Profit'],sorted.map((r,i)=>'<tr><td>'+(i+1)+'</td><td>'+dashboardProjectLink(r.project)+'<small class="muted analytics-client">'+esc(r.project.client_name||'—')+'</small></td>'+dashboardAnalyticsMoney(r.value)+dashboardAnalyticsMoney(r.expense)+dashboardAnalyticsMoney(r.profit)+'<td class="'+(r.margin!==null&&r.margin<0?'analytics-negative':'')+'">'+(r.margin===null?'—':r.margin.toLocaleString('id-ID',{maximumFractionDigits:2})+'%')+'</td><td><span class="pill '+(r.final?'done':'warn')+'">'+(r.final?'Final':r.closed?'Perlu verifikasi':'Estimasi')+'</span></td></tr>'),'Belum ada proyek pada periode ini.');
}
function renderDashboardShareDates(){
  const grouped=new Map();
  for(const x of state.profitDistributions){const items=grouped.get(x.project_id)||[];items.push(x);grouped.set(x.project_id,items)}
  const reviews=state.projects.map(p=>({project:p,review:rrShareDateReview(grouped.get(p.id)||[])})).filter(x=>x.review);
  const safeCount=reviews.filter(x=>x.review.safe).length;
  document.querySelector('#dashboardShareDateSummary').textContent=reviews.length+' proyek dengan tanggal berbeda / tidak valid; '+safeCount+' pasangan dapat dikoreksi. Riwayat dengan beberapa pembayaran perlu diperiksa manual.';
  const describe=(r,name)=>r.rows.filter(x=>dashboardRecipient(x.recipient_name)===name).map(x=>esc(x.paid_date||'Tanggal kosong')+' · '+money(x.amount)).join('<br>')||'—';
  document.querySelector('#dashboardShareDates').innerHTML=dashboardAnalyticsTable(['Proyek','Fransen','Malian','Tanggal Paling Awal','Tindakan'],reviews.map(({project,review})=>'<tr><td>'+dashboardProjectLink(project,'jump-profit')+'</td><td>'+describe(review,'Fransen')+'</td><td>'+describe(review,'Malian')+'</td><td>'+esc(review.earliest||'—')+'</td><td>'+(review.safe&&!project._rrInvalid?'<button type="button" class="btn ghost small" data-action="correct-profit-dates" data-id="'+esc(project.id)+'">Samakan tanggal</button>':'<span class="pill warn">Periksa manual</span>')+'</td></tr>'),'Tidak ditemukan perbedaan tanggal pada proyek yang memiliki kedua penerima.');
}
function renderDashboardAnalytics(period,f){
  renderDashboardShareDates();
  const rows=dashboardProjectAnalytics(state.projects,state.transactions,period);
  dashboardLastAnalytics=rows;renderDashboardProfitRanking(rows);
  const piutang=rows.filter(r=>r.receivable>0).sort((a,b)=>b.receivable-a.receivable);
  document.querySelector('#dashboardReceivableTotal').textContent=money(piutang.reduce((sum,r)=>sum+r.receivable,0))+' • '+piutang.length+' proyek belum lunas';
  document.querySelector('#dashboardReceivables').innerHTML=dashboardAnalyticsTable(['Client','Proyek','Nilai Kontrak','Diterima s.d. Akhir Periode','Sisa Tagihan'],piutang.map(r=>'<tr><td>'+esc(r.project.client_name||'—')+'</td><td>'+dashboardProjectLink(r.project)+'</td>'+dashboardAnalyticsMoney(r.value)+dashboardAnalyticsMoney(r.income)+dashboardAnalyticsMoney(r.receivable)+'</tr>'),'Tidak ada piutang proyek terpilih.');
  const months=dashboardMonths(state.transactions,state.profitDistributions,period);
  document.querySelector('#dashboardMonthlyChart').innerHTML=dashboardMonthlyChart(months);
  document.querySelector('#dashboardMonthlyFinance').innerHTML=dashboardAnalyticsTable(['Bulan','Pemasukan','Total Biaya (termasuk aset)','Aset (bagian dari biaya)','Selisih sebelum Bagi Hasil'],months.map(r=>'<tr><td>'+esc(dashboardMonthLabel(r.month))+'</td>'+dashboardAnalyticsMoney(r.income)+dashboardAnalyticsMoney(r.expense)+dashboardAnalyticsMoney(r.assets)+dashboardAnalyticsMoney(r.profit)+'</tr>'),'Belum ada data bulanan.');
  document.querySelector('#dashboardMonthlyShares').innerHTML=dashboardAnalyticsTable(['Bulan','Fransen','Malian','Penerima Lain','Total','Selisih F − M'],months.map(r=>'<tr><td>'+esc(dashboardMonthLabel(r.month))+'</td>'+dashboardAnalyticsMoney(r.Fransen)+dashboardAnalyticsMoney(r.Malian)+dashboardAnalyticsMoney(r.Lainnya)+dashboardAnalyticsMoney(r.total)+dashboardAnalyticsMoney(r.Fransen-r.Malian)+'</tr>'),'Belum ada pembagian bertanggal.');
  const audit=dashboardShareAudit(state.projects,f.shares,state.profitDistributions);
  const mismatch=audit.filter(r=>Math.abs(r.diff)>1||r.Lainnya!==0);
  document.querySelector('#dashboardAuditSummary').textContent=mismatch.length+' proyek dengan selisih lebih dari Rp1 atau penerima lain pada periode ini. Riwayat seluruh waktu dipakai sebagai pembanding, bukan untuk mengubah transaksi.';
  document.querySelector('#dashboardShareAudit').innerHTML=dashboardAnalyticsTable(['Proyek','Fransen','Malian','Lainnya','Selisih F − M','Selisih Semua Waktu','Status'],audit.map(r=>{
    const label=r.Lainnya!==0||r.otherLifetime!==0?'Penerima lain':Math.abs(r.diff)<=1?(Math.abs(r.lifetimeDiff)<=1?'Seimbang':'Riwayat berbeda'):Math.abs(r.lifetimeDiff)<=1?'Selisih periode':'Selisih tercatat';
    return '<tr><td>'+dashboardProjectLink(r.project,'jump-profit')+'</td>'+dashboardAnalyticsMoney(r.Fransen)+dashboardAnalyticsMoney(r.Malian)+dashboardAnalyticsMoney(r.Lainnya)+dashboardAnalyticsMoney(r.diff)+dashboardAnalyticsMoney(r.lifetimeDiff)+'<td><span class="pill '+(label==='Seimbang'?'done':'warn')+'">'+esc(label)+'</span></td></tr>';
  }),'Belum ada bagi hasil pada periode ini.');
}
document.querySelector('#dashboardProfitSort').addEventListener('change',e=>{
  dashboardProfitSort=e.target.value==='margin'?'margin':'profit';
  if(dashboardLastAnalytics)renderDashboardProfitRanking(dashboardLastAnalytics);
});
