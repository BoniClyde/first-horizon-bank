window.Bank = {
  async api(path, options = {}) {
    const response = await fetch('/api' + path, {credentials:'same-origin', ...options});
    let data;
    try { data = await response.json(); } catch { throw new Error('Unable to confirm the result. Retry this same request.'); }
    if (!response.ok) {
      const error = new Error(data.error?.message || 'Request failed.');
      error.status = response.status;
      throw error;
    }
    return data;
  },
  escape(value) { const node = document.createElement('span'); node.textContent = String(value ?? ''); return node.innerHTML; },
  money(cents) { return new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100); },
  amount(value) {
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value)) throw new Error('Enter an amount with at most two decimal places.');
    const [whole, fraction=''] = value.split('.');
    const cents = Number(whole)*100 + Number(fraction.padEnd(2,'0'));
    if (!Number.isSafeInteger(cents) || cents<1 || cents>10000000) throw new Error('Enter an amount between 0.01 and 100000.00.');
    return cents;
  },
  pending(userId, kind) {
    const storageKey = 'school-bank:' + userId + ':' + kind;
    return {
      get() { return JSON.parse(sessionStorage.getItem(storageKey) || 'null'); },
      create(body) {
        const existing = this.get();
        if (existing) return existing;
        const pending = {key:crypto.randomUUID(), body};
        sessionStorage.setItem(storageKey, JSON.stringify(pending));
        return pending;
      },
      clear() { sessionStorage.removeItem(storageKey); }
    };
  }
};