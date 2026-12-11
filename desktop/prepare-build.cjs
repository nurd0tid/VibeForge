const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
fs.writeFileSync(path.join(__dirname, 'project-root.txt'), root);
console.log(`Desktop app will launch ${root}`);
