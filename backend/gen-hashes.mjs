import { randomBytes, scrypt } from 'node:crypto';

const derive = (password, salt) => new Promise((resolve, reject) => {
  scrypt(password, salt, 64, { N: 16384, r: 8, p: 5, maxmem: 64 * 1024 * 1024 },
    (error, key) => error ? reject(error) : resolve(key));
});

async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return 'scrypt-v1$' + salt + '$' + (await derive(password, salt)).toString('hex');
}

// Accounts from .demo-accounts.json
const accounts = [
  { userId: 'admin.fhb',  password: '4Qk25yEQ4Q_kSkg2pOHsakZobyM', id: '8319c6fb-2947-4030-a4c7-8a46de47aee5' },
  { userId: 'alice.demo', password: '4HvmwyzevaatJdhwUS1mjwA4S6U', id: '24629e3a-0e9d-432e-afd1-afd00cf0e3b9' },
  { userId: 'bob.demo',   password: 'dZ4LOcII0C8MwdP0TWqcDyM0vhA', id: '8b8a0581-18b2-4662-928a-f06b6943f1e9' },
];

for (const a of accounts) {
  const hash = await hashPassword(a.password);
  console.log(`UPDATE users SET password_hash='${hash}' WHERE user_id='${a.userId}';`);
}
