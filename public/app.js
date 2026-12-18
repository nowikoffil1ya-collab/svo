(function () {
  const $  = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);

  const BRANCHES   = ['Некст', 'Ровесник', 'Спарта', 'Волжский'];
  const TIME_SLOTS = ['10:00', '12:30', '15:00'];
  const NAME_RE    = /^[А-Яа-яЁёA-Za-z\-\s]+$/;
  const PHONE_RE   = /^8\d{10}$/;

  const COLUMNS = [
    { key: 'comments',     label: 'Комментарии',       type: 'text' },
    { key: 'branch',       label: 'Филиал',            type: 'select', options: BRANCHES },
    { key: 'age_group',    label: 'Возрастная группа', type: 'select', options: ['Средняя', 'Старшая'] },
    { key: 'child_name',   label: 'Имя ребенка',       type: 'text' },
    { key: 'child_age',    label: 'Возраст ученика',   type: 'text' },
    { key: 'parent_name',  label: 'Имя родителя',      type: 'text' },
    { key: 'parent_phone', label: 'Телефон родителя',  type: 'text' },
    { key: 'date',         label: 'Дата',              type: 'text' },
    { key: 'time',         label: 'Время',             type: 'select', options: TIME_SLOTS },
    { key: 'created_info', label: 'Создал / Создана',  type: 'text' },
    { key: 'updated_info', label: 'Изменил / Изменена',type: 'text' }
  ];

  const state = {
    user: null,
    applications: [],
    sort: { key: 'date', dir: 'asc' },
    filters: {},
    editingId: null
  };

  /* ================= PWA ================= */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  let deferredPrompt = null;
  const installBtn = $('#installBtn');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (installBtn) installBtn.classList.remove('hidden');
  });

  if (installBtn) {
    installBtn.addEventListener('click', async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      await deferredPrompt.userChoice.catch(() => {});
      deferredPrompt = null;
      installBtn.classList.add('hidden');
    });
  }

  window.addEventListener('appinstalled', () => {
    if (installBtn) installBtn.classList.add('hidden');
  });

  /* ================= Логотип только на входе ================= */
  function applyLogo(url) {
    const img = $('#loginLogoImg');
    if (img) img.src = url || '/icon.svg';
    const fav = $('#faviconLink');
    if (fav) fav.href = url || '/favicon.ico';
  }

  async function loadLogo() {
    try {
      const data = await api('/api/logo');
      applyLogo(data.url);
    } catch {
      applyLogo('/icon.svg');
    }
  }

  /* ================= API ================= */
  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Ошибка сервера');
    return data;
  }

  /* ================= Авто-группа ================= */
  function groupByAge(age) {
    const a = Number(age);
    if (!Number.isInteger(a)) return '';
    if (a >= 7 && a <= 12) return 'Средняя';
    if (a >= 13 && a <= 18) return 'Старшая';
    return '';
  }

  /* ================= Телефон: авто-8 ================= */
  function normalizePhone(raw) {
    let d = String(raw || '').replace(/\D/g, '');
    if (!d) return '8';
    if (d[0] === '7') d = '8' + d.slice(1);
    else if (d[0] !== '8') d = '8' + d;
    return d.slice(0, 11);
  }

  const phoneInput = $('#parentPhone');
  phoneInput.addEventListener('focus', () => {
    if (!phoneInput.value) phoneInput.value = '8';
  });
  phoneInput.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' && phoneInput.value === '8') {
      e.preventDefault();
    }
  });
  phoneInput.addEventListener('input', (e) => {
    e.target.value = normalizePhone(e.target.value);
  });

  /* ================= Форматирование (локальный часовой пояс) ================= */
  const fmtISO = (d) =>
    `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

  const fmtRuDate = (iso) => {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${d}.${m}.${y}`;
  };

  function fmtDateTime(val) {
    if (!val) return '';
    let iso = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(iso)) {
      iso = iso.replace(' ', 'T') + 'Z';
    }
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(val);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ` +
           `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  const createdInfo = (row) =>
    `${row.created_by || '—'} • ${fmtDateTime(row.created_at)}`;

  const updatedInfo = (row) =>
    (!row.updated_by && !row.updated_at)
      ? '—'
      : `${row.updated_by || '—'} • ${fmtDateTime(row.updated_at)}`;

  /* ================= Виды ================= */
  function showView(name) {
    $('#loginView').classList.toggle('hidden', name !== 'login');
    $('#appView').classList.toggle('hidden', name !== 'app');
  }

  function showSection(name) {
    $('#formSection').classList.toggle('hidden', name !== 'form');
    $('#dbSection').classList.toggle('hidden', name !== 'db');
    $('#showFormBtn').classList.toggle('active', name === 'form');
    $('#showDbBtn').classList.toggle('active', name === 'db');
    if (name === 'db') loadApplications();
  }

  /* ================= Авторизация ================= */
  async function checkAuth() {
    try {
      const me = await api('/api/me');
      if (me.loggedIn) {
        state.user = me.username;
        $('#currentUser').textContent = me.username;
        showView('app');
        showSection('form');
      } else {
        showView('login');
      }
    } catch {
      showView('login');
    }
  }

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#loginError');
    errEl.textContent = '';
    try {
      const data = await api('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          username: $('#loginUsername').value.trim(),
          password: $('#loginPassword').value
        })
      });
      state.user = data.username;
      $('#currentUser').textContent = data.username;
      showView('app');
      showSection('form');
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST' }); } catch {}
    state.user = null;
    $('#loginPassword').value = '';
    showView('login');
  });

  $('#showFormBtn').addEventListener('click', () => {
    if (!state.editingId) resetFormToCreate();
    showSection('form');
  });
  $('#showDbBtn').addEventListener('click', () => showSection('db'));

  /* ================= Форма ================= */
  function populateBranches() {
    $('#branch').innerHTML =
      '<option value="">Выберите филиал</option>' +
      BRANCHES.map(b => `<option value="${b}">${b}</option>`).join('');
  }

  function populateTimes(selected = null) {
    $('#time').innerHTML =
      '<option value="">Выберите время</option>' +
      TIME_SLOTS.map(t => `<option value="${t}" ${t === selected ? 'selected' : ''}>${t}</option>`).join('');
  }

  function populateAges(selectedAge = null) {
    const sel = $('#childAge');
    let html = '<option value="">Выберите возраст</option>';
    for (let a = 7; a <= 18; a++) {
      html += `<option value="${a}" ${Number(selectedAge) === a ? 'selected' : ''}>${a} лет</option>`;
    }
    sel.innerHTML = html;
    updateGroupFromAge();
  }

  function updateGroupFromAge() {
    const age = Number($('#childAge').value);
    $('#ageGroup').value = groupByAge(age) || '';
  }

  function getSundays(extraDate = null) {
    const now = new Date();
    now.setHours(0, 0, 0, 0);

    const end = new Date(now);
    end.setMonth(end.getMonth() + 12);

    const d = new Date(now);
    d.setDate(d.getDate() + (7 - d.getDay()) % 7);

    const res = [];
    while (d <= end) {
      res.push(new Date(d));
      d.setDate(d.getDate() + 7);
    }

    if (extraDate && !res.some(x => fmtISO(x) === extraDate)) {
      const ed = new Date(extraDate + 'T00:00:00');
      if (!isNaN(ed.getTime())) res.unshift(ed);
    }
    return res;
  }

  function populateDates(extraDate = null, selectedDate = null) {
    const sundays = getSundays(extraDate);
    $('#date').innerHTML =
      '<option value="">Выберите дату</option>' +
      sundays.map(d => {
        const iso = fmtISO(d);
        return `<option value="${iso}" ${iso === selectedDate ? 'selected' : ''}>${fmtRuDate(iso)} (вс)</option>`;
      }).join('');
  }

  $('#parentName').addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/[^А-Яа-яЁёA-Za-z\-\s]/g, '');
  });
  $('#childName').addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/[^А-Яа-яЁёA-Za-z\-\s]/g, '');
  });
  $('#comments').addEventListener('input', (e) => {
    $('#commentCounter').textContent = `${e.target.value.length}/200`;
  });
  $('#childAge').addEventListener('change', updateGroupFromAge);

  function formMessage(text, type = 'error') {
    const el = $('#formMessage');
    el.textContent = text;
    el.className = `message ${type}`;
  }

  function resetFormToCreate() {
    state.editingId = null;
    $('#applicationForm').reset();
    $('#parentPhone').value = '8';
    $('#commentCounter').textContent = '0/200';
    populateBranches();
    populateAges();
    populateDates();
    populateTimes();
    $('#editBanner').classList.add('hidden');
    $('#formTitle').textContent = 'Новая заявка';
    $('#submitBtn').textContent = 'Отправить заявку';
    formMessage('');
  }

  function startEdit(app) {
    state.editingId = app.id;

    populateBranches();
    $('#branch').value = app.branch;
    $('#parentName').value = app.parent_name;
    $('#parentPhone').value = normalizePhone(app.parent_phone);
    $('#childName').value = app.child_name;
    populateAges(app.child_age);
    populateDates(app.date, app.date);
    $('#date').value = app.date;
    populateTimes(app.time);
    $('#time').value = app.time || '';
    $('#comments').value = app.comments || '';
    $('#commentCounter').textContent = `${(app.comments || '').length}/200`;

    $('#editBannerId').textContent = `#${app.id}`;
    $('#editBanner').classList.remove('hidden');
    $('#formTitle').textContent = 'Редактирование заявки';
    $('#submitBtn').textContent = 'Сохранить изменения';
    formMessage('');

    showSection('form');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  $('#cancelEditBtn').addEventListener('click', () => {
    resetFormToCreate();
    showSection('db');
  });

  $('#applicationForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    formMessage('');

    const age = Number($('#childAge').value);
    const group = groupByAge(age);

    const payload = {
      branch:      $('#branch').value,
      parentName:  $('#parentName').value.trim(),
      parentPhone: normalizePhone($('#parentPhone').value),
      childName:   $('#childName').value.trim(),
      ageGroup:    group,
      childAge:    age,
      date:        $('#date').value,
      time:        $('#time').value,
      comments:    $('#comments').value.trim()
    };

    if (!payload.branch)                       return formMessage('Выберите филиал');
    if (!payload.parentName)                   return formMessage('Введите ФИО родителя');
    if (!NAME_RE.test(payload.parentName))     return formMessage('ФИО родителя: только буквы и дефис');
    if (!PHONE_RE.test(payload.parentPhone))   return formMessage('Телефон: 11 цифр, начинается с 8');
    if (!payload.childName)                    return formMessage('Введите ФИО ребенка');
    if (!NAME_RE.test(payload.childName))      return formMessage('ФИО ребенка: только буквы и дефис');
    if (!payload.childAge || !group)           return formMessage('Выберите возраст ученика (7–18 лет)');
    if (!payload.date)                         return formMessage('Выберите дату');
    if (!payload.time)                         return formMessage('Выберите время');
    if (payload.comments.length > 200)         return formMessage('Комментарий не более 200 символов');

    try {
      if (state.editingId) {
        await api(`/api/applications/${state.editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
        resetFormToCreate();
        formMessage('✅ Изменения сохранены!', 'success');
        await loadApplications();
        showSection('db');
      } else {
        await api('/api/applications', { method: 'POST', body: JSON.stringify(payload) });
        formMessage(`✅ Заявка добавлена! Группа: ${group}`, 'success');
        $('#applicationForm').reset();
        $('#parentPhone').value = '8';
        $('#commentCounter').textContent = '0/200';
        populateAges();
        populateDates();
        populateTimes();
      }
    } catch (err) {
      formMessage(err.message);
    }
  });

  /* ================= Таблица ================= */
  function buildTableHeader() {
    const thead = $('#appsTable thead');
    thead.innerHTML = '';

    const headRow = document.createElement('tr');
    COLUMNS.forEach(col => {
      const th = document.createElement('th');
      th.textContent = col.label;
      th.dataset.sortKey = col.key;
      th.classList.add('sortable');
      th.addEventListener('click', () => {
        if (state.sort.key === col.key) {
          state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sort.key = col.key;
          state.sort.dir = 'asc';
        }
        renderTable();
      });
      headRow.appendChild(th);
    });

    const actionTh = document.createElement('th');
    actionTh.textContent = 'Действия';
    headRow.appendChild(actionTh);
    thead.appendChild(headRow);

    const filterRow = document.createElement('tr');
    filterRow.className = 'filter-row';
    COLUMNS.forEach(col => {
      const th = document.createElement('th');
      if (col.type === 'select') {
        const sel = document.createElement('select');
        sel.innerHTML = '<option value="">Все</option>' +
          col.options.map(o => `<option>${o}</option>`).join('');
        sel.value = state.filters[col.key] || '';
        sel.addEventListener('change', () => {
          state.filters[col.key] = sel.value;
          renderTable();
        });
        th.appendChild(sel);
      } else {
        const inp = document.createElement('input');
        inp.placeholder = 'Поиск';
        inp.value = state.filters[col.key] || '';
        inp.addEventListener('input', () => {
          state.filters[col.key] = inp.value;
          renderTable();
        });
        th.appendChild(inp);
      }
      filterRow.appendChild(th);
    });
    filterRow.appendChild(document.createElement('th'));
    thead.appendChild(filterRow);
  }

  function updateSortIndicators() {
    $$('#appsTable thead tr:first-child th').forEach(th => {
      th.classList.remove('sort-asc', 'sort-desc');
      if (th.dataset.sortKey === state.sort.key) {
        th.classList.add(state.sort.dir === 'asc' ? 'sort-asc' : 'sort-desc');
      }
    });
  }

  function cellValue(row, key) {
    switch (key) {
      case 'date': return fmtRuDate(row.date);
      case 'time': return row.time || '';
      case 'created_info': return createdInfo(row);
      case 'updated_info': return updatedInfo(row);
      default: return String(row[key] ?? '');
    }
  }

  function getFilteredSorted() {
    const rows = state.applications.filter(row =>
      Object.entries(state.filters).every(([key, val]) => {
        if (!val) return true;
        return cellValue(row, key).toLowerCase().includes(String(val).toLowerCase());
      })
    );

    const { key, dir } = state.sort;
    const mult = dir === 'asc' ? 1 : -1;

    rows.sort((a, b) => {
      if (key === 'child_age') return (Number(a[key]) - Number(b[key])) * mult;
      if (key === 'date') {
        const cmp = (new Date(a.date).getTime() - new Date(b.date).getTime()) * mult;
        if (cmp !== 0) return cmp;
        return String(a.time || '').localeCompare(String(b.time || '')) * mult;
      }
      if (key === 'time') return String(a.time || '').localeCompare(String(b.time || '')) * mult;
      const av = cellValue(a, key).toLowerCase();
      const bv = cellValue(b, key).toLowerCase();
      return av.localeCompare(bv, 'ru') * mult;
    });

    return rows;
  }

  function renderTable() {
    updateSortIndicators();
    const tbody = $('#appsTbody');
    tbody.innerHTML = '';

    const rows = getFilteredSorted();
    if (!rows.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = COLUMNS.length + 1;
      td.className = 'empty';
      td.textContent = 'Нет данных';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    rows.forEach(r => {
      const tr = document.createElement('tr');
      COLUMNS.forEach(col => {
        const td = document.createElement('td');
        td.textContent = cellValue(r, col.key);
        if (col.key === 'created_info' || col.key === 'updated_info') {
          td.className = 'muted-cell';
        }
        tr.appendChild(td);
      });

      const tdActions = document.createElement('td');
      tdActions.className = 'actions-cell';

      const editBtn = document.createElement('button');
      editBtn.textContent = '✏️ Изменить';
      editBtn.className = 'btn-small';
      editBtn.addEventListener('click', () => startEdit(r));

      const auditBtn = document.createElement('button');
      auditBtn.textContent = '🕘 Аудит';
      auditBtn.className = 'btn-small btn-secondary';
      auditBtn.addEventListener('click', () => openAudit(r.id, r.child_name));

      const deleteBtn = document.createElement('button');
      deleteBtn.textContent = '🗑 Удалить';
      deleteBtn.className = 'btn-small btn-danger';
      deleteBtn.addEventListener('click', async () => {
        if (!confirm(`Удалить заявку #${r.id} (${r.child_name})?`)) return;
        try {
          await api(`/api/applications/${r.id}`, { method: 'DELETE' });
          if (state.editingId === r.id) resetFormToCreate();
          await loadApplications();
        } catch (err) {
          alert(err.message);
        }
      });

      tdActions.appendChild(editBtn);
      tdActions.appendChild(auditBtn);
      tdActions.appendChild(deleteBtn);
      tr.appendChild(tdActions);

      tbody.appendChild(tr);
    });
  }

  async function loadApplications() {
    try {
      state.applications = await api('/api/applications');
      renderTable();
    } catch (err) {
      if (/авторизац/i.test(err.message)) showView('login');
      else alert(err.message);
    }
  }

  /* ================= Аудит ================= */
  async function openAudit(id, childName) {
    $('#auditModalTitle').textContent = `История заявки #${id} — ${childName || ''}`;
    const body = $('#auditModalBody');
    body.innerHTML = '<div class="audit-empty">Загрузка...</div>';
    $('#auditModal').classList.remove('hidden');

    try {
      const list = await api(`/api/applications/${id}/audits`);
      if (!list.length) {
        body.innerHTML = '<div class="audit-empty">Записей аудита нет</div>';
        return;
      }
      body.innerHTML = list.map(item => {
        const isCreate = item.action === 'CREATE';
        return `
          <div class="audit-item ${isCreate ? 'audit-create' : 'audit-update'}">
            <div class="audit-head">
              <span class="audit-badge ${isCreate ? 'badge-create' : 'badge-update'}">
                ${isCreate ? 'Создание' : 'Изменение'}
              </span>
              <b>${escapeHtml(item.manager)}</b>
              <span class="audit-time">${fmtDateTime(item.created_at)}</span>
            </div>
            <div class="audit-details">${escapeHtml(item.details || '')}</div>
          </div>
        `;
      }).join('');
    } catch (err) {
      body.innerHTML = `<div class="audit-empty error">${escapeHtml(err.message)}</div>`;
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  $('#closeAuditModal').addEventListener('click', () => {
    $('#auditModal').classList.add('hidden');
  });
  $('#auditModal').addEventListener('click', (e) => {
    if (e.target === $('#auditModal')) $('#auditModal').classList.add('hidden');
  });

  /* ================= Excel ================= */
  $('#exportBtn').addEventListener('click', () => {
    const rows = getFilteredSorted();

    const data = rows.map(r => ({
      'Комментарии':       r.comments || '',
      'Филиал':            r.branch,
      'Возрастная группа': r.age_group,
      'Имя ребенка':       r.child_name,
      'Возраст ученика':   r.child_age,
      'Имя родителя':      r.parent_name,
      'Телефон родителя':  r.parent_phone,
      'Дата':              fmtRuDate(r.date),
      'Время':             r.time || '',
      'Создал':            r.created_by || '',
      'Дата создания':     fmtDateTime(r.created_at),
      'Изменил':           r.updated_by || '',
      'Дата изменения':    fmtDateTime(r.updated_at)
    }));

    const ws = XLSX.utils.json_to_sheet(data, {
      header: [
        'Комментарии','Филиал','Возрастная группа','Имя ребенка',
        'Возраст ученика','Имя родителя','Телефон родителя','Дата','Время',
        'Создал','Дата создания','Изменил','Дата изменения'
      ]
    });
    ws['!cols'] = [
      { wch: 32 }, { wch: 12 }, { wch: 18 }, { wch: 22 },
      { wch: 15 }, { wch: 22 }, { wch: 16 }, { wch: 12 }, { wch: 8 },
      { wch: 14 }, { wch: 20 }, { wch: 14 }, { wch: 20 }
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Заявки');
    XLSX.writeFile(wb, `zayavki_${fmtISO(new Date())}.xlsx`);
  });

  /* ================= Старт ================= */
  function init() {
    loadLogo();
    populateBranches();
    populateAges();
    populateDates();
    populateTimes();
    buildTableHeader();
    checkAuth();
  }
  init();
})();