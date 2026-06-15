import http from 'node:http';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const frontendRoot = path.join(projectRoot, 'frontend');
const dataFile = path.join(__dirname, 'data.json');
const port = Number(process.env.PORT || 4321);
const SESSION_TTL = 2 * 60 * 60 * 1000;
const sessions = new Map();

const damageRatios = {
  none: 0,
  minor: 0.1,
  moderate: 0.35,
  severe: 0.7,
  lost: 1
};

const roles = {
  ADMIN: 'admin',
  OPERATOR: 'operator'
};

const permissions = {
  [roles.ADMIN]: ['props:write', 'rentals:write', 'returns:write', 'compensation:approve', 'data:export', 'records:view_all'],
  [roles.OPERATOR]: ['rentals:write', 'returns:write', 'records:view_own']
};

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.csv': 'text/csv; charset=utf-8'
};

function hashPassword(password) {
  return createHash('sha256').update(password + 'rw-proprent-salt').digest('hex');
}

function generateSessionId() {
  return randomBytes(32).toString('hex');
}

function createSession(userId) {
  const sessionId = generateSessionId();
  const expiresAt = Date.now() + SESSION_TTL;
  sessions.set(sessionId, { userId, expiresAt });
  return { sessionId, expiresAt };
}

function removeSession(sessionId) {
  sessions.delete(sessionId);
}

function getSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(sessionId);
    return null;
  }
  return session;
}

function parseCookies(header) {
  if (!header) return {};
  return Object.fromEntries(
    header.split(';').map(pair => {
      const [key, ...rest] = pair.trim().split('=');
      return [key, rest.join('=')];
    })
  );
}

function hasPermission(user, permission) {
  if (!user) return false;
  const userPermissions = permissions[user.role] || [];
  return userPermissions.includes(permission);
}

async function readStore() {
  const text = await readFile(dataFile, 'utf8');
  return JSON.parse(text);
}

async function writeStore(store) {
  await writeFile(dataFile, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function sendCsv(res, filename, content) {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`
  });
  res.end('\uFEFF' + content);
}

function setSessionCookie(res, sessionId) {
  res.setHeader('Set-Cookie', [
    `sessionId=${sessionId}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL / 1000}`
  ]);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', [
    'sessionId=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'
  ]);
}

function badRequest(message, details = {}) {
  const error = new Error(message);
  error.statusCode = 400;
  error.details = details;
  return error;
}

function unauthorized(message = '未登录或会话已过期') {
  const error = new Error(message);
  error.statusCode = 401;
  return error;
}

function forbidden(message = '无权限执行此操作') {
  const error = new Error(message);
  error.statusCode = 403;
  return error;
}

function notFound(message) {
  const error = new Error(message);
  error.statusCode = 404;
  return error;
}

async function authenticate(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const sessionId = cookies.sessionId;
  if (!sessionId) return null;

  const session = getSession(sessionId);
  if (!session) {
    clearSessionCookie(res);
    return null;
  }

  const store = await readStore();
  const user = store.users.find(u => u.id === session.userId);
  if (!user) {
    removeSession(sessionId);
    clearSessionCookie(res);
    return null;
  }

  session.expiresAt = Date.now() + SESSION_TTL;
  setSessionCookie(res, sessionId);

  return {
    id: user.id,
    username: user.username,
    role: user.role,
    name: user.name
  };
}

async function requireAuth(req, res, permission) {
  const user = await authenticate(req, res);
  if (!user) throw unauthorized();
  if (permission && !hasPermission(user, permission)) throw forbidden();
  return user;
}

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function toNumber(value, fieldName) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue) || numberValue < 0) {
    throw badRequest(`${fieldName} 必须是非负数字`);
  }
  return Math.round(numberValue);
}

function daysBetween(startDate, endDate) {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    throw badRequest('租期日期不正确');
  }
  return Math.max(1, Math.floor((end - start) / 86400000) + 1);
}

function requireText(payload, fieldName) {
  const value = String(payload[fieldName] || '').trim();
  if (!value) {
    throw badRequest(`${fieldName} 不能为空`);
  }
  return value;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString('utf8');
  if (!body) {
    return {};
  }
  try {
    return JSON.parse(body);
  } catch {
    throw badRequest('请求体必须是 JSON');
  }
}

function enrichRental(rental, props) {
  return {
    ...rental,
    items: rental.items.map((item) => ({
      ...item,
      prop: props.find((prop) => prop.id === item.propId) || null
    }))
  };
}

function filterRentalsByUser(rentals, user) {
  if (!user) return [];
  if (hasPermission(user, 'records:view_all')) return rentals;
  return rentals.filter(r => r.createdBy === user.id);
}

function getSummary(store) {
  const activeRentals = store.rentals.filter((rental) => rental.status === 'rented');
  const returnedRentals = store.rentals.filter((rental) => rental.status === 'returned');
  const pendingCompensations = store.rentals
    .filter((rental) => rental.status === 'returned' && rental.compensationTotal > rental.paidTotal && rental.compensationApproved !== true)
    .reduce((sum, rental) => sum + rental.compensationTotal - rental.paidTotal, 0);

  return {
    propCount: store.props.length,
    availableUnits: store.props.reduce((sum, prop) => sum + prop.stockAvailable, 0),
    activeRentalCount: activeRentals.length,
    returnedRentalCount: returnedRentals.length,
    rentReceivable: store.rentals.reduce((sum, rental) => sum + rental.rentTotal, 0),
    depositHeld: activeRentals.reduce((sum, rental) => sum + rental.depositTotal, 0),
    compensationReceivable: pendingCompensations,
    pendingApprovalCount: store.rentals.filter(r => r.status === 'returned' && r.compensationTotal > 0 && r.compensationApproved !== true).length
  };
}

function createProp(store, payload, userId) {
  const prop = {
    id: makeId('prop'),
    code: requireText(payload, 'code'),
    name: requireText(payload, 'name'),
    category: requireText(payload, 'category'),
    replacementValue: toNumber(payload.replacementValue, 'replacementValue'),
    dailyRate: toNumber(payload.dailyRate, 'dailyRate'),
    deposit: toNumber(payload.deposit, 'deposit'),
    stockTotal: toNumber(payload.stockTotal, 'stockTotal'),
    stockAvailable: toNumber(payload.stockTotal, 'stockTotal'),
    conditionNote: String(payload.conditionNote || '').trim(),
    status: 'available',
    createdBy: userId,
    createdAt: new Date().toISOString()
  };

  if (store.props.some((item) => item.code === prop.code)) {
    throw badRequest('道具编号已存在');
  }
  if (prop.stockTotal <= 0) {
    throw badRequest('库存数量必须大于 0');
  }

  store.props.unshift(prop);
  return prop;
}

function createRental(store, payload, userId) {
  const days = daysBetween(payload.startDate, payload.endDate);
  const requestItems = Array.isArray(payload.items) ? payload.items : [];
  if (!requestItems.length) {
    throw badRequest('至少选择一个道具');
  }

  const rental = {
    id: makeId('rental'),
    orderNo: `RO${new Date().toISOString().slice(0, 10).replaceAll('-', '')}${String(store.rentals.length + 1).padStart(3, '0')}`,
    crewName: requireText(payload, 'crewName'),
    contactName: requireText(payload, 'contactName'),
    contactPhone: requireText(payload, 'contactPhone'),
    sceneName: requireText(payload, 'sceneName'),
    startDate: requireText(payload, 'startDate'),
    endDate: requireText(payload, 'endDate'),
    status: 'rented',
    rentTotal: 0,
    depositTotal: 0,
    compensationTotal: 0,
    paidTotal: 0,
    compensationApproved: false,
    note: String(payload.note || '').trim(),
    createdBy: userId,
    createdAt: new Date().toISOString(),
    returnedAt: null,
    returnedBy: null,
    items: []
  };

  for (const requestItem of requestItems) {
    const prop = store.props.find((item) => item.id === requestItem.propId);
    if (!prop) {
      throw notFound('道具不存在');
    }
    const quantity = toNumber(requestItem.quantity, 'quantity');
    if (quantity <= 0) {
      throw badRequest('租借数量必须大于 0');
    }
    if (prop.stockAvailable < quantity) {
      throw badRequest(`${prop.name} 可租库存不足`, { propId: prop.id });
    }

    const rentAmount = prop.dailyRate * quantity * days;
    const depositAmount = prop.deposit * quantity;
    prop.stockAvailable -= quantity;
    prop.status = prop.stockAvailable > 0 ? 'available' : 'rented_out';

    rental.rentTotal += rentAmount;
    rental.depositTotal += depositAmount;
    rental.items.push({
      id: makeId('item'),
      propId: prop.id,
      propName: prop.name,
      quantity,
      dailyRate: prop.dailyRate,
      deposit: prop.deposit,
      days,
      rentAmount,
      depositAmount,
      returnCondition: '',
      damageLevel: 'none',
      compensationAmount: 0
    });
  }

  store.rentals.unshift(rental);
  return rental;
}

function returnRental(store, rentalId, payload, userId) {
  const rental = store.rentals.find((item) => item.id === rentalId);
  if (!rental) {
    throw notFound('租赁单不存在');
  }
  if (rental.status !== 'rented') {
    throw badRequest('只有租借中的订单可以归还');
  }

  const returns = Array.isArray(payload.items) ? payload.items : [];
  let compensationTotal = 0;

  rental.items = rental.items.map((item) => {
    const prop = store.props.find((current) => current.id === item.propId);
    const input = returns.find((current) => current.itemId === item.id) || {};
    const damageLevel = damageRatios[input.damageLevel] === undefined ? 'none' : input.damageLevel;
    const baseValue = prop?.replacementValue || item.deposit;
    const compensationAmount = Math.min(
      item.depositAmount,
      Math.round(baseValue * item.quantity * damageRatios[damageLevel])
    );
    compensationTotal += compensationAmount;

    if (prop) {
      prop.stockAvailable += item.quantity;
      prop.stockAvailable = Math.min(prop.stockAvailable, prop.stockTotal);
      prop.status = prop.stockAvailable > 0 ? 'available' : 'rented_out';
      if (String(input.returnCondition || '').trim()) {
        prop.conditionNote = String(input.returnCondition).trim();
      }
    }

    return {
      ...item,
      damageLevel,
      compensationAmount,
      returnCondition: String(input.returnCondition || '').trim()
    };
  });

  rental.status = 'returned';
  rental.compensationTotal = compensationTotal;
  rental.paidTotal = toNumber(payload.paidTotal || 0, 'paidTotal');
  rental.compensationApproved = compensationTotal === 0;
  rental.returnedAt = new Date().toISOString();
  rental.returnedBy = userId;
  return rental;
}

function approveCompensation(store, rentalId, approved, userId) {
  const rental = store.rentals.find((item) => item.id === rentalId);
  if (!rental) {
    throw notFound('租赁单不存在');
  }
  if (rental.status !== 'returned') {
    throw badRequest('只有已归还的订单可以审核赔付');
  }
  rental.compensationApproved = approved;
  rental.compensationApprovedBy = userId;
  rental.compensationApprovedAt = new Date().toISOString();
  return rental;
}

function exportRentalsToCsv(store) {
  const headers = ['单号', '剧组', '场景', '联系人', '联系电话', '开始日期', '结束日期', '状态', '租金总额', '押金总额', '赔付总额', '已收赔付', '赔付状态', '创建人', '创建时间', '归还时间'];
  const rows = store.rentals.map(rental => {
    const user = store.users.find(u => u.id === rental.createdBy);
    return [
      rental.orderNo,
      rental.crewName,
      rental.sceneName,
      rental.contactName,
      rental.contactPhone,
      rental.startDate,
      rental.endDate,
      rental.status === 'rented' ? '租借中' : '已归还',
      rental.rentTotal,
      rental.depositTotal,
      rental.compensationTotal,
      rental.paidTotal,
      rental.compensationTotal === 0 ? '无需赔付' : (rental.compensationApproved ? '已审核' : '待审核'),
      user ? user.name : '未知',
      rental.createdAt,
      rental.returnedAt || ''
    ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',');
  });
  return [headers.join(','), ...rows].join('\n');
}

async function handleApi(req, res, pathname) {
  const store = await readStore();
  const method = req.method || 'GET';
  const body = method !== 'GET' ? await readBody(req) : {};

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, name: 'rw-proprent' });
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const username = requireText(body, 'username');
    const password = requireText(body, 'password');
    const passwordHash = hashPassword(password);

    const user = store.users.find(u => u.username === username && u.passwordHash === passwordHash);
    if (!user) {
      throw badRequest('用户名或密码错误');
    }

    const { sessionId } = createSession(user.id);
    setSessionCookie(res, sessionId);

    return sendJson(res, 200, {
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role
      }
    });
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.sessionId) {
      removeSession(cookies.sessionId);
    }
    clearSessionCookie(res);
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'GET' && pathname === '/api/auth/session') {
    const user = await authenticate(req, res);
    return sendJson(res, 200, { user });
  }

  if (method === 'GET' && pathname === '/api/summary') {
    await requireAuth(req, res);
    return sendJson(res, 200, getSummary(store));
  }

  if (method === 'GET' && pathname === '/api/props') {
    await requireAuth(req, res);
    return sendJson(res, 200, store.props);
  }

  if (method === 'POST' && pathname === '/api/props') {
    const user = await requireAuth(req, res, 'props:write');
    const prop = createProp(store, body, user.id);
    await writeStore(store);
    return sendJson(res, 201, prop);
  }

  if (method === 'GET' && pathname === '/api/rentals') {
    const user = await requireAuth(req, res);
    const filteredRentals = filterRentalsByUser(store.rentals, user);
    return sendJson(res, 200, filteredRentals.map((rental) => enrichRental(rental, store.props)));
  }

  if (method === 'POST' && pathname === '/api/rentals') {
    const user = await requireAuth(req, res, 'rentals:write');
    const rental = createRental(store, body, user.id);
    await writeStore(store);
    return sendJson(res, 201, enrichRental(rental, store.props));
  }

  const returnMatch = pathname.match(/^\/api\/rentals\/([^/]+)\/return$/);
  if (method === 'POST' && returnMatch) {
    const user = await requireAuth(req, res, 'returns:write');
    const rental = returnRental(store, returnMatch[1], body, user.id);
    await writeStore(store);
    return sendJson(res, 200, enrichRental(rental, store.props));
  }

  const approveMatch = pathname.match(/^\/api\/rentals\/([^/]+)\/approve-compensation$/);
  if (method === 'POST' && approveMatch) {
    const user = await requireAuth(req, res, 'compensation:approve');
    const rental = approveCompensation(store, approveMatch[1], true, user.id);
    await writeStore(store);
    return sendJson(res, 200, enrichRental(rental, store.props));
  }

  if (method === 'GET' && pathname === '/api/export/rentals') {
    await requireAuth(req, res, 'data:export');
    const csv = exportRentalsToCsv(store);
    const filename = `租赁单导出_${new Date().toISOString().slice(0, 10)}.csv`;
    return sendCsv(res, filename, csv);
  }

  throw notFound('接口不存在');
}

async function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(frontendRoot, safePath));
  if (!filePath.startsWith(frontendRoot)) {
    throw notFound('文件不存在');
  }

  const info = await stat(filePath).catch(() => null);
  if (!info || !info.isFile()) {
    throw notFound('文件不存在');
  }

  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
  createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url.pathname);
      return;
    }
    await serveStatic(req, res, decodeURIComponent(url.pathname));
  } catch (error) {
    const statusCode = error.statusCode || 500;
    sendJson(res, statusCode, {
      message: error.message || '服务异常',
      details: error.details || undefined,
      code: error.statusCode === 401 ? 'UNAUTHORIZED' : (error.statusCode === 403 ? 'FORBIDDEN' : undefined)
    });
  }
});

server.listen(port, () => {
  console.log(`rw-proprent is running at http://localhost:${port}`);
  console.log('默认账号: admin/admin123 (管理员), operator/op123 (操作员)');
});
