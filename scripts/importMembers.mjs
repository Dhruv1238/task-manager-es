#!/usr/bin/env node
/**
 * Bulk member import from an employee master sheet (.xlsx), via the Firebase
 * Admin SDK using your own CLI login (no passwords / tokens in .env).
 *
 * Writes the same /users/{uid} + `user.created` audit event shape as
 * src/lib/createMember.ts.
 *
 * One-time setup (credentials expire every so often — re-run when you see
 * "invalid_grant"):
 *   gcloud auth application-default login
 *   gcloud auth application-default set-quota-project <projectId>
 * (or point GOOGLE_APPLICATION_CREDENTIALS at a service-account JSON).
 *
 * Per sheet row (create mode, the default):
 *   already-active       /users doc exists and member is active          → skipped
 *   already-deactivated  /users doc exists but deactivated / login disabled → skipped
 *   auth-exists          Firebase login exists, no /users doc            → skipped, written
 *                        to the to-link CSV WITH its uid prefilled (review, then link)
 *   created              login + /users doc created, temp password in the results
 *
 * Link mode (--link=<csv>): writes /users docs for the uids in the CSV
 * (existing logins keep their password). --link-existing does that inline
 * during create mode instead of producing a to-link CSV.
 *
 * Usage:
 *   node scripts/importMembers.mjs --dry-run
 *   node scripts/importMembers.mjs
 *   node scripts/importMembers.mjs --link=scripts/out/members-to-link-<ts>.csv
 *
 * Flags:
 *   --env=<path>       env file to take VITE_FIREBASE_PROJECT_ID from (default .env)
 *   --project=<id>     override the project id
 *   --file=<path>      sheet (default "docs/Employee master data.xlsx")
 *   --actor=<email>    super-admin recorded as createdBy / audit actor
 *                      (default: the first super_admin found in /users)
 *   --role=<roleId>    hierarchy role to assign (default: the most basic role in
 *                      /config/orgStructure.roleHierarchy, same as the app)
 *   --limit=<n>        only process the first n rows
 *   --link-existing    link existing logins in the same run
 *   --dry-run          read only; report what would happen, write nothing
 *
 * Outputs (scripts/out/, gitignored — contains temp passwords):
 *   members-import-<ts>.xlsx   results workbook: Status + plain-English Result per row
 *   members-import-<ts>.csv    same rows as CSV
 *   members-to-link-<ts>.csv   existing-login rows, uid prefilled
 *
 * Re-runnable: rows that already have a /users doc are skipped.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { inflateRawSync, deflateRawSync, crc32 } from 'node:zlib'
import { createRequire } from 'node:module'

// firebase-admin lives in functions/node_modules — reuse it rather than adding
// a root dependency.
const requireFromFunctions = createRequire(new URL('../functions/package.json', import.meta.url))
const { initializeApp, applicationDefault, deleteApp } = requireFromFunctions('firebase-admin/app')
const { getAuth } = requireFromFunctions('firebase-admin/auth')
const { getFirestore, FieldValue } = requireFromFunctions('firebase-admin/firestore')

// ─── Args / env ──────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { env: '.env', file: 'docs/Employee master data.xlsx', dryRun: false }
  for (const a of argv.slice(2)) {
    const [k, ...rest] = a.replace(/^--/, '').split('=')
    const v = rest.join('=')
    if (k === 'env') args.env = v
    else if (k === 'file') args.file = v
    else if (k === 'role') args.role = v
    else if (k === 'limit') args.limit = Number(v)
    else if (k === 'link') args.link = v
    else if (k === 'dry-run') args.dryRun = true
    else if (k === 'link-existing') args.linkExisting = true
    else if (k === 'actor') args.actor = v
    else if (k === 'project') args.project = v
    else {
      console.error(`Unknown flag: ${a}`)
      process.exit(1)
    }
  }
  return args
}

function loadEnv(path) {
  if (!existsSync(path)) throw new Error(`Env file not found: ${path}`)
  const env = {}
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (!m) continue
    env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return env
}

// ─── Minimal .xlsx reader (zip central directory + sheet XML) ────────────────
// Avoids adding a spreadsheet dependency for a one-off operator script.

function unzip(buf) {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('Not a zip/xlsx file')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const files = {}
  for (let n = 0; n < count; n++) {
    const method = buf.readUInt16LE(p + 10)
    const csize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const localOff = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    const lNameLen = buf.readUInt16LE(localOff + 26)
    const lExtraLen = buf.readUInt16LE(localOff + 28)
    const start = localOff + 30 + lNameLen + lExtraLen
    const data = buf.subarray(start, start + csize)
    files[name] = method === 0 ? data : inflateRawSync(data)
    p += 46 + nameLen + extraLen + commentLen
  }
  return files
}

const decodeXml = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&')

const textOf = (xml) => decodeXml([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''))

function colIndex(ref) {
  const letters = ref.match(/^[A-Z]+/)[0]
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function readXlsx(path) {
  const files = unzip(readFileSync(path))
  const shared = files['xl/sharedStrings.xml']
    ? [...files['xl/sharedStrings.xml'].toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
    : []
  const sheetName = Object.keys(files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f)).sort()[0]
  const xml = files[sheetName].toString('utf8')
  const rows = []
  for (const rm of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = []
    for (const cm of rm[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]
      const inner = cm[2] ?? ''
      const ref = attrs.match(/r="([A-Z]+\d+)"/)?.[1]
      const type = attrs.match(/t="([^"]+)"/)?.[1]
      const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1]
      let val = ''
      if (type === 's') val = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') val = textOf(inner)
      else if (v != null) val = decodeXml(v)
      row[ref ? colIndex(ref) : row.length] = val
    }
    rows.push(Array.from(row, (x) => (x ?? '').toString().trim()))
  }
  return rows
}

// ─── CSV helpers ─────────────────────────────────────────────────────────────

const csvEscape = (v) => {
  const s = v == null ? '' : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const toCsv = (cols, rows) =>
  [cols.join(','), ...rows.map((r) => cols.map((c) => csvEscape(r[c])).join(','))].join('\n') + '\n'

function parseCsv(text) {
  const rows = []
  let row = [], field = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (ch === '"') q = false
      else field += ch
    } else if (ch === '"') q = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
    } else field += ch
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim()))
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])))
}

// ─── Sheet → members ─────────────────────────────────────────────────────────

const HEADER = {
  employeeNumber: 'Employee Number',
  displayName: 'Display Name',
  fullName: 'Full Name',
  email: 'Work Email',
  location: 'Location',
  department: 'Department',
  jobTitle: 'Job Title',
}

function sheetMembers(path) {
  const [header, ...rows] = readXlsx(path)
  const idx = {}
  for (const [key, label] of Object.entries(HEADER)) {
    idx[key] = header.findIndex((h) => h.toLowerCase() === label.toLowerCase())
  }
  if (idx.email < 0 || (idx.displayName < 0 && idx.fullName < 0)) {
    throw new Error(`Sheet must have "${HEADER.email}" and "${HEADER.displayName}" columns. Got: ${header.join(' | ')}`)
  }
  return rows
    .filter((r) => r.some(Boolean))
    .map((r, i) => {
      const get = (k) => (idx[k] >= 0 ? r[idx[k]] ?? '' : '')
      return {
        sheetRow: i + 2,
        employeeNumber: get('employeeNumber'),
        displayName: get('displayName') || get('fullName'),
        email: get('email').toLowerCase(),
        location: get('location'),
        department: get('department'),
        jobTitle: get('jobTitle'),
      }
    })
}

// ─── App logic copies (src/lib/createMember.ts, src/lib/firestore.ts) ────────

const generateTempPassword = () =>
  Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6).toUpperCase()

function deriveGlobalRole(roleIds, roles) {
  const held = roles.filter((r) => roleIds.includes(r.id))
  if (held.some((r) => r.legacyGlobalRole === 'super_admin')) return 'super_admin'
  if (held.some((r) => r.legacyGlobalRole === 'admin')) return 'admin'
  return 'user'
}

function mostBasicRoleId(roles) {
  const sorted = [...roles].sort((a, b) => b.level - a.level || b.order - a.order)
  return sorted[0]?.id
}

const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)

// ─── Result messages ─────────────────────────────────────────────────────────

const STATUS_LABEL = {
  created: 'Created',
  linked: 'Linked',
  'would-create': 'Would create (dry run)',
  'would-link': 'Would link (dry run)',
  'already-active': 'Skipped — already a member (active)',
  'already-deactivated': 'Skipped — already a member (deactivated)',
  'auth-exists': 'Skipped — login already exists',
  'no-login': 'Skipped — profile without login',
  'no-uid': 'Skipped — UID missing',
  'duplicate-row': 'Skipped — duplicate row',
  invalid: 'Skipped — invalid data',
  'doc-failed': 'Failed — login created, profile not saved',
  error: 'Failed',
}

const ERROR_TEXT = {
  'auth/invalid-email': 'Firebase rejected the email address as invalid.',
  'auth/email-already-exists': 'A Firebase login with this email was created meanwhile — re-run to pick it up.',
  'auth/invalid-password': 'Generated password was rejected — re-run to retry.',
  'auth/user-not-found': 'No Firebase login exists with this UID — check the UID you pasted.',
  'auth/invalid-uid': 'That UID is not valid.',
  'auth/insufficient-permission': 'Your Google account lacks permission to manage Firebase logins on this project.',
  'auth/quota-exceeded': 'Firebase quota exceeded — re-run later.',
  'auth/internal-error': 'Firebase Auth internal error — re-run to retry.',
  'permission-denied': 'Your Google account lacks permission to write to Firestore on this project.',
  unavailable: 'Firestore unavailable — re-run to retry.',
}

function resultMessage(status, reason = '') {
  const code = (reason.match(/(auth\/[a-z-]+|permission-denied|unavailable)/) ?? [])[1]
  const err = code ? ERROR_TEXT[code] ?? reason : reason
  switch (status) {
    case 'created': return 'Member created and active — share the temporary password with them.'
    case 'linked': return 'Existing login linked — member is now active on the dashboard (they keep their current password).'
    case 'would-create': return 'Will be created on a real run.'
    case 'would-link': return 'Will be linked on a real run (existing login, UID found).'
    case 'already-active': return 'Member already exists and is active on the dashboard.'
    case 'already-deactivated': return `Member already exists but is deactivated (${reason}) — reactivate from Admin → Members if needed.`
    case 'auth-exists': return 'Email already has a Firebase login but no dashboard profile — UID filled in the to-link sheet; run link mode to add them.'
    case 'no-login': return 'Dashboard profile exists but there is no Firebase login for this email — they cannot sign in; check in Firebase console.'
    case 'no-uid': return 'UID column is empty — copy it from Firebase console → Authentication → Users.'
    case 'duplicate-row': return 'Same email appears earlier in the sheet — this row was ignored.'
    case 'invalid': return `Invalid row: ${reason}.`
    case 'doc-failed': return `Login was created but the dashboard profile failed to save (${err}) — run link mode with the to-link sheet (UID prefilled).`
    default: return err || 'Unknown error.'
  }
}

// ─── Minimal .xlsx writer (inline strings, stored in a deflated zip) ─────────

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const colName = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s }

function zip(entries) {
  const locals = [], centrals = []
  let offset = 0
  for (const [name, content] of entries) {
    const raw = Buffer.from(content, 'utf8')
    const data = deflateRawSync(raw)
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBuf.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10); central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42)
    locals.push(local, nameBuf, data)
    centrals.push(central, nameBuf)
    offset += 30 + nameBuf.length + data.length
  }
  const cd = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, end])
}

function writeXlsx(path, sheetName, rows) {
  const widths = rows[0].map((_, c) => Math.min(80, Math.max(...rows.map((r) => String(r[c] ?? '').length)) + 2))
  const sheetRows = rows.map((r, ri) =>
    `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = `${colName(ci)}${ri + 1}`
      const style = ri === 0 ? ' s="1"' : ''
      if (v === '' || v == null) return ri === 0 ? `<c r="${ref}"${style}/>` : ''
      if (typeof v === 'number') return `<c r="${ref}"${style}><v>${v}</v></c>`
      return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`
    }).join('')}</row>`).join('')
  const lastRef = `${colName(rows[0].length - 1)}${rows.length}`
  writeFileSync(path, zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlEsc(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${sheetRows}</sheetData><autoFilter ref="A1:${lastRef}"/></worksheet>`],
  ]))
}

// ─── Main ────────────────────────────────────────────────────────────────────

const errCode = (e) => e?.code ?? e?.errorInfo?.code ?? ''
const errText = (e) => [errCode(e), e?.message].filter(Boolean).join(': ')

async function main() {
  const args = parseArgs(process.argv)
  const env = existsSync(resolve(args.env)) ? loadEnv(resolve(args.env)) : {}
  if (env.VITE_IS_SANDBOX === 'true') throw new Error('Refusing to run against a sandbox env.')
  const projectId = args.project || env.VITE_FIREBASE_PROJECT_ID
  if (!projectId) throw new Error(`No project id — pass --project=<id> or set VITE_FIREBASE_PROJECT_ID in ${args.env}.`)

  console.log(`Project: ${projectId}${args.dryRun ? '  (DRY RUN — nothing will be written)' : ''}`)

  const app = initializeApp({ credential: applicationDefault(), projectId }, `import-${Date.now()}`)
  const auth = getAuth(app)
  const db = getFirestore(app)

  try {
    // Existing members (one read of /users).
    let usersSnap
    try {
      usersSnap = await db.collection('users').get()
    } catch (e) {
      if (/invalid_grant|Could not load the default credentials|reauth/i.test(e.message)) {
        throw new Error(`Google credentials missing/expired. Run:\n  gcloud auth application-default login\n  gcloud auth application-default set-quota-project ${projectId}`)
      }
      throw e
    }
    const memberByEmail = new Map()
    const memberByUid = new Map()
    for (const d of usersSnap.docs) {
      const data = d.data()
      const rec = { uid: d.id, email: (data.email ?? '').trim().toLowerCase(), status: data.status === 'deactivated' ? 'deactivated' : 'active', data }
      memberByUid.set(d.id, rec)
      if (rec.email) memberByEmail.set(rec.email, rec)
    }
    console.log(`Existing members: ${usersSnap.size}`)

    // Actor recorded on createdBy / audit events.
    const actor = args.actor
      ? memberByEmail.get(args.actor.toLowerCase())
      : [...memberByUid.values()]
          .filter((m) => m.data.globalRole === 'super_admin' && m.status === 'active')
          .sort((a, b) => (a.data.createdAt?.toMillis?.() ?? 0) - (b.data.createdAt?.toMillis?.() ?? 0))[0]
    if (!actor) throw new Error(args.actor ? `--actor=${args.actor} has no /users doc on ${projectId}.` : `No active super_admin found in /users — pass --actor=<email>.`)
    if (!['admin', 'super_admin'].includes(actor.data.globalRole)) throw new Error(`${actor.email} is not an admin/super_admin.`)
    const adminUid = actor.uid
    const adminName = actor.data.displayName ?? actor.email
    console.log(`Acting as: ${adminName} <${actor.email}> (${actor.data.globalRole})`)

    // Role to assign — same default as NewMemberModal.
    const org = (await db.doc('config/orgStructure').get()).data() ?? {}
    const roles = org.roleHierarchy ?? []
    if (args.role && !roles.some((r) => r.id === args.role)) {
      throw new Error(`--role=${args.role} not found. Known roles: ${roles.map((r) => r.id).join(', ')}`)
    }
    const roleId = args.role ?? mostBasicRoleId(roles)
    const roleIds = roleId ? [roleId] : []
    const globalRole = deriveGlobalRole(roleIds, roles)
    const roleLabel = roles.find((r) => r.id === roleId)?.label ?? '(none)'
    console.log(`Assigning role: ${roleLabel}${roleId ? ` [${roleId}]` : ''} → globalRole ${globalRole}\n`)

    const writeMember = async (uid, m, tempPassword, linked) => {
      const batch = db.batch()
      batch.set(db.doc(`users/${uid}`), {
        uid,
        email: m.email,
        displayName: m.displayName,
        displayNameLower: m.displayName.trim().toLowerCase(),
        globalRole,
        roleIds,
        teamIds: [],
        ...(tempPassword ? { tempPassword } : {}),
        createdBy: adminUid,
        createdAt: FieldValue.serverTimestamp(),
      })
      batch.set(db.collection('auditEvents').doc(), {
        actorId: adminUid,
        actorName: adminName,
        action: 'user.created',
        targetType: 'user',
        targetId: uid,
        targetTitle: m.displayName,
        payload: { email: m.email, globalRole, roleIds, source: 'bulk-import', ...(linked ? { linkedExistingAuth: true } : {}) },
        createdAt: FieldValue.serverTimestamp(),
      })
      await batch.commit()
      const rec = { uid, email: m.email, status: 'active', data: {} }
      memberByUid.set(uid, rec)
      memberByEmail.set(m.email, rec)
    }

    const outDir = join(process.cwd(), 'scripts', 'out')
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const report = []
    const toLink = []
    const log = (status, m, extra = {}) => {
      const result = resultMessage(status, extra.reason)
      report.push({ status, result, ...m, ...extra })
      console.log(`${status.padEnd(20)} ${m.email || '(no email)'}  ${m.displayName}  — ${result}`)
    }
    const linkOne = async (uid, m) => {
      if (args.dryRun) return log('would-link', m, { uid })
      try {
        await writeMember(uid, m, null, true)
        log('linked', m, { uid })
      } catch (e) {
        log('error', m, { uid, reason: errText(e) })
      }
    }

    if (args.link) {
      // ── Link mode ──────────────────────────────────────────────────────────
      const rows = parseCsv(readFileSync(resolve(args.link), 'utf8'))
      for (const r of rows) {
        const m = {
          sheetRow: r.sheetRow, employeeNumber: r.employeeNumber, displayName: r.displayName,
          email: (r.email ?? '').toLowerCase(), location: r.location, department: r.department, jobTitle: r.jobTitle,
        }
        const uid = (r.uid ?? '').trim()
        if (!uid) { log('no-uid', m); continue }
        const existing = memberByUid.get(uid) ?? memberByEmail.get(m.email)
        if (existing) { log(`already-${existing.status}`, m, { uid: existing.uid, reason: existing.status === 'deactivated' ? 'deactivated on the dashboard' : '' }); continue }
        try {
          const u = await auth.getUser(uid)
          if (u.email && u.email.toLowerCase() !== m.email) {
            log('error', m, { uid, reason: `UID belongs to ${u.email}, not ${m.email}` }); continue
          }
        } catch (e) {
          log('error', m, { uid, reason: errText(e) }); continue
        }
        await linkOne(uid, m)
      }
    } else {
      // ── Create mode ────────────────────────────────────────────────────────
      let members = sheetMembers(resolve(args.file))
      if (args.limit) members = members.slice(0, args.limit)
      console.log(`Sheet rows: ${members.length}`)

      // Look up every sheet email in Firebase Auth (100 per call).
      const authByEmail = new Map()
      const lookups = [...new Set(members.map((m) => m.email).filter(isEmail))]
      for (let i = 0; i < lookups.length; i += 100) {
        const res = await auth.getUsers(lookups.slice(i, i + 100).map((email) => ({ email })))
        for (const u of res.users) if (u.email) authByEmail.set(u.email.toLowerCase(), u)
      }
      console.log(`Already have a Firebase login: ${authByEmail.size}\n`)

      const seen = new Set()
      for (const m of members) {
        if (!isEmail(m.email)) { log('invalid', m, { reason: 'missing/invalid email' }); continue }
        if (!m.displayName) { log('invalid', m, { reason: 'missing display name' }); continue }
        if (seen.has(m.email)) { log('duplicate-row', m); continue }
        seen.add(m.email)

        const authUser = authByEmail.get(m.email)
        const member = (authUser && memberByUid.get(authUser.uid)) ?? memberByEmail.get(m.email)
        if (member) {
          if (!authUser) { log('no-login', m, { uid: member.uid }); continue }
          const why = [member.status === 'deactivated' && 'deactivated on the dashboard', authUser.disabled && 'login disabled in Firebase Auth'].filter(Boolean).join(', ')
          log(why ? 'already-deactivated' : 'already-active', m, { uid: member.uid, reason: why })
          continue
        }
        if (authUser) {
          if (args.linkExisting) await linkOne(authUser.uid, m)
          else { log('auth-exists', m, { uid: authUser.uid }); toLink.push({ uid: authUser.uid, ...m }) }
          continue
        }
        if (args.dryRun) { log('would-create', m); continue }

        const tempPassword = generateTempPassword()
        let uid
        try {
          uid = (await auth.createUser({ email: m.email, password: tempPassword, displayName: m.displayName })).uid
        } catch (e) {
          log('error', m, { reason: errText(e) })
          continue
        }
        try {
          await writeMember(uid, m, tempPassword, false)
          log('created', m, { uid, tempPassword })
        } catch (e) {
          log('doc-failed', m, { uid, tempPassword, reason: errText(e) })
          toLink.push({ uid, ...m })
        }
      }
    }

    // ── Outputs ──────────────────────────────────────────────────────────────
    const counts = report.reduce((acc, r) => ((acc[r.status] = (acc[r.status] ?? 0) + 1), acc), {})
    console.log('\nSummary:', Object.entries(counts).map(([k, v]) => `${k}=${v}`).join('  '))

    mkdirSync(outDir, { recursive: true })
    const mode = args.link ? 'link' : 'import'
    const reportPath = join(outDir, `members-${mode}-${ts}${args.dryRun ? '-dryrun' : ''}.csv`)
    writeFileSync(
      reportPath,
      toCsv(['status', 'result', 'email', 'displayName', 'uid', 'tempPassword', 'reason', 'sheetRow', 'employeeNumber', 'department', 'jobTitle', 'location'], report),
    )
    const xlsxPath = reportPath.replace(/\.csv$/, '.xlsx')
    writeXlsx(xlsxPath, 'Results', [
      ['Sheet Row', 'Employee Number', 'Display Name', 'Work Email', 'Department', 'Job Title', 'Location', 'Status', 'Result', 'UID', 'Temp Password'],
      ...report.map((r) => [Number(r.sheetRow) || r.sheetRow, r.employeeNumber, r.displayName, r.email, r.department, r.jobTitle, r.location, STATUS_LABEL[r.status] ?? r.status, r.result, r.uid, r.tempPassword]),
    ])
    console.log(`Results: ${xlsxPath}`)
    console.log(`Report:  ${reportPath}`)
    if (toLink.length) {
      const linkPath = join(outDir, `members-to-link-${ts}${args.dryRun ? '-dryrun' : ''}.csv`)
      writeFileSync(linkPath, toCsv(['uid', 'email', 'displayName', 'sheetRow', 'employeeNumber', 'department', 'jobTitle', 'location'], toLink))
      console.log(`To link: ${linkPath}`)
      console.log('  → UIDs are prefilled; review, then run:')
      console.log(`    node scripts/importMembers.mjs --env=${args.env} --link=${linkPath}`)
    }
  } finally {
    await deleteApp(app).catch(() => {})
  }
}

main().catch((e) => {
  console.error(`\n✖ ${errText(e)}`)
  process.exit(1)
})
