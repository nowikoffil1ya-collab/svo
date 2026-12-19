(function () {
  const $  = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);

  const BRANCHES = ['Некст', 'Ровесник', 'Спарта', 'Волжский'];
  const GROUPS = ['Средняя', 'Взрослая'];
  const NAME_RE  = /^[А-Яа-яЁёA-Za-z\-\s]+$/;
  const PHONE_RE = /^8\d{10}$/;

  const BRANCH_CLASS = {
    'Некст': 'branch-next',
    'Ровесник': 'branch-rovesnik',
    'Спарта': 'branch-sparta',
    'Волжский': 'branch-volzhsky'
  };

  const COLUMNS = [
    { key: 'comments',     label: 'Комментарии',       type: 'text' },
    { key: 'branch',       label: 'Филиал',            type: 'select', options: BRANCHES },
    { key: 'age_group',    label: 'Возрастная группа', type: 'select', options: GROUPS },
    { key: 'child_name',   label: 'Имя ребенка',       type: 'text' },
    { key: 'child_age',    label: 'Возраст ученика',   type: 'text' },
    { key: 'parent_name',  label: 'Имя родителя',      type: 'text' },
    { key: 'parent_phone', label: 'Телефон родителя',  type: 'text' },
    { key: 'date',         label: 'Дата',              type: 'text' },
    { key: 'created_info', label: 'Создал / Создана',  type: 'text' },
    { key: 'updated_info', label: 'Изменил / Изменена',type: 'text' }
  ];

  const MAIN_FILTER_KEYS  = ['branch', 'age_group'];
  const EXTRA_FILTER_KEYS = ['comments', 'child_name', 'child_age', 'parent_name', 'parent_phone', 'date', 'created_info', 'updated_info'];

  const state = {
    user: null,
    applications: [],
    sort: { key: 'date', dir: 'asc' },
    filters: {},
    editingId: null
  };

  /* ================= Тема ================= */
  const THEME_KEY = 'ps_theme_v1';

  function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.body.classList.toggle('theme-dark', isDark);
    $$('.theme-toggle').forEach((btn) => {
      btn.textContent = isDark ? '☀️' : '🌙';
      btn.title = isDark ? 'Включить дневную тему' : 'Включить ночную тему';
    });
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isDark ? '#0f172a' : '#254b73');
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = saved || (prefersDark ? 'dark' : 'light');
    applyTheme(theme);
  }

  $$('.theme-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const isDark = document.body.classList.contains('theme-dark');
      const next = isDark ? 'light' : 'dark';
      localStorage.setItem(THEME_KEY, next);
      applyTheme(next);
    });
  });

  /* ================= Цвет менеджера (бейдж и текст в таблице/аудите) ================= */
  function applyManagerTheme(username) {
    document.body.classList.remove('manager-1', 'manager-2');
    const badge = $('#currentUser');
    if (badge) badge.classList.remove('manager-badge-1', 'manager-badge-2');

    if (username === 'manager1') {
      document.body.classList.add('manager-1');
      if (badge) badge.classList.add('manager-badge-1');
    } else if (username === 'manager2') {
      document.body.classList.add('manager-2');
      if (badge) badge.classList.add('manager-badge-2');
    }
    document.body.dataset.manager = username || '';
  }

  function managerTextClass(name) {
    if (name === 'manager1') return 'manager-1-text';
    if (name === 'manager2') return 'manager-2-text';
    return '';
  }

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

  /* ================= Баннер ================= */
  function applyLogo(url) {
    const src = url || '/icon.svg';
    const loginImg = $('#loginLogoImg');
    if (loginImg) loginImg.src = src;
    const headerImg = $('#headerBanner');
    if (headerImg) headerImg.src = src;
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

  /* ================= Авто-группа ================= */
  function groupByAge(age) {
    const a = Number(age);
    if (!Number.isInteger(a)) return '';
    if (a >= 5 && a <= 12) return 'Средняя';
    if (a >= 13 && a <= 25) return 'Взрослая';
    return '';
  }

  function normalizeGroup(g) {
    if (!g) return '';
    const s = String(g).trim();
    if (s === 'Младшая' || s === 'Средняя') return 'Средняя';
    if (s === 'Старшая' || s === 'Взрослая') return 'Взрослая';
    return s;
  }

  /* ================= Телефон ================= */
  function normalizePhone(raw) {
    let d = String(raw || '').replace(/\D/g, '');
    if (!d) return '8';
    if (d[0] === '7') d = '8' + d.slice(1);
    else if (d[0] !== '8') d = '8' + d;
    return d.slice(0, 11);
  }

  const phoneInput = $('#parentPhone');
  const branchInput = $('#branch');
  const ageInput = $('#childAge');
  const groupInput = $('#ageGroup');

  /* ================= Розовая подсветка ================= */
  function updatePinkState(showAll = false) {
    if (showAll || branchInput.dataset.touched === '1') {
      branchInput.classList.toggle('invalid-pink', !branchInput.value);
    }
    if (showAll || phoneInput.dataset.touched === '1') {
      const invalid = !PHONE_RE.test(normalizePhone(phoneInput.value));
      phoneInput.classList.toggle('invalid-pink', invalid);
    }
    if (showAll || ageInput.dataset.touched === '1') {
      ageInput.classList.toggle('invalid-pink', !ageInput.value);
    }
    groupInput.classList.remove('invalid-pink');
  }

  function clearPinkStates() {
    [branchInput, phoneInput, ageInput, groupInput].forEach((el) => {
      el.classList.remove('invalid-pink');
      delete el.dataset.touched;
    });
  }

  branchInput.addEventListener('change', () => { branchInput.dataset.touched = '1'; updatePinkState(false); });
  branchInput.addEventListener('blur', () => { branchInput.dataset.touched = '1'; updatePinkState(false); });

  ageInput.addEventListener('change', () => {
    ageInput.dataset.touched = '1';
    updateGroupFromAge();
    updatePinkState(false);
  });
  ageInput.addEventListener('blur', () => { ageInput.dataset.touched = '1'; updatePinkState(false); });

  phoneInput.addEventListener('focus', () => { if (!phoneInput.value) phoneInput.value = '8'; });
  phoneInput.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' && phoneInput.value === '8') e.preventDefault();
  });
  phoneInput.addEventListener('input', (e) => {
    e.target.value = normalizePhone(e.target.value);
    if (e.target.dataset.touched === '1') updatePinkState(false);
  });
  phoneInput.addEventListener('blur', () => { phoneInput.dataset.touched = '1'; updatePinkState(false); });

  /* ================= Даты/время ================= */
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
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(iso)) iso = iso.replace(' ', 'T') + 'Z';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(val);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}.${pad(d.getMonth()+1)}.${d.getFullYear()} ` +
           `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  const createdInfo = (row) => `${row.created_by || '—'} • ${fmtDateTime(row.created_at)}`;
  const updatedInfo = (row) =>
    (!row.updated_by && !row.updated_at) ? '—' : `${row.updated_by || '—'} • ${fmtDateTime(row.updated_at)}`;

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
    await loadLogo();
    try {
      const me = await api('/api/me');
      if (me.loggedIn) {
        state.user = me.username;
        $('#currentUser').textContent = me.username;
        applyManagerTheme(me.username);
        showView('app');
        showSection('form');
      } else {
        applyManagerTheme('');
        showView('login');
      }
    } catch {
      applyManagerTheme('');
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
      applyManagerTheme(data.username);
      showView('app');
      showSection('form');
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST' }); } catch {}
    state.user = null;
    applyManagerTheme('');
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

  function populateAges(selectedAge = null) {
    let html = '<option value="">Выберите возраст</option>';
    for (let a = 5; a <= 25; a++) {
      html += `<option value="${a}" ${Number(selectedAge) === a ? 'selected' : ''}>${a} лет</option>`;
    }
    $('#childAge').innerHTML = html;
    updateGroupFromAge();
  }

  function updateGroupFromAge() {
    const age = Number($('#childAge').value);
    const g = groupByAge(age);
    if (g) $('#ageGroup').value = g;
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
    clearPinkStates();
    $('#editBanner').classList.add('hidden');
    $('#formTitle').textContent = 'Новая заявка';
    $('#submitBtn').textContent = 'Отправить заявку';
    formMessage('');
  }

  function startEdit(app) {
    state.editingId = app.id;
    populateBranches();
    $('#branch').value = app.branch;
    $('#parentName').value = app.parent_name || '';
    $('#parentPhone').value = normalizePhone(app.parent_phone);
    $('#childName').value = app.child_name || '';
    populateAges(app.child_age);
    const savedGroup = normalizeGroup(app.age_group);
    if (GROUPS.includes(savedGroup)) $('#ageGroup').value = savedGroup;
    populateDates(app.date, app.date);
    $('#date').value = app.date;
    $('#comments').value = app.comments || '';
    $('#commentCounter').textContent = `${(app.comments || '').length}/200`;
    clearPinkStates();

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
    updatePinkState(true);

    const age = Number($('#childAge').value);
    let group = $('#ageGroup').value;
    if (!group) {
      group = groupByAge(age);
      if (group) $('#ageGroup').value = group;
    }

    const payload = {
      branch:      $('#branch').value,
      parentName:  $('#parentName').value.trim(),
      parentPhone: normalizePhone($('#parentPhone').value),
      childName:   $('#childName').value.trim(),
      ageGroup:    group,
      childAge:    age,
      date:        $('#date').value,
      comments:    $('#comments').value.trim()
    };

    if (!payload.branch) { branchInput.focus(); return formMessage('Выберите филиал'); }
    if (payload.parentName && !NAME_RE.test(payload.parentName))
      return formMessage('ФИО родителя: только буквы и дефис');
    if (!PHONE_RE.test(payload.parentPhone)) { phoneInput.focus(); return formMessage('Телефон: 11 цифр, начинается с 8'); }
    if (payload.childName && !NAME_RE.test(payload.childName))
      return formMessage('ФИО ребенка: только буквы и дефис');
    if (!payload.childAge || payload.childAge < 5 || payload.childAge > 25) {
      ageInput.focus();
      return formMessage('Выберите возраст ученика (5–25 лет)');
    }
    if (!GROUPS.includes(payload.ageGroup)) {
      groupInput.focus();
      return formMessage('Выберите возрастную группу');
    }
    if (!payload.date) return formMessage('Выберите дату');
    if (payload.comments.length > 200) return formMessage('Комментарий не более 200 символов');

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
        formMessage(`✅ Заявка добавлена! Группа: ${payload.ageGroup}`, 'success');
        $('#applicationForm').reset();
        $('#parentPhone').value = '8';
        $('#commentCounter').textContent = '0/200';
        populateAges();
        populateDates();
        clearPinkStates();
      }
    } catch (err) {
      formMessage(err.message);
    }
  });

  /* ================= Значения ячеек ================= */
  function cellValue(row, key) {
    switch (key) {
      case 'date': return fmtRuDate(row.date);
      case 'age_group': return normalizeGroup(row.age_group);
      case 'branch': return String(row.branch || '').trim();
      case 'created_info': return createdInfo(row);
      case 'updated_info': return updatedInfo(row);
      default: return String(row[key] ?? '');
    }
  }

  /* ================= Фильтры ================= */
  function createFilterControl(col) {
    const label = document.createElement('label');
    label.textContent = col.label;

    if (col.type === 'select') {
      const sel = document.createElement('select');
      sel.dataset.filterKey = col.key;
      sel.innerHTML = '<option value="">Все</option>' +
        col.options.map(o => `<option value="${o}">${o}</option>`).join('');
      sel.value = state.filters[col.key] || '';
      sel.addEventListener('change', () => {
        state.filters[col.key] = sel.value;
        renderTable();
      });
      label.appendChild(sel);
    } else {
      const inp = document.createElement('input');
      inp.dataset.filterKey = col.key;
      inp.placeholder = (col.key === 'child_age') ? 'Точный возраст' : 'Поиск...';
      inp.value = state.filters[col.key] || '';
      inp.addEventListener('input', () => {
        state.filters[col.key] = inp.value;
        renderTable();
      });
      label.appendChild(inp);
    }
    return label;
  }

  function buildFiltersPanel() {
    const mainGrid = $('#mainFiltersGrid');
    const extraGrid = $('#extraFiltersGrid');
    mainGrid.innerHTML = '';
    extraGrid.innerHTML = '';

    MAIN_FILTER_KEYS.forEach((key) => {
      const col = COLUMNS.find(c => c.key === key);
      if (col) mainGrid.appendChild(createFilterControl(col));
    });

    EXTRA_FILTER_KEYS.forEach((key) => {
      const col = COLUMNS.find(c => c.key === key);
      if (col) extraGrid.appendChild(createFilterControl(col));
    });
  }

  function resetFilters() {
    state.filters = {};
    $$('.filters-grid select').forEach((sel) => { sel.value = ''; });
    $$('.filters-grid input').forEach((inp) => { inp.value = ''; });
    renderTable();
  }

  $('#resetFiltersBtn').addEventListener('click', resetFilters);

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
        if (state.sort.key === col.key) state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
        else { state.sort.key = col.key; state.sort.dir = 'asc'; }
        renderTable();
      });
      headRow.appendChild(th);
    });
    const actionTh = document.createElement('th');
    actionTh.textContent = 'Действия';
    headRow.appendChild(actionTh);
    thead.appendChild(headRow);
  }

  function updateSortIndicators() {
    $$('#appsTable thead th').forEach(th => {
      th.classList.remove('sort-asc', 'sort-desc');
      if (th.dataset.sortKey === state.sort.key) {
        th.classList.add(state.sort.dir === 'asc' ? 'sort-asc' : 'sort-desc');
      }
    });
  }

  function getFilteredSorted() {
    const allFilterKeys = Object.keys(state.filters);
    const rows = state.applications.filter(row =>
      allFilterKeys.every((key) => {
        const val = state.filters[key];
        if (!val) return true;

        const cell = cellValue(row, key).toLowerCase().trim();
        const search = String(val).toLowerCase().trim();

        if (key === 'branch' || key === 'age_group') {
          return cell === search;
        }

        // Возраст: точное совпадение по числу, чтобы "7" не находило "17"
        if (key === 'child_age') {
          if (/^\d+$/.test(search)) {
            return String(row.child_age).trim() === search;
          }
          return cell.includes(search);
        }

        return cell.includes(search);
      })
    );

    const { key, dir } = state.sort;
    const mult = dir === 'asc' ? 1 : -1;

    rows.sort((a, b) => {
      if (key === 'child_age') return (Number(a[key]) - Number(b[key])) * mult;
      if (key === 'date') {
        const cmp = (new Date(a.date).getTime() - new Date(b.date).getTime()) * mult;
        if (cmp !== 0) return cmp;
        return ((a.id || 0) - (b.id || 0)) * mult;
      }
      const av = cellValue(a, key).toLowerCase();
      const bv = cellValue(b, key).toLowerCase();
      const res = av.localeCompare(bv, 'ru') * mult;
      if (res !== 0) return res;
      return ((a.id || 0) - (b.id || 0)) * mult;
    });

    return rows;
  }

  function updateFilterInfo(shown, total) {
    const info = $('#filterInfo');
    if (!info) return;
    const hasFilter = Object.values(state.filters).some((v) => String(v || '').trim() !== '');
    if (hasFilter) {
      info.textContent = `Показано ${shown} из ${total} заявок (применён фильтр)`;
      info.classList.remove('hidden');
    } else {
      info.classList.add('hidden');
    }
  }

  function renderTable() {
    updateSortIndicators();
    const tbody = $('#appsTbody');
    tbody.innerHTML = '';

    const rows = getFilteredSorted();
    updateFilterInfo(rows.length, state.applications.length);

    if (!rows.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = COLUMNS.length + 1;
      td.className = 'empty';
      const hasFilter = Object.values(state.filters).some((v) => String(v || '').trim() !== '');
      td.textContent = hasFilter
        ? 'Нет заявок по выбранным фильтрам. Попробуйте сбросить фильтр.'
        : 'Нет данных';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    rows.forEach(r => {
      const tr = document.createElement('tr');
      const bcls = BRANCH_CLASS[r.branch];
      if (bcls) tr.classList.add(bcls);

      COLUMNS.forEach(col => {
        const td = document.createElement('td');
        td.setAttribute('data-label', col.label);
        td.textContent = cellValue(r, col.key);

        if (col.key === 'branch') {
          td.classList.add('branch-cell');
          if (bcls) td.classList.add(bcls);
        }

        if (col.key === 'created_info') {
          const mcls = managerTextClass(r.created_by);
          if (mcls) td.classList.add('info-cell', mcls);
          else td.classList.add('no-manager');
        }

        if (col.key === 'updated_info') {
          const mcls = managerTextClass(r.updated_by);
          if (mcls) td.classList.add('info-cell', mcls);
          else td.classList.add('no-manager');
        }

        tr.appendChild(td);
      });

      const tdActions = document.createElement('td');
      tdActions.className = 'actions-cell';
      tdActions.setAttribute('data-label', 'Действия');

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
        if (!confirm(`Удалить заявку #${r.id} (${r.child_name || 'без имени'})?`)) return;
        try {
          await api(`/api/applications/${r.id}`, { method: 'DELETE' });
          if (state.editingId === r.id) resetFormToCreate();
          await loadApplications();
        } catch (err) { alert(err.message); }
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
        const mcls = managerTextClass(item.manager);
        return `
          <div class="audit-item ${isCreate ? 'audit-create' : 'audit-update'}">
            <div class="audit-head">
              <span class="audit-badge ${isCreate ? 'badge-create' : 'badge-update'}">
                ${isCreate ? 'Создание' : 'Изменение'}
              </span>
              <b class="${mcls}">${escapeHtml(item.manager)}</b>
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
    const rows = getFilteredSorted().slice().sort((a, b) => {
      const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
      const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
      if (!isNaN(ta) && !isNaN(tb) && ta !== tb) return ta - tb;
      return (a.id || 0) - (b.id || 0);
    });

    const header = [
      'Комментарии', 'Филиал', 'Возрастная группа', 'Имя ребенка',
      'Возраст ученика', 'Имя родителя', 'Телефон родителя', 'Дата',
      'Создал', 'Дата создания', 'Изменил', 'Дата изменения'
    ];
    const data = rows.map(r => ({
      'Комментарии':       r.comments || '',
      'Филиал':            r.branch,
      'Возрастная группа': normalizeGroup(r.age_group),
      'Имя ребенка':       r.child_name || '',
      'Возраст ученика':   r.child_age,
      'Имя родителя':      r.parent_name || '',
      'Телефон родителя':  r.parent_phone,
      'Дата':              fmtRuDate(r.date),
      'Создал':            r.created_by || '',
      'Дата создания':     fmtDateTime(r.created_at),
      'Изменил':           r.updated_by || '',
      'Дата изменения':    fmtDateTime(r.updated_at)
    }));

    if (window.XLSX) {
      const ws = XLSX.utils.json_to_sheet(data, { header });
      ws['!cols'] = [
        { wch: 32 }, { wch: 12 }, { wch: 18 }, { wch: 22 }, { wch: 15 },
        { wch: 22 }, { wch: 16 }, { wch: 12 },
        { wch: 14 }, { wch: 20 }, { wch: 14 }, { wch: 20 }
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Заявки');
      XLSX.writeFile(wb, `zayavki_${fmtISO(new Date())}.xlsx`);
    } else {
      let html = '<html><head><meta charset="utf-8"></head><body><table border="1"><tr>' +
        header.map(h => `<th>${escapeHtml(h)}</th>`).join('') + '</tr>';
      data.forEach(r => {
        html += '<tr>' + header.map(h => `<td>${escapeHtml(r[h])}</td>`).join('') + '</tr>';
      });
      html += '</table></body></html>';
      const blob = new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `zayavki_${fmtISO(new Date())}.xls`;
      a.click();
      URL.revokeObjectURL(a.href);
    }
  });

  /* ================= Старт ================= */
  function init() {
    initTheme();
    populateBranches();
    populateAges();
    populateDates();
    buildFiltersPanel();
    buildTableHeader();
    checkAuth();
  }
  init();
})();