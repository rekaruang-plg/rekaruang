// Guardrails, operational attention and browser-local editable price catalog.
const RR_PRICE_KEY='rr_price_catalog_v1';
const RR_PRICE_SEED=[
  {name:'Kitchen Set Atas',unit:'m lari',rate:1800000},
  {name:'Kitchen Set Bawah',unit:'m lari',rate:1700000},
  {name:'Backdrop TV custom',unit:'m²',rate:1800000},
  {name:'Wall Panel',unit:'m²',rate:450000}
];
function rrPriceLoad(){
  try{const data=JSON.parse(localStorage.getItem(RR_PRICE_KEY)||'null');if(Array.isArray(data))return data.filter(rrPriceValid)}catch{}
  return RR_PRICE_SEED.map(x=>({...x}));
}
function rrPriceValid(x){return !!x&&typeof x.name==='string'&&x.name.trim().length>0&&['m lari','m²','unit'].includes(x.unit)&&Number.isSafeInteger(x.rate)&&x.rate>=0}
function rrPriceCostLabel(x){
  const plan=x.cost_plan,finish=plan?.finish||'standard';
  return RR_COST_CATEGORIES.map(k=>esc(k)+': '+(k==='Jasa'?money(RR_COST_FINISH_RATES[finish]??RR_COST_FINISH_RATES.standard):plan?.rates?.[k]==null?'—':money(plan.rates[k]))).join(' • ');
}
function rrPriceCalc(rate,material,edging,sheet,volume){
  const unit=Number(rate)+Number(material)+(edging?100000:0)+(sheet?200000:0);
  const total=Math.round(unit*Number(volume));if(!Number.isSafeInteger(unit)||unit<0||!Number.isFinite(Number(volume))||Number(volume)<=0||!Number.isSafeInteger(total))throw Error('Harga atau volume tidak valid.');
  return {unit,total};
}
function rrPriceRender(){
  const root=$('#rrPriceList'),list=rrPriceLoad(),select=$('#rrCalcPreset'),old=select.value;
  root.innerHTML=list.map((x,i)=>'<tr><td>'+esc(x.name)+'</td><td>'+esc(x.unit)+'</td><td>'+money(x.rate)+'</td><td>'+rrPriceCostLabel(x)+'</td><td><button type="button" class="btn ghost small" data-action="rr-price-edit" data-price-index="'+i+'">Edit</button> <button type="button" class="btn danger small" data-action="rr-price-remove" data-price-index="'+i+'">Hapus</button></td></tr>').join('')||'<tr><td colspan="5">Belum ada harga.</td></tr>';
  select.innerHTML='<option value="">Harga manual</option>'+list.map((x,i)=>'<option value="'+i+'">'+esc(x.name+' • '+money(x.rate)+' / '+x.unit)+'</option>').join('');
  select.value='';$('#rrCalcForm').elements.unit.disabled=false;
}
function rrPriceEdit(index){
  const form=$('#rrPriceForm'),x=rrPriceLoad()[index];if(!x)return;
  form.elements.index.value=index;form.elements.name.value=x.name;form.elements.unit.value=x.unit;rrRupiahSet(form.elements.rate,x.rate);
  form.elements.finish.value=x.cost_plan?.finish||'standard';
  for(const [k,cat] of Object.entries(RR_COST_FIELDS))rrRupiahSet(form.elements['cost_'+k],x.cost_plan?.rates?.[cat]??'');
}
function rrPriceSave(form){
  const fd=rrRupiahFormValues(form);if(!fd)return;const item={name:String(fd.name||'').trim(),unit:fd.unit,rate:Number(fd.rate)};
  if(!rrPriceValid(item))return alert('Periksa nama, satuan dan harga.');
  try{item.cost_plan=rrCostPlanFromFields(fd,'finish')}catch(err){return alert(err.message)}
  const list=rrPriceLoad();if(fd.index==='')list.push(item);else if(list[Number(fd.index)])list[Number(fd.index)]=item;else return alert('Harga tidak ditemukan.');
  try{localStorage.setItem(RR_PRICE_KEY,JSON.stringify(list));form.reset();form.elements.index.value='';rrPriceRender();rrCalcRender();toast('Pricelist browser tersimpan')}catch(e){alert('Gagal menyimpan pricelist: '+e.message)}
}
function rrPriceRemove(index){
  const list=rrPriceLoad();if(!list[index]||!confirm('Hapus harga '+list[index].name+' dari browser ini?'))return;
  list.splice(index,1);localStorage.setItem(RR_PRICE_KEY,JSON.stringify(list));$('#rrPriceForm').reset();$('#rrPriceForm').elements.index.value='';rrPriceRender();rrCalcRender();
}
function rrCalcRender(){
  const f=$('#rrCalcForm');try{const x=rrPriceCalc(rrRupiahValue(f.elements.rate),f.elements.material.value,f.elements.edging.checked,f.elements.sheet.checked,f.elements.volume.value);$('#rrCalcResult').textContent=money(x.unit)+' / satuan • Total '+money(x.total)}catch{$('#rrCalcResult').textContent='Masukkan harga dan volume yang valid.'}
}
function rrCalcApply(){
  const f=$('#rrCalcForm'),id=f.elements.project_id.value,project=projectById(id);
  if(!project||project.finance_closed_at||project._rrInvalid)return alert('Pilih proyek yang masih terbuka.');
  try{
    const x=rrPriceCalc(rrRupiahValue(f.elements.rate),f.elements.material.value,f.elements.edging.checked,f.elements.sheet.checked,f.elements.volume.value);
    const preset=f.elements.preset.value===''?null:rrPriceLoad()[Number(f.elements.preset.value)],unit=preset?.unit||f.elements.unit.value;
    if(unit==='unit')return alert('Harga per unit hanya dapat dihitung di kalkulator. Rincian proyek saat ini mendukung m lari dan m².');
    if(unit==='m lari'&&preset&&!isKitchenWork(preset.name))return alert('Rincian meter lari saat ini hanya mendukung Kitchen Set Atas/Bawah standar.');
    openWorkItemDialog(id);const w=$('#workItemForm');
    if(preset)rrCostApplyMaster(w,preset,{setPrice:false});
    else rrCostFillForm(w,{finish:'standard',rates:{}});
    if(f.elements.edging.checked&&w.elements.cost_finish.value==='standard')w.elements.cost_finish.value='edging';
    if(unit==='m²')w.elements.measurement_mode.value='area';else w.elements.measurement_mode.value='kitchen_standard';
    rrRupiahSet(w.elements.unit_price,x.unit);w.elements.material_spec.value=[f.elements.material.selectedOptions[0].textContent,f.elements.edging.checked?'Full edging':'',f.elements.sheet.checked?'Taco Sheet dalam':''].filter(Boolean).join(' • ');
    updateVolumePreview();
    toast('Harga disalin. Isi ukuran sebenarnya dan cek satuan sebelum simpan.');
  }catch(e){alert(e.message)}
}
function rrAttentionRows(projects,transactions,files,basts,shares,today){
  const tx=new Map(),fileMap=new Map(),bastMap=new Map(),paid=new Map();
  for(const t of transactions){const a=tx.get(t.project_id)||{income:0,expense:0,by:{}};if(t.type==='income')a.income+=Number(t.amount||0);if(t.type==='expense'){const n=Number(t.amount||0),category=rrExpenseCategory(t),k=['Bahan','Jasa','Design',RR_ASSET_CATEGORY].includes(category)?category:'Lainnya';a.expense+=n;a.by[k]=(a.by[k]||0)+n}tx.set(t.project_id,a)}
  for(const f of files){const a=fileMap.get(f.project_id)||new Set();a.add(f.file_type);fileMap.set(f.project_id,a)}
  for(const b of basts){if(b.status==='signed'){const a=bastMap.get(b.project_id)||new Set();a.add(b.bast_type);bastMap.set(b.project_id,a)}}
  for(const d of shares)paid.set(d.project_id,(paid.get(d.project_id)||0)+Number(d.amount||0));
  const out={overdue:[],deadline:[],design:[],budget:[],bast:[],profit:[]};
  for(const p of projects){
    if(p._rrInvalid)continue;
    const f=tx.get(p.id)||{income:0,expense:0,by:{}},ops=p._rrMeta?.operations||{},active=!['Selesai','Hold','Pengajuan'].includes(p.status);
    if(ops.terms&&rrOpsValidateTerms(ops.terms)){const due=rrOpsTermRows(p.project_value,ops.terms,f.income).filter(t=>t.due&&t.due<today&&t.outstanding>0);if(due.length)out.overdue.push({p,detail:due.map(t=>t.name+' '+money(t.outstanding)).join(' • ')})}
    if(active&&ops.deadline&&ops.deadline<today)out.deadline.push({p,detail:'Target '+ops.deadline});
    if(['Deal','Design AI','Design Fix'].includes(p.status)&&!fileMap.get(p.id)?.has('design_fix'))out.design.push({p,detail:'Belum ada file design fix'});
    const over=Object.entries(rrOpsPlan(p).budget).filter(([k,v])=>v!=null&&(f.by[k]||0)>Number(v));
    if(over.length)out.budget.push({p,detail:over.map(([k,v])=>k+' '+money((f.by[k]||0)-Number(v))).join(' • ')});
    if(['Pemasangan','Selesai'].includes(p.status)){const missing=['installation','final'].filter(k=>!bastMap.get(p.id)?.has(k));if(missing.length)out.bast.push({p,detail:missing.map(k=>k==='installation'?'BAST pemasangan':'BAST akhir').join(' • ')})}
    const remaining=Number(p.finance_close_profit||0)-(paid.get(p.id)||0);
    if(p.finance_closed_at&&remaining>0)out.profit.push({p,detail:money(remaining)+' belum dibagikan'});
  }
  return out;
}
function rrAttentionRender(){
  const rows=rrAttentionRows(state.projects,state.transactions,state.files,state.basts,state.profitDistributions,dashboardLocalDate());
  const labels={overdue:'Termin lewat jatuh tempo',deadline:'Proyek lewat deadline',design:'Design fix belum diunggah',budget:'Kategori melebihi RAB',bast:'BAST belum signed',profit:'Laba belum dibagikan'};
  $('#rrAttentionPanel').innerHTML=Object.entries(labels).map(([key,label])=>'<details class="rr-attention"><summary><strong>'+esc(label)+'</strong><span class="pill '+(rows[key].length?'warn':'done')+'">'+rows[key].length+' proyek</span></summary>'+ (rows[key].map(({p,detail})=>'<div class="activity-row"><div class="row-main"><button type="button" class="link-btn" data-action="open-project" data-id="'+esc(p.id)+'">'+esc(p.name)+'</button><span>'+esc(detail)+'</span></div></div>').join('')||'<p class="muted">Tidak ada proyek terkait.</p>')+'</details>').join('');
}
function rrDocSnapshot(p,settings){
  const project={},company={};
  for(const k of ['id','name','client_name','client_phone','project_code','project_value','location','scope'])project[k]=p[k]??'';
  for(const k of ['business_name','pic','phone','email','address','bank1','account1','account_name1','bank2','account2','account_name2'])company[k]=settings[k]??'';
  return {version:1,project,company};
}
function rrLinkedReceipts(txId,docs){return docs.filter(d=>d.doc_type==='receipt'&&d.content?.receipt_tx_id===txId)}
function rrReceiptIssues(d,transactions){
  if(d.doc_type!=='receipt'||!d.content?.receipt_tx_id)return '';
  const t=transactions.find(x=>x.id===d.content.receipt_tx_id&&x.project_id===d.project_id&&x.type==='income');
  return !t?'Transaksi sumber tidak ditemukan':Number(t.amount)!==Number(d.amount)||t.tx_date!==d.issued_date?'Nominal/tanggal transaksi berbeda':'';
}
async function rrGuardLinkedReceipt(txId){
  const {data,error}=await db.from('documents').select('id,doc_number,doc_type,content').eq('doc_type','receipt').eq('content->>receipt_tx_id',txId);
  if(error)throw Error('Pemeriksaan kwitansi gagal. Perubahan transaksi dibatalkan: '+error.message);
  if(data?.length)throw Error('Transaksi terkait kwitansi '+data.map(d=>d.doc_number).join(', ')+'. Koreksi dokumen dan transaksi perlu ditinjau terlebih dahulu.');
}
async function rrGuardDocument(fd,p){
  if(fd.doc_type==='invoice'&&fd.due_date&&fd.due_date<fd.issued_date)throw Error('Jatuh tempo tidak boleh sebelum tanggal invoice.');
  if(fd.doc_type==='proposal'&&fd.valid_until&&fd.valid_until<fd.issued_date)throw Error('Masa berlaku tidak boleh sebelum tanggal proposal.');
  if(fd.doc_type==='invoice'){
    const {data,error}=await db.from('documents').select('doc_number,content,amount').eq('project_id',p.id).eq('doc_type','invoice').eq('content->>term',String(fd.term||''));
    if(error)throw Error('Pemeriksaan invoice sebelumnya gagal: '+error.message);
    if(data?.length&&!confirm('Sudah ada invoice dengan termin yang sama: '+data.map(d=>d.doc_number).join(', ')+'. Buat dokumen baru hanya jika memang diperlukan.'))throw Error('Pembuatan invoice dibatalkan.');
  }
  if(fd.doc_type==='receipt'&&fd.receipt_tx_id){
    const {data,error}=await db.from('transactions').select('id,project_id,type,amount,tx_date').eq('id',fd.receipt_tx_id).single();
    if(error||!data||data.project_id!==p.id||data.type!=='income'||Number(data.amount)!==Number(fd.amount)||data.tx_date!==fd.issued_date)throw Error('Transaksi sumber berubah. Muat ulang dan pilih transaksi kembali.');
    const {data:docs,error:de}=await db.from('documents').select('doc_number').eq('doc_type','receipt').eq('content->>receipt_tx_id',fd.receipt_tx_id);
    if(de)throw Error('Pemeriksaan kwitansi gagal: '+de.message);
    if(docs?.length)throw Error('Transaksi sudah memiliki kwitansi '+docs.map(d=>d.doc_number).join(', ')+'. Gunakan dokumen sebelumnya.');
  }
}
function rrDocumentNotice(d){
  const issue=rrReceiptIssues(d,state.transactions);
  return (issue?'<small class="ops-doc-warning">'+esc(issue)+'</small>':'')+(!d.content?.issued_snapshot?'<small class="muted">Dokumen lama: identitas mengikuti data saat ini.</small>':'');
}
function rrRevisionInit(){
  const form=$('#rrCalcForm');form.oninput=rrCalcRender;
  $('#rrCalcPreset').onchange=()=>{const v=$('#rrCalcPreset').value,x=v===''?null:rrPriceLoad()[Number(v)];if(x){rrRupiahSet(form.elements.rate,x.rate);form.elements.unit.value=x.unit}form.elements.unit.disabled=!!x;rrCalcRender()};
  $('#rrCalcApply').onclick=rrCalcApply;
  $('#rrPriceForm').onsubmit=e=>{e.preventDefault();rrPriceSave(e.currentTarget)};
  $('#rrPriceReset').onclick=()=>{$('#rrPriceForm').reset();$('#rrPriceForm').elements.index.value=''};
}
function rrRevisionSettings(){
  rrPriceRender();rrOpsSetOptions($('#rrCalcProject'),state.projects.filter(p=>!p.finance_closed_at&&!p._rrInvalid).map(p=>[p.id,p.name]),'Pilih proyek');rrCalcRender();
}

