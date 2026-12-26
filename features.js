// Compatibility storage: existing projects.notes only; no new columns or tables.
const RR_PRIVATE_NOTES_PREFIX='[RR_PRIVATE_PROJECT_V1]\n';
function rrIsPrivateNotes(raw){return typeof raw==='string'&&raw.startsWith(RR_PRIVATE_NOTES_PREFIX)}
const RR_META_MARKER='\n\n--- REKA_RUANG_INTERNAL_V1 ---\n';
function rrEmptyMeta(){return {v:1,workItems:[],profitDistributions:[],close:null}}
function rrDecodeNotes(raw){
  const isPrivate=rrIsPrivateNotes(raw);
  const text=isPrivate?raw.slice(RR_PRIVATE_NOTES_PREFIX.length):String(raw??'');
  const at=text.lastIndexOf(RR_META_MARKER);
  if(at<0)return {text,meta:rrEmptyMeta(),invalid:false,isPrivate};
  try{
    const meta=JSON.parse(text.slice(at+RR_META_MARKER.length));
    if(meta?.v!==1||!Array.isArray(meta.workItems)||!Array.isArray(meta.profitDistributions)||!(meta.close===null||typeof meta.close==='object'))throw Error('Format tidak valid');
    return {text:text.slice(0,at),meta,invalid:false,isPrivate};
  }catch{return {text,meta:rrEmptyMeta(),invalid:true,isPrivate}}
}
function rrEncodeNotes(text,meta,isPrivate=false){
  const plain=String(text??'');
  if(rrIsPrivateNotes(plain))throw Error('Awalan catatan ini khusus sistem. Hapus awalan tersebut terlebih dahulu.');
  const content=meta.workItems.length||meta.profitDistributions.length||meta.close||meta.operations
    ?plain+RR_META_MARKER+JSON.stringify(meta):plain;
  return isPrivate?RR_PRIVATE_NOTES_PREFIX+content:content||null;
}
function rrHydrateProjects(projects){
  state.workItems=[];state.profitDistributions=[];
  return projects.map(row=>{
    const {text,meta,invalid,isPrivate}=rrDecodeNotes(row.notes);
    state.workItems.push(...meta.workItems.map(x=>({...x,project_id:row.id})));
    state.profitDistributions.push(...meta.profitDistributions.map(x=>({...x,project_id:row.id})));
    const c=meta.close;
    return {...row,notes:text,_rrPrivate:isPrivate,_rrRawNotes:row.notes??null,_rrMeta:meta,_rrInvalid:invalid,
      finance_closed_at:c?.at??null,finance_close_income:c?.income??null,finance_close_expense:c?.expense??null,finance_close_profit:c?.profit??null};
  });
}
function rrMatchNotes(query,raw){return raw===null?query.is('notes',null):query.eq('notes',raw)}
async function rrGetProject(id){
  const {data,error}=await db.from('projects').select('*').eq('id',id).single();
  if(error)throw error;
  if(!rrCanViewProject(data,session?.user?.id))throw Error('Proyek tidak tersedia untuk akun ini.');
  const decoded=rrDecodeNotes(data.notes);
  if(decoded.invalid)throw Error('Catatan internal versi ini tidak terbaca. Jangan timpa data; hubungi pengelola sistem.');
  return {row:data,...decoded};
}
async function rrWriteProject(id,mutate,expectedRaw){
  const {row,text,meta,isPrivate}=await rrGetProject(id);
  if(expectedRaw!==undefined&&row.notes!==expectedRaw)throw Error('Data proyek berubah di perangkat lain. Muat ulang lalu coba lagi.');
  const next=await mutate(meta,row,text);
  const patch={...next.patch,notes:rrEncodeNotes(next.text??text,next.meta??meta,isPrivate)};
  let q=db.from('projects').update(patch).eq('id',id);
  q=rrMatchNotes(q,row.notes??null);
  // Prevent stale status/value from being used when closing or distributing profit.
  q=q.eq('status',row.status);
  if(row.project_value===null)q=q.is('project_value',null);else q=q.eq('project_value',row.project_value);
  const {data,error}=await q.select('id');
  if(error)throw error;
  if(!data?.length)throw Error('Data proyek berubah atau akses simpan ditolak. Muat ulang, jangan simpan ulang tanpa pemeriksaan.');
}
async function rrReadTransactions(id=null){
  const all=[],size=500;
  for(let start=0;;start+=size){
    let q=db.from('transactions').select('*').order('tx_date',{ascending:false}).order('id',{ascending:false});
    if(id)q=q.eq('project_id',id);
    const {data,error}=await q.range(start,start+size-1);
    if(error)return {data:null,error};
    all.push(...(data||[]));
    if(!data||data.length<size)return {data:all,error:null};
  }
}
async function rrLiveFinancials(row){
  const {data,error}=await rrReadTransactions(row.id);if(error)throw error;
  const income=data.filter(x=>x.type==='income').reduce((a,x)=>a+Number(x.amount||0),0);
  const expense=data.filter(x=>x.type==='expense').reduce((a,x)=>a+Number(x.amount||0),0);
  if(!Number.isFinite(income)||!Number.isFinite(expense))throw Error('Nominal transaksi tidak valid.');
  return {income,expense,profit:income-expense,receivable:Math.max(0,Number(row.project_value||0)-income)};
}
function rrFinanceMatches(close,row,f){
  return !!close&&row.status==='Selesai'&&f.receivable===0&&Number(close.income)===f.income&&Number(close.expense)===f.expense&&Number(close.profit)===f.income-f.expense&&Number(close.value)===Number(row.project_value||0);
}
async function rrRequireOpen(id){
  const {meta}=await rrGetProject(id);
  if(meta.close)throw Error('Keuangan proyek sudah ditutup di aplikasi.');
}
function rrId(){return crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}

// Reka Ruang - rincian volume pekerjaan dan bagi hasil setelah tutup keuangan.

// Project cost estimates are snapshots on work items, not actual transactions.
const RR_COST_FINISH_RATES=Object.freeze({standard:500000,edging:600000,hpl_both_edging:700000});
const RR_COST_FIELDS=Object.freeze({bahan:'Bahan',design:'Design',aset:'Aset Reka Ruang',lainnya:'Lainnya'});
const RR_COST_CATEGORIES=['Bahan','Jasa','Design','Aset Reka Ruang','Lainnya'];
function rrCostRate(value){
  if(value==null||value==='')return null;
  const n=typeof value==='number'?value:Number(value);
  if(!Number.isSafeInteger(n)||n<0)throw Error('Biaya per satuan harus rupiah bulat nonnegatif.');
  return n;
}
function rrCostPlanFromFields(fd,finishKey='cost_finish'){
  const finish=fd[finishKey];
  if(finish==='legacy')return null;
  if(!Object.hasOwn(RR_COST_FINISH_RATES,finish))throw Error('Pilihan finishing tidak valid.');
  const override=rrCostRate(fd.cost_jasa_override);
  const rates={Jasa:override??RR_COST_FINISH_RATES[finish]};
  for(const [key,cat] of Object.entries(RR_COST_FIELDS))rates[cat]=rrCostRate(fd['cost_'+key]);
  return {finish,jasaOverride:override,rates};
}
function rrCostItemTotals(item){
  const v=calculatedVolume(item),plan=item.cost_plan;
  const out={};let sum=0,complete=!!plan&&Number.isFinite(v)&&v>0;
  for(const cat of RR_COST_CATEGORIES){
    const rate=plan?.rates?.[cat];
    const amount=Number.isSafeInteger(rate)&&rate>=0&&Number.isFinite(v)&&v>0?Math.round(rate*v):null;
    out[cat]=Number.isSafeInteger(amount)&&amount>=0?amount:null;
    if(out[cat]===null)complete=false;else sum+=out[cat];
  }
  return {amounts:out,sum,complete:complete&&Number.isSafeInteger(sum)};
}
function rrCostBudget(items){
  const sums=Object.fromEntries(RR_COST_CATEGORIES.map(k=>[k,0])),missing={...sums};
  for(const item of items||[]){
    const {amounts}=rrCostItemTotals(item);
    for(const k of RR_COST_CATEGORIES){if(amounts[k]===null)missing[k]++;else sums[k]+=amounts[k]}
  }
  const budget=Object.fromEntries(RR_COST_CATEGORIES.map(k=>[k,items?.length&&!missing[k]&&Number.isSafeInteger(sums[k])?sums[k]:null]));
  return {budget,sums,missing,count:items?.length||0};
}
function rrCostDisplayedTotal(item){
  const totals=rrCostItemTotals(item);
  return totals.complete?totals.sum:item.estimated_cost;
}
function rrCostItemSummary(item){
  if(!item.cost_plan)return '';
  const t=rrCostItemTotals(item);
  return '<div class="muted">'+RR_COST_CATEGORIES.map(k=>k+': '+(t.amounts[k]===null?'belum diisi':money(t.amounts[k]))).join(' • ')+(t.complete?'':' • Rincian belum lengkap')+'</div>';
}
function rrCostFormFields(form){
  const fd={cost_finish:form.elements.cost_finish.value};
  for(const key of ['cost_jasa_override',...Object.keys(RR_COST_FIELDS).map(k=>'cost_'+k)]){
    const f=form.elements[key],raw=rrRupiahRawText(f.value);
    if(rrRupiahError(f,raw))throw Error('Periksa nominal biaya.');
    fd[key]=raw;
  }
  return fd;
}
function rrCostFillForm(form,plan){
  form.elements.cost_finish.value=plan?.finish&&Object.hasOwn(RR_COST_FINISH_RATES,plan.finish)?plan.finish:'legacy';
  rrRupiahSet(form.elements.cost_jasa_override,plan?.jasaOverride??'');
  for(const [k,cat] of Object.entries(RR_COST_FIELDS))rrRupiahSet(form.elements['cost_'+k],plan?.rates?.[cat]??'');
}
function rrCostPreview(form,item){
  const root=document.querySelector('#rrWorkCostPreview');
  try{
    const plan=rrCostPlanFromFields(rrCostFormFields(form));
    if(!plan){root.textContent='Rincian biaya belum diaktifkan untuk item ini. Modal manual / lama tetap disimpan.';return}
    const totals=rrCostItemTotals({...item,cost_plan:plan});
    const unit=volumeUnit(item);
    root.textContent='Tarif jasa '+money(plan.rates.Jasa)+' / '+unit+' • '+RR_COST_CATEGORIES.map(k=>k+' '+(totals.amounts[k]===null?'—':money(totals.amounts[k]))).join(' • ')+' • '+(totals.complete?'Total modal '+money(totals.sum):'Subtotal diketahui '+money(totals.sum)+' (belum lengkap)');
  }catch{root.textContent='Periksa nominal biaya per satuan.'}
}
function rrCostMasterOptions(){
  const select=document.querySelector('#rrWorkCostPreset');
  select.innerHTML='<option value="">Pilih harga dan biaya master</option>'+rrPriceLoad().map((p,i)=>'<option value="'+i+'" '+(p.unit==='unit'||p.unit==='m lari'&&!isKitchenWork(p.name)?'disabled':'')+'>'+esc(p.name+' • '+p.unit)+'</option>').join('');
}
function rrCostApplyMaster(form,preset,{setPrice=true}={}){
  if(!preset)return;
  if(preset.unit==='unit'||(preset.unit==='m lari'&&!isKitchenWork(preset.name)))throw Error('Satuan master ini belum didukung di rincian volume.');
  if([...form.elements.work_name.options].some(o=>o.value===preset.name))form.elements.work_name.value=preset.name;
  else{form.elements.work_name.value='Pekerjaan Custom';form.elements.custom_work_name.value=preset.name}
  form.elements.measurement_mode.value=preset.unit==='m lari'?'kitchen_standard':'area';
  if(setPrice)rrRupiahSet(form.elements.unit_price,preset.rate);
  const finish=preset.cost_plan?.finish||'standard';
  rrCostFillForm(form,{finish,rates:preset.cost_plan?.rates||{}});
  updateVolumePreview();
}

function isKitchenWork(name){return ['Kitchen Set Atas','Kitchen Set Bawah'].includes(name)}

function volumeUnit(item){return item.measurement_mode==='kitchen_standard'?'m lari':'m²'}

function calculatedVolume(item){
  const p=Number(item.length_cm||0)/100,q=Number(item.quantity||1);
  return item.measurement_mode==='kitchen_standard'?p*q:p*(Number(item.height_cm||0)/100)*q
}

function formatVolume(item){
  const n=item.volume_value===undefined?calculatedVolume(item):Number(item.volume_value);
  return `${Number(n||0).toLocaleString('id-ID',{minimumFractionDigits:0,maximumFractionDigits:3})} ${volumeUnit(item)}`
}

function projectVolumePricing(project,items){
  let area=0,linear=0;
  for(const item of items){
    const volume=Number(item.volume_value??calculatedVolume(item));
    if(!Number.isFinite(volume)||volume<=0)continue;
    if(item.measurement_mode==='kitchen_standard')linear+=volume;else area+=volume;
  }
  const value=Number(project?.project_value??0);
  const valid=Number.isFinite(value)&&value>=0;
  return {area,linear,value,mixed:area>0&&linear>0,
    perArea:valid&&area>0?value/area:null,
    perLinear:valid&&linear>0?value/linear:null};
}
function volumeNumber(n){return n.toLocaleString('id-ID',{maximumFractionDigits:3})}
function volumeRate(n,unit){return n===null?'—':money(Math.round(n))+' / '+unit}
function projectVolumePriceLabel(project){
  const p=projectVolumePricing(project,state.workItems.filter(x=>x.project_id===project.id));
  if(!p.area&&!p.linear)return '';
  if(p.mixed)return 'Volume: '+volumeNumber(p.area)+' m² + '+volumeNumber(p.linear)+' m lari • Lihat rincian tarif';
  if(p.area)return 'Volume: '+volumeNumber(p.area)+' m² • '+volumeRate(p.perArea,'m²');
  return 'Volume: '+volumeNumber(p.linear)+' m lari • '+volumeRate(p.perLinear,'m lari');
}
function renderWorkItemsPane(id){
  const list=state.workItems.filter(x=>x.project_id===id);
  const pricing=projectVolumePricing(projectById(id),list);
  const {linear,area}=pricing;
  const sums=`<div class="work-volume-summary"><div><span>Volume meter lari</span><strong>${linear.toLocaleString('id-ID',{maximumFractionDigits:3})} m</strong></div><div><span>Volume luas</span><strong>${area.toLocaleString('id-ID',{maximumFractionDigits:3})} m²</strong></div><div><span>Item Pekerjaan</span><strong>${list.length}</strong></div></div>`;
  const priceRows=[
    `<div><span>Nilai kontrak proyek</span><strong>${money(pricing.value)}</strong></div>`,
    ...(area>0?[`<div><span>${pricing.mixed?'Rasio nilai kontrak / luas':'Harga rata-rata per m²'}</span><strong>${volumeRate(pricing.perArea,'m²')}</strong><small>${money(pricing.value)} ÷ ${volumeNumber(area)} m²</small></div>`]:[]),
    ...(linear>0?[`<div><span>${pricing.mixed?'Rasio nilai kontrak / meter lari':'Harga rata-rata per meter lari'}</span><strong>${volumeRate(pricing.perLinear,'m lari')}</strong><small>${money(pricing.value)} ÷ ${volumeNumber(linear)} m lari</small></div>`]:[])
  ].join('');
  const pricingPanel=`<h3>Harga rata-rata proyek berdasarkan volume</h3><div class="work-volume-summary">${priceRows}</div>${pricing.mixed?'<div class="notice warning">Proyek memiliki volume m² dan meter lari. Rasio di atas memakai seluruh nilai kontrak sebagai pembilang; bukan harga satuan aktual tiap pekerjaan. Kedua satuan tidak dijumlahkan. Untuk tarif aktual diperlukan pembagian nilai kontrak berdasarkan kelompok pekerjaan.</div>':!area&&!linear?'<div class="notice">Tambahkan rincian pekerjaan terlebih dahulu untuk menghitung harga rata-rata proyek.</div>':'<div class="notice">Harga rata-rata dihitung dari nilai kontrak proyek dibagi total volume tercatat. Belum tentu sama dengan harga jual masing-masing item.</div>'}`;
  const body=list.map(x=>`<tr><td><strong>${esc(x.work_name)}</strong>${x.notes?`<div class="muted">${esc(x.notes)}</div>`:''}${rrCostItemSummary(x)}</td><td>${Number(x.length_cm).toLocaleString('id-ID')} cm</td><td>${x.height_cm==null?'-':Number(x.height_cm).toLocaleString('id-ID')+' cm'}</td><td>${x.width_cm==null?'-':Number(x.width_cm).toLocaleString('id-ID')+' cm'}</td><td>${x.quantity}</td><td><strong>${formatVolume(x)}</strong></td><td>${x.unit_price==null?'—':money(x.unit_price)}</td><td>${x.unit_price==null?'—':money(Math.round(calculatedVolume(x)*Number(x.unit_price)))}</td><td>${rrCostDisplayedTotal(x)==null?'—':money(rrCostDisplayedTotal(x))}${rrCostDisplayedTotal(x)==null?'':rrCostItemTotals(x).complete?'<small class="muted"> • Otomatis</small>':'<small class="muted"> • Manual</small>'}</td><td>${x.unit_price==null||rrCostDisplayedTotal(x)==null?'—':money(Math.round(calculatedVolume(x)*Number(x.unit_price))-Number(rrCostDisplayedTotal(x)))}</td><td><button class="btn ghost small" data-action="edit-work-item" data-id="${id}" data-work-id="${x.id}">Edit</button> <button class="btn danger small" data-action="delete-work-item" data-work-id="${x.id}">Hapus</button></td></tr>`).join('');
  return `<section class="tab-pane" data-pane="volume"><div class="detail-actions"><button class="btn primary small" data-action="add-work-item" data-id="${id}">+ Rincian Pekerjaan</button></div><div class="notice">Untuk kitchen set standar, volume = panjang × jumlah dalam meter lari. Kitchen set nonstandar dan pekerjaan lain = panjang × tinggi × jumlah dalam m². Lebar/kedalaman hanya dicatat, tidak dihitung.</div>${sums}${pricingPanel}<div class="table-wrap"><table><thead><tr><th>Pekerjaan</th><th>Panjang</th><th>Tinggi</th><th>Lebar</th><th>Unit</th><th>Volume</th><th>Harga/satuan</th><th>Subtotal</th><th>Modal estimasi</th><th>Profit estimasi</th><th>Aksi</th></tr></thead><tbody>${body||'<tr><td colspan="11">Belum ada rincian pekerjaan.</td></tr>'}</tbody></table></div></section>`;
}

function updateVolumePreview(){
  const f=document.querySelector('#workItemForm');
  const kitchen=isKitchenWork(f.elements.work_name.value);
  const custom=f.elements.work_name.value==='Pekerjaan Custom';
  document.querySelector('#customWorkNameLabel').classList.toggle('hidden',!custom);
  f.elements.custom_work_name.required=custom;
  document.querySelector('#kitchenModeLabel').classList.toggle('hidden',!kitchen);
  if(!kitchen)f.elements.measurement_mode.value='area';
  const standard=kitchen&&f.elements.measurement_mode.value==='kitchen_standard';
  const h=f.elements.height_cm;
  document.querySelector('#workItemHeightLabel').classList.toggle('hidden',standard);
  h.required=!standard;
  if(standard)h.value='';
  const volumeItem={length_cm:f.elements.length_cm.value,height_cm:h.value,quantity:f.elements.quantity.value,measurement_mode:standard?'kitchen_standard':'area'};const v=calculatedVolume(volumeItem);
  rrCostPreview(f,volumeItem);
  document.querySelector('#workVolumePreview').textContent=`Perhitungan volume: ${v.toLocaleString('id-ID',{maximumFractionDigits:3})} ${standard?'m lari':'m²'}${!standard?' (panjang × tinggi × jumlah)':' (panjang × jumlah)'}.`;
}

function openWorkItemDialog(projectId,workId=null){
  const f=document.querySelector('#workItemForm');f.reset();f.elements.id.value='';f.elements.project_id.value=projectId;
  document.querySelector('#workItemDialogTitle').textContent=workId?'Edit Rincian Pekerjaan':'Tambah Rincian Pekerjaan';
  const item=workId?state.workItems.find(x=>x.id===workId&&x.project_id===projectId):null;
  if(item){Object.entries(item).forEach(([k,v])=>{if(f.elements[k]&&k!=='volume_value')f.elements[k].value=v??''});
    if(![...f.elements.work_name.options].some(o=>o.value===item.work_name)){
      f.elements.work_name.value='Pekerjaan Custom';f.elements.custom_work_name.value=item.work_name;
    }
  }
  if(!item){f.elements.work_name.value='Kitchen Set Atas';f.elements.measurement_mode.value='kitchen_standard';f.elements.quantity.value='1'}
  rrRupiahRefreshStored(f);
  rrCostMasterOptions();
  if(item)rrCostFillForm(f,item.cost_plan);
  else{
    const presets=rrPriceLoad(),i=presets.findIndex(x=>x.name===f.elements.work_name.value&&x.unit==='m lari');
    if(i>=0){document.querySelector('#rrWorkCostPreset').value=String(i);rrCostApplyMaster(f,presets[i])}
    else rrCostFillForm(f,{finish:'standard',rates:{}});
  }
  updateVolumePreview();document.querySelector('#workItemDialog').showModal();
}

async function submitWorkItem(e){
  e.preventDefault();const form=e.currentTarget;const fd=rrRupiahFormValues(form);if(!fd)return;
  const id=fd.id;delete fd.id;const isKitchen=isKitchenWork(fd.work_name);
  if(fd.work_name==='Pekerjaan Custom')fd.work_name=String(fd.custom_work_name||'').trim();
  delete fd.custom_work_name;
  if(!fd.work_name){alert('Masukkan nama pekerjaan.');return}
  fd.measurement_mode=isKitchen?fd.measurement_mode:'area';
  fd.length_cm=Number(fd.length_cm);fd.quantity=Number(fd.quantity);fd.height_cm=fd.measurement_mode==='kitchen_standard'?null:Number(fd.height_cm);fd.width_cm=fd.width_cm===''?null:Number(fd.width_cm);
  fd.notes=fd.notes?.trim()||null;
  fd.material_spec=String(fd.material_spec||'').trim()||null;
  try{fd.cost_plan=rrCostPlanFromFields(fd)}catch(err){return alert(err.message)}
  for(const key of ['cost_finish','cost_jasa_override',...Object.keys(RR_COST_FIELDS).map(k=>'cost_'+k)])delete fd[key];
  for(const k of ['unit_price','estimated_cost']){fd[k]=fd[k]===''?null:Number(fd[k]);if(fd[k]!==null&&(!Number.isSafeInteger(fd[k])||fd[k]<0))return alert('Harga dan modal harus rupiah bulat nonnegatif.')}
  if(!Number.isFinite(fd.length_cm)||fd.length_cm<=0||!Number.isInteger(fd.quantity)||fd.quantity<=0||fd.measurement_mode==='area'&&(!Number.isFinite(fd.height_cm)||fd.height_cm<=0)){alert('Periksa panjang, tinggi, dan jumlah unit.');return}
  if(fd.width_cm!==null&&(!Number.isFinite(fd.width_cm)||fd.width_cm<0)){alert('Lebar/kedalaman tidak valid.');return}
  const btn=form.querySelector('[type=submit]');btn.disabled=true;
  try{
    await rrWriteProject(fd.project_id,(meta)=>{
      if(meta.close)throw Error('Rincian pekerjaan terkunci setelah tutup keuangan.');
      const items=[...meta.workItems];
      const item={...fd,id:id||rrId()};
      if(id){const i=items.findIndex(x=>x.id===id);if(i<0)throw Error('Rincian tidak ditemukan. Muat ulang.');items[i]={...items[i],...item}}
      else items.push({...item,created_by:session.user.id,created_at:new Date().toISOString()});
      return {meta:{...meta,workItems:items}};
    },projectById(fd.project_id)?._rrRawNotes);
    document.querySelector('#workItemDialog').close();await refresh();toast('Rincian pekerjaan tersimpan');
  }catch(err){alert('Gagal menyimpan rincian: '+err.message)}finally{btn.disabled=false}
}

async function deleteWorkItem(workId){
  const x=state.workItems.find(v=>v.id===workId);if(!x||!confirm(`Hapus rincian ${x.work_name}?`))return;
  try{
    await rrWriteProject(x.project_id,meta=>{if(meta.close)throw Error('Rincian pekerjaan terkunci setelah tutup keuangan.');return {meta:{...meta,workItems:meta.workItems.filter(v=>v.id!==workId)}}},projectById(x.project_id)?._rrRawNotes);
    await refresh();toast('Rincian pekerjaan dihapus');
  }catch(err){alert('Gagal menghapus: '+err.message)}
}

// Review legacy split dates without altering amounts or silently moving actual cash dates.
function rrShareDateReview(items){
  const rows=items.filter(x=>['fransen','malian'].includes(String(x.recipient_name||'').trim().toLowerCase()));
  const names=rows.map(x=>String(x.recipient_name||'').trim().toLowerCase());
  if(!names.includes('fransen')||!names.includes('malian'))return null;
  const validDate=d=>{
    if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d))return false;
    const dt=new Date(d+'T00:00:00Z');return Number.isFinite(dt.getTime())&&dt.toISOString().slice(0,10)===d;
  };
  const dates=[...new Set(rows.map(x=>x.paid_date).filter(validDate))].sort();
  const invalid=rows.some(x=>!validDate(x.paid_date));
  if(dates.length<2&&!invalid)return null;
  const safe=items.length===2&&rows.length===2&&names[0]!==names[1]&&!invalid&&dates.length===2&&(!rows[0].batch_id||!rows[1].batch_id||rows[0].batch_id===rows[1].batch_id);
  return {rows,dates,earliest:dates[0]||null,safe,invalid};
}
function rrNormalizeShareDates(items,at,by){
  const review=rrShareDateReview(items);
  if(!review?.safe)throw Error('Riwayat bukan satu pasangan pembagian yang dapat dikoreksi otomatis.');
  return items.map(x=>x.paid_date===review.earliest?x:{...x,original_paid_date:x.original_paid_date??x.paid_date,paid_date:review.earliest,paid_date_corrected_at:at,paid_date_corrected_by:by});
}
const rrDateCorrectionsInFlight=new Set();
// The owner requested normalization of legacy mismatched dates. Only an
// unambiguous two-recipient pair qualifies; retain original dates for audit.
function rrEligibleShareDateProjects(projects){
  return projects.filter(p=>!p._rrInvalid&&rrShareDateReview(p._rrMeta?.profitDistributions||[])?.safe);
}
let rrBulkDateCorrectionRunning=false;
async function rrNormalizeLegacyShareDates(projects){
  const result={corrected:0,failed:0,skipped:0};
  if(rrBulkDateCorrectionRunning||!session?.user?.id)return result;
  rrBulkDateCorrectionRunning=true;
  const actor=session.user.id;
  try{
    for(const p of rrEligibleShareDateProjects(projects)){
      if(session?.user?.id!==actor)break;
      if(rrDateCorrectionsInFlight.has(p.id)){result.skipped++;continue}
      rrDateCorrectionsInFlight.add(p.id);
      try{
        const {row,meta}=await rrGetProject(p.id);
        if(!rrShareDateReview(meta.profitDistributions)?.safe){result.skipped++;continue}
        await rrWriteProject(p.id,async current=>({meta:{...current,profitDistributions:rrNormalizeShareDates(current.profitDistributions,new Date().toISOString(),actor)}}),row.notes??null);
        result.corrected++;
      }catch(err){result.failed++;console.warn('Koreksi tanggal bagi hasil tertunda:',p.id,err.message)}
      finally{rrDateCorrectionsInFlight.delete(p.id)}
    }
  }finally{rrBulkDateCorrectionRunning=false}
  return result;
}
async function rrApplyLegacyShareDateCorrections(){
  if(!rrEligibleShareDateProjects(state.projects).length)return;
  const result=await rrNormalizeLegacyShareDates(state.projects);
  if(result.corrected||result.skipped){
    try{await loadData()}catch(err){console.warn('Gagal memuat ulang data koreksi:',err.message);toast('Koreksi tersimpan. Refresh halaman untuk melihat tanggal terbaru.');return}
  }
  if(result.corrected||result.failed)toast(result.corrected+' proyek: tanggal bagi hasil disamakan'+(result.failed?'; '+result.failed+' gagal, periksa Audit Tanggal.':''));
}

async function correctProfitShareDates(id){
  if(rrDateCorrectionsInFlight.has(id))return;
  rrDateCorrectionsInFlight.add(id);
  try{
    const {row,meta}=await rrGetProject(id);
    const review=rrShareDateReview(meta.profitDistributions);
    if(!review?.safe)throw Error('Tidak ada pasangan tanggal yang dapat dikoreksi otomatis. Muat ulang atau periksa riwayat proyek.');
    const details=review.rows.map(x=>x.recipient_name+': '+dateID(x.paid_date)+' • '+money(x.amount)).join('\n');
    if(!confirm('Koreksi tanggal bagi hasil '+row.name+'?\n\n'+details+'\n\nKedua tanggal menjadi '+dateID(review.earliest)+'. Nominal dan penerima tidak diubah. Koreksi akan memengaruhi laporan per periode dan saldo kas historis. Lanjutkan hanya jika perbedaan tanggal memang salah input.'))return;
    await rrWriteProject(id,async(current)=>{
      return {meta:{...current,profitDistributions:rrNormalizeShareDates(current.profitDistributions,new Date().toISOString(),session.user.id)}};
    },row.notes??null);
    try{await refresh();toast('Tanggal bagi hasil disamakan ke tanggal paling awal')}catch{alert('Koreksi tersimpan, tetapi pemuatan ulang gagal. Refresh halaman.')}
  }catch(err){alert('Gagal koreksi tanggal: '+err.message)}
  finally{rrDateCorrectionsInFlight.delete(id)}
}

function profitShareTotal(projectId){return state.profitDistributions.filter(x=>x.project_id===projectId).reduce((sum,x)=>sum+Number(x.amount||0),0)}

function profitShareRemaining(projectId){
  const p=projectById(projectId);
  return Math.max(0,Number(p?.finance_close_profit||0)-profitShareTotal(projectId));
}

function renderProfitDistributionOverview(){
  const list=state.projects.filter(x=>!!x.finance_closed_at);
  const total=list.reduce((s,p)=>s+Number(p.finance_close_profit||0),0);
  const paid=list.reduce((s,p)=>s+profitShareTotal(p.id),0);
  const available=list.reduce((s,p)=>s+profitShareRemaining(p.id),0);
  const sum=`<div class="work-volume-summary"><div><span>Total Laba Proyek Ditutup</span><strong>${money(total)}</strong></div><div><span>Bagi Hasil Tercatat</span><strong>${money(paid)}</strong></div><div><span>Belum Dibagikan</span><strong>${money(available)}</strong></div></div>`;
  const rows=list.map(p=>`<tr><td>${esc(p.name)}</td><td>${dateID(p.finance_closed_at?.slice(0,10))}</td><td>${money(p.finance_close_profit)}</td><td>${money(profitShareTotal(p.id))}</td><td>${money(profitShareRemaining(p.id))}</td><td><button class="btn ghost small" data-action="jump-profit" data-id="${p.id}">Lihat</button></td></tr>`).join('');
  document.querySelector('#profitDistributionOverview').innerHTML=sum+`<div class="table-wrap"><table><thead><tr><th>Proyek</th><th>Tanggal Tutup</th><th>Laba Final</th><th>Dibagikan</th><th>Saldo Laba</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="6">Belum ada proyek yang ditutup keuangannya.</td></tr>'}</tbody></table></div>`;
}

function fixedProfitSplit(profit){
  const n=Number(profit);
  if(!Number.isSafeInteger(n)||n<2)throw Error('Laba final harus berupa rupiah bulat dan minimal Rp2 untuk pembagian dua penerima.');
  return [{recipient_name:'Fransen',share_percent:50,amount:Math.ceil(n/2)},{recipient_name:'Malian',share_percent:50,amount:Math.floor(n/2)}];
}

function renderProfitSharePane(id){
  const p=projectById(id),f=financials(id),list=state.profitDistributions.filter(x=>x.project_id===id);
  const closed=!!p.finance_closed_at,ready=p.status==='Selesai'&&f.receivable===0;
  const rows=list.map(x=>`<tr><td>${dateID(x.paid_date)}${x.original_paid_date&&x.original_paid_date!==x.paid_date?`<small class="muted analytics-client">Sebelumnya ${dateID(x.original_paid_date)}</small>`:''}</td><td>${esc(x.recipient_name)}</td><td>${x.share_percent==null?'-':Number(x.share_percent).toLocaleString('id-ID',{maximumFractionDigits:2})+'%'}</td><td>${money(x.amount)}</td><td>${esc(x.notes||'-')}</td></tr>`).join('');
  const intro=closed?`<div class="notice"><strong>Keuangan ditutup pada ${dateID(p.finance_closed_at?.slice(0,10))}.</strong> Penambahan transaksi operasional dinonaktifkan pada aplikasi ini. Bagi hasil dicatat terpisah agar tidak mengurangi laba proyek dua kali.</div><div class="work-volume-summary"><div><span>Pemasukan Final</span><strong>${money(p.finance_close_income)}</strong></div><div><span>Biaya Final</span><strong>${money(p.finance_close_expense)}</strong></div><div><span>Laba Final</span><strong>${money(p.finance_close_profit)}</strong></div><div><span>Sudah Dibagikan</span><strong>${money(profitShareTotal(id))}</strong></div><div><span>Sisa Laba</span><strong>${money(profitShareRemaining(id))}</strong></div></div>`:`<div class="notice warning">Bagi hasil dibuka setelah proyek berstatus Selesai, seluruh tagihan lunas, dan semua biaya telah dicatat. Setelah ditutup, transaksi baru diblokir di aplikasi. Pastikan semua tim menggunakan versi terbaru.</div><div class="work-volume-summary"><div><span>Margin Saat Ini</span><strong>${money(f.margin)}</strong></div><div><span>Tagihan Tersisa</span><strong>${money(f.receivable)}</strong></div></div>`;
  const changed=closed&&!rrFinanceMatches(p._rrMeta.close,p,f);
  const action=p._rrInvalid?'<span class="pill warn">Data internal tidak terbaca</span>':changed?'<span class="pill warn">Keuangan berubah setelah tutup; pembagian diblokir. Periksa transaksi.</span>':closed?(list.length?(profitShareRemaining(id)>0?'<span class="pill warn">Ada riwayat pembagian sebelumnya. Pembagian otomatis diblokir untuk mencegah pembayaran ganda.</span>':'<span class="pill done">Seluruh laba sudah dibagikan</span>'):Number.isSafeInteger(Number(p.finance_close_profit))&&Number(p.finance_close_profit)>=2?`<button class="btn primary small" data-action="new-profit-share" data-id="${id}">Bagi Hasil 50:50</button>`:'<span class="pill done">Tidak ada laba yang dapat dibagi dua</span>'):(ready?`<button class="btn primary small" data-action="close-finance" data-id="${id}">Tutup Keuangan & Tetapkan Laba</button>`:'<span class="muted">Selesaikan proyek dan pelunasan terlebih dahulu.</span>');
  const dateReview=rrShareDateReview(list);
  const dateCorrection=dateReview?`<div class="notice warning">Tanggal bagi hasil tidak sama. ${dateReview.safe?`Tanggal paling awal: <strong>${dateID(dateReview.earliest)}</strong>. <button type="button" class="btn ghost small" data-action="correct-profit-dates" data-id="${esc(id)}">Samakan ke tanggal paling awal</button>`:'Ada lebih dari satu pasangan atau tanggal tidak valid. Periksa riwayat sebelum koreksi.'}</div>`:'';
  return `<section class="tab-pane" data-pane="profit"><div class="detail-actions">${action}</div>${intro}${dateCorrection}<h3>Riwayat Pembagian</h3><div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Penerima</th><th>Persentase</th><th>Nominal</th><th>Keterangan</th></tr></thead><tbody>${rows||'<tr><td colspan="5">Belum ada pembagian keuntungan.</td></tr>'}</tbody></table></div></section>`;
}

async function closeProjectFinance(id){
  try{
    const {row,meta}=await rrGetProject(id),f=await rrLiveFinancials(row);
    if(meta.close||row.status!=='Selesai'||f.receivable>0)throw Error('Proyek belum selesai / belum lunas / sudah ditutup.');
    if(!confirm('Tutup keuangan '+row.name+'?\n\nPemasukan: '+money(f.income)+'\nBiaya: '+money(f.expense)+'\nLaba final: '+money(f.profit)+'\n\nPastikan semua biaya dan pelunasan benar. Penutupan membatasi transaksi di aplikasi, bukan langsung di database.'))return;
    await rrWriteProject(id,async(current,fresh)=>{
      const live=await rrLiveFinancials(fresh);
      if(current.close||fresh.status!=='Selesai'||live.receivable>0||live.income!==f.income||live.expense!==f.expense||Number(fresh.project_value)!==Number(row.project_value))throw Error('Keuangan berubah saat dikonfirmasi. Periksa ulang.');
      return {meta:{...current,close:{at:new Date().toISOString(),income:live.income,expense:live.expense,profit:live.profit,value:Number(fresh.project_value||0),by:session.user.id}}};
    },row.notes??null);
    await refresh();toast('Keuangan proyek ditutup');
  }catch(err){alert('Gagal tutup keuangan: '+err.message)}
}

let profitSharePreview=null;
let profitShareSaving=false;
function openProfitShareDialog(id){
  try{
    const p=projectById(id),f=financials(id);
    if(!p?.finance_closed_at||p._rrInvalid||!rrFinanceMatches(p._rrMeta.close,p,f))throw Error('Keuangan belum ditutup atau berubah setelah ditutup.');
    if(state.profitDistributions.some(x=>x.project_id===id))throw Error('Sudah ada riwayat bagi hasil. Pembagian otomatis tidak dapat diulang.');
    const split=fixedProfitSplit(p.finance_close_profit);
    const form=document.querySelector('#profitShareForm');form.reset();form.elements.project_id.value=id;form.elements.paid_date.value=today();
    profitSharePreview={id,raw:p._rrRawNotes,profit:Number(p.finance_close_profit)};
    document.querySelector('#profitShareNotice').textContent='Laba final '+money(p.finance_close_profit)+' • Pembagian tetap 50:50. Kedua penerima dicatat sekaligus.';
    document.querySelector('#profitShareFransen').textContent=money(split[0].amount);
    document.querySelector('#profitShareMalian').textContent=money(split[1].amount);
    document.querySelector('#profitShareRounding').textContent=split[0].amount!==split[1].amount?'Laba bernilai rupiah ganjil: selisih Rp1 dialokasikan kepada Fransen agar total tepat sama dengan laba.':'';
    document.querySelector('#profitShareDialog').showModal();
  }catch(err){alert(err.message)}
}
async function submitProfitShare(e){
  e.preventDefault();if(profitShareSaving)return;
  const form=e.currentTarget,fd=Object.fromEntries(new FormData(form).entries()),preview=profitSharePreview;
  if(!preview||preview.id!==fd.project_id||!fd.paid_date)return alert('Buka ulang rincian bagi hasil dan isi tanggal pembagian.');
  const btn=form.querySelector('[type=submit]');
  profitShareSaving=true;btn.disabled=true;
  try{
    await rrWriteProject(preview.id,async(meta,row)=>{
      const live=await rrLiveFinancials(row);
      if(!rrFinanceMatches(meta.close,row,live)||Number(meta.close.profit)!==preview.profit)throw Error('Keuangan berubah atau belum ditutup. Buka ulang rincian pembagian.');
      if(meta.profitDistributions.length)throw Error('Pembagian sebelumnya sudah tercatat. Tidak dapat mencatat pembagian ganda.');
      const createdAt=new Date().toISOString(),batchId=rrId();
      const items=fixedProfitSplit(meta.close.profit).map(x=>({...x,id:rrId(),project_id:preview.id,paid_date:fd.paid_date,notes:String(fd.notes||'').trim()||null,created_by:session.user.id,created_at:createdAt,batch_id:batchId}));
      return {meta:{...meta,profitDistributions:items}};
    },preview.raw);
    document.querySelector('#profitShareDialog').close();profitSharePreview=null;
    try{await refresh();toast('Bagi hasil Fransen dan Malian tercatat')}catch{alert('Bagi hasil tersimpan, tetapi data gagal dimuat ulang. Refresh halaman sebelum melakukan pembagian lagi.')}
  }catch(err){alert('Gagal mencatat bagi hasil: '+err.message)}
  finally{profitShareSaving=false;btn.disabled=false}
}

document.querySelector('#workItemType').addEventListener('change',()=>{
  const f=document.querySelector('#workItemForm'),select=document.querySelector('#rrWorkCostPreset'),hadMaster=select.value!=='';
  select.value='';
  if(!f.elements.id.value){
    const name=f.elements.work_name.value,unit=isKitchenWork(name)?(f.elements.measurement_mode.value==='kitchen_standard'?'m lari':'m²'):'m²';
    const presets=rrPriceLoad(),index=presets.findIndex(x=>x.name===name&&x.unit===unit);
    if(index>=0&&(hadMaster||!f.elements.unit_price.value)){
      select.value=String(index);rrCostApplyMaster(f,presets[index]);return;
    }
    if(hadMaster){rrRupiahSet(f.elements.unit_price,'');rrCostFillForm(f,{finish:'standard',rates:{}})}
  }
  updateVolumePreview();
});
document.querySelector('#rrWorkCostPreset').addEventListener('change',e=>{
  if(e.target.value==='')return;
  try{rrCostApplyMaster(document.querySelector('#workItemForm'),rrPriceLoad()[Number(e.target.value)])}catch(err){e.target.value='';alert(err.message)}
});
document.querySelector('#workItemForm').elements.cost_finish.addEventListener('change',updateVolumePreview);
document.querySelector('#kitchenMode').addEventListener('change',()=>{
  const f=document.querySelector('#workItemForm'),select=document.querySelector('#rrWorkCostPreset');
  if(select.value!==''&&!f.elements.id.value){
    const unit=f.elements.measurement_mode.value==='kitchen_standard'?'m lari':'m²',presets=rrPriceLoad(),index=presets.findIndex(x=>x.name===f.elements.work_name.value&&x.unit===unit);
    if(index>=0){select.value=String(index);rrCostApplyMaster(f,presets[index]);return}
    select.value='';rrRupiahSet(f.elements.unit_price,'');rrCostFillForm(f,{finish:'standard',rates:{}});
  }
  updateVolumePreview();
});
document.querySelectorAll('#workItemForm input').forEach(el=>{
  if(el.id!=='customWorkName')el.addEventListener('input',updateVolumePreview);
});
document.querySelector('#workItemForm').addEventListener('submit',submitWorkItem);
document.querySelector('#profitShareForm').addEventListener('submit',submitProfitShare);

