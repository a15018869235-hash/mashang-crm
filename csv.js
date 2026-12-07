const legacyColumns = ['name','contact','phone','region','industry','stage','next_followup','notes']
export const columns = [...legacyColumns, 'line']

export function encodeCsv(rows) {
  const quote = value => {
    let text = String(value ?? '')
    if (/^\s*[=+\-@]|^[\t\r\n]/.test(text)) text = "'" + text
    return '"' + text.replaceAll('"','""') + '"'
  }
  return '\uFEFF' + [columns.join(','), ...rows.map(row => columns.map(key => quote(row[key])).join(','))].join('\r\n')
}

export function decodeCsv(text) {
  const records = []
  let row = [], field = '', quoted = false, closed = false
  text = text.replace(/^\uFEFF/, '')
  const finishField = () => { row.push(field); field = ''; closed = false }
  const finishRow = () => { finishField(); records.push(row); row = [] }
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char !== '"') field += char
      else if (text[i + 1] === '"') { field += '"'; i++ }
      else { quoted = false; closed = true }
    } else if (char === ',') finishField()
    else if (char === '\r' || char === '\n') {
      finishRow()
      if (char === '\r' && text[i + 1] === '\n') i++
    } else if (closed) throw Error('CSV 引號格式錯誤')
    else if (char === '"') {
      if (field) throw Error('CSV 引號格式錯誤')
      quoted = true
    } else field += char
  }
  if (quoted) throw Error('CSV 引號未關閉')
  if (row.length || field || closed) finishRow()
  const headers = records.shift()
  if (![columns.join(','), legacyColumns.join(',')].includes(headers?.join(','))) throw Error('請使用匯出 CSV 的欄位格式')
  return records.filter(values => !(values.length === 1 && !values[0])).map((values, index) => {
    if (values.length !== headers.length || !values[0].trim()) throw Error('CSV 資料列 ' + (index + 2) + ' 格式錯誤')
    return Object.fromEntries(headers.map((key, i) => [key, key === 'line' && values[i].startsWith("'@") ? values[i].slice(1) : values[i]]))
  })
}
