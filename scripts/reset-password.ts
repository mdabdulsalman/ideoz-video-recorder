// Forgotten password:  npm run reset-password -- you@example.com
import crypto from 'node:crypto'
import { get, patch, run } from '../server/db.ts'
import { hashPassword } from '../server/auth.ts'

const email = process.argv[2]?.toLowerCase(), u = email && get('SELECT id FROM users WHERE email=?', email)
if (!u) { console.error(email ? `No account uses ${email}.` : 'Add the email of the account:  npm run reset-password -- you@example.com'); process.exit(1) }
const pw = crypto.randomBytes(9).toString('base64url')
patch('users', u.id, { password: await hashPassword(pw) })
run('DELETE FROM sessions WHERE user_id=?', u.id)
console.log(`New password for ${email}: ${pw}\nSign in with it, then change it in Settings.`)
