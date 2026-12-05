// Global company asset cash ledger using the existing projects/transactions schema.
// The reserved project is storage only, not a customer project.
const RR_ASSET_MARKER='[REKA_RUANG_GLOBAL_ASSET_LEDGER_V1]';
const RR_ASSET_LABEL='Aset Reka Ruang';
const RR_ASSET_FILTER='__rr_global_assets__';
let rrAssetCarriers=[];
function rrIsAssetCarrier(p){return p?.notes===RR_ASSET_MARKER}
function rrPartitionAssetProjects(projects,carriers=[]){
  const byId=new Map([...projects,...carriers].filter(rrIsAssetCarrier).map(p=>[p.id,p]));
  return {projects:projects.filter(p=>!byId.has(p.id)),carriers:[...byId.values()]};
}
function rrIsAssetTx(t){return rrAssetCarriers.some(p=>p.id===t.project_id)}
function rrAssetExpense(t){return rrIsAssetTx(t)&&t.type==='expense'}
function rrAssetCategory(t){return rrAssetExpense(t)?RR_ASSET_LABEL:(rrIsAssetTx(t)?'Global — Periksa':null)}
function rrAssetProjectLabel(t){return rrIsAssetTx(t)?RR_ASSET_LABEL+' (Global)':projectById(t.project_id)?.name||'-'}
function rrAssetRows(){return state.transactions.filter(rrIsAssetTx)}
function rrAssetTotal(rows){return rows.filter(rrAssetExpense).reduce((sum,t)=>sum+Number(t.amount||0),0)}
function rrAssetCarrierValid(p){return rrIsAssetCarrier(p)&&Number(p.project_value)===0&&p.status==='Hold'}
async function rrReadAssetCarriers(){
  return db.from('projects').select('*').eq('notes',RR_ASSET_MARKER).order('created_at',{ascending:true});
}
async function rrGetAssetCarrier(id){
  const {data,error}=await db.from('projects').select('*').eq('id',id).single();
  if(error)throw error;
  if(!rrAssetCarrierValid(data))throw Error('Buku kas aset berubah atau tidak valid. Muat ulang dan periksa sebelum mengubah transaksi.');
  return data;
}
async function rrEnsureAssetCarrier(){
  const {data,error}=await rrReadAssetCarriers();if(error)throw error;
  const carriers=data||[];
  if(carriers.length){
    const p=carriers.find(rrAssetCarrierValid);if(!p)throw Error('Buku kas aset tidak valid. Hubungi pengelola sistem.');
    return p.id;
  }
  const {data:num,error:numErr}=await db.rpc('next_document_number',{p_type:'project'});if(numErr)throw numErr;
  const {data:p,error:err}=await db.from('projects').insert({project_code:num,name:'Aset Reka Ruang (Global — Buku Kas Internal)',client_name:'Reka Ruang (Internal)',project_value:0,status:'Hold',notes:RR_ASSET_MARKER,scope:'Buku kas aset perusahaan. Bukan proyek pelanggan. Jangan digunakan untuk transaksi proyek.',created_by:session.user.id}).select().single();
  if(err)throw err;if(!rrAssetCarrierValid(p))throw Error('Buku kas aset tidak berhasil diverifikasi.');
  return p.id;
}
function rrAssetActions(t){
  if(!rrAssetExpense(t))return '<span class="pill warn">Periksa transaksi global</span>';
  return '<div class="transaction-actions"><button type="button" class="btn ghost small" data-action="rr-edit-asset" data-id="'+esc(t.id)+'">Edit</button><button type="button" class="btn danger small" data-action="rr-delete-asset" data-id="'+esc(t.id)+'">Hapus</button></div>';
}
function rrAssetTable(rows,editable=false){
  return '<div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Aset / Keterangan</th><th>Biaya Perolehan</th>'+(editable?'<th>Aksi</th>':'')+'</tr></thead><tbody>'+ (rows.filter(rrAssetExpense).sort((a,b)=>String(b.tx_date).localeCompare(String(a.tx_date))).map(t=>'<tr><td>'+dateID(t.tx_date)+'</td><td>'+esc(t.description)+'</td><td>'+money(t.amount)+'</td>'+(editable?'<td>'+rrAssetActions(t)+'</td>':'')+'</tr>').join('')||'<tr><td colspan="'+(editable?4:3)+'">Belum ada pembelian aset tercatat.</td></tr>')+'</tbody></table></div>';
}
function rrRenderAssets(){
  const rows=rrAssetRows(),count=rows.filter(rrAssetExpense).length;
  $('#rrAssetSummary').textContent=count+' pembelian • Total biaya perolehan '+money(rrAssetTotal(rows));
  $('#rrAssetList').innerHTML=rrAssetTable(rows,true);
  const anomalies=rows.filter(t=>!rrAssetExpense(t)).length,invalid=rrAssetCarriers.filter(p=>!rrAssetCarrierValid(p)).length;
  $('#rrAssetWarning').textContent=(anomalies?anomalies+' transaksi bukan pengeluaran terdapat di buku kas global; periksa daftar transaksi. ':'')+(invalid?invalid+' buku kas global tidak valid; perubahan dibatasi. ':'')+(rrAssetCarriers.length>1?'Ada beberapa buku kas global, seluruh transaksi ditampilkan bersama tanpa menyalin data.':'');
}
function rrProjectAssetsPane(){
  const rows=rrAssetRows();
  return '<section class="tab-pane" data-pane="assets"><div class="notice">Aset milik Reka Ruang untuk penggunaan bersama. Daftar ini sama di seluruh proyek. Pembelian aset hanya mengurangi kas perusahaan sekali, tidak masuk ke modal atau laba proyek. Kelola di menu Keuangan.</div><div class="work-volume-summary">'+dashboardMetricBreakdown('Total biaya perolehan aset',rrAssetTotal(rows),'Seluruh waktu • Global')+'</div>'+rrAssetTable(rows)+'</section>';
}
let rrEditingAsset=null,rrAssetSaving=false;
function rrOpenAsset(id=null){
  if(rrAssetSaving)return;
  const t=id?state.transactions.find(x=>x.id===id&&rrAssetExpense(x)):null;
  if(id&&!t)return alert('Transaksi aset tidak ditemukan.');
  const f=$('#rrAssetForm');f.reset();rrEditingAsset=t?{...t}:null;
  f.elements.tx_date.value=t?.tx_date||dashboardLocalDate();f.elements.amount.value=t?.amount??'';f.elements.description.value=t?.description||'';
  $('#rrAssetDialogTitle').textContent=t?'Edit Pengeluaran Aset':'Tambah Pengeluaran Aset';
  $('#rrAssetDialog').showModal();
}
async function rrSaveAsset(e){
  e.preventDefault();if(rrAssetSaving)return;
  const f=e.currentTarget,fd=Object.fromEntries(new FormData(f).entries()),old=rrEditingAsset,button=f.querySelector('[type=submit]');
  let payload;
  try{payload=transactionPayload({...fd,type:'expense',expense_category:'Bahan'})}catch(err){return alert(err.message)}
  rrAssetSaving=true;button.disabled=true;
  try{
    // Existing schema only allows Bahan/Jasa/Design. Bahan is the storage category
    // on the reserved global ledger; every app/report classifies it as Aset Reka Ruang.
    const id=old?old.project_id:await rrEnsureAssetCarrier();
    await rrGetAssetCarrier(id);
    if(old){
      await rrGuardLinkedReceipt(old.id);
      const {data,error}=await matchTransactionSnapshot(db.from('transactions').update(payload).eq('id',old.id),old).select('id');
      if(error)throw error;if(!data?.length)throw Error('Transaksi berubah. Muat ulang data.');
    }else{
      const {error}=await db.from('transactions').insert({...payload,project_id:id,created_by:session.user.id});if(error)throw error;
    }
    $('#rrAssetDialog').close();rrEditingAsset=null;
    await reloadAfterTransaction(old?'Pengeluaran aset diperbarui':'Pengeluaran aset tersimpan');
  }catch(err){alert('Gagal menyimpan aset: '+err.message)}
  finally{rrAssetSaving=false;button.disabled=false}
}
async function rrDeleteAsset(id){
  if(deletingTransactions.has(id))return;
  const t=state.transactions.find(x=>x.id===id&&rrAssetExpense(x));if(!t)return alert('Aset tidak ditemukan.');
  if(!confirm('Hapus pencatatan aset '+t.description+' ('+money(t.amount)+')? Saldo kas perusahaan akan dihitung ulang.'))return;
  deletingTransactions.add(id);
  try{
    await rrGetAssetCarrier(t.project_id);await rrGuardLinkedReceipt(t.id);
    const {data,error}=await matchTransactionSnapshot(db.from('transactions').delete().eq('id',id),t).select('id');
    if(error)throw error;if(!data?.length)throw Error('Transaksi berubah atau akses hapus ditolak.');
    await reloadAfterTransaction('Pencatatan aset dihapus');
  }catch(err){alert('Gagal menghapus aset: '+err.message)}
  finally{deletingTransactions.delete(id)}
}
