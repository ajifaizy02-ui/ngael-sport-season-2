/**
 * NGAEL SPORT SEASON 2 — MASTER BACKEND
 * Database Season 2 terpisah. Tidak menghapus database lama.
 *
 * Script Properties:
 * ADMIN_PIN
 * REGISTRY_API_SECRET
 * DATABASE_SPREADSHEET_ID
 *
 * Jangan jalankan setup() ulang jika database sudah ada.
 */

const NS2 = {
  APP_NAME: 'Ngael Sport Season 2',
  REGISTRY_API_URL: 'https://script.google.com/macros/s/AKfycbwMnC8rHCzpZgsCm-TJ8Auv8SpdR8NwR5tym1VTNATgE6Pc5mxHUhe-lVTIeYltufQK/exec',
  PROP_DB: 'DATABASE_SPREADSHEET_ID',
  PROP_PIN: 'ADMIN_PIN',
  PROP_REGISTRY_SECRET: 'REGISTRY_API_SECRET',
  SESSION_TTL: 21600,
  DEFAULT_TICKET_PRICE: 150000,
  SHEETS: {
    PESERTA: ['ID PESERTA','TANGGAL DAFTAR','NAMA PESERTA','NOMOR HP','STATUS PESERTA','CATATAN','UPDATED AT'],
    TIKET: ['ID TIKET','ID PESERTA','ID TRANSAKSI','TOKEN QR','NOMOR TIKET','HARGA DASAR','DISKON','HARGA AKHIR','STATUS TIKET','STATUS CHECK-IN','WAKTU CHECK-IN','CREATED AT'],
    TRANSAKSI: ['ID TRANSAKSI','TANGGAL','ID PESERTA','NAMA PEMESAN','NOMOR HP','JUMLAH TIKET','SUBTOTAL','DISKON','TOTAL TAGIHAN','TOTAL DIBAYAR','SISA TAGIHAN','STATUS PEMBAYARAN','KODE PROMO','CATATAN','UPDATED AT'],
    PEMBAYARAN: ['ID PEMBAYARAN','ID TRANSAKSI','TANGGAL BAYAR','JENIS PEMBAYARAN','JUMLAH','METODE','REFERENSI','DIVERIFIKASI OLEH','STATUS','CATATAN'],
    PROMO: ['KODE PROMO','NAMA PROMO','JENIS','NILAI','MIN TIKET','KUOTA','TERPAKAI','MULAI','SELESAI','AKTIF','PRIORITAS','CATATAN'],
    ADMIN: ['ID ADMIN','USERNAME','NAMA','PIN HASH','ROLE','AKTIF','CREATED AT'],
    AUDIT_LOG: ['TIMESTAMP','ID ADMIN','USERNAME','AKSI','ENTITAS','ENTITY ID','DETAIL'],
    EVENT: ['KEY','VALUE','UPDATED AT','UPDATED BY'],
    COUNTER: ['KEY','VALUE']
  }
};

/* ================= DATABASE ================= */

function db_() {
  const id = PropertiesService.getScriptProperties().getProperty(NS2.PROP_DB);
  if (!id) throw new Error('Database Season 2 belum dikonfigurasi.');
  const ss = SpreadsheetApp.openById(id);
  if (ss.getName() !== 'NGAEL SPORT - DATABASE SEASON 2') {
    throw new Error('DATABASE GUARD: Spreadsheet aktif bukan database Season 2.');
  }
  return ss;
}

function sh_(name) {
  const sh = db_().getSheetByName(name);
  if (!sh) throw new Error('Tab database tidak ditemukan: ' + name);
  return sh;
}

function rows_(name) {
  const sh = sh_(name);
  const n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2,1,n-1,sh.getLastColumn()).getValues()
    .map((values,i) => ({row:i+2,values}));
}

function lock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); }
  finally { lock.releaseLock(); }
}

function id_(prefix) {
  return prefix + '-' + Utilities.getUuid().replace(/-/g,'').slice(0,12).toUpperCase();
}

function norm_(v) {
  return String(v == null ? '' : v).trim();
}

function money_(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error('Nominal tidak valid.');
  return Math.round(n);
}

function phone_(v) {
  let p = String(v || '').trim().replace(/[\s().-]/g,'');
  if (p.indexOf('+62') === 0) p = '0' + p.slice(3);
  else if (p.indexOf('62') === 0) p = '0' + p.slice(2);
  if (!/^08\d{8,11}$/.test(p)) throw new Error('Nomor WhatsApp tidak valid.');
  return p;
}

function fmtDate_(d) {
  if (!d) return '';
  try {
    return Utilities.formatDate(
      new Date(d),
      Session.getScriptTimeZone(),
      'dd/MM/yyyy HH:mm'
    );
  } catch (e) { return ''; }
}

function dateISO_(v) {
  if (!v) return '';
  if (v instanceof Date && !isNaN(v.getTime())) {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(v);
  if (isNaN(d.getTime())) return '';
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

/* ================= SETTINGS ================= */

function eventMap_() {
  const result = {
    TICKET_PRICE: 150000,
    TICKET_QUOTA: 800,
    MIN_DP: 0,
    EVENT_NAME: 'Ngael Sport Season 2',
    EVENT_DATE: '',
    EVENT_LOCATION: 'Pelabuhan BUMD Air Putih, Bengkalis',
    DEADLINE: '',
    CURRENCY: 'IDR'
  };

  rows_('EVENT').forEach(x => {
    const key = norm_(x.values[0]);
    if (key) result[key] = x.values[1];
  });

  const price = Number(result.TICKET_PRICE);
  result.TICKET_PRICE = Number.isFinite(price) && price > 0 ? price : 150000;

  const quota = Number(result.TICKET_QUOTA);
  result.TICKET_QUOTA = Number.isFinite(quota) && quota >= 0 ? quota : 800;

  const dp = Number(result.MIN_DP);
  result.MIN_DP = Number.isFinite(dp) && dp >= 0 ? dp : 0;

  return result;
}

function getSettings(token) {
  requireRole_(token, ['SUPER_ADMIN','ADMIN','REGISTRASI','KEUANGAN','CHECKIN']);
  return eventMap_();
}

function updateSettings(token, settings) {
  const admin = requireRole_(token, ['SUPER_ADMIN']);
  if (!settings || typeof settings !== 'object') {
    throw new Error('Data pengaturan tidak valid.');
  }

  const allowed = [
    'TICKET_PRICE','TICKET_QUOTA','MIN_DP',
    'EVENT_NAME','EVENT_DATE','EVENT_LOCATION','DEADLINE'
  ];

  if (settings.TICKET_PRICE !== undefined) {
    const n = Number(settings.TICKET_PRICE);
    if (!Number.isFinite(n) || n <= 0) {
      throw new Error('Harga tiket harus lebih besar dari nol.');
    }
  }

  if (settings.TICKET_QUOTA !== undefined) {
    const n = Number(settings.TICKET_QUOTA);
    if (!Number.isInteger(n) || n < 0) {
      throw new Error('Kuota tiket tidak valid.');
    }
  }

  if (settings.MIN_DP !== undefined) {
    const n = Number(settings.MIN_DP);
    if (!Number.isFinite(n) || n < 0) {
      throw new Error('Minimal DP tidak valid.');
    }
  }

  const sh = sh_('EVENT');

  lock_(() => {
    Object.keys(settings).forEach(key => {
      if (!allowed.includes(key)) return;

      const found = rows_('EVENT').find(x => norm_(x.values[0]) === key);
      const value = settings[key] == null ? '' : settings[key];

      if (found) {
        sh.getRange(found.row,2,1,3).setValues([
          [value,new Date(),admin.username]
        ]);
      } else {
        sh.appendRow([key,value,new Date(),admin.username]);
      }
    });

    SpreadsheetApp.flush();
  });

  const saved = eventMap_();

  if (settings.TICKET_PRICE !== undefined &&
      Number(saved.TICKET_PRICE) !== Number(settings.TICKET_PRICE)) {
    throw new Error('Harga tiket gagal diverifikasi setelah penyimpanan.');
  }

  audit_(admin,'UPDATE_SETTINGS','EVENT','CONFIG',settings);

  return {
    success:true,
    settings:saved,
    message:'Pengaturan berhasil disimpan.'
  };
}

/* ================= AUTHENTICATION ================= */

function hashPin_(pin) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(pin),
    Utilities.Charset.UTF_8
  );
  return bytes.map(b => (b+256).toString(16).slice(-2)).join('');
}

function login(pin) {
  const match = rows_('ADMIN').find(x =>
    String(x.values[3]) === hashPin_(String(pin || '')) &&
    x.values[5] === true
  );

  if (!match) throw new Error('PIN admin tidak valid atau akun nonaktif.');

  const token = Utilities.getUuid() + Utilities.getUuid();

  const admin = {
    id:match.values[0],
    username:match.values[1],
    name:match.values[2],
    role:match.values[4]
  };

  CacheService.getScriptCache().put(
    'NS2_SESSION_' + token,
    JSON.stringify(admin),
    NS2.SESSION_TTL
  );

  return {success:true,token,session:token,admin};
}

function session_(token) {
  const key = 'NS2_SESSION_' + token;
  const raw = token ? CacheService.getScriptCache().get(key) : null;
  if (!raw) throw new Error('Sesi berakhir. Silakan login kembali.');
  CacheService.getScriptCache().put(key,raw,NS2.SESSION_TTL);
  return JSON.parse(raw);
}

function requireRole_(token, roles) {
  const admin = session_(token);
  if (roles && !roles.includes(admin.role)) {
    throw new Error('Akses ditolak untuk role ' + admin.role + '.');
  }
  return admin;
}

function logout(token) {
  if (token) CacheService.getScriptCache().remove('NS2_SESSION_' + token);
  return {success:true};
}

function audit_(admin,action,entity,entityId,detail) {
  sh_('AUDIT_LOG').appendRow([
    new Date(),
    admin ? admin.id : 'SYSTEM',
    admin ? admin.username : 'system',
    action,entity,entityId,
    JSON.stringify(detail || {})
  ]);
}

/* ================= REGISTRY ================= */

function reserveCodes_(count) {
  const secret = PropertiesService.getScriptProperties()
    .getProperty(NS2.PROP_REGISTRY_SECRET);

  if (!secret) throw new Error('REGISTRY_API_SECRET belum dikonfigurasi.');

  const out = [];

  for (let i=0; i<count; i++) {
    let response;

    try {
      response = UrlFetchApp.fetch(NS2.REGISTRY_API_URL,{
        method:'post',
        contentType:'application/json',
        payload:JSON.stringify({
          secret,
          action:'reserve',
          source:'MASTER'
        }),
        muteHttpExceptions:true,
        followRedirects:true
      });
    } catch (e) {
      throw new Error('Gagal menghubungi Registry: ' + e.message);
    }

    let data;
    try {
      data = JSON.parse(response.getContentText());
    } catch (e) {
      throw new Error('Respons Registry tidak valid.');
    }

    if (response.getResponseCode() < 200 ||
        response.getResponseCode() >= 300 ||
        !data || data.success !== true) {
      throw new Error(data && data.message
        ? 'Registry: ' + data.message
        : 'Reservasi ID/QR gagal.');
    }

    const d = data.data || {};
    const participantId = norm_(d.participantId);
    const qrToken = norm_(d.qrToken);

    if (!/^NS-[A-Z2-9]{7}$/.test(participantId) || !qrToken) {
      throw new Error('Format ID/QR Registry tidak sesuai.');
    }

    out.push({participantId,qrToken});
  }

  return out;
}

/* ================= PROMO ================= */

function promoList_(includeInactive) {
  return rows_('PROMO').map(x => {
    const v = x.values;

    const activeValue = String(v[9] ?? '').trim().toUpperCase();

    return {
      code: String(v[0] || '').trim().toUpperCase(),
      name: String(v[1] || '').trim(),
      type: String(v[2] || '').trim().toUpperCase(),
      value: Number(v[3]) || 0,
      minTickets: Number(v[4]) || 0,
      quota: Number(v[5]) || 0,
      used: Number(v[6]) || 0,
      start: dateISO_(v[7]),
      end: dateISO_(v[8]),
      active: (
        v[9] === true ||
        activeValue === 'TRUE' ||
        activeValue === '1' ||
        activeValue === 'AKTIF'
      ),
      priority: Number(v[10]) || 0,
      note: String(v[11] || '').trim(),
      row: x.row
    };
  }).filter(p => includeInactive || p.active);
}

function promoDateOnly_(value) {
  if (!value) return '';

  let s = String(value).trim();

  // Format ISO: YYYY-MM-DD atau YYYY-MM-DDTHH:mm:ss
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);

  if (m) {
    return [
      m[1],
      String(m[2]).padStart(2, '0'),
      String(m[3]).padStart(2, '0')
    ].join('-');
  }

  // Format DD/MM/YYYY
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);

  if (m) {
    return [
      m[3],
      String(m[2]).padStart(2, '0'),
      String(m[1]).padStart(2, '0')
    ].join('-');
  }

  return '';
}

function promoToday_() {
  return Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone(),
    'yyyy-MM-dd'
  );
}


/* =====================================================
   PROMO ENGINE - REVISI
   Satu transaksi hanya boleh memakai satu promo.
   BUY 10 GET 1 = bayar 10, terbit 11 tiket.
   ===================================================== */

function promoBuyGetY_(p) {
  const note = String(p.note || '');

  // Bisa membaca catatan seperti "GET 1 FREE" atau "GRATIS 1".
  const match = note.match(/(?:GET|GRATIS|FREE)\s*[:\-]?\s*(\d+)/i);
  const y = match ? Number(match[1]) : Number(note);

  return Math.max(1, Math.floor(y || 1));
}

function calculatePromo_(qty, subtotal, code) {
  const promoCode = String(code || '').trim().toUpperCase();
  const quantity = Number(qty) || 0;

  if (!promoCode) {
    return {
      promo: null,
      discount: 0,
      freeQty: 0
    };
  }

  // Cari promo berdasarkan kode dahulu.
  const promo = promoList_(true).find(p =>
    p.code === promoCode
  );

  if (!promo) {
    throw new Error(
      'Kode promo "' + promoCode + '" tidak ditemukan di database PROMO.'
    );
  }

  // Validasi status.
  if (!promo.active) {
    throw new Error(
      'Promo ' + promo.name + ' belum aktif. Periksa kolom ACTIVE.'
    );
  }

  // Validasi periode.
  const today = promoToday_();
  const start = promoDateOnly_(promo.start);
  const end = promoDateOnly_(promo.end);

  if (start && today < start) {
    throw new Error(
      'Promo ' + promo.name + ' belum berlaku. Mulai: ' + start
    );
  }

  if (end && today > end) {
    throw new Error(
      'Promo ' + promo.name + ' sudah berakhir pada ' + end
    );
  }

  // Validasi minimal tiket.
  if (quantity < promo.minTickets) {
    throw new Error(
      'Promo ' + promo.name +
      ' membutuhkan minimal ' + promo.minTickets +
      ' tiket. Jumlah yang dimasukkan: ' + quantity
    );
  }

  // Validasi khusus BUY X GET Y.
  if (promo.type === 'BUY_X_GET_Y') {
    const x = Math.max(1, Math.floor(promo.value || 10));

    if (quantity < x) {
      throw new Error(
        'Promo ' + promo.name +
        ' membutuhkan minimal pembelian ' + x + ' tiket.'
      );
    }
  }

  // Validasi kuota.
  if (
    promo.quota > 0 &&
    promo.used >= promo.quota
  ) {
    throw new Error(
      'Kuota promo ' + promo.name + ' sudah habis.'
    );
  }

  // Hitung promo.
  const discount = discountFor_(
    promo,
    quantity,
    Number(subtotal) || 0
  );

  const freeQty = promo.type === 'BUY_X_GET_Y'
    ? Math.floor(
        quantity / Math.max(1, Math.floor(promo.value || 10))
      ) * promoBuyGetY_(promo)
    : 0;

  return {
    promo: promo,
    discount: discount,
    freeQty: freeQty
  };
}

function discountFor_(p, qty, subtotal) {
  const unitPrice = qty > 0 ? subtotal / qty : 0;

  if (p.type === 'FIXED_PER_TICKET') {
    return Math.min(subtotal, p.value * qty);
  }

  if (p.type === 'PERCENT') {
    return Math.min(
      subtotal,
      Math.floor(subtotal * p.value / 100)
    );
  }

  if (p.type === 'FIXED_TOTAL') {
    return Math.min(subtotal, p.value);
  }

  if (p.type === 'BUY_X_GET_Y') {
    const x = Math.max(1, Math.floor(p.value || 10));
    const y = promoBuyGetY_(p);
    const freeQty = Math.floor(qty / x) * y;

    return Math.min(subtotal, freeQty * unitPrice);
  }

  return 0;
}


function incrementPromoUse_(code,qty) {
  const sh = sh_('PROMO');
  const found = rows_('PROMO').find(x =>
    String(x.values[0]).toUpperCase() === String(code).toUpperCase()
  );

  if (found) {
    sh.getRange(found.row,7).setValue((Number(found.values[6]) || 0) + qty);
  }
}

function savePromo(token,promo) {
  const admin = requireRole_(token,['SUPER_ADMIN']);

  if (!promo || typeof promo !== 'object') {
    throw new Error('Data promo tidak valid.');
  }

  const code = norm_(promo.code).toUpperCase();
  const name = norm_(promo.name);
  const type = norm_(promo.type);
  const value = money_(promo.value);

  const allowedTypes = [
    'FIXED_PER_TICKET','PERCENT','FIXED_TOTAL','BUY_X_GET_Y'
  ];

  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) {
    throw new Error('Kode promo harus 3–30 karakter: huruf, angka, _ atau -.');
  }

  if (!name) throw new Error('Nama promo wajib diisi.');
  if (!allowedTypes.includes(type)) throw new Error('Jenis promo tidak valid.');
  if (value <= 0) throw new Error('Nilai promo harus lebih besar dari nol.');
  if (type === 'PERCENT' && value > 100) {
    throw new Error('Diskon persentase maksimal 100%.');
  }

  const minTickets = Number(promo.minTickets) || 0;
  const quota = Number(promo.quota) || 0;
  const priority = Number(promo.priority) || 0;

  if (minTickets < 0 || quota < 0) {
    throw new Error('Minimal tiket dan kuota tidak boleh negatif.');
  }

  function parsePromoDate(v) {
    if (!v) return '';
    const s = String(v).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      throw new Error('Format tanggal promo tidak valid.');
    }
    const parts = s.split('-').map(Number);
    return new Date(parts[0],parts[1]-1,parts[2],12,0,0);
  }

  const start = parsePromoDate(promo.start);
  const end = parsePromoDate(promo.end);

  if (start && end && end < start) {
    throw new Error('Tanggal selesai tidak boleh sebelum tanggal mulai.');
  }

  const sh = sh_('PROMO');
  const found = rows_('PROMO').find(x =>
    String(x.values[0]).toUpperCase() === code
  );

  const used = found ? Number(found.values[6]) || 0 : 0;
  const active = promo.active === true ||
    String(promo.active).toLowerCase() === 'true';

  const row = [
    code,name,type,value,minTickets,quota,used,
    start,end,active,priority,norm_(promo.note)
  ];

  lock_(() => {
    if (found) sh.getRange(found.row,1,1,row.length).setValues([row]);
    else sh.appendRow(row);

    SpreadsheetApp.flush();
  });

  const saved = rows_('PROMO').find(x =>
    String(x.values[0]).toUpperCase() === code
  );

  if (!saved) throw new Error('Promo gagal diverifikasi setelah penyimpanan.');

  audit_(admin,'SAVE_PROMO','PROMO',code,{
    name,type,value,minTickets,quota,active
  });

  return {success:true,code,message:'Promo berhasil disimpan.'};
}

function listPromos(token) {
  requireRole_(token,['SUPER_ADMIN','ADMIN','KEUANGAN']);
  return promoList_(true);
}

/* ================= REGISTRATION ================= */


/* =====================================================
   REGISTER ORDER - REVISI
   Mendukung promo BUY X GET Y dan konfirmasi LUNAS.
   ===================================================== */

function registerOrder(token, data) {
  const admin = requireRole_(token, [
    'SUPER_ADMIN',
    'ADMIN',
    'REGISTRASI'
  ]);

  if (!data || typeof data !== 'object') {
    throw new Error('Data pendaftaran kosong.');
  }

  const name = norm_(data.name);
  const phone = phone_(data.phone);
  const paidQty = Number(data.quantity);
  const promoCode = norm_(data.promoCode);

  if (!name || name.length > 100) {
    throw new Error('Nama wajib diisi.');
  }

  if (!Number.isInteger(paidQty) || paidQty < 1 || paidQty > 100) {
    throw new Error('Jumlah tiket berbayar harus 1–100.');
  }

  const confirmPaid =
    data.confirmPaid === true ||
    String(data.confirmPaid).toLowerCase() === 'true';

  const paymentMethod = norm_(data.paymentMethod) || 'TRANSFER';
  const paymentReference = norm_(data.paymentReference);
  const note = norm_(data.note);

  return lock_(() => {
    const ev = eventMap_();
    const price = money_(
      ev.TICKET_PRICE || NS2.DEFAULT_TICKET_PRICE
    );

    // Hitung satu promo yang dipilih.
    const promoResult = calculatePromo_(
      paidQty,
      price * paidQty,
      promoCode
    );

    const freeQty = promoResult.freeQty || 0;
    const issuedQty = paidQty + freeQty;

    // Kuota event menghitung seluruh tiket yang diterbitkan.
    const ticketRows = rows_('TIKET');
    const sold = ticketRows.filter(
      x => String(x.values[8]) !== 'DIBATALKAN'
    ).length;

    const quota = Number(ev.TICKET_QUOTA) || 0;

    if (quota > 0 && sold + issuedQty > quota) {
      throw new Error(
        'Kuota tiket tidak mencukupi. Sisa: ' +
        Math.max(0, quota - sold) + ' tiket.'
      );
    }

    // Subtotal mencakup tiket berbayar dan gratis.
    const subtotal = price * issuedQty;
    const discount = promoResult.discount;
    const total = Math.max(0, subtotal - discount);

    // Status pembayaran ditentukan saat order dibuat.
    const paid = confirmPaid || total === 0 ? total : 0;
    const balance = Math.max(0, total - paid);
    const status = balance === 0 ? 'LUNAS' : 'BELUM BAYAR';

    // Reservasi kode sebanyak seluruh tiket yang diterbitkan.
    const codes = reserveCodes_(issuedQty);

    if (!codes || codes.length !== issuedQty) {
      throw new Error('Gagal mendapatkan seluruh kode tiket.');
    }

    const participantId = codes[0].participantId;
    const transactionId = id_('TRX');

    sh_('PESERTA').appendRow([
      participantId,
      new Date(),
      name,
      phone,
      'AKTIF',
      '',
      new Date()
    ]);

    const ticketSheet = sh_('TIKET');

    const isBuyGet = promoResult.promo &&
      promoResult.promo.type === 'BUY_X_GET_Y';

    const normalDiscountPerTicket = paidQty > 0
      ? Math.floor(discount / paidQty)
      : 0;

    codes.forEach((c, i) => {
      let ticketDiscount = 0;

      if (isBuyGet) {
        // Tiket setelah jumlah berbayar adalah tiket gratis.
        ticketDiscount = i >= paidQty ? price : 0;
      } else if (i < paidQty) {
        // Sebarkan diskon promo biasa ke tiket berbayar.
        ticketDiscount = i === paidQty - 1
          ? discount - normalDiscountPerTicket * (paidQty - 1)
          : normalDiscountPerTicket;
      }

      const finalPrice = Math.max(0, price - ticketDiscount);

      ticketSheet.appendRow([
        id_('TKT'),
        participantId,
        transactionId,
        c.qrToken,
        i + 1,
        price,
        ticketDiscount,
        finalPrice,
        status === 'LUNAS' ? 'AKTIF' : 'MENUNGGU PEMBAYARAN',
        'BELUM HADIR',
        '',
        new Date()
      ]);
    });

    // Simpan transaksi.
    sh_('TRANSAKSI').appendRow([
      transactionId,
      new Date(),
      participantId,
      name,
      phone,
      issuedQty,
      subtotal,
      discount,
      total,
      paid,
      balance,
      status,
      promoResult.promo ? promoResult.promo.code : '',
      note,
      new Date()
    ]);

    // Jika LUNAS, catat pembayaran secara otomatis.
    if (status === 'LUNAS' && total > 0) {
      sh_('PEMBAYARAN').appendRow([
        id_('PAY'),
        transactionId,
        new Date(),
        'PELUNASAN',
        total,
        paymentMethod,
        paymentReference,
        admin.username,
        'TERVERIFIKASI',
        'Konfirmasi pembayaran saat pendaftaran. ' + note
      ]);
    }

    // Kuota promo menghitung tiket berbayar.
    if (promoResult.promo) {
      incrementPromoUse_(promoResult.promo.code, paidQty);
    }

    audit_(
      admin,
      'CREATE_ORDER',
      'TRANSAKSI',
      transactionId,
      {
        participantId: participantId,
        paidQuantity: paidQty,
        freeQuantity: freeQty,
        issuedQuantity: issuedQty,
        subtotal: subtotal,
        discount: discount,
        total: total,
        status: status,
        promo: promoResult.promo
          ? promoResult.promo.code
          : ''
      }
    );

    return {
      success: true,
      participantId: participantId,
      transactionId: transactionId,
      paidQuantity: paidQty,
      freeQuantity: freeQty,
      quantity: issuedQty,
      subtotal: subtotal,
      discount: discount,
      total: total,
      paid: paid,
      balance: balance,
      status: status,
      paymentStatus: status,
      canDownloadTicket: status === 'LUNAS',
      invoice: getInvoiceData_(transactionId)
    };
  });
}


/* ================= INVOICE / TRANSACTION ================= */

function getInvoiceData_(transactionId) {
  const t = rows_('TRANSAKSI').find(x =>
    String(x.values[0]) === String(transactionId)
  );

  if (!t) throw new Error('Transaksi tidak ditemukan.');

  const v = t.values;

  return {
    transactionId:v[0],
    date:fmtDate_(v[1]),
    participantId:v[2],
    name:v[3],
    phone:v[4],
    quantity:v[5],
    subtotal:v[6],
    discount:v[7],
    total:v[8],
    paid:v[9],
    balance:v[10],
    status:v[11],
    promo:v[12]
  };
}

function getInvoice(token,transactionId) {
  requireRole_(token,['SUPER_ADMIN','ADMIN','REGISTRASI','KEUANGAN']);
  return getInvoiceData_(transactionId);
}

function listTransactions(token) {
  requireRole_(token,['SUPER_ADMIN','ADMIN','REGISTRASI','KEUANGAN']);

  return rows_('TRANSAKSI').map(x => {
    const v = x.values;

    return {
      transactionId:String(v[0] || ''),
      date:fmtDate_(v[1]),
      participantId:String(v[2] || ''),
      name:String(v[3] || ''),
      phone:String(v[4] || ''),
      quantity:Number(v[5]) || 0,
      subtotal:Number(v[6]) || 0,
      discount:Number(v[7]) || 0,
      total:Number(v[8]) || 0,
      paid:Number(v[9]) || 0,
      balance:Number(v[10]) || 0,
      status:String(v[11] || 'BELUM BAYAR'),
      promo:String(v[12] || '')
    };
  }).reverse();
}

function getPaymentHistory(token,transactionId) {
  requireRole_(token,['SUPER_ADMIN','ADMIN','KEUANGAN']);

  const id = norm_(transactionId);
  if (!id) throw new Error('ID transaksi wajib diisi.');

  const trx = rows_('TRANSAKSI').find(x =>
    String(x.values[0]) === id
  );

  if (!trx) throw new Error('Transaksi tidak ditemukan.');

  return rows_('PEMBAYARAN')
    .filter(x => String(x.values[1]) === id)
    .map(x => {
      const v = x.values;

      return {
        paymentId:String(v[0] || ''),
        transactionId:String(v[1] || ''),
        date:fmtDate_(v[2]),
        kind:String(v[3] || ''),
        amount:Number(v[4]) || 0,
        method:String(v[5] || ''),
        reference:String(v[6] || ''),
        verifiedBy:String(v[7] || ''),
        status:String(v[8] || ''),
        note:String(v[9] || '')
      };
    }).reverse();
}

/* ================= PAYMENT ================= */

function addPayment(token,data) {
  const admin = requireRole_(token,['SUPER_ADMIN','ADMIN','KEUANGAN']);

  const trxId = norm_(data && data.transactionId);
  const amount = money_(data && data.amount);
  const kind = norm_(data && data.kind) || 'PEMBAYARAN';

  if (!trxId || amount <= 0) {
    throw new Error('Transaksi dan nominal pembayaran wajib diisi.');
  }

  return lock_(() => {
    const sh = sh_('TRANSAKSI');
    const t = rows_('TRANSAKSI').find(x =>
      String(x.values[0]) === trxId
    );

    if (!t) throw new Error('Transaksi tidak ditemukan.');

    const v = t.values;
    const balance = Number(v[10]) || 0;

    if (v[11] === 'LUNAS' || balance <= 0) {
      throw new Error('Transaksi sudah lunas.');
    }

    if (amount > balance) {
      throw new Error('Pembayaran melebihi sisa tagihan.');
    }

    const newPaid = (Number(v[9]) || 0) + amount;
    const newBalance = Math.max(0,Number(v[8]) - newPaid);
    const status = newBalance === 0 ? 'LUNAS' : 'DP';

    sh_('PEMBAYARAN').appendRow([
      id_('PAY'),
      trxId,
      new Date(),
      kind,
      amount,
      norm_(data.method) || 'TUNAI',
      norm_(data.reference),
      admin.username,
      'TERVERIFIKASI',
      norm_(data.note)
    ]);

    sh.getRange(t.row,10,1,6).setValues([[
      newPaid,
      newBalance,
      status,
      v[12],
      v[13],
      new Date()
    ]]);

    if (status === 'LUNAS') {
      const ticketSh = sh_('TIKET');
      rows_('TIKET')
        .filter(x => String(x.values[2]) === trxId)
        .forEach(x => ticketSh.getRange(x.row,9).setValue('AKTIF'));
    }

    SpreadsheetApp.flush();

    audit_(admin,'ADD_PAYMENT','TRANSAKSI',trxId,{
      amount,kind,status
    });

    return {
      success:true,
      transactionId:trxId,
      paid:newPaid,
      balance:newBalance,
      status,
      canDownloadTicket:status === 'LUNAS'
    };
  });
}

/* ================= PARTICIPANTS / TICKETS ================= */

function listParticipants(token) {
  requireRole_(token,[
    'SUPER_ADMIN','ADMIN','REGISTRASI','KEUANGAN','CHECKIN'
  ]);

  const people = rows_('PESERTA');
  const trxs = rows_('TRANSAKSI');
  const tickets = rows_('TIKET');

  return people.map(p => {
    const v = p.values;
    const tx = trxs.filter(t => String(t.values[2]) === String(v[0]));
    const ticketCount = tickets.filter(t =>
      String(t.values[1]) === String(v[0])
    ).length;

    const paid = tx.reduce((s,t) => s + (Number(t.values[9]) || 0),0);
    const balance = tx.reduce((s,t) => s + (Number(t.values[10]) || 0),0);

    return {
      id:v[0],
      date:fmtDate_(v[1]),
      name:v[2],
      phone:v[3],
      status:v[4],
      ticketCount,
      paid,
      balance,
      payment:balance === 0 && tx.length
        ? 'LUNAS'
        : paid ? 'DP' : 'BELUM BAYAR'
    };
  }).reverse();
}

function getParticipant(token,participantId) {
  requireRole_(token,['SUPER_ADMIN','ADMIN','REGISTRASI','KEUANGAN']);

  const p = rows_('PESERTA').find(x =>
    String(x.values[0]) === String(participantId)
  );

  if (!p) throw new Error('Peserta tidak ditemukan.');

  const transactions = rows_('TRANSAKSI')
    .filter(x => String(x.values[2]) === String(participantId))
    .map(x => getInvoiceData_(x.values[0]));

  const tickets = rows_('TIKET')
    .filter(x => String(x.values[1]) === String(participantId))
    .map(x => ticketPublic_(x.values));

  return {
    id:p.values[0],
    date:fmtDate_(p.values[1]),
    name:p.values[2],
    phone:p.values[3],
    status:p.values[4],
    note:p.values[5],
    transactions,
    tickets
  };
}

function editParticipant(token,data) {
  const admin = requireRole_(token,['SUPER_ADMIN','ADMIN','REGISTRASI']);

  const id = norm_(data && data.id);
  const name = norm_(data && data.name);
  const phone = phone_(data && data.phone);

  if (!id || !name || name.length > 100) {
    throw new Error('ID dan nama peserta wajib diisi.');
  }

  const p = rows_('PESERTA').find(x =>
    String(x.values[0]) === id
  );

  if (!p) throw new Error('Peserta tidak ditemukan.');

  sh_('PESERTA').getRange(p.row,3,1,5).setValues([[
    name,phone,p.values[4],norm_(data.note),new Date()
  ]]);

  audit_(admin,'EDIT_PARTICIPANT','PESERTA',id,{name,phone});
  return {success:true};
}

function ticketPublic_(v) {
  return {
    ticketId:v[0],
    participantId:v[1],
    transactionId:v[2],
    qr:v[3],
    number:v[4],
    price:v[7],
    status:v[8],
    attendance:v[9],
    checkinAt:fmtDate_(v[10])
  };
}

function getTicketsForTransaction(token,transactionId) {
  requireRole_(token,['SUPER_ADMIN','ADMIN','REGISTRASI','KEUANGAN']);

  const trx = rows_('TRANSAKSI').find(x =>
    String(x.values[0]) === String(transactionId)
  );

  if (!trx) throw new Error('Transaksi tidak ditemukan.');
  if (String(trx.values[11]) !== 'LUNAS') {
    throw new Error('E-ticket hanya tersedia setelah transaksi LUNAS.');
  }

  return rows_('TIKET')
    .filter(x => String(x.values[2]) === String(transactionId))
    .map(x => ticketPublic_(x.values));
}

function updateTicketQuantity(token,transactionId,newQty,reason) {
  const admin = requireRole_(token,['SUPER_ADMIN']);
  const qty = Number(newQty);

  if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
    throw new Error('Jumlah tiket tidak valid.');
  }

  return lock_(() => {
    const trx = rows_('TRANSAKSI').find(x =>
      String(x.values[0]) === String(transactionId)
    );

    if (!trx) throw new Error('Transaksi tidak ditemukan.');

    const v = trx.values;
    const old = Number(v[5]);

    if (qty === old) return {success:true,unchanged:true};

    if (qty < old) {
      throw new Error('Pengurangan tiket otomatis dinonaktifkan demi menjaga QR yang sudah diterbitkan.');
    }

    const extra = qty - old;
    const price = old ? Number(v[6])/old : Number(eventMap_().TICKET_PRICE);
    const codes = reserveCodes_(extra);
    const ticketSh = sh_('TIKET');

    codes.forEach((c,i) => {
      ticketSh.appendRow([
        id_('TKT'),v[2],transactionId,c.qrToken,old+i+1,
        price,0,price,'MENUNGGU PEMBAYARAN','BELUM HADIR','',new Date()
      ]);
    });

    const add = price * extra;
    const total = Number(v[8]) + add;
    const balance = Number(v[10]) + add;
    const paid = Number(v[9]) || 0;
    const status = balance <= 0 ? 'LUNAS' : (paid > 0 ? 'DP' : 'BELUM BAYAR');

    sh_('TRANSAKSI').getRange(trx.row,6,1,10).setValues([[
      qty,
      Number(v[6])+add,
      v[7],
      total,
      paid,
      balance,
      status,
      v[12],
      v[13],
      new Date()
    ]]);

    audit_(admin,'INCREASE_TICKET_QUANTITY','TRANSAKSI',transactionId,{
      old,qty,reason
    });

    return {success:true,quantity:qty,total,balance};
  });
}

/* ================= ADMIN MANAGEMENT ================= */

function createAdmin(token,data) {
  const admin = requireRole_(token,['SUPER_ADMIN']);

  const username = norm_(data.username).toLowerCase();
  const name = norm_(data.name);
  const pin = String(data.pin || '');
  const role = norm_(data.role);

  if (!/^[a-z0-9._-]{3,30}$/.test(username) || !name || pin.length < 6) {
    throw new Error('Username, nama, atau PIN tidak memenuhi syarat.');
  }

  if (!['ADMIN','REGISTRASI','KEUANGAN','CHECKIN'].includes(role)) {
    throw new Error('Role tidak valid.');
  }

  if (rows_('ADMIN').some(x =>
    String(x.values[1]).toLowerCase() === username
  )) {
    throw new Error('Username sudah digunakan.');
  }

  const id = id_('ADM');

  sh_('ADMIN').appendRow([
    id,username,name,hashPin_(pin),role,true,new Date()
  ]);

  audit_(admin,'CREATE_ADMIN','ADMIN',id,{username,role});
  return {success:true,id};
}

function listAdmins(token) {
  requireRole_(token,['SUPER_ADMIN']);

  return rows_('ADMIN').map(x => ({
    id:x.values[0],
    username:x.values[1],
    name:x.values[2],
    role:x.values[4],
    active:x.values[5] === true
  }));
}

function setAdminActive(token,id,active) {
  const admin = requireRole_(token,['SUPER_ADMIN']);

  const r = rows_('ADMIN').find(x => String(x.values[0]) === String(id));
  if (!r) throw new Error('Admin tidak ditemukan.');

  if (r.values[4] === 'SUPER_ADMIN' && active !== true) {
    throw new Error('Akun SUPER ADMIN tidak dapat dinonaktifkan.');
  }

  sh_('ADMIN').getRange(r.row,6).setValue(active === true);

  audit_(admin,'SET_ADMIN_ACTIVE','ADMIN',id,{active:active === true});
  return {success:true};
}

/* ================= DASHBOARD ================= */

function dashboard(token) {
  requireRole_(token,[
    'SUPER_ADMIN','ADMIN','REGISTRASI','KEUANGAN','CHECKIN'
  ]);

  const trxs = rows_('TRANSAKSI');
  const tickets = rows_('TIKET');
  const people = rows_('PESERTA');

  return {
    participants:people.length,
    transactions:trxs.length,
    tickets:tickets.filter(x => x.values[8] !== 'DIBATALKAN').length,
    paid:trxs.filter(x => x.values[11] === 'LUNAS').length,
    unpaid:trxs.filter(x => x.values[11] === 'BELUM BAYAR').length,
    dp:trxs.filter(x => x.values[11] === 'DP').length,
    checkedIn:tickets.filter(x => x.values[9] === 'SUDAH HADIR').length,
    revenue:trxs.reduce((s,x) => s+(Number(x.values[9]) || 0),0),
    outstanding:trxs.reduce((s,x) => s+(Number(x.values[10]) || 0),0)
  };
}

/* ================= CHECK-IN / SCANNER ================= */

function checkIn(token,qr) {
  const admin = requireRole_(token,['SUPER_ADMIN','ADMIN','CHECKIN']);
  const code = norm_(qr);

  if (!code) return {success:false,message:'QR kosong.'};

  return lock_(() => {
    const found = rows_('TIKET').find(x => String(x.values[3]) === code);

    if (!found) return {success:false,message:'QR TIDAK TERDAFTAR.'};

    const v = found.values;
    const trx = rows_('TRANSAKSI').find(x =>
      String(x.values[0]) === String(v[2])
    );

    if (!trx || String(trx.values[11]) !== 'LUNAS') {
      return {success:false,message:'DITOLAK: TIKET BELUM LUNAS.'};
    }

    if (String(v[8]) !== 'AKTIF') {
      return {success:false,message:'TIKET TIDAK AKTIF.'};
    }

    if (String(v[9]) === 'SUDAH HADIR') {
      return {success:false,message:'QR SUDAH PERNAH DIGUNAKAN.'};
    }

    const now = new Date();

    sh_('TIKET').getRange(found.row,10,1,2).setValues([[
      'SUDAH HADIR',now
    ]]);

    audit_(admin,'CHECK_IN','TIKET',v[0],{
      participantId:v[1],transactionId:v[2]
    });

    return {
      success:true,
      message:'CHECK-IN BERHASIL',
      name:trx.values[3],
      id:v[1],
      ticketId:v[0]
    };
  });
}

function doGet(e) {
  const p = e && e.parameter ? e.parameter : {};
  if (p.action) return scannerJsonp_(p);

  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle(NS2.APP_NAME)
    .addMetaTag('viewport','width=device-width, initial-scale=1');
}

function scannerJsonp_(p) {
  const cb = String(p.callback || '');

  if (!/^[A-Za-z_$][0-9A-Za-z_$]*(?:\.[A-Za-z_$][0-9A-Za-z_$]*)*$/.test(cb)) {
    return ContentService.createTextOutput('/* invalid callback */')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  let result;

  try {
    const action = String(p.action).toLowerCase();

    if (action === 'login') result = login(p.pin);
    else if (action === 'checkin') result = checkIn(p.session,p.qr);
    else result = {success:false,message:'Aksi tidak dikenal.'};

  } catch (err) {
    result = {success:false,message:err.message || 'Server error'};
  }

  return ContentService.createTextOutput(
    cb + '(' + JSON.stringify(result) + ');'
  ).setMimeType(ContentService.MimeType.JAVASCRIPT);
}

/* ================= API ROUTER ================= */

function api_(token,action,payload) {
  payload = payload || {};

  switch (action) {
    case 'login': return login(payload.pin);
    case 'logout': return logout(token);
    case 'dashboard': return dashboard(token);
    case 'listParticipants': return listParticipants(token);
    case 'getParticipant': return getParticipant(token,payload.id);
    case 'registerOrder': return registerOrder(token,payload);
    case 'addPayment': return addPayment(token,payload);
    case 'getInvoice': return getInvoice(token,payload.transactionId);
    case 'getTickets': return getTicketsForTransaction(token,payload.transactionId);
    case 'editParticipant': return editParticipant(token,payload);
    case 'updateTicketQuantity':
      return updateTicketQuantity(token,payload.transactionId,payload.quantity,payload.reason);
    case 'listTransactions': return listTransactions(token);
    case 'getPaymentHistory':
      return getPaymentHistory(token,payload.transactionId);
    case 'listPromos': return listPromos(token);
    case 'savePromo': return savePromo(token,payload);
    case 'getSettings': return getSettings(token);
    case 'updateSettings': return updateSettings(token,payload);
    case 'createAdmin': return createAdmin(token,payload);
    case 'listAdmins': return listAdmins(token);
    case 'setAdminActive':
      return setAdminActive(token,payload.id,payload.active);
    default:
      throw new Error('API action tidak dikenal: ' + action);
  }
}

function api(token,action,payload) {
  try {
    return {
      success:true,
      data:api_(token,action,payload || {})
    };
  } catch (err) {
    return {
      success:false,
      message:err && err.message ? err.message : String(err)
    };
  }
}

/* ================= DIAGNOSTIC ================= */

function healthCheck() {
  const ss = db_();

  return {
    success:true,
    app:NS2.APP_NAME,
    database:ss.getName(),
    spreadsheetId:ss.getId(),
    sheets:ss.getSheets().map(s => s.getName())
  };
}



/* =========================================================
   NGAEL SPORT SEASON 2 - RPC TAMBAHAN
   Riwayat pembayaran, dropdown promo, dan preview harga
   ========================================================= */

function listTransactions(token) {
  requireRole_(token, [
    'SUPER_ADMIN', 'ADMIN', 'REGISTRASI', 'KEUANGAN'
  ]);

  return rows_('TRANSAKSI').map(x => {
    const v = x.values;
    return {
      transactionId: v[0],
      date: fmtDate_(v[1]),
      participantId: v[2],
      name: v[3],
      phone: v[4],
      quantity: Number(v[5]) || 0,
      subtotal: Number(v[6]) || 0,
      discount: Number(v[7]) || 0,
      total: Number(v[8]) || 0,
      paid: Number(v[9]) || 0,
      balance: Number(v[10]) || 0,
      status: v[11],
      promo: v[12] || ''
    };
  }).reverse();
}

function getPaymentHistory(token, transactionId) {
  requireRole_(token, ['SUPER_ADMIN', 'ADMIN', 'KEUANGAN']);

  const id = norm_(transactionId);
  if (!id) throw new Error('ID transaksi wajib diisi.');

  const trx = rows_('TRANSAKSI').find(
    x => String(x.values[0]) === id
  );

  if (!trx) throw new Error('Transaksi tidak ditemukan.');

  const payments = rows_('PEMBAYARAN')
    .filter(x => String(x.values[1]) === id)
    .map(x => ({
      paymentId: x.values[0],
      transactionId: x.values[1],
      date: fmtDate_(x.values[2]),
      kind: x.values[3],
      amount: Number(x.values[4]) || 0,
      method: x.values[5],
      reference: x.values[6],
      verifiedBy: x.values[7],
      status: x.values[8],
      note: x.values[9]
    }))
    .reverse();

  return {
    transactionId: id,
    total: Number(trx.values[8]) || 0,
    paid: Number(trx.values[9]) || 0,
    balance: Number(trx.values[10]) || 0,
    status: trx.values[11],
    payments: payments
  };
}

function listActivePromos(token) {
  requireRole_(token, [
    'SUPER_ADMIN', 'ADMIN', 'REGISTRASI', 'KEUANGAN'
  ]);

  return promoList_(false).filter(p => {
    const now = new Date();

    if (p.start && new Date(p.start) > now) return false;
    if (p.end && new Date(p.end) < now) return false;
    if (p.quota > 0 && p.used >= p.quota) return false;

    return true;
  });
}

function getPromoPreview(token, quantity, promoCode) {
  requireRole_(token, [
    'SUPER_ADMIN', 'ADMIN', 'REGISTRASI'
  ]);

  const qty = Number(quantity);

  if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
    throw new Error('Jumlah tiket tidak valid.');
  }

  const ev = eventMap_();
  const price = money_(
    ev.TICKET_PRICE || NS2.DEFAULT_TICKET_PRICE
  );

  const subtotal = price * qty;
  const code = norm_(promoCode);

  const result = calculatePromo_(qty, subtotal, code);

  return {
    price: price,
    quantity: qty,
    subtotal: subtotal,
    promoCode: result.promo ? result.promo.code : '',
    promoName: result.promo ? result.promo.name : '',
    discount: result.discount,
    total: Math.max(0, subtotal - result.discount)
  };
}


/* =====================================================
   PROMO DATABASE ACCESS
   ===================================================== */

function listActivePromos(token) {
  requireRole_(token, [
    'SUPER_ADMIN',
    'ADMIN',
    'REGISTRASI',
    'KEUANGAN'
  ]);

  // Baca langsung dari sheet PROMO.
  const promos = promoList_(true);

  return promos
    .filter(p => p.active === true)
    .map(p => ({
      code: String(p.code || ''),
      name: String(p.name || ''),
      type: String(p.type || ''),
      value: Number(p.value) || 0,
      minTickets: Number(p.minTickets) || 0,
      quota: Number(p.quota) || 0,
      used: Number(p.used) || 0,
      start: p.start || '',
      end: p.end || '',
      active: true,
      note: String(p.note || '')
    }));
}

function getPromoPreview(token, quantity, promoCode) {
  requireRole_(token, [
    'SUPER_ADMIN',
    'ADMIN',
    'REGISTRASI'
  ]);

  const qty = Number(quantity);

  if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
    throw new Error('Jumlah tiket harus 1 sampai 100.');
  }

  const ev = eventMap_();
  const price = money_(
    ev.TICKET_PRICE || NS2.DEFAULT_TICKET_PRICE
  );

  const result = calculatePromo_(
    qty,
    price * qty,
    promoCode
  );

  const freeQty = result.freeQty || 0;
  const issuedQty = qty + freeQty;

  // Subtotal memperhitungkan semua tiket yang diterbitkan.
  const subtotal = issuedQty * price;
  const discount = result.discount;
  const total = Math.max(0, subtotal - discount);

  return {
    paidQuantity: qty,
    freeQuantity: freeQty,
    issuedQuantity: issuedQty,
    price: price,
    subtotal: subtotal,
    discount: discount,
    total: total,
    promoCode: result.promo ? result.promo.code : '',
    promoName: result.promo ? result.promo.name : ''
  };
}



/* =========================================================
   PWA TRANSPORT ADAPTER — mempertahankan fungsi dan database Season 2
   Request JSON: {"method":"namaFungsi","args":[...]}.
   Semua otorisasi tetap diperiksa oleh fungsi backend asli.
   ========================================================= */
function pwaDispatch_(method,args) {
  args = Array.isArray(args) ? args : [];
  var token = String(args[0] || '');
  switch (String(method || '')) {
    case 'login': return login(args[0]);
    case 'logout': return logout(token);
    case 'dashboard': return dashboard(token);
    case 'getSettings': return getSettings(token);
    case 'updateSettings': return updateSettings(token,args[1] || {});
    case 'listActivePromos': return listActivePromos(token);
    case 'getPromoPreview': return getPromoPreview(token,args[1],args[2]);
    case 'registerOrder': return registerOrder(token,args[1] || {});
    case 'listParticipants': return listParticipants(token);
    case 'getParticipant': return getParticipant(token,args[1]);
    case 'editParticipant': return editParticipant(token,args[1] || {});
    case 'listTransactions': return listTransactions(token);
    case 'addPayment': return addPayment(token,args[1] || {});
    case 'getPaymentHistory': return getPaymentHistory(token,args[1]);
    case 'listPromos': return listPromos(token);
    case 'savePromo': return savePromo(token,args[1] || {});
    case 'listAdmins': return listAdmins(token);
    case 'createAdmin': return createAdmin(token,args[1] || {});
    case 'setAdminActive': return setAdminActive(token,args[1],args[2]);
    case 'getInvoice': return getInvoice(token,args[1]);
    case 'getTicketsForTransaction': return getTicketsForTransaction(token,args[1]);
    case 'checkIn': return checkIn(token,args[1]);
    default: throw new Error('Aksi PWA tidak dikenal: ' + String(method || ''));
  }
}

function doPost(e) {
  var output;
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    if (raw.length > 1000000) throw new Error('Request terlalu besar.');
    var request = JSON.parse(raw);
    var data = pwaDispatch_(request.method,request.args);
    output = {success:true,data:data};
  } catch (err) {
    output = {success:false,message:err && err.message ? err.message : String(err)};
  }
  return ContentService.createTextOutput(JSON.stringify(output))
    .setMimeType(ContentService.MimeType.JSON);
}
