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
  amount(value, maxCents = 10000000) {
    if (typeof value !== 'string' || value.length > 32 || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value)) throw new Error('Enter an amount with at most two decimal places.');
    const [whole, fraction=''] = value.split('.');
    const exact = BigInt(whole)*100n + BigInt(fraction.padEnd(2,'0'));
    if (exact < 1n) throw new Error('Enter an amount of at least 0.01.');
    if (exact > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Amount exceeds the supported currency range.');
    if (exact > BigInt(maxCents)) throw new Error('Maximum amount is ' + this.money(maxCents) + '.');
    return Number(exact);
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