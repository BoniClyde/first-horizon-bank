(async function(){
  const $=id=>document.getElementById(id);
  let pending, draft, accountOffset=null, historyOffset=null, search='';
  const status=text=>$('status').textContent=text;
  function row(values) { const tr=document.createElement('tr'); values.forEach(value=>{const td=document.createElement('td'); if(value instanceof Node) td.append(value); else td.textContent=value; tr.append(td);});return tr; }
  function review(item) {
    $('fund-fields').disabled=true; $('fund-review').hidden=false;
    $('fund-summary').textContent='Recipient: '+item.body.recipientAccount+'\nAmount: '+Bank.money(Bank.amount(item.body.amount, Number.MAX_SAFE_INTEGER))+'\nMemo: '+(item.body.memo || 'None');
    $('fund-edit').disabled=!!pending.get();
  }
  async function accounts(offset=0){
    const data=await Bank.api('/admin/accounts?q='+encodeURIComponent(search)+'&offset='+offset);
    if(offset===0) $('accounts').replaceChildren();
    for(const a of data.accounts){
      const name=document.createElement('div'); name.textContent=a.name;
      const email=document.createElement('small'); email.textContent=a.email;name.append(email);
      const button=document.createElement('button');button.textContent='Fund';button.disabled=a.status!=='active';
      button.onclick=()=>{ if(pending.get() || !$('fund-review').hidden){ $('fund-status').textContent='Finish the current funding request first.';return;} $('recipient').value=a.number;$('amount').focus(); };
      $('accounts').append(row([name,a.number,Bank.money(a.balance_cents),a.status,button]));
    }
    if(!data.accounts.length && offset===0) $('accounts').append(row(['No matching accounts.','','','','']));
    accountOffset=data.nextOffset;$('accounts-more').hidden=accountOffset===null;
  }
  async function history(offset=0){
    const data=await Bank.api('/admin/funding-history?offset='+offset);
    if(offset===0) $('history').replaceChildren();
    data.funding.forEach(f=>$('history').append(row([new Date(f.created_at).toLocaleString(),f.recipient_name+'\n'+f.recipient_account,Bank.money(f.amount_cents),f.administrator,(f.memo || '')+'\n'+f.id])));
    if(!data.funding.length && offset===0) $('history').append(row(['No funding recorded.','','','','']));
    historyOffset=data.nextOffset;$('history-more').hidden=historyOffset===null;
  }
  async function action(button,work){button.disabled=true;try{await work();}catch(e){status(e.message);}finally{button.disabled=false;}}
  $('logout').onclick=async()=>{try{await Bank.api('/auth/logout',{method:'POST'});location.href='/login';}catch(e){status(e.message);}};
  try {
    const {user}=await Bank.api('/auth/me');
    if(user.role!=='admin'){status('Administrator access is required. Your customer account cannot access these tools.');return;}
    pending=Bank.pending(user.id,'funding');$('admin-main').hidden=false;status('Signed in as '+user.name);
    await Promise.all([accounts(),history()]);
    if(pending.get()){ review(pending.get());$('fund-status').textContent='A previous grant needs confirmation. Retry safely using the same request.'; }
    $('search-form').onsubmit=e=>{e.preventDefault();search=$('query').value.trim();action(e.submitter,()=>accounts());};
    $('accounts-more').onclick=e=>action(e.currentTarget,()=>accounts(accountOffset));
    $('history-more').onclick=e=>action(e.currentTarget,()=>history(historyOffset));
    $('history-refresh').onclick=e=>action(e.currentTarget,()=>history());
    $('fund-form').onsubmit=e=>{
      e.preventDefault();$('fund-status').textContent='';
      try {
        Bank.amount($('amount').value.trim(), Number.MAX_SAFE_INTEGER);
        draft={recipientAccount:$('recipient').value.trim().toUpperCase(),amount:$('amount').value.trim(),memo:$('memo').value.trim()};
        if(!/^FHB\d{7}$/.test(draft.recipientAccount)) throw Error('Enter a valid account number (FHB followed by 7 digits).');
        review({body:draft});
      }catch(error){$('fund-status').textContent=error.message;}
    };
    $('fund-edit').onclick=()=>{if(!pending.get()){$('fund-review').hidden=true;$('fund-fields').disabled=false;}};
    $('fund-confirm').onclick=async()=>{
      const button=$('fund-confirm');button.disabled=true;$('fund-edit').disabled=true;
      try {
        const item=pending.get() || pending.create(draft);
        const result=await Bank.api('/admin/demo-funding',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':item.key},body:JSON.stringify(item.body)});
        pending.clear();$('fund-review').hidden=true;$('fund-fields').disabled=false;$('fund-form').reset();
        $('fund-status').textContent='Funding completed. Reference: '+result.transferId;
        try{await Promise.all([accounts(),history()]);}catch(e){status('Funding succeeded. Refresh to load the latest balances and history.');}
      } catch(error){
        if(error.status && error.status<500 && ![401,403,408,409,429].includes(error.status)){
          pending.clear();$('fund-review').hidden=true;$('fund-fields').disabled=false;
          $('fund-status').textContent=error.message;
        }else{$('fund-status').textContent='Result not confirmed. Retry this same grant safely. '+error.message;}
      }finally{button.disabled=false;}
    };
  } catch(error){if(error.status===401) location.href='/login';else status('Unable to load administration: '+error.message);}
})();