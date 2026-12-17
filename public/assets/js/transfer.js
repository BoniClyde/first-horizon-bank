(async function(){
  const $ = id => document.getElementById(id);
  let accounts, pending;
  const message = text => { $('transfer-feedback').textContent=text; };
  const show = step => [1,2,3].forEach(n => $('transfer-step-'+n).style.display=n===step?'block':'none');
  const details = (id, rows) => { $(id).replaceChildren(...rows.map(([label,value]) => {
    const row=document.createElement('div'); row.className='fhb-confirm-row';
    const a=document.createElement('span'), b=document.createElement('span');
    a.textContent=label; b.textContent=value; row.append(a,b); return row;
  })); };
  function review(item) {
    details('transfer-confirm-details',[
      ['From',accounts.find(a=>a.id===item.body.sourceAccountId)?.number || item.body.sourceAccountId],
      ['To',item.body.recipientAccount],['Memo',item.body.memo || 'None'],['Amount',Bank.money(Bank.amount(item.body.amount))]
    ]);
    $('t-back-btn').disabled=!!pending.get(); show(2);
  }
  let draft;
  try {
    const {user}=await Bank.api('/auth/me');
    accounts=(await Bank.api('/accounts')).accounts;
    pending=Bank.pending(user.id,'transfer');
    $('t-from').replaceChildren(...accounts.map(a=>new Option(a.number+' - '+Bank.money(a.balance_cents),a.id)));
    const balance=()=>{ const a=accounts.find(a=>a.id===$('t-from').value); $('transfer-balance').textContent='Available: '+Bank.money(a?.balance_cents || 0); };
    $('t-from').onchange=balance; balance();
    $('transfer-loading').style.display='none'; $('transfer-main').style.display='block';
    if(pending.get()) { review(pending.get()); message('A previous transfer needs confirmation. Retry safely with the same details.'); }
    $('transfer-form').onsubmit=async event=>{
      event.preventDefault(); message('');
      const btn=$('t-submit-btn'); btn.disabled=true;
      try {
        const amount=$('t-amount').value.trim(); const cents=Bank.amount(amount);
        const source=accounts.find(a=>a.id===$('t-from').value);
        if(!source || cents>source.balance_cents) throw Error('Insufficient simulated funds.');
        const recipientAccount=$('t-to').value.trim().toUpperCase();
        if(recipientAccount===source.number) throw Error('Choose a different account.');
        const {recipient}=await Bank.api('/recipients/lookup?account='+encodeURIComponent(recipientAccount));
        $('t-recipient-name').textContent=recipient.name;
        draft={sourceAccountId:source.id,recipientAccount,amount,memo:$('t-memo').value.trim()};
        review({body:draft});
      } catch(error) { message(error.message); } finally { btn.disabled=false; }
    };
    $('t-back-btn').onclick=()=>{ if(!pending.get()) show(1); };
    $('t-confirm-btn').onclick=async()=>{
      const btn=$('t-confirm-btn'); btn.disabled=true; $('t-back-btn').disabled=true; btn.textContent='Sending...'; message('');
      try {
        const item=pending.get() || pending.create(draft);
        const result=await Bank.api('/transfers',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':item.key},body:JSON.stringify(item.body)});
        pending.clear();
        details('transfer-result-details',[['Transfer ID',result.transferId],['Amount',Bank.money(Bank.amount(item.body.amount))],['Status','Completed']]); show(3);
      } catch(error) {
        if(error.status && error.status<500 && ![401,403,408,409,429].includes(error.status)) {
          pending.clear(); $('t-back-btn').disabled=false; show(1); message(error.message);
        } else { message('The result is not confirmed. Retry this same transfer safely. '+error.message); }
      } finally { btn.disabled=false; btn.textContent='Confirm & Send'; }
    };
  } catch(error) {
    if(error.status===401) location.href='/login';
    else { $('transfer-loading').textContent='Unable to load: '+error.message; }
  }
})();