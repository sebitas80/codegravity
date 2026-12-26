// Saved settings: encryption, and the ones written by version 0.1 (built on Electron).
import crypto from 'crypto'
import { execFileSync, spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { launch, check, freshDir, sleep, summary } from './lib.mjs'

const ws = path.normalize(freshDir('settings-ws'))
fs.writeFileSync(path.join(ws, 'a.txt'), 'a')

// A made-up Electron profile: its key protected with DPAPI, and the settings encrypted with that key.
const appData = freshDir('settings-appdata')
const aes = crypto.randomBytes(32)
const wrapped = execFileSync('powershell', ['-NoProfile', '-Command',
  `Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String('${aes.toString('base64')}'), $null, 'CurrentUser'))`], { encoding: 'utf8' }).trim()
fs.mkdirSync(path.join(appData, 'codegravity'))
fs.writeFileSync(path.join(appData, 'codegravity', 'Local State'), JSON.stringify({ os_crypt: { encrypted_key: Buffer.concat([Buffer.from('DPAPI'), Buffer.from(wrapped, 'base64')]).toString('base64') } }))
const nonce = crypto.randomBytes(12)
const cipher = crypto.createCipheriv('aes-256-gcm', aes, nonce)
const secret = JSON.stringify({ apiKeys: { groq: 'clave-de-prueba-ñ' } })
const data = Buffer.concat([Buffer.from('v10'), nonce, cipher.update(secret, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64')

const realAppData = process.env.APPDATA
process.env.APPDATA = appData
const app = await launch('settings', 9335, { username: 'test', workspacePath: ws, provider: 'groq', model: 'x', language: 'en', theme: 'dark', secrets: { v: 1, data } })
process.env.APPDATA = realAppData
const file = path.join(app.cfg, 'config.json')
try {
  await app.until(`document.body.innerText.includes('a.txt')`, 15000)
  const first = await app.js(`return (await window.codegravity.loadConfig()).config`)
  check('keys saved by version 0.1 are kept', first.apiKeys?.groq === 'clave-de-prueba-ñ')
  await sleep(300)
  const disk = fs.readFileSync(file, 'utf8')
  check('and saved again in the new form', JSON.parse(disk).secrets.v === 2 && fs.existsSync(path.join(app.cfg, 'config.v0.1.json')))
  check('never in plain text', !disk.includes('clave-de-prueba') && !JSON.parse(disk).apiKeys)

  await app.js(`await window.codegravity.saveConfig({ ...${JSON.stringify(first)}, apiKeys: { claude: 'otra-clave' } })`)
  const again = await app.js(`return (await window.codegravity.loadConfig()).config`)
  check('saving and loading keys', again.apiKeys.claude === 'otra-clave' && !again.secrets && !fs.readFileSync(file, 'utf8').includes('otra-clave'))

  const broken = JSON.parse(fs.readFileSync(file, 'utf8')); broken.secrets.data = 'AAAA'
  fs.writeFileSync(file, JSON.stringify(broken))
  const copied = await app.js(`return (await window.codegravity.loadConfig()).config`)
  check('settings copied from another computer keep everything but the keys', copied.username === 'test' && Object.keys(copied.apiKeys).length === 0)

  const plain = { ...broken, apiKeys: { xai: 'en-claro' } }; delete plain.secrets
  fs.writeFileSync(file, JSON.stringify(plain))
  await app.js(`await window.codegravity.loadConfig()`)
  if (process.platform === 'win32') {
    // Another program that holds the file and lets nobody replace it, as an antivirus does.
    const holder = spawn('powershell', ['-NoProfile', '-Command', `$h = [IO.File]::Open('${file}', 'Open', 'Read', 'Read'); 'held'; Start-Sleep -Milliseconds 1500; $h.Close()`])
    await new Promise(done => holder.stdout.once('data', done))
    const saved = await app.js(`const { config } = await window.codegravity.loadConfig(); return window.codegravity.saveConfig({ ...config, nickname: 'insistente' })`)
    check('settings are saved even if another program holds the file for a while', saved.success && fs.readFileSync(file, 'utf8').includes('insistente'), saved)
  }
  check('plain-text keys are encrypted right away', !fs.readFileSync(file, 'utf8').includes('en-claro'))

  await app.js(`document.querySelector('.xterm') && 0`)
  const text = await app.js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Help').click(); await new Promise(r => setTimeout(r, 200)); [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'About CodeGravity').click(); await new Promise(r => setTimeout(r, 200)); return document.body.innerText`)
  const { version } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  check('About shows the real version', text.includes(`Version ${version}`) && text.includes('Rust'))
  await app.js(`await window.codegravity.clearConfig()`)
  check('logging out leaves no copy of the keys', !fs.readdirSync(app.cfg).some(f => f.startsWith('config')), fs.readdirSync(app.cfg))
} catch (err) { check('script finished', false, err.message) } finally { app.stop(); summary(app) }
