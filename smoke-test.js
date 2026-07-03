const fs = require('fs');
const base = 'http://127.0.0.1:5000';

async function request(path, options = {}) {
  const res = await fetch(base + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

(async () => {
  const lines = [];
  const log = (label, result) => {
    lines.push(`${label}: ${JSON.stringify(result)}`);
  };

  log('health', await request('/health'));
  log('register', await request('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Direct Smoke User',
      email: 'directsmoke' + Date.now() + '@example.com',
      password: 'Password123!',
      role: 'Admin',
    }),
  }));

  const loginResult = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: 'directsmoke@example.com',
      password: 'Password123!',
    }),
  });
  log('login', loginResult);

  fs.writeFileSync('smoke-log.txt', lines.join('\n'));
  console.log('Wrote smoke-log.txt');
})();
