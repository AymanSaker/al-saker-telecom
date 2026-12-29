
const DB_NAME = 'alSakerTelecom';
const DB_VERSION = 5;

let db;
let selectedCustomer = null;
let creatingCustomer = false;
let viewingCustomerId = null;

const $ = id => document.getElementById(id);
const money = value => Number(value || 0).toLocaleString('en-US', {
  maximumFractionDigits: 2
});

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const d = req.result;

      if (!d.objectStoreNames.contains('devices')) {
        const devices = d.createObjectStore('devices', {
          keyPath: 'id',
          autoIncrement: true
        });
        devices.createIndex('ticket', 'ticket', { unique: true });
        devices.createIndex('customerName', 'customerName');
        devices.createIndex('customerPhone', 'customerPhone');
      }

      if (!d.objectStoreNames.contains('customers')) {
        const customers = d.createObjectStore('customers', {
          keyPath: 'id',
          autoIncrement: true
        });
        customers.createIndex('type', 'type');
        customers.createIndex('name', 'name');
        customers.createIndex('phone', 'phone');
      }

      if (!d.objectStoreNames.contains('invoices')) {
        const invoices = d.createObjectStore('invoices', {
          keyPath: 'id',
          autoIncrement: true
        });
        invoices.createIndex('customerId', 'customerId');
        invoices.createIndex('deviceId', 'deviceId');
        invoices.createIndex('date', 'date');
        invoices.createIndex('invoiceNumber', 'invoiceNumber', {
          unique: true
        });
      }

      if (!d.objectStoreNames.contains('payments')) {
        const payments = d.createObjectStore('payments', {
          keyPath: 'id',
          autoIncrement: true
        });
        payments.createIndex('customerId', 'customerId');
        payments.createIndex('invoiceId', 'invoiceId');
        payments.createIndex('date', 'date');
        payments.createIndex('type', 'type');
      }
    };

    req.onsuccess = async () => {
      db = req.result;
      try {
        await migrateLegacyCustomers();
        resolve(db);
      } catch (err) {
        reject(err);
      }
    };

    req.onerror = () => reject(req.error);
  });
}

// ربط الأجهزة القديمة بحسابات الزبائن دون حذف أي بيانات.
function migrateLegacyCustomers() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['devices', 'customers'], 'readwrite');
    const devices = tx.objectStore('devices');
    const customers = tx.objectStore('customers');

    const getDevices = devices.getAll();
    const getCustomers = customers.getAll();

    let ready = 0;
    let deviceRows = [];
    let customerRows = [];

    const proceed = () => {
      if (++ready !== 2) return;

      const byKey = new Map();

      for (const c of customerRows) {
        const type = c.type || 'individual';
        const key = type === 'shop'
          ? String(c.name || '').trim().toLocaleLowerCase()
          : String(c.phone || '').trim();

        if (key) byKey.set(type + '|' + key, c);
      }

      let i = 0;

      const next = () => {
        if (i >= deviceRows.length) return;

        const d = deviceRows[i++];
        const type = d.customerType || 'individual';
        const name = String(d.customerName || '').trim();
        const phone = String(d.customerPhone || '').trim();

        const key = type === 'shop'
          ? name.toLocaleLowerCase()
          : phone;

        if (!key) {
          next();
          return;
        }

        const mapKey = type + '|' + key;
        const existing = byKey.get(mapKey);

        if (existing) {
          if (d.customerId !== existing.id) {
            d.customerId = existing.id;
            devices.put(d);
          }
          next();
          return;
        }

        const value = {
          type,
          name,
          phone: type === 'individual' ? phone : '',
          managerName: d.managerName || '',
          createdAt: d.createdAt || new Date().toISOString()
        };

        const add = customers.add(value);

        add.onsuccess = () => {
          const customer = { ...value, id: add.result };
          byKey.set(mapKey, customer);
          d.customerId = customer.id;
          devices.put(d);
          next();
        };
      };

      next();
    };

    getDevices.onsuccess = () => {
      deviceRows = getDevices.result || [];
      proceed();
    };

    getCustomers.onsuccess = () => {
      customerRows = getCustomers.result || [];
      proceed();
    };

    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Migration aborted'));
  });
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function allFrom(store) {
  return request(db.transaction(store).objectStore(store).getAll());
}

function saveDevice(device) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('devices', 'readwrite');
    tx.objectStore('devices').add(device);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

function saveCustomer(customer) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('customers', 'readwrite');
    const req = tx.objectStore('customers').add(customer);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function ticketNumber(n) {
  return 'SR-' + String(n).padStart(4, '0');
}

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function currentType() {
  return document.querySelector('input[name="customerType"]:checked').value;
}

function setTypeUI() {
  const shop = currentType() === 'shop';

  $('shopFields').classList.toggle('hidden', !shop);
  $('individualFields').classList.toggle('hidden', shop);

  $('customerName').required = false;
  $('customerPhone').required = false;
  $('shopName').required = false;

  selectedCustomer = null;
  creatingCustomer = false;

  $('selectedCustomer').classList.add('hidden');
  $('customerSearch').value = '';
  $('customerResults').classList.add('hidden');
  $('newCustomerFields').classList.add('hidden');
  $('newCustomerBtn').classList.remove('hidden');
}

function switchTab(name) {
  document.querySelectorAll('.tab').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === name);
  });

  document.querySelectorAll('.panel').forEach(p => {
    p.classList.toggle('active', p.id === `panel-${name}`);
  });

  if (name === 'devices') renderDevices();
  if (name === 'archive') renderArchive($('archiveSearch').value);
  if (name === 'customers') renderCustomers($('customersSearch').value);
  if (name === 'invoices') renderInvoices();
}

document.querySelectorAll('.tab').forEach(b => {
  b.addEventListener('click', () => switchTab(b.dataset.tab));
});

document.querySelectorAll('input[name="customerType"]').forEach(r => {
  r.addEventListener('change', setTypeUI);
});

$('newCustomerBtn').addEventListener('click', () => {
  creatingCustomer = true;
  selectedCustomer = null;

  $('selectedCustomer').classList.add('hidden');
  $('newCustomerFields').classList.remove('hidden');
  $('newCustomerBtn').classList.add('hidden');
  $('customerSearch').value = '';
  $('customerResults').classList.add('hidden');
});

$('customerSearch').addEventListener('input', async () => {
  selectedCustomer = null;

  $('selectedCustomer').classList.add('hidden');
  $('newCustomerFields').classList.add('hidden');
  $('newCustomerBtn').classList.remove('hidden');
  creatingCustomer = false;

  const q = $('customerSearch').value.trim().toLowerCase();

  if (!q) {
    $('customerResults').classList.add('hidden');
    return;
  }

  const customers = await allFrom('customers');

  const found = customers.filter(c =>
    c.type === currentType() &&
    [c.name, c.phone, c.managerName].some(v =>
      String(v || '').toLowerCase().includes(q)
    )
  ).slice(0, 8);

  $('customerResults').innerHTML = found.length
    ? found.map(c => `
        <button type="button" class="customer-result" data-id="${c.id}">
          <strong>${escapeHTML(c.name)}</strong>
          <small>${c.type === 'shop' ? 'صاحب محل' : escapeHTML(c.phone)}</small>
        </button>
      `).join('')
    : '<div class="empty">لا توجد نتائج. يمكنك إضافة زبون جديد.</div>';

  $('customerResults').classList.remove('hidden');

  $('customerResults').querySelectorAll('[data-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      selectCustomer(found.find(c => c.id === Number(btn.dataset.id)));
    });
  });
});

function selectCustomer(c) {
  selectedCustomer = c;
  creatingCustomer = false;

  $('customerResults').classList.add('hidden');
  $('newCustomerFields').classList.add('hidden');
  $('newCustomerBtn').classList.add('hidden');

  $('selectedCustomer').innerHTML = `
    <strong>${escapeHTML(c.name)}</strong>
    <small>${c.type === 'shop' ? 'حساب محل' : escapeHTML(c.phone)}</small>
    <button type="button" id="clearCustomer">تغيير</button>
  `;

  $('selectedCustomer').classList.remove('hidden');

  $('clearCustomer').addEventListener('click', () => {
    selectedCustomer = null;
    $('selectedCustomer').classList.add('hidden');
    $('newCustomerBtn').classList.remove('hidden');
    $('customerSearch').value = '';
  });
}

$('otherCheck').addEventListener('change', e => {
  $('otherNoteWrap').classList.toggle('hidden', !e.target.checked);
});

$('intakeForm').addEventListener('submit', async e => {
  e.preventDefault();

  const type = currentType();
  let customer = selectedCustomer;

  try {
    if (!customer) {
      if (!creatingCustomer) {
        $('formMessage').textContent = 'ابحث عن زبون مسجل أو اضغط إضافة زبون جديد.';
        return;
      }

      const name = type === 'shop'
        ? $('shopName').value.trim()
        : $('customerName').value.trim();

      const phone = type === 'individual'
        ? $('customerPhone').value.trim()
        : '';

      if (!name) {
        $('formMessage').textContent = 'يرجى إدخال الاسم.';
        return;
      }

      if (type === 'individual' && !phone) {
        $('formMessage').textContent = 'رقم هاتف الزبون إلزامي.';
        return;
      }

      const customers = await allFrom('customers');

      const duplicate = customers.find(c =>
        c.type === type &&
        (type === 'shop'
          ? c.name.toLowerCase() === name.toLowerCase()
          : c.phone === phone)
      );

      if (duplicate) {
        $('formMessage').textContent = 'هذا الحساب مسجل مسبقاً. ابحث عنه واختره بدلاً من إنشاء حساب مكرر.';
        return;
      }

      const id = await saveCustomer({
        type,
        name,
        phone,
        managerName: type === 'shop' ? $('managerName').value.trim() : '',
        createdAt: new Date().toISOString()
      });

      customer = {
        id,
        type,
        name,
        phone,
        managerName: type === 'shop' ? $('managerName').value.trim() : ''
      };
    }

    const devices = await allFrom('devices');
    const id = devices.reduce((m, x) => Math.max(m, x.id || 0), 0) + 1;

    const conditions = [
      ...document.querySelectorAll('input[name="condition"]:checked')
    ].map(x => x.value);

    const device = {
      ticket: ticketNumber(id),
      customerId: customer.id,
      customerType: type,
      customerName: customer.name,
      customerPhone: customer.phone || '',
      managerName: customer.managerName || '',
      brand: $('brand').value,
      model: $('model').value.trim(),
      conditions,
      otherNote: $('otherNote').value.trim(),
      receivedDate: localDate(),
      status: 'صيانة',
      createdAt: new Date().toISOString()
    };

    await saveDevice(device);

    $('formMessage').textContent =
      `تم حفظ الجهاز بنجاح وربطه بحساب ${customer.name}. رقم الصيانة ${device.ticket}`;

    $('intakeForm').reset();
    $('otherNoteWrap').classList.add('hidden');
    setTypeUI();

    await refreshStats();

  } catch (err) {
    $('formMessage').textContent = 'تعذر حفظ البيانات. حاول مرة أخرى.';
    console.error(err);
  }
});

function cardHTML(d) {
  return `
    <article class="device-card">
      <div>
        <strong>${escapeHTML(d.customerName)} · ${escapeHTML(d.brand)} ${escapeHTML(d.model)}</strong>
        <small>
          ${escapeHTML(d.receivedDate)} · ${escapeHTML(d.status)}
          ${d.customerPhone ? ' · ' + escapeHTML(d.customerPhone) : ''}
        </small>
      </div>
      <span class="ticket">${escapeHTML(d.ticket)}</span>
    </article>
  `;
}

async function renderDevices() {
  const ds = (await allFrom('devices')).sort((a, b) => b.id - a.id);

  $('listCount').textContent = `${ds.length} جهاز`;

  $('deviceList').innerHTML = ds.length
    ? ds.map(cardHTML).join('')
    : '<div class="empty">لا توجد أجهزة مسجلة حتى الآن.</div>';
}

async function renderArchive(q) {
  if (!q.trim()) {
    $('archiveList').innerHTML =
      '<div class="empty">اكتب في مربع البحث لعرض النتائج.</div>';
    return;
  }

  const ds = await allFrom('devices');
  const term = q.trim().toLowerCase();

  const found = ds.filter(d =>
    [d.customerName, d.customerPhone, d.ticket, d.model, d.brand]
      .some(v => String(v || '').toLowerCase().includes(term))
  );

  $('archiveList').innerHTML = found.length
    ? found.sort((a, b) => b.id - a.id).map(cardHTML).join('')
    : '<div class="empty">لا توجد نتائج مطابقة.</div>';
}

$('archiveSearch').addEventListener('input', e => {
  renderArchive(e.target.value);
});

// قائمة حسابات الزبائن مع إمكانية فتح تفاصيل كل حساب.
async function renderCustomers(q) {
  const cs = (await allFrom('customers'))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));

  const ds = await allFrom('devices');
  const term = (q || '').trim().toLowerCase();

  const found = term
    ? cs.filter(c =>
        [c.name, c.phone, c.managerName].some(v =>
          String(v || '').toLowerCase().includes(term)
        )
      )
    : cs;

  $('customerCount').textContent = `${cs.length} حساب`;

  $('customersList').innerHTML = found.length
    ? found.map(c => {
        const count = ds.filter(d => d.customerId === c.id).length;

        return `
          <button type="button"
            class="device-card customer-account-card"
            data-customer-id="${c.id}">
            <span class="customer-card-info">
              <strong>${escapeHTML(c.name)}</strong>
              <small>
                ${c.type === 'shop' ? 'صاحب محل' : 'زبون عادي'}
                ${c.phone ? ' · ' + escapeHTML(c.phone) : ''}
                ${c.managerName ? ' · المسؤول: ' + escapeHTML(c.managerName) : ''}
              </small>
            </span>
            <span class="customer-card-side">
              <span class="ticket">${count} جهاز</span>
              <span class="customer-arrow">←</span>
            </span>
          </button>
        `;
      }).join('')
    : '<div class="empty">لا توجد حسابات مطابقة.</div>';

  $('customersList').querySelectorAll('[data-customer-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      openCustomerDetails(Number(btn.dataset.customerId));
    });
  });
}

$('customersSearch').addEventListener('input', e => {
  renderCustomers(e.target.value);
});

// تفاصيل الحساب المالي وسجل الأجهزة.
async function openCustomerDetails(customerId) {
  try {
    const customers = await allFrom('customers');
    const customer = customers.find(c => c.id === customerId);

    if (!customer) {
      alert('لم يتم العثور على حساب الزبون.');
      return;
    }

    viewingCustomerId = customerId;

    const allDevices = await allFrom('devices');
    const allInvoices = await allFrom('invoices');
    const allPayments = await allFrom('payments');

    const customerDevices = allDevices
      .filter(d => d.customerId === customerId)
      .sort((a, b) => b.id - a.id);

    const customerInvoices = allInvoices
      .filter(i => i.customerId === customerId)
      .sort((a, b) => b.id - a.id);

    const customerPayments = allPayments
      .filter(p => p.customerId === customerId);

    const invoiceTotal = customerInvoices.reduce((s, i) => s + Number(i.total || 0), 0);
    const allPaid = customerPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
    const accountBalance = invoiceTotal - allPaid;

    const generalPayments = customerPayments
      .filter(p => !p.invoiceId);

    const generalPaid = generalPayments.reduce((s, p) => s + Number(p.amount || 0), 0);

    const deviceRows = customerDevices.length
      ? customerDevices.map(d => `
          <article class="device-card">
            <div>
              <strong>${escapeHTML(d.brand)} ${escapeHTML(d.model)}</strong>
              <small>
                رقم الصيانة: ${escapeHTML(d.ticket)}
                · ${escapeHTML(d.receivedDate)}
              </small>
              <small>الحالة: ${escapeHTML(d.status)}</small>
            </div>
            <span class="ticket">${escapeHTML(d.ticket)}</span>
          </article>
        `).join('')
      : '<div class="empty">لا توجد أجهزة مرتبطة بهذا الحساب حتى الآن.</div>';

    const invoiceRows = customerInvoices.length
      ? customerInvoices.map(inv => {
          const linkedPaid = customerPayments
            .filter(p => p.invoiceId === inv.id)
            .reduce((s, p) => s + Number(p.amount || 0), 0);

          return `
            <article class="device-card">
              <div>
                <strong>${escapeHTML(inv.invoiceNumber)}</strong>
                <small>${escapeHTML(inv.date)} · ${escapeHTML(inv.ticket || '')}</small>
                <small>قيمة الفاتورة: ${money(inv.total)} · مدفوع: ${money(linkedPaid)}</small>
                <small>المتبقي على الفاتورة: ${money(Number(inv.total || 0) - linkedPaid)}</small>
              </div>
            </article>
          `;
        }).join('')
      : '<div class="empty">لا توجد فواتير لهذا الحساب.</div>';

    $('customerDetailsContent').innerHTML = `
      <div class="customer-profile">
        <div class="customer-profile-heading">
          <div class="customer-avatar">👤</div>
          <div>
            <h3>${escapeHTML(customer.name)}</h3>
            <span class="muted">
              ${customer.type === 'shop' ? 'حساب صاحب محل' : 'حساب زبون عادي'}
            </span>
          </div>
        </div>

        <div class="customer-info-grid">
          <div class="customer-info-item">
            <small>الاسم</small>
            <strong>${escapeHTML(customer.name)}</strong>
          </div>

          <div class="customer-info-item">
            <small>رقم الهاتف</small>
            <strong>${customer.phone ? escapeHTML(customer.phone) : 'غير مسجل'}</strong>
          </div>

          ${customer.type === 'shop' ? `
            <div class="customer-info-item">
              <small>اسم المسؤول</small>
              <strong>${customer.managerName ? escapeHTML(customer.managerName) : 'غير محدد'}</strong>
            </div>
          ` : ''}

          <div class="customer-info-item">
            <small>عدد الأجهزة</small>
            <strong>${customerDevices.length}</strong>
          </div>
        </div>
      </div>

      <div class="customer-finance-placeholder">
        <h3>الحساب المالي</h3>
        <div class="customer-info-grid">
          <div class="customer-info-item">
            <small>إجمالي الفواتير</small>
            <strong>${money(invoiceTotal)}</strong>
          </div>
          <div class="customer-info-item">
            <small>إجمالي الدفعات</small>
            <strong>${money(allPaid)}</strong>
          </div>
          <div class="customer-info-item">
            <small>الدفعات العامة غير المخصصة</small>
            <strong>${money(generalPaid)}</strong>
          </div>
          <div class="customer-info-item">
            <small>رصيد الحساب</small>
            <strong>${money(accountBalance)}</strong>
          </div>
        </div>
        <small>الدفعات العامة تخفض رصيد الحساب فقط ولا تخصم تلقائياً من أرصدة الفواتير.</small>
        <div class="customer-info-grid" style="margin-top:15px">
  <div class="customer-info-item">
    <label>مبلغ الدفعة</label>
    <input id="customerPaymentAmount" type="number" min="0.01" step="0.01" placeholder="أدخل المبلغ">
  </div>

  <div class="customer-info-item">
    <label>تاريخ الدفعة</label>
    <input id="customerPaymentDate" type="date" value="${localDate()}">
  </div>
</div>

<div class="customer-info-item" style="margin-top:10px">
  <label>تخصيص الدفعة</label>
  <select id="customerPaymentInvoice">
    <option value="">دفعة عامة لحساب الزبون</option>
    ${customerInvoices.map(inv => `
      <option value="${inv.id}">${escapeHTML(inv.invoiceNumber)} - ${money(inv.total)}</option>
    `).join('')}
  </select>
</div>

<div class="customer-info-item" style="margin-top:10px">
  <label>ملاحظات</label>
  <input id="customerPaymentNote" type="text" placeholder="ملاحظات اختيارية">
</div>

<button class="primary-btn" type="button" onclick="saveCustomerPayment()">
  تسجيل الدفعة
</button>
      </div>

      <div class="customer-devices-section">
        <div class="section-heading">
          <h3>فواتير الحساب</h3>
          <span class="count">${customerInvoices.length} فاتورة</span>
        </div>
        <div class="device-list">${invoiceRows}</div>
      </div>

      <div class="customer-devices-section">
        <div class="section-heading">
          <h3>سجل الأجهزة</h3>
          <span class="count">${customerDevices.length} جهاز</span>
        </div>
        <div class="device-list">${deviceRows}</div>
      </div>
    `;

    switchTab('customer-details');

  } catch (err) {
    console.error(err);
    alert('تعذر عرض تفاصيل حساب الزبون.');
  }
}

$('backToCustomers').addEventListener('click', () => {
  viewingCustomerId = null;
  switchTab('customers');
});

async function refreshStats() {
  const ds = await allFrom('devices');

  $('deviceCount').textContent =
    ds.filter(d => d.status === 'صيانة').length;

  $('todayCount').textContent =
    ds.filter(d => d.receivedDate === localDate()).length;
}

// ===============================
// نظام الفواتير
// ===============================

let invoicePartCounter = 0;
let invoiceExpenseCounter = 0;

function ensureInvoiceButton() {
  const panel = $('panel-invoices');
  if (!panel || $('newInvoiceBtn')) return;

  const heading = panel.querySelector('.section-heading');

  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'newInvoiceBtn';
  button.className = 'secondary';
  button.textContent = '+ إنشاء فاتورة';

  if (heading) heading.appendChild(button);
  else panel.prepend(button);

  button.addEventListener('click', openInvoiceEditor);
}

function invoiceMessage(message, isError = false) {
  const el = $('invoiceMessage');
  if (!el) {
    alert(message);
    return;
  }

  el.textContent = message;
  el.style.color = isError ? '#ff9ca5' : '#8fc7ff';
}

async function renderInvoices() {
  ensureInvoiceButton();

  const invoices = (await allFrom('invoices'))
    .sort((a, b) => b.id - a.id);

  if ($('invoiceCount')) {
    $('invoiceCount').textContent = `${invoices.length} فاتورة`;
  }

  const list = $('invoiceList');
  if (!list) return;

  list.innerHTML = invoices.length
    ? invoices.map(inv => `
        <article class="device-card">
          <div>
            <strong>${escapeHTML(inv.invoiceNumber)} · ${escapeHTML(inv.customerName)}</strong>
            <small>${escapeHTML(inv.ticket || '')} · ${escapeHTML(inv.date)}</small>
            <small>قيمة الفاتورة: ${money(inv.total)}</small>
          </div>
          <span class="ticket">${money(inv.remaining)} متبقي</span>
        </article>
      `).join('')
    : '<div class="empty">لا توجد فواتير حتى الآن.</div>';
}

function addInvoicePartRow() {
  const container = $('invoiceParts');
  if (!container) return;

  const id = ++invoicePartCounter;
  const row = document.createElement('div');
  row.className = 'invoice-part-row';
  row.dataset.partId = id;

  row.innerHTML = `
    <div class="invoice-item-title">قطعة غيار</div>
    <label>اسم القطعة</label>
    <input type="text" class="part-name" placeholder="اسم القطعة" required>
    <div class="invoice-part-fields">
      <div>
        <label>الكمية</label>
        <input type="number" class="part-quantity" min="1" step="1" value="1">
      </div>
      <div>
        <label>سعر الشراء (داخلي)</label>
        <input type="number" class="part-cost" min="0" step="0.01" value="0">
      </div>
      <div>
        <label>سعر البيع للزبون</label>
        <input type="number" class="part-price" min="0" step="0.01" value="0">
      </div>
    </div>
    <button type="button" class="invoice-remove-btn">إزالة القطعة</button>
  `;

  container.appendChild(row);

  row.querySelectorAll('input').forEach(input => {
    input.addEventListener('input', updateInvoiceTotals);
  });

  row.querySelector('.invoice-remove-btn').addEventListener('click', () => {
    row.remove();
    updateInvoiceTotals();
  });

  updateInvoiceTotals();
}

function addInvoiceExpenseRow() {
  const container = $('invoiceExpenses');
  if (!container) return;

  const id = ++invoiceExpenseCounter;
  const row = document.createElement('div');
  row.className = 'invoice-expense-row';
  row.dataset.expenseId = id;

  row.innerHTML = `
    <div class="invoice-item-title">مصروف إضافي</div>
    <label>وصف المصروف</label>
    <input type="text" class="expense-name" placeholder="وصف المصروف" required>
    <div class="invoice-part-fields">
      <div>
        <label>التكلفة عليك</label>
        <input type="number" class="expense-cost" min="0" step="0.01" value="0">
      </div>
      <div>
        <label>المبلغ على الزبون</label>
        <input type="number" class="expense-charge" min="0" step="0.01" value="0">
      </div>
    </div>
    <button type="button" class="invoice-remove-btn">إزالة المصروف</button>
  `;

  container.appendChild(row);

  row.querySelectorAll('input').forEach(input => {
    input.addEventListener('input', updateInvoiceTotals);
  });

  row.querySelector('.invoice-remove-btn').addEventListener('click', () => {
    row.remove();
    updateInvoiceTotals();
  });

  updateInvoiceTotals();
}

function numericValue(element) {
  return Math.max(0, Number(element?.value || 0));
}

function collectInvoiceParts() {
  return [...document.querySelectorAll('#invoiceParts .invoice-part-row')]
    .map(row => {
      const name = row.querySelector('.part-name').value.trim();
      const quantity = Math.max(1, Number(row.querySelector('.part-quantity').value || 1));
      const unitCost = numericValue(row.querySelector('.part-cost'));
      const unitPrice = numericValue(row.querySelector('.part-price'));

      return {
        name,
        quantity,
        unitCost,
        unitPrice,
        totalCost: quantity * unitCost,
        totalPrice: quantity * unitPrice
      };
    });
}

function collectInvoiceExpenses() {
  return [...document.querySelectorAll('#invoiceExpenses .invoice-expense-row')]
    .map(row => {
      const name = row.querySelector('.expense-name').value.trim();
      const cost = numericValue(row.querySelector('.expense-cost'));
      const charge = numericValue(row.querySelector('.expense-charge'));

      return { name, cost, charge };
    });
}

function calculateInvoice() {
  const parts = collectInvoiceParts();
  const expenses = collectInvoiceExpenses();
  const labor = numericValue($('invoiceLabor'));

  const totalCostParts = parts.reduce((s, p) => s + p.totalCost, 0);
  const totalPriceParts = parts.reduce((s, p) => s + p.totalPrice, 0);
  const totalCostExpenses = expenses.reduce((s, x) => s + x.cost, 0);
  const totalChargeExpenses = expenses.reduce((s, x) => s + x.charge, 0);

  const totalCost = totalCostParts + totalCostExpenses;
  const total = labor + totalPriceParts + totalChargeExpenses;
  const profit = total - totalCost;
  const paid = numericValue($('invoicePaid'));
  const remaining = total - paid;

  return {
    parts,
    expenses,
    labor,
    totalCostParts,
    totalCostExpenses,
    totalCost,
    total,
    profit,
    paid,
    remaining
  };
}

function updateInvoiceTotals() {
  const values = calculateInvoice();

  const set = (id, value) => {
    if ($(id)) $(id).textContent = money(value);
  };

  set('invoiceCostParts', values.totalCostParts);
  set('invoiceCostExpenses', values.totalCostExpenses);
  set('invoiceTotalCost', values.totalCost);
  set('invoiceTotal', values.total);
  set('invoiceProfit', values.profit);
  set('invoiceRemaining', values.remaining);

  if ($('invoicePaid')) {
    $('invoicePaid').max = values.total;
  }
}

async function openInvoiceEditor() {
  const form = $('invoiceForm');
  if (!form) {
    alert('لم يتم العثور على نموذج الفاتورة في الصفحة.');
    return;
  }

  form.reset();

  if ($('invoiceParts')) $('invoiceParts').innerHTML = '';
  if ($('invoiceExpenses')) $('invoiceExpenses').innerHTML = '';

  invoicePartCounter = 0;
  invoiceExpenseCounter = 0;

  const devices = (await allFrom('devices')).sort((a, b) => b.id - a.id);
  const select = $('invoiceDevice');

  if (!select) return;

  select.innerHTML = '<option value="">اختر الجهاز</option>' +
    devices.map(d => `
      <option value="${d.id}">
        ${escapeHTML(d.ticket)} · ${escapeHTML(d.customerName)} · ${escapeHTML(d.brand)} ${escapeHTML(d.model)}
      </option>
    `).join('');

  if ($('invoiceDate')) {
    $('invoiceDate').textContent = localDate();
  }

  if ($('invoiceMessage')) $('invoiceMessage').textContent = '';

  updateInvoiceDeviceInfo();

  switchTab('invoice-editor');
}

function updateInvoiceDeviceInfo() {
  const select = $('invoiceDevice');
  if (!select) return;

  const id = Number(select.value);
  const option = select.selectedOptions[0];

  const updateText = (elementId, value) => {
    if ($(elementId)) $(elementId).textContent = value;
  };

  if (!id) {
    updateText('invoiceCustomer', 'لم يتم اختيار زبون');
    updateText('invoiceTicket', '—');
    updateText('invoiceDeviceInfo', '—');
    return;
  }

  allFrom('devices').then(devices => {
    const device = devices.find(d => d.id === id);
    if (!device) return;

    updateText('invoiceCustomer', device.customerName || '—');
    updateText('invoiceTicket', device.ticket || '—');
    updateText('invoiceDeviceInfo', `${device.brand || ''} ${device.model || ''}`.trim());
    updateText('invoiceDate', localDate());
  });
}

async function saveInvoiceRecord(event) {
  event.preventDefault();

  try {
    const deviceId = Number($('invoiceDevice')?.value || 0);
    if (!deviceId) {
      invoiceMessage('يرجى اختيار الجهاز أولاً.', true);
      return;
    }

    const devices = await allFrom('devices');
    const device = devices.find(d => d.id === deviceId);

    if (!device) {
      invoiceMessage('الجهاز المحدد غير موجود.', true);
      return;
    }

    if (!device.customerId) {
      invoiceMessage('هذا الجهاز غير مرتبط بحساب زبون.', true);
      return;
    }

    const values = calculateInvoice();

    if (values.parts.some(p => !p.name)) {
      invoiceMessage('يرجى إدخال اسم كل قطعة تمت إضافتها.', true);
      return;
    }

    if (values.expenses.some(x => !x.name)) {
      invoiceMessage('يرجى إدخال وصف كل مصروف تمت إضافته.', true);
      return;
    }

    if (values.paid > values.total) {
      invoiceMessage('المبلغ المدفوع لا يمكن أن يكون أكبر من إجمالي الفاتورة.', true);
      return;
    }

    const invoices = await allFrom('invoices');
    const maxNumber = invoices.reduce((max, inv) => {
      const n = Number(String(inv.invoiceNumber || '').replace('INV-', ''));
      return Math.max(max, n || 0);
    }, 0);

    const invoiceNumber = 'INV-' + String(maxNumber + 1).padStart(4, '0');

    const invoice = {
      invoiceNumber,
      customerId: device.customerId,
      deviceId: device.id,
      ticket: device.ticket,
      customerName: device.customerName,
      customerType: device.customerType,
      deviceBrand: device.brand,
      deviceModel: device.model,
      date: localDate(),
      labor: values.labor,
      parts: values.parts,
      expenses: values.expenses,
      totalCostParts: values.totalCostParts,
      totalCostExpenses: values.totalCostExpenses,
      totalCost: values.totalCost,
      total: values.total,
      profit: values.profit,
      paid: values.paid,
      remaining: values.remaining,
      notes: $('invoiceNotes')?.value.trim() || '',
      createdAt: new Date().toISOString()
    };

    // حفظ الفاتورة والدفعة الأولى ضمن معاملة واحدة.
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['invoices', 'payments'], 'readwrite');
      const invoiceStore = tx.objectStore('invoices');
      const paymentStore = tx.objectStore('payments');

      const addInvoice = invoiceStore.add(invoice);

      addInvoice.onsuccess = () => {
        const invoiceId = addInvoice.result;

        if (values.paid > 0) {
          paymentStore.add({
            customerId: device.customerId,
            invoiceId,
            invoiceNumber,
            amount: values.paid,
            date: localDate(),
            type: 'invoice',
            note: 'دفعة عند إصدار الفاتورة',
            createdAt: new Date().toISOString()
          });
        }
      };

      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Invoice transaction aborted'));
    });

    invoiceMessage(`تم حفظ الفاتورة ${invoiceNumber} بنجاح.`);

    await renderInvoices();

    if (viewingCustomerId) {
      await openCustomerDetails(viewingCustomerId);
    } else {
      switchTab('invoices');
    }

  } catch (err) {
  console.error('Invoice save error:', err);

  const stores = db
    ? Array.from(db.objectStoreNames).join(', ')
    : 'قاعدة البيانات غير مفتوحة';

  invoiceMessage(
    'الخطأ: ' + err.name +
    '\nالتفاصيل: ' + err.message +
    '\nإصدار قاعدة البيانات: ' + (db?.version || 'غير معروف') +
    '\nالمخازن الموجودة: ' + stores,
    true
  );
  }
}

// أزرار الفواتير وإضافة البنود.
if ($('addInvoicePart')) {
  $('addInvoicePart').addEventListener('click', addInvoicePartRow);
}

if ($('addInvoiceExpense')) {
  $('addInvoiceExpense').addEventListener('click', addInvoiceExpenseRow);
}

if ($('invoiceLabor')) {
  $('invoiceLabor').addEventListener('input', updateInvoiceTotals);
}

if ($('invoicePaid')) {
  $('invoicePaid').addEventListener('input', updateInvoiceTotals);
}

if ($('invoiceDevice')) {
  $('invoiceDevice').addEventListener('change', updateInvoiceDeviceInfo);
}

if ($('invoiceForm')) {
  $('invoiceForm').addEventListener('submit', saveInvoiceRecord);
}

if ($('cancelInvoice')) {
  $('cancelInvoice').addEventListener('click', () => {
    switchTab('invoices');
  });
}

async function start() {
  db = await openDB();

  $('todayLabel').textContent = new Date().toLocaleDateString('ar', {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  });

  ensureInvoiceButton();
  await refreshStats();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(console.warn);
  }
}

start().catch(err => {
  console.error('Database startup error:', err);

  alert(
    'خطأ قاعدة البيانات:\nالنوع: ' +
    (err.name || 'Unknown') +
    '\nالتفاصيل: ' +
    (err.message || String(err))
  );
});
async function saveCustomerPayment() {
  try {
    if (!viewingCustomerId) {
      alert('لم يتم تحديد حساب الزبون.');
      return;
    }

    const amount = Number($('customerPaymentAmount')?.value || 0);
    const date = $('customerPaymentDate')?.value;
    const invoiceValue = $('customerPaymentInvoice')?.value || '';
    const note = $('customerPaymentNote')?.value.trim() || '';

    if (!Number.isFinite(amount) || amount <= 0) {
      alert('يرجى إدخال مبلغ صحيح.');
      return;
    }

    if (!date) {
      alert('يرجى تحديد تاريخ الدفعة.');
      return;
    }

    let invoiceId = null;
    let invoiceNumber = '';

    if (invoiceValue) {
      invoiceId = Number(invoiceValue);

      const invoices = await allFrom('invoices');
      const invoice = invoices.find(
        inv => inv.id === invoiceId &&
               inv.customerId === viewingCustomerId
      );

      if (!invoice) {
        alert('الفاتورة المحددة غير موجودة.');
        return;
      }

      const payments = await allFrom('payments');

      const linkedPaid = payments
        .filter(p => p.invoiceId === invoiceId)
        .reduce((sum, p) => sum + Number(p.amount || 0), 0);

      const remaining = Number(invoice.total || 0) - linkedPaid;

      if (remaining <= 0) {
        alert('هذه الفاتورة مسددة بالكامل.');
        return;
      }

      if (amount > remaining) {
        alert('المبلغ أكبر من المتبقي على الفاتورة: ' + money(remaining));
        return;
      }

      invoiceNumber = invoice.invoiceNumber;
    }

    const tx = db.transaction('payments', 'readwrite');

    tx.objectStore('payments').add({
      customerId: viewingCustomerId,
      invoiceId,
      invoiceNumber,
      amount,
      date,
      type: invoiceId ? 'invoice' : 'general',
      note,
      createdAt: new Date().toISOString()
    });

    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Payment transaction aborted'));
    });

    alert('تم تسجيل الدفعة بنجاح.');

    await openCustomerDetails(viewingCustomerId);

  } catch (err) {
    console.error('Payment save error:', err);
    alert('تعذر تسجيل الدفعة: ' + err.message);
  }
}
