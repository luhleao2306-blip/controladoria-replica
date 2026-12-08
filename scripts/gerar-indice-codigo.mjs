import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files','-z'], {encoding:'utf8'}).split('\0');
const visible = files.filter(path => /^(src|scripts|supabase|db|drizzle|infrastructure|public)\//.test(path) &&
  path.split('/').every(part=>part && !part.startsWith('.'))).sort();
writeFileSync('development-index.json', JSON.stringify(visible,null,2)+'\n');
