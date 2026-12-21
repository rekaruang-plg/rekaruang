// Indonesian currency display only. Data stays a plain integer, or blank.
// Opt in explicitly: percentages, dimensions, quantities, and dates are unchanged.
const RR_RUPIAH_SELECTOR='input[data-rupiah]';
function rrRupiahRawText(value){
  let s=String(value??'').trim();
  if(!s)return '';
  s=s.replace(/^Rp\.?\s*/i,'');
  // Accept plain integers or correctly grouped Indonesian thousands.
  // Ambiguous comma/decimal values and out-of-range integers are rejected.
  if(!/^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(s))return null;
  const n=Number(s.replace(/\./g,''));
  return Number.isSafeInteger(n)?String(n):null;
}
function rrRupiahGroup(raw){return raw===''?'':String(raw).replace(/\B(?=(\d{3})+(?!\d))/g,'.')}
function rrRupiahError(field,raw){
  if(raw===null)return 'Masukkan nominal rupiah bulat yang valid.';
  if(raw==='')return field.required?'Nominal wajib diisi.':'';
  const n=Number(raw),min=field.dataset.rupiahMin,max=field.dataset.rupiahMax,step=field.dataset.rupiahStep;
  if(field.dataset.rupiah!=='signed'&&n<0)return 'Nominal tidak boleh negatif.';
  if(min!==undefined&&n<Number(min))return 'Nominal minimal Rp '+rrRupiahGroup(min)+'.';
  if(max!==undefined&&n>Number(max))return 'Nominal maksimal Rp '+rrRupiahGroup(max)+'.';
  if(step!==undefined&&(n-Number(min??0))%Number(step)!==0)return 'Nominal harus kelipatan Rp '+rrRupiahGroup(step)+'.';
  return '';
}
function rrRupiahValidate(field){
  const raw=rrRupiahRawText(field.value),error=rrRupiahError(field,raw);
  field.setCustomValidity(error);
  return error?null:raw;
}
// Programmatic values originate from the DB/calculations and are NOT grouped.
function rrRupiahSet(field,value){
  const text=String(value??'').trim(),n=Number(text);
  field.value=!text?'':Number.isSafeInteger(n)?rrRupiahGroup(String(n)):text.replace('.',',');
  rrRupiahValidate(field);
}
function rrRupiahRefreshStored(root){
  for(const field of root.querySelectorAll(RR_RUPIAH_SELECTOR))rrRupiahSet(field,field.value);
}
function rrRupiahValue(field){
  const raw=rrRupiahRawText(field.value);
  return rrRupiahError(field,raw)?NaN:Number(raw);
}
function rrRupiahFormValues(form){
  const fd=Object.fromEntries(new FormData(form).entries());
  for(const field of form.querySelectorAll(RR_RUPIAH_SELECTOR)){
    // Native FormData already omits disabled controls and disabled fieldsets.
    if(!Object.prototype.hasOwnProperty.call(fd,field.name))continue;
    const raw=rrRupiahValidate(field);
    if(raw===null){field.reportValidity();return null}
    fd[field.name]=raw;
  }
  return fd;
}
function rrRupiahFormatInput(field,event={}){
  if(event.isComposing)return;
  const previous=field.value,position=field.selectionStart??previous.length;
  let raw=rrRupiahRawText(previous);
  // Inserting/removing a digit in an already formatted amount can briefly
  // leave separators in the wrong positions. Re-group only on ordinary typing.
  // Paste/drop must be unambiguous; never turn a malformed pasted amount into
  // a different number.
  if(raw===null&&!/Paste|Drop|Replacement/i.test(event.inputType||'')&&
     /^[+-]?[\d.]+$/.test(previous)&&/\d/.test(previous)){
    raw=rrRupiahRawText(previous.replace(/\./g,''));
  }
  if(raw!==null){
    const formatted=rrRupiahGroup(raw);
    if(formatted!==previous){
      const leftDigits=(previous.slice(0,position).match(/\d/g)||[]).length;
      field.value=formatted;
      if(typeof field.setSelectionRange==='function'){
        let caret=0,seen=0;
        if(position===previous.length)caret=formatted.length;
        else{
          if(formatted.startsWith('-'))caret=1;
          while(caret<formatted.length&&seen<leftDigits){if(/\d/.test(formatted[caret]))seen++;caret++}
        }
        field.setSelectionRange(caret,caret);
      }
    }
  }
  rrRupiahValidate(field);
}
function rrRupiahInit(){
  // Run once during app startup. Capture phase formats before price previews.
  rrRupiahRefreshStored(document);
  document.addEventListener('input',e=>{
    if(e.target.matches?.(RR_RUPIAH_SELECTOR))rrRupiahFormatInput(e.target,e);
  },true);
  document.addEventListener('compositionend',e=>{
    if(e.target.matches?.(RR_RUPIAH_SELECTOR))rrRupiahFormatInput(e.target);
  },true);
  document.addEventListener('reset',e=>{
    // The browser applies default values after the reset event. Revalidate both
    // raw defaults and any formatted programmatic value set by the opener.
    setTimeout(()=>{
      for(const field of e.target.querySelectorAll(RR_RUPIAH_SELECTOR))rrRupiahFormatInput(field,{inputType:'insertFromPaste'});
    },0);
  },true);
}
