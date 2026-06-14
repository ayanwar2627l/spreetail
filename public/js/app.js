/* ──────────────────────────────────────────────────────────────────────────
   app.js — Spreetail dashboard logic
   All API calls use fetch(). State is kept in simple JS variables.
   ────────────────────────────────────────────────────────────────────────── */

// ─── App State ───────────────────────────────────────────────────────────────
let currentUser   = null;  // {id, name, email}
let currentGroup  = null;  // currently selected group id
let currentTab    = 'overview';
let groupMembers  = [];    // members of the current group

// ─── Bootstrap ───────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  // Check if logged in
  const res = await fetch('/api/auth/me');
  if (!res.ok) {
    window.location.href = '/index.html';
    return;
  }
  const { user } = await res.json();
  currentUser = user;
  document.getElementById('user-name').textContent = user.name;

  // Set today as default date for date pickers
  const today = new Date().toISOString().slice(0, 10);
  document.getElementById('exp-date').value = today;
  document.getElementById('mem-joined').value = today;

  await loadGroups();
});

// ─── Logout ──────────────────────────────────────────────────────────────────
async function logout() {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/index.html';
}

// ─── Tab Switching ────────────────────────────────────────────────────────────
function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden'));
  document.querySelectorAll('.tab').forEach(el => el.classList.remove('active'));
  document.getElementById('tab-' + tab).classList.remove('hidden');
  document.getElementById('nav-' + tab).classList.add('active');

  if (!currentGroup) return;

  if (tab === 'overview')     loadBalances();
  if (tab === 'expenses')     loadExpenses();
  if (tab === 'settlements')  loadSettlements();
  if (tab === 'members')      loadMembers();
}

// ─── Modal Helpers ────────────────────────────────────────────────────────────
function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
}
function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}
// Close modal on overlay click
document.addEventListener('click', (e) => {
  if (e.target.classList.contains('modal-overlay')) {
    e.target.classList.add('hidden');
  }
});

// ─── API Helper ───────────────────────────────────────────────────────────────
async function api(method, url, body) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

// ─── Format INR ──────────────────────────────────────────────────────────────
function fmt(n) {
  return '₹' + parseFloat(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ─── Groups ──────────────────────────────────────────────────────────────────
async function loadGroups() {
  const { ok, data } = await api('GET', '/api/groups');
  if (!ok) return;

  const sel = document.getElementById('group-select');
  sel.innerHTML = '<option value="">— Select a group —</option>';
  data.groups.forEach(g => {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.name;
    sel.appendChild(opt);
  });

  // Auto-select first group
  if (data.groups.length > 0) {
    sel.value = data.groups[0].id;
    onGroupChange();
  }
}

function onGroupChange() {
  const sel = document.getElementById('group-select');
  currentGroup = sel.value || null;
  if (currentGroup) switchTab(currentTab);
}

async function createGroup(e) {
  e.preventDefault();
  const name = document.getElementById('new-group-name').value.trim();
  const { ok, data } = await api('POST', '/api/groups', { name });
  if (ok) {
    closeModal('new-group-modal');
    document.getElementById('new-group-name').value = '';
    await loadGroups();
    // Select the new group
    document.getElementById('group-select').value = data.group.id;
    onGroupChange();
  } else {
    alert(data.error || 'Could not create group.');
  }
}

// ─── Overview / Balances ──────────────────────────────────────────────────────
async function loadBalances() {
  const { ok, data } = await api('GET', `/api/expenses/groups/${currentGroup}/balances`);
  if (!ok) return;

  // Balance cards
  const balEl = document.getElementById('balances-list');
  if (!data.balances || data.balances.length === 0) {
    balEl.innerHTML = '<p class="empty-state">No expenses yet in this group.</p>';
  } else {
    balEl.innerHTML = data.balances.map(b => {
      const cls = b.net_balance > 0.01 ? 'positive' : b.net_balance < -0.01 ? 'negative' : 'zero';
      const sign = b.net_balance > 0.01 ? '+' : '';
      return `<div class="balance-card">
        <div class="b-name">${esc(b.name)}</div>
        <div class="b-amount ${cls}">${sign}${fmt(b.net_balance)}</div>
      </div>`;
    }).join('');
  }

  // Transaction summary (Aisha's view)
  const txEl = document.getElementById('transactions-list');
  if (!data.transactions || data.transactions.length === 0) {
    txEl.innerHTML = '<p class="empty-state">All settled up! 🎉</p>';
  } else {
    txEl.innerHTML = data.transactions.map(t =>
      `<div class="txn-card">
        <strong>${esc(t.from)}</strong>
        <span class="arrow">→</span>
        <strong>${esc(t.to)}</strong>
        <span class="txn-amt">${fmt(t.amount)}</span>
      </div>`
    ).join('');
  }
}

// ─── Expenses ─────────────────────────────────────────────────────────────────
async function loadExpenses() {
  const { ok, data } = await api('GET', `/api/expenses/groups/${currentGroup}/expenses`);
  const wrap = document.getElementById('expenses-list');
  if (!ok || !data.expenses || data.expenses.length === 0) {
    wrap.innerHTML = '<p class="empty-state">No expenses found. Add one or import a CSV.</p>';
    return;
  }
  wrap.innerHTML = `<div class="expense-table-wrap"><table>
    <thead><tr>
      <th>Date</th><th>Description</th><th>Paid By</th>
      <th>Amount</th><th>Currency</th><th>Split</th>
    </tr></thead>
    <tbody>${data.expenses.map(e => `
      <tr onclick="showExpenseDetail(${e.id})">
        <td>${e.expense_date}</td>
        <td>${esc(e.description)}</td>
        <td>${esc(e.paid_by_name)}</td>
        <td>${fmt(e.amount_inr)}</td>
        <td><span class="badge">${esc(e.currency)}</span></td>
        <td><span class="badge">${esc(e.split_type)}</span></td>
      </tr>`).join('')}
    </tbody>
  </table></div>`;
}

async function showExpenseDetail(expenseId) {
  const { ok, data } = await api('GET', `/api/expenses/${expenseId}`);
  if (!ok) return;
  const e = data.expense;
  document.getElementById('detail-title').textContent = e.description;
  document.getElementById('detail-body').innerHTML = `
    <table style="width:100%;font-size:0.9rem;margin-bottom:1rem;border-collapse:collapse">
      <tr><td style="padding:0.3rem 0;color:#888">Paid by</td><td><strong>${esc(e.paid_by_name)}</strong></td></tr>
      <tr><td style="padding:0.3rem 0;color:#888">Date</td><td>${e.expense_date}</td></tr>
      <tr><td style="padding:0.3rem 0;color:#888">Amount</td><td>${fmt(e.amount_inr)} ${e.currency !== 'INR' ? `(${e.currency} ${e.amount})` : ''}</td></tr>
      <tr><td style="padding:0.3rem 0;color:#888">Split type</td><td>${e.split_type}</td></tr>
    </table>
    <strong style="font-size:0.85rem">Splits (Rohan's view):</strong>
    <table style="width:100%;margin-top:0.5rem;font-size:0.88rem;border-collapse:collapse">
      <thead><tr style="background:#f4f6fb">
        <th style="padding:0.4rem;text-align:left">Member</th>
        <th style="padding:0.4rem;text-align:right">Share</th>
      </tr></thead>
      <tbody>${(data.splits || []).map(s =>
        `<tr><td style="padding:0.4rem">${esc(s.name)}</td><td style="padding:0.4rem;text-align:right">${fmt(s.share_amount)}</td></tr>`
      ).join('')}</tbody>
    </table>`;

  const delBtn = document.getElementById('detail-delete-btn');
  delBtn.onclick = () => deleteExpense(expenseId);
  openModal('expense-detail-modal');
}

async function deleteExpense(id) {
  if (!confirm('Delete this expense?')) return;
  const { ok } = await api('DELETE', `/api/expenses/${id}`);
  if (ok) {
    closeModal('expense-detail-modal');
    await loadExpenses();
    await loadBalances();
  }
}

// Populate payer dropdown in add-expense modal
async function populatePayerDropdown() {
  const members = await getActiveMembers();
  const sel = document.getElementById('exp-payer');
  sel.innerHTML = members.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
}

async function addExpense(e) {
  e.preventDefault();
  const body = {
    paid_by:      document.getElementById('exp-payer').value,
    description:  document.getElementById('exp-desc').value,
    amount:       document.getElementById('exp-amount').value,
    currency:     document.getElementById('exp-currency').value,
    expense_date: document.getElementById('exp-date').value,
    split_type:   document.getElementById('exp-split').value,
  };
  const { ok, data } = await api('POST', `/api/expenses/groups/${currentGroup}/expenses`, body);
  const errEl = document.getElementById('exp-error');
  if (ok) {
    closeModal('add-expense-modal');
    e.target.reset();
    document.getElementById('exp-date').value = new Date().toISOString().slice(0, 10);
    await loadExpenses();
    await loadBalances();
  } else {
    errEl.textContent = data.error || 'Could not add expense.';
    errEl.classList.remove('hidden');
  }
}

// Open add-expense modal and populate members
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('add-expense-btn')?.addEventListener('click', () => {
    populatePayerDropdown();
    document.getElementById('exp-error').classList.add('hidden');
  });
});

// ─── Import CSV ───────────────────────────────────────────────────────────────
async function handleImport(e) {
  e.preventDefault();
  const file = document.getElementById('import-file').files[0];
  if (!file) return;
  if (!currentGroup) { alert('Select a group first.'); return; }

  const formData = new FormData();
  formData.append('file', file);

  const btn = document.getElementById('import-btn');
  btn.textContent = 'Importing…';
  btn.disabled = true;

  const res = await fetch(`/api/import/${currentGroup}`, { method: 'POST', body: formData });
  const data = await res.json();
  btn.textContent = 'Upload & Import';
  btn.disabled = false;

  if (!res.ok) {
    alert(data.error || 'Import failed.');
    return;
  }

  renderImportReport(data);
}

function renderImportReport(data) {
  const reportEl = document.getElementById('import-report');
  reportEl.classList.remove('hidden');

  // Summary stats
  document.getElementById('import-summary').innerHTML = `
    <div class="import-stat"><div class="stat-num">${data.rows_processed}</div><div class="stat-label">Rows Processed</div></div>
    <div class="import-stat"><div class="stat-num">${data.expenses_imported}</div><div class="stat-label">Imported</div></div>
    <div class="import-stat"><div class="stat-num">${data.anomalies_found}</div><div class="stat-label">Anomalies Found</div></div>
  `;

  // Anomaly table
  const anomWrap = document.getElementById('anomaly-table-wrap');
  if (!data.anomalies || data.anomalies.length === 0) {
    anomWrap.innerHTML = '<p class="empty-state">No anomalies detected. ✅</p>';
  } else {
    anomWrap.innerHTML = `<div class="anomaly-table"><table>
      <thead><tr><th>Row</th><th>Type</th><th>Raw Value</th><th>Action Taken</th><th>Approval?</th></tr></thead>
      <tbody>${data.anomalies.map(a => `
        <tr class="${a.requires_approval ? 'needs-approval' : ''}">
          <td>${a.row_number}</td>
          <td><span class="tag-anomaly">${esc(a.anomaly_type)}</span></td>
          <td style="max-width:160px;word-break:break-word">${esc(a.raw_value || '—')}</td>
          <td>${esc(a.action_taken)}</td>
          <td>${a.requires_approval ? '<span class="tag-approval">Needs Meera</span>' : '—'}</td>
        </tr>`).join('')}
      </tbody></table></div>`;
  }

  // Imported expenses
  const impWrap = document.getElementById('imported-expenses-wrap');
  if (!data.imported_expenses || data.imported_expenses.length === 0) {
    impWrap.innerHTML = '<p class="empty-state">No expenses imported.</p>';
  } else {
    impWrap.innerHTML = `<div class="expense-table-wrap"><table>
      <thead><tr><th>Date</th><th>Description</th><th>Amount (INR)</th></tr></thead>
      <tbody>${data.imported_expenses.map(e =>
        `<tr><td>${e.expense_date}</td><td>${esc(e.description)}</td><td>${fmt(e.amount_inr)}</td></tr>`
      ).join('')}</tbody>
    </table></div>`;
  }

  // Pending approvals (Meera)
  const pending = (data.anomalies || []).filter(a => a.requires_approval);
  const pendingSection = document.getElementById('pending-section');
  const pendingList = document.getElementById('pending-list');
  if (pending.length > 0) {
    pendingSection.classList.remove('hidden');
    pendingList.innerHTML = pending.map(a => `
      <div class="approval-row" id="approval-${a.id}">
        <span>Row ${a.row_number}: <strong>${esc(a.raw_value)}</strong> — ${esc(a.action_taken)}</span>
        <div class="approval-actions">
          <button class="btn-approve" onclick="approve(${a.id}, 'approved')">✓ Approve</button>
          <button class="btn-reject"  onclick="approve(${a.id}, 'rejected')">✗ Reject</button>
        </div>
      </div>`).join('');
  } else {
    pendingSection.classList.add('hidden');
  }
}

async function approve(anomalyId, action) {
  const { ok } = await api('POST', `/api/import/approve/${anomalyId}`, { action });
  if (ok) {
    const el = document.getElementById('approval-' + anomalyId);
    if (el) el.innerHTML = `<span>✅ ${action === 'approved' ? 'Approved' : 'Rejected'}</span>`;
  }
}

// ─── Settlements ──────────────────────────────────────────────────────────────
async function loadSettlements() {
  const { ok, data } = await api('GET', `/api/settlements/groups/${currentGroup}/settlements`);
  const el = document.getElementById('settlements-list');
  if (!ok || !data.settlements || data.settlements.length === 0) {
    el.innerHTML = '<p class="empty-state">No settlements recorded yet.</p>';
    return;
  }
  el.innerHTML = data.settlements.map(s => `
    <div class="settlement-item">
      <span>💸 <strong>${esc(s.paid_by_name)}</strong> paid <strong>${esc(s.paid_to_name)}</strong></span>
      <span style="margin-left:auto;color:#888;font-size:0.82rem">${s.settlement_date}</span>
      <span class="s-amt">${fmt(s.amount)}</span>
    </div>`).join('');
}

async function populateSettlementDropdowns() {
  const members = await getActiveMembers();
  const opts = members.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
  document.getElementById('set-payer').innerHTML = opts;
  document.getElementById('set-payee').innerHTML = opts;
}

async function addSettlement(e) {
  e.preventDefault();
  const body = {
    paid_by:         document.getElementById('set-payer').value,
    paid_to:         document.getElementById('set-payee').value,
    amount:          document.getElementById('set-amount').value,
    settlement_date: document.getElementById('set-date').value || undefined,
  };
  const { ok, data } = await api('POST', `/api/settlements/groups/${currentGroup}/settlements`, body);
  const errEl = document.getElementById('set-error');
  if (ok) {
    closeModal('add-settlement-modal');
    e.target.reset();
    await loadSettlements();
    await loadBalances();
  } else {
    errEl.textContent = data.error || 'Could not record settlement.';
    errEl.classList.remove('hidden');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('add-settlement-btn')?.addEventListener('click', () => {
    populateSettlementDropdowns();
    document.getElementById('set-error').classList.add('hidden');
    document.getElementById('set-date').value = new Date().toISOString().slice(0, 10);
  });
});

// ─── Members ──────────────────────────────────────────────────────────────────
async function getActiveMembers() {
  if (!currentGroup) return [];
  const { ok, data } = await api('GET', `/api/groups/${currentGroup}/members`);
  if (!ok) return [];
  groupMembers = data.members;
  return data.members.filter(m => !m.left_at);
}

async function loadMembers() {
  const { ok, data } = await api('GET', `/api/groups/${currentGroup}/members`);
  const el = document.getElementById('members-list');
  if (!ok || !data.members || data.members.length === 0) {
    el.innerHTML = '<p class="empty-state">No members yet.</p>';
    return;
  }
  el.innerHTML = data.members.map(m => {
    const initials = m.name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
    const isActive = !m.left_at;
    const dates = `Joined: ${m.joined_at}` + (m.left_at ? ` · Left: ${m.left_at}` : '');
    return `<div class="member-item">
      <div class="member-avatar">${initials}</div>
      <div class="member-info">
        <div class="m-name">${esc(m.name)}</div>
        <div class="m-dates">${dates}</div>
      </div>
      <span class="badge ${isActive ? 'active' : 'left'}">${isActive ? 'Active' : 'Left'}</span>
      ${isActive ? `<div class="m-actions"><button class="btn-ghost" style="font-size:0.8rem" onclick="removeMember(${m.id})">Remove</button></div>` : ''}
    </div>`;
  }).join('');
}

async function removeMember(userId) {
  if (!confirm('Remove this member from the group?')) return;
  const { ok, data } = await api('DELETE', `/api/groups/${currentGroup}/members/${userId}`);
  if (ok) {
    await loadMembers();
    await loadBalances();
  } else {
    alert(data.error || 'Could not remove member.');
  }
}

async function populateAllUsersDropdown() {
  const { ok, data } = await api('GET', `/api/groups/${currentGroup}/all-users`);
  if (!ok) return;
  document.getElementById('mem-user').innerHTML =
    data.users.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('');
}

async function addMember(e) {
  e.preventDefault();
  const body = {
    user_id:   document.getElementById('mem-user').value,
    joined_at: document.getElementById('mem-joined').value,
  };
  const { ok, data } = await api('POST', `/api/groups/${currentGroup}/members`, body);
  const errEl = document.getElementById('mem-error');
  if (ok) {
    closeModal('add-member-modal');
    await loadMembers();
    await loadBalances();
  } else {
    errEl.textContent = data.error || 'Could not add member.';
    errEl.classList.remove('hidden');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('add-member-btn')?.addEventListener('click', () => {
    populateAllUsersDropdown();
    document.getElementById('mem-error').classList.add('hidden');
  });
});

// ─── Escape HTML (prevent XSS) ────────────────────────────────────────────────
function esc(str) {
  if (!str && str !== 0) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
