
const DB_NAME = 'alSakerTelecom';
const DB_VERSION = 3;

let db;
let selectedCustomer = null;
let creatingCustomer = false;
let viewingCustomerId = null;

const $ = id => document.getElementById(id);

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
    };
    
// مخزن فواتير الصيانة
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

// مخزن دفعات الزبائن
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
        managerName: ''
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

// فتح صفحة تفاصيل حساب محدد.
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

    const customerDevices = allDevices
      .filter(d => d.customerId === customerId)
      .sort((a, b) => b.id - a.id);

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
        <p>لم يتم تفعيل تسجيل الفواتير والدفعات بعد.</p>
        <small>ستظهر هنا إجماليات الفواتير والمبالغ المدفوعة والرصيد المتبقي بعد إضافة النظام المالي.</small>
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

// العودة من التفاصيل إلى قائمة الزبائن.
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

async function start() {
  db = await openDB();

  $('todayLabel').textContent = new Date().toLocaleDateString('ar', {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  });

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
