const http = require('http');
const fs = require('fs');
const path = require('path');

const files = { '/': ['index.html', 'text/html; charset=utf-8'], '/sala.html': ['sala.html', 'text/html; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'], '/themes.css': ['themes.css', 'text/css; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/media-link.js': ['media-link.js', 'text/javascript; charset=utf-8'], '/account-config.js': ['account-config.js', 'text/javascript; charset=utf-8'], '/account-client.js': ['account-client.js', 'text/javascript; charset=utf-8'], '/profile-image.js': ['profile-image.js', 'text/javascript; charset=utf-8'],
  '/call-identity.js': ['call-identity.js', 'text/javascript; charset=utf-8'], '/preferences.js': ['preferences.js', 'text/javascript; charset=utf-8'], '/account-ui.js': ['account-ui.js', 'text/javascript; charset=utf-8'], '/pattern.svg': ['pattern.svg', 'image/svg+xml'], '/favicon.svg': ['favicon.svg', 'image/svg+xml'] };
files['/friends.js'] = ['friends.js', 'text/javascript; charset=utf-8'];
files['/call-notifications.js'] = ['call-notifications.js', 'text/javascript; charset=utf-8'];
files['/connection-quality.js'] = ['connection-quality.js', 'text/javascript; charset=utf-8'];
files['/login.html'] = ['login.html','text/html; charset=utf-8'];
for(const file of ['login-page.js','backgrounds.js','social-calls.js'])files['/'+file]=[file,'text/javascript; charset=utf-8'];
files['/social-ui.css']=['social-ui.css','text/css; charset=utf-8'];
http.createServer((req, res) => {
  const file = files[new URL(req.url, 'http://localhost').pathname];
  if (!file) { res.writeHead(404); res.end('Not found'); return; }
  fs.readFile(path.join(__dirname, file[0]), (err, data) => {
    if (err) { res.writeHead(500); res.end('Server error'); return; }
    res.writeHead(200, { 'Content-Type': file[1] }); res.end(data);
  });
}).listen(Number(process.env.PORT || 8000), '127.0.0.1', function () { console.log('Campos Calls: http://localhost:' + this.address().port); });
