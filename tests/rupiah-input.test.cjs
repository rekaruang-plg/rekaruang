const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const context=vm.createContext({
  FormData:class{constructor(form){this.form=form}entries(){return Object.entries(this.form.values)}}
});
vm.runInContext(fs.readFileSync(path.join(root,'rupiah.js'),'utf8'),context);
const run=code=>vm.runInContext(code,context);
const raw=run('rrRupiahRawText'),group=run('rrRupiahGroup'),format=run('rrRupiahFormatInput');
const set=run('rrRupiahSet'),values=run('rrRupiahFormValues'),value=run('rrRupiahValue');
function field(initial='',attrs={}){
  return {value:initial,name:'amount',selectionStart:initial.length,dataset:{rupiah:'unsigned',...attrs},
    required:false,validityMessage:'',setCustomValidity(s){this.validityMessage=s},reportValidity(){this.reported=true},
    setSelectionRange(a){this.selectionStart=a}};
}
test('typing digits applies Indonesian grouping at each keystroke',()=>{
  const f=field();
  for(const digit of '12500000'){f.value+=digit;f.selectionStart=f.value.length;format(f,{inputType:'insertText'})}
  assert.equal(f.value,'12.500.000');assert.equal(value(f),12500000);
});
test('caret stays near inserted digits when editing mid-number',()=>{
  const f=field('1.5020.000');f.selectionStart=5;format(f,{inputType:'insertText'});
  assert.equal(f.value,'15.020.000');assert.equal((f.value.slice(0,f.selectionStart).match(/\d/g)||[]).length,4);
});
test('paste formatted and plain amounts without changing their values',()=>{
  for(const input of ['Rp 1.250.000','1.250.000','1250000']){
    const f=field(input);format(f,{inputType:'insertFromPaste'});
    assert.equal(f.value,'1.250.000');assert.equal(value(f),1250000);
  }
});
test('reject ambiguous decimals and oversized numbers instead of stripping digits',()=>{
  for(const input of ['1,50','1.25','1,250,000','Rp','9007199254740992','1e7']){
    const f=field(input);format(f,{inputType:'insertFromPaste'});
    assert.equal(raw(f.value),null);assert.ok(f.validityMessage);assert.ok(Number.isNaN(value(f)));
  }
});
test('blank and zero stay distinct, and existing validation remains',()=>{
  const f=field('',{rupiahMin:'0',rupiahStep:'1000'});
  assert.equal(raw(f.value),'');assert.equal(values({values:{amount:''},querySelectorAll:()=>[f]}).amount,'');
  f.required=true;assert.equal(values({values:{amount:''},querySelectorAll:()=>[f]}),null);
  f.value='0';assert.equal(values({values:{amount:'0'},querySelectorAll:()=>[f]}).amount,'0');
  f.value='1.500';assert.equal(values({values:{amount:'1.500'},querySelectorAll:()=>[f]}),null);
  f.value='2.000';assert.equal(values({values:{amount:'2.000'},querySelectorAll:()=>[f]}).amount,'2000');
});
test('negative addendum works; ordinary amount cannot be negative',()=>{
  const f=field('-1250000',{rupiah:'signed'});format(f,{inputType:'insertText'});
  assert.equal(f.value,'-1.250.000');assert.equal(value(f),-1250000);
  f.dataset.rupiah='unsigned';assert.ok(Number.isNaN(value(f)));
});
test('programmatic stored values are formatted without reinterpreting fractional rupiah',()=>{
  const f=field();set(f,2500000);assert.equal(f.value,'2.500.000');
  set(f,null);assert.equal(f.value,'');
  set(f,'1000.00');assert.equal(f.value,'1.000');
  set(f,'1000.5');assert.equal(f.value,'1000,5');assert.ok(Number.isNaN(value(f)));
});
test('form conversion touches only explicitly marked currency, preserves decimal and disabled fields',()=>{
  const f=field('1.250.000'),disabled=field('999.000');disabled.name='disabledAmount';
  const fd=values({values:{amount:f.value,length_cm:'123.45',percentage:'33.33',phone:'081234567890'},querySelectorAll:()=>[f,disabled]});
  assert.equal(fd.amount,'1250000');assert.equal(fd.length_cm,'123.45');assert.equal(fd.percentage,'33.33');assert.equal(fd.phone,'081234567890');assert.ok(!('disabledAmount' in fd));
});
test('grouping never introduces a currency symbol or separators into the raw amount',()=>{
  for(const n of ['0','100','1000','9999999999999','-2000000']){
    assert.equal(raw(group(n)),n);
  }
});
