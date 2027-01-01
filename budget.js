'use strict';

const groups = [["Income", [["Salary Gross 15th"], ["Salary Gross Month-End"], ["Loans"], ["Other"], ["Reimbursive Expenses"]]], ["Deductions", [["Tax"]]], ["Housing", [["Rent"], ["Electricity"]]], ["Day-to-Day", [["Cash Withdrawal"], ["Online Shopping"], ["Store Accounts", [["PayJustNow"], ["Stitch"]]], ["Subscriptions", [["Google"], ["iCloud"], ["Apple Music"], ["Disney+"], ["ChatGPT"]]], ["Groceries"], ["Take aways"], ["Expenses Other"]]], ["Communication", [["Vodacom"], ["MTN"], ["ISP - Afrihost"]]], ["Insurance", [["Omart"], ["Outsurance"], ["Medical"], ["Medical - Extra"], ["Vitality"]]], ["Transport", [["eCharging"], ["Parking"], ["Maintenance"]]], ["Personal", [["Rent"], ["Family support"], ["Pet food"], ["Pet care"], ["Haircut"]]], ["Bank Fees", [["Monthly Account Fees"], ["Transaction Fees"], ["Finance Charges"], ["Other"]]], ["Savings", [["Pocket Transfers"]]]];

function makeRows(entries, parents = []) {
  return entries.map(([name, value]) => {
    const path = [...parents, name];
    return Array.isArray(value)
      ? {name, id: path.join(' / '), income: path[0] === 'Income', children: makeRows(value, path)}
      : {name, id: path.join(' / '), initial: Math.round((value || 0) * 100), income: path[0] === 'Income'};
  });
}
const defaultRows = makeRows(groups);

function treeItems(list, parents = []) {
  return list.flatMap(row => {
    const path = [...parents, row.name];
    const item = {...row, depth: parents.length, path: path.join(' / ')};
    return [item, ...treeItems(row.children ?? [], path)];
  });
}

let rows;
let categoryById;
let categoryOptions;

function loadCategories() {
  rows = data.rows ?? defaultRows;
  if (!rows.some(row => row.name === 'Savings')) {
    rows = [...rows, structuredClone(defaultRows.find(row => row.name === 'Savings'))];
    data = {...data, rows};
  }
  categoryById = new Map(treeItems(rows).filter(row => row.depth > 0).map(row => [row.id, row]));
  categoryOptions = '<option value="">Choose a category</option>' + [...categoryById.values()].map(row =>
    `<option value="${escape(row.id)}">${escape(row.path)}</option>`).join('');
}

const $ = selector => document.querySelector(selector);
const month = $('#month');
const entry = $('#entry');
const form = $('#entry-form');
const importer = $('#importer');
const defaultOpeningReserve = 3000;
const disposableIncomeLabel = 'Disposable income';
const storageKey = 'monthly-budget.v1';
const number = new Intl.NumberFormat('en-ZA', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const amount = cents => number.format(cents / 100);
const rand = cents => `R ${amount(cents)}`;
const colour = cents => cents <= 0 ? 'nonpositive' : 'positive';
const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const today = new Date();
const currentDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

let data = {budgets: {}, entries: []};
let storageAvailable = true;
try {
  const saved = localStorage.getItem(storageKey);
  if (saved) data = JSON.parse(saved);
} catch {
  storageAvailable = false;
  $('#status').textContent = 'Saved data is unavailable. Changes cannot be saved in this browser session.';
}
month.value = budgetPeriod(currentDate);
loadCategories();
let editing = null;
let preview = [];

async function save(next, message = '', renderOptions) {
  try {
    if (cloud) {
      next = {...next, rows: next.rows ?? rows};
      await cloud.save(next);
    }
    else {
      if (!storageAvailable) throw new Error('Browser storage is unavailable.');
      localStorage.setItem(storageKey, JSON.stringify(next));
    }
    data = next;
    loadCategories();
    $('#status').textContent = message;
    render(renderOptions);
    return true;
  } catch (error) {
    $('#status').textContent = error.message || 'The change could not be saved.';
    return false;
  }
}

function totals(row, budgets, actuals) {
  if (!row) return [0, 0];
  if (!row.children) return [budgets[row.id] ?? row.initial, actuals.get(row.id) ?? 0];
  return row.children.reduce(([budget, actual], child) => {
    const [childBudget, childActual] = totals(child, budgets, actuals);
    return [budget + childBudget, actual + childActual];
  }, [0, actuals.get(row.id) ?? 0]);
}

function budgetInput(id, cents) {
  return `<input class="budget-amount" type="number" step="0.01" min="0" required aria-label="Budget for ${escape(categoryById.get(id).path)}" data-budget="${escape(id)}" value="${(cents / 100).toFixed(2)}">`;
}

function actualInput(id, cents) {
  return `<input class="budget-amount" type="number" step="0.01" required aria-label="Actual for ${escape(categoryById.get(id).path)}" data-actual="${escape(id)}" value="${(cents / 100).toFixed(2)}">`;
}

function budgetsFor(period) {
  return Object.assign({}, ...Object.keys(data.budgets).sort()
    .filter(key => key <= period).map(key => data.budgets[key]));
}

$('#cash-reserve').addEventListener('click', async () => {
  const value = prompt('Minimum balance reserved in the account (R)', ((data.reservedOpeningBalance ?? defaultOpeningReserve) / 100).toFixed(2));
  if (value === null) return;
  const cents = toCents(value);
  if (!Number.isSafeInteger(cents) || cents < 0) {
    $('#status').textContent = 'Enter a valid reserve amount of zero or more.';
    return;
  }
  await save({...data, reservedOpeningBalance: cents}, 'Cash reserve saved.');
});

function budgetPeriod(date) {
  const value = new Date(date + 'T12:00:00Z');
  if (value.getUTCDate() < 10) value.setUTCMonth(value.getUTCMonth() - 1);
  return value.toISOString().slice(0, 7);
}

function periodBounds(period) {
  const end = new Date(period + '-09T12:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1);
  return {from: period + '-10', to: end.toISOString().slice(0, 10)};
}

function render({preserveInputs = false} = {}) {
  const period = month.value;
  const fromInput = $('#transactions-from').value.trim();
  const toInput = $('#transactions-to').value.trim();
  const from = rangeDate(fromInput);
  const to = rangeDate(toInput);
  const range = validDate(from) && validDate(to) && from <= to;
  const bounds = periodBounds(period);
  const firstDay = range ? from : bounds.from;
  const budgets = range ? budgetsForRange(from, to) : budgetsFor(period);
  const reservedOpeningBalance = data.reservedOpeningBalance ?? defaultOpeningReserve;
  const entries = data.entries.filter(({date}) => range
    ? date >= from && date <= to
    : date >= bounds.from && date <= bounds.to);
  const actuals = new Map();
  for (const {category, cents} of entries) actuals.set(category, (actuals.get(category) ?? 0) + cents);
  const dateLabel = new Intl.DateTimeFormat('en-ZA', {day: 'numeric', month: 'long', year: 'numeric'});
  $('#period').textContent = range
    ? dateLabel.formatRange(new Date(from + 'T12:00:00'), new Date(to + 'T12:00:00'))
    : dateLabel.formatRange(new Date(bounds.from + 'T12:00:00'), new Date(bounds.to + 'T12:00:00'));
  $('#transactions-filter-status').textContent = range
    ? 'Budgets include each month in the range. Use budget month to edit individual lines.'
    : from && to ? 'From must be on or before To. Showing the budget month.'
    : (fromInput && !from) || (toInput && !to) ? 'Enter valid dates as DD/MM/YYYY. Showing the budget month.'
    : from || to ? 'Choose both dates to view the range. Showing the budget month.'
    : '';

  function line(label, budget, actual, kind, budgetCell = amount(budget), actualCell = amount(actual), higherIsBetter = false) {
    const variance = actual - budget;
    return `<tr class="${kind}"><th scope="row">${escape(label)}</th><td>${budgetCell}</td><td>${actualCell}</td><td class="${colour(higherIsBetter ? -variance : variance)}">${amount(variance)}</td></tr>`;
  }
  const spacer = (size = '') => `<tr class="spacer ${size}" aria-hidden="true"><td colspan="4"></td></tr>`;
  function categoryLines(row, depth = 0, higherIsBetter = row.id === 'Income') {
    const [budget, actual] = totals(row, budgets, actuals);
    const level = `depth-${depth}`;
    if (!row.children) return line(row.name, budget, actual, level,
      range ? amount(budget) : budgetInput(row.id, budget),
      range ? amount(actual) : actualInput(row.id, actual), higherIsBetter);
    const heading = line(row.name, budget, actual, `group ${level}`,
      amount(budget), amount(actual), higherIsBetter);
    return row.children.length
      ? heading + (depth === 0 ? spacer() : '') + row.children.map(child => categoryLines(child, depth + 1, higherIsBetter)).join('')
      : heading;
  }
  const savingsRow = rows.find(row => row.name === 'Savings');
  const budgetRows = rows.filter(row => row !== savingsRow);
  const [[incomeBudget, incomeActual], [deductionBudget, deductionActual], ...expenses] =
    budgetRows.map(row => totals(row, budgets, actuals));
  const netBudget = incomeBudget - deductionBudget;
  const netActual = incomeActual - deductionActual;
  const [, savingsActual] = totals(savingsRow, budgets, actuals);
  const [balanceBudget, cashBeforeSavings] = expenses.reduce(([budget, actual], [spendBudget, spendActual]) =>
    [budget - spendBudget, actual - spendActual], [netBudget, netActual]);
  const openingCash = data.entries.reduce((total, entry) => {
    const category = categoryById.get(entry.category);
    if (!category || entry.date >= firstDay) return total;
    return total + (category.income ? entry.cents : -entry.cents);
  }, 0);
  const balanceActual = openingCash + cashBeforeSavings - savingsActual;
  const budgetMarkup = budgetRows.slice(0, 2).map(row => categoryLines(row)).join(spacer('section-gap'))
    + spacer('section-gap') + line(disposableIncomeLabel, netBudget, netActual, 'subtotal', undefined, undefined, true)
    + spacer('section-gap') + budgetRows.slice(2).map(row => categoryLines(row)).join(spacer('section-gap'))
    + spacer('section-gap') + line('Remaining cash', balanceBudget, balanceActual, 'subtotal', undefined, undefined, true);
  const body = $('#budget');
  if (preserveInputs) {
    const updated = document.createElement('tbody');
    updated.innerHTML = budgetMarkup;
    for (const [index, row] of Array.from(body.rows).entries()) {
      if (row.classList.contains('spacer')) continue;
      const replacement = updated.rows[index];
      for (const column of [1, 2, 3]) {
        const cell = row.cells[column];
        const newCell = replacement.cells[column];
        const input = cell.querySelector('input');
        if (input) input.value = newCell.querySelector('input').value;
        else cell.textContent = newCell.textContent;
      }
      row.cells[3].className = replacement.cells[3].className;
    }
  } else body.innerHTML = budgetMarkup;
  const metrics = [
    ['Budget Amount', balanceBudget],
    [disposableIncomeLabel, netBudget, 'Actual', netActual],
    ['Expenses', netActual - cashBeforeSavings, 'Budget', netBudget - balanceBudget],
    ['Available cash', balanceActual - reservedOpeningBalance, 'Budget', balanceBudget],
    ['Savings', savingsActual]
  ];
  $('#summary').innerHTML = metrics.map(([label, value, comparisonLabel, comparisonValue]) => {
    const comparison = comparisonLabel ? `<small>${comparisonLabel} ${rand(comparisonValue)}</small>` : '';
    const cashDetails = label === 'Available cash'
      ? `<small class="cash-detail">Reserved opening balance ${rand(reservedOpeningBalance)}</small>`
      : '';
    return `<div class="metric"><p>${label}</p><strong>${rand(value)}</strong>${comparison}${cashDetails}</div>`;
  }).join('');
  renderTransactions(entries);
}

function budgetsForRange(from, to) {
  const start = new Date(budgetPeriod(from) + '-01T12:00:00Z');
  const end = new Date(budgetPeriod(to) + '-01T12:00:00Z');
  const lines = [...categoryById.values()].filter(row => !row.children);
  const combined = {};
  for (; start <= end; start.setUTCMonth(start.getUTCMonth() + 1)) {
    const monthBudgets = budgetsFor(start.toISOString().slice(0, 7));
    for (const row of lines) {
      combined[row.id] = (combined[row.id] ?? 0) + (monthBudgets[row.id] ?? row.initial);
    }
  }
  return combined;
}

function renderTransactions(entries) {
  $('#transactions').innerHTML = entries.length
    ? '<table><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Amount (R)</th><th>Action</th></tr></thead><tbody>'
      + entries.sort((first, second) => second.date.localeCompare(first.date)).map(transaction =>
        `<tr><td>${escape(transaction.date)}</td><td>${escape(transaction.description)}</td><td>${escape(categoryById.get(transaction.category)?.path ?? transaction.category)}</td><td>${amount(transaction.cents)}</td><td><button type="button" data-edit="${escape(transaction.id)}">Edit</button> <button type="button" data-remove="${escape(transaction.id)}">Delete</button></td></tr>`).join('')
      + '</tbody></table>'
    : '<p class="empty">No transactions in this view.</p>';
}

function rangeDate(value) {
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const iso = parts ? `${parts[3]}-${parts[2].padStart(2, '0')}-${parts[1].padStart(2, '0')}` : value;
  return validDate(iso) ? iso : '';
}

$('#budget-date-range').addEventListener('submit', event => {
  event.preventDefault();
  render();
});
$('#transactions-from').addEventListener('change', () => render());
$('#transactions-to').addEventListener('change', () => render());
$('#transactions-reset').addEventListener('click', () => {
  $('#transactions-from').value = '';
  $('#transactions-to').value = '';
  render();
});

function toCents(value) {
  const match = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return NaN;
  const [, sign, whole, fraction = ''] = match;
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents <= 99999999999 ? (sign === '-' ? -cents : cents) : NaN;
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === value;
}

month.addEventListener('change', () => {
  if (!/^\d{4}-\d{2}$/.test(month.value)) month.value = budgetPeriod(currentDate);
  render();
});

async function saveActual(input) {
  const category = input.dataset.actual;
  const period = month.value;
  const definition = categoryById.get(category);
  const eligible = new Set(treeItems([definition]).map(row => row.id));
  const actual = data.entries.reduce((total, transaction) => {
    return budgetPeriod(transaction.date) === period && eligible.has(transaction.category)
      ? total + transaction.cents : total;
  }, 0);
  const requested = toCents(input.value);
  if (!input.validity.valid || !Number.isSafeInteger(requested)) {
    input.value = (actual / 100).toFixed(2);
    $('#status').textContent = 'Enter a valid rand amount with up to two decimal places.';
    return;
  }
  const adjustment = data.entries.find(transaction =>
    transaction.adjustment && transaction.category === category && budgetPeriod(transaction.date) === period);
  const cents = requested - actual + (adjustment?.cents ?? 0);
  const entries = data.entries.filter(transaction => transaction !== adjustment);
  if (cents) entries.push({
    id: adjustment?.id ?? crypto.randomUUID(),
    date: adjustment?.date ?? (budgetPeriod(currentDate) === period ? currentDate : period + '-10'),
    description: 'Manual adjustment',
    category,
    cents,
    adjustment: true
  });
  if (!await save({...data, entries}, 'Actual saved.', {preserveInputs: true})) render({preserveInputs: true});
}

$('#budget').addEventListener('change', async event => {
  const input = event.target;
  if (input.dataset.actual) {
    await saveActual(input);
    return;
  }
  const id = input.dataset.budget;
  if (!id) return;
  const cents = toCents(input.value);
  if (!input.validity.valid || !Number.isSafeInteger(cents)) {
    input.value = ((budgetsFor(month.value)[id] ?? categoryById.get(id).initial) / 100).toFixed(2);
    $('#status').textContent = 'Enter a budget from R 0.00 to R 999 999 999.99 with up to two decimal places.';
    return;
  }
  const period = month.value;
  if (!await save({...data, budgets: {...data.budgets, [period]: {...data.budgets[period], [id]: cents}}}, 'Budget saved.', {preserveInputs: true})) render({preserveInputs: true});
});

function showEntry(transaction) {
  editing = transaction?.id ?? null;
  $('#entry-error').textContent = '';
  form.reset();
  form.elements.category.innerHTML = categoryOptions;
  $('#entry-title').textContent = editing ? 'Edit transaction' : 'Add transaction';
  form.elements.date.value = transaction?.date ?? (month.value === budgetPeriod(currentDate) ? currentDate : month.value + '-10');
  form.elements.description.value = transaction?.description ?? '';
  form.elements.category.value = transaction?.category ?? '';
  form.elements.amount.value = transaction ? (transaction.cents / 100).toFixed(2) : '';
  entry.showModal();
}

$('#add').addEventListener('click', () => showEntry());
$('#transactions').addEventListener('click', async event => {
  const {edit, remove} = event.target.dataset;
  if (edit) showEntry(data.entries.find(transaction => transaction.id === edit));
  if (remove && confirm('Delete this transaction?')) {
    await save({...data, entries: data.entries.filter(transaction => transaction.id !== remove)}, 'Transaction deleted.');
  }
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  const fields = new FormData(form);
  const date = fields.get('date');
  const description = fields.get('description').trim();
  const category = fields.get('category');
  const cents = toCents(fields.get('amount'));
  if (!description || !validDate(date) || !categoryById.has(category) || !Number.isSafeInteger(cents) || cents === 0) {
    $('#entry-error').textContent = 'Enter a valid date, description, category and a non-zero rand amount.';
    return;
  }
  const original = data.entries.find(transaction => transaction.id === editing);
  const transaction = {...original, id: editing ?? crypto.randomUUID(), date, description, category, cents};
  if (date.slice(0, 7) !== original?.date.slice(0, 7) || category !== original?.category) delete transaction.adjustment;
  const entries = editing ? data.entries.map(item => item.id === editing ? transaction : item) : [...data.entries, transaction];
  if (await save({...data, entries}, `Transaction saved for ${date.slice(0, 7)}.`)) entry.close();
  else $('#entry-error').textContent = $('#status').textContent;
});
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));

function parseCsv(text, delimiter) {
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        field += '"';
        index++;
      } else if (character === '"') quoted = false;
      else field += character;
    } else if (character === '"' && field.trim() === '') {
      quoted = true;
      field = '';
    } else if (character === delimiter || character === '\n') {
      record.push(field.trim());
      field = '';
      if (character === '\n') {
        if (record.some(Boolean)) records.push(record);
        record = [];
      }
    } else field += character;
  }
  if (quoted) throw new Error('The CSV contains an unclosed quoted field.');
  record.push(field.trim());
  if (record.some(Boolean)) records.push(record);
  return records;
}

function statementAmount(text) {
  let clean = text.trim().replace(/^R\s*/i, '').replace(/\s/g, '');
  if (clean.startsWith('(') && clean.endsWith(')')) clean = '-' + clean.slice(1, -1);
  const suffix = clean.match(/(DR|CR)$/i)?.[0].toUpperCase();
  if (suffix) clean = clean.slice(0, -2);
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(clean)) clean = clean.replace(/,/g, '');
  else if (/^[+-]?\d+,\d{1,2}$/.test(clean)) clean = clean.replace(',', '.');
  const cents = toCents(clean);
  return suffix ? Math.abs(cents) * (suffix === 'DR' ? -1 : 1) : cents;
}

function statementRows(text) {
  const header = text.replace(/^\uFEFF/, '').split(/\r?\n/).find(line => line.trim()) ?? '';
  const delimiter = [',', ';', '\t'].sort((left, right) =>
    parseCsv(header, right)[0]?.length - parseCsv(header, left)[0]?.length)[0];
  const [head, ...records] = parseCsv(text, delimiter);
  const keys = (head ?? []).map(value => value.toLowerCase().replace(/[^a-z]/g, ''));
  const column = names => keys.findIndex(key => names.includes(key));
  const date = column(['date', 'postingdate', 'transactiondate']);
  const transactionDate = column(['transactiondate']);
  const description = column(['description', 'transactiondescription', 'details', 'narrative', 'merchant']);
  const value = column(['amount', 'amountzar', 'amountr', 'transactionamount']);
  const isCapitec = column(['postingdate']) >= 0 && column(['transactiondate']) >= 0 && column(['moneyin']) >= 0 && column(['moneyout']) >= 0;
  const debit = column(['debit', 'debits', 'moneyout', 'withdrawal']);
  const credit = column(['credit', 'credits', 'moneyin', 'deposit']);
  const fee = column(['fee', 'fees', 'charge']);
  if (date < 0 || description < 0 || (value < 0 && (debit < 0 || credit < 0) && !isCapitec)) {
    throw new Error('Use CSV headers Date, Description, Amount, or Date, Description, Debit, Credit.');
  }
  let skipped = 0;
  const transactions = [];
  for (const record of records) {
    const rawDate = record[date] ?? '';
    const parts = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(rawDate);
    const formattedDate = parts ? `${parts[3]}-${parts[2].padStart(2, '0')}-${parts[1].padStart(2, '0')}` : rawDate;
    const memo = record[description];
    const read = index => record[index] ? statementAmount(record[index]) : 0;
    const signed = value >= 0 ? read(value) : Math.abs(read(credit)) - Math.abs(read(debit));
    const feeAmount = Math.abs(read(fee));
    if (record.length !== head.length || !validDate(formattedDate) || !memo ||
      !Number.isSafeInteger(signed) || !Number.isSafeInteger(feeAmount) ||
      (!signed && !feeAmount) || (value < 0 && read(credit) && read(debit))) {
      skipped++;
      continue;
    }
    const keyFor = (description, cents) => JSON.stringify([formattedDate, description.toLowerCase(), cents]);
    const legacy = isCapitec && signed && feeAmount ? {key: keyFor(memo, signed - feeAmount)} : undefined;
    const common = {date: formattedDate, occurredAt: record[transactionDate] || undefined,
      pending: /^\(pending\)/i.test(memo), legacy};
    if (signed) transactions.push({...common, description: memo, signed, statementKey: keyFor(memo, signed)});
    if (feeAmount) {
      const feeDescription = signed ? memo + ' · Bank fee' : memo;
      transactions.push({...common, description: feeDescription, signed: -feeAmount,
        statementKey: keyFor(feeDescription, -feeAmount), fee: true});
    }
  }
  return {transactions, skipped};
}

function planStatementImport(transactions, saved) {
  const used = new Set();
  const legacyMatches = new Map();
  const description = entry => entry.description.replace(/^\(pending\)\s*/i, '').trim().toLowerCase();
  return transactions.map(transaction => {
    if (transaction.legacy) {
      if (!legacyMatches.has(transaction.legacy)) {
        const legacyEntry = saved.find(entry => !used.has(entry) && entry.statementKey === transaction.legacy.key);
        legacyMatches.set(transaction.legacy, legacyEntry);
        if (legacyEntry) used.add(legacyEntry);
      }
      if (legacyMatches.get(transaction.legacy)) return {...transaction, duplicate: true};
    }
    const duplicate = saved.find(entry => !used.has(entry) && entry.statementKey === transaction.statementKey &&
      (!entry.occurredAt || !transaction.occurredAt || entry.occurredAt === transaction.occurredAt));
    if (duplicate) {
      used.add(duplicate);
      return {...transaction, duplicate: true};
    }
    const match = saved.find(entry => {
      if (used.has(entry) || Boolean(entry.pending) === Boolean(transaction.pending) ||
        !entry.statementKey || description(entry) !== description(transaction)) return false;
      let signed = entry.signed;
      if (signed === undefined) {
        try { signed = JSON.parse(entry.statementKey)?.[2]; }
        catch { return false; }
      }
      if (signed !== transaction.signed) return false;
      if (entry.occurredAt && transaction.occurredAt) return entry.occurredAt === transaction.occurredAt;
      const [pending, posted] = transaction.pending ? [transaction, entry] : [entry, transaction];
      const days = (Date.parse(posted.date) - Date.parse(pending.date)) / 86400000;
      return days >= 0 && days <= 7;
    });
    if (!match) return transaction;
    used.add(match);
    return transaction.pending ? {...transaction, duplicate: true} : {...transaction, replaces: match};
  });
}

function manualImportChoices(transaction) {
  return transaction.fee ? ['1', '2'] : ['1', '2', '3'];
}

const importStatus = $('#import-status');
const review = $('#review');
const commitImport = $('#commit-import');
let fileSequence = 0;
$('#import').addEventListener('click', () => {
  $('#import-form').reset();
  fileSequence++;
  preview = [];
  review.innerHTML = '';
  importStatus.textContent = '';
  commitImport.disabled = true;
  importer.showModal();
});
$('#file').addEventListener('change', async event => {
  const sequence = ++fileSequence;
  const file = event.target.files[0];
  preview = [];
  review.innerHTML = '';
  importStatus.textContent = '';
  commitImport.disabled = true;
  if (!file) return;
  try {
    const result = statementRows(await file.text());
    if (sequence !== fileSequence || !importer.open) return;
    preview = planStatementImport(result.transactions, data.entries);
    const skipped = result.skipped ? ` ${result.skipped} row(s) skipped due to invalid dates, descriptions or amounts.` : '';
    importStatus.textContent = preview.length
      ? `${preview.length} rows to review.${skipped} Confirm the credit or debit direction and choose a category for each selected row. Possible duplicates start deselected.`
      : `No valid transactions found.${skipped}`;
    if (!preview.length) return;
    review.innerHTML = '<table><thead><tr><th>Import</th><th>Date</th><th>Description</th><th>Amount (R)</th><th>Direction</th><th>Category</th><th>Status</th></tr></thead><tbody>'
      + preview.map((transaction, index) => {
        const {duplicate, replaces} = transaction;
        const suggestedCategory = replaces?.category ?? (transaction.fee ? 'Bank Fees / Transaction Fees' : /transfer (?:to|(?:received )?from) pocket\b/i.test(transaction.description)
          ? 'Savings / Pocket Transfers' : '');
        const options = suggestedCategory
          ? categoryOptions.replace(`<option value="${escape(suggestedCategory)}">`, `<option value="${escape(suggestedCategory)}" selected>`)
          : categoryOptions;
        return `<tr data-index="${index}">
          <td><input type="checkbox" aria-label="Import row ${index + 1}" ${duplicate ? '' : 'checked'}></td>
          <td>${escape(transaction.date)}</td><td>${escape(transaction.description)}${duplicate ? ' · Already imported' : replaces ? ' · Replaces pending entry' : ''}</td>
          <td>${amount(Math.abs(transaction.signed))}</td>
          <td><select data-direction aria-label="Direction for row ${index + 1}"><option value="1">Credit</option><option value="-1" ${transaction.signed < 0 ? 'selected' : ''}>Debit</option></select></td>
          <td><select data-category aria-label="Category for row ${index + 1}">${options}</select></td><td>${transaction.pending ? 'Pending' : 'Posted'}</td></tr>`;
      }).join('') + '</tbody></table>';
    commitImport.disabled = false;
  } catch (error) {
    if (sequence === fileSequence && importer.open) importStatus.textContent = error.message;
  }
});
$('#import-form').addEventListener('submit', async event => {
  event.preventDefault();
  const selected = [...review.querySelectorAll('[data-index]')].filter(row => row.querySelector('input').checked);
  if (!selected.length) {
    importStatus.textContent = 'Select at least one transaction to import.';
    return;
  }
  if (selected.some(row => !categoryById.has(row.querySelector('[data-category]').value))) {
    importStatus.textContent = 'Choose a category for every selected transaction.';
    return;
  }
  const candidates = selected.map(row => {
    const {date, description, signed, statementKey, pending, occurredAt, replaces, fee} = preview[Number(row.dataset.index)];
    const category = row.querySelector('[data-category]').value;
    const direction = Number(row.querySelector('[data-direction]').value);
    const cents = Math.abs(signed) * direction * (categoryById.get(category).income ? 1 : -1);
    return {id: crypto.randomUUID(), date, description, cents, category, statementKey, pending, occurredAt, replaces, fee};
  });
  const replaced = new Set();
  const reviewed = new Set();
  const linked = new Map();
  const imported = [];
  for (const transaction of candidates) {
    if (transaction.replaces) {
      replaced.add(transaction.replaces.id);
      const {replaces, ...posted} = transaction;
      imported.push({...posted, id: replaces.id});
      continue;
    }
    const manual = data.entries.find(entry => !entry.statementKey && !reviewed.has(entry.id) &&
      entry.category === transaction.category && entry.cents === transaction.cents &&
      (entry.adjustment ? budgetPeriod(entry.date) === budgetPeriod(transaction.date) : entry.date === transaction.date));
    if (manual) {
      const choice = prompt(
        `Possible duplicate for ${rand(transaction.cents)} in ${categoryById.get(transaction.category).path}.\n` +
        `Manual: ${manual.date} · ${manual.description}\nStatement: ${transaction.date} · ${transaction.description}\n\n` +
        '1. Keep manual entry\n2. Use statement entry' + (transaction.fee ? '' : '\n3. Keep both')
      )?.trim();
      if (!manualImportChoices(transaction).includes(choice)) {
        importStatus.textContent = 'Import paused. Review the matching entries and try again.';
        return;
      }
      reviewed.add(manual.id);
      if (choice === '1') {
        linked.set(manual.id, {...manual, statementKey: transaction.statementKey,
          occurredAt: transaction.occurredAt, pending: transaction.pending});
        continue;
      }
      if (choice === '2') replaced.add(manual.id);
    }
    imported.push(transaction);
  }
  const kept = data.entries.filter(entry => !replaced.has(entry.id)).map(entry => linked.get(entry.id) ?? entry);
  const periods = [...new Set(imported.map(transaction => budgetPeriod(transaction.date)))].sort();
  const message = imported.length ? `Imported ${imported.length} transaction(s) for ${periods.join(', ')}.`
    : 'Manual entries kept and matched to the statement.';
  if (await save({...data, entries: [...kept, ...imported]}, message)) {
    if (periods.length && !periods.includes(month.value)) month.value = periods.at(-1);
    render();
    importer.close();
  } else importStatus.textContent = $('#status').textContent;
});

const categoryManager = $('#category-manager');
const categoryForm = $('#category-form');
const categoryStatus = $('#category-status');
const categoryParent = categoryForm.elements.parent;

function renderCategoryManager(preferredParent = '') {
  const available = treeItems(rows).filter(row => row.depth < 2);
  categoryParent.innerHTML = '<option value="@root">Top-level category</option>'
    + available.map(row => `<option value="${escape(row.id)}">${escape(row.path)}</option>`).join('');
  categoryParent.value = available.some(row => row.id === preferredParent) ? preferredParent : '@root';

  function outline(list) {
    if (!list.length) return '';
    return '<ul>' + list.map(row => {
      const canDelete = row.id !== 'Income' && row.id !== 'Deductions';
      const remove = canDelete
        ? `<button type="button" data-delete-category="${escape(row.id)}" aria-label="Delete ${escape(row.name)}">Delete</button>`
        : '';
      return `<li><div class="category-item"><span>${escape(row.name)}</span>${remove}</div>${outline(row.children ?? [])}</li>`;
    }).join('') + '</ul>';
  }
  $('#category-tree').innerHTML = outline(rows);
}

function findBranch(list, id) {
  for (const [index, row] of list.entries()) {
    if (row.id === id) return {list, index, row};
    const nested = findBranch(row.children ?? [], id);
    if (nested) return nested;
  }
  return null;
}

$('#manage-categories').addEventListener('click', () => {
  categoryForm.reset();
  categoryStatus.textContent = '';
  renderCategoryManager();
  categoryManager.showModal();
});

categoryForm.addEventListener('submit', async event => {
  event.preventDefault();
  const name = categoryForm.elements.name.value.trim();
  if (!name) {
    categoryStatus.textContent = 'Enter a category name.';
    return;
  }

  const parentId = categoryParent.value;
  const root = parentId === '@root';
  const nextRows = structuredClone(rows);
  const parent = root ? null : findBranch(nextRows, parentId);
  if (!root && (!parent || treeItems(rows).find(row => row.id === parentId).depth >= 2)) return;

  const siblings = root ? nextRows : parent.row.children ?? [];
  if (siblings.some(row => row.name.toLowerCase() === name.toLowerCase())) {
    categoryStatus.textContent = 'A category with that name already exists at this level.';
    return;
  }

  const id = crypto.randomUUID();
  const item = {id, name, income: parent?.row.income ?? false, initial: 0};
  let selectedParent = parentId;
  if (root) {
    nextRows.push({...item, children: []});
    selectedParent = id;
  } else if (parent.row.children) {
    parent.row.children.push(item);
  } else {
    // Keep the existing line ID so its budgets and transactions carry into General.
    const general = {...parent.row, name: name.toLowerCase() === 'general' ? 'Unallocated' : 'General'};
    const parentGroup = {...parent.row, id: crypto.randomUUID(), children: [general, item]};
    parent.list[parent.index] = parentGroup;
    selectedParent = parentGroup.id;
  }

  if (await save({...data, rows: nextRows}, 'Category added.')) {
    categoryForm.elements.name.value = '';
    renderCategoryManager(selectedParent);
    categoryStatus.textContent = 'Category added.';
  } else categoryStatus.textContent = $('#status').textContent;
});

$('#category-tree').addEventListener('click', async event => {
  const id = event.target.dataset.deleteCategory;
  if (!id || id === 'Income' || id === 'Deductions') return;
  const nextRows = structuredClone(rows);
  const branch = findBranch(nextRows, id);
  if (!branch) return;
  const removedIds = new Set(treeItems([branch.row]).map(row => row.id));
  const entries = data.entries.filter(transaction => !removedIds.has(transaction.category));
  const count = data.entries.length - entries.length;
  const message = `Delete "${branch.row.name}" and any categories under it? This removes their budget amounts across all months and deletes ${count} linked transaction(s).`;
  if (!confirm(message)) return;
  branch.list.splice(branch.index, 1);
  const budgets = Object.fromEntries(Object.entries(data.budgets).map(([period, budget]) =>
    [period, Object.fromEntries(Object.entries(budget).filter(([key]) => !removedIds.has(key)))]));
  if (await save({...data, rows: nextRows, budgets, entries}, 'Category deleted.')) {
    renderCategoryManager(categoryParent.value);
    categoryStatus.textContent = 'Category deleted.';
  } else categoryStatus.textContent = $('#status').textContent;
});

function validateSnapshot(candidate) {
  const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 300
    && !['__proto__', 'prototype', 'constructor'].includes(value);
  const validMoney = value => Number.isSafeInteger(value);
  const fail = () => { throw new Error('Invalid budget backup or cloud data.'); };
  const categoryIds = new Set();

  function checkRows(list, depth = 0) {
    if (!Array.isArray(list) || depth > 2) fail();
    for (const row of list) {
      if (!row || !validId(row.id) || categoryIds.has(row.id)
        || typeof row.name !== 'string' || !row.name.trim()) fail();
      categoryIds.add(row.id);
      if (row.children !== undefined) checkRows(row.children, depth + 1);
      else if (!validMoney(row.initial) || row.initial < 0 || depth === 0) fail();
    }
  }

  if (!candidate || !candidate.budgets || typeof candidate.budgets !== 'object'
    || Array.isArray(candidate.budgets) || !Array.isArray(candidate.entries)) fail();
  const restoredRows = candidate.rows ?? defaultRows;
  checkRows(restoredRows);
  if (restoredRows[0]?.id !== 'Income' || restoredRows[1]?.id !== 'Deductions') fail();
  for (const [period, values] of Object.entries(candidate.budgets)) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || !values
      || typeof values !== 'object' || Array.isArray(values)) fail();
    for (const [id, value] of Object.entries(values)) {
      if (!validId(id) || !validMoney(value) || value < 0) fail();
    }
  }
  const ids = new Set();
  for (const entry of candidate.entries) {
    if (!entry || !validId(entry.id) || ids.has(entry.id) || !categoryIds.has(entry.category)
      || typeof entry.date !== 'string' || !validDate(entry.date) || typeof entry.description !== 'string'
      || !validMoney(entry.cents)) fail();
    ids.add(entry.id);
  }
  const reserve = candidate.reservedOpeningBalance ?? defaultOpeningReserve;
  if (!validMoney(reserve) || reserve < 0) fail();
  return {budgets: candidate.budgets, entries: candidate.entries, rows: restoredRows, reservedOpeningBalance: reserve};
}

function downloadBudgetBackup() {
  const contents = JSON.stringify({...data, rows});
  const url = URL.createObjectURL(new Blob([contents], {type: 'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = `monthly-budget-${currentDate}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('#backup-download').addEventListener('click', downloadBudgetBackup);
$('#clear-actuals').addEventListener('click', async () => {
  if (!data.entries.length) {
    $('#status').textContent = 'Actuals and import history are already empty.';
    return;
  }
  if (!confirm('Clear all Actuals and statement import history for every month? Your budgets and categories will be kept. A backup will be downloaded first.')) return;
  downloadBudgetBackup();
  await save({...data, entries: []}, 'Actuals and import history cleared. You can import a new statement.');
});
$('#backup-restore').addEventListener('click', () => $('#backup-file').click());
$('#backup-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const snapshot = validateSnapshot(JSON.parse(await file.text()));
    if (!confirm('Replace the current budget, categories and transactions with this backup?')) return;
    await save(snapshot, 'Budget backup restored.');
  } catch (error) {
    $('#status').textContent = error.message;
  }
});

const cloud = initialiseBudgetCloud({
  show(snapshot) {
    data = snapshot;
    loadCategories();
    render();
  },
  clear() {
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    data = {budgets: {}, entries: []};
    loadCategories();
    render();
  },
  getSnapshot: () => ({budgets: {}, entries: [], rows: defaultRows}),
  validateSnapshot
});

render();
