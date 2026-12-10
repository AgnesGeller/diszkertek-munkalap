const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const dataSource = fs.readFileSync(path.join(root, "munkalap-data.js"), "utf8");
const migration = fs.readFileSync(path.join(root, "supabase", "munkalap-temporary-manager.sql"), "utf8");

const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
assert.doesNotMatch(app, /"Ferenc"/);
assert.doesNotMatch(dataSource, /"Ferenc"|ferenc@gmail\.com/);
assert.match(dataSource, /select\("id,display_name,role,access_expires_at"\)/);
assert.match(dataSource, /accessExpiresAt[\s\S]*?getTime\(\)\s*<=\s*Date\.now\(\)/);
assert.doesNotMatch(migration, /insert into munkalap\.profiles/i);
assert.match(migration, /access_expires_at\s+is\s+null\s+or\s+access_expires_at\s*>\s*now\(\)/i);

console.log("PASS: A visszavont fiók nem választható ki, a lejárati ellenőrzés működik.");
