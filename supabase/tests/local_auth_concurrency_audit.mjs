import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url))
const rootDirectory = path.resolve(scriptDirectory, '..', '..')
const statusOutput = execFileSync(
  'cmd.exe',
  ['/d', '/c', `npx.cmd --yes supabase status --workdir ${rootDirectory} -o env`],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
)

function getLocalSetting(name) {
  const match = statusOutput.match(new RegExp(`^${name}="?([^"\\r\\n]+)"?$`, 'm'))
  if (!match) throw new Error(`No se encontró ${name} en supabase status local.`)
  return match[1]
}

const apiUrl = getLocalSetting('API_URL')
const anonKey = getLocalSetting('ANON_KEY')
const dbUrl = getLocalSetting('DB_URL')
const parsedApiUrl = new URL(apiUrl)
const parsedDbUrl = new URL(dbUrl)
if (!['127.0.0.1', 'localhost'].includes(parsedApiUrl.hostname) || parsedApiUrl.port !== '54321') {
  throw new Error(`Destino rechazado: ${parsedApiUrl.origin}. La auditoría solo admite Supabase local.`)
}

if (!['127.0.0.1', 'localhost'].includes(parsedDbUrl.hostname) || parsedDbUrl.port !== '54322') {
  throw new Error(`Base de datos rechazada: ${parsedDbUrl.host}. Se requiere PostgreSQL local 127.0.0.1:54322.`)
}

// El puerto publicado debe corresponder al contenedor que recibirá el DELETE.
// No basta con comprobar que la API de Supabase apunte a localhost.
const localDbContainer = 'supabase_db_DineroLibre'
function assertLocalDatabaseContainer() {
  const inspectOutput = execFileSync('docker', [
    'inspect', '--format', '{{json .}}', localDbContainer,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const container = JSON.parse(inspectOutput)
  assert.equal(container.Name, `/${localDbContainer}`, 'Nombre del contenedor PostgreSQL inesperado')
  assert.equal(container.State?.Running, true, 'El contenedor PostgreSQL local no está activo')
  const bindings = container.NetworkSettings?.Ports?.['5432/tcp'] ?? []
  assert.ok(bindings.some((binding) => binding.HostPort === parsedDbUrl.port),
    `El contenedor ${localDbContainer} no publica PostgreSQL en ${parsedDbUrl.port}`)
}

async function request(pathname, { token = null, method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(`${apiUrl}${pathname}`, {
    method,
    headers: {
      apikey: anonKey,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let data = null
  if (text) {
    try { data = JSON.parse(text) } catch { data = text }
  }
  return { ok: response.ok, status: response.status, data }
}

function expectSuccess(result, label, expectedStatus = null) {
  assert.equal(result.ok, true, `${label}: HTTP ${result.status} ${JSON.stringify(result.data)}`)
  if (expectedStatus !== null) assert.equal(result.status, expectedStatus, label)
  return result.data
}

function expectDenied(result, label) {
  assert.equal(result.ok, false, `${label}: la operación fue permitida`)
  assert.ok([400, 401, 403, 404, 409].includes(result.status), `${label}: HTTP inesperado ${result.status}`)
}

function firstRow(data, label) {
  assert.ok(Array.isArray(data) && data.length === 1, `${label}: se esperaba una fila`)
  return data[0]
}

function centsFromBalance(data, label) {
  return Number(firstRow(data, label).accumulated_balance_cents)
}

const runTag = `${Date.now()}-${randomUUID().slice(0, 8)}`
const password = `${randomUUID()}aA1!`
const createdUserIds = []
const evidence = {}

async function createSession(label) {
  const email = `audit-${label}-${runTag}@example.test`
  const signup = await request('/auth/v1/signup', {
    method: 'POST',
    body: { email, password, data: { display_name: `Auditoría ${label}` } },
  })
  const signupData = expectSuccess(signup, `signup ${label}`)
  let token = signupData?.access_token
  let user = signupData?.user
  if (!token) {
    const login = await request('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: { email, password },
    })
    const loginData = expectSuccess(login, `login ${label}`)
    token = loginData.access_token
    user = loginData.user
  }
  assert.ok(token && user?.id, `Sesión incompleta para ${label}`)
  createdUserIds.push(user.id)
  return { label, token, userId: user.id }
}

async function rest(session, route, options = {}) {
  return request(`/rest/v1${route}`, { ...options, token: session.token })
}

async function rpc(session, name, body) {
  return rest(session, `/rpc/${name}`, { method: 'POST', body })
}

function transactionPayload(spaceId, type, amount, categoryId, idempotencyKey, description) {
  return {
    space_id: spaceId,
    transaction_type: type,
    amount,
    category_id: categoryId,
    description,
    occurred_on: new Date().toISOString().slice(0, 10),
    idempotency_key: idempotencyKey,
  }
}

function cleanupLocalUsers() {
  if (createdUserIds.length === 0) return
  assertLocalDatabaseContainer()
  for (const id of createdUserIds) {
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      'UUID sintético inválido: limpieza cancelada')
  }
  const ids = createdUserIds.map((id) => `'${id}'::uuid`).join(',')

  // Las FKs de auditoría usan ON DELETE RESTRICT: no se puede borrar un usuario
  // que creó movimientos, conciliaciones o abonos. Primero se eliminan los
  // datos de los espacios sintéticos en orden de dependencias y después las
  // cuentas. Todo ocurre exclusivamente en el PostgreSQL local.
  const cleanupSql = `
\\set ON_ERROR_STOP on
begin;
create temporary table audit_cleanup_users on commit drop as
  select id from auth.users where id in (${ids});
create temporary table audit_cleanup_spaces on commit drop as
  select id from public.spaces where owner_id in (select id from audit_cleanup_users);
-- Prohibir borrados si un espacio de prueba tiene un miembro o movimiento ajeno.
do $guard$
begin
  if exists (
    select 1 from public.space_members m
    where m.space_id in (select id from audit_cleanup_spaces)
      and m.user_id not in (select id from audit_cleanup_users)
  ) then
    raise exception 'Limpieza detenida: existe un miembro fuera de la auditoría';
  end if;
  if exists (
    select 1 from public.transactions t
    where t.space_id in (select id from audit_cleanup_spaces)
      and t.created_by not in (select id from audit_cleanup_users)
  ) then
    raise exception 'Limpieza detenida: existen movimientos de terceros';
  end if;
end;
$guard$;
delete from public.deferred_purchase_changes
 where deferred_purchase_id in (
   select id from public.deferred_purchases
   where space_id in (select id from audit_cleanup_spaces));
delete from public.deferred_purchase_payments
 where deferred_purchase_id in (
   select id from public.deferred_purchases
   where space_id in (select id from audit_cleanup_spaces));
delete from public.recurring_expense_payments
 where recurring_expense_id in (
   select id from public.recurring_expenses
   where space_id in (select id from audit_cleanup_spaces));
delete from public.credit_card_recurring_expense_payments
 where credit_card_entry_id in (
   select id from public.credit_card_entries
   where credit_card_id in (
     select id from public.credit_cards
     where space_id in (select id from audit_cleanup_spaces)))
    or recurring_expense_id in (
      select id from public.recurring_expenses
      where space_id in (select id from audit_cleanup_spaces));
delete from public.transaction_balance_roles
 where space_id in (select id from audit_cleanup_spaces);
delete from public.balance_reconciliations
 where space_id in (select id from audit_cleanup_spaces);
delete from public.transactions
 where space_id in (select id from audit_cleanup_spaces);
delete from public.spaces where id in (select id from audit_cleanup_spaces);
delete from auth.users where id in (select id from audit_cleanup_users);
do $cleanup$
begin
  if exists (select 1 from auth.users where id in (${ids})) then
    raise exception 'La limpieza local dejó usuarios sintéticos';
  end if;
end;
$cleanup$;
commit;
`
  execFileSync('docker', [
    'exec', '-i', localDbContainer, 'psql', '-U', 'postgres', '-d', 'postgres',
    '-X', '-v', 'ON_ERROR_STOP=1', '-q',
  ], { input: cleanupSql, stdio: ['pipe', 'ignore', 'pipe'] })
}

try {
  const [userA, userB, userC] = await Promise.all([
    createSession('a'), createSession('b'), createSession('c'),
  ])
  evidence.realAuthSessions = 3

  const personalSpaces = {}
  for (const session of [userA, userB, userC]) {
    const spaces = expectSuccess(await rest(session, '/spaces?select=id,owner_id,kind&kind=eq.personal'), `espacio personal ${session.label}`)
    const own = spaces.filter((space) => space.owner_id === session.userId)
    assert.equal(own.length, 1, `${session.label}: espacio personal propio`)
    assert.equal(spaces.length, 1, `${session.label}: no debe ver espacios personales ajenos`)
    personalSpaces[session.label] = own[0].id
  }
  evidence.personalIsolation = '3/3 usuarios ven solo su espacio personal'

  const crossRead = expectSuccess(await rest(userB, `/spaces?select=id&id=eq.${personalSpaces.a}`), 'lectura cruzada filtrada')
  assert.deepEqual(crossRead, [])

  const personalKey = randomUUID()
  const personalInsert = expectSuccess(await rest(userA, '/transactions?select=id,amount', {
    method: 'POST',
    body: transactionPayload(personalSpaces.a, 'expense', 12.34, 'otros_gastos', personalKey, 'Aislado A'),
    headers: { Prefer: 'return=representation' },
  }), 'gasto personal A', 201)
  const personalTransaction = firstRow(personalInsert, 'gasto personal A')

  expectDenied(await rest(userB, '/transactions', {
    method: 'POST',
    body: transactionPayload(personalSpaces.a, 'expense', 99, 'otros_gastos', randomUUID(), 'Intrusión B'),
    headers: { Prefer: 'return=representation' },
  }), 'B inserta en espacio personal A')

  const crossPatch = expectSuccess(await rest(userB, `/transactions?id=eq.${personalTransaction.id}&select=id`, {
    method: 'PATCH', body: { amount: 999 }, headers: { Prefer: 'return=representation' },
  }), 'B intenta editar gasto A')
  assert.deepEqual(crossPatch, [])
  const unchanged = firstRow(expectSuccess(await rest(userA, `/transactions?select=amount&id=eq.${personalTransaction.id}`), 'A relee gasto personal'), 'gasto personal sin cambios')
  assert.equal(Number(unchanged.amount), 12.34)
  evidence.personalWriteIsolation = 'lectura vacía, INSERT denegado y PATCH sin filas'

  const sharedSpaceId = expectSuccess(await rpc(userA, 'create_shared_space', { space_name: `Auditoría ${runTag}` }), 'crear espacio compartido')
  const invitationCode = expectSuccess(await rpc(userA, 'create_space_invitation', { target_space_id: sharedSpaceId }), 'crear invitación')
  const joinedSpaceId = expectSuccess(await rpc(userB, 'join_shared_space', { invitation_code: invitationCode }), 'B acepta invitación')
  assert.equal(joinedSpaceId, sharedSpaceId)

  for (const session of [userA, userB]) {
    const shared = expectSuccess(await rest(session, `/spaces?select=id&id=eq.${sharedSpaceId}`), `espacio compartido visible ${session.label}`)
    assert.equal(shared.length, 1)
  }
  assert.deepEqual(expectSuccess(await rest(userC, `/spaces?select=id&id=eq.${sharedSpaceId}`), 'C no ve compartido'), [])
  evidence.invitationFlow = 'A owner, B member, C aislado'

  const today = new Date().toISOString().slice(0, 10)
  const incomeKey = randomUUID()
  const expenseKey = randomUUID()
  const concurrentResults = await Promise.all([
    rest(userA, '/transactions?select=id,amount,created_by', {
      method: 'POST',
      body: transactionPayload(sharedSpaceId, 'income', 1000, 'otros_ingresos', incomeKey, 'Ingreso concurrente A'),
      headers: { Prefer: 'return=representation' },
    }),
    rest(userB, '/transactions?select=id,amount,created_by', {
      method: 'POST',
      body: transactionPayload(sharedSpaceId, 'expense', 250, 'alimentacion', expenseKey, 'Gasto concurrente B'),
      headers: { Prefer: 'return=representation' },
    }),
    rpc(userA, 'get_accumulated_balance', { p_space_id: sharedSpaceId, p_through_date: today }),
    rpc(userB, 'get_accumulated_balance', { p_space_id: sharedSpaceId, p_through_date: today }),
  ])
  expectSuccess(concurrentResults[0], 'ingreso concurrente', 201)
  expectSuccess(concurrentResults[1], 'gasto concurrente', 201)
  const validIntermediateBalances = new Set([0, 100000, -25000, 75000])
  assert.ok(validIntermediateBalances.has(centsFromBalance(expectSuccess(concurrentResults[2], 'saldo concurrente A'), 'saldo concurrente A')))
  assert.ok(validIntermediateBalances.has(centsFromBalance(expectSuccess(concurrentResults[3], 'saldo concurrente B'), 'saldo concurrente B')))

  const [stableBalanceA, stableBalanceB] = await Promise.all([
    rpc(userA, 'get_accumulated_balance', { p_space_id: sharedSpaceId, p_through_date: today }),
    rpc(userB, 'get_accumulated_balance', { p_space_id: sharedSpaceId, p_through_date: today }),
  ])
  assert.equal(centsFromBalance(expectSuccess(stableBalanceA, 'saldo estable A'), 'saldo estable A'), 75000)
  assert.equal(centsFromBalance(expectSuccess(stableBalanceB, 'saldo estable B'), 'saldo estable B'), 75000)
  const initialSharedTransactions = expectSuccess(await rest(userA, `/transactions?select=id,created_by,amount,transaction_type&space_id=eq.${sharedSpaceId}`), 'movimientos compartidos iniciales')
  assert.equal(initialSharedTransactions.length, 2)
  assert.equal(new Set(initialSharedTransactions.map((item) => item.id)).size, 2)
  assert.deepEqual(expectSuccess(await rest(userC, `/transactions?select=id&space_id=eq.${sharedSpaceId}`), 'C no ve movimientos compartidos'), [])
  evidence.concurrentCashMovements = '2 operaciones únicas; saldo final S/ 750.00 para A y B'

  const directRetryKey = randomUUID()
  const directRetryBody = transactionPayload(sharedSpaceId, 'expense', 10, 'transporte', directRetryKey, 'Reintento simultáneo')
  const directRetries = await Promise.all([
    rest(userA, '/transactions?select=id', { method: 'POST', body: directRetryBody, headers: { Prefer: 'return=representation' } }),
    rest(userA, '/transactions?select=id', { method: 'POST', body: directRetryBody, headers: { Prefer: 'return=representation' } }),
  ])
  assert.deepEqual(directRetries.map((item) => item.status).sort((left, right) => left - right), [201, 409])
  const directRetryRows = expectSuccess(await rest(userA, `/transactions?select=id&idempotency_key=eq.${directRetryKey}`), 'fila de reintento directo')
  assert.equal(directRetryRows.length, 1)
  evidence.directIdempotency = 'HTTP 201/409; una sola transacción persistida'

  const reconciliationKey = randomUUID()
  const reconciliationPayload = {
    p_space_id: sharedSpaceId,
    p_effective_on: today,
    p_reported_balance_cents: 70000,
    p_reason: 'cash_count',
    p_note: 'Auditoría concurrente local',
    p_idempotency_key: reconciliationKey,
  }
  const reconciliationRetries = await Promise.all([
    rpc(userA, 'record_balance_reconciliation', reconciliationPayload),
    rpc(userA, 'record_balance_reconciliation', reconciliationPayload),
  ])
  const reconciliationA = firstRow(expectSuccess(reconciliationRetries[0], 'conciliación simultánea 1'), 'conciliación 1')
  const reconciliationB = firstRow(expectSuccess(reconciliationRetries[1], 'conciliación simultánea 2'), 'conciliación 2')
  assert.equal(reconciliationA.id, reconciliationB.id)
  const reconciliationRows = expectSuccess(await rest(userA, `/balance_reconciliations?select=id&idempotency_key=eq.${reconciliationKey}`), 'conciliación persistida')
  assert.equal(reconciliationRows.length, 1)
  evidence.rpcIdempotency = 'dos respuestas con el mismo id; una conciliación persistida'

  expectDenied(await rpc(userB, 'get_accumulated_balance', { p_space_id: personalSpaces.a, p_through_date: today }), 'B consulta saldo personal A')
  expectDenied(await rpc(userB, 'record_balance_reconciliation', { ...reconciliationPayload, p_space_id: personalSpaces.a, p_idempotency_key: randomUUID() }), 'B concilia espacio personal A')
  expectDenied(await rpc(userB, 'create_credit_card', {
    p_space_id: personalSpaces.a,
    p_name: 'No autorizada',
    p_opening_balance_cents: 0,
    p_opening_date: null,
    p_idempotency_key: randomUUID(),
  }), 'B crea tarjeta en espacio personal A')
  expectDenied(await rpc(userC, 'get_accumulated_balance', { p_space_id: sharedSpaceId, p_through_date: today }), 'C consulta saldo compartido')

  const purchaseKey = randomUUID()
  const purchaseRows = expectSuccess(await rest(userA, '/deferred_purchases?select=id', {
    method: 'POST',
    body: {
      space_id: sharedSpaceId,
      category_id: 'compras',
      amount: 100,
      description: 'Compra diferida auditoría',
      occurred_on: today,
      due_on: null,
      idempotency_key: purchaseKey,
    },
    headers: { Prefer: 'return=representation' },
  }), 'crear compra diferida', 201)
  const purchaseId = firstRow(purchaseRows, 'compra diferida').id
  expectDenied(await rpc(userC, 'record_deferred_purchase_payment', {
    p_purchase_id: purchaseId,
    p_amount_cents: 2000,
    p_occurred_on: today,
    p_idempotency_key: randomUUID(),
  }), 'C abona compra compartida')

  const paymentKey = randomUUID()
  const paymentPayload = {
    p_purchase_id: purchaseId,
    p_amount_cents: 2000,
    p_occurred_on: today,
    p_idempotency_key: paymentKey,
  }
  const paymentRetries = await Promise.all([
    rpc(userB, 'record_deferred_purchase_payment', paymentPayload),
    rpc(userB, 'record_deferred_purchase_payment', paymentPayload),
  ])
  const paymentA = firstRow(expectSuccess(paymentRetries[0], 'abono simultáneo 1'), 'abono 1')
  const paymentB = firstRow(expectSuccess(paymentRetries[1], 'abono simultáneo 2'), 'abono 2')
  assert.equal(paymentA.transaction_id, paymentB.transaction_id)
  assert.deepEqual([paymentA.reused, paymentB.reused].sort(), [false, true])
  const paymentRows = expectSuccess(await rest(userA, `/deferred_purchase_payments?select=id,transaction_id&deferred_purchase_id=eq.${purchaseId}`), 'abono diferido persistido')
  assert.equal(paymentRows.length, 1)
  const paymentTransactions = expectSuccess(await rest(userA, `/transactions?select=id&idempotency_key=eq.${paymentKey}`), 'movimiento de abono persistido')
  assert.equal(paymentTransactions.length, 1)
  const [finalBalanceA, finalBalanceB] = await Promise.all([
    rpc(userA, 'get_accumulated_balance', { p_space_id: sharedSpaceId, p_through_date: today }),
    rpc(userB, 'get_accumulated_balance', { p_space_id: sharedSpaceId, p_through_date: today }),
  ])
  assert.equal(centsFromBalance(expectSuccess(finalBalanceA, 'saldo final A'), 'saldo final A'), 68000)
  assert.equal(centsFromBalance(expectSuccess(finalBalanceB, 'saldo final B'), 'saldo final B'), 68000)
  assert.deepEqual(expectSuccess(await rest(userC, `/deferred_purchases?select=id&id=eq.${purchaseId}`), 'C no ve compra diferida'), [])
  evidence.financialRpcAuthorization = 'A/B autorizados en compartido; B/C denegados fuera de membresía'
  evidence.deferredPaymentConcurrency = 'un abono y un movimiento; reused=false/true; saldo S/ 680.00'

  console.log(JSON.stringify({ target: parsedApiUrl.origin, passed: true, evidence }, null, 2))
} finally {
  cleanupLocalUsers()
}
