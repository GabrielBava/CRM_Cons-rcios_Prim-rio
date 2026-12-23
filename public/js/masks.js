// Máscaras e validações dos campos digitados pelo cliente (ficha cadastral, indicações): CPF, CNPJ, telefone, RG,
// agência e conta. A validação final continua no servidor; aqui o cliente vê o erro antes de enviar.
export const onlyDigits = (v) => String(v || '').replace(/\D/g, '');

export function maskCPF(v) {
  const d = onlyDigits(v).slice(0, 11);
  return d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2');
}
export function maskCNPJ(v) {
  const d = onlyDigits(v).slice(0, 14);
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d{1,2})$/, '$1-$2');
}
export function maskPhone(v) {
  const d = onlyDigits(v).replace(/^55(?=\d{10,11}$)/, '').slice(0, 11);
  if (d.length <= 2) return d ? `(${d}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}
/** Agência: 3 a 5 números e, se houver, o dígito (1234-5). */
export function maskAgency(v) {
  const t = String(v || '').toUpperCase().replace(/[^\dX]/g, '').slice(0, 6);
  return t.length > 4 ? `${t.slice(0, t.length - 1)}-${t.slice(-1)}` : t;
}
/** Conta: números com o dígito separado por hífen (12345-6). */
export function maskAccount(v) {
  const t = String(v || '').toUpperCase().replace(/[^\dX]/g, '').slice(0, 14);
  return t.length > 1 ? `${t.slice(0, -1)}-${t.slice(-1)}` : t;
}

export function validCPF(v) {
  const d = onlyDigits(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const calc = (n) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}
export function validCNPJ(v) {
  const d = onlyDigits(v);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (n) => {
    const w = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = w.reduce((t, x, i) => t + x * Number(d[i]), 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}
export const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim());
export const validPhone = (v) => [10, 11].includes(onlyDigits(v).replace(/^55(?=\d{10,11}$)/, '').length);

/**
 * Liga máscaras e conferência aos campos do formulário pelo nome. Cada regra devolve a mensagem de erro (ou vazio).
 * O erro aparece embaixo do campo ao sair dele e some assim que o valor fica certo.
 */
export function bindMasks(form, { kind = 'PF' } = {}) {
  const rules = {
    doc: { mask: kind === 'PJ' ? maskCNPJ : maskCPF, check: (v) => (v && !(kind === 'PJ' ? validCNPJ(v) : validCPF(v)) ? `${kind === 'PJ' ? 'CNPJ' : 'CPF'} inválido: confira os números.` : '') },
    spouse_doc: { mask: maskCPF, check: (v) => (v && !validCPF(v) ? 'CPF do cônjuge inválido.' : '') },
    phone1: { mask: maskPhone, check: (v) => (v && !validPhone(v) ? 'Telefone com DDD: (11) 98765-4321.' : '') },
    whatsapp: { mask: maskPhone, check: (v) => (v && !validPhone(v) ? 'WhatsApp com DDD: (11) 98765-4321.' : '') },
    email: { mask: (v) => v.trim(), check: (v) => (v && !validEmail(v) ? 'E-mail inválido.' : '') },
    rg: { mask: (v) => v.toUpperCase().replace(/[^\dA-Z.-]/g, '').slice(0, 14) },
    rg_issuer: { mask: (v) => v.toUpperCase().slice(0, 20) },
    state: { mask: (v) => v.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) },
    bank_agency: { mask: maskAgency, check: (v) => (v && !/^\d{3,5}(-?[\dX])?$/.test(v) ? 'Agência: de 3 a 5 números (e o dígito, se houver).' : '') },
    bank_account: { mask: maskAccount, check: (v) => (v && !/^\d{1,13}-[\dX]$/.test(v) ? 'Conta: número com o dígito (ex.: 12345-6).' : '') },
  };
  const show = (el, msg) => {
    const box = el.closest('.field');
    if (!box) return;
    let s = box.querySelector('.field-error');
    if (!s && msg) {
      s = document.createElement('small');
      s.className = 'field-error';
      box.appendChild(s);
    }
    if (s) s.textContent = msg || '';
    box.classList.toggle('invalid', !!msg);
  };
  const check = (el) => {
    const r = rules[el.name];
    if (!r?.check) return '';
    const msg = r.check(el.value);
    show(el, msg);
    return msg;
  };
  for (const [name, r] of Object.entries(rules)) {
    const el = form.elements[name];
    if (!el || el.tagName === 'SELECT') continue;
    if (el.value) el.value = r.mask(el.value);
    el.addEventListener('input', () => {
      const pos = el.value.length;
      el.value = r.mask(el.value);
      if (document.activeElement === el && pos === el.value.length) el.setSelectionRange?.(pos, pos);
      if (el.closest('.field')?.classList.contains('invalid')) check(el);
    });
    el.addEventListener('blur', () => check(el));
  }
  /** Confere todos os campos com regra; devolve o primeiro campo com erro. */
  return () => Object.keys(rules).map((n) => form.elements[n]).filter((el) => el && el.tagName !== 'SELECT' && check(el))[0] || null;
}
