const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const scripts=['features.js','dashboard-analytics.js','operations.js','revision.js','app.js'];
function build(){
  const nodes=new Map(),alerts=[],writes=[];
  function node(key){
    if(nodes.has(key))return nodes.get(key);
    const el={value:'',disabled:false,open:false,innerHTML:'',textContent:'',dataset:{},style:{},options:[],
      classList:{add(){},remove(){},toggle(){}},addEventListener(){},querySelector:s=>node(key+' '+s),querySelectorAll:()=>[],
      getContext(){return {clearRect(){},fillRect(){}}},showModal(){this.open=true},close(){this.open=false},reset(){for(const n of Object.values(this.elements)){n.value='';n.disabled=false}},
      elements:new Proxy({},{get(o,k){if(typeof k==='symbol')return o[k];return o[k]??(o[k]=node(key+' field '+k))}})};
    nodes.set(key,el);return el;
  }
  const context=vm.createContext({console,document:{querySelector:node,querySelectorAll:()=>[],addEventListener(){}},
    window:{},localStorage:{getItem:()=>null},location:{reload(){}},alert:m=>alerts.push(m),
    setTimeout(){},FormData:class{constructor(form){this.form=form}entries(){return Object.entries(this.form.elements).filter(([,v])=>!v.disabled).map(([k,v])=>[k,v.value])}},
    mock:{writes,alerts,ready:true,projects:[{id:'team',name:'Tim',notes:null,created_by:'a'},{id:'a-private',name:'Pribadi A',notes:'[RR_PRIVATE_PROJECT_V1]\nCatatan A',created_by:'a'},{id:'b-private',name:'Pribadi B',notes:'[RR_PRIVATE_PROJECT_V1]\nCatatan B',created_by:'b'}]}
  });
  const run=code=>vm.runInContext(code,context);
  for(const file of scripts)vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
  run(`
    session={user:{id:'a',email:'a@example.test'}};
    db={
      rpc(name){return Promise.resolve(name==='rr_project_privacy_notes_ready'?{data:mock.ready,error:mock.ready?null:{code:'PGRST202'}}:{data:'PR-001',error:null})},
      from(table){
        const rows=table==='projects'?mock.projects:table==='company_settings'?[]:mock.projects.map(p=>({id:table+'-'+p.id,project_id:p.id,type:'expense',amount:100}));
        let id=null,inserted=false;
        const q={select(){return q},order(){return q},eq(key,value){if(key==='id')id=value;return q},is(){return q},range(){return q},
          maybeSingle(){return Promise.resolve({data:null,error:null})},
          single(){return Promise.resolve({data:inserted?{id:'new-project'}:rows.find(r=>r.id===id),error:null})},
          insert(payload){inserted=true;mock.writes.push({table,payload});return q},
          update(payload){mock.writes.push({table,payload});return q},
          then(resolve){resolve({data:rows,error:null})}};
        return q;
      }
    };
    refresh=async()=>{};
  `);
  return {run,node,alerts,writes,context};
}
test('all application scripts initialize; private and transaction popup still open',async()=>{
  const {run,node}=build();
  await run('loadData()');
  run('openProjectForm()');
  assert.equal(node('#projectDialog').open,true);
  assert.equal(node('#projectForm').elements.visibility.value,'shared');
  assert.equal(node('#projectForm field visibility option[value=private]').disabled,false);
  run('openTransaction("team")');
  assert.equal(node('#transactionDialog').open,true);
});
test('each account sees shared and its own private project and associated rows only',async()=>{
  const {run}=build();
  for(const account of ['a','b']){
    run('session.user.id='+JSON.stringify(account));
    await run('loadData()');
    const visible=JSON.parse(run('JSON.stringify(state.projects.map(x=>x.id))'));
    assert.deepEqual(visible,['team',account+'-private']);
    for(const key of ['transactions','progress','files','basts','documents']){
      const ids=JSON.parse(run('JSON.stringify(state.'+key+'.map(x=>x.project_id))'));
      assert.deepEqual(ids,visible);
    }
    assert.equal(run('financeTotals(state.projects,state.transactions,state.profitDistributions).expense'),200);
  }
});
test('private insert uses existing notes and created_by, not a new field',async()=>{
  const {run,node,writes}=build();await run('loadData()');run('openProjectForm()');
  const form=node('#projectForm');form.elements.visibility.value='private';form.elements.name.value='Private test';form.elements.project_value.value='1000';
  await form.onsubmit({preventDefault(){},currentTarget:form});
  const row=writes.find(x=>x.table==='projects').payload;
  assert.equal(row.created_by,'a');assert.equal(row.notes,'[RR_PRIVATE_PROJECT_V1]\n');assert.ok(!('visibility' in row));assert.ok(!('is_private' in row));
});
test('private creation fails closed if RLS readiness RPC is absent; shared still saves',async()=>{
  const {run,node,writes,alerts}=build();
  run('mock.ready=false');await run('loadData()');run('openProjectForm()');
  const form=node('#projectForm');assert.equal(node('#projectForm field visibility option[value=private]').disabled,true);
  form.elements.visibility.value='private';await form.onsubmit({preventDefault(){},currentTarget:form});
  assert.equal(writes.length,0);assert.match(alerts.at(-1),/Private|private/);
  form.elements.visibility.value='shared';await form.onsubmit({preventDefault(){},currentTarget:form});
  const row=writes.find(x=>x.table==='projects').payload;assert.ok(!('is_private' in row));assert.equal(row.notes,null);
});
test('editing private project does not allow visibility changes',async()=>{
  const {run,node}=build();await run('loadData()');
  run('openProjectForm("a-private")');
  assert.equal(node('#projectForm').elements.visibility.value,'private');
  assert.equal(node('#projectForm').elements.visibility.disabled,true);
  assert.match(run('rrPrivacyPill(projectById("a-private"))'),/Private/);
  assert.equal(run('rrPrivacyPill(projectById("team"))'),'');
  assert.equal(run('projectById("a-private").notes'),'Catatan A');
});

test('private notes preserve metadata and marker when editing project, RAB and internal data',async()=>{
  const {run,writes}=build();
  run('mock.projects[1].notes=rrEncodeNotes("Catatan A",{...rrEmptyMeta(),workItems:[{id:"w1"}],profitDistributions:[{id:"d1",amount:123}],operations:{budget:{Bahan:10}}},true)');
  await run('loadData()');
  await run('rrWriteProject("a-private",(meta,row,text)=>({meta:{...meta,operations:{budget:{Bahan:20}}},text:"Catatan baru"}),projectById("a-private")._rrRawNotes)');
  const raw=writes.find(x=>x.table==='projects').payload.notes;
  assert.ok(raw.startsWith('[RR_PRIVATE_PROJECT_V1]\n'));
  const d=JSON.parse(run('JSON.stringify(rrDecodeNotes('+JSON.stringify(raw)+'))'));
  assert.equal(d.isPrivate,true);assert.equal(d.text,'Catatan baru');assert.equal(d.meta.operations.budget.Bahan,20);
  assert.equal(d.meta.workItems[0].id,'w1');assert.equal(d.meta.profitDistributions[0].amount,123);
});
test('legacy shared notes remain unchanged and marker cannot be accidentally entered',()=>{
  const {run}=build();
  assert.equal(run('rrEncodeNotes("Data lama",rrEmptyMeta())'),'Data lama');
  assert.equal(run('rrEncodeNotes(null,rrEmptyMeta())'),null);
  assert.throws(()=>run('rrEncodeNotes(RR_PRIVATE_NOTES_PREFIX+"manual",rrEmptyMeta())'),/Awalan catatan/);
});
test('direct project lookup rejects another owner even if mock API sends it',async()=>{
  const {run}=build();
  await assert.rejects(run('rrGetProject("b-private")'),/tidak tersedia/);
});
test('migration uses existing fields, never creates tables, columns or updates historical rows',()=>{
  const sql=fs.readFileSync(path.join(root,'migration_project_privacy.sql'),'utf8');
  assert.doesNotMatch(sql,/\b(?:create\s+table|alter\s+table|drop\s+table|update\s+public\.projects)\b/i);
  assert.match(sql,/RR_PRIVATE_PROJECT_V1/);assert.match(sql,/created_by=\(select auth.uid\(\)\)/);
  assert.match(sql,/as restrictive for all to public/i);assert.match(sql,/rr_project_privacy_notes_ready/i);
});
