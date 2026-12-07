import { config } from './config.js'
import { columns, decodeCsv, encodeCsv } from './csv.js?v=customer-line'

const $ = id => document.getElementById(id)
const stages = { lead:'待開發', contacted:'已聯絡', proposal:'已報價', won:'已成交', lost:'已結案' }
const editor = $('editor'), customerForm = $('customer')
let client, session, rows = [], selected, accountVersion = 0
for (const [value, label] of Object.entries(stages)) customerForm.elements.stage.add(new Option(label, value))

function unwrap({ data, error }) {
  if (error) throw error
  return data
}
async function all(query) {
  const result = []
  for (let start = 0; ; start += 100) {
    const batch = unwrap(await query().range(start, start + 99))
    result.push(...batch)
    if (batch.length < 100) return result
  }
}
function action(element, handler) {
  let busy = false
  const run = async event => {
    event.preventDefault()
    if (busy) return
    busy = true
    const controls = element.matches('form') ? [...element.querySelectorAll('button:not([data-close])')] : [element]
    const message = editor.open ? $('dialog-status') : $('status')
    message.textContent = ''
    controls.forEach(control => control.disabled = true)
    try { await handler(event) }
    catch (error) { message.textContent = error.message || '操作失敗，請重試' }
    finally { controls.forEach(control => control.disabled = false); busy = false }
  }
  element.addEventListener(element.matches('form') ? 'submit' : element.type === 'file' ? 'change' : 'click', run)
}
function render() {
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Taipei'}).format(new Date())
  const keyword = $('search').value.trim().toLowerCase()
  const due = row => row.next_followup && row.next_followup <= today
  const visible = rows.filter(row => (!$('due').checked || due(row)) &&
    [row.name,row.contact,row.phone,row.region,row.industry,row.line ?? ''].some(value => value.toLowerCase().includes(keyword)))
  $('counts').textContent = '客戶 ' + rows.length + ' 家 · 待追蹤 ' + rows.filter(due).length + ' 家 · ' +
    Object.entries(stages).map(([key,label]) => label + ' ' + rows.filter(row => row.stage === key).length).join(' · ')
  $('customers').replaceChildren(...visible.map(row => {
    const article = document.createElement('article')
    const info = document.createElement('span')
    info.textContent = [row.name, row.region, row.industry, stages[row.stage], row.next_followup && '追蹤 ' + row.next_followup].filter(Boolean).join(' · ')
    const button = document.createElement('button')
    button.textContent = '查看與編輯'
    action(button, () => openEditor(row))
    article.append(info, button)
    return article
  }))
  if (!visible.length) $('customers').textContent = '沒有符合條件的客戶'
}
async function load() {
  const version = accountVersion
  const data = await all(() => client.from('crm_customers').select().order('created_at', {ascending:false}).order('id'))
  if (version === accountVersion && session) { rows = data; render() }
}
async function history() {
  const id = selected?.id
  if (!id) return
  const version = accountVersion
  const data = await all(() => client.from('crm_activities').select('created_at,note').eq('customer_id',id).order('created_at',{ascending:false}).order('id'))
  if (version !== accountVersion || id !== selected?.id || !editor.open) return
  $('activities').replaceChildren(...data.map(item => {
    const li = document.createElement('li')
    li.textContent = new Date(item.created_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}) + ' · ' + item.note
    return li
  }))
}
async function openEditor(row = null) {
  selected = row
  customerForm.reset()
  $('activity').reset()
  $('activities').replaceChildren()
  $('dialog-status').textContent = ''
  if (row) for (const key of columns) if (customerForm.elements[key]) customerForm.elements[key].value = row[key] ?? ''
  $('history').hidden = !row
  editor.showModal()
  try { await history() }
  catch (error) { $('dialog-status').textContent = error.message }
}
function payload(values) {
  const row = Object.fromEntries(columns.map(key => [key, String(values[key] ?? '').trim()]))
  row.stage ||= 'lead'
  row.next_followup ||= null
  return row
}
action($('login'), async () => {
  const values = Object.fromEntries(new FormData($('login')))
  unwrap(await client.auth.signInWithOtp({email: values.email, options: {shouldCreateUser: false, emailRedirectTo: new URL('./', location.href).href}}))
  $('login').reset()
})
const googleLogin = $('google-login')
if (googleLogin) action(googleLogin, async () => {
  unwrap(await client.auth.signInWithOAuth({
    provider: 'google',
    options: {redirectTo: new URL('./', location.href).href, queryParams: {prompt: 'select_account'}},
  }))
})
action($('logout'), async () => unwrap(await client.auth.signOut()))
action($('add'), () => openEditor())
action(customerForm, async () => {
  const values = Object.fromEntries(new FormData(customerForm))
  const row = payload(values)
  if (!Object.hasOwn(values, 'line')) delete row.line
  const version = accountVersion
  const id = selected?.id
  const query = client.from('crm_customers')
  unwrap(await (id ? query.update(row).eq('id',id).select('id').single() : query.insert(row)))
  if (version !== accountVersion) return
  editor.close()
  try { await load() }
  catch (error) { $('status').textContent = '已儲存。重新載入失敗，請重新整理頁面。' }
})
action($('activity'), async () => {
  const id = selected.id
  const version = accountVersion
  unwrap(await client.from('crm_activities').insert({customer_id:id,note:$('activity').elements.note.value.trim()}))
  if (version !== accountVersion || id !== selected?.id || !editor.open) return
  $('activity').reset()
  try { await history() }
  catch (error) { $('dialog-status').textContent = '已新增紀錄。請重新開啟客戶資料。' }
})
action($('export'), () => {
  const url = URL.createObjectURL(new Blob([encodeCsv(rows)],{type:'text/csv;charset=utf-8'}))
  const link = document.createElement('a')
  link.href = url
  link.download = 'mashang-crm.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
})
action($('import'), async () => {
  const input = $('import'), file = input.files[0]
  input.value = ''
  if (!file) return
  const version = accountVersion
  const imported = decodeCsv(await file.text()).map(payload)
  if (version !== accountVersion || !session || !imported.length) return
  if (!confirm('新增 ' + imported.length + ' 筆客戶？重複匯入會建立新資料。')) return
  unwrap(await client.from('crm_customers').insert(imported))
  $('status').textContent = '已匯入 ' + imported.length + ' 筆'
  try { await load() }
  catch (error) { $('status').textContent += '，請重新整理以查看資料。' }
})
$('search').addEventListener('input',render)
$('due').addEventListener('change',render)
editor.querySelector('[data-close]').onclick = () => editor.close()
editor.addEventListener('close', () => { if (!editor.open) selected = null })

const staffPanel = $('staff-panel')
const staffForm = $('staff-form')
let staffBusy = false
const staffMessage = document.createElement('p')
staffMessage.setAttribute('role', 'status')
const staffCount = document.createElement('h3')
if (staffForm) staffForm.after(staffMessage, staffCount)
async function manageStaff(actionName = 'list', email = null, ai = false, confirmation = '已新增至業務人員名單') {
  if (staffBusy) return false
  const version = accountVersion
  staffBusy = true
  if (actionName !== 'list') staffMessage.textContent = '正在更新名單…'
  try {
  const data = unwrap(await client.rpc('crm_staff', {action: actionName, staff_email: email, ai_enabled: ai}))
  if (version !== accountVersion) return false
  const count = data.filter(person => person.role === 'sales').length
  staffCount.textContent = count ? '業務人員（' + count + ' 位）' : '尚未新增業務人員'
  staffPanel.hidden = false
  $('staff-list').replaceChildren(...data.map(person => {
    const row = document.createElement('article')
    const name = document.createElement('span')
    name.textContent = person.email + (person.role === 'owner' ? ' · 最高管理員' : '')
    row.append(name)
    if (person.role === 'owner') return row
    const form = document.createElement('form')
    const label = document.createElement('label')
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.checked = person.ai_search
    label.append(checkbox, ' 允許 AI 搜尋')
    const save = document.createElement('button')
    save.textContent = '儲存'
    form.append(label, save)
    action(form, () => manageStaff('save', person.email, checkbox.checked, '已更新 AI 搜尋權限'))
    const remove = document.createElement('button')
    remove.textContent = '移除業務人員'
    remove.setAttribute('aria-label', '移除業務人員 ' + person.email)
    action(remove, async () => {
      if (confirm('移除 ' + person.email + ' 的業務人員權限？')) await manageStaff('remove', person.email)
    })
    row.append(form, remove)
    return row
  }))
  if (actionName !== 'list') staffMessage.textContent = email + ' · ' + (actionName === 'remove' ? '已從名單移除' : confirmation)
  return true
  } catch (error) {
    if (version !== accountVersion) return false
    if (actionName !== 'list') staffMessage.textContent = error.message || '名單更新失敗，請再試一次。'
    else if (error.code !== '42501') $('status').textContent = '無法載入業務人員名單，請重新整理。'
    return false
  } finally {
    staffBusy = false
  }
}
if (staffForm) action(staffForm, async () => {
  if (await manageStaff('save', staffForm.elements.email.value.trim(), staffForm.elements.ai.checked)) staffForm.reset()
})

async function researchLeads(criteria, version, results, excludeQr) {
  const {data,error} = await client.functions.invoke('lead-research',{body:criteria})
  if (version !== accountVersion) return
  const status = $('lead-status')
  if (error) {
    const detail = await error.context?.json?.().catch(() => null)
    status.textContent = detail?.error || '網路查證暫時無法使用。可取消勾選查證，改用地圖搜尋。'
    return
  }
  const countPlatforms = row => Number(Boolean(row.foodpanda)) + Number(Boolean(row.ubereats))
  const leads = data.leads.filter(row => !excludeQr || row.qr?.value !== '已有QR點餐')
    .sort((a,b) => countPlatforms(b) - countPlatforms(a))
  status.textContent = leads.length ? '符合條件 ' + leads.length + ' 家，雙平台優先' : '沒有找到可查證的商家。可調整地區或關鍵字。'
  for (const lead of leads) {
    const item = document.createElement('li')
    const card = document.createElement('article')
    const body = document.createElement('div')
    const heading = document.createElement('strong')
    heading.textContent = lead.name
    const address = document.createElement('p')
    address.textContent = lead.address
    body.append(heading,address)
    for (const [label, evidence] of [['foodpanda',lead.foodpanda],['Uber Eats',lead.ubereats],['QR 點餐',lead.qr],['電話',lead.phone],['LINE',lead.line]]) {
      const line = document.createElement('div')
      line.append(label + '：')
      let url
      try { url = new URL(evidence?.url) } catch {}
      if (url?.protocol === 'https:') {
        const link = document.createElement('a')
        link.href=url.href
        link.target='_blank'
        link.rel='noopener noreferrer'
        link.textContent=evidence.value
        line.append(link)
      } else line.append('待確認')
      body.append(line)
    }
    const button = document.createElement('button')
    button.textContent='建立客戶'
    action(button, async () => {
      await openEditor()
      customerForm.elements.name.value=lead.name
      customerForm.elements.region.value=criteria.region === '全台灣' ? '' : criteria.region
      customerForm.elements.industry.value=criteria.industry
      customerForm.elements.phone.value=lead.phone?.value || ''
      if (customerForm.elements.line) customerForm.elements.line.value=lead.line?.value || ''
      customerForm.elements.notes.value=[lead.address,lead.line && 'LINE：'+lead.line.value, ...[lead.foodpanda,lead.ubereats,lead.qr,lead.phone,lead.line].map(e=>e?.url)].filter(Boolean).join('\n')
    })
    card.append(body,button)
    item.append(card)
    results.append(item)
  }
}

const addQualified = $('add-qualified')
if (addQualified) action(addQualified, async () => {
  const version = accountVersion
  const message = $('status')
  const {region, industry, keyword} = Object.fromEntries(new FormData($('lead-search')))
  message.textContent = '正在查證商家，約需一分鐘…'
  const {data,error} = await client.functions.invoke('lead-qualified',{body:{region,industry,keyword}})
  if (version !== accountVersion || !session) return
  if (error) {
    const detail = await error.context?.json?.().catch(() => null)
    throw Error(detail?.error || '一鍵查證服務暫時無法使用，未新增任何客戶。')
  }
  const current = await all(() => client.from('crm_customers').select('name,phone,notes').order('id'))
  if (version !== accountVersion || !session) return
  const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
  const names = new Set(current.map(row=>normalize(row.name)))
  const phones = new Set(current.map(row=>row.phone.replace(/\D/g,'')).filter(Boolean))
  const batch = []
  for (const lead of data.leads) {
    const name = normalize(lead.name)
    const phone = lead.phone.replace(/\D/g,'')
    if (names.has(name) || phones.has(phone) || current.some(row=>row.notes.includes('query_place_id='+lead.id))) continue
    names.add(name)
    phones.add(phone)
    const maps='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(lead.name)+'&query_place_id='+lead.id
    batch.push(payload({name:lead.name,phone:lead.phone,line:lead.line,region:region==='全台灣'?'':region,industry,stage:'lead',
      notes:[lead.address,'總店：'+lead.headquarters,'餐點：'+lead.dishCount+' 道','Google 地圖：'+maps,
        '菜單：'+lead.menuSource,'店內 QR 點餐查證：'+lead.qrSource,'店面照片：'+lead.interiorSource,
        '門市查證：'+lead.chainSource,'電話來源：'+lead.phoneSource,lead.lineSource&&'LINE 來源：'+lead.lineSource,
        ...lead.delivery.map(url=>'外送：'+url)].filter(Boolean).join('\n')}))
  }
  if (!batch.length) { message.textContent = '沒有符合全部條件且尚未入庫的商家，未新增客戶。'; return }
  unwrap(await client.from('crm_customers').insert(batch))
  if (version !== accountVersion) return
  message.textContent = '已新增 '+batch.length+' 家符合條件的客戶。'
  try { await load() } catch { message.textContent += ' 重新整理即可查看更新後的名單。' }
})

const form = $('lead-search')
action(form, async () => {
  const version = accountVersion
  const results = $('lead-results')
  results.replaceChildren()
  const {region, industry, keyword} = Object.fromEntries(new FormData(form))
  const criteria = {region, industry, keyword}
  if ($('lead-status')) $('lead-status').textContent = '正在搜尋，請稍候…'
  if (form.elements.research?.checked) {
    await researchLeads(criteria, version, results, form.elements.excludeQr.checked)
    return
  }
  if ($('lead-status')) $('lead-status').textContent = ''
  const {data, error} = await client.functions.invoke('lead-search', {body: criteria})
  if (version !== accountVersion) return
  if (error) {
    const detail = await error.context?.json?.().catch(() => null)
    throw Error(detail?.error || '商家搜尋暫時無法使用')
  }
  $('status').textContent = data.ids.length
    ? '搜尋「' + data.query + '」找到 ' + data.ids.length + ' 筆商家'
    : '搜尋「' + data.query + '」未找到商家'
  for (const [index, id] of data.ids.entries()) {
    const item = document.createElement('li')
    const url = new URL('https://www.google.com/maps/search/')
    url.search = new URLSearchParams({api:'1', query:id, query_place_id:id})
    const link = document.createElement('a')
    link.href = url.href
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = '在 Google 地圖查看商家 ' + (index + 1)
    const button = document.createElement('button')
    const existing = rows.find(row => row.notes.split(/\r?\n/).includes(url.href))
    button.textContent = existing ? '查看既有客戶' : '建立客戶'
    action(button, async () => {
      if (existing) return openEditor(existing)
      await openEditor()
      customerForm.elements.region.value = criteria.region === '全台灣' ? '' : criteria.region
      customerForm.elements.industry.value = criteria.industry
      customerForm.elements.notes.value = url.href
    })
    item.append(link, ' ', button)
    results.append(item)
  }
})

try {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(config.url) || !config.publishableKey.startsWith('sb_publishable_')) {
    throw Error('尚未設定 Supabase。請填入專案網址與 publishable key。')
  }
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.89.0/+esm')
  client = createClient(config.url,config.publishableKey)
  client.auth.onAuthStateChange((event, next) => {
    const changed = session?.user.id !== next?.user.id
    session = next
    $('login').hidden = Boolean(next)
    $('logout').hidden = !next
    $('crm').hidden = !next
    if (changed) {
      accountVersion++
      if (staffPanel) {
      staffPanel.hidden = true
      staffPanel.open = false
      $('staff-list').replaceChildren()
      staffForm.reset()
      staffMessage.textContent = ''
      staffCount.textContent = ''
      if (next) setTimeout(() => manageStaff().catch(() => {}), 0)
      }
      $('lead-results').replaceChildren()
      form.reset()
      editor.close()
      selected = null
      rows = []
      render()
      $('status').textContent = ''
      if (next) {
        const version = accountVersion
        setTimeout(() => load().catch(error => {
          if (version === accountVersion) $('status').textContent = error.message
        }),0)
      }
    }
  })
} catch (error) { $('status').textContent = error.message }