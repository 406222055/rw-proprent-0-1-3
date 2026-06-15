const moneyFormatter = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
  maximumFractionDigits: 0
});

const state = {
  currentUser: null,
  props: [],
  rentals: [],
  summary: {},
  pendingFormData: null,
  currentView: 'dashboard',
  hasReturnDraft: false
};

const damageLabels = {
  none: '无损',
  minor: '轻微磨损',
  moderate: '中度损坏',
  severe: '严重损坏',
  lost: '丢失'
};

const roleLabels = {
  admin: '管理员',
  operator: '操作员'
};

const FORM_DRAFT_KEY = 'proprent_form_draft';

function saveFormDraft(formId, data) {
  const drafts = JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}');
  drafts[formId] = { data, timestamp: Date.now() };
  localStorage.setItem(FORM_DRAFT_KEY, JSON.stringify(drafts));
}

function getFormDraft(formId) {
  const drafts = JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}');
  return drafts[formId] || null;
}

function clearFormDraft(formId) {
  const drafts = JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}');
  delete drafts[formId];
  localStorage.setItem(FORM_DRAFT_KEY, JSON.stringify(drafts));
}

function restoreFormDraft(formId, formElement) {
  const draft = getFormDraft(formId);
  if (!draft) return false;
  const formData = new FormData(formElement);
  Object.entries(draft.data).forEach(([key, value]) => {
    const input = formElement.querySelector(`[name="${key}"]`);
    if (input) {
      if (input.type === 'checkbox') {
        input.checked = value;
      } else {
        input.value = value;
      }
    }
  });
  return true;
}

function hasAnyFormData() {
  const forms = ['propForm', 'rentalForm'];
  for (const formId of forms) {
    const form = document.getElementById(formId);
    if (!form) continue;
    const formData = new FormData(form);
    for (const [, value] of formData.entries()) {
      if (String(value).trim()) return true;
    }
  }
  const returnForms = document.querySelectorAll('.return-card');
  for (const form of returnForms) {
    const paidInput = form.querySelector('[name="paidTotal"]');
    if (paidInput && Number(paidInput.value) > 0) return true;
    const damageSelects = form.querySelectorAll('[name="damageLevel"]');
    for (const select of damageSelects) {
      if (select.value !== 'none') return true;
    }
    const conditionInputs = form.querySelectorAll('[name="returnCondition"]');
    for (const input of conditionInputs) {
      if (input.value.trim()) return true;
    }
  }
  const drafts = JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}');
  if (Object.keys(drafts).length > 0) {
    for (const [key, draft] of Object.entries(drafts)) {
      if (key === '_returnForms') {
        if (draft.data && Object.keys(draft.data).length > 0) return true;
      } else if (draft.data) {
        if (Object.values(draft.data).some(v => String(v).trim())) return true;
      }
    }
  }
  return false;
}

function collectReturnFormData(formElement) {
  const rentalId = formElement.dataset.rentalId;
  const paidTotal = Number(formElement.querySelector('[name="paidTotal"]')?.value || 0);
  const items = {};
  formElement.querySelectorAll('.return-item').forEach(itemEl => {
    const itemId = itemEl.dataset.itemId;
    const damageLevel = itemEl.querySelector('[name="damageLevel"]')?.value || 'none';
    const returnCondition = itemEl.querySelector('[name="returnCondition"]')?.value || '';
    items[itemId] = { damageLevel, returnCondition };
  });
  return { rentalId, paidTotal, items };
}

function saveReturnFormDrafts() {
  const returnForms = document.querySelectorAll('.return-card');
  if (returnForms.length === 0) return;

  const drafts = JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}');
  const returnDrafts = {};
  let hasData = false;

  returnForms.forEach(form => {
    const data = collectReturnFormData(form);
    const hasItemData = Object.values(data.items).some(
      item => item.damageLevel !== 'none' || item.returnCondition.trim()
    );
    if (data.paidTotal > 0 || hasItemData) {
      returnDrafts[data.rentalId] = data;
      hasData = true;
    }
  });

  if (hasData) {
    drafts['_returnForms'] = { data: returnDrafts, timestamp: Date.now() };
    localStorage.setItem(FORM_DRAFT_KEY, JSON.stringify(drafts));
  }
}

function getReturnFormDrafts() {
  const drafts = JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}');
  return drafts['_returnForms']?.data || {};
}

function clearReturnFormDrafts() {
  const drafts = JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}');
  delete drafts['_returnForms'];
  localStorage.setItem(FORM_DRAFT_KEY, JSON.stringify(drafts));
}

function clearReturnFormDraft(rentalId) {
  const draftData = getReturnFormDrafts();
  if (draftData[rentalId]) {
    delete draftData[rentalId];
    const drafts = JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}');
    if (Object.keys(draftData).length > 0) {
      drafts['_returnForms'] = { data: draftData, timestamp: Date.now() };
    } else {
      delete drafts['_returnForms'];
    }
    localStorage.setItem(FORM_DRAFT_KEY, JSON.stringify(drafts));
  }
}

function restoreReturnFormDrafts() {
  const returnDrafts = getReturnFormDrafts();
  if (Object.keys(returnDrafts).length === 0) return false;

  let restored = false;
  document.querySelectorAll('.return-card').forEach(form => {
    const rentalId = form.dataset.rentalId;
    const draft = returnDrafts[rentalId];
    if (!draft) return;

    const paidInput = form.querySelector('[name="paidTotal"]');
    if (paidInput && draft.paidTotal !== undefined) {
      paidInput.value = draft.paidTotal;
    }

    form.querySelectorAll('.return-item').forEach(itemEl => {
      const itemId = itemEl.dataset.itemId;
      const itemDraft = draft.items?.[itemId];
      if (!itemDraft) return;

      const damageSelect = itemEl.querySelector('[name="damageLevel"]');
      if (damageSelect && itemDraft.damageLevel !== undefined) {
        damageSelect.value = itemDraft.damageLevel;
      }

      const conditionInput = itemEl.querySelector('[name="returnCondition"]');
      if (conditionInput && itemDraft.returnCondition !== undefined) {
        conditionInput.value = itemDraft.returnCondition;
      }
    });

    restored = true;
  });

  return restored;
}

function saveAllFormDrafts() {
  const forms = ['propForm', 'rentalForm'];
  for (const formId of forms) {
    const form = document.getElementById(formId);
    if (!form) continue;
    const data = formDataToObject(form);
    if (Object.values(data).some(v => String(v).trim())) {
      saveFormDraft(formId, data);
    }
  }
  saveReturnFormDrafts();
}

const api = {
  async get(path) {
    const response = await fetch(path, { credentials: 'include' });
    return parseResponse(response);
  },
  async post(path, payload) {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload)
    });
    return parseResponse(response);
  },
  async download(path) {
    const response = await fetch(path, { credentials: 'include' });
    if (!response.ok) {
      const data = await response.json().catch(() => ({ message: '下载失败' }));
      throw new Error(data.message || '下载失败');
    }
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const disposition = response.headers.get('Content-Disposition');
    const filenameMatch = disposition && disposition.match(/filename="?([^"]+)"?/);
    a.download = filenameMatch ? filenameMatch[1] : 'export.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  }
};

async function parseResponse(response) {
  const data = await response.json().catch(() => ({ message: '响应解析失败' }));
  if (!response.ok) {
    if (response.status === 401) {
      handleSessionExpired(data.code === 'UNAUTHORIZED' && hasAnyFormData());
    }
    throw new Error(data.message || '请求失败');
  }
  return data;
}

function handleSessionExpired(hasFormData) {
  saveAllFormDrafts();
  state.currentUser = null;
  const modal = document.getElementById('sessionExpiredModal');
  const warning = document.getElementById('sessionExpiredWarning');
  warning.style.display = hasFormData ? 'block' : 'none';
  modal.classList.add('show');
  showLoginView();
}

function showLoginView() {
  document.getElementById('loginView').style.display = 'flex';
  document.getElementById('appShell').style.display = 'none';
}

function showAppView() {
  document.getElementById('loginView').style.display = 'none';
  document.getElementById('appShell').style.display = 'grid';
}

function money(value) {
  return moneyFormatter.format(Number(value || 0));
}

function toast(message, type = 'info') {
  const target = document.querySelector('#toast');
  target.textContent = message;
  target.className = `toast show ${type}`;
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => target.classList.remove('show'), 2400);
}

function showConfirm(title, message, onConfirm) {
  const modal = document.getElementById('confirmModal');
  document.getElementById('confirmTitle').textContent = title;
  document.getElementById('confirmMessage').textContent = message;
  modal.classList.add('show');
  const okBtn = document.getElementById('confirmOkBtn');
  const cancelBtn = document.getElementById('confirmCancelBtn');
  const closeHandler = () => {
    modal.classList.remove('show');
    okBtn.removeEventListener('click', okHandler);
    cancelBtn.removeEventListener('click', closeHandler);
  };
  const okHandler = () => {
    closeHandler();
    onConfirm();
  };
  okBtn.addEventListener('click', okHandler);
  cancelBtn.addEventListener('click', closeHandler);
}

function isAdmin() {
  return state.currentUser && state.currentUser.role === 'admin';
}

function applyRoleVisibility() {
  const roleElements = document.querySelectorAll('[data-role]');
  roleElements.forEach(el => {
    const requiredRole = el.dataset.role;
    if (requiredRole === 'all') {
      el.style.display = '';
    } else if (requiredRole === 'admin') {
      el.style.display = isAdmin() ? '' : 'none';
    }
  });
  const subtitle = document.getElementById('topbarSubtitle');
  if (isAdmin()) {
    subtitle.textContent = '管理道具库、审核赔付、导出数据，完整掌控运营。';
  } else {
    subtitle.textContent = '开单、归还、查看操作记录，高效完成日常业务。';
  }
}

function updateUserInfo() {
  if (!state.currentUser) return;
  document.getElementById('userName').textContent = state.currentUser.name;
  document.getElementById('userRole').textContent = roleLabels[state.currentUser.role] || '用户';
  document.getElementById('userAvatar').textContent = state.currentUser.name.charAt(0);
}

async function checkSession() {
  try {
    const { user } = await api.get('/api/auth/session');
    state.currentUser = user;
    if (user) {
      updateUserInfo();
      applyRoleVisibility();
      showAppView();
      document.getElementById('sessionExpiredModal').classList.remove('show');
      return true;
    }
  } catch (e) {
    // Session invalid
  }
  state.currentUser = null;
  showLoginView();
  return false;
}

async function login(username, password) {
  const { user } = await api.post('/api/auth/login', { username, password });
  state.currentUser = user;
  updateUserInfo();
  applyRoleVisibility();
  showAppView();
  document.getElementById('sessionExpiredModal').classList.remove('show');

  const returnDrafts = getReturnFormDrafts();
  state.hasReturnDraft = Object.keys(returnDrafts).length > 0;

  if (hasAnyFormData() || Object.keys(JSON.parse(localStorage.getItem(FORM_DRAFT_KEY) || '{}')).length > 0) {
    toast('登录成功！您之前的表单草稿已保留', 'info');
  } else {
    toast(`欢迎回来，${user.name}`, 'info');
  }
  await loadData();
  checkAndRestoreDrafts();
}

function checkAndRestoreDrafts() {
  const forms = ['propForm', 'rentalForm'];
  for (const formId of forms) {
    const form = document.getElementById(formId);
    if (form && restoreFormDraft(formId, form)) {
      clearFormDraft(formId);
    }
  }
}

async function logout() {
  try {
    await api.post('/api/auth/logout');
  } catch (e) {
    // Ignore logout errors
  }
  state.currentUser = null;
  localStorage.removeItem(FORM_DRAFT_KEY);
  showLoginView();
  toast('已退出登录');
}

async function loadData() {
  const [summary, props, rentals] = await Promise.all([
    api.get('/api/summary'),
    api.get('/api/props'),
    api.get('/api/rentals')
  ]);
  state.summary = summary;
  state.props = props;
  state.rentals = rentals;
  renderAll();
}

function renderAll() {
  renderSummary();
  renderActiveRentals();
  renderStockAlerts();
  renderProps();
  renderRentalPicker();
  renderRentals();
  renderReturns();
  renderApprovals();
  renderRecords();
}

function renderSummary() {
  const cards = [
    ['道具种类', state.summary.propCount],
    ['可租库存', state.summary.availableUnits],
    ['租借中订单', state.summary.activeRentalCount],
    ['待收赔付', money(state.summary.compensationReceivable)]
  ];
  if (isAdmin()) {
    cards.push(['待审核赔付', state.summary.pendingApprovalCount || 0]);
  }
  document.querySelector('#summaryCards').innerHTML = cards
    .map(([label, value]) => `<article class="metric"><span>${label}</span><strong>${value}</strong></article>`)
    .join('');
}

function renderActiveRentals() {
  const active = state.rentals.filter((rental) => rental.status === 'rented');
  document.querySelector('#activeRentalRows').innerHTML = active.length
    ? active
        .map(
          (rental) => `
          <tr>
            <td>${rental.orderNo}</td>
            <td>${rental.crewName}</td>
            <td>${rental.sceneName}</td>
            <td>${money(rental.rentTotal)}</td>
            <td>${money(rental.depositTotal)}</td>
          </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="empty">暂无待归还订单</td></tr>';
}

function renderStockAlerts() {
  const alerts = state.props.filter((prop) => prop.stockAvailable <= Math.max(1, Math.floor(prop.stockTotal * 0.25)));
  document.querySelector('#stockAlerts').innerHTML = alerts.length
    ? alerts
        .map(
          (prop) => `
          <article class="alert-item">
            <strong>${prop.name}</strong>
            <div class="meta">可租 ${prop.stockAvailable} / 总库存 ${prop.stockTotal}，编号 ${prop.code}</div>
          </article>`
        )
        .join('')
    : '<div class="empty">库存状态正常</div>';
}

function renderProps() {
  document.querySelector('#propCards').innerHTML = state.props
    .map(
      (prop) => `
      <article class="prop-card">
        <header>
          <div>
            <strong>${prop.name}</strong>
            <div class="meta">${prop.code} · ${prop.category}</div>
          </div>
          <span class="tag ${prop.stockAvailable === 0 ? 'danger' : ''}">可租 ${prop.stockAvailable}/${prop.stockTotal}</span>
        </header>
        <div class="line-list">
          <span>日租金 <span class="money">${money(prop.dailyRate)}</span>，押金 <span class="money">${money(prop.deposit)}</span></span>
          <span>替换价 ${money(prop.replacementValue)}</span>
          <span>${prop.conditionNote || '暂无成色备注'}</span>
        </div>
      </article>`
    )
    .join('');
}

function renderRentalPicker() {
  const availableProps = state.props.filter((prop) => prop.stockAvailable > 0);
  document.querySelector('#rentalPropPicker').innerHTML = availableProps.length
    ? availableProps
        .map(
          (prop) => `
        <label class="picker-item">
          <span>
            <strong>${prop.name}</strong>
            <span class="meta">${prop.code} · ${money(prop.dailyRate)}/天 · 可租 ${prop.stockAvailable}</span>
          </span>
          <input type="number" min="0" max="${prop.stockAvailable}" value="0" data-prop-id="${prop.id}" />
        </label>`
        )
        .join('')
    : '<div class="empty">暂无可租道具</div>';
}

function renderRentals() {
  document.querySelector('#rentalCards').innerHTML = state.rentals.length
    ? state.rentals
        .map(
          (rental) => `
      <article class="rental-card">
        <header>
          <div>
            <strong>${rental.orderNo}</strong>
            <div class="meta">${rental.crewName} · ${rental.sceneName}</div>
          </div>
          <span class="tag ${rental.status === 'returned' ? '' : 'warn'}">${rental.status === 'returned' ? '已归还' : '租借中'}</span>
        </header>
        <div class="line-list">
          <span>${rental.startDate} 至 ${rental.endDate}</span>
          <span>${rental.items.map((item) => `${item.propName} x${item.quantity}`).join('，')}</span>
          <span>租金 <span class="money">${money(rental.rentTotal)}</span>，押金 <span class="money">${money(rental.depositTotal)}</span>，赔付 <span class="money">${money(rental.compensationTotal)}</span></span>
          ${rental.compensationTotal > 0 ? `<span class="${rental.compensationApproved ? '' : 'tag warn'}">赔付状态：${rental.compensationApproved ? '已审核' : '待审核'}</span>` : ''}
        </div>
      </article>`
        )
        .join('')
    : '<div class="empty">暂无租赁单</div>';
}

function renderReturns() {
  const active = state.rentals.filter((rental) => rental.status === 'rented');
  document.querySelector('#returnCards').innerHTML = active.length
    ? active
        .map(
          (rental) => `
      <form class="return-card" data-rental-id="${rental.id}">
        <header>
          <div>
            <strong>${rental.orderNo}</strong>
            <div class="meta">${rental.crewName} · 押金 ${money(rental.depositTotal)}</div>
          </div>
          <span class="tag warn">待验损</span>
        </header>
        ${rental.items
          .map(
            (item) => `
          <div class="return-item" data-item-id="${item.id}">
            <div>
              <strong>${item.propName} x${item.quantity}</strong>
              <div class="meta">单项押金 ${money(item.depositAmount)}</div>
            </div>
            <label>损耗程度
              <select name="damageLevel">
                ${Object.entries(damageLabels)
                  .map(([value, label]) => `<option value="${value}">${label}</option>`)
                  .join('')}
              </select>
            </label>
            <label>归还备注<input name="returnCondition" placeholder="划痕、缺件或已清点" /></label>
          </div>`
          )
          .join('')}
        <div class="actions">
          <label>已收赔付款<input name="paidTotal" type="number" min="0" value="0" /></label>
          <button type="submit" class="primary-action">确认归还</button>
        </div>
      </form>`
        )
        .join('')
    : '<div class="empty">当前没有待归还订单</div>';

  document.querySelectorAll('.return-card').forEach((form) => {
    form.addEventListener('submit', handleReturnSubmit);
    form.addEventListener('input', () => {
      saveReturnFormDrafts();
    });
    form.addEventListener('change', () => {
      saveReturnFormDrafts();
    });
  });

  const restoredCount = Object.keys(getReturnFormDrafts()).length;
  if (restoreReturnFormDrafts() && state.hasReturnDraft) {
    state.hasReturnDraft = false;
  }
}

function renderApprovals() {
  const pending = state.rentals.filter(
    (r) => r.status === 'returned' && r.compensationTotal > 0 && r.compensationApproved !== true
  );
  document.getElementById('pendingApprovalBadge').textContent = `待审核 ${pending.length}`;
  document.getElementById('approvalCards').innerHTML = pending.length
    ? pending
        .map(
          (rental) => `
      <article class="approval-card">
        <header>
          <div>
            <strong>${rental.orderNo}</strong>
            <div class="meta">${rental.crewName} · ${rental.sceneName}</div>
          </div>
          <span class="tag warn">待审核</span>
        </header>
        <div class="line-list">
          <span>归还时间：${new Date(rental.returnedAt).toLocaleString('zh-CN')}</span>
          <span>租金 <span class="money">${money(rental.rentTotal)}</span>，押金 <span class="money">${money(rental.depositTotal)}</span></span>
          <span>应付赔付 <span class="money danger-text">${money(rental.compensationTotal)}</span>，已收赔付 <span class="money">${money(rental.paidTotal)}</span></span>
          <span>待收差额 <span class="money danger-text">${money(rental.compensationTotal - rental.paidTotal)}</span></span>
        </div>
        <div class="approval-items">
          <div class="subhead">明细</div>
          ${rental.items
            .filter((item) => item.compensationAmount > 0)
            .map(
              (item) => `
            <div class="approval-item-row">
              <span>${item.propName} x${item.quantity}</span>
              <span>${damageLabels[item.damageLevel]}</span>
              <span class="money">${money(item.compensationAmount)}</span>
            </div>
          `
            )
            .join('')}
        </div>
        <div class="actions">
          <button class="primary-action" data-action="approve" data-rental-id="${rental.id}">审核通过</button>
        </div>
      </article>`
        )
        .join('')
    : '<div class="empty">暂无待审核赔付</div>';

  document.querySelectorAll('[data-action="approve"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const rentalId = e.currentTarget.dataset.rentalId;
      const rental = state.rentals.find((r) => r.id === rentalId);
      showConfirm(
        '确认审核通过',
        `确认通过 ${rental?.orderNo} 的赔付审核？赔付金额 ${money(rental?.compensationTotal)}`,
        () => handleApprove(rentalId)
      );
    });
  });
}

function renderRecords() {
  const filter = document.getElementById('recordTypeFilter').value;
  let records = state.rentals;
  if (state.currentUser) {
    if (filter === 'created') {
      records = records.filter((r) => r.createdBy === state.currentUser.id);
    } else if (filter === 'returned') {
      records = records.filter((r) => r.returnedBy === state.currentUser.id);
    }
  }
  document.getElementById('recordsList').innerHTML = records.length
    ? records
        .map(
          (rental) => `
      <article class="record-card">
        <header>
          <div>
            <strong>${rental.orderNo}</strong>
            <div class="meta">${rental.crewName} · ${rental.sceneName}</div>
          </div>
          <span class="tag ${rental.status === 'returned' ? '' : 'warn'}">${rental.status === 'returned' ? '已归还' : '租借中'}</span>
        </header>
        <div class="line-list">
          <span>${rental.startDate} 至 ${rental.endDate}</span>
          <span>${rental.items.map((item) => `${item.propName} x${item.quantity}`).join('，')}</span>
          <span>租金 <span class="money">${money(rental.rentTotal)}</span>，押金 <span class="money">${money(rental.depositTotal)}</span>，赔付 <span class="money">${money(rental.compensationTotal)}</span></span>
          <span class="meta">创建于 ${new Date(rental.createdAt).toLocaleString('zh-CN')}${rental.returnedAt ? `，归还于 ${new Date(rental.returnedAt).toLocaleString('zh-CN')}` : ''}</span>
        </div>
      </article>`
        )
        .join('')
    : '<div class="empty">暂无记录</div>';
}

function bindNavigation() {
  document.querySelectorAll('.nav-item').forEach((button) => {
    button.addEventListener('click', () => {
      const requiredRole = button.dataset.role;
      if (requiredRole === 'admin' && !isAdmin()) {
        toast('您没有权限访问此功能');
        return;
      }
      document.querySelectorAll('.nav-item').forEach((item) => item.classList.remove('active'));
      document.querySelectorAll('.view').forEach((view) => view.classList.remove('active'));
      button.classList.add('active');
      const viewId = button.dataset.view;
      document.querySelector(`#${viewId}`).classList.add('active');
      state.currentView = viewId;
      if (viewId === 'records') renderRecords();
      if (viewId === 'approval') renderApprovals();
      if (viewId === 'returns' && state.hasReturnDraft) {
        const draftCount = Object.keys(getReturnFormDrafts()).length;
        if (draftCount > 0) {
          toast(`已恢复 ${draftCount} 个待归还订单的验损草稿`, 'info');
        }
        state.hasReturnDraft = false;
      }
    });
  });
}

function formDataToObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function handleLoginSubmit(event) {
  event.preventDefault();
  const { username, password } = formDataToObject(event.currentTarget);
  try {
    await login(username, password);
    event.currentTarget.reset();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function handlePropSubmit(event) {
  event.preventDefault();
  const payload = formDataToObject(event.currentTarget);
  saveFormDraft('propForm', payload);
  try {
    await api.post('/api/props', payload);
    event.currentTarget.reset();
    clearFormDraft('propForm');
    toast('道具已入库');
    await loadData();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function handleRentalSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = formDataToObject(form);
  payload.items = [...document.querySelectorAll('#rentalPropPicker input')]
    .map((input) => ({ propId: input.dataset.propId, quantity: Number(input.value) }))
    .filter((item) => item.quantity > 0);

  saveFormDraft('rentalForm', { ...payload, items: payload.items });

  try {
    await api.post('/api/rentals', payload);
    form.reset();
    document.querySelectorAll('#rentalPropPicker input').forEach((input) => {
      input.value = 0;
    });
    clearFormDraft('rentalForm');
    toast('租赁单已生成，库存已占用');
    await loadData();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function handleReturnSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const rentalId = form.dataset.rentalId;
  const payload = {
    paidTotal: Number(new FormData(form).get('paidTotal') || 0),
    items: [...form.querySelectorAll('.return-item')].map((row) => ({
      itemId: row.dataset.itemId,
      damageLevel: row.querySelector('[name="damageLevel"]').value,
      returnCondition: row.querySelector('[name="returnCondition"]').value
    }))
  };

  try {
    await api.post(`/api/rentals/${rentalId}/return`, payload);
    clearReturnFormDraft(rentalId);
    toast('归还已确认，赔付金额已计算');
    await loadData();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function handleApprove(rentalId) {
  try {
    await api.post(`/api/rentals/${rentalId}/approve-compensation`, {});
    toast('赔付已审核通过');
    await loadData();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function handleExport() {
  try {
    await api.download('/api/export/rentals');
    toast('数据导出成功');
  } catch (error) {
    toast(error.message, 'error');
  }
}

function setupFormAutoSave() {
  const forms = ['propForm', 'rentalForm'];
  forms.forEach((formId) => {
    const form = document.getElementById(formId);
    if (!form) return;
    form.addEventListener('input', () => {
      const data = formDataToObject(form);
      if (Object.values(data).some((v) => String(v).trim())) {
        saveFormDraft(formId, data);
      }
    });
  });
}

function bindForms() {
  document.querySelector('#loginForm').addEventListener('submit', (event) => {
    handleLoginSubmit(event).catch((error) => toast(error.message, 'error'));
  });

  document.querySelector('#logoutBtn').addEventListener('click', () => {
    showConfirm('确认退出', '确定要退出登录吗？未保存的表单数据将丢失。', logout);
  });

  document.querySelector('#reloginBtn').addEventListener('click', () => {
    document.getElementById('sessionExpiredModal').classList.remove('show');
  });

  document.querySelector('#refreshBtn').addEventListener('click', () => {
    loadData().catch((error) => toast(error.message, 'error'));
  });

  document.querySelector('#exportBtn').addEventListener('click', handleExport);

  document.querySelector('#propForm').addEventListener('submit', (event) => {
    handlePropSubmit(event).catch((error) => toast(error.message, 'error'));
  });

  document.querySelector('#rentalForm').addEventListener('submit', (event) => {
    handleRentalSubmit(event).catch((error) => toast(error.message, 'error'));
  });

  document.getElementById('recordTypeFilter').addEventListener('change', renderRecords);

  setupFormAutoSave();
}

async function init() {
  bindNavigation();
  bindForms();
  const loggedIn = await checkSession();
  if (loggedIn) {
    loadData().catch((error) => toast(error.message, 'error'));
  }
}

init();
